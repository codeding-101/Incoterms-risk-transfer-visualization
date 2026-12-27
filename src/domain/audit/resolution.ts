import type { AuditFinding, AuditReport, LineAuditSummary } from './types'

export type FindingDecisionStatus = 'dispute' | 'waive' | 'pending_evidence'

export interface FindingDecision {
  status: FindingDecisionStatus
  note?: string
  decidedAt?: string
}

export type FindingDecisionMap = Record<string, FindingDecision>

export interface ResolvedAuditSummary {
  /**
   * Re-aggregated AuditReport where waived & pending-evidence findings no longer count toward
   * hard/advisory disputable reductions, preserving exact per-line dedup & billing-cap invariants.
   */
  effectiveReport: AuditReport
  disputedCount: number
  waivedCount: number
  pendingEvidenceCount: number
  /** Reduction in hard disputable amount attributable to auditor waivers / pending holds. */
  waivedAmountMinor: number
  waivedFindings: Array<{ finding: AuditFinding; decision: FindingDecision }>
  pendingFindings: Array<{ finding: AuditFinding; decision: FindingDecision }>
}

export function getEffectiveDecision(
  decisions: FindingDecisionMap | undefined,
  findingId: string,
): FindingDecision {
  const found = decisions?.[findingId]
  return found ?? { status: 'dispute' }
}

/**
 * Pure deterministic aggregator that applies per-finding auditor resolutions
 * (`dispute` | `waive` | `pending_evidence`) onto an AuditReport without mutating the original.
 */
export function applyFindingDecisions(
  report: AuditReport,
  decisions: FindingDecisionMap | undefined,
): ResolvedAuditSummary {
  const decisionMap = decisions ?? {}
  const waivedFindings: Array<{ finding: AuditFinding; decision: FindingDecision }> = []
  const pendingFindings: Array<{ finding: AuditFinding; decision: FindingDecision }> = []
  const activeFindings: AuditFinding[] = []
  const activeFindingIds = new Set<string>()

  for (const finding of report.findings) {
    const decision = getEffectiveDecision(decisionMap, finding.id)
    if (decision.status === 'waive') {
      waivedFindings.push({ finding, decision })
    } else if (decision.status === 'pending_evidence') {
      pendingFindings.push({ finding, decision })
    } else {
      activeFindings.push(finding)
      activeFindingIds.add(finding.id)
    }
  }

  let totalHardDisputedMinor = 0
  let totalAdvisoryDisputedMinor = 0

  const lineSummaries: LineAuditSummary[] = report.lineSummaries.map((line) => {
    const kept = line.findings.filter((f) => activeFindingIds.has(f.id))
    let maxHard = 0
    let maxAdvisory = 0
    for (const f of kept) {
      if (f.isAdvisory) {
        if (f.disputedAmountMinor > maxAdvisory) maxAdvisory = f.disputedAmountMinor
      } else if (f.disputedAmountMinor > maxHard) {
        maxHard = f.disputedAmountMinor
      }
    }

    const hardDisputedMinor = Math.min(line.billedSettlementMinor, maxHard)
    const remainingCap = Math.max(0, line.billedSettlementMinor - hardDisputedMinor)
    const advisoryDisputedMinor = Math.min(remainingCap, maxAdvisory)

    totalHardDisputedMinor += hardDisputedMinor
    totalAdvisoryDisputedMinor += advisoryDisputedMinor

    return {
      ...line,
      hardDisputedMinor,
      advisoryDisputedMinor,
      auditedPayableMinor: line.billedSettlementMinor - hardDisputedMinor,
      findings: kept,
    }
  })

  const effectiveReport: AuditReport = {
    ...report,
    totalHardDisputedMinor,
    totalAdvisoryDisputedMinor,
    auditedPayableMinor: report.totalBilledMinor - totalHardDisputedMinor,
    counts: {
      error: activeFindings.filter((f) => f.severity === 'error').length,
      warning: activeFindings.filter((f) => f.severity === 'warning').length,
      advisory: activeFindings.filter((f) => f.severity === 'advisory').length,
    },
    findings: activeFindings,
    lineSummaries,
  }

  return {
    effectiveReport,
    disputedCount: activeFindings.length,
    waivedCount: waivedFindings.length,
    pendingEvidenceCount: pendingFindings.length,
    waivedAmountMinor: Math.max(0, report.totalHardDisputedMinor - totalHardDisputedMinor),
    waivedFindings,
    pendingFindings,
  }
}
