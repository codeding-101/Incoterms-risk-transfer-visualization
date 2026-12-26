import type { ShipmentContext } from '@/domain/audit/types'
import type { QuoteComparisonResult } from '@/domain/quote/quoteComparator'
import { formatMoney, fromMinor } from '@/domain/primitives/money'

/**
 * Generates an executive Boss-Approval Quote Comparison Summary ready to paste into
 * WeChat, DingTalk, Feishu, Slack, or Email before booking.
 */
export function buildQuoteCompareSummaryText(
  result: QuoteComparisonResult,
  shipment: ShipmentContext,
  locale: 'zh' | 'en' = 'zh',
): string {
  const ccy = result.settlementCurrency
  const winner = result.offers.find((o) => o.offerId === result.winnerOfferId)
  const baits = result.offers.filter((o) => o.isLowBallBait)
  const modeDesc =
    shipment.transportMode === 'LCL'
      ? `LCL ${shipment.volumeCbm ?? 1} CBM`
      : shipment.transportMode === 'AIR'
        ? `AIR ${shipment.actualGrossWeightKg ?? 100} KG`
        : `${shipment.containerCount}×${shipment.containerSize ?? '40HQ'}`

  const lines: string[] = []
  if (locale === 'zh') {
    lines.push('【FreightLint 多货代订舱比价审批摘要】')
    lines.push(
      `航线/规格：${shipment.originPortCode || '不限起运港'} · ${modeDesc} · 统一拉齐币种 ${ccy}`,
    )
    if (winner) {
      lines.push(
        `推荐定标：${winner.forwarderName}（真实全包落地估算 ${formatMoney(winner.trueLandedTotalMinor, ccy)}，较最高价节省 ${formatMoney(result.spreadMinor, ccy)}）`,
      )
    }
    if (baits.length > 0) {
      lines.push(
        `低报价漏项警示：${baits.map((b) => `${b.forwarderName} 表面最低 ${formatMoney(b.quotedTotalMinor, ccy)}，但漏报 ${b.omittedCharges.length} 项必备港杂 (+${formatMoney(b.estimatedOmissionsMinor, ccy)}) 且含汇差溢价 ${formatMoney(b.fxMarkupExtraMinor, ccy)}，真实落地升至 ${formatMoney(b.trueLandedTotalMinor, ccy)}`).join('；')}`,
      )
    }
    lines.push('')
    lines.push('各竞价方拉齐排名（由低到高）：')
    result.offers.forEach((o) => {
      const tag = o.offerId === result.winnerOfferId ? ' [推荐定标]' : o.isLowBallBait ? ' [低报价漏项风险]' : ''
      lines.push(
        `#${o.trueRank} ${o.forwarderName}${tag}：真实落地 ${formatMoney(o.trueLandedTotalMinor, ccy)}（表面 ${formatMoney(o.quotedTotalMinor, ccy)} + 漏报补估 ${formatMoney(o.estimatedOmissionsMinor, ccy)}，其中汇差 ${formatMoney(o.fxMarkupExtraMinor, ccy)}）`,
      )
    })
  } else {
    lines.push('[FreightLint Pre-Booking Quote Comparison Approval Summary]')
    lines.push(
      `Spec: ${shipment.originPortCode || 'Any Origin'} · ${modeDesc} · Normalized CCY: ${ccy}`,
    )
    if (winner) {
      lines.push(
        `Recommended Award: #1 ${winner.forwarderName} (True Landed Est. ${formatMoney(winner.trueLandedTotalMinor, ccy)}, saves ${formatMoney(result.spreadMinor, ccy)} vs highest offer)`,
      )
    }
    if (baits.length > 0) {
      lines.push(
        `WARNING — Low-Ball Bait Exposed: ${baits.map((b) => `${b.forwarderName} appears cheapest at ${formatMoney(b.quotedTotalMinor, ccy)}, but omits ${b.omittedCharges.length} mandatory charge(s) (+${formatMoney(b.estimatedOmissionsMinor, ccy)}) plus ${formatMoney(b.fxMarkupExtraMinor, ccy)} hidden FX markup -> True Landed ${formatMoney(b.trueLandedTotalMinor, ccy)}`).join('; ')}`,
      )
    }
    lines.push('')
    lines.push('True Landed Cost Ranking:')
    result.offers.forEach((o) => {
      const tag = o.offerId === result.winnerOfferId ? ' [WINNER]' : o.isLowBallBait ? ' [LOW-BALL BAIT]' : ''
      lines.push(
        `#${o.trueRank} ${o.forwarderName}${tag}: True ${formatMoney(o.trueLandedTotalMinor, ccy)} (Surface ${formatMoney(o.quotedTotalMinor, ccy)} + Omitted ${formatMoney(o.estimatedOmissionsMinor, ccy)}, FX markup ${formatMoney(o.fxMarkupExtraMinor, ccy)})`,
      )
    })
  }

  return lines.join('\n')
}

