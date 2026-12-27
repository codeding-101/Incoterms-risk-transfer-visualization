import type { AuditReport, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { computeCurrencyBreakdown } from '@/domain/audit/currencyBreakdown'
import type { DDCalculationInput, DDCalculationResult } from '@/domain/dd/ddCalculator'
import { getDisputeReasonMeta } from '@/domain/dd/ddTemplates'
import { formatMoney, fromMinor } from '@/domain/primitives/money'

export type ExportLanguage = 'zh' | 'en' | 'bilingual'

export interface DisputeSheetInput {
  shipment: ShipmentContext
  billItems: BillLineItem[]
  report: AuditReport
  ddInput?: DDCalculationInput
  ddResult?: DDCalculationResult
  includeDD?: boolean
  language: ExportLanguage
  generatedDate?: string
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * Generates a polite, firm, itemized Dispute Sheet text ready to paste into WeChat, WhatsApp, or Email.
 */
export function buildDisputeText(input: DisputeSheetInput): string {
  const { shipment, report, ddResult, includeDD, language } = input
  const dateStr = input.generatedDate ?? getTodayIso()
  const ccy = report.settlementCurrency
  const ref = shipment.shipmentRef || 'N/A'
  const forwarder = shipment.forwarderName || (language === 'en' ? 'Logistics Partner' : '贵司/货代团队')

  const disputedLines = report.lineSummaries.filter(
    (l) => l.hardDisputedMinor > 0 || l.advisoryDisputedMinor > 0 || l.findings.length > 0,
  )
  const currencyBreakdown = computeCurrencyBreakdown(shipment, input.billItems, report)
  const showCurrencySplit =
    currencyBreakdown.isMultiCurrency || currencyBreakdown.totalFxMarkupLossMinor > 0

  const lines: string[] = []

  if (language === 'zh' || language === 'bilingual') {
    lines.push(`【物流费用核减与对账异议单】`)
    lines.push(`日期：${dateStr} ｜ 业务单号：${ref} ｜ 对账方：${forwarder}`)
    lines.push(
      `成交条款：${shipment.incoterm} (${shipment.userRole === 'seller' ? '卖方' : '买方'}) ｜ 运输：${
        shipment.transportMode === 'LCL'
          ? `LCL ${shipment.volumeCbm ?? 1} CBM`
          : shipment.transportMode === 'AIR'
            ? `AIR ${shipment.actualGrossWeightKg ?? '?'} KG / ${shipment.blCount} 票空运单`
            : shipment.transportMode === 'EXPRESS'
              ? `EXPRESS 国际快递 ${shipment.actualGrossWeightKg ?? '?'} KG / ${shipment.blCount} 票运单`
              : shipment.transportMode === 'RAIL'
                ? `RAIL 中欧班列 ${shipment.containerCount}×${shipment.containerSize ?? '40HQ'} / ${shipment.blCount} 票 SMGS`
                : `${shipment.containerCount}×${shipment.containerSize ?? '40HQ'} / ${shipment.blCount} 票提单`
      }`,
    )
    lines.push('')
    lines.push(`一、账单汇总`)
    lines.push(`- 账单实列总额：${formatMoney(report.totalBilledMinor, ccy)}`)
    lines.push(`- 确定性建议核减：${formatMoney(report.totalHardDisputedMinor, ccy)}`)
    if (report.totalAdvisoryDisputedMinor > 0) {
      lines.push(`- 市场基准议价参考：另含 ${formatMoney(report.totalAdvisoryDisputedMinor, ccy)}`)
    }
    lines.push(`- 核定建议应付：${formatMoney(report.auditedPayableMinor, ccy)}`)
    if (showCurrencySplit) {
      lines.push(`- 分币种付款与汇损拆解：`)
      for (const row of currencyBreakdown.rows) {
        const fxTag =
          row.fxMarkupLossMinor > 0
            ? `（含汇差损耗 ${formatMoney(row.fxMarkupLossMinor, ccy)}，账单均汇 ${row.weightedBilledFxRate} vs 基准 ${row.benchmarkFxRate}）`
            : ''
        lines.push(
          `   • ${row.currency}：原币实收 ${formatMoney(row.originalBilledMinor, row.currency)} → 审定建议付 ${formatMoney(row.suggestedOriginalPayableMinor, row.currency)}（折合 ${formatMoney(row.settlementPayableMinor, ccy)}）${fxTag}`,
        )
      }
    }
    lines.push('')
    lines.push(`二、逐项异议明细（共 ${disputedLines.length} 项）`)
    if (disputedLines.length === 0) {
      lines.push(`  未检出账单费用异常。`)
    } else {
      disputedLines.forEach((line, idx) => {
        const diff = line.hardDisputedMinor > 0 ? line.hardDisputedMinor : line.advisoryDisputedMinor
        const tag = line.hardDisputedMinor > 0 ? '建议核减' : '议价参考'
        lines.push(
          `${idx + 1}. ${line.rawName}｜实收 ${formatMoney(line.billedSettlementMinor, ccy)} → 建议应付 ${formatMoney(line.auditedPayableMinor, ccy)}（${tag} ${formatMoney(diff, ccy)}）`,
        )
        for (const f of line.findings) {
          lines.push(`   • [${f.ruleId}] ${f.titleZh}：${f.detailZh}`)
        }
      })
    }

    if (includeDD && ddResult) {
      const ddCcy = ddResult.currency
      lines.push('')
      lines.push(`三、滞港滞箱费 (D&D) 逐日核查结果`)
      if (ddResult.billedTotalMinor !== undefined) {
        lines.push(`- 账单实收 D&D：${formatMoney(ddResult.billedTotalMinor, ddCcy)}`)
      }
      lines.push(`- 按船东规则实算：${formatMoney(ddResult.strictTotalMinor, ddCcy)}`)
      lines.push(`- 剔除抗辩免责日后建议应付：${formatMoney(ddResult.auditedTotalMinor, ddCcy)}`)
      if (ddResult.overchargeVsBilledMinor !== undefined && ddResult.overchargeVsBilledMinor > 0) {
        lines.push(`- 建议核减/追回 D&D：${formatMoney(ddResult.overchargeVsBilledMinor, ddCcy)}`)
      }
      const excused = ddResult.days.filter((d) => d.status === 'disputed_excused')
      const uniqueExcused = Array.from(new Map(excused.map((d) => [d.date, d])).values())
      if (uniqueExcused.length > 0) {
        lines.push(`- 抗辩免责日期清单（共 ${uniqueExcused.length} 天）：`)
        for (const d of uniqueExcused) {
          const reason = d.disputeReason ? getDisputeReasonMeta(d.disputeReason).labelZh : '免责抗辩'
          lines.push(`   • ${d.date}：${reason}${d.disputeNote ? `（${d.disputeNote}）` : ''}`)
        }
      }
    }

    lines.push('')
    lines.push(`请贵司复核以上明细并更新对账单（Credit Note / Revised Debit Note），确认无误后我司将立即安排付款。感谢配合！`)
  }

  if (language === 'bilingual') {
    lines.push('')
    lines.push('============================================================')
    lines.push('')
  }

  if (language === 'en' || language === 'bilingual') {
    lines.push(`[FREIGHT INVOICE AUDIT & DISPUTE SHEET]`)
    lines.push(`Date: ${dateStr} | Ref: ${ref} | Counterparty: ${forwarder}`)
    lines.push(
      `Terms: ${shipment.incoterm} (${shipment.userRole}) | Shipment: ${
        shipment.transportMode === 'LCL'
          ? `LCL ${shipment.volumeCbm ?? 1} CBM`
          : shipment.transportMode === 'AIR'
            ? `AIR ${shipment.actualGrossWeightKg ?? '?'} KG / ${shipment.blCount} AWB`
            : shipment.transportMode === 'EXPRESS'
              ? `EXPRESS ${shipment.actualGrossWeightKg ?? '?'} KG / ${shipment.blCount} AWB`
              : shipment.transportMode === 'RAIL'
                ? `RAIL ${shipment.containerCount}×${shipment.containerSize ?? '40HQ'} / ${shipment.blCount} SMGS`
                : `${shipment.containerCount}×${shipment.containerSize ?? '40HQ'} / ${shipment.blCount} B/L`
      }`,
    )
    lines.push('')
    lines.push(`1. Invoice Audit Summary`)
    lines.push(`- Total Invoiced: ${formatMoney(report.totalBilledMinor, ccy)}`)
    lines.push(`- Hard Disputable Reduction: ${formatMoney(report.totalHardDisputedMinor, ccy)}`)
    if (report.totalAdvisoryDisputedMinor > 0) {
      lines.push(`- Market Benchmark Advisory: +${formatMoney(report.totalAdvisoryDisputedMinor, ccy)}`)
    }
    lines.push(`- Audited Payable Amount: ${formatMoney(report.auditedPayableMinor, ccy)}`)
    if (showCurrencySplit) {
      lines.push(`- Split-Currency Settlement Breakdown:`)
      for (const row of currencyBreakdown.rows) {
        const fxTag =
          row.fxMarkupLossMinor > 0
            ? ` (incl. FX markup ${formatMoney(row.fxMarkupLossMinor, ccy)}, avg FX ${row.weightedBilledFxRate} vs ref ${row.benchmarkFxRate})`
            : ''
        lines.push(
          `   • ${row.currency}: Billed ${formatMoney(row.originalBilledMinor, row.currency)} -> Suggested Wire ${formatMoney(row.suggestedOriginalPayableMinor, row.currency)} (${formatMoney(row.settlementPayableMinor, ccy)})${fxTag}`,
        )
      }
    }
    lines.push('')
    lines.push(`2. Itemized Discrepancies (${disputedLines.length} line(s))`)
    if (disputedLines.length === 0) {
      lines.push(`  No invoice discrepancies detected.`)
    } else {
      disputedLines.forEach((line, idx) => {
        const diff = line.hardDisputedMinor > 0 ? line.hardDisputedMinor : line.advisoryDisputedMinor
        const tag = line.hardDisputedMinor > 0 ? 'Dispute' : 'Advisory'
        lines.push(
          `${idx + 1}. ${line.rawName} | Billed ${formatMoney(line.billedSettlementMinor, ccy)} -> Payable ${formatMoney(line.auditedPayableMinor, ccy)} (${tag}: ${formatMoney(diff, ccy)})`,
        )
        for (const f of line.findings) {
          lines.push(`   • [${f.ruleId}] ${f.titleEn}: ${f.detailEn}`)
        }
      })
    }

    if (includeDD && ddResult) {
      const ddCcy = ddResult.currency
      lines.push('')
      lines.push(`3. Demurrage & Detention (D&D) Day-by-Day Verification`)
      if (ddResult.billedTotalMinor !== undefined) {
        lines.push(`- Carrier Billed D&D: ${formatMoney(ddResult.billedTotalMinor, ddCcy)}`)
      }
      lines.push(`- Strict Tariff Recalculation: ${formatMoney(ddResult.strictTotalMinor, ddCcy)}`)
      lines.push(`- Audited Payable (After Excused Days): ${formatMoney(ddResult.auditedTotalMinor, ddCcy)}`)
      if (ddResult.overchargeVsBilledMinor !== undefined && ddResult.overchargeVsBilledMinor > 0) {
        lines.push(`- Recoverable D&D Reduction: ${formatMoney(ddResult.overchargeVsBilledMinor, ddCcy)}`)
      }
      const excused = ddResult.days.filter((d) => d.status === 'disputed_excused')
      const uniqueExcused = Array.from(new Map(excused.map((d) => [d.date, d])).values())
      if (uniqueExcused.length > 0) {
        lines.push(`- Excusable Disputed Dates (${uniqueExcused.length} day(s)):`)
        for (const d of uniqueExcused) {
          const reason = d.disputeReason ? getDisputeReasonMeta(d.disputeReason).labelEn : 'Excusable delay'
          lines.push(`   • ${d.date}: ${reason}${d.disputeNote ? ` (${d.disputeNote})` : ''}`)
        }
      }
    }

    lines.push('')
    lines.push(
      `Kindly review the itemized discrepancies above and issue a revised Debit Note / Credit Note so we can process settlement promptly. Thank you.`,
    )
  }

  lines.push('')
  lines.push(
    language === 'en'
      ? `Generated locally by FreightLint (0 data uploaded). Figures are calculated from user inputs and reference rules; final settlement follows executed contracts and B/L terms.`
      : `本核减单由 FreightLint 本地确定性引擎生成（数据零上传）。金额依据录入数据与参考规则自动核算，正式结算请以合同与提单约定为准。`,
  )

  return lines.join('\n')
}

/**
 * Generates a styled multi-sheet Excel (.xlsx) Audit & Dispute Workbook locally via ExcelJS.
 */
export async function buildDisputeXlsxBuffer(input: DisputeSheetInput): Promise<ArrayBuffer> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const { shipment, billItems, report, ddResult, includeDD, language } = input
  const isEn = language === 'en'
  const ccy = report.settlementCurrency
  const wb = new ExcelJS.Workbook()
  wb.creator = 'FreightLint (Local-First)'
  wb.created = new Date()

  // Sheet 1: Summary & Line Comparison
  const s1 = wb.addWorksheet(isEn ? 'Audit Summary' : '账单核减汇总')
  s1.addRow([
    isEn ? 'FreightLint — Freight Bill Audit & Dispute Sheet' : 'FreightLint — 货代账单审计与核减异议单',
  ])
  s1.getRow(1).font = { bold: true, size: 14 }
  s1.addRow([
    isEn ? 'Shipment Ref' : '业务单号',
    shipment.shipmentRef || '-',
    isEn ? 'Forwarder' : '货代/对账方',
    shipment.forwarderName || '-',
    isEn ? 'Incoterm' : '贸易术语',
    `${shipment.incoterm} (${shipment.userRole})`,
  ])
  s1.addRow([
    isEn ? 'Total Invoiced' : '账单实列总额',
    formatMoney(report.totalBilledMinor, ccy),
    isEn ? 'Hard Disputable' : '确定性可核减',
    formatMoney(report.totalHardDisputedMinor, ccy),
    isEn ? 'Audited Payable' : '核定建议应付',
    formatMoney(report.auditedPayableMinor, ccy),
  ])
  s1.addRow([])

  const headerRow = s1.addRow(
    isEn
      ? ['Charge Name', 'Canonical Match', 'CCY', 'Unit Price', 'Qty', 'Unit', 'Billed Orig', 'Billed FX', `Billed (${ccy})`, `Disputed (${ccy})`, `Payable (${ccy})`, 'Audit Findings']
      : ['费用项目', '标准科目', '币种', '单价', '数量', '计费单位', '原币金额', '账单汇率', `折合实收 (${ccy})`, `建议核减 (${ccy})`, `核定应付 (${ccy})`, '审计问题说明'],
  )
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }

  const itemById = new Map(billItems.map((b) => [b.id, b]))
  for (const line of report.lineSummaries) {
    const raw = itemById.get(line.lineItemId)
    const findingsText = line.findings
      .map((f) => `[${f.ruleId}] ${isEn ? f.titleEn : f.titleZh}`)
      .join('; ')

    const row = s1.addRow([
      line.rawName,
      (isEn ? line.canonicalNameEn : line.canonicalNameZh) ?? '-',
      raw?.currency ?? ccy,
      raw?.unitPrice ?? 0,
      raw?.quantity ?? 1,
      raw?.unit ?? '-',
      raw?.billedAmount ?? 0,
      raw?.billedFxRate ?? 1,
      fromMinor(line.billedSettlementMinor, ccy),
      fromMinor(line.hardDisputedMinor, ccy),
      fromMinor(line.auditedPayableMinor, ccy),
      findingsText || (isEn ? 'Clean' : '正常'),
    ])

    if (line.hardDisputedMinor > 0) {
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF1F2' } }
    }
  }

  const currencyBreakdown = computeCurrencyBreakdown(shipment, billItems, report)
  if (currencyBreakdown.isMultiCurrency || currencyBreakdown.totalFxMarkupLossMinor > 0) {
    s1.addRow([])
    const splitTitle = s1.addRow([
      isEn ? 'Split-Currency Settlement & FX Exposure' : '分币种实收 / 审定应付 / 汇差拆解',
    ])
    splitTitle.font = { bold: true, size: 11 }
    const splitHeader = s1.addRow(
      isEn
        ? ['Orig CCY', 'Lines', 'Billed Orig', 'Suggested Wire (Orig)', 'Avg Billed FX', 'Benchmark FX', `FX Markup Loss (${ccy})`, `Audited Payable (${ccy})`]
        : ['原币种', '行数', '原币实收', '建议原币直付', '账单均汇', '基准汇率', `隐性汇差 (${ccy})`, `折合应付 (${ccy})`],
    )
    splitHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    splitHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }
    for (const r of currencyBreakdown.rows) {
      s1.addRow([
        r.currency,
        r.lineCount,
        fromMinor(r.originalBilledMinor, r.currency),
        fromMinor(r.suggestedOriginalPayableMinor, r.currency),
        r.weightedBilledFxRate,
        r.benchmarkFxRate,
        fromMinor(r.fxMarkupLossMinor, ccy),
        fromMinor(r.settlementPayableMinor, ccy),
      ])
    }
  }

  s1.columns.forEach((col) => {
    col.width = 18
  })
  if (s1.getColumn(1)) s1.getColumn(1).width = 28
  if (s1.getColumn(12)) s1.getColumn(12).width = 44

  // Sheet 2: Itemized Findings
  const s2 = wb.addWorksheet(isEn ? 'Findings Detail' : '异常明细清单')
  const h2 = s2.addRow(
    isEn
      ? ['Rule ID', 'Severity', 'Category', 'Title', 'Detail', `Disputable (${ccy})`, 'Advisory Only']
      : ['规则编号', '严重级别', '类别', '问题标题', '详细说明', `建议核减 (${ccy})`, '仅市场参考'],
  )
  h2.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }

  for (const f of report.findings) {
    s2.addRow([
      f.ruleId,
      f.severity.toUpperCase(),
      f.category,
      isEn ? f.titleEn : f.titleZh,
      isEn ? f.detailEn : f.detailZh,
      fromMinor(f.disputedAmountMinor, ccy),
      f.isAdvisory ? 'YES' : 'NO',
    ])
  }
  s2.getColumn(1).width = 22
  s2.getColumn(4).width = 32
  s2.getColumn(5).width = 65

  // Sheet 3: Optional D&D Daily Breakdown
  if (includeDD && ddResult) {
    const s3 = wb.addWorksheet(isEn ? 'D&D Daily Audit' : 'D&D 逐日重算明细')
    const h3 = s3.addRow(
      isEn
        ? ['Date', 'Phase', 'Status', 'Tier', `Daily Rate (${ddResult.currency})`, `Total (${ddResult.currency})`, 'Dispute Reason', 'Evidence Note']
        : ['日期', '阶段', '状态', '阶梯', `单柜日费率 (${ddResult.currency})`, `当日合计 (${ddResult.currency})`, '抗辩理由', '举证备注'],
    )
    h3.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    h3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }

    for (const day of ddResult.days) {
      const reasonMeta = day.disputeReason ? getDisputeReasonMeta(day.disputeReason) : null
      const row = s3.addRow([
        day.date,
        day.phase,
        day.status,
        day.tierIndex ? `T${day.tierIndex}` : '-',
        fromMinor(day.dailyRatePerContainerMinor, ddResult.currency),
        fromMinor(day.dailyTotalMinor, ddResult.currency),
        reasonMeta ? (isEn ? reasonMeta.labelEn : reasonMeta.labelZh) : '',
        day.disputeNote ?? '',
      ])
      if (day.status === 'disputed_excused') {
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } }
      }
    }
    s3.columns.forEach((col) => {
      col.width = 18
    })
    s3.getColumn(7).width = 30
    s3.getColumn(8).width = 36
  }

  const raw = await wb.xlsx.writeBuffer()
  const bytes = new Uint8Array(raw)
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
}
