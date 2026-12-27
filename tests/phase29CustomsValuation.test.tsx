import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import {
  buildCustomsBrokerMemoText,
  evaluateCustomsValuation,
  inferDefaultCustomsRegime,
} from '@/domain/customs/customsValuation'
import { CustomsValuationPanel } from '@/ui/components/CustomsValuationPanel'

const MIXED_SHIPMENT: ShipmentContext = {
  shipmentRef: 'VAL-2026-8801',
  forwarderName: 'Global Liner Forwarder',
  incoterm: 'FOB',
  userRole: 'buyer',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 1,
  blCount: 1,
  originPortCode: 'CNNGB',
  destinationPortCode: 'USLAX',
  destinationRegion: 'US_WEST',
  settlementCurrency: 'USD',
  benchmarkFxRates: { EUR: 1.08, CNY: 0.14 },
  fxMarkupThresholdBps: 150,
}

const MIXED_ITEMS: BillLineItem[] = [
  {
    id: 'v-thc',
    rawName: 'Origin THC',
    currency: 'USD',
    unitPrice: 200,
    quantity: 1,
    unit: 'per_container',
    billedAmount: 200,
  },
  {
    id: 'v-of',
    rawName: 'Ocean Freight',
    currency: 'USD',
    unitPrice: 2000,
    quantity: 1,
    unit: 'per_container',
    billedAmount: 2000,
  },
  {
    id: 'v-dthc',
    rawName: 'Destination THC (DTHC)',
    currency: 'USD',
    unitPrice: 500,
    quantity: 1,
    unit: 'per_container',
    billedAmount: 500,
  },
  {
    id: 'v-dd',
    rawName: 'Port Demurrage Fee',
    currency: 'USD',
    unitPrice: 300,
    quantity: 1,
    unit: 'per_shipment',
    billedAmount: 300,
  },
  {
    id: 'v-misc-post',
    rawName: 'Destination Brokerage Fee',
    currency: 'USD',
    unitPrice: 100,
    quantity: 1,
    unit: 'per_bl',
    billedAmount: 100,
  },
  {
    id: 'v-unknown',
    rawName: 'Special Coordination Levy',
    currency: 'USD',
    unitPrice: 150,
    quantity: 1,
    unit: 'per_shipment',
    billedAmount: 150,
  },
]

