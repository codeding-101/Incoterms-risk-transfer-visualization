import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import type { ShipmentContext } from '@/domain/audit/types'
import { applyColumnMapping, detectColumnMapping } from '@/importers/columnMapper'
import { parseCsvBuffer } from '@/importers/csvImporter'
import { extractDebitNoteMetadata } from '@/importers/debitNoteMetadata'
import { clusterPdfTextItems, type PdfTextItem } from '@/importers/pdfImporter'
import { normalizeFullWidthText } from '@/importers/textNormalize'
import { parseFreightText } from '@/importers/textParser'
import type { ParsedSheet } from '@/importers/tabularTypes'
import { DemoBar } from '@/ui/components/DemoBar'
import { ShipmentContextPanel } from '@/ui/components/ShipmentContextPanel'
import { BillEditorTable } from '@/ui/components/BillEditorTable'

const NOOP = () => {}
const BANNED_SLANG_RE = /翻车|钓鱼|宰客|套路|暴利加严体检|踩坑|割韭菜|大冤种|坑爹|杀猪盘/

const BASE_SHIPMENT: ShipmentContext = {
  shipmentRef: 'NGB-DIRTY-20261229',
  forwarderName: 'Pacific Link Freight',
  incoterm: 'CIF',
  userRole: 'seller',
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 2,
  blCount: 1,
  originPortCode: 'CNNGB',
  destinationRegion: 'EUROPE',
  settlementCurrency: 'CNY',
  benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
  fxMarkupThresholdBps: 150,
}

