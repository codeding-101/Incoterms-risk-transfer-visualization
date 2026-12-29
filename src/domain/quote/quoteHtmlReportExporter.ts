import { escapeHtml } from '@/domain/audit/htmlReportExporter'
import type { ShipmentContext } from '@/domain/audit/types'
import { computeAuditEvidenceStamp } from '@/domain/primitives/auditFingerprint'
import { formatMoney } from '@/domain/primitives/money'
import type { QuoteComparisonResult } from './quoteComparator'

const QUOTE_HTML_CSS = `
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
  .kpi-val { font-size: 17px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
  .kpi-val.green { color: #047857; }
  .kpi-val.red { color: #b91c1c; }
  .kpi-sub { font-size: 11px; color: #71717a; margin-top: 2px; }
  h2 { font-size: 13px; font-weight: 700; margin: 22px 0 8px; padding-bottom: 6px; border-bottom: 1px solid #e4e4e7; text-transform: uppercase; letter-spacing: 0.03em; color: #18181b; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { text-align: left; font-size: 11px; color: #52525b; background: #f4f4f5; border-bottom: 1px solid #d4d4d8; padding: 7px 8px; font-weight: 600; }
  td { border-bottom: 1px solid #f4f4f5; padding: 7px 8px; vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
  .badge { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; border: 1px solid; white-space: nowrap; }
  .b-win { color: #047857; background: #ecfdf5; border-color: #a7f3d0; }
  .b-bait { color: #b91c1c; background: #fef2f2; border-color: #fecaca; }
  .b-warn { color: #92400e; background: #fffbeb; border-color: #fde68a; }
  .b-muted { color: #52525b; background: #f4f4f5; border-color: #d4d4d8; }
  .tfoot td { font-weight: 700; background: #fafafa; border-top: 1px solid #d4d4d8; }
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

/**
 * Generates a self-contained, XSS-escaped offline HTML5 Forwarder Quote Comparison & Bid Award Dossier
 * ready for WeChat/Email distribution and A4 procurement approval sign-off.
 */
export function buildQuoteCompareHtmlReport(params: {
  result: QuoteComparisonResult
  shipment: ShipmentContext
  locale?: 'zh' | 'en'
  generatedDate?: string
}): string {
  const { result, shipment } = params
  const isZh = (params.locale ?? 'zh') === 'zh'
  const ccy = result.settlementCurrency
  const genDate = params.generatedDate ?? new Date().toISOString().slice(0, 10)
  const ranked = [...result.offers].sort((a, b) => a.trueRank - b.trueRank)
  const winner = ranked[0] ?? null
  const baitOffers = ranked.filter((o) => o.isLowBallBait)

  const stamp = computeAuditEvidenceStamp({
    kind: 'standalone_html_quote_award',
    mode: shipment.transportMode,
    incoterm: shipment.incoterm,
    port: shipment.originPortCode ?? '',
    currency: ccy,
    winnerOfferId: result.winnerOfferId ?? '',
    spreadMinor: result.spreadMinor,
    offers: ranked.map((o) => ({
      name: o.forwarderName,
      quoted: o.quotedTotalMinor,
      omitted: o.estimatedOmissionsMinor,
      landed: o.trueLandedTotalMinor,
    })),
  })

  const offerRows = ranked
    .map((o) => {
      const isWinner = o.offerId === result.winnerOfferId
      const badges: string[] = []
      if (isWinner) {
        badges.push(`<span class="badge b-win">${isZh ? '推荐定标 #1' : 'RECOMMENDED #1'}</span>`)
      } else {
        badges.push(`<span class="badge b-muted">#${o.trueRank}</span>`)
      }
      if (o.isLowBallBait) {
        badges.push(`<span class="badge b-bait">${isZh ? '低价漏项陷阱' : 'LOW-BALL BAIT'}</span>`)
      }
      const omittedDetail =
        o.omittedCharges.length > 0
          ? `<div style="font-size:10px;color:#92400e;margin-top:2px">${escapeHtml(
              `${isZh ? '漏报补估: ' : 'Omitted: '}${o.omittedCharges
                .map((c) => (isZh ? c.nameZh : c.nameEn))
                .join('、')}`,
            )}</div>`
          : ''

      return `<tr>
        <td><strong>${escapeHtml(o.forwarderName)}</strong> ${badges.join(' ')}${omittedDetail}</td>
        <td class="num">${escapeHtml(formatMoney(o.quotedTotalMinor, ccy))}</td>
        <td class="num" style="color:${o.fxMarkupExtraMinor > 0 ? '#92400e' : '#71717a'}">${
          o.fxMarkupExtraMinor > 0 ? `+${escapeHtml(formatMoney(o.fxMarkupExtraMinor, ccy))}` : '—'
        }</td>
        <td class="num" style="color:${o.estimatedOmissionsMinor > 0 ? '#b91c1c' : '#71717a'}">${
          o.estimatedOmissionsMinor > 0
            ? `+${escapeHtml(formatMoney(o.estimatedOmissionsMinor, ccy))}`
            : '—'
        }</td>
        <td class="num"><strong>${escapeHtml(formatMoney(o.trueLandedTotalMinor, ccy))}</strong></td>
        <td class="num">${o.transitDays ? `${o.transitDays}d` : '—'} / ${o.freeTimeDays ? `${o.freeTimeDays}d` : '—'}</td>
      </tr>`
    })
    .join('')

  const matrixHeaders = ranked
    .map((o) => `<th class="num">${escapeHtml(o.forwarderName)}</th>`)
    .join('')

  const matrixRowsHtml = result.matrixRows
    .map((row) => {
      const cells = ranked
        .map((o) => {
          const val = row.byOfferMinor[o.offerId]
          const est = row.omittedEstimateByOfferMinor[o.offerId]
          if (val !== null && val !== undefined) {
            return `<td class="num">${escapeHtml(formatMoney(val, ccy))}</td>`
          }
          if (est && est > 0) {
            return `<td class="num" style="color:#b91c1c"><span class="badge b-warn">${isZh ? '漏报补估' : 'Est.'}</span> ${escapeHtml(formatMoney(est, ccy))}</td>`
          }
          return `<td class="num" style="color:#a1a1aa">—</td>`
        })
        .join('')
      return `<tr>
        <td>${escapeHtml(isZh ? row.labelZh : row.labelEn)}${
          row.isMandatory
            ? ` <span class="badge b-muted">${isZh ? '必备项' : 'Mandatory'}</span>`
            : ''
        }</td>
        ${cells}
      </tr>`
    })
    .join('')

  const laneDesc = [
    `${shipment.incoterm} (${shipment.userRole})`,
    shipment.transportMode === 'FCL' || shipment.transportMode === 'RAIL'
      ? `${shipment.transportMode} ${shipment.containerCount}×${shipment.containerSize ?? '40HQ'}`
      : `${shipment.transportMode} ${shipment.volumeCbm ?? 0} CBM / ${shipment.actualGrossWeightKg ?? 0} KG`,
    `POL ${shipment.originPortCode ?? 'N/A'}`,
    shipment.destinationRegion ? `Lane ${shipment.destinationRegion}` : '',
  ]
    .filter(Boolean)
    .join(' · ')

  return `<!DOCTYPE html>
<html lang="${isZh ? 'zh-CN' : 'en'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(isZh ? `FreightLint 多货代报价定标审批表 — ${genDate}` : `FreightLint Forwarder Bid Award Dossier — ${genDate}`)}</title>
  <style>${QUOTE_HTML_CSS}</style>
</head>
<body>
  <main class="sheet">
    <header class="header">
      <div>
        <h1 class="title">${escapeHtml(isZh ? '国际物流多货代报价拉齐比价与定标审批表' : 'Forwarder Quote Comparison & Bid Award Approval Dossier')}</h1>
        <p class="subtitle">${escapeHtml(laneDesc)}</p>
      </div>
      <div class="meta-right">
        <div>DATE: ${escapeHtml(genDate)}</div>
        <div>OFFERS: ${ranked.length} Forwarders</div>
        <div>ENGINE: FreightLint Quote PK</div>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi">
        <div class="kpi-label">${isZh ? '推荐中标货代 (#1)' : 'Recommended Winner (#1)'}</div>
        <div class="kpi-val green">${escapeHtml(winner?.forwarderName ?? '—')}</div>
        <div class="kpi-sub">${isZh ? '真实落地成本最低' : 'Lowest normalized landed cost'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '中标真实全包成本' : 'Winner True Landed Cost'}</div>
        <div class="kpi-val">${winner ? escapeHtml(formatMoney(winner.trueLandedTotalMinor, ccy)) : '—'}</div>
        <div class="kpi-sub">${isZh ? `含漏项补估与汇差还原 (${ccy})` : `Normalized in ${ccy}`}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '最高/最低落地价差' : 'High–Low Landed Spread'}</div>
        <div class="kpi-val">${escapeHtml(formatMoney(result.spreadMinor, ccy))}</div>
        <div class="kpi-sub">${isZh ? '本票比价直接降本空间' : 'Direct procurement savings'}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${isZh ? '识破低价漏项陷阱' : 'Low-Ball Bait Detected'}</div>
        <div class="kpi-val ${baitOffers.length > 0 ? 'red' : 'green'}">${baitOffers.length} ${isZh ? '家' : 'bid(s)'}</div>
        <div class="kpi-sub">${
          baitOffers.length > 0
            ? escapeHtml(baitOffers.map((b) => b.forwarderName).join(', '))
            : isZh
              ? '各家报价透明无倒挂'
              : 'All bids transparent'
        }</div>
      </div>
    </section>

    <h2>${isZh ? '真实全包落地成本排名（含漏报港杂补估与隐性汇差）' : 'Normalized True Landed Cost Ranking'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '竞价货代与风险标识' : 'Forwarder & Risk Flags'}</th>
        <th class="num">${isZh ? '表面报价合计' : 'Surface Quote'}</th>
        <th class="num">${isZh ? '隐性汇差溢价' : 'FX Markup'}</th>
        <th class="num">${isZh ? '漏报必备项补估' : 'Omitted Est.'}</th>
        <th class="num">${isZh ? '真实落地总成本' : 'True Landed'}</th>
        <th class="num">${isZh ? '航程 / 免箱' : 'Transit / FT'}</th>
      </tr></thead>
      <tbody>${offerRows}</tbody>
    </table>

    <h2>${isZh ? '标准科目逐项拉齐对比矩阵' : 'Line-by-Line Canonical Charge Matrix'}</h2>
    <table>
      <thead><tr>
        <th>${isZh ? '标准费用科目' : 'Canonical Charge Item'}</th>
        ${matrixHeaders}
      </tr></thead>
      <tbody>${matrixRowsHtml}</tbody>
      <tfoot>
        <tr class="tfoot">
          <td>${isZh ? '真实全包落地合计' : 'True Normalized Landed Total'}</td>
          ${ranked
            .map((o) => `<td class="num">${escapeHtml(formatMoney(o.trueLandedTotalMinor, ccy))}</td>`)
            .join('')}
        </tr>
      </tfoot>
    </table>

    <section class="sign-grid">
      <div class="sign-box">
        <strong>${isZh ? '物流/单证比价经办' : 'Prepared By (Logistics)'}</strong>
        <div class="sign-line">${isZh ? '签字 / 日期' : 'Signature / Date'}</div>
      </div>
      <div class="sign-box">
        <strong>${isZh ? '供应链/采购复核' : 'Reviewed By (Procurement)'}</strong>
        <div class="sign-line">${isZh ? '签字 / 日期' : 'Signature / Date'}</div>
      </div>
      <div class="sign-box">
        <strong>${isZh ? '财务/管理层定标核准' : 'Approved By (Finance / GM)'}</strong>
        <div class="sign-line">${isZh ? '签字 / 日期' : 'Signature / Date'}</div>
      </div>
    </section>

    <footer class="footer">
      <span>FreightLint Pre-Booking Quote Comparator · 100% Zero-Server Offline Award Dossier</span>
      <span class="seal">SHA-256: ${escapeHtml(stamp.shortCode)}</span>
    </footer>
  </main>
</body>
</html>`
}
