import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import {
  applyFindingDecisions,
  getEffectiveDecision,
  type FindingDecisionMap,
} from '@/domain/audit/resolution'
import {
  clearLedgerRecords,
  computeLedgerAnalytics,
  createLedgerRecord,
  getEffectiveRealizedMinor,
  saveLedgerRecord,
  updateLedgerRecordSettlement,
} from '@/storage/auditLedger'
import { buildLedgerManagementWorkbook } from '@/exporters/ledgerAnalyticsExport'
import { FindingsInspector } from '@/ui/components/FindingsInspector'
import { FormalClaimLetterView } from '@/ui/components/FormalClaimLetterView'
import { LedgerView } from '@/ui/components/ledger/LedgerView'

const NOOP = () => {}
const BANNED_SLANG_RE = /翻车|钓鱼|宰客|套路|暴利加严体检|踩坑/

describe('Phase 23: Per-Finding Auditor Resolution & Realized Credit Note Recovery Ledger', () => {
  it('applies dispute / waive / pending_evidence decisions deterministically while preserving per-line dedup caps', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const rawReport = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })

    // Empty decision map preserves exact totals
    const unmodified = applyFindingDecisions(rawReport, undefined)
    expect(unmodified.effectiveReport.totalHardDisputedMinor).toBe(rawReport.totalHardDisputedMinor)
    expect(unmodified.waivedCount).toBe(0)
    expect(unmodified.waivedAmountMinor).toBe(0)
    expect(getEffectiveDecision(undefined, 'any-id').status).toBe('dispute')

    // Demo 2 PSS line has multiple overlapping findings (R2, R4, R5)
    const pssLine = demo2.billItems.find((b) => b.rawName.includes('PSS'))!
    const docLine = demo2.billItems.find((b) => b.rawName.includes('DOC'))!
    const pssFindings = rawReport.findings.filter((f) => f.lineItemId === pssLine.id)
    expect(pssFindings.length).toBeGreaterThanOrEqual(2)

    // Waiving ONLY the first PSS finding leaves the other hard findings active -> line remains fully disputed!
    const partialDecisions: FindingDecisionMap = {
      [pssFindings[0]!.id]: { status: 'waive', note: 'Approved temporarily' },
    }
    const partialRes = applyFindingDecisions(rawReport, partialDecisions)
    expect(partialRes.waivedCount).toBe(1)
    expect(partialRes.effectiveReport.totalHardDisputedMinor).toBe(rawReport.totalHardDisputedMinor)

    // Waiving ALL findings on PSS line reduces totalHardDisputedMinor cleanly
    const allPssDecisions: FindingDecisionMap = {}
    for (const f of pssFindings) {
      allPssDecisions[f.id] = { status: 'waive', note: '经业务总监邮件特批旺季临时加费' }
    }
    // Also mark one DOC finding as pending_evidence
    const docFinding = rawReport.findings.find((f) => f.lineItemId === docLine.id)!
    allPssDecisions[docFinding.id] = { status: 'pending_evidence', note: '待提供船东水单' }

    const resolved = applyFindingDecisions(rawReport, allPssDecisions)
    expect(resolved.waivedCount).toBe(pssFindings.length)
    expect(resolved.pendingEvidenceCount).toBe(1)
    expect(resolved.waivedFindings[0]?.decision.note).toContain('业务总监')
    expect(resolved.pendingFindings[0]?.finding.id).toBe(docFinding.id)
    expect(resolved.effectiveReport.totalHardDisputedMinor).toBeLessThan(rawReport.totalHardDisputedMinor)
    expect(resolved.waivedAmountMinor).toBe(
      rawReport.totalHardDisputedMinor - resolved.effectiveReport.totalHardDisputedMinor,
    )
    expect(resolved.effectiveReport.auditedPayableMinor).toBe(
      rawReport.totalBilledMinor - resolved.effectiveReport.totalHardDisputedMinor,
    )

    // Advisory finding preservation check (Demo 1 has advisory/warning benchmark findings)
    const demo1 = DEMO_SCENARIOS[0]!
    const d1Raw = runFreightAudit({ shipment: demo1.shipment, billItems: demo1.billItems })
    const d1Resolved = applyFindingDecisions(d1Raw, {})
    expect(d1Resolved.effectiveReport.totalAdvisoryDisputedMinor).toBe(
      d1Raw.totalAdvisoryDisputedMinor,
    )
  })

  it('tracks partial Credit Note settlements, CN refs, forwarder recovery rate % & backward-compatible legacy records', async () => {
    await clearLedgerRecords()
    const demo2 = DEMO_SCENARIOS[1]!
    const report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })

    const decisions: FindingDecisionMap = {
      [report.findings[0]!.id]: { status: 'waive', note: 'Approved exception' },
    }
    const rec = createLedgerRecord({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
      report,
      findingDecisions: decisions,
      waivedCount: 1,
    })
    await saveLedgerRecord(rec)

    // Initially disputing -> realized = 0
    expect(getEffectiveRealizedMinor(rec)).toBe(0)

    // Record partial negotiated recovery: claimed CNY 12,151.00 (1215100), actually recovered CNY 10,800.00 (1080000)
    const updatedList = await updateLedgerRecordSettlement(rec.id, {
      disputeStatus: 'recovered',
      actualRecoveredMinor: 1080000,
      creditNoteRef: 'CN-202605-0088',
    })
    const updated = updatedList.find((r) => r.id === rec.id)!
    expect(updated.actualRecoveredMinor).toBe(1080000)
    expect(updated.creditNoteRef).toBe('CN-202605-0088')
    expect(updated.settledAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(updated.findingDecisions?.[report.findings[0]!.id]?.status).toBe('waive')
    expect(getEffectiveRealizedMinor(updated)).toBe(1080000)

    // Legacy record (no actualRecoveredMinor, status = recovered) still falls back cleanly to 100% of totalHardDisputedMinor
    const legacyRec = {
      ...createLedgerRecord({
        shipment: { ...demo2.shipment, shipmentRef: 'LEGACY-001', forwarderName: 'Legacy Freight' },
        billItems: demo2.billItems,
        quoteItems: demo2.quoteItems,
        report,
      }),
      disputeStatus: 'recovered' as const,
      actualRecoveredMinor: undefined,
    }
    expect(getEffectiveRealizedMinor(legacyRec)).toBe(report.totalHardDisputedMinor)

    const analytics = computeLedgerAnalytics([updated, legacyRec])
    const plfStat = analytics.forwarderStats.find(
      (f) => f.forwarderName === demo2.shipment.forwarderName,
    )!
    expect(plfStat.realizedRecoveredMinor).toBe(1080000)
    expect(plfStat.recoveryRatePct).toBe(88.9)

    // Management workbook includes real recovery & CN ref columns cleanly
    const blob = await buildLedgerManagementWorkbook([updated, legacyRec], 'zh')
    expect(blob.size).toBeGreaterThan(4000)
    await clearLedgerRecords()
  })

  it('renders FindingsInspector waivers, FormalClaimLetterView Approved Variances Memo & LedgerView recovery cleanly in zh & en', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const rawReport = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })
    const decisions: FindingDecisionMap = {
      [rawReport.findings[0]!.id]: { status: 'waive', note: 'Ops Director approved' },
      [rawReport.findings[1]!.id]: { status: 'pending_evidence', note: 'Awaiting carrier receipt' },
    }
    const resolved = applyFindingDecisions(rawReport, decisions)
    const record = {
      ...createLedgerRecord({
        shipment: demo2.shipment,
        billItems: demo2.billItems,
        quoteItems: demo2.quoteItems,
        report: resolved.effectiveReport,
        findingDecisions: decisions,
        waivedCount: resolved.waivedCount,
      }),
      disputeStatus: 'recovered' as const,
      actualRecoveredMinor: 1080000,
      creditNoteRef: 'CN-202605-0088',
    }

    for (const locale of ['zh', 'en'] as const) {
      const inspHtml = renderToStaticMarkup(
        <FindingsInspector
          locale={locale}
          report={rawReport}
          shipment={demo2.shipment}
          billItems={demo2.billItems}
          selectedLineId={null}
          findingDecisions={decisions}
          waivedCount={resolved.waivedCount}
          pendingEvidenceCount={resolved.pendingEvidenceCount}
          waivedAmountMinor={resolved.waivedAmountMinor}
          onUpdateDecision={NOOP}
          onResetDecisions={NOOP}
          onLocateLine={NOOP}
        />,
      )
      expect(inspHtml).toContain('Ops Director approved')
      expect(inspHtml).toContain('Awaiting carrier receipt')
      expect(inspHtml).not.toMatch(BANNED_SLANG_RE)

      const letterHtml = renderToStaticMarkup(
        <FormalClaimLetterView
          shipment={demo2.shipment}
          billItems={demo2.billItems}
          report={resolved.effectiveReport}
          waivedFindings={resolved.waivedFindings}
          includeDD={false}
          language={locale}
          companyName="Test Corp"
          contactName="Finance Lead"
        />,
      )
      expect(letterHtml).toContain('Ops Director approved')
      expect(letterHtml).not.toMatch(BANNED_SLANG_RE)

      const ledgerHtml = renderToStaticMarkup(
        <LedgerView
          locale={locale}
          records={[record]}
          onReopenRecord={NOOP}
          onUpdateStatus={NOOP}
          onUpdateSettlement={NOOP}
          onDeleteRecord={NOOP}
          onClearAll={NOOP}
          onRestoreBackup={async () => {}}
        />,
      )
      expect(ledgerHtml).toContain('CN-202605-0088')
      expect(ledgerHtml).toContain('CNY 10,800.00')
      expect(ledgerHtml).not.toMatch(BANNED_SLANG_RE)
    }
  })
})
