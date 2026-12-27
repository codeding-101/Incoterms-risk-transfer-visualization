import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import {
  buildSingleBillGlVoucher,
  buildSoaBatchGlVoucher,
  serializeGlVoucherToCsv,
} from '@/domain/accounting/glVoucherExporter'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import {
  buildSingleBillPaymentInstruction,
  buildSoaBatchPaymentInstruction,
} from '@/domain/audit/paymentInstruction'
import type { BillLineItem, CustomPolicyRule, ShipmentContext } from '@/domain/audit/types'
import { DEFAULT_CONTRACT_RATE_CARDS } from '@/storage/contractRateCards'
import {
  PaymentInstructionView,
  SoaPaymentInstructionModal,
} from '@/ui/components/PaymentInstructionView'

const BASE_SHIPMENT: ShipmentContext = {
  shipmentRef: 'COSU639880100',
  forwarderName: 'Apex Global Logistics',
  incoterm: 'CIF',
  userRole: 'seller',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 1,
  blCount: 1,
  originPortCode: 'CNNGB',
  destinationRegion: 'US_WEST',
  settlementCurrency: 'CNY',
  benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
  fxMarkupThresholdBps: 150,
}

describe('Phase 36: Rule R18 Billing Compliance / Anti-Smurfing & IAS 2 / CAS 1 ERP GL Voucher', () => {
  it('blocks unauthorized late-payment interest (18a) and flags unverified >14d per_day lines (18c)', () => {
    const billItems: BillLineItem[] = [
      {
        id: 'ok-frt',
        rawName: 'Ocean Freight',
        currency: 'USD',
        unit: 'per_container',
        quantity: 1,
        unitPrice: 2800,
        billedAmount: 2800,
        billedFxRate: 7.15,
      },
      {
        id: 'late-int',
        rawName: '逾期滞纳金 Late Payment Interest',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 450,
        billedAmount: 450,
      },
      {
        id: 'long-dd',
        rawName: 'Storage Fee',
        currency: 'CNY',
        unit: 'per_day',
        quantity: 20,
        unitPrice: 120,
        billedAmount: 2400,
      },
      {
        id: 'short-dd',
        rawName: 'Yard Storage',
        currency: 'CNY',
        unit: 'per_day',
        quantity: 10,
        unitPrice: 100,
        billedAmount: 1000,
      },
    ]

    const report = runFreightAudit({ shipment: BASE_SHIPMENT, billItems })

    const lateFinding = report.findings.find((f) => f.id === 'R18_LATE_INTEREST_late-int')
    expect(lateFinding).toBeDefined()
    expect(lateFinding?.ruleId).toBe('R18_BILLING_COMPLIANCE_AUDIT')
    expect(lateFinding?.category).toBe('billing_compliance')
    expect(lateFinding?.severity).toBe('error')
    expect(lateFinding?.disputedAmountMinor).toBe(45000)

    const longPerDay = report.findings.find((f) => f.id === 'R18_LONG_PER_DAY_long-dd')
    expect(longPerDay).toBeDefined()
    expect(longPerDay?.severity).toBe('warning')
    expect(longPerDay?.isAdvisory).toBe(true)
    expect(longPerDay?.disputedAmountMinor).toBe(0)

    // <= 14 days should NOT trigger 18c
    expect(report.findings.some((f) => f.id === 'R18_LONG_PER_DAY_short-dd')).toBe(false)
  })

  it('catches split-line cap evasion (18b) without double-firing R14 and respects policy scope & cross-currency caps', () => {
    const policies: CustomPolicyRule[] = [
      {
        id: 'pol-hand-cap',
        name: '操作费单行封顶 CNY 800',
        enabled: true,
        canonicalId: 'handling_fee',
        action: 'MAX_LINE_TOTAL',
        severity: 'error',
        limitAmount: 800,
        limitCurrency: 'CNY',
        originPortCode: 'CNNGB',
        forwarderPattern: 'apex',
      },
      {
        id: 'pol-usd-cap',
        name: 'Special Dispatch Cap USD 100',
        enabled: true,
        keywordPattern: 'dispatch|courier',
        action: 'MAX_LINE_TOTAL',
        severity: 'error',
        limitAmount: 100,
        limitCurrency: 'USD',
      },
      {
        id: 'pol-wrong-port',
        name: 'CNSHA Only Cap',
        enabled: true,
        canonicalId: 'customs_clearance',
        action: 'MAX_LINE_TOTAL',
        severity: 'error',
        limitAmount: 200,
        limitCurrency: 'CNY',
        originPortCode: 'CNSHA',
      },
    ]

    // Case 1: Two Handling Fee lines of CNY 600 each -> each <= 800 (evades R14), combined = 1200 -> R18 disputes CNY 400!
    // Plus two USD dispatch lines ($70 + $60 = $130 > $100 cap) -> R18 catches cross-currency keyword split!
    // Plus two Customs Clearance lines at CNNGB (wrong-port policy for CNSHA) -> should NOT fire!
    const splitItems: BillLineItem[] = [
      {
        id: 'h-1',
        rawName: 'Handling Fee Part A',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 600,
        billedAmount: 600,
      },
      {
        id: 'h-2',
        rawName: '操作费分项 B (Handling)',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 600,
        billedAmount: 600,
      },
      {
        id: 'd-1',
        rawName: 'Special Dispatch 1',
        currency: 'USD',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 70,
        billedAmount: 70,
        billedFxRate: 7.15,
      },
      {
        id: 'd-2',
        rawName: 'Special Dispatch 2',
        currency: 'USD',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 60,
        billedAmount: 60,
        billedFxRate: 7.15,
      },
      {
        id: 'c-1',
        rawName: 'Export Customs Part 1',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 150,
        billedAmount: 150,
      },
      {
        id: 'c-2',
        rawName: 'Export Customs Part 2',
        currency: 'CNY',
        unit: 'per_bl',
        quantity: 1,
        unitPrice: 150,
        billedAmount: 150,
      },
    ]

    const report = runFreightAudit({
      shipment: BASE_SHIPMENT,
      billItems: splitItems,
      customPolicies: policies,
    })

    // Per-line R14 did NOT trigger on h-1 / h-2
    expect(report.findings.some((f) => f.ruleId === 'R14_CUSTOM_POLICY' && (f.lineItemId === 'h-1' || f.lineItemId === 'h-2'))).toBe(false)

    const evasionHandling = report.findings.find((f) => f.id === 'R18_SPLIT_EVASION_pol-hand-cap_h-2')
    expect(evasionHandling).toBeDefined()
    expect(evasionHandling?.severity).toBe('error')
    expect(evasionHandling?.disputedAmountMinor).toBe(40000) // CNY 1,200 - CNY 800 = CNY 400
    expect(evasionHandling?.relatedLineItemIds).toEqual(['h-1', 'h-2'])

    const evasionUsd = report.findings.find((f) => f.id === 'R18_SPLIT_EVASION_pol-usd-cap_d-2')
    expect(evasionUsd).toBeDefined()
    // $130 * 7.15 - $100 * 7.15 = $30 * 7.15 = CNY 214.50 = 21450 minor
    expect(evasionUsd?.disputedAmountMinor).toBe(21450)

    // Wrong-port policy MUST NOT trigger
    expect(report.findings.some((f) => f.id.includes('pol-wrong-port'))).toBe(false)

    // Case 2: One line already > cap (CNY 900 + CNY 300) -> R14 catches it; R18 MUST NOT double-fire
    const nonEvasionReport = runFreightAudit({
      shipment: BASE_SHIPMENT,
      billItems: [
        { id: 'big-1', rawName: 'Handling Fee', currency: 'CNY', unit: 'per_bl', quantity: 1, unitPrice: 900, billedAmount: 900 },
        { id: 'big-2', rawName: 'Handling Fee Extra', currency: 'CNY', unit: 'per_bl', quantity: 1, unitPrice: 300, billedAmount: 300 },
      ],
      customPolicies: policies,
    })
    expect(nonEvasionReport.findings.some((f) => f.ruleId === 'R14_CUSTOM_POLICY')).toBe(true)
    expect(nonEvasionReport.findings.some((f) => f.id.startsWith('R18_SPLIT_EVASION_'))).toBe(false)

    // Case 3: Combined <= cap (CNY 350 + CNY 350 = 700 <= 800) -> neither R14 nor R18 fires
    const underCapReport = runFreightAudit({
      shipment: BASE_SHIPMENT,
      billItems: [
        { id: 'sm-1', rawName: 'Handling Fee 1', currency: 'CNY', unit: 'per_bl', quantity: 1, unitPrice: 350, billedAmount: 350 },
        { id: 'sm-2', rawName: 'Handling Fee 2', currency: 'CNY', unit: 'per_bl', quantity: 1, unitPrice: 350, billedAmount: 350 },
      ],
      customPolicies: policies,
    })
    expect(underCapReport.findings.some((f) => f.id.startsWith('R18_SPLIT_EVASION_'))).toBe(false)
  })

  it('generates strictly balanced CAS_CN & IFRS_GAAP (IAS 2) GL vouchers for Single-Bill & Monthly SOA and formula-safe CSVs', () => {
    // 1) Single-Bill Seller (CAS_CN) on Demo 2
    const demo2 = DEMO_SCENARIOS[1]!
    const singleReport = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })
    const casVoucher = buildSingleBillGlVoucher({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      report: singleReport,
      standard: 'CAS_CN',
      voucherDate: '2026-12-27',
    })
    expect(casVoucher.isBalanced).toBe(true)
    expect(casVoucher.totalDebitMinor).toBe(singleReport.auditedPayableMinor)
    expect(casVoucher.totalCreditMinor).toBe(singleReport.auditedPayableMinor)
    expect(casVoucher.lines.some((l) => l.direction === 'DR' && l.accountCode === '6601.01')).toBe(true)
    expect(casVoucher.lines.some((l) => l.direction === 'DR' && l.accountCode === '6601.02')).toBe(true)
    expect(casVoucher.lines.some((l) => l.direction === 'CR' && l.accountCode === '2202.01')).toBe(true)
    expect(casVoucher.evidenceStamp.shortCode).toMatch(
      /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/,
    )

    // 2) Single-Bill Buyer (IFRS_GAAP — IAS 2 Inventory Capitalization + Dest + Exception D&D + VAT)
    const buyerShipment: ShipmentContext = {
      ...BASE_SHIPMENT,
      forwarderName: '=CMD|\'/C calc\'!A0', // adversarial CSV formula payload
      incoterm: 'FOB',
      userRole: 'buyer',
    }
    const buyerItems: BillLineItem[] = [
      { id: 'b-ocean', rawName: 'Ocean Freight', currency: 'USD', unit: 'per_container', quantity: 1, unitPrice: 2000, billedAmount: 2000, billedFxRate: 7.15 },
      { id: 'b-dthc', rawName: 'Destination THC', currency: 'CNY', unit: 'per_container', quantity: 1, unitPrice: 1200, billedAmount: 1200 },
      { id: 'b-dd', rawName: 'Demurrage Fee', currency: 'CNY', unit: 'per_day', quantity: 3, unitPrice: 300, billedAmount: 900 },
      { id: 'b-duty', rawName: 'Import Customs Duty', currency: 'CNY', unit: 'per_bl', quantity: 1, unitPrice: 500, billedAmount: 500 },
    ]
    const buyerReport = runFreightAudit({ shipment: buyerShipment, billItems: buyerItems })
    const ifrsVoucher = buildSingleBillGlVoucher({
      shipment: buyerShipment,
      billItems: buyerItems,
      report: buyerReport,
      standard: 'IFRS_GAAP',
      voucherDate: '2026-12-27',
    })
    expect(ifrsVoucher.isBalanced).toBe(true)
    expect(ifrsVoucher.totalDebitMinor).toBe(buyerReport.auditedPayableMinor)
    expect(ifrsVoucher.totalCreditMinor).toBe(buyerReport.auditedPayableMinor)
    expect(ifrsVoucher.lines.some((l) => l.accountCode === '1210')).toBe(true) // IAS 2 Capitalized Inventory
    expect(ifrsVoucher.lines.some((l) => l.accountCode === '6130')).toBe(true) // Destination Handling
    expect(ifrsVoucher.lines.some((l) => l.accountCode === '6190')).toBe(true) // Exception D&D
    expect(ifrsVoucher.lines.some((l) => l.accountCode === '1420')).toBe(true) // Tax/Duty Outlay
    expect(ifrsVoucher.lines.some((l) => l.direction === 'CR' && l.accountCode === '2010')).toBe(true)

    // Formula-injection hardened UTF-8 BOM CSV export
    const csvZh = serializeGlVoucherToCsv(ifrsVoucher, 'zh')
    expect(csvZh.startsWith('\uFEFF凭证日期,行号,借贷方向,科目代码')).toBe(true)
    expect(csvZh).toContain("'=CMD") // Neutralized with leading apostrophe
    expect(csvZh).not.toMatch(/,=CMD/)

    const csvEn = serializeGlVoucherToCsv(casVoucher, 'en')
    expect(csvEn.startsWith('\uFEFFVoucher Date,Line,Dr/Cr,Account Code')).toBe(true)
    expect(csvEn).toContain('6601.01')
    expect(csvEn).toContain('2202.01')

    // 3) Consolidated Monthly SOA GL Voucher + Bilingual React SSR Rendering
    const batch = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: MONTHLY_SOA_DEMO.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
      contractRateCards: DEFAULT_CONTRACT_RATE_CARDS,
    })
    const soaVoucher = buildSoaBatchGlVoucher({
      batch,
      forwarderName: MONTHLY_SOA_DEMO.forwarderName,
      standard: 'CAS_CN',
      voucherDate: '2026-12-27',
    })
    expect(soaVoucher.isBalanced).toBe(true)
    expect(soaVoucher.scope).toBe('soa')
    expect(soaVoucher.shipmentRefs.length).toBe(batch.totalShipments)
    expect(soaVoucher.totalDebitMinor).toBe(batch.auditedPayableMinor)
    expect(soaVoucher.totalCreditMinor).toBe(batch.auditedPayableMinor)

    const singlePay = buildSingleBillPaymentInstruction({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      report: singleReport,
    })
    const soaPay = buildSoaBatchPaymentInstruction({
      batch,
      forwarderName: MONTHLY_SOA_DEMO.forwarderName,
    })

    const NOOP = () => {}
    for (const locale of ['zh', 'en'] as const) {
      const viewHtml = renderToStaticMarkup(
        <PaymentInstructionView
          locale={locale}
          summary={singlePay}
          glVoucher={casVoucher}
          glStandard="CAS_CN"
          onChangeGlStandard={NOOP}
          wireFeeInput="180"
          onChangeWireFeeInput={NOOP}
        />,
      )
      expect(viewHtml).toContain(locale === 'zh' ? '借贷平 ✓' : 'BALANCED ✓')
      expect(viewHtml).toContain(locale === 'zh' ? '导出 ERP 凭证 CSV' : 'Export GL CSV')
      expect(viewHtml).toContain('6601.01')
      expect(viewHtml).toContain('2202.01')
      expect(viewHtml).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)

      const soaModalHtml = renderToStaticMarkup(
        <SoaPaymentInstructionModal
          locale={locale}
          summary={soaPay}
          glVoucher={soaVoucher}
          glStandard="CAS_CN"
          onChangeGlStandard={NOOP}
          wireFeeInput="180"
          onChangeWireFeeInput={NOOP}
          onClose={NOOP}
        />,
      )
      expect(soaModalHtml).toContain('2202.01')
      expect(soaModalHtml).toContain(locale === 'zh' ? '借贷平 ✓' : 'BALANCED ✓')
    }
  })
})