/**
 * Generates a styled 2-sheet Excel (.xlsx) Forwarder Quote PK Comparison Workbook locally in-browser.
 */
export async function buildQuoteCompareWorkbook(
  result: QuoteComparisonResult,
  shipment: ShipmentContext,
  locale: 'zh' | 'en' = 'zh',
): Promise<Blob> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const wb = new ExcelJS.Workbook()
  wb.creator = 'FreightLint (Local-First)'
  wb.created = new Date()

  const isEn = locale === 'en'
  const ccy = result.settlementCurrency

  // Sheet 1: Normalized Side-by-Side Comparison Matrix
  const s1 = wb.addWorksheet(isEn ? 'Quote PK Matrix' : '多货代拉齐比价矩阵')
  s1.addRow([
    isEn
      ? `FreightLint Pre-Booking Quote PK (${shipment.originPortCode || 'ANY'} · ${shipment.transportMode} · ${ccy})`
      : `FreightLint 多货代订舱比价矩阵（${shipment.originPortCode || '不限港'} · ${shipment.transportMode} · 统一折合 ${ccy}）`,
  ])
  s1.getRow(1).font = { bold: true, size: 13 }
  s1.addRow([])

  const h1 = s1.addRow([
    isEn ? 'Normalized Charge' : '标准费用科目',
    isEn ? 'Mandatory' : '必备项',
    ...result.offers.map((o) =>
      `#${o.trueRank} ${o.forwarderName}${o.isLowBallBait ? (isEn ? ' [OMISSION RISK]' : ' [漏项风险]') : ''}`,
    ),
  ])
  h1.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }

  for (const row of result.matrixRows) {
    const excelRow = s1.addRow([
      isEn ? row.labelEn : row.labelZh,
      row.isMandatory ? (isEn ? 'YES' : '是') : '',
      ...result.offers.map((o) => {
        const val = row.byOfferMinor[o.offerId]
        const est = row.omittedEstimateByOfferMinor[o.offerId]
        if (val !== null && val !== undefined) return fromMinor(val, ccy)
        if (est) return `${isEn ? 'Omitted +' : '漏报预估 +'}${fromMinor(est, ccy)}`
        return '-'
      }),
    ])
    result.offers.forEach((o, idx) => {
      if (row.omittedEstimateByOfferMinor[o.offerId]) {
        const cell = excelRow.getCell(idx + 3)
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }
        cell.font = { bold: true, color: { argb: 'FF92400E' } }
      }
    })
  }

  s1.addRow([
    isEn ? 'Surface Quote Total' : '表面报价合计',
    '',
    ...result.offers.map((o) => fromMinor(o.quotedTotalMinor, ccy)),
  ]).font = { bold: true }

  s1.addRow([
    isEn ? '+ Estimated Omitted Fees' : '+ 漏报必备港杂估算',
    '',
    ...result.offers.map((o) => fromMinor(o.estimatedOmissionsMinor, ccy)),
  ])

  s1.addRow([
    isEn ? 'Included Hidden FX Markup' : '其中暗含汇率溢价',
    '',
    ...result.offers.map((o) => fromMinor(o.fxMarkupExtraMinor, ccy)),
  ])

  const totalRow = s1.addRow([
    isEn ? '= TRUE LANDED ESTIMATE' : '= 真实全包落地估算总价',
    '',
    ...result.offers.map((o) => fromMinor(o.trueLandedTotalMinor, ccy)),
  ])
  totalRow.font = { bold: true }
  totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } }

  s1.getColumn(1).width = 28
  s1.getColumn(2).width = 11
  for (let i = 0; i < result.offers.length; i++) {
    s1.getColumn(i + 3).width = 24
  }

  // Sheet 2: Raw Forwarder Quote Line Breakdown
  const s2 = wb.addWorksheet(isEn ? 'Raw Quote Items' : '各货代原始报价明细')
  const h2 = s2.addRow(
    isEn
      ? ['Forwarder', 'Rank', 'Raw Charge Name', 'CCY', 'Unit Price', 'Qty', 'Unit']
      : ['货代名称', '真实排名', '原始费用名称', '币种', '单价', '数量', '计费单位'],
  )
  h2.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }

  for (const o of result.offers) {
    for (const item of o.items) {
      s2.addRow([
        o.forwarderName,
        `#${o.trueRank}`,
        item.rawName,
        item.currency,
        item.unitPrice,
        item.quantity ?? '',
        item.unit,
      ])
    }
  }
  s2.columns.forEach((c) => {
    c.width = 18
  })
  s2.getColumn(1).width = 28
  s2.getColumn(3).width = 28

  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}
