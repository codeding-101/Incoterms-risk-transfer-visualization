import { getCalcDayTotals, type DDBatchSummary } from '@/domain/dd/ddBatchCalculator'
import { formatMoney, fromMinor } from '@/domain/primitives/money'
import type { ExportLanguage } from './disputeSheet'

export interface DDBatchExportMeta {
  portName?: string
  templateName?: string
  blNo?: string
  carrierName?: string
}

/**
 * Generates a formal multi-container D&D Dispute Letter (Chinese / English / Bilingual)
 * citing per-container timestamps, FMC pre-availability / working-day rules, and total refund request.
 */
export function buildDDBatchDisputeText(
  summary: DDBatchSummary,
  meta: DDBatchExportMeta,
  language: ExportLanguage = 'bilingual',
): string {
  const ccy = summary.currency
  const today = new Date().toISOString().slice(0, 10)
  const overbilled = summary.containers.filter((c) => c.status === 'overbilled')

  const lines: string[] = []
  if (language === 'zh' || language === 'bilingual') {
    lines.push('【FreightLint 多柜滞港滞箱费 (D&D) 逐箱复核与核减抗辩函】')
    lines.push(
      `日期：${today} | 目的港/费率模板：${meta.templateName || meta.portName || '自定义费率'} | 提单号：${meta.blNo || '—'}`,
    )
    lines.push(
      `合计箱数：${summary.containerCount} 柜（存在多收 ${summary.overbilledContainerCount} 柜${summary.fmcLateContainerCount > 0 ? `；另有 ${summary.fmcLateContainerCount} 柜超出 US FMC 46 CFR § 541.7 法定 30 日开票期，依法主张免付 ${formatMoney(summary.totalFmcStatutoryWaiverMinor, ccy)}` : ''}）`,
    )
    lines.push(
      `账单实收合计：${formatMoney(summary.totalBilledMinor, ccy)} | 船东规则复算：${formatMoney(summary.totalStrictMinor, ccy)} | 核定应付：${formatMoney(summary.totalAuditedMinor, ccy)} | 申请核减：${formatMoney(summary.totalRecoverableMinor, ccy)}`,
    )
    lines.push('')
    lines.push('一、存在多收的集装箱逐箱核对明细：')
    overbilled.forEach((c, idx) => {
      const t = getCalcDayTotals(c.calculation!)
      lines.push(
        `${idx + 1}. 箱号 ${c.row.containerNo}：卸船 ${c.row.dischargeDate}${c.row.availableDate ? `（可提日 ${c.row.availableDate}）` : ''} → 提重 ${c.row.gateOutFullDate} → 还空 ${c.row.emptyReturnDate} | 账单 ${formatMoney(c.billedMinor, ccy)} vs 核定 ${formatMoney(c.auditedMinor, ccy)} → 建议核减 ${formatMoney(c.recoverableMinor, ccy)}（滞港计费 ${t.billableDemurrage} 天 / 滞箱计费 ${t.billableDetention} 天 / 假日顺延 ${t.holidaySkips} 天 / 抗辩豁免 ${t.disputedDays} 天）`,
      )
    })
    lines.push('')
    lines.push('请贵司根据上述逐箱节点、免费期/法定节假日顺延规则及 FMC 未放行豁免条款重新签发 Credit Note 或更正账单。')
  }

  if (language === 'bilingual') {
    lines.push('')
    lines.push('------------------------------------------------------------')
    lines.push('')
  }

  if (language === 'en' || language === 'bilingual') {
    lines.push('[FreightLint Multi-Container Demurrage & Detention (D&D) Dispute Notice]')
    lines.push(
      `Date: ${today} | Tariff / Port: ${meta.templateName || meta.portName || 'Custom Tariff'} | B/L: ${meta.blNo || 'N/A'}`,
    )
    lines.push(
      `Containers Audited: ${summary.containerCount} (${summary.overbilledContainerCount} overbilled${summary.fmcLateContainerCount > 0 ? `; ${summary.fmcLateContainerCount} late >30d under 46 CFR § 541.7 — ${formatMoney(summary.totalFmcStatutoryWaiverMinor, ccy)} statutory waiver` : ''})`,
    )
    lines.push(
      `Total Invoiced: ${formatMoney(summary.totalBilledMinor, ccy)} | Strict Tariff: ${formatMoney(summary.totalStrictMinor, ccy)} | Audited Payable: ${formatMoney(summary.totalAuditedMinor, ccy)} | Disputed Reduction: ${formatMoney(summary.totalRecoverableMinor, ccy)}`,
    )
    lines.push('')
    lines.push('1. Overbilled Container Breakdown:')
    overbilled.forEach((c, idx) => {
      const t = getCalcDayTotals(c.calculation!)
      lines.push(
        `${idx + 1}. ${c.row.containerNo}: Discharge ${c.row.dischargeDate}${c.row.availableDate ? ` (Avail ${c.row.availableDate})` : ''} -> Gate-Out ${c.row.gateOutFullDate} -> Empty Return ${c.row.emptyReturnDate} | Billed ${formatMoney(c.billedMinor, ccy)} vs Audited ${formatMoney(c.auditedMinor, ccy)} -> Credit Requested ${formatMoney(c.recoverableMinor, ccy)} (Dem ${t.billableDemurrage}d / Det ${t.billableDetention}d / Holiday Skips ${t.holidaySkips}d / Excused ${t.disputedDays}d)`,
      )
    })
    lines.push('')
    lines.push(
      'Kindly review the container-level audit schedule above (including applicable working-day free time, port holiday exclusions, and FMC 46 CFR Part 541 availability rules) and issue a revised invoice / Credit Note.',
    )
  }

  return lines.join('\n')
}

