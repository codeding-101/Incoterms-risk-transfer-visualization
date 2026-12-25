import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK } from '@/rules'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import type { BillLineItem, CustomPolicyRule, ShipmentContext } from '@/domain/audit/types'
import {
  DEFAULT_CUSTOM_POLICY_PRESETS,
  deleteCustomPolicy,
  isValidCustomPolicyRule,
  toggleCustomPolicy,
  upsertCustomPolicy,
} from '@/storage/customPolicies'
import { decodeRuleShareHash, encodeRuleShareHash } from '@/storage/shareLink'

const BASE_SHIPMENT: ShipmentContext = {
  shipmentRef: 'COSU20260401',
  forwarderName: 'Apex Pacific Logistics',
  incoterm: 'CIF',
  userRole: 'seller',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 2,
  blCount: 1,
  originPortCode: 'CNNGB',
  destinationRegion: 'US_WEST',
  settlementCurrency: 'CNY',
  benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
}

describe('Phase 14: R14 Custom Enterprise Policy Rules Engine', () => {
  it('evaluates BLOCK_CHARGE, MAX_UNIT_PRICE (same & cross currency), MAX_LINE_TOTAL, and REQUIRE_APPROVAL_OVER', () => {
    const policies: CustomPolicyRule[] = [
      {
        id: 'p-block-urgent',
        name: '禁收加急疏通费',
        enabled: true,
        action: 'BLOCK_CHARGE',
        severity: 'error',
        keywordPattern: '加急|茶水|疏通',
        policyNote: '内控条款 3.1',
      },
      {
        id: 'p-cap-doc',
        name: 'DOC 单价封顶 CNY 450',
        enabled: true,
        action: 'MAX_UNIT_PRICE',
        severity: 'warning',
        canonicalId: 'doc_fee',
        limitAmount: 450,
        limitCurrency: 'CNY',
      },
      {
        id: 'p-cap-thc-usd',
        name: 'THC 单价跨币种封顶 USD 150',
        enabled: true,
        action: 'MAX_UNIT_PRICE',
        severity: 'warning',
        canonicalId: 'origin_thc',
        limitAmount: 150, // 150 * 7.15 = 1072.50 CNY per cntr
        limitCurrency: 'USD',
      },
      {
        id: 'p-cap-trucking-total',
        name: '单行拖车费限额 CNY 3,000',
        enabled: true,
        action: 'MAX_LINE_TOTAL',
        severity: 'error',
        canonicalId: 'trucking_origin',
        limitAmount: 3000,
        limitCurrency: 'CNY',
      },
      {
        id: 'p-approval-20k',
        name: '大额费用 ≥ CNY 20,000 须审批',
        enabled: true,
        action: 'REQUIRE_APPROVAL_OVER',
        severity: 'advisory',
        limitAmount: 20000,
        limitCurrency: 'CNY',
        policyNote: '财务总监签批',
      },
      {
        id: 'p-disabled',
        name: '停用规则不应生效',
        enabled: false,
        action: 'BLOCK_CHARGE',
        severity: 'error',
        canonicalId: 'ocean_freight',
      },
      {
        id: 'p-empty-target-block',
        name: '空目标禁收不应误伤',
        enabled: true,
        action: 'BLOCK_CHARGE',
        severity: 'error',
      },
    ]

    const billItems: BillLineItem[] = [
      {
        id: 'l-of',
        rawName: 'Ocean Freight',
        currency: 'USD',
        unitPrice: 2000,
        quantity: 2,
        unit: 'per_container',
        billedAmount: 4000,
        billedFxRate: 7.15,
        billedSettlementAmount: 28600,
      },
      {
        id: 'l-urgent',
        rawName: '码头加急疏通费',
        currency: 'CNY',
        unitPrice: 600,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: 600,
      },
      {
        id: 'l-doc',
        rawName: 'Document Fee (DOC)',
        currency: 'CNY',
        unitPrice: 600,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: 600,
      },
      {
        id: 'l-thc',
        rawName: 'Origin THC',
        currency: 'CNY',
        unitPrice: 1200,
        quantity: 2,
        unit: 'per_container',
        billedAmount: 2400,
      },
      {
        id: 'l-truck',
        rawName: '工厂拖车费 Trucking',
        currency: 'CNY',
        unitPrice: 3600,
        quantity: 1,
        unit: 'per_shipment',
        billedAmount: 3600,
      },
    ]

    const report = runFreightAudit({
      shipment: BASE_SHIPMENT,
      billItems,
      customPolicies: policies,
    })

    const r14 = report.findings.filter((f) => f.ruleId === 'R14_CUSTOM_POLICY')
    expect(r14).toHaveLength(5)

    const blockHit = r14.find((f) => f.lineItemId === 'l-urgent')
    expect(blockHit?.disputedAmountMinor).toBe(60000)
    expect(blockHit?.severity).toBe('error')
    expect(blockHit?.detailZh).toContain('内控条款 3.1')

    const docHit = r14.find((f) => f.lineItemId === 'l-doc')
    expect(docHit?.disputedAmountMinor).toBe(15000) // (600 - 450) * 1

    const thcHit = r14.find((f) => f.lineItemId === 'l-thc')
    expect(thcHit?.disputedAmountMinor).toBe(25500) // (1200 - 1072.50) * 2 = 255.00 CNY

    const truckHit = r14.find((f) => f.lineItemId === 'l-truck')
    expect(truckHit?.disputedAmountMinor).toBe(60000) // 3600 - 3000

    const approvalHit = r14.find((f) => f.lineItemId === 'l-of')
    expect(approvalHit?.disputedAmountMinor).toBe(0)
    expect(approvalHit?.isAdvisory).toBe(true)
    expect(approvalHit?.detailZh).toContain('财务总监签批')
  })

  it('respects shipment scope filters (forwarder, originPortCode, transportMode) in Single & Monthly SOA audits', () => {
    const scopedPolicy: CustomPolicyRule = {
      id: 'p-scope-ngb',
      name: '宁波港 Apex 货代禁收手写杂费',
      enabled: true,
      action: 'BLOCK_CHARGE',
      severity: 'error',
      keywordPattern: '手写|VIP',
      forwarderPattern: 'apex',
      originPortCode: 'CNNGB',
      transportMode: 'FCL',
    }

    const soaItems: BillLineItem[] = [
      {
        id: 's1-1',
        blNo: 'BL-MATCH',
        rawName: 'VIP 通道费',
        currency: 'CNY',
        unitPrice: 500,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: 500,
      },
      {
        id: 's2-1',
        blNo: 'BL-OTHER-PORT',
        rawName: 'VIP 通道费',
        currency: 'CNY',
        unitPrice: 500,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: 500,
      },
      {
        id: 's3-1',
        blNo: 'BL-LCL',
        rawName: 'VIP 通道费',
        currency: 'CNY',
        unitPrice: 500,
        quantity: 1,
        unit: 'per_bl',
        billedAmount: 500,
      },
    ]

    const batch = runBatchSoaAudit({
      defaultShipment: BASE_SHIPMENT,
      billItems: soaItems,
      perBlOverrides: {
        'BL-OTHER-PORT': { originPortCode: 'CNSHA' },
        'BL-LCL': { transportMode: 'LCL' },
      },
      customPolicies: [scopedPolicy],
    })

    const blMatch = batch.shipments.find((s) => s.blNo === 'BL-MATCH')
    const blPort = batch.shipments.find((s) => s.blNo === 'BL-OTHER-PORT')
    const blLcl = batch.shipments.find((s) => s.blNo === 'BL-LCL')

    expect(blMatch?.report.findings.some((f) => f.ruleId === 'R14_CUSTOM_POLICY')).toBe(true)
    expect(blPort?.report.findings.some((f) => f.ruleId === 'R14_CUSTOM_POLICY')).toBe(false)
    expect(blLcl?.report.findings.some((f) => f.ruleId === 'R14_CUSTOM_POLICY')).toBe(false)
  })

  it('round-trips custom policies cleanly through storage helpers and zero-server #fl-rules share links', async () => {
    expect(DEFAULT_CUSTOM_POLICY_PRESETS.every((p) => p.enabled === false)).toBe(true)
    expect(isValidCustomPolicyRule(DEFAULT_CUSTOM_POLICY_PRESETS[0])).toBe(true)
    expect(isValidCustomPolicyRule({ id: 'bad', name: 'x', enabled: true, action: 'EVAL', severity: 'error' })).toBe(
      false,
    )

    let list = upsertCustomPolicy([], {
      name: '禁收茶水费',
      enabled: true,
      action: 'BLOCK_CHARGE',
      severity: 'error',
      keywordPattern: '茶水',
    })
    expect(list).toHaveLength(1)
    const id = list[0]!.id

    list = toggleCustomPolicy(list, id)
    expect(list[0]!.enabled).toBe(false)

    list = toggleCustomPolicy(list, id)
    expect(list[0]!.enabled).toBe(true)

    const hash = await encodeRuleShareHash({}, 'Finance Team Redlines', undefined, list)
    const decoded = await decodeRuleShareHash(hash, DEFAULT_RULES_PACK)
    expect(decoded?.valid).toBe(true)
    expect(decoded?.validCustomPolicies).toHaveLength(1)
    expect(decoded?.validCustomPolicies[0]?.name).toBe('禁收茶水费')
    expect(decoded?.bundle?.teamNote).toBe('Finance Team Redlines')

    list = deleteCustomPolicy(list, id)
    expect(list).toHaveLength(0)
  })
})
