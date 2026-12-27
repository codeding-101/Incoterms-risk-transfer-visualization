import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { buildDisputeText } from '@/exporters/disputeSheet'
import { FormalClaimLetterView } from '@/ui/components/FormalClaimLetterView'

describe('Phase 30: Cross-Border Express (DHL/FedEx/UPS) & China-Europe Rail (R17)', () => {
  it('audits EXPRESS invoices across R7 (÷5000 CW), R17 FSC >30%, zero-duty & high disbursement fees, maritime fees & RAS/AHS proofs', () => {
    const shipment: ShipmentContext = {
      shipmentRef: 'DHL-9920188421',
      forwarderName: 'DHL Express CN',
      incoterm: 'DDP',
      userRole: 'seller',
      transportMode: 'EXPRESS',
      containerCount: 1,
      blCount: 1,
      volumeCbm: 0.4, // 0.4 * 200 = 80 KG volumetric CW
      actualGrossWeightKg: 55,
      destinationRegion: 'US_WEST',
      settlementCurrency: 'USD',
      benchmarkFxRates: { CNY: 0.14, EUR: 1.08 },
      fxMarkupThresholdBps: 150,
    }

    const billItems: BillLineItem[] = [
      {
        id: 'exp-1',
        rawName: 'DHL Freight 国际快递运费',
        currency: 'USD',
        unitPrice: 8,
        quantity: 95, // Overbilled vs 80 KG (÷5000) -> R7!
        unit: 'per_kg',
        billedAmount: 760,
      },
      {
        id: 'exp-2',
        rawName: 'Express Fuel Surcharge (FSC)',
        currency: 'USD',
        unitPrice: 34, // 34% > 30% -> R17a!
        quantity: 1,
        unit: 'percentage',
        billedAmount: 258.4,
      },
      {
        id: 'exp-3',
        rawName: 'Duty Tax Disbursement Fee',
        currency: 'USD',
        unitPrice: 45, // Zero duty outlay on bill -> R17b hard error!
        quantity: 1,
        unit: 'per_shipment',
        billedAmount: 45,
      },
      {
        id: 'exp-4',
        rawName: 'Origin THC',
        currency: 'USD',
        unitPrice: 120, // Maritime port charge on Express -> R17c hard error!
        quantity: 1,
        unit: 'per_shipment',
        billedAmount: 120,
      },
      {
        id: 'exp-5',
        rawName: 'Remote Area Surcharge (RAS)',
        currency: 'USD',
        unitPrice: 42,
        quantity: 1,
        unit: 'per_shipment',
        billedAmount: 42,
      },
      {
        id: 'exp-6',
        rawName: 'Additional Handling Oversize (AHS)',
        currency: 'USD',
        unitPrice: 68,
        quantity: 1,
        unit: 'per_shipment',
        billedAmount: 68,
      },
      {
        id: 'exp-7',
        rawName: 'Address Correction Fee',
        currency: 'USD',
        unitPrice: 24,
        quantity: 1,
        unit: 'per_shipment',
        billedAmount: 24,
      },
    ]

    const report = runFreightAudit({ shipment, billItems })

    // R7 caught Express 95 KG vs 80 KG (÷5000)
    expect(report.findings.some((f) => f.id === 'R7_CW_exp-1')).toBe(true)
    // R17a Express FSC >30%
    expect(report.findings.some((f) => f.id === 'R17_EXP_FSC_exp-2')).toBe(true)
    // R17b Disbursement Fee with zero duty outlay
    const disbErr = report.findings.find((f) => f.id === 'R17_EXP_DISB_NODUTY_exp-3')
    expect(disbErr?.severity).toBe('error')
    expect(disbErr?.disputedAmountMinor).toBe(4500)
    // R17c Maritime THC on Express
    const seaErr = report.findings.find((f) => f.id === 'R17_EXP_MARITIME_exp-4')
    expect(seaErr?.severity).toBe('error')
    expect(seaErr?.disputedAmountMinor).toBe(12000)
    // R17d RAS, AHS & Address Correction advisories
    expect(report.findings.some((f) => f.id === 'R17_EXP_VERIFY_exp-5')).toBe(true)
    expect(report.findings.some((f) => f.id === 'R17_EXP_VERIFY_exp-6')).toBe(true)
    expect(report.findings.some((f) => f.id === 'R17_EXP_VERIFY_exp-7')).toBe(true)

    // Also test implied FSC > 30% & high disbursement fee WITH actual duty outlay
    const withDutyReport = runFreightAudit({
      shipment,
      billItems: [
        { ...billItems[0]!, quantity: 80, billedAmount: 640 },
        {
          id: 'exp-fsc-flat',
          rawName: 'Express Fuel Surcharge (FSC)',
          currency: 'USD',
          unitPrice: 230, // 230 / 640 = 35.9% > 30%
          quantity: 1,
          unit: 'per_shipment',
          billedAmount: 230,
        },
        {
          id: 'exp-duty',
          rawName: 'Import Customs Duty & VAT',
          currency: 'USD',
          unitPrice: 500,
          quantity: 1,
          unit: 'per_shipment',
          billedAmount: 500,
        },
        {
          id: 'exp-disb-high',
          rawName: 'Disbursement Fee',
          currency: 'USD',
          unitPrice: 75, // > max(3% of 500 = 15, $35) = $35 -> warning!
          quantity: 1,
          unit: 'per_shipment',
          billedAmount: 75,
        },
      ],
    })
    expect(withDutyReport.findings.some((f) => f.id === 'R17_EXP_FSC_IMPLIED_exp-fsc-flat')).toBe(true)
    expect(withDutyReport.findings.some((f) => f.id === 'R17_EXP_DISB_HIGH_exp-disb-high')).toBe(true)

    // Dispute Sheet formats EXPRESS cleanly
    const text = buildDisputeText({
      shipment,
      billItems,
      report,
      language: 'bilingual',
    })
    expect(text).toContain('EXPRESS 国际快递 55 KG')
    expect(text).toContain('EXPRESS 55 KG / 1 AWB')
  })

  it('audits built-in China-Europe Rail (Demo 6) across R17 maritime blockers, R3 per-SMGS, R2 SMGS+DOC overlap & A4 letter rendering', () => {
    const railDemo = DEMO_SCENARIOS.find((d) => d.id === 'demo-rail-crexpress')!
    expect(railDemo).toBeDefined()
    expect(railDemo.shipment.transportMode).toBe('RAIL')

    const report = runFreightAudit({
      shipment: railDemo.shipment,
      billItems: railDemo.billItems,
    })

    // R17 blocks LSS & EU ETS maritime surcharges on Rail
    expect(report.findings.some((f) => f.id === 'R17_RAIL_MARITIME_rail-2')).toBe(true)
    expect(report.findings.some((f) => f.id === 'R17_RAIL_MARITIME_rail-3')).toBe(true)
    // R17 warns on elevated border transshipment fee ($580/cntr > $450/cntr)
    expect(report.findings.some((f) => f.id === 'R17_RAIL_TRANSSHIP_rail-6')).toBe(true)
    // R3 catches SMGS per-waybill billed ×2 containers
    expect(report.findings.some((f) => f.id === 'R3_UNIT_rail-4')).toBe(true)
    // R2 catches SMGS + DOC conflict in bl_document_fee
    expect(report.findings.some((f) => f.ruleId === 'R2_DUPLICATE')).toBe(true)
    // R6 does not emit false seaport benchmarks on Rail
    expect(report.findings.some((f) => f.category === 'benchmark')).toBe(false)

    // Formal A4 claim letter renders RAIL SMGS format cleanly in zh & en
    for (const language of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(
        <FormalClaimLetterView
          language={language}
          includeDD={false}
          companyName="Xi'an Trade Co."
          contactName="Finance Audit"
          shipment={railDemo.shipment}
          billItems={railDemo.billItems}
          report={report}
        />,
      )
      expect(html).toContain('RAIL 2×40HQ / 1 SMGS')
      expect(html).toContain('SHA-256:')
      expect(html).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })
})