describe('Phase 48 (v5.1.0): UX Progressive Disclosure & Real-World Dirty-Bill Golden Fixtures', () => {
  it('Fixture 1: normalizes full-width Chinese ERP digits, punctuation, accounting parens & WeChat text', () => {
    expect(normalizeFullWidthText('￥１，１５０．００　（２５０．００）　２×４０＇ＨＱ')).toBe(
      "￥1,150.00 (250.00) 2×40'HQ",
    )

    const dirtySheet: ParsedSheet = {
      name: 'FullWidthERP',
      sourceType: 'xlsx',
      rows: [
        ['费用名称', '币种', '计费单位', '数量', '单价', '金额'],
        ['THC 码头操作费', 'ＣＮＹ', "４０＇ＲＦ", '２', '￥１，１５０．００', '￥２，３００．００'],
        ['THC 重复冲红', 'ＣＮＹ', '４０ＲＦ', '１', '（１，１５０．００）', '（１，１５０．００）'],
        ['Ocean Freight', 'ＵＳＤ', "４０＇ＨＱ", '２', '＄２，４００．００', '＄４，８００．００'],
      ],
    }

    const mapping = detectColumnMapping(dirtySheet)
    expect(mapping.headerRowIndex).toBe(0)
    const mapped = applyColumnMapping(dirtySheet, mapping, { shipment: BASE_SHIPMENT })
    expect(mapped.rows).toHaveLength(3)
    expect(mapped.rows[0]!.item.currency).toBe('CNY')
    expect(mapped.rows[0]!.item.unit).toBe('per_container')
    expect(mapped.rows[0]!.item.quantity).toBe(2)
    expect(mapped.rows[0]!.item.unitPrice).toBe(1150)
    expect(mapped.rows[0]!.item.billedAmount).toBe(2300)
    expect(mapped.rows[1]!.item.billedAmount).toBe(-1150)
    expect(mapped.rows[2]!.item.currency).toBe('USD')
    expect(mapped.rows[2]!.item.billedAmount).toBe(4800)

    // Full-width WeChat paste with thousands comma & full-width parentheses credit
    const pasted = parseFreightText(
      '海运费　ＵＳＤ　２，４００×２，ＴＨＣ　￥１，１５０．００×２；滞箱冲红　（２５０．００）',
      { shipment: BASE_SHIPMENT },
    )
    expect(pasted).toHaveLength(3)
    expect(pasted[0]!.currency).toBe('USD')
    expect(pasted[0]!.unitPrice).toBe(2400)
    expect(pasted[0]!.quantity).toBe(2)
    expect(pasted[0]!.billedAmount).toBe(4800)
    expect(pasted[1]!.currency).toBe('CNY')
    expect(pasted[1]!.unitPrice).toBe(1150)
    expect(pasted[1]!.billedAmount).toBe(2300)
    expect(pasted[2]!.billedAmount).toBe(-250)
  })

  it('Fixture 2: detects embedded per-row currency inside amount cells (both titled & headerless sheets)', () => {
    const titledNoCurrencyCol: ParsedSheet = {
      name: 'EmbeddedCurrency',
      sourceType: 'csv',
      rows: [
        ['Charge Description', 'Qty', 'Amount'],
        ['Ocean Freight', '2', 'USD 4,800.00'],
        ['EU ETS Carbon Surcharge', '2', 'EUR 140.00'],
        ['THC Origin', '2', '￥2,300.00'],
      ],
    }

    const mapping1 = detectColumnMapping(titledNoCurrencyCol)
    expect(mapping1.headerRowIndex).toBe(0)
    const mapped1 = applyColumnMapping(titledNoCurrencyCol, mapping1, { shipment: BASE_SHIPMENT })
    expect(mapped1.rows.map((r) => [r.item.currency, r.item.billedAmount])).toEqual([
      ['USD', 4800],
      ['EUR', 140],
      ['CNY', 2300],
    ])

    // Headerless dirty paste/CSV with currency embedded inside amount cell
    const headerless: ParsedSheet = {
      name: 'Headerless',
      sourceType: 'csv',
      rows: [
        ['Ocean Freight', 'USD 2,400.00'],
        ['EU ETS', '€70.00'],
        ['DOC Fee', '￥450.00'],
      ],
    }
    const mapping2 = detectColumnMapping(headerless)
    expect(mapping2.headerRowIndex).toBe(-1)
    const mapped2 = applyColumnMapping(headerless, mapping2, { shipment: BASE_SHIPMENT })
    expect(mapped2.rows).toHaveLength(3)
    expect(mapped2.rows.map((r) => [r.item.currency, r.item.billedAmount])).toEqual([
      ['USD', 2400],
      ['EUR', 70],
      ['CNY', 450],
    ])
  })

  it('Fixture 3: suppresses multi-section currency subtotals without dropping genuine charge rows', () => {
    const multiSectionSheet: ParsedSheet = {
      name: 'MultiSectionSubtotals',
      sourceType: 'xlsx',
      rows: [
        ['费用名称', '币种', '金额'],
        ['Total Ocean Freight', 'USD', '4800.00'],
        ['Total USD', 'USD', '4800.00'],
        ['USD Subtotal', 'USD', '4800.00'],
        ['THC 码头操作费', 'CNY', '2300.00'],
        ['DOC 文件费', 'CNY', '450.00'],
        ['Sub-Total (CNY)', 'CNY', '2750.00'],
        ['RMB Subtotal', 'CNY', '2750.00'],
        ['税费小计', 'CNY', '165.00'],
        ['应付总计', 'CNY', '37070.00'],
      ],
    }

    const mapping = detectColumnMapping(multiSectionSheet)
    const mapped = applyColumnMapping(multiSectionSheet, mapping, { shipment: BASE_SHIPMENT })
    expect(mapped.rows).toHaveLength(3)
    expect(mapped.rows.map((r) => r.item.rawName)).toEqual([
      'Total Ocean Freight',
      'THC 码头操作费',
      'DOC 文件费',
    ])
    expect(mapped.skippedRows.filter((s) => s.reason === 'footer')).toHaveLength(6)
  })

  it('Fixture 4: round-trips real GBK/GB18030 Chinese Windows Excel CSV bytes into audited findings', async () => {
    // Raw GBK bytes for:
    // 费用名称,币种,金额
    // 海运费,USD,2400
    // 文件费,CNY,950
    const gbkBytes = new Uint8Array([
      // 费(B7 D1) 用(D3 C3) 名(C3 FB) 称(B3 C6) , 币(B1 D2) 种(D6 D6) , 金(BD F0) 额(B6 EE) \n
      0xb7, 0xd1, 0xd3, 0xc3, 0xc3, 0xfb, 0xb3, 0xc6, 0x2c, 0xb1, 0xd2, 0xd6, 0xd6, 0x2c, 0xbd, 0xf0, 0xb6, 0xee, 0x0a,
      // 海(BA A3) 运(D4 CB) 费(B7 D1) ,USD,2400\n
      0xba, 0xa3, 0xd4, 0xcb, 0xb7, 0xd1, 0x2c, 0x55, 0x53, 0x44, 0x2c, 0x32, 0x34, 0x30, 0x30, 0x0a,
      // 文(CE C4) 件(BC FE) 费(B7 D1) ,CNY,950\n
      0xce, 0xc4, 0xbc, 0xfe, 0xb7, 0xd1, 0x2c, 0x43, 0x4e, 0x59, 0x2c, 0x39, 0x35, 0x30, 0x0a,
    ])

    const sheets = await parseCsvBuffer(gbkBytes.buffer, 'windows-gbk.csv')
    expect(sheets).toHaveLength(1)
    expect(sheets[0]!.rows[0]).toEqual(['费用名称', '币种', '金额'])

    const mapping = detectColumnMapping(sheets[0]!)
    expect(mapping.headerRowIndex).toBe(0)
    const mapped = applyColumnMapping(sheets[0]!, mapping, { shipment: BASE_SHIPMENT })
    expect(mapped.rows).toHaveLength(2)
    expect(mapped.rows[0]!.item.rawName).toBe('海运费')
    expect(mapped.rows[0]!.item.currency).toBe('USD')
    expect(mapped.rows[1]!.item.rawName).toBe('文件费')
    expect(mapped.rows[1]!.item.billedAmount).toBe(950)

    // Audited against Ningbo port benchmark: DOC CNY 950 triggers R6 benchmark advisory
    const report = runFreightAudit({
      shipment: BASE_SHIPMENT,
      billItems: mapped.rows.map((r) => r.item),
    })
    expect(report.findings.some((f) => f.ruleId === 'R6_INCOTERM_BENCHMARK')).toBe(true)
  })

  it('Fixture 5: extracts reefer, apostrophe container, CR Express RAIL & DHL EXPRESS metadata', () => {
    const reeferSheet: ParsedSheet = {
      name: 'ReeferDN',
      sourceType: 'pdf',
      rows: [
        ['PACIFIC LINK LOGISTICS CO., LTD — DEBIT NOTE'],
        ["B/L NO：COSU88991122   TERM：ＣＩＦ   POL：NINGBO   QTY：２×４０＇ＲＦ"],
        ['费用名称', '币种', '金额'],
      ],
    }
    const reeferMeta = extractDebitNoteMetadata(reeferSheet, 2)
    expect(reeferMeta.shipmentRef).toBe('COSU88991122')
    expect(reeferMeta.incoterm).toBe('CIF')
    expect(reeferMeta.originPortCode).toBe('CNNGB')
    expect(reeferMeta.transportMode).toBe('FCL')
    expect(reeferMeta.containerCount).toBe(2)
    expect(reeferMeta.containerSize).toBe('40RF')

    const railSheet: ParsedSheet = {
      name: 'RailDN',
      sourceType: 'xlsx',
      rows: [
        ['Sino-Euro CR Express Logistics — 中欧班列费用账单'],
        ["SMGS NO: CRX-2026-8899  3*40'GP  POL: SHANGHAI  POD: HAMBURG"],
        ['Charge', 'Currency', 'Amount'],
      ],
    }
    const railMeta = extractDebitNoteMetadata(railSheet, 2)
    expect(railMeta.shipmentRef).toBe('CRX-2026-8899')
    expect(railMeta.transportMode).toBe('RAIL')
    expect(railMeta.containerCount).toBe(3)
    expect(railMeta.containerSize).toBe('40GP')
    expect(railMeta.destinationRegion).toBe('EUROPE')

    const expressSheet: ParsedSheet = {
      name: 'ExpressDN',
      sourceType: 'pdf',
      rows: [
        ['DHL Express Worldwide — Invoice'],
        ['WAYBILL NO: 8829104421  DAP  125 KG'],
        ['Description', 'Currency', 'Amount'],
      ],
    }
    const expMeta = extractDebitNoteMetadata(expressSheet, 2)
    expect(expMeta.shipmentRef).toBe('8829104421')
    expect(expMeta.transportMode).toBe('EXPRESS')
    expect(expMeta.incoterm).toBe('DAP')
    expect(expMeta.actualGrossWeightKg).toBe(125)
  })

  it('Fixture 6: strips PDF pagination & print-timestamp footers before column anchor snapping', () => {
    const pdfItems: PdfTextItem[] = [
      // Header row at y=700
      { str: 'Charge Name', x: 40, y: 700, width: 70 },
      { str: 'Currency', x: 240, y: 700, width: 45 },
      { str: 'Amount', x: 360, y: 700, width: 45 },
      // Data row 1 at y=680
      { str: 'Ocean Freight', x: 40, y: 680, width: 75 },
      { str: 'USD', x: 242, y: 680, width: 25 },
      { str: '4,800.00', x: 362, y: 680, width: 48 },
      // Data row 2 at y=660
      { str: 'DOC Fee', x: 40, y: 660, width: 45 },
      { str: 'CNY', x: 242, y: 660, width: 25 },
      { str: '450.00', x: 362, y: 660, width: 38 },
      // Polluting multi-fragment footer chrome at y=40 (with mismatched X coordinates!)
      { str: 'Printed on 2026-12-29 14:30', x: 110, y: 40, width: 110 },
      { str: 'Page 1 of 2', x: 295, y: 40, width: 55 },
      { str: '第 1 页 共 2 页', x: 450, y: 40, width: 65 },
    ]

    const rows = clusterPdfTextItems(pdfItems)
    expect(rows).toEqual([
      ['Charge Name', 'Currency', 'Amount'],
      ['Ocean Freight', 'USD', '4,800.00'],
      ['DOC Fee', 'CNY', '450.00'],
    ])
  })

  it('Fixture 7: renders de-cluttered DemoBar, progressive-disclosure ShipmentContextPanel & 3-step empty card in zh & en', () => {
    const emptyReport = runFreightAudit({ shipment: BASE_SHIPMENT, billItems: [] })

    for (const locale of ['zh', 'en'] as const) {
      // 1. DemoBar: 4 direct flagship buttons + <select> containing remaining 4 specialized scenarios
      const demoBarHtml = renderToStaticMarkup(
        <DemoBar
          locale={locale}
          scenarios={DEMO_SCENARIOS}
          activeScenarioId="demo-ngb-fcl-cif"
          onSelectScenario={NOOP}
          onResetBlank={NOOP}
        />,
      )
      expect(demoBarHtml).toContain('<select')
      expect(demoBarHtml).toContain(locale === 'zh' ? '更多场景 (4)' : 'More (4)')
      expect(demoBarHtml).toContain(locale === 'zh' ? 'CIF 宁波整柜' : 'CIF Ningbo FCL')
      expect(demoBarHtml).toContain(locale === 'zh' ? '跨境快递 DHL' : 'Express DHL')
      expect(demoBarHtml).not.toMatch(BANNED_SLANG_RE)

      // 2. ShipmentContextPanel: collapsed advanced section by default, compact chips + FX guardrail still visible
      const ctxHtml = renderToStaticMarkup(
        <ShipmentContextPanel
          locale={locale}
          shipment={{ ...BASE_SHIPMENT, benchmarkFxRates: { USD: 9.8, EUR: 7.75 } }}
          onChange={NOOP}
        />,
      )
      expect(ctxHtml).toContain('aria-expanded="false"')
      expect(ctxHtml).toContain(locale === 'zh' ? '更多参数' : 'More Params')
      expect(ctxHtml).toContain('EUR 7.75')
      expect(ctxHtml).toContain('6.5–8.5')
      // Advanced input placeholder should NOT clutter initial collapsed view
      expect(ctxHtml).not.toContain('COSU639100188')
      expect(ctxHtml).not.toMatch(BANNED_SLANG_RE)

      // 3. BillEditorTable empty bill state: 3-step onboarding card
      const emptyBillHtml = renderToStaticMarkup(
        <BillEditorTable
          locale={locale}
          activeTab="bill"
          onTabChange={NOOP}
          shipment={BASE_SHIPMENT}
          billItems={[]}
          quoteItems={[]}
          report={emptyReport}
          selectedLineId={null}
          onSelectLine={NOOP}
          onChangeBillItems={NOOP}
          onChangeQuoteItems={NOOP}
          onOpenPasteModal={NOOP}
          onOpenFileModal={NOOP}
        />,
      )
      expect(emptyBillHtml).toContain('01')
      expect(emptyBillHtml).toContain('02')
      expect(emptyBillHtml).toContain('03')
      expect(emptyBillHtml).toContain(
        locale === 'zh' ? '导入 Excel / CSV / PDF' : 'Import Excel / CSV / PDF',
      )
      expect(emptyBillHtml).toContain(
        locale === 'zh' ? '粘贴微信 / 邮件费用' : 'Paste Email / Chat Text',
      )
      expect(emptyBillHtml).toContain(
        locale === 'zh' ? '手动录入费用明细' : 'Add Charge Row Manually',
      )
      expect(emptyBillHtml).not.toMatch(BANNED_SLANG_RE)
    }
  })
})
