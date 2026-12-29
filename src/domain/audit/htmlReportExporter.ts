import {
  buildSingleBillGlVoucher,
  buildSoaBatchGlVoucher,
  type AccountingStandardId,
  type GlAccountingVoucher,
} from '@/domain/accounting/glVoucherExporter'
import type { BatchSoaAuditReport } from '@/domain/audit/batchAudit'
import {
  buildSingleBillPaymentInstruction,
  buildSoaBatchPaymentInstruction,
  type PaymentAuthorizationSummary,
} from '@/domain/audit/paymentInstruction'
import type { AuditReport, BillLineItem, ShipmentContext } from '@/domain/audit/types'
import { computeAuditEvidenceStamp } from '@/domain/primitives/auditFingerprint'
import { formatMoney } from '@/domain/primitives/money'

/**
 * Strict HTML entity escaping — guarantees zero XSS injection even if an imported forwarder
 * invoice contains adversarial `<script>`, `"`, `'`, or HTML payloads in charge names or B/L refs.
 */
export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const REPORT_CSS = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 24px 16px; background: #f4f4f5; color: #09090b;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: 13px; line-height: 1.5;
  }
  .sheet {
    max-width: 960px; margin: 0 auto; background: #ffffff;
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
  h2 { font-size: 13px; font-weight: 700; margin: 22px 0 8px; padding-bottom: 6px; border-bottom: 1px solid #e4e4e7; text-transform: uppercase; letter-spacing: 0.03em; color: #18181b; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { text-align: left; font-size: 11px; color: #52525b; background: #f4f4f5; border-bottom: 1px solid #d4d4d8; padding: 7px 8px; font-weight: 600; }
  td { border-bottom: 1px solid #f4f4f5; padding: 7px 8px; vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .badge { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; border: 1px solid; }
  .b-err { color: #b91c1c; background: #fef2f2; border-color: #fecaca; }
  .b-warn { color: #92400e; background: #fffbeb; border-color: #fde68a; }
  .b-adv { color: #52525b; background: #f4f4f5; border-color: #d4d4d8; }
  .b-ok { color: #047857; background: #ecfdf5; border-color: #a7f3d0; }
  .tfoot td { font-weight: 700; background: #fafafa; border-top: 1px solid #d4d4d8; }
  .footer { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e4e4e7; display: flex; justify-content: space-between; font-size: 11px; color: #71717a; }
  .seal { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #18181b; font-weight: 600; }
  @media (max-width: 720px) { .kpi-grid { grid-template-columns: repeat(2, 1fr); } .sheet { padding: 18px 16px; } }
  @media print {
    body { background: #ffffff; padding: 0; }
    .sheet { border: none; box-shadow: none; padding: 0; max-width: 100%; }
  }
`

function renderWireAndGlSections(
  payment: PaymentAuthorizationSummary,
  voucher: GlAccountingVoucher,
  locale: 'zh' | 'en',
): string {
  const isZh = locale === 'zh'
  const ccy = payment.settlementCurrency

  const wireRows = payment.wires
    .map(
      (w) => `<tr>
        <td><strong>${escapeHtml(w.currency)}</strong></td>
        <td class="num">${w.lineCount}</td>
        <td class="num">${escapeHtml(formatMoney(w.wirePayableMinor, w.currency))}</td>
        <td class="num">${escapeHtml(formatMoney(w.settlementPayableMinor, ccy))}</td>
        <td class="num">${w.fxMarkupSavedMinor > 0 ? escapeHtml(formatMoney(w.fxMarkupSavedMinor, ccy)) : '—'}</td>
        <td><span class="badge ${w.recommendation === 'wire_direct' ? 'b-ok' : 'b-adv'}">${
          w.recommendation === 'wire_direct'
            ? isZh
              ? '原币直付'
              : 'WIRE DIRECT'
            : isZh
              ? '本币结算'
              : 'SETTLE LOCAL'
        }</span></td>
      </tr>`,
    )
    .join('')

  const glRows = voucher.lines
    .map(
      (l) => `<tr>
        <td><strong>${l.direction}</strong></td>
        <td class="num">${escapeHtml(l.accountCode)}</td>
        <td>${escapeHtml(isZh ? l.accountNameZh : l.accountNameEn)}</td>
        <td class="num">${l.debitMinor > 0 ? escapeHtml(formatMoney(l.debitMinor, voucher.currency)) : '—'}</td>
        <td class="num">${l.creditMinor > 0 ? escapeHtml(formatMoney(l.creditMinor, voucher.currency)) : '—'}</td>
      </tr>`,
    )
    .join('')

  return `
    <h2>${isZh ? '多币种付汇指令拆解 (Treasury Wire Splitter)' : 'Treasury Multi-Currency Wire Summary'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '付汇币种' : 'Currency'}</th>
        <th class="num">${isZh ? '明细行' : 'Lines'}</th>
        <th class="num">${isZh ? '核准原币付汇额' : 'Approved Wire'}</th>
        <th class="num">${isZh ? `折合本币 (${escapeHtml(ccy)})` : `Settlement (${escapeHtml(ccy)})`}</th>
        <th class="num">${isZh ? '规避汇差' : 'FX Saved'}</th>
        <th>${isZh ? '财务建议' : 'Action'}</th>
      </tr></thead>
      <tbody>${wireRows}</tbody>
    </table>

    <h2>${
      isZh
        ? `ERP 总账会计凭证分录 (${escapeHtml(voucher.standard)} · ${voucher.isBalanced ? '借贷平衡 ✓' : '待核'})`
        : `ERP GL Journal Voucher (${escapeHtml(voucher.standard)} · ${voucher.isBalanced ? 'BALANCED ✓' : 'CHECK'})`
    }</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '借/贷' : 'Dr/Cr'}</th>
        <th class="num">${isZh ? '科目代码' : 'Account'}</th>
        <th>${isZh ? '会计科目名称' : 'Account Name'}</th>
        <th class="num">${isZh ? '借方 Debit' : 'Debit'}</th>
        <th class="num">${isZh ? '贷方 Credit' : 'Credit'}</th>
      </tr></thead>
      <tbody>
        ${glRows}
        <tr class="tfoot">
          <td colspan="3">${isZh ? '借贷合计' : 'Total'}</td>
          <td class="num">${escapeHtml(formatMoney(voucher.totalDebitMinor, voucher.currency))}</td>
          <td class="num">${escapeHtml(formatMoney(voucher.totalCreditMinor, voucher.currency))}</td>
        </tr>
      </tbody>
    </table>
  `
}

/**
 * Generates a self-contained, zero-dependency, XSS-escaped offline HTML5 Single-Bill Audit Report
 * usable both in Browser download and Headless CLI (`--html-out`).
 */
export function buildSingleBillHtmlReport(params: {
  shipment: ShipmentContext
  billItems: BillLineItem[]
  report: AuditReport
  locale?: 'zh' | 'en'
  glStandard?: AccountingStandardId
  wireFeeMajor?: number
  companyName?: string
  generatedDate?: string
}): string {
  const { shipment, billItems, report } = params
  const locale = params.locale ?? 'zh'
  const isZh = locale === 'zh'
  const ccy = report.settlementCurrency
  const genDate = params.generatedDate ?? new Date().toISOString().slice(0, 10)
  const savingPct =
    report.totalBilledMinor > 0
      ? ((report.totalHardDisputedMinor / report.totalBilledMinor) * 100).toFixed(1)
      : '0.0'

  const payment = buildSingleBillPaymentInstruction({
    shipment,
    billItems,
    report,
    foreignWireFeeInSettlementMajor: params.wireFeeMajor,
  })
  const glVoucher = buildSingleBillGlVoucher({
    shipment,
    billItems,
    report,
    standard: params.glStandard ?? (isZh ? 'CAS_CN' : 'IFRS_GAAP'),
    voucherDate: genDate,
  })
  const stamp = computeAuditEvidenceStamp({
    kind: 'standalone_html_single_report',
    shipmentRef: shipment.shipmentRef ?? '',
    totalBilledMinor: report.totalBilledMinor,
    totalHardDisputedMinor: report.totalHardDisputedMinor,
    auditedPayableMinor: report.auditedPayableMinor,
    findingIds: report.findings.map((f) => f.id),
  })

  const summaryById = new Map(report.lineSummaries.map((s) => [s.lineItemId, s]))
  const itemRows = billItems
    .map((item) => {
      const ls = summaryById.get(item.id)
      const hasErr = ls?.findings.some((f) => f.severity === 'error')
      const hasWarn = ls?.findings.some((f) => f.severity === 'warning')
      const statusHtml = hasErr
        ? `<span class="badge b-err">${isZh ? '硬性核减' : 'ERROR'}</span>`
        : hasWarn
          ? `<span class="badge b-warn">${isZh ? '预警核查' : 'WARN'}</span>`
          : `<span class="badge b-ok">${isZh ? '通过' : 'PASS'}</span>`
      return `<tr>
        <td><strong>${escapeHtml(item.rawName)}</strong>${
          ls?.canonicalNameZh
            ? `<div style="font-size:10px;color:#71717a">${escapeHtml(isZh ? ls.canonicalNameZh : (ls.canonicalNameEn ?? ls.canonicalNameZh))}</div>`
            : ''
        }</td>
        <td class="num">${item.quantity} ${escapeHtml(item.unit)}</td>
        <td class="num">${escapeHtml(item.currency)} ${item.unitPrice}</td>
        <td class="num">${item.currency === ccy ? '1.00' : escapeHtml(String(item.billedFxRate ?? shipment.benchmarkFxRates[item.currency] ?? 1))}</td>
        <td class="num">${escapeHtml(formatMoney(ls?.billedSettlementMinor ?? 0, ccy))}</td>
        <td class="num" style="color:${(ls?.hardDisputedMinor ?? 0) > 0 ? '#b91c1c' : '#71717a'}">${
          (ls?.hardDisputedMinor ?? 0) > 0
            ? `−${escapeHtml(formatMoney(ls!.hardDisputedMinor, ccy))}`
            : '—'
        }</td>
        <td>${statusHtml}</td>
      </tr>`
    })
    .join('')

  const findingRows =
    report.findings.length === 0
      ? `<tr><td colspan="4" style="text-align:center;color:#047857;padding:14px">${
          isZh ? '全部 20 项确定性审计规则校验通过，未发现异常。' : 'All 20 deterministic rules passed with 0 exceptions.'
        }</td></tr>`
      : report.findings
          .map(
            (f) => `<tr>
              <td><span class="badge ${
                f.severity === 'error' ? 'b-err' : f.severity === 'warning' ? 'b-warn' : 'b-adv'
              }">${escapeHtml(f.ruleId)}</span></td>
              <td><strong>${escapeHtml(isZh ? f.titleZh : f.titleEn)}</strong><div style="font-size:11px;color:#52525b;margin-top:2px">${escapeHtml(isZh ? f.detailZh : f.detailEn)}</div></td>
              <td class="num">${f.disputedAmountMinor > 0 ? escapeHtml(formatMoney(f.disputedAmountMinor, ccy)) : '—'}</td>
            </tr>`,
          )
          .join('')

  const refText = shipment.shipmentRef?.trim() || 'N/A'
  const docTitle = isZh
    ? `FreightLint 货代账单审定报告 — ${refText}`
    : `FreightLint Freight Bill Audit Report — ${refText}`

  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(docTitle)}</title>
  <style>${REPORT_CSS}</style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <div>
        <h1 class="title">${escapeHtml(isZh ? '国际货代账单审定与财务结算报告' : 'International Freight Bill Audit & Settlement Dossier')}</h1>
        <p class="subtitle">${escapeHtml(
          `${params.companyName ? `${params.companyName} · ` : ''}${shipment.forwarderName || 'Forwarder'} · ${shipment.incoterm} (${shipment.userRole}) · ${shipment.transportMode} ${shipment.containerCount}×${shipment.containerSize ?? '40HQ'} · POL ${shipment.originPortCode ?? 'N/A'}`,
        )}</p>
      </div>
      <div class="meta-right">
        <div>REF: ${escapeHtml(refText)}</div>
        <div>DATE: ${escapeHtml(genDate)}</div>
        <div>ENGINE: FreightLint R1–R20</div>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">${isZh ? '账单实列总额' : 'Total Invoiced'}</div>
        <div class="kpi-val">${escapeHtml(formatMoney(report.totalBilledMinor, ccy))}</div>
        <div class="kpi-sub">${billItems.length} ${isZh ? '项费用明细' : 'line items'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '审定硬性核减' : 'Hard Disputable'}</div>
        <div class="kpi-val ${report.totalHardDisputedMinor > 0 ? 'red' : 'green'}">${escapeHtml(formatMoney(report.totalHardDisputedMinor, ccy))}</div>
        <div class="kpi-sub">−${savingPct}% ${isZh ? '核减率' : 'reduction'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '核准应付总额' : 'Audited Payable'}</div>
        <div class="kpi-val">${escapeHtml(formatMoney(report.auditedPayableMinor, ccy))}</div>
        <div class="kpi-sub">${isZh ? '财务实付基准' : 'Approved settlement'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '规则异常分布' : 'Audit Findings'}</div>
        <div class="kpi-val">${report.counts.error} / ${report.counts.warning} / ${report.counts.advisory}</div>
        <div class="kpi-sub">${isZh ? '硬性 / 预警 / 参考' : 'Err / Warn / Adv'}</div>
      </div>
    </section>

    <h2>${isZh ? '费用明细与核减台账' : 'Itemized Bill & Deductions'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '费用项目' : 'Charge Item'}</th>
        <th class="num">${isZh ? '数量/单位' : 'Qty / Unit'}</th>
        <th class="num">${isZh ? '原币单价' : 'Unit Price'}</th>
        <th class="num">${isZh ? '汇率' : 'FX'}</th>
        <th class="num">${isZh ? `折合本币 (${escapeHtml(ccy)})` : `Billed (${escapeHtml(ccy)})`}</th>
        <th class="num">${isZh ? '核减额' : 'Disputed'}</th>
        <th>${isZh ? '状态' : 'Status'}</th>
      </tr></thead>
      <tbody>${itemRows}</tbody>
    </table>

    <h2>${isZh ? 'R1–R20 规则异常与审计依据' : 'R1–R20 Audit Findings & Evidence'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '规则编号' : 'Rule'}</th>
        <th>${isZh ? '异常说明与核算明细' : 'Finding & Deterministic Explanation'}</th>
        <th class="num">${isZh ? '争议金额' : 'Disputed'}</th>
      </tr></thead>
      <tbody>${findingRows}</tbody>
    </table>

    ${renderWireAndGlSections(payment, glVoucher, locale)}

    <footer class="footer">
      <span>FreightLint Local-First Audit Engine · 100% Zero-Server Offline Report</span>
      <span class="seal">SHA-256: ${escapeHtml(stamp.shortCode)}</span>
    </footer>
  </main>
</body>
</html>`
}

/**
 * Generates a self-contained, XSS-escaped offline HTML5 Monthly SOA Batch Audit Report.
 */
export function buildSoaBatchHtmlReport(params: {
  batch: BatchSoaAuditReport
  forwarderName: string
  locale?: 'zh' | 'en'
  glStandard?: AccountingStandardId
  wireFeeMajor?: number
  generatedDate?: string
}): string {
  const { batch, forwarderName } = params
  const locale = params.locale ?? 'zh'
  const isZh = locale === 'zh'
  const ccy = batch.settlementCurrency
  const genDate = params.generatedDate ?? new Date().toISOString().slice(0, 10)
  const savingPct =
    batch.totalBilledMinor > 0
      ? ((batch.totalHardDisputedMinor / batch.totalBilledMinor) * 100).toFixed(1)
      : '0.0'

  const payment = buildSoaBatchPaymentInstruction({
    batch,
    forwarderName,
    foreignWireFeeInSettlementMajor: params.wireFeeMajor,
  })
  const glVoucher = buildSoaBatchGlVoucher({
    batch,
    forwarderName,
    standard: params.glStandard ?? (isZh ? 'CAS_CN' : 'IFRS_GAAP'),
    voucherDate: genDate,
  })
  const stamp = computeAuditEvidenceStamp({
    kind: 'standalone_html_soa_report',
    forwarderName,
    totalShipments: batch.totalShipments,
    totalBilledMinor: batch.totalBilledMinor,
    totalHardDisputedMinor: batch.totalHardDisputedMinor,
    auditedPayableMinor: batch.auditedPayableMinor,
  })

  const blRows = batch.shipments
    .map(
      (s) => `<tr>
        <td><strong>${escapeHtml(s.blNo)}</strong>${
          s.matchedRateCardName
            ? `<div style="font-size:10px;color:#047857">${escapeHtml(s.matchedRateCardName)}</div>`
            : ''
        }</td>
        <td class="num">${s.billItems.length}</td>
        <td class="num">${escapeHtml(formatMoney(s.report.totalBilledMinor, ccy))}</td>
        <td class="num" style="color:${s.report.totalHardDisputedMinor > 0 ? '#b91c1c' : '#71717a'}">${
          s.report.totalHardDisputedMinor > 0
            ? `−${escapeHtml(formatMoney(s.report.totalHardDisputedMinor, ccy))}`
            : '—'
        }</td>
        <td class="num">${escapeHtml(formatMoney(s.report.auditedPayableMinor, ccy))}</td>
        <td><span class="badge ${s.report.counts.error > 0 ? 'b-err' : s.hasIssues ? 'b-warn' : 'b-ok'}">${
          s.report.counts.error > 0
            ? `${s.report.counts.error} ${isZh ? '硬性' : 'ERR'}`
            : s.hasIssues
              ? `${s.report.counts.warning} ${isZh ? '预警' : 'WARN'}`
              : isZh
                ? '通过'
                : 'CLEAN'
        }</span></td>
      </tr>`,
    )
    .join('')

  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(isZh ? `FreightLint 月结 SOA 批量审定报告 — ${forwarderName}` : `FreightLint Monthly SOA Audit — ${forwarderName}`)}</title>
  <style>${REPORT_CSS}</style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <div>
        <h1 class="title">${escapeHtml(isZh ? '月结对账单 (SOA) 批量审定与结算汇总报告' : 'Monthly Statement of Account (SOA) Audit Dossier')}</h1>
        <p class="subtitle">${escapeHtml(`${forwarderName} · ${batch.totalShipments} B/Ls · ${batch.totalLines} lines`)}</p>
      </div>
      <div class="meta-right">
        <div>DATE: ${escapeHtml(genDate)}</div>
        <div>FLAGGED: ${batch.flaggedShipments} / ${batch.totalShipments} B/Ls</div>
        <div>ENGINE: FreightLint R1–R20</div>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">${isZh ? '月结实列总额' : 'SOA Invoiced'}</div>
        <div class="kpi-val">${escapeHtml(formatMoney(batch.totalBilledMinor, ccy))}</div>
        <div class="kpi-sub">${batch.totalShipments} ${isZh ? '票提单' : 'shipments'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '月结硬性核减' : 'SOA Disputable'}</div>
        <div class="kpi-val ${batch.totalHardDisputedMinor > 0 ? 'red' : 'green'}">${escapeHtml(formatMoney(batch.totalHardDisputedMinor, ccy))}</div>
        <div class="kpi-sub">−${savingPct}% ${isZh ? '总核减率' : 'reduction'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '月结核准应付' : 'SOA Approved Payable'}</div>
        <div class="kpi-val">${escapeHtml(formatMoney(batch.auditedPayableMinor, ccy))}</div>
        <div class="kpi-sub">${isZh ? '合并结算总额' : 'Consolidated payable'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '异常提单统计' : 'Flagged Shipments'}</div>
        <div class="kpi-val">${batch.flaggedShipments} / ${batch.totalShipments}</div>
        <div class="kpi-sub">${batch.counts.error} ${isZh ? '硬性' : 'Err'} · ${batch.counts.warning} ${isZh ? '预警' : 'Warn'}</div>
      </div>
    </section>

    <h2>${isZh ? '逐票提单审定汇总表' : 'Per-Shipment Audit Summary'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '提单号 (B/L)' : 'B/L Ref'}</th>
        <th class="num">${isZh ? '明细行' : 'Lines'}</th>
        <th class="num">${isZh ? '账单总额' : 'Invoiced'}</th>
        <th class="num">${isZh ? '审定核减' : 'Disputed'}</th>
        <th class="num">${isZh ? '核准应付' : 'Approved'}</th>
        <th>${isZh ? '审定状态' : 'Status'}</th>
      </tr></thead>
      <tbody>${blRows}</tbody>
    </table>

    ${renderWireAndGlSections(payment, glVoucher, locale)}

    <footer class="footer">
      <span>FreightLint Local-First SOA Engine · 100% Zero-Server Offline Report</span>
      <span class="seal">SHA-256: ${escapeHtml(stamp.shortCode)}</span>
    </footer>
  </main>
</body>
</html>`
}
