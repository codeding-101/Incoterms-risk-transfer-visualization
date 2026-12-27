import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  buildThreeWayMemoText,
  reconcileThreeWayDocuments,
  type PackingListSummary,
} from '@/domain/audit/threeWayReconciler'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { parseXlsxBuffer } from '@/importers/excelImporter'
import {
  buildSamplePackingListXlsxBlob,
  parsePackingListFromSheets,
} from '@/importers/packingListParser'
import { ThreeWayReconcileDrawer } from '@/ui/components/ThreeWayReconcileDrawer'

describe('Phase 33: Three-Way Document Reconciliation (Packing List vs. Freight Bill)', () => {
  it('round-trips built-in sample Packing List .xlsx without double-counting TOTAL rows', async () => {
    const blob = await buildSamplePackingListXlsxBlob()
    const sheets = await parseXlsxBuffer(await blob.arrayBuffer())
    const parsed = parsePackingListFromSheets(sheets, 'sample-packing-list.xlsx')

    expect(parsed.invoiceOrBlRef).toBe('INV-2026-0509')
    expect(parsed.incoterm).toBe('CIF')
    expect(parsed.totalCartons).toBe(560) // 320 + 240, NOT 1120!
    expect(parsed.totalGrossWeightKg).toBe(24200) // 12800 + 11400
    expect(parsed.totalVolumeCbm).toBe(114.6) // 56.4 + 58.2
    expect(parsed.cargoValueMajor).toBe(340000)
    expect(parsed.cargoCurrency).toBe('USD')
    expect(parsed.containerNos).toEqual(['MSCU1234565', 'TCLU7654326'])
    expect(parsed.containerCount).toBe(2)
    expect(parsed.lineCount).toBe(2)
  })

  it('catches ghost-billed containers, container over-counts, inflated CBM/KG, Incoterm & ref mismatches and produces clean sync patches', () => {
    const fclShipment: ShipmentContext = {
      shipmentRef: 'NGB-2026-0509',
      forwarderName: 'Pacific Link Freight',
      incoterm: 'FOB',
      userRole: 'seller',
      transportMode: 'FCL',
      containerSize: '40HQ',
      containerCount: 3, // Billed 3 vs Packing List 2!
      blCount: 1,
      originPortCode: 'CNNGB',
      settlementCurrency: 'CNY',
      benchmarkFxRates: { USD: 7.15 },
    }

    const fclPl: PackingListSummary = {
      sourceFileName: 'PL-2026-0509.xlsx',
      invoiceOrBlRef: 'INV-2026-0509',
      incoterm: 'CIF',
      totalCartons: 560,
      totalGrossWeightKg: 24200,
      totalVolumeCbm: 114.6,
      containerNos: ['MSCU1234565', 'TCLU7654326'],
      containerCount: 2,
      lineCount: 2,
    }

    const fclItems: BillLineItem[] = [
      {
        id: 'f-1',
        rawName: 'Ocean Freight',
        currency: 'USD',
        unitPrice: 2000,
        quantity: 3,
        unit: 'per_container',
        billedAmount: 6000,
        containerNo: 'MSCU1234565',
      },
      {
        id: 'f-2',
        rawName: 'Chassis Split',
        currency: 'USD',
        unitPrice: 150,
        quantity: 1,
        unit: 'per_container',
        billedAmount: 150,
        containerNo: 'OOLU9988771', // Ghost container NOT on Packing List!
      },
    ]

    const fclReport = reconcileThreeWayDocuments({
      packingList: fclPl,
      shipment: fclShipment,
      billItems: fclItems,
    })

    expect(fclReport.status).toBe('discrepancies_found')
    expect(fclReport.ghostContainers).toEqual(['OOLU9988771'])
    expect(fclReport.discrepancies.some((d) => d.kind === 'container_ghost_billed')).toBe(true)
    expect(fclReport.discrepancies.some((d) => d.kind === 'container_count_mismatch')).toBe(true)
    expect(fclReport.discrepancies.some((d) => d.kind === 'incoterm_mismatch')).toBe(true)
    expect(fclReport.discrepancies.some((d) => d.kind === 'ref_mismatch')).toBe(true)
    expect(fclReport.suggestedShipmentPatch.containerCount).toBe(2)
    expect(fclReport.suggestedShipmentPatch.incoterm).toBe('CIF')
    expect(fclReport.evidenceStamp.shortCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/)

    // LCL / AIR inflated CBM & Weight detection
    const lclReport = reconcileThreeWayDocuments({
      packingList: {
        sourceFileName: 'LCL-PL.csv',
        totalCartons: 40,
        totalVolumeCbm: 4.5,
        totalGrossWeightKg: 820,
        containerNos: [],
        lineCount: 2,
      },
      shipment: {
        ...fclShipment,
        shipmentRef: 'SZX-LCL-01',
        incoterm: 'FOB',
        transportMode: 'LCL',
        containerSize: 'LCL',
        containerCount: 1,
        volumeCbm: 6.5,
      },
      billItems: [
        {
          id: 'l-1',
          rawName: 'LCL Ocean Freight',
          currency: 'USD',
          unitPrice: 55,
          quantity: 6.5, // Inflated vs 4.5 CBM -> +44.4% error!
          unit: 'per_cbm',
          billedAmount: 357.5,
        },
        {
          id: 'l-2',
          rawName: 'Air Express Supplement',
          currency: 'USD',
          unitPrice: 5,
          quantity: 1050, // Inflated vs 820 KG -> error!
          unit: 'per_kg',
          billedAmount: 5250,
        },
      ],
    })
    expect(lclReport.discrepancies.some((d) => d.kind === 'volume_cbm_inflated')).toBe(true)
    expect(lclReport.discrepancies.some((d) => d.kind === 'weight_kg_inflated')).toBe(true)
    expect(lclReport.suggestedShipmentPatch.volumeCbm).toBe(4.5)
    expect(lclReport.suggestedShipmentPatch.actualGrossWeightKg).toBe(820)

    // Clean match scenario + bilingual memo
    const cleanReport = reconcileThreeWayDocuments({
      packingList: {
        sourceFileName: 'CLEAN-PL.xlsx',
        invoiceOrBlRef: 'NGB-2026-0509',
        incoterm: 'CIF',
        totalCartons: 280,
        totalGrossWeightKg: 12000,
        totalVolumeCbm: 55,
        containerNos: ['MSCU1234565'],
        containerCount: 1,
        lineCount: 1,
      },
      shipment: { ...fclShipment, incoterm: 'CIF', containerCount: 1 },
      billItems: [{ ...fclItems[0]!, quantity: 1, billedAmount: 2000 }],
    })
    expect(cleanReport.status).toBe('matched')
    expect(cleanReport.discrepancies).toHaveLength(0)

    const zhMemo = buildThreeWayMemoText(fclReport, fclShipment, 'zh')
    expect(zhMemo).toContain('三单对碰核对说明')
    expect(zhMemo).toContain('OOLU9988771')
    const enMemo = buildThreeWayMemoText(cleanReport, fclShipment, 'en')
    expect(enMemo).toContain('THREE-WAY SHIPMENT RECONCILIATION NOTICE')
    expect(enMemo).toContain('match the freight bill')

    // Bilingual SSR rendering of ThreeWayReconcileDrawer
    for (const locale of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(
        <ThreeWayReconcileDrawer
          locale={locale}
          shipment={fclShipment}
          billItems={fclItems}
          onApplyShipmentPatch={() => {}}
        />,
      )
      expect(html).toContain('Three-Way')
      expect(html).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })
})
