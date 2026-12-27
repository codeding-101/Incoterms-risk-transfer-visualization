import { fromMinor } from '@/domain/primitives/money'
import {
  computeLedgerAnalytics,
  getEffectiveDisputeStatus,
  getEffectiveRealizedMinor,
  type LedgerRecord,
} from '@/storage/auditLedger'

/**
 * Generates a management-ready multi-sheet Excel (.xlsx) Vendor Governance & Audit Ledger Report
 * locally in the browser (Forwarder Integrity Scorecard + All Audited Invoices with Credit Note Recovery).
 */
export async function buildLedgerManagementWorkbook(
  records: LedgerRecord[],
  locale: 'zh' | 'en' = 'zh',
): Promise<Blob> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const wb = new ExcelJS.Workbook()
  wb.creator = 'FreightLint v2.7 (Local-First)'
  wb.created = new Date()

  const isEn = locale === 'en'
  const analytics = computeLedgerAnalytics(records)

  // Sheet 1: Forwarder Integrity Scorecard
  const s1 = wb.addWorksheet(isEn ? 'Forwarder Scorecard' : '货代诚信评分卡')
  s1.columns = [
    { header: isEn ? 'Forwarder' : '货代 / 供应商', key: 'fwd', width: 28 },
    { header: isEn ? 'Currency' : '币种', key: 'ccy', width: 10 },
    { header: isEn ? 'Grade' : '诚信评级', key: 'grade', width: 11 },
    { header: isEn ? 'Score (/100)' : '综合评分', key: 'score', width: 12 },
    { header: isEn ? 'Audits' : '归档票数', key: 'audits', width: 11 },
    { header: isEn ? 'Clean Rate (%)' : '零异常率 (%)', key: 'clean', width: 14 },
    { header: isEn ? 'Total Invoiced' : '累计账单额', key: 'billed', width: 16 },
    { header: isEn ? 'Total Claimed' : '累计主张核减', key: 'saved', width: 16 },
    { header: isEn ? 'Realized Recovered' : '实际已追回', key: 'realized', width: 16 },
    { header: isEn ? 'Recovery Rate (%)' : '追回率 (%)', key: 'recRate', width: 14 },
    { header: isEn ? 'Overcharge Rate (%)' : '平均多收率 (%)', key: 'rate', width: 16 },
    { header: isEn ? 'Top Trap Categories' : '高频多收类型', key: 'traps', width: 28 },
  ]
  const h1 = s1.getRow(1)
  h1.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }

  for (const f of analytics.forwarderStats) {
    const row = s1.addRow({
      fwd: f.forwarderName,
      ccy: f.currency,
      grade: f.grade,
      score: f.integrityScore,
      audits: f.auditCount,
      clean: f.cleanRatePct,
      billed: fromMinor(f.totalBilledMinor, f.currency),
      saved: fromMinor(f.totalSavedMinor, f.currency),
      realized: fromMinor(f.realizedRecoveredMinor, f.currency),
      recRate: f.recoveryRatePct ?? '-',
      rate: f.overchargeRatePct,
      traps: f.topCategories.join(', ') || '-',
    })
    if (f.grade === 'D' || f.grade === 'C') {
      row.getCell('grade').font = { bold: true, color: { argb: 'FFBE123C' } }
    } else if (f.grade === 'A+' || f.grade === 'A') {
      row.getCell('grade').font = { bold: true, color: { argb: 'FF047857' } }
    }
  }

  // Sheet 2: All Archived Audit Records
  const s2 = wb.addWorksheet(isEn ? 'Archived Audits' : '全量审计明细台账')
  s2.columns = [
    { header: isEn ? 'Date' : '归档日期', key: 'date', width: 13 },
    { header: isEn ? 'Shipment Ref / B/L' : '业务单号 / 提单号', key: 'ref', width: 22 },
    { header: isEn ? 'Forwarder' : '货代名称', key: 'fwd', width: 26 },
    { header: isEn ? 'Incoterm' : '术语', key: 'incoterm', width: 10 },
    { header: isEn ? 'CCY' : '币种', key: 'ccy', width: 9 },
    { header: isEn ? 'Invoiced' : '账单实收', key: 'billed', width: 15 },
    { header: isEn ? 'Hard Disputed' : '主张核减', key: 'disputed', width: 15 },
    { header: isEn ? 'Actual Recovered' : '实际追回额', key: 'recovered', width: 15 },
    { header: isEn ? 'Credit Note Ref' : 'CN / 更正单号', key: 'cnRef', width: 18 },
    { header: isEn ? 'Status' : '闭环状态', key: 'status', width: 14 },
    { header: isEn ? 'Audited Payable' : '核定应付', key: 'payable', width: 15 },
    { header: isEn ? 'Waived Items' : '核准放行项', key: 'waived', width: 12 },
    { header: isEn ? 'Errors' : '硬性异常', key: 'err', width: 10 },
    { header: isEn ? 'Warnings' : '风险预警', key: 'warn', width: 10 },
    { header: isEn ? 'D&D Overcharge' : '关联 D&D 核减', key: 'dd', width: 16 },
  ]
  const h2 = s2.getRow(1)
  h2.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }

  for (const r of records) {
    const realizedMinor = getEffectiveRealizedMinor(r)
    s2.addRow({
      date: r.savedAt.slice(0, 10),
      ref: r.shipmentRef,
      fwd: r.forwarderName,
      incoterm: r.incoterm,
      ccy: r.settlementCurrency,
      billed: fromMinor(r.totalBilledMinor, r.settlementCurrency),
      disputed: fromMinor(r.totalHardDisputedMinor, r.settlementCurrency),
      recovered: fromMinor(realizedMinor, r.settlementCurrency),
      cnRef: r.creditNoteRef ?? '',
      status: getEffectiveDisputeStatus(r),
      payable: fromMinor(r.auditedPayableMinor, r.settlementCurrency),
      waived: r.waivedCount ?? 0,
      err: r.counts.error,
      warn: r.counts.warning,
      dd: r.ddSnapshot ? fromMinor(r.ddSnapshot.overchargeMinor, r.ddSnapshot.currency) : 0,
    })
  }

  const raw = await wb.xlsx.writeBuffer()
  return new Blob([raw], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}
