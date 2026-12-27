import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import {
  buildPaymentInstructionText,
  buildSingleBillPaymentInstruction,
  buildSoaBatchPaymentInstruction,
} from '@/domain/audit/paymentInstruction'
import { DEFAULT_CONTRACT_RATE_CARDS } from '@/storage/contractRateCards'
import {
  PaymentInstructionView,
  SoaPaymentInstructionModal,
} from '@/ui/components/PaymentInstructionView'

describe('Phase 35: Treasury Multi-Currency Wire Splitter & Payment Authorization Slip', () => {
  it('splits single-bill payables by currency, applies SWIFT wire fee break-even logic, and formats bilingual Treasury memos', () => {
    const demo2 = DEMO_SCENARIOS[1]! // CIF Ningbo with USD FX markup (7.45 vs 7.15) + CNY lines
    const report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })

    // With CNY 180 SWIFT fee: USD FX markup (~CNY 2,160+) >> 180 -> recommends wire_direct!
    const directRes = buildSingleBillPaymentInstruction({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      report,
      foreignWireFeeInSettlementMajor: 180,
    })
    expect(directRes.scope).toBe('single')
    expect(directRes.wires.length).toBe(2) // USD + CNY
    const usdWire = directRes.wires.find((w) => w.currency === 'USD')!
    const cnyWire = directRes.wires.find((w) => w.currency === 'CNY')!
    expect(usdWire.recommendation).toBe('wire_direct')
    expect(usdWire.fxMarkupSavedMinor).toBeGreaterThan(18000)
    expect(directRes.netDirectWireSavingsMinor).toBe(
      directRes.totalGrossFxMarkupSavedMinor - 18000,
    )
    expect(cnyWire.estimatedBankWireFeeMinor).toBe(0)
    expect(cnyWire.recommendation).toBe('wire_direct')
    expect(directRes.evidenceStamp.shortCode).toMatch(
      /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/,
    )

    // With extreme SWIFT wire fee (CNY 5,000 > FX markup): recommends settle_local instead!
    const highFeeRes = buildSingleBillPaymentInstruction({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      report,
      foreignWireFeeInSettlementMajor: 5000,
    })
    const usdHighFee = highFeeRes.wires.find((w) => w.currency === 'USD')!
    expect(usdHighFee.recommendation).toBe('settle_local')
    expect(highFeeRes.netDirectWireSavingsMinor).toBe(0)

    const zhMemo = buildPaymentInstructionText(directRes, {
      payerCompany: 'Ningbo Export Co.',
      bankAccountNote: 'HSBC HK · SWIFT HSBCHKHHHKH',
      locale: 'zh',
    })
    expect(zhMemo).toContain('财务多币种付汇核准指令单')
    expect(zhMemo).toContain('HSBC HK')
    expect(zhMemo).toContain(directRes.evidenceStamp.shortCode)

    const enMemo = buildPaymentInstructionText(highFeeRes, { locale: 'en' })
    expect(enMemo).toContain('TREASURY MULTI-CURRENCY WIRE PAYMENT AUTHORIZATION')
    expect(enMemo).toContain('SETTLE IN LOCAL CCY')
  })

  it('consolidates an entire Monthly SOA batch into unified per-currency wires and renders A4 Treasury views cleanly in zh & en', () => {
    const batch = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: MONTHLY_SOA_DEMO.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
      contractRateCards: DEFAULT_CONTRACT_RATE_CARDS,
    })

    const soaPay = buildSoaBatchPaymentInstruction({
      batch,
      forwarderName: MONTHLY_SOA_DEMO.forwarderName,
      foreignWireFeeInSettlementMajor: 180,
    })

    expect(soaPay.scope).toBe('soa')
    expect(soaPay.shipmentRefs.length).toBe(batch.totalShipments)
    expect(soaPay.wires.length).toBeGreaterThanOrEqual(2) // Consolidated USD + CNY wires across all B/Ls
    expect(soaPay.totalApprovedPayableMinor).toBe(batch.auditedPayableMinor)

    const NOOP = () => {}
    for (const locale of ['zh', 'en'] as const) {
      const viewHtml = renderToStaticMarkup(
        <PaymentInstructionView
          locale={locale}
          summary={soaPay}
          payerCompany="Ningbo Export Co."
          wireFeeInput="180"
          onChangeWireFeeInput={NOOP}
        />,
      )
      expect(viewHtml).toContain(soaPay.evidenceStamp.shortCode)
      expect(viewHtml).toContain(MONTHLY_SOA_DEMO.forwarderName)
      expect(viewHtml).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)

      const modalHtml = renderToStaticMarkup(
        <SoaPaymentInstructionModal
          locale={locale}
          summary={soaPay}
          wireFeeInput="180"
          onChangeWireFeeInput={NOOP}
          onClose={NOOP}
        />,
      )
      expect(modalHtml).toContain('TREASURY MULTI-CURRENCY WIRE AUTHORIZATION')
    }
  })
})
