import type { CurrencyCode, RulesPack } from '@/rules/types'
import { DEFAULT_RULES_PACK } from '@/rules'
import {
  computeMonthEndAccrual,
  type AccrualLedgerRecordInput,
  type MonthEndAccrualReport,
} from '@/domain/accounting/monthEndAccrual'
import { escapeHtml } from '@/domain/audit/htmlReportExporter'
import { computeAuditEvidenceStamp } from '@/domain/primitives/auditFingerprint'
import { formatMoney } from '@/domain/primitives/money'
import {
  computeLedgerVisualAnalytics,
  type LedgerVisualAnalytics,
  type TrendLedgerRecordInput,
} from './ledgerTrends'
import {
  computeSpendIntelligence,
  type ForwarderRenewalInput,
  type SpendAuditRecordInput,
  type SpendIntelligenceReport,
} from './spendIntelligence'

export interface ExecutiveCurrencyTotal {
  currency: CurrencyCode
  billedMinor: number
  savedMinor: number
  realizedRecoveredMinor: number
  auditCount: number
}

export type ExecutiveLedgerRecordInput = SpendAuditRecordInput &
  TrendLedgerRecordInput &
  AccrualLedgerRecordInput

const CFO_HTML_CSS = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 24px 16px; background: #f4f4f5; color: #09090b;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: 13px; line-height: 1.5;
  }
  .sheet {
    max-width: 1000px; margin: 0 auto; background: #ffffff;
    border: 1px solid #e4e4e7; border-radius: 10px; padding: 30px 34px;
    box-shadow: 0 2px 10px rgba(9,9,11,0.04);
  }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #09090b; padding-bottom: 14px; }
  .title { margin: 0; font-size: 19px; font-weight: 700; letter-spacing: -0.02em; }
  .subtitle { margin: 4px 0 0; color: #52525b; font-size: 12px; }
  .meta-right { text-align: right; font-size: 11px; color: #52525b; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 18px 0; }
  .kpi { border: 1px solid #e4e4e7; border-radius: 8px; padding: 12px 14px; background: #fafafa; }
  .kpi-label { font-size: 11px; color: #71717a; }
  .kpi-val { font-size: 18px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
  .kpi-val.red { color: #b91c1c; }
  .kpi-val.green { color: #047857; }
  .kpi-sub { font-size: 11px; color: #71717a; margin-top: 2px; }
  h2 { font-size: 13px; font-weight: 700; margin: 22px 0 8px; padding-bottom: 6px; border-bottom: 1px solid #e4e4e7; text-transform: uppercase; letter-spacing: 0.03em; color: #18181b; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { text-align: left; font-size: 11px; color: #52525b; background: #f4f4f5; border-bottom: 1px solid #d4d4d8; padding: 7px 8px; font-weight: 600; }
  td { border-bottom: 1px solid #f4f4f5; padding: 7px 8px; vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .badge { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; border: 1px solid; white-space: nowrap; }
  .b-pref { color: #047857; background: #ecfdf5; border-color: #a7f3d0; }
  .b-watch { color: #92400e; background: #fffbeb; border-color: #fde68a; }
  .b-rebid { color: #b91c1c; background: #fef2f2; border-color: #fecaca; }
  .b-muted { color: #52525b; background: #f4f4f5; border-color: #d4d4d8; }
  .sign-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 24px; }
  .sign-box { border: 1px solid #e4e4e7; border-radius: 6px; padding: 10px 12px; font-size: 11px; color: #52525b; }
  .sign-line { margin-top: 28px; border-top: 1px dashed #a1a1aa; padding-top: 4px; font-size: 10px; color: #71717a; }
  .footer { margin-top: 22px; padding-top: 12px; border-top: 1px solid #e4e4e7; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 11px; color: #71717a; }
  .seal { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #18181b; font-weight: 600; }
  @media (max-width: 720px) { .kpi-grid { grid-template-columns: repeat(2, 1fr); } .sign-grid { grid-template-columns: 1fr; } .sheet { padding: 18px 16px; } }
  @media print {
    body { background: #ffffff; padding: 0; }
    .sheet { border: none; box-shadow: none; padding: 0; max-width: 100%; }
  }
`

function scoreToGrade(score: number): 'A+' | 'A' | 'B' | 'C' | 'D' {
  if (score >= 95) return 'A+'
  if (score >= 85) return 'A'
  if (score >= 72) return 'B'
  if (score >= 55) return 'C'
  return 'D'
}

/**
 * Generates a self-contained, XSS-escaped offline HTML5 Executive CFO Freight Audit,
 * Forwarder Renewal Scorecard, R1–R20 Pareto, Lane Benchmark & Month-End Accrual Dossier.
 */
export function buildExecutiveCfoHtmlReport(params: {
  companyName: string
  periodLabel: string
  preparedBy?: string
  locale?: 'zh' | 'en'
  generatedDate?: string
  savingsByCurrency: ExecutiveCurrencyTotal[]
  intelligence: SpendIntelligenceReport
  visualAnalytics?: LedgerVisualAnalytics
  accrualReport?: MonthEndAccrualReport
}): string {
  const { companyName, periodLabel, intelligence, savingsByCurrency, visualAnalytics, accrualReport } =
    params
  const isZh = (params.locale ?? 'zh') === 'zh'
  const genDate = params.generatedDate ?? new Date().toISOString().slice(0, 10)
  const preparedBy = params.preparedBy?.trim() || (isZh ? '国际物流与财务审计部' : 'Logistics & Finance Audit')
  const primaryCcy = savingsByCurrency[0] ?? null
  const primaryOverchargePct =
    primaryCcy && primaryCcy.billedMinor > 0
      ? ((primaryCcy.savedMinor / primaryCcy.billedMinor) * 100).toFixed(1)
      : '0.0'
  const primaryRealizedPct =
    primaryCcy && primaryCcy.savedMinor > 0
      ? Math.round((primaryCcy.realizedRecoveredMinor / primaryCcy.savedMinor) * 100)
      : 0

  const stamp = computeAuditEvidenceStamp({
    kind: 'standalone_html_executive_cfo',
    companyName,
    periodLabel,
    totalAudits: intelligence.totalAudits,
    savingsByCurrency,
    intelligenceDigest: intelligence.evidenceStamp.sha256,
  })

  const currencyRows = savingsByCurrency
    .map((c) => {
      const ratePct = c.billedMinor > 0 ? ((c.savedMinor / c.billedMinor) * 100).toFixed(1) : '0.0'
      const recPct = c.savedMinor > 0 ? `${Math.round((c.realizedRecoveredMinor / c.savedMinor) * 100)}%` : '—'
      return `<tr>
        <td><strong>${escapeHtml(c.currency)}</strong></td>
        <td class="num">${c.auditCount}</td>
        <td class="num">${escapeHtml(formatMoney(c.billedMinor, c.currency))}</td>
        <td class="num" style="color:${c.savedMinor > 0 ? '#b91c1c' : '#71717a'}">−${escapeHtml(formatMoney(c.savedMinor, c.currency))} (${ratePct}%)</td>
        <td class="num" style="color:#047857">${escapeHtml(formatMoney(c.realizedRecoveredMinor, c.currency))} (${recPct})</td>
      </tr>`
    })
    .join('')

  const renewalRows = intelligence.forwarderRenewals
    .map((f) => {
      const badgeCls =
        f.tier === 'preferred' ? 'b-pref' : f.tier === 'rebid' ? 'b-rebid' : 'b-watch'
      const tierText =
        f.tier === 'preferred'
          ? isZh
            ? '优先续约'
            : 'PREFERRED'
          : f.tier === 'rebid'
            ? isZh
              ? '建议替换'
              : 'REBID'
            : isZh
              ? '观察限价'
              : 'WATCHLIST'
      return `<tr>
        <td><strong>${escapeHtml(f.forwarderName)}</strong><div style="font-size:10px;color:#52525b;margin-top:2px">${escapeHtml(isZh ? f.actionZh : f.actionEn)}</div></td>
        <td><span class="badge b-muted">${escapeHtml(f.grade)} · ${f.integrityScore}</span></td>
        <td class="num">${f.auditCount}</td>
        <td class="num">${f.overchargeRatePct}%</td>
        <td class="num">${escapeHtml(formatMoney(f.totalSavedMinor, f.currency))}</td>
        <td><span class="badge ${badgeCls}">${tierText}</span></td>
      </tr>`
    })
    .join('')

  const paretoSection =
    visualAnalytics && visualAnalytics.ruleSavingsPareto.length > 0
      ? `<h2>${isZh ? 'R1–R20 规则核减金额贡献榜' : 'R1–R20 Rule Savings Attribution Pareto'}</h2>
        <table>
          <thead><tr>
            <th>${isZh ? '审计规则' : 'Rule'}</th>
            <th class="num">${isZh ? '命中次数' : 'Hits'}</th>
            <th class="num">${isZh ? '累计核减额' : 'Disputed Savings'}</th>
            <th class="num">${isZh ? '贡献占比' : 'Share'}</th>
          </tr></thead>
          <tbody>${visualAnalytics.ruleSavingsPareto
            .slice(0, 8)
            .map(
              (r) => `<tr>
                <td><span class="badge b-muted">${escapeHtml(r.ruleCode)}</span> <strong>${escapeHtml(isZh ? r.nameZh : r.nameEn)}</strong></td>
                <td class="num">${r.hitCount}</td>
                <td class="num">${escapeHtml(formatMoney(r.totalDisputedMinor, r.currency))}</td>
                <td class="num">${r.sharePct}%</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table>`
      : ''

  const creepSection =
    intelligence.chargeCreepTrends.length > 0
      ? `<h2>${isZh ? '同航线历史单价暗涨追踪 (R16 Rate Creep)' : 'Historical Lane Unit-Price Drift (R16)'}</h2>
        <table>
          <thead><tr>
            <th>${isZh ? '费用科目' : 'Charge'}</th>
            <th>${isZh ? '港口 / 形态' : 'Port / Equip'}</th>
            <th class="num">${isZh ? '早期单价' : 'First Rate'}</th>
            <th class="num">${isZh ? '最新单价' : 'Latest Rate'}</th>
            <th class="num">${isZh ? '漂移幅度' : 'Drift'}</th>
          </tr></thead>
          <tbody>${intelligence.chargeCreepTrends
            .slice(0, 8)
            .map(
              (t) => `<tr>
                <td><strong>${escapeHtml(isZh ? t.labelZh : t.labelEn)}</strong></td>
                <td>${escapeHtml(`${t.originPortCode} · ${t.equipmentLabel} (${t.shipmentCount})`)}</td>
                <td class="num">${escapeHtml(formatMoney(t.firstUnitPriceMinor, t.currency))}</td>
                <td class="num">${escapeHtml(formatMoney(t.latestUnitPriceMinor, t.currency))}</td>
                <td class="num" style="color:${t.status === 'spiking' ? '#b91c1c' : t.status === 'rising' ? '#92400e' : '#047857'}">${t.driftPct > 0 ? `+${t.driftPct}%` : `${t.driftPct}%`}</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table>`
      : ''

  const accrualSection =
    accrualReport && accrualReport.openShipments.length > 0
      ? `<h2>${isZh ? '月末未闭环暂估与异议账龄汇总' : 'Month-End Open Accrual & Dispute Aging Summary'}</h2>
        <table>
          <thead><tr>
            <th>${isZh ? '货代往来' : 'Forwarder'}</th>
            <th>${isZh ? '币种' : 'CCY'}</th>
            <th class="num">${isZh ? '未闭环票数' : 'Open Shpts'}</th>
            <th class="num">${isZh ? '最长账龄' : 'Max Age'}</th>
            <th class="num">${isZh ? '争议待核减敞口' : 'Disputed Reserve'}</th>
            <th class="num">${isZh ? '审定暂估应付' : 'Accrual Payable'}</th>
          </tr></thead>
          <tbody>${accrualReport.forwarderBuckets
            .map(
              (b) => `<tr>
                <td><strong>${escapeHtml(b.forwarderName)}</strong></td>
                <td>${escapeHtml(b.currency)}</td>
                <td class="num">${b.openCount}</td>
                <td class="num">${b.maxAgeDays}d</td>
                <td class="num" style="color:#b91c1c">−${escapeHtml(formatMoney(b.openDisputedReserveMinor, b.currency))}</td>
                <td class="num"><strong>${escapeHtml(formatMoney(b.openAccrualPayableMinor, b.currency))}</strong></td>
              </tr>`,
            )
            .join('')}</tbody>
        </table>`
      : ''

  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(isZh ? `FreightLint CFO 运费审计与货代续约报告 — ${periodLabel}` : `FreightLint Executive Freight Audit Dossier — ${periodLabel}`)}</title>
  <style>${CFO_HTML_CSS}</style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <div>
        <h1 class="title">${escapeHtml(isZh ? '国际物流运费审计与货代合规续约评估报告' : 'Executive Freight Audit & Forwarder Renewal Dossier')}</h1>
        <p class="subtitle">${escapeHtml(`${companyName} · ${isZh ? '审计周期' : 'Period'}: ${periodLabel} · ${isZh ? '编制' : 'Prepared by'}: ${preparedBy}`)}</p>
      </div>
      <div class="meta-right">
        <div>DATE: ${escapeHtml(genDate)}</div>
        <div>AUDITS: ${intelligence.totalAudits} Shipments</div>
        <div>ENGINE: FreightLint v5.0 R1–R20</div>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">${isZh ? '累计审单总量与合规率' : 'Audits & Clean Rate'}</div>
        <div class="kpi-val">${intelligence.totalAudits} <span style="font-size:13px;color:#52525b">(${intelligence.cleanRatePct}%)</span></div>
        <div class="kpi-sub">${intelligence.cleanAuditCount} ${isZh ? '票零异常通过' : 'clean bills'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '主币种账单实列总额' : 'Primary Gross Invoiced'}</div>
        <div class="kpi-val">${primaryCcy ? escapeHtml(formatMoney(primaryCcy.billedMinor, primaryCcy.currency)) : '—'}</div>
        <div class="kpi-sub">${savingsByCurrency.map((c) => c.currency).join(' / ') || 'N/A'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '审定硬性核减总额' : 'Hard Disputable Savings'}</div>
        <div class="kpi-val red">${primaryCcy ? `−${escapeHtml(formatMoney(primaryCcy.savedMinor, primaryCcy.currency))}` : '—'}</div>
        <div class="kpi-sub">−${primaryOverchargePct}% ${isZh ? '异常溢价率' : 'overcharge rate'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '实收 Credit Note 追回率' : 'Realized CN Recovery'}</div>
        <div class="kpi-val green">${primaryRealizedPct}%</div>
        <div class="kpi-sub">${primaryCcy ? escapeHtml(formatMoney(primaryCcy.realizedRecoveredMinor, primaryCcy.currency)) : '—'}</div>
      </div>
    </section>

    <h2>${isZh ? '多币种运费支出与核减总览' : 'Multi-Currency Spend & Recovery Summary'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '币种' : 'CCY'}</th>
        <th class="num">${isZh ? '审单票数' : 'Audits'}</th>
        <th class="num">${isZh ? '账单实列总额' : 'Gross Invoiced'}</th>
        <th class="num">${isZh ? '审定核减额 (溢价率)' : 'Disputable Savings'}</th>
        <th class="num">${isZh ? '已追回实绩 (追回率)' : 'Realized Recovery'}</th>
      </tr></thead>
      <tbody>${currencyRows || `<tr><td colspan="5" style="text-align:center;color:#71717a">—</td></tr>`}</tbody>
    </table>

    <h2>${isZh ? '货代合规评分卡与年度续约决策矩阵' : 'Forwarder Compliance Scorecard & Renewal Matrix'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '货代名称与治理建议' : 'Forwarder & Renewal Action'}</th>
        <th>${isZh ? '评级' : 'Grade'}</th>
        <th class="num">${isZh ? '票数' : 'Audits'}</th>
        <th class="num">${isZh ? '多收率' : 'Overcharge'}</th>
        <th class="num">${isZh ? '累计核减额' : 'Total Disputed'}</th>
        <th>${isZh ? '续约建议' : 'Decision'}</th>
      </tr></thead>
      <tbody>${renewalRows || `<tr><td colspan="6" style="text-align:center;color:#71717a">—</td></tr>`}</tbody>
    </table>

    ${paretoSection}
    ${creepSection}
    ${accrualSection}

    <section class="sign-grid">
      <div class="sign-box">
        <strong>${isZh ? '物流/单证审计编制' : 'Prepared By (Logistics Audit)'}</strong>
        <div class="sign-line">${escapeHtml(preparedBy)}</div>
      </div>
      <div class="sign-box">
        <strong>${isZh ? '采购与供应商管理复核' : 'Reviewed By (Procurement)'}</strong>
        <div class="sign-line">${isZh ? '签字 / 日期' : 'Signature / Date'}</div>
      </div>
      <div class="sign-box">
        <strong>${isZh ? '财务总监 (CFO) 审阅核准' : 'Approved By (CFO / Finance)'}</strong>
        <div class="sign-line">${isZh ? '签字 / 日期' : 'Signature / Date'}</div>
      </div>
    </section>

    <footer class="footer">
      <span>FreightLint v5.0 Local-First Executive Audit Engine · 100% Zero-Server Offline Dossier</span>
      <span class="seal">SHA-256: ${escapeHtml(stamp.shortCode)}</span>
    </footer>
  </main>
</body>
</html>`
}

/**
 * End-to-end pure domain helper for Headless CLI (`freightlint report`) and offline pipelines:
 * derives currency totals, forwarder scorecards, R16 rate-creep intelligence, R1–R20 Pareto,
 * and month-end accruals directly from raw archived ledger records and builds the HTML5 CFO dossier.
 */
export function buildExecutiveCfoHtmlFromRecords(
  records: ExecutiveLedgerRecordInput[],
  options?: {
    companyName?: string
    periodLabel?: string
    preparedBy?: string
    locale?: 'zh' | 'en'
    asOfDate?: string
    rulesPack?: RulesPack
  },
): {
  html: string
  intelligence: SpendIntelligenceReport
  accrual: MonthEndAccrualReport
  savingsByCurrency: ExecutiveCurrencyTotal[]
} {
  const period = options?.periodLabel?.trim() || 'ALL'
  const filterPeriod = /^\d{4}-\d{2}$/.test(period) ? period : null
  const filtered = filterPeriod
    ? records.filter((r) => r.savedAt.slice(0, 7) === filterPeriod)
    : records

  const ccyMap = new Map<CurrencyCode, ExecutiveCurrencyTotal>()
  const fwdMap = new Map<
    string,
    {
      forwarderName: string
      currency: CurrencyCode
      auditCount: number
      cleanCount: number
      totalBilledMinor: number
      totalSavedMinor: number
      realizedRecoveredMinor: number
    }
  >()

  for (const r of filtered) {
    const ccy = r.settlementCurrency
    const billed = Math.max(0, Math.round(r.totalBilledMinor))
    const saved = Math.max(0, Math.round(r.totalHardDisputedMinor))
    const realized =
      r.actualRecoveredMinor !== undefined && r.actualRecoveredMinor >= 0
        ? Math.round(r.actualRecoveredMinor)
        : r.disputeStatus === 'recovered'
          ? saved
          : 0

    const cRow = ccyMap.get(ccy) ?? {
      currency: ccy,
      billedMinor: 0,
      savedMinor: 0,
      realizedRecoveredMinor: 0,
      auditCount: 0,
    }
    cRow.auditCount += 1
    cRow.billedMinor += billed
    cRow.savedMinor += saved
    cRow.realizedRecoveredMinor += realized
    ccyMap.set(ccy, cRow)

    const fwdName = r.forwarderName.trim() || 'Unspecified Forwarder'
    const fKey = `${fwdName.toLowerCase()}::${ccy}`
    const fRow = fwdMap.get(fKey) ?? {
      forwarderName: fwdName,
      currency: ccy,
      auditCount: 0,
      cleanCount: 0,
      totalBilledMinor: 0,
      totalSavedMinor: 0,
      realizedRecoveredMinor: 0,
    }
    fRow.auditCount += 1
    if (saved === 0 && (r.counts?.error ?? 0) === 0) fRow.cleanCount += 1
    fRow.totalBilledMinor += billed
    fRow.totalSavedMinor += saved
    fRow.realizedRecoveredMinor += realized
    fwdMap.set(fKey, fRow)
  }

  const savingsByCurrency = [...ccyMap.values()].sort((a, b) => b.billedMinor - a.billedMinor)

  const forwarderInputs: ForwarderRenewalInput[] = [...fwdMap.values()].map((f) => {
    const cleanRatePct = f.auditCount > 0 ? Math.round((f.cleanCount / f.auditCount) * 100) : 100
    const overchargeRatePct =
      f.totalBilledMinor > 0 ? Number(((f.totalSavedMinor / f.totalBilledMinor) * 100).toFixed(1)) : 0
    const recoveryRatePct =
      f.totalSavedMinor > 0
        ? Math.round((f.realizedRecoveredMinor / f.totalSavedMinor) * 100)
        : null
    const integrityScore = Math.max(
      0,
      Math.min(100, Math.round(100 - overchargeRatePct * 2.5 - (100 - cleanRatePct) * 0.2)),
    )
    return {
      forwarderName: f.forwarderName,
      currency: f.currency,
      auditCount: f.auditCount,
      cleanRatePct,
      totalBilledMinor: f.totalBilledMinor,
      totalSavedMinor: f.totalSavedMinor,
      realizedRecoveredMinor: f.realizedRecoveredMinor,
      recoveryRatePct,
      overchargeRatePct,
      integrityScore,
      grade: scoreToGrade(integrityScore),
    }
  })

  const pack = options?.rulesPack ?? DEFAULT_RULES_PACK
  const intelligence = computeSpendIntelligence(filtered, forwarderInputs, pack)
  const visualAnalytics = computeLedgerVisualAnalytics(filtered, pack)
  const accrual = computeMonthEndAccrual(filtered, {
    period,
    asOfDate: options?.asOfDate,
    standard: options?.locale === 'en' ? 'IFRS_GAAP' : 'CAS_CN',
  })

  const html = buildExecutiveCfoHtmlReport({
    companyName: options?.companyName || 'Global Trade Operations',
    periodLabel: period,
    preparedBy: options?.preparedBy,
    locale: options?.locale ?? 'zh',
    generatedDate: options?.asOfDate,
    savingsByCurrency,
    intelligence,
    visualAnalytics,
    accrualReport: accrual,
  })

  return { html, intelligence, accrual, savingsByCurrency }
}
