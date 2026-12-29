import { escapeHtml } from '@/domain/audit/htmlReportExporter'
import { computeAuditEvidenceStamp } from '@/domain/primitives/auditFingerprint'
import { validateIsoContainerNo } from '@/domain/primitives/isoContainer'
import { formatMoney } from '@/domain/primitives/money'
import type { DDBatchSummary } from './ddBatchCalculator'
import type { DDCalculationInput, DDCalculationResult, DDDayRecord } from './ddCalculator'
import { getDisputeReasonMeta } from './ddTemplates'
import type { FmcComplianceReport } from './fmcCompliance'

const DD_HTML_CSS = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 24px 16px; background: #f4f4f5; color: #09090b;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: 13px; line-height: 1.5;
  }
  .sheet {
    max-width: 980px; margin: 0 auto; background: #ffffff;
    border: 1px solid #e4e4e7; border-radius: 10px; padding: 28px 32px;
    box-shadow: 0 2px 10px rgba(9,9,11,0.04);
  }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #09090b; padding-bottom: 14px; }
  .title { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -0.02em; }
  .subtitle { margin: 4px 0 0; color: #52525b; font-size: 12px; }
  .meta-right { text-align: right; font-size: 11px; color: #52525b; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 18px 0; }
  .kpi { border: 1px solid #e4e4e7; border-radius: 8px; padding: 12px 14px; background: #fafafa; }
  .kpi-label { font-size: 11px; color: #71717a; }
  .kpi-val { font-size: 18px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
  .kpi-val.red { color: #b91c1c; }
  .kpi-val.green { color: #047857; }
  .kpi-sub { font-size: 11px; color: #71717a; margin-top: 2px; }
  .banner { border: 1px solid #fecaca; background: #fef2f2; color: #991b1b; border-radius: 8px; padding: 10px 14px; margin: 14px 0; font-size: 12px; }
  .banner.ok { border-color: #a7f3d0; background: #ecfdf5; color: #065f46; }
  .banner.warn { border-color: #fde68a; background: #fffbeb; color: #92400e; }
  h2 { font-size: 13px; font-weight: 700; margin: 22px 0 8px; padding-bottom: 6px; border-bottom: 1px solid #e4e4e7; text-transform: uppercase; letter-spacing: 0.03em; color: #18181b; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { text-align: left; font-size: 11px; color: #52525b; background: #f4f4f5; border-bottom: 1px solid #d4d4d8; padding: 7px 8px; font-weight: 600; }
  td { border-bottom: 1px solid #f4f4f5; padding: 6px 8px; vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .badge { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; border: 1px solid; white-space: nowrap; }
  .b-free { color: #047857; background: #ecfdf5; border-color: #a7f3d0; }
  .b-hol { color: #0e7490; background: #ecfeff; border-color: #a5f3fc; }
  .b-hold { color: #52525b; background: #f4f4f5; border-color: #d4d4d8; border-style: dashed; }
  .b-disp { color: #1d4ed8; background: #eff6ff; border-color: #bfdbfe; }
  .b-t1 { color: #92400e; background: #fffbeb; border-color: #fde68a; }
  .b-t2 { color: #c2410c; background: #fff7ed; border-color: #fed7aa; }
  .b-t3 { color: #b91c1c; background: #fef2f2; border-color: #fecaca; }
  .tfoot td { font-weight: 700; background: #fafafa; border-top: 1px solid #d4d4d8; }
  .footer { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e4e4e7; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 11px; color: #71717a; }
  .seal { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #18181b; font-weight: 600; }
  @media (max-width: 720px) { .kpi-grid { grid-template-columns: repeat(2, 1fr); } .sheet { padding: 18px 16px; } }
  @media print {
    body { background: #ffffff; padding: 0; }
    .sheet { border: none; box-shadow: none; padding: 0; max-width: 100%; }
  }
`

function formatDayBadge(day: DDDayRecord, isZh: boolean): string {
  switch (day.status) {
    case 'free_time':
      return `<span class="badge b-free">${isZh ? `免箱日 #${day.freeDayNumber ?? ''}` : `FREE #${day.freeDayNumber ?? ''}`}</span>`
    case 'free_weekend_holiday':
    case 'non_billable_holiday':
      return `<span class="badge b-hol">${day.isHoliday ? (isZh ? '法定假日顺延' : 'HOLIDAY SKIP') : isZh ? '周末顺延' : 'WEEKEND SKIP'}</span>`
    case 'unavailable_pre_clock':
      return `<span class="badge b-hold">${isZh ? 'FMC 未放行' : 'FMC PRE-AVAIL'}</span>`
    case 'pre_clock':
      return `<span class="badge b-hold">${isZh ? '起算日前' : 'PRE-CLOCK'}</span>`
    case 'disputed_excused':
      return `<span class="badge b-disp">${isZh ? '抗辩免责日' : 'DISPUTED WAIVER'}</span>`
    case 'billable': {
      const tier = (day.tierIndex ?? 0) + 1
      const cls = tier <= 1 ? 'b-t1' : tier === 2 ? 'b-t2' : 'b-t3'
      return `<span class="badge ${cls}">${isZh ? `T${tier} 计费 #${day.chargeableDayNumber ?? ''}` : `T${tier} DAY #${day.chargeableDayNumber ?? ''}`}</span>`
    }
  }
}

function renderFmcSection(fmc: FmcComplianceReport, isZh: boolean): string {
  const bannerCls = fmc.paymentObligationEliminated
    ? 'banner'
    : fmc.verdictStatus === 'mitigation_grounds'
      ? 'banner warn'
      : 'banner ok'
  const verdictText = fmc.paymentObligationEliminated
    ? isZh
      ? `US FMC 46 CFR § 541.5 法定免除付款义务（开票耗时 ${fmc.daysToInvoice} 天，超 30 日法定期限 +${fmc.daysOverdue} 天或缺失法定必备要件）`
      : `US FMC 46 CFR § 541.5 Payment Obligation Eliminated (${fmc.daysToInvoice}d to invoice; +${fmc.daysOverdue}d past 30-day statutory deadline or missing mandatory elements)`
    : fmc.verdictStatus === 'mitigation_grounds'
      ? isZh
        ? `存在 US FMC 46 CFR Part 541 抗辩减免依据（开票耗时 ${fmc.daysToInvoice} 天）`
        : `US FMC 46 CFR Part 541 Mitigation Grounds Identified (${fmc.daysToInvoice}d to invoice)`
      : isZh
        ? `US FMC 46 CFR Part 541 开票程序与时效合规（开票耗时 ${fmc.daysToInvoice} / 30 天）`
        : `US FMC 46 CFR Part 541 Invoicing & Timing Compliant (${fmc.daysToInvoice} / 30 days)`

  const rows =
    fmc.findings.length === 0
      ? ''
      : `<table>
          <thead><tr>
            <th>${isZh ? '联邦法条' : 'CFR Citation'}</th>
            <th>${isZh ? '合规核查结果与抗辩依据' : 'Compliance Finding & Statutory Basis'}</th>
          </tr></thead>
          <tbody>${fmc.findings
            .map(
              (f) => `<tr>
                <td class="mono"><strong>${escapeHtml(f.citation)}</strong></td>
                <td><strong>${escapeHtml(isZh ? f.titleZh : f.titleEn)}</strong><div style="font-size:11px;color:#52525b;margin-top:2px">${escapeHtml(isZh ? f.detailZh : f.detailEn)}</div></td>
              </tr>`,
            )
            .join('')}</tbody>
        </table>`

  return `
    <h2>${isZh ? 'US FMC 46 CFR Part 541 法定合规审查 (OSRA 2022)' : 'US FMC 46 CFR Part 541 Statutory Audit (OSRA 2022)'}</h2>
    <div class="${bannerCls}">${escapeHtml(verdictText)}</div>
    ${rows}
  `
}

/**
 * Generates a self-contained, XSS-escaped offline HTML5 Single-Shipment D&D Audit & Waiver Dossier.
 */
export function buildSingleDDHtmlReport(params: {
  input: DDCalculationInput
  result: DDCalculationResult
  fmcReport?: FmcComplianceReport | null
  locale?: 'zh' | 'en'
  referenceNo?: string
  carrierName?: string
  companyName?: string
  templateName?: string
  generatedDate?: string
}): string {
  const { input, result, fmcReport } = params
  const isZh = (params.locale ?? 'zh') === 'zh'
  const ccy = result.currency
  const genDate = params.generatedDate ?? new Date().toISOString().slice(0, 10)
  const refText = params.referenceNo?.trim() || 'N/A'

  const invoicedMinor = result.billedTotalMinor ?? result.strictTotalMinor
  const statutoryEliminated = Boolean(fmcReport?.paymentObligationEliminated)
  const waiverMinor = statutoryEliminated
    ? invoicedMinor
    : Math.max(0, invoicedMinor - result.auditedTotalMinor)
  const netPayableMinor = Math.max(0, invoicedMinor - waiverMinor)
  const savingPct =
    invoicedMinor > 0 ? ((waiverMinor / invoicedMinor) * 100).toFixed(1) : '0.0'

  const freeDays = result.days.filter((d) => d.status === 'free_time').length
  const disputedDays = result.days.filter(
    (d) => d.status === 'disputed_excused' || d.status === 'unavailable_pre_clock',
  ).length
  const billableDays = result.days.filter((d) => d.status === 'billable').length
  const holidayDays = result.days.filter(
    (d) => d.status === 'free_weekend_holiday' || d.status === 'non_billable_holiday',
  ).length

  const stamp = computeAuditEvidenceStamp({
    kind: 'standalone_html_dd_single',
    referenceNo: refText,
    dischargeDate: input.dischargeDate,
    gateOutFullDate: input.gateOutFullDate,
    emptyReturnDate: input.emptyReturnDate,
    invoicedMinor,
    waiverMinor,
    netPayableMinor,
    fmcEliminated: statutoryEliminated,
  })

  const dayRows = result.days
    .map((d) => {
      const phaseLabel =
        d.phase === 'demurrage'
          ? isZh
            ? '滞港 (DEM)'
            : 'Demurrage'
          : d.phase === 'detention'
            ? isZh
              ? '滞箱 (DET)'
              : 'Detention'
            : isZh
              ? '合并 (COMB)'
              : 'Combined'
      const reasonMeta = d.disputeReason ? getDisputeReasonMeta(d.disputeReason) : null
      const noteParts: string[] = []
      if (reasonMeta) noteParts.push(isZh ? reasonMeta.labelZh : reasonMeta.labelEn)
      if (d.disputeNote) noteParts.push(d.disputeNote)
      return `<tr>
        <td class="mono">${escapeHtml(d.date)}</td>
        <td>${escapeHtml(phaseLabel)}</td>
        <td>${formatDayBadge(d, isZh)}</td>
        <td class="num">${d.dailyRatePerContainerMinor > 0 ? escapeHtml(formatMoney(d.dailyRatePerContainerMinor, ccy)) : '—'}</td>
        <td class="num">${d.dailyTotalMinor > 0 ? escapeHtml(formatMoney(d.dailyTotalMinor, ccy)) : '—'}</td>
        <td>${noteParts.length > 0 ? escapeHtml(noteParts.join(' — ')) : '—'}</td>
      </tr>`
    })
    .join('')

  const subtitleParts = [
    params.companyName?.trim(),
    params.carrierName?.trim() || params.templateName?.trim(),
    `${input.mode.toUpperCase()} · ${input.containerCount} Cntr(s)`,
    `${input.dischargeDate} → ${input.gateOutFullDate} → ${input.emptyReturnDate}`,
  ].filter(Boolean)

  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(isZh ? `FreightLint D&D 逐日核查抗辩报告 — ${refText}` : `FreightLint D&D Audit Dossier — ${refText}`)}</title>
  <style>${DD_HTML_CSS}</style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <div>
        <h1 class="title">${escapeHtml(isZh ? 'D&D 滞港滞箱费逐日精算与豁免抗辩报告' : 'Demurrage & Detention Day-by-Day Audit & Waiver Dossier')}</h1>
        <p class="subtitle">${escapeHtml(subtitleParts.join(' · '))}</p>
      </div>
      <div class="meta-right">
        <div>REF: ${escapeHtml(refText)}</div>
        <div>DATE: ${escapeHtml(genDate)}</div>
        <div>ENGINE: FreightLint UTC + FMC 46 CFR</div>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">${isZh ? '账单实列 / 严格阶梯' : 'Invoiced / Strict'}</div>
        <div class="kpi-val">${escapeHtml(formatMoney(invoicedMinor, ccy))}</div>
        <div class="kpi-sub">${isZh ? `严格阶梯 ${formatMoney(result.strictTotalMinor, ccy)}` : `Strict ${formatMoney(result.strictTotalMinor, ccy)}`}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '申请豁免 / 核减额' : 'Requested Waiver'}</div>
        <div class="kpi-val ${waiverMinor > 0 ? 'red' : 'green'}">${escapeHtml(formatMoney(waiverMinor, ccy))}</div>
        <div class="kpi-sub">${statutoryEliminated ? (isZh ? '§ 541.5 法定全免' : '§ 541.5 Full Waiver') : `−${savingPct}%`}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '审定应付净额' : 'Audited Net Payable'}</div>
        <div class="kpi-val">${escapeHtml(formatMoney(netPayableMinor, ccy))}</div>
        <div class="kpi-sub">${escapeHtml(ccy)} · ${input.containerCount} ${isZh ? '柜' : 'cntr(s)'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '日历天数拆解' : 'Calendar Breakdown'}</div>
        <div class="kpi-val">${billableDays} / ${freeDays} / ${disputedDays}</div>
        <div class="kpi-sub">${isZh ? `计费 / 免箱 / 抗辩免责 (+${holidayDays} 假日)` : `Bill / Free / Waived (+${holidayDays} hol)`}</div>
      </div>
    </section>

    ${fmcReport ? renderFmcSection(fmcReport, isZh) : ''}

    <h2>${isZh ? '纯 UTC 逐日计费与免责台账' : 'Pure UTC Day-by-Day Calendar Schedule'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '日期 (UTC)' : 'Date (UTC)'}</th>
        <th>${isZh ? '阶段' : 'Phase'}</th>
        <th>${isZh ? '日历状态 / 阶梯' : 'Status / Tier'}</th>
        <th class="num">${isZh ? '单柜日费' : 'Rate / Cntr'}</th>
        <th class="num">${isZh ? '当日小计' : 'Day Total'}</th>
        <th>${isZh ? '抗辩事由与备注' : 'Waiver Reason & Note'}</th>
      </tr></thead>
      <tbody>${dayRows}</tbody>
      <tfoot>
        <tr class="tfoot">
          <td colspan="4">${isZh ? '审定阶梯应付合计' : 'Audited Schedule Total'}</td>
          <td class="num">${escapeHtml(formatMoney(result.auditedTotalMinor, ccy))}</td>
          <td>${isZh ? `总跨度 ${result.days.length} 天` : `${result.days.length} calendar days`}</td>
        </tr>
      </tfoot>
    </table>

    <footer class="footer">
      <span>FreightLint Pure UTC Calendar &amp; FMC 46 CFR Part 541 Engine · 100% Zero-Server Offline Dossier</span>
      <span class="seal">SHA-256: ${escapeHtml(stamp.shortCode)}</span>
    </footer>
  </main>
</body>
</html>`
}

/**
 * Generates a self-contained, XSS-escaped offline HTML5 Multi-Container D&D Batch & FMC § 541.7 Audit Dossier.
 */
export function buildBatchDDHtmlReport(params: {
  summary: DDBatchSummary
  locale?: 'zh' | 'en'
  referenceNo?: string
  carrierName?: string
  companyName?: string
  templateName?: string
  generatedDate?: string
}): string {
  const { summary } = params
  const isZh = (params.locale ?? 'zh') === 'zh'
  const ccy = summary.currency
  const genDate = params.generatedDate ?? new Date().toISOString().slice(0, 10)
  const refText = params.referenceNo?.trim() || 'BATCH-DD'
  const savingPct =
    summary.totalBilledMinor > 0
      ? ((summary.totalRecoverableMinor / summary.totalBilledMinor) * 100).toFixed(1)
      : '0.0'

  const stamp = computeAuditEvidenceStamp({
    kind: 'standalone_html_dd_batch',
    referenceNo: refText,
    containerCount: summary.containerCount,
    totalBilledMinor: summary.totalBilledMinor,
    totalAuditedMinor: summary.totalAuditedMinor,
    totalRecoverableMinor: summary.totalRecoverableMinor,
    fmcLateContainerCount: summary.fmcLateContainerCount,
  })

  const rowsHtml = summary.containers
    .map((c) => {
      const iso = validateIsoContainerNo(c.row.containerNo)
      const isoTag = iso.checkDigitValid
        ? ''
        : `<div style="font-size:10px;color:#b91c1c">${isZh ? 'ISO 6346 校验异常' : 'Invalid ISO 6346'}</div>`
      const fmcTag = c.fmcObligationEliminated
        ? `<span class="badge b-t3">§541.5 LATE (+${c.fmcDaysOverdue ?? 0}d)</span>`
        : c.fmcDaysToInvoice !== undefined
          ? `<span class="badge b-free">${c.fmcDaysToInvoice}d / 30d</span>`
          : '—'
      const statusBadge =
        c.status === 'overbilled'
          ? `<span class="badge b-t3">${isZh ? '超收核减' : 'OVERBILLED'}</span>`
          : c.status === 'invalid'
            ? `<span class="badge b-t2">${isZh ? '日期异常' : 'INVALID'}</span>`
            : `<span class="badge b-free">${isZh ? '核验一致' : 'CLEAN'}</span>`
      return `<tr>
        <td class="mono"><strong>${escapeHtml(c.row.containerNo)}</strong>${isoTag}</td>
        <td class="mono" style="font-size:11px">${escapeHtml(c.row.dischargeDate)} → ${escapeHtml(c.row.gateOutFullDate)} → ${escapeHtml(c.row.emptyReturnDate)}</td>
        <td class="num">${escapeHtml(formatMoney(c.billedMinor, ccy))}</td>
        <td class="num">${escapeHtml(formatMoney(c.auditedMinor, ccy))}</td>
        <td class="num" style="color:${c.recoverableMinor > 0 ? '#b91c1c' : '#71717a'}">${c.recoverableMinor > 0 ? `−${escapeHtml(formatMoney(c.recoverableMinor, ccy))}` : '—'}</td>
        <td>${fmcTag}</td>
        <td>${statusBadge}</td>
      </tr>`
    })
    .join('')

  const subtitleParts = [
    params.companyName?.trim(),
    params.carrierName?.trim() || params.templateName?.trim(),
    `${summary.containerCount} ${isZh ? '个集装箱' : 'Containers'}`,
  ].filter(Boolean)

  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(isZh ? `FreightLint 多柜 D&D 批量核查报告 — ${refText}` : `FreightLint Multi-Container D&D Audit — ${refText}`)}</title>
  <style>${DD_HTML_CSS}</style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <div>
        <h1 class="title">${escapeHtml(isZh ? '多柜 D&D 滞港滞箱费批量审计与 FMC § 541.7 扫描报告' : 'Multi-Container D&D Batch Audit & FMC § 541.7 Dossier')}</h1>
        <p class="subtitle">${escapeHtml(subtitleParts.join(' · '))}</p>
      </div>
      <div class="meta-right">
        <div>REF: ${escapeHtml(refText)}</div>
        <div>DATE: ${escapeHtml(genDate)}</div>
        <div>ENGINE: FreightLint UTC + FMC § 541.7</div>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">${isZh ? '多柜实列总额' : 'Fleet Invoiced'}</div>
        <div class="kpi-val">${escapeHtml(formatMoney(summary.totalBilledMinor, ccy))}</div>
        <div class="kpi-sub">${summary.containerCount} ${isZh ? '箱' : 'containers'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '可核减超收额' : 'Recoverable Overcharge'}</div>
        <div class="kpi-val ${summary.totalRecoverableMinor > 0 ? 'red' : 'green'}">${escapeHtml(formatMoney(summary.totalRecoverableMinor, ccy))}</div>
        <div class="kpi-sub">−${savingPct}% (${summary.overbilledContainerCount} ${isZh ? '箱超收' : 'overbilled'})</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '审定应付合计' : 'Audited Payable'}</div>
        <div class="kpi-val">${escapeHtml(formatMoney(summary.totalAuditedMinor, ccy))}</div>
        <div class="kpi-sub">${isZh ? `滞港 ${summary.totalBillableDemurrageDays}d · 滞箱 ${summary.totalBillableDetentionDays}d` : `DEM ${summary.totalBillableDemurrageDays}d · DET ${summary.totalBillableDetentionDays}d`}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? 'FMC 30日超期开票' : 'FMC § 541.7 Late'}</div>
        <div class="kpi-val ${summary.fmcLateContainerCount > 0 ? 'red' : 'green'}">${summary.fmcLateContainerCount} / ${summary.fmcScannedCount}</div>
        <div class="kpi-sub">${summary.totalFmcStatutoryWaiverMinor > 0 ? escapeHtml(formatMoney(summary.totalFmcStatutoryWaiverMinor, ccy)) : isZh ? '无超期箱' : 'No late bills'}</div>
      </div>
    </section>

    ${
      summary.fmcLateContainerCount > 0
        ? `<div class="banner">${escapeHtml(
            isZh
              ? `US FMC 46 CFR § 541.5 / § 541.7 法定提示：检测到 ${summary.fmcLateContainerCount} 个集装箱的 D&D 账单开票超过 30 个自然日法定期限，涉及金额 ${formatMoney(summary.totalFmcStatutoryWaiverMinor, ccy)} 依法具备免除付款义务抗辩权。`
              : `US FMC 46 CFR § 541.5 / § 541.7 Notice: ${summary.fmcLateContainerCount} container(s) were invoiced beyond the 30-calendar-day statutory deadline (${formatMoney(summary.totalFmcStatutoryWaiverMinor, ccy)} subject to statutory elimination of payment obligation).`,
          )}</div>`
        : ''
    }

    <h2>${isZh ? '逐箱 D&D 核查与 ISO 6346 / FMC 时效台账' : 'Per-Container D&D, ISO 6346 & FMC § 541.7 Ledger'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '集装箱号' : 'Container No.'}</th>
        <th>${isZh ? '卸船 → 提重 → 还空 (UTC)' : 'Discharge → Gate-Out → Return'}</th>
        <th class="num">${isZh ? '实列金额' : 'Invoiced'}</th>
        <th class="num">${isZh ? '审定应付' : 'Audited'}</th>
        <th class="num">${isZh ? '核减额' : 'Recoverable'}</th>
        <th>FMC § 541.7</th>
        <th>${isZh ? '核查结论' : 'Status'}</th>
      </tr></thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr class="tfoot">
          <td colspan="2">${isZh ? `合计 (${summary.containerCount} 箱)` : `Total (${summary.containerCount} Containers)`}</td>
          <td class="num">${escapeHtml(formatMoney(summary.totalBilledMinor, ccy))}</td>
          <td class="num">${escapeHtml(formatMoney(summary.totalAuditedMinor, ccy))}</td>
          <td class="num">−${escapeHtml(formatMoney(summary.totalRecoverableMinor, ccy))}</td>
          <td colspan="2">${summary.overbilledContainerCount} ${isZh ? '箱超收' : 'overbilled'}</td>
        </tr>
      </tfoot>
    </table>

    <footer class="footer">
      <span>FreightLint Pure UTC Calendar &amp; FMC 46 CFR Part 541 Engine · 100% Zero-Server Offline Dossier</span>
      <span class="seal">SHA-256: ${escapeHtml(stamp.shortCode)}</span>
    </footer>
  </main>
</body>
</html>`
}
