import { formatMoney } from '@/domain/primitives/money'
import type { AuditEvidenceStamp } from '@/domain/primitives/auditFingerprint'
import type { BatchSoaAuditReport } from './batchAudit'
import type { AuditFinding, AuditReport, AuditSeverity } from './types'

export interface SarifLog {
  $schema: string
  version: '2.1.0'
  runs: Array<{
    tool: {
      driver: {
        name: string
        version: string
        informationUri: string
        rules: Array<{
          id: string
          shortDescription: { text: string }
        }>
      }
    }
    properties?: Record<string, string | number | boolean>
    results: Array<{
      ruleId: string
      level: 'error' | 'warning' | 'note'
      message: { text: string }
      locations: Array<{
        physicalLocation: {
          artifactLocation: { uri: string }
        }
      }>
      properties: Record<string, string | number | boolean>
    }>
  }>
}

function mapSeverityToSarifLevel(severity: AuditSeverity): 'error' | 'warning' | 'note' {
  if (severity === 'error') return 'error'
  if (severity === 'warning') return 'warning'
  return 'note'
}

function collectRuleDescriptors(findings: AuditFinding[]): Array<{
  id: string
  shortDescription: { text: string }
}> {
  const seen = new Map<string, string>()
  for (const f of findings) {
    if (!seen.has(f.ruleId)) {
      seen.set(f.ruleId, f.titleEn)
    }
  }
  return Array.from(seen.entries()).map(([id, text]) => ({
    id,
    shortDescription: { text },
  }))
}

/**
 * Formats a Single-Bill AuditReport as an OASIS SARIF 2.1.0 log for CI/ERP ingestion.
 */
export function buildSingleBillSarif(params: {
  report: AuditReport
  artifactUri: string
  toolVersion: string
  shipmentRef?: string
  stamp?: AuditEvidenceStamp
}): SarifLog {
  const { report, artifactUri, toolVersion, shipmentRef, stamp } = params
  const ccy = report.settlementCurrency
  const lineById = new Map(report.lineSummaries.map((l) => [l.lineItemId, l]))

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'FreightLint',
            version: toolVersion,
            informationUri:
              'https://github.com/codeding-101/Incoterms-risk-transfer-visualization',
            rules: collectRuleDescriptors(report.findings),
          },
        },
        properties: {
          mode: 'single',
          shipmentRef: shipmentRef || 'N/A',
          settlementCurrency: ccy,
          totalBilledMinor: report.totalBilledMinor,
          totalHardDisputedMinor: report.totalHardDisputedMinor,
          auditedPayableMinor: report.auditedPayableMinor,
          ...(stamp ? { sha256ShortCode: stamp.shortCode, sha256: stamp.sha256 } : {}),
        },
        results: report.findings.map((f) => {
          const line = lineById.get(f.lineItemId)
          const chargePrefix = line ? `[${line.rawName}] ` : ''
          const amtText =
            f.disputedAmountMinor > 0
              ? ` (Disputable: ${formatMoney(f.disputedAmountMinor, ccy)})`
              : ''
          return {
            ruleId: f.ruleId,
            level: mapSeverityToSarifLevel(f.severity),
            message: {
              text: `${chargePrefix}${f.titleEn}: ${f.detailEn}${amtText}`,
            },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: artifactUri },
                },
              },
            ],
            properties: {
              findingId: f.id,
              category: f.category,
              disputedAmountMinor: f.disputedAmountMinor,
              currency: ccy,
              isAdvisory: Boolean(f.isAdvisory),
              ...(shipmentRef ? { shipmentRef } : {}),
            },
          }
        }),
      },
    ],
  }
}

/**
 * Formats a Monthly SOA BatchSoaAuditReport as an OASIS SARIF 2.1.0 log for CI/ERP ingestion.
 */
export function buildBatchSoaSarif(params: {
  batch: BatchSoaAuditReport
  artifactUri: string
  toolVersion: string
  stamp?: AuditEvidenceStamp
}): SarifLog {
  const { batch, artifactUri, toolVersion, stamp } = params
  const ccy = batch.settlementCurrency
  const allFindings: AuditFinding[] = []
  const results: SarifLog['runs'][number]['results'] = []

  for (const s of batch.shipments) {
    const lineById = new Map(s.report.lineSummaries.map((l) => [l.lineItemId, l]))
    for (const f of s.report.findings) {
      allFindings.push(f)
      const line = lineById.get(f.lineItemId)
      const chargePrefix = line ? `[${line.rawName}] ` : ''
      const amtText =
        f.disputedAmountMinor > 0
          ? ` (Disputable: ${formatMoney(f.disputedAmountMinor, ccy)})`
          : ''
      results.push({
        ruleId: f.ruleId,
        level: mapSeverityToSarifLevel(f.severity),
        message: {
          text: `[B/L ${s.blNo}] ${chargePrefix}${f.titleEn}: ${f.detailEn}${amtText}`,
        },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: artifactUri },
            },
          },
        ],
        properties: {
          blNo: s.blNo,
          findingId: f.id,
          category: f.category,
          disputedAmountMinor: f.disputedAmountMinor,
          currency: ccy,
          isAdvisory: Boolean(f.isAdvisory),
        },
      })
    }
  }

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'FreightLint',
            version: toolVersion,
            informationUri:
              'https://github.com/codeding-101/Incoterms-risk-transfer-visualization',
            rules: collectRuleDescriptors(allFindings),
          },
        },
        properties: {
          mode: 'soa',
          totalShipments: batch.totalShipments,
          flaggedShipments: batch.flaggedShipments,
          settlementCurrency: ccy,
          totalBilledMinor: batch.totalBilledMinor,
          totalHardDisputedMinor: batch.totalHardDisputedMinor,
          auditedPayableMinor: batch.auditedPayableMinor,
          ...(stamp ? { sha256ShortCode: stamp.shortCode, sha256: stamp.sha256 } : {}),
        },
        results,
      },
    ],
  }
}
