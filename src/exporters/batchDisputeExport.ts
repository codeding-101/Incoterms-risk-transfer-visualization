import type { BatchSoaAuditReport } from '@/domain/audit/batchAudit'
import { formatMoney, fromMinor } from '@/domain/primitives/money'
import type { ExportLanguage } from './disputeSheet'

export function buildBatchSoaDisputeText(
  batch: BatchSoaAuditReport,
  forwarderName: string,
  language: ExportLanguage,
): string {
  const ccy = batch.settlementCurrency
  const flagged = batch.shipments.filter((s) => s.hasIssues)
  const isEn = language === 'en'
  const lines: string[] = []

  if (!isEn) {
    lines.push(`【月结物流对账单 (SOA) 批量核减异议汇总】`)
    lines.push(`对账方：${forwarderName || '贵司/货代'} ｜ 共核查 ${batch.totalShipments} 票提单（异常 ${batch.flaggedShipments} 票 / 正常 ${batch.cleanShipments} 票）`)
    lines.push(`- 月结实列总额：${formatMoney(batch.totalBilledMinor, ccy)}`)
    lines.push(`- 确定性建议核减：${formatMoney(batch.totalHardDisputedMinor, ccy)}`)
    lines.push(`- 核定建议应付：${formatMoney(batch.auditedPayableMinor, ccy)}`)
    lines.push('')
    lines.push(`异常提单逐票核减明细：`)
    flagged.forEach((s, idx) => {
      lines.push(
        `${idx + 1}. 提单/单号 ${s.blNo}｜实收 ${formatMoney(s.report.totalBilledMinor, ccy)} → 建议应付 ${formatMoney(s.report.auditedPayableMinor, ccy)}（核减 ${formatMoney(s.report.totalHardDisputedMinor, ccy)}）`,
      )
      for (const f of s.report.findings) {
        lines.push(`   • [${f.ruleId}] ${f.titleZh}：${f.detailZh}`)
      }
    })
  } else {
    lines.push(`[MONTHLY SOA BATCH FREIGHT AUDIT & DISPUTE SUMMARY]`)
    lines.push(`Counterparty: ${forwarderName || 'Forwarder'} | Audited ${batch.totalShipments} shipments (${batch.flaggedShipments} flagged / ${batch.cleanShipments} clean)`)
    lines.push(`- Total SOA Invoiced: ${formatMoney(batch.totalBilledMinor, ccy)}`)
    lines.push(`- Hard Disputable Savings: ${formatMoney(batch.totalHardDisputedMinor, ccy)}`)
    lines.push(`- Audited SOA Payable: ${formatMoney(batch.auditedPayableMinor, ccy)}`)
    lines.push('')
    lines.push(`Flagged Shipments Breakdown:`)
    flagged.forEach((s, idx) => {
      lines.push(
        `${idx + 1}. B/L ${s.blNo} | Billed ${formatMoney(s.report.totalBilledMinor, ccy)} -> Payable ${formatMoney(s.report.auditedPayableMinor, ccy)} (Dispute: ${formatMoney(s.report.totalHardDisputedMinor, ccy)})`,
      )
      for (const f of s.report.findings) {
        lines.push(`   • [${f.ruleId}] ${f.titleEn}: ${f.detailEn}`)
      }
    })
  }

  return lines.join('\n')
}

export async function buildBatchSoaXlsxBuffer(
  batch: BatchSoaAuditReport,
  forwarderName: string,
  language: ExportLanguage,
): Promise<ArrayBuffer> {
  const mod = await import('exceljs')
  const ExcelJS = mod.default ?? mod
  const isEn = language === 'en'
  const ccy = batch.settlementCurrency
  const wb = new ExcelJS.Workbook()
  wb.creator = 'FreightLint (Local-First)'
  wb.created = new Date()

  // Sheet 1: Per-Shipment Summary
  const s1 = wb.addWorksheet(isEn ? 'SOA Summary by BL' : '月结按提单汇总')
  s1.addRow([
    isEn ? `Monthly SOA Batch Audit — ${forwarderName}` : `月结对账单批量审计汇总 — ${forwarderName}`,
  ])
  s1.getRow(1).font = { bold: true, size: 14 }
  s1.addRow([
    isEn ? 'Shipments' : '总票数',
    batch.totalShipments,
    isEn ? 'Flagged' : '异常票数',
    batch.flaggedShipments,
    isEn ? 'Total Disputed' : '总核减额',
    formatMoney(batch.totalHardDisputedMinor, ccy),
  ])
  s1.addRow([])

  const h1 = s1.addRow(
    isEn
      ? ['B/L / Ref No.', 'Lines', `Invoiced (${ccy})`, `Disputed (${ccy})`, `Payable (${ccy})`, 'Errors', 'Warnings', 'Status']
      : ['提单号 / 单号', '费用行数', `账单实收 (${ccy})`, `建议核减 (${ccy})`, `核定应付 (${ccy})`, '硬性异常', '风险预警', '状态'],
  )
  h1.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }

  for (const s of batch.shipments) {
    const row = s1.addRow([
      s.blNo,
      s.billItems.length,
      fromMinor(s.report.totalBilledMinor, ccy),
      fromMinor(s.report.totalHardDisputedMinor, ccy),
      fromMinor(s.report.auditedPayableMinor, ccy),
      s.report.counts.error,
      s.report.counts.warning,
      s.hasIssues ? (isEn ? 'Flagged' : '存在异常') : isEn ? 'Clean' : '正常',
    ])
    if (s.report.totalHardDisputedMinor > 0) {
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF1F2' } }
    }
  }
  s1.columns.forEach((c) => {
    c.width = 18
  })
  s1.getColumn(1).width = 24

  // Sheet 2: All Findings Across Shipments
  const s2 = wb.addWorksheet(isEn ? 'All SOA Findings' : '月结全量异常明细')
  const h2 = s2.addRow(
    isEn
      ? ['B/L / Ref No.', 'Rule ID', 'Severity', 'Title', 'Detail', `Disputable (${ccy})`]
      : ['提单号 / 单号', '规则编号', '严重级别', '问题标题', '详细说明', `建议核减 (${ccy})`],
  )
  h2.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  h2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } }

  for (const s of batch.shipments) {
    for (const f of s.report.findings) {
      s2.addRow([
        s.blNo,
        f.ruleId,
        f.severity.toUpperCase(),
        isEn ? f.titleEn : f.titleZh,
        isEn ? f.detailEn : f.detailZh,
        fromMinor(f.disputedAmountMinor, ccy),
      ])
    }
  }
  s2.getColumn(1).width = 22
  s2.getColumn(2).width = 22
  s2.getColumn(4).width = 30
  s2.getColumn(5).width = 64
  s2.getColumn(6).width = 18

  const raw = await wb.xlsx.writeBuffer()
  const bytes = new Uint8Array(raw)
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
}