describe('Phase 29: Customs Valuation & Freight Duty-Base Reconciler (WTO Art. 8)', () => {
  it('infers default import jurisdiction accurately from destination port and region', () => {
    expect(inferDefaultCustomsRegime({ ...MIXED_SHIPMENT, destinationPortCode: 'USLAX' })).toBe('US_CBP')
    expect(inferDefaultCustomsRegime({ ...MIXED_SHIPMENT, destinationPortCode: 'NLRTM' })).toBe('EU_UCC')
    expect(inferDefaultCustomsRegime({ ...MIXED_SHIPMENT, destinationPortCode: 'GBFXT' })).toBe('UK_HMRC')
    expect(inferDefaultCustomsRegime({ ...MIXED_SHIPMENT, destinationPortCode: 'AUMEL' })).toBe('AU_ABF')
    expect(
      inferDefaultCustomsRegime({
        ...MIXED_SHIPMENT,
        destinationPortCode: undefined,
        destinationRegion: 'EUROPE',
      }),
    ).toBe('EU_UCC')
    expect(
      inferDefaultCustomsRegime({
        ...MIXED_SHIPMENT,
        destinationPortCode: undefined,
        destinationRegion: 'UK',
      }),
    ).toBe('UK_HMRC')
    expect(
      inferDefaultCustomsRegime({
        ...MIXED_SHIPMENT,
        destinationPortCode: undefined,
        destinationRegion: 'AUSTRALIA',
      }),
    ).toBe('AU_ABF')
    expect(
      inferDefaultCustomsRegime({
        ...MIXED_SHIPMENT,
        destinationPortCode: undefined,
        destinationRegion: 'SE_ASIA',
      }),
    ).toBe('CHINA_GACC')
  })

  it('computes exact BigInt dutiable vs non-dutiable splits and compounded Duty+VAT savings across US CBP, EU UCC, China GACC & AU ABF', () => {
    const report = runFreightAudit({ shipment: MIXED_SHIPMENT, billItems: MIXED_ITEMS })

    // 1. US CBP (FOB basis): excludes Ocean Freight (2000), DTHC (500), Demurrage (300), Brokerage (100) = $2,900 non-dutiable
    //    Origin THC ($200) is dutiable; Special Coordination Levy ($150) is review_required.
    //    At 10% duty / 0% VAT -> Duty overpayment avoided = $290.00 (29000 minor)
    const usRes = evaluateCustomsValuation({
      shipment: { ...MIXED_SHIPMENT, incoterm: 'CIF' },
      billItems: MIXED_ITEMS,
      report,
      regimeId: 'US_CBP',
      dutyRatePct: 10,
      importVatRatePct: 0,
      useAuditedPayable: false,
    })
    expect(usRes.dutiableMinor).toBe(20000)
    expect(usRes.nonDutiableMinor).toBe(290000)
    expect(usRes.reviewRequiredMinor).toBe(15000)
    expect(usRes.overpaidDutyAvoidedMinor).toBe(29000)
    expect(usRes.overpaidVatAvoidedMinor).toBe(0)
    expect(usRes.totalTaxOverpaymentAvoidedMinor).toBe(29000)
    expect(usRes.incotermWarningEn).toContain('19 CFR § 152.103')

    // 2. EU UCC (CIF basis): Origin THC ($200) + Ocean Freight ($2000) = $2,200 dutiable;
    //    DTHC ($500) + Demurrage ($300) + Brokerage ($100) = $900 non-dutiable.
    //    At 10% Duty + 20% Compounded VAT:
    //      Duty saved = 900 * 10% = $90.00 (9000 minor)
    //      Compounded VAT saved = (900 + 90) * 20% = $198.00 (19800 minor)
    //      Total tax saved = $288.00 (28800 minor)
    const euRes = evaluateCustomsValuation({
      shipment: { ...MIXED_SHIPMENT, incoterm: 'FOB', destinationRegion: 'EUROPE' },
      billItems: MIXED_ITEMS,
      report,
      regimeId: 'EU_UCC',
      dutyRatePct: 10,
      importVatRatePct: 20,
      useAuditedPayable: false,
    })
    expect(euRes.dutiableMinor).toBe(220000)
    expect(euRes.nonDutiableMinor).toBe(90000)
    expect(euRes.overpaidDutyAvoidedMinor).toBe(9000)
    expect(euRes.overpaidVatAvoidedMinor).toBe(19800)
    expect(euRes.totalTaxOverpaymentAvoidedMinor).toBe(28800)
    expect(euRes.incotermWarningZh).toContain('FOB')

    // 3. China GACC (CIF basis) on CIF shipment triggers double-counting advisory
    const cnRes = evaluateCustomsValuation({
      shipment: { ...MIXED_SHIPMENT, incoterm: 'CIF' },
      billItems: MIXED_ITEMS,
      report,
      regimeId: 'CHINA_GACC',
      useAuditedPayable: true,
    })
    expect(cnRes.incotermWarningZh).toContain('重复加报')
    expect(cnRes.evidenceStamp.shortCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/)

    // 4. Australia ABF (FOB Duty / VoTI 10% GST):
    //    Ocean Freight ($2000) -> gst_only; DTHC+DD+Brokerage ($900) -> non_dutiable
    //    Duty saved (5% of $2900) = $145.00 (14500 minor)
    //    GST saved (10% of $900 + $145) = $104.50 (10450 minor)
    const auRes = evaluateCustomsValuation({
      shipment: MIXED_SHIPMENT,
      billItems: [
        ...MIXED_ITEMS,
        {
          id: 'v-ams',
          rawName: 'AMS Filing',
          currency: 'USD',
          unitPrice: 35,
          quantity: 1,
          unit: 'per_bl',
          billedAmount: 35,
        },
      ],
      report: runFreightAudit({
        shipment: MIXED_SHIPMENT,
        billItems: [
          ...MIXED_ITEMS,
          {
            id: 'v-ams',
            rawName: 'AMS Filing',
            currency: 'USD',
            unitPrice: 35,
            quantity: 1,
            unit: 'per_bl',
            billedAmount: 35,
          },
        ],
      }),
      regimeId: 'AU_ABF',
      dutyRatePct: 5,
      importVatRatePct: 10,
      useAuditedPayable: false,
    })
    expect(auRes.gstOnlyMinor).toBe(200000)
    expect(auRes.nonDutiableMinor).toBe(93500) // 900 + 35 AMS
    expect(auRes.overpaidDutyAvoidedMinor).toBe(14675) // 5% of 2935.00 = 146.75
    expect(auRes.overpaidVatAvoidedMinor).toBe(10818) // 10% of (935 + 146.75) = 108.175 -> HALF_UP 108.18
  })

  it('builds bilingual Customs Broker Split Memo and renders CustomsValuationPanel cleanly in zh & en', () => {
    const report = runFreightAudit({ shipment: MIXED_SHIPMENT, billItems: MIXED_ITEMS })
    const res = evaluateCustomsValuation({
      shipment: MIXED_SHIPMENT,
      billItems: MIXED_ITEMS,
      report,
      regimeId: 'AU_ABF',
      useAuditedPayable: false,
    })

    const zhMemo = buildCustomsBrokerMemoText(res, MIXED_SHIPMENT, 'zh')
    expect(zhMemo).toContain('关务报关运费拆分说明函')
    expect(zhMemo).toContain(res.evidenceStamp.shortCode)
    expect(zhMemo).toContain('[仅GST]')
    expect(zhMemo).toContain('[扣减免税]')
    expect(zhMemo).toContain('[待核实]')

    const enMemo = buildCustomsBrokerMemoText(res, MIXED_SHIPMENT, 'en')
    expect(enMemo).toContain('CUSTOMS BROKER FREIGHT VALUATION SPLIT MEMO')
    expect(enMemo).toContain('[GST-ONLY]')
    expect(enMemo).toContain('[NON-DUTIABLE]')

    for (const locale of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(
        <CustomsValuationPanel
          locale={locale}
          shipment={MIXED_SHIPMENT}
          billItems={MIXED_ITEMS}
          report={report}
        />,
      )
      expect(html).toContain('SHA-256:')
      expect(html).toContain('19 CFR § 152.103')
      expect(html).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })
})
