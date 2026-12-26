import { describe, expect, it } from 'vitest'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { applyColumnMapping, detectColumnMapping } from '@/importers/columnMapper'
import { extractDebitNoteMetadata } from '@/importers/debitNoteMetadata'
import type { ParsedSheet } from '@/importers/tabularTypes'

describe('Phase 17 (v2.1): 2026 EU ETS Audit, Debit Note Auto-Metadata & Merged-B/L SOA Import', () => {
  it('flags phantom EU ETS / FuelEU surcharges on non-EU lanes (R12) and duplicates on EU lanes (R2)', () => {
    const usShipment: ShipmentContext = {
      incoterm: 'CIF',
      userRole: 'seller',
      transportMode: 'FCL',
      containerSize: '40HQ',
      containerCount: 2,
      blCount: 1,
      originPortCode: 'CNSHA',
      destinationRegion: 'US_WEST',
      settlementCurrency: 'USD',
      benchmarkFxRates: {},
    }

    const etsItems: BillLineItem[] = [
      {
        id: 'of-1',
        rawName: 'Ocean Freight',
        currency: 'USD',
        unitPrice: 2400,
        quantity: 2,
        unit: 'per_container',
        billedAmount: 4800,
      },
      {
        id: 'ets-1',
        rawName: 'EU ETS Carbon Surcharge',
        currency: 'USD',
        unitPrice: 120,
        quantity: 2,
        unit: 'per_container',
        billedAmount: 240,
      },
    ]

    const usReport = runFreightAudit({ shipment: usShipment, billItems: etsItems })
    const r12Ets = usReport.findings.find((f) => f.id === 'R12_EU_ETS_ets-1')
    expect(r12Ets).toBeDefined()
    expect(r12Ets?.severity).toBe('error')
    expect(r12Ets?.disputedAmountMinor).toBe(24000)

    // Legitimate EU route passes R12, but duplicate EU ETS + 欧盟碳排放税 triggers R2!
    const euShipment: ShipmentContext = { ...usShipment, destinationRegion: 'EUROPE' }
    const euReport = runFreightAudit({
      shipment: euShipment,
      billItems: [
        ...etsItems,
        {
          id: 'ets-dup',
          rawName: '欧盟碳排放附加费 (FuelEU)',
          currency: 'USD',
          unitPrice: 120,
          quantity: 2,
          unit: 'per_container',
          billedAmount: 240,
        },
      ],
    })
    expect(euReport.findings.some((f) => f.id.startsWith('R12_EU_ETS'))).toBe(false)
    expect(euReport.findings.some((f) => f.ruleId === 'R2_DUPLICATE')).toBe(true)
  })

  it('auto-extracts forwarder, B/L, container spec, POL, POD trade lane, Incoterm, CBM, and KG from Debit Note headers', () => {
    const sheet: ParsedSheet = {
      name: 'Debit Note',
      sourceType: 'xlsx',
      rows: [
        ['PACIFIC LINK FREIGHT CO., LTD. — DEBIT NOTE', '', '', ''],
        ['B/L No: PLF-NGB260509', 'Terms: CIF', '3x40HQ', 'POL: Ningbo (CNNGB)'],
        ['POD: Los Angeles (USLAX)', 'Volume: 52.5 CBM', 'Gross Wt: 18,400 KG', ''],
        ['费用项目', '币种', '单价', '金额'],
        ['THC', 'CNY', '1150', '3450'],
      ],
    }

    const mapping = detectColumnMapping(sheet)
    expect(mapping.headerRowIndex).toBe(3)

    const meta = extractDebitNoteMetadata(sheet, mapping.headerRowIndex)
    expect(meta.forwarderName).toBe('PACIFIC LINK FREIGHT CO., LTD.')
    expect(meta.shipmentRef).toBe('PLF-NGB260509')
    expect(meta.incoterm).toBe('CIF')
    expect(meta.transportMode).toBe('FCL')
    expect(meta.containerCount).toBe(3)
    expect(meta.containerSize).toBe('40HQ')
    expect(meta.originPortCode).toBe('CNNGB')
    expect(meta.destinationRegion).toBe('US_WEST')
    expect(meta.volumeCbm).toBe(52.5)
    expect(meta.actualGrossWeightKg).toBe(18400)
    expect(meta.detectedCount).toBe(8)

    // AIR letterhead variant
    const airSheet: ParsedSheet = {
      name: 'Air DN',
      sourceType: 'pdf',
      rows: [
        ['申通国际物流有限公司 对账单'],
        ['AWB No: 999-88776655', '上海浦东 -> 鹿特丹', 'AIR FREIGHT', '280 KG'],
        ['Charge', 'CCY', 'Amount'],
      ],
    }
    const airMeta = extractDebitNoteMetadata(airSheet, 2)
    expect(airMeta.transportMode).toBe('AIR')
    expect(airMeta.shipmentRef).toBe('999-88776655')
    expect(airMeta.originPortCode).toBe('CNSHA')
    expect(airMeta.destinationRegion).toBe('EUROPE')
  })

  it('forward-fills merged B/L cells in dirty Monthly SOAs and parses accounting parentheses negatives', () => {
    const dirtySoa: ParsedSheet = {
      name: 'June SOA',
      sourceType: 'xlsx',
      rows: [
        ['提单号', '费用项目', '币种', '单价', '数量', '原币金额'],
        ['COSU6391001', 'Ocean Freight', 'USD', '2200', '2', '4400'],
        ['', 'Origin THC', 'CNY', '1150', '2', '2300'],
        ['', 'DOC Fee', 'CNY', '500', '1', '500'],
        ['小计', '', '', '', '', ''],
        ['MAEU9022110', 'Ocean Freight', 'USD', '2100', '1', '2100'],
        ['', 'Credit Note Discount', 'USD', '(150.00)', '1', '(150.00)'],
      ],
    }

    const mapping = detectColumnMapping(dirtySoa)
    const mapped = applyColumnMapping(dirtySoa, mapping)

    expect(mapped.rows).toHaveLength(5)
    expect(mapped.rows[0]?.item.blNo).toBe('COSU6391001')
    expect(mapped.rows[1]?.item.blNo).toBe('COSU6391001')
    expect(mapped.rows[2]?.item.blNo).toBe('COSU6391001')
    expect(mapped.rows[3]?.item.blNo).toBe('MAEU9022110')
    expect(mapped.rows[4]?.item.blNo).toBe('MAEU9022110')
    expect(mapped.rows[4]?.item.unitPrice).toBe(-150)
    expect(mapped.rows[4]?.item.billedAmount).toBe(-150)
  })
})