/**
 * Generates a styled 2-sheet Excel (.xlsx) Multi-Container D&D Dispute Package locally in-browser.
 */
export async function buildDDBatchDisputeWorkbook(
  summary: DDBatchSummary,
  meta: DDBatchExportMeta,
): Promise<Blob> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'FreightLint v2.9 (Local-First)'
  workbook.created = new Date()

  const ccy = summary.currency

  // Sheet 1: Per-Container D&D Summary
  const ws1 = workbook.addWorksheet('Container D&D Audit')
  ws1.columns = [
    { header: 'Container No.', key: 'cntr', width: 16 },
    { header: 'Discharge', key: 'disch', width: 13 },
    { header: 'Available (FMC)', key: 'avail', width: 14 },
    { header: 'Gate-Out Full', key: 'gateOut', width: 13 },
    { header: 'Empty Return', key: 'emptyRet', width: 13 },
    { header: 'Invoice Date', key: 'invDate', width: 13 },
    { header: 'FMC 46 CFR §541.7', key: 'fmcStatus', width: 18 },
    { header: 'Billable Dem Days', key: 'demDays', width: 16 },
    { header: 'Billable Det Days', key: 'detDays', width: 16 },
    { header: 'Holiday/Disputed Skips', key: 'skips', width: 20 },
    { header: `Billed (${ccy})`, key: 'billed', width: 15 },
    { header: `Strict Tariff (${ccy})`, key: 'strict', width: 17 },
    { header: `Audited Payable (${ccy})`, key: 'audited', width: 18 },
    { header: `Recoverable (${ccy})`, key: 'recoverable', width: 17 },
    { header: 'Status', key: 'status', width: 14 },
  ]

  const headerRow = ws1.getRow(1)
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }

  for (const c of summary.containers) {
    const t = c.calculation ? getCalcDayTotals(c.calculation) : null
    const fmcText = c.fmcObligationEliminated
      ? `LATE +${c.fmcDaysOverdue}d (§541.5)`
      : c.fmcDaysToInvoice !== undefined
        ? `OK (${c.fmcDaysToInvoice}/30d)`
        : ''
    const added = ws1.addRow({
      cntr: c.row.containerNo,
      disch: c.row.dischargeDate,
      avail: c.row.availableDate || '',
      gateOut: c.row.gateOutFullDate,
      emptyRet: c.row.emptyReturnDate,
      invDate: c.row.invoiceIssueDate || '',
      fmcStatus: fmcText,
      demDays: t?.billableDemurrage ?? 0,
      detDays: t?.billableDetention ?? 0,
      skips: t ? t.holidaySkips + t.disputedDays : 0,
      billed: fromMinor(c.billedMinor, ccy),
      strict: fromMinor(c.strictMinor, ccy),
      audited: fromMinor(c.auditedMinor, ccy),
      recoverable: fromMinor(c.recoverableMinor, ccy),
      status: c.status.toUpperCase(),
    })

    if (c.status === 'overbilled') {
      added.getCell('recoverable').font = { bold: true, color: { argb: 'FFBE123C' } }
    }
    if (c.fmcObligationEliminated) {
      added.getCell('fmcStatus').font = { bold: true, color: { argb: 'FFBE123C' } }
    }
  }

  const totalRow = ws1.addRow({
    cntr: `TOTAL (${summary.containerCount})`,
    disch: meta.templateName || '',
    avail: '',
    gateOut: '',
    emptyRet: '',
    invDate: '',
    fmcStatus:
      summary.fmcLateContainerCount > 0
        ? `${summary.fmcLateContainerCount} LATE (§541.5)`
        : '',
    demDays: summary.totalBillableDemurrageDays,
    detDays: summary.totalBillableDetentionDays,
    skips: '',
    billed: fromMinor(summary.totalBilledMinor, ccy),
    strict: fromMinor(summary.totalStrictMinor, ccy),
    audited: fromMinor(summary.totalAuditedMinor, ccy),
    recoverable: fromMinor(summary.totalRecoverableMinor, ccy),
    status: `${summary.overbilledContainerCount} OVERBILLED`,
  })
  totalRow.font = { bold: true }
  totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } }

  // Sheet 2: Day-by-Day Calendar Proof (for all overbilled containers)
  const ws2 = workbook.addWorksheet('Day-by-Day Calendar Proof')
  ws2.columns = [
    { header: 'Container No.', key: 'cntr', width: 16 },
    { header: 'Phase', key: 'phase', width: 13 },
    { header: 'Date (UTC)', key: 'date', width: 13 },
    { header: 'Day Type', key: 'status', width: 18 },
    { header: 'Billable Day #', key: 'dayIdx', width: 14 },
    { header: `Daily Rate (${ccy})`, key: 'rate', width: 15 },
    { header: 'Note / Reason', key: 'note', width: 32 },
  ]
  const h2 = ws2.getRow(1)
  h2.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }

  for (const c of summary.containers) {
    if (!c.calculation || c.status !== 'overbilled') continue
    for (const day of c.calculation.days) {
      ws2.addRow({
        cntr: c.row.containerNo,
        phase: day.phase.toUpperCase(),
        date: day.date,
        status: day.status,
        dayIdx: day.chargeableDayNumber ?? '',
        rate: fromMinor(day.dailyTotalMinor, ccy),
        note: day.disputeReason ? `${day.disputeReason}${day.disputeNote ? `: ${day.disputeNote}` : ''}` : '',
      })
    }
  }

  const buffer = await workbook.xlsx.writeBuffer()
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}
