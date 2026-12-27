import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DEFAULT_RULES_PACK } from '@/rules'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { MONTHLY_SOA_DEMO } from '@/demos/soaDemo'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import {
  buildSampleBaitAndSwitchV2,
  buildSecondRoundPushbackText,
  diffBillRevisions,
} from '@/domain/audit/revisionDiff'
import { calculateDD } from '@/domain/dd/ddCalculator'
import { getDefaultDDInput } from '@/domain/dd/ddTemplates'
import {
  canonicalizeForDigest,
  computeAuditEvidenceStamp,
  sha256Hex,
} from '@/domain/primitives/auditFingerprint'
import { RevisionDiffPanel } from '@/ui/components/RevisionDiffPanel'
import { FormalClaimLetterView } from '@/ui/components/FormalClaimLetterView'
import { SoaClaimPrintModal } from '@/ui/components/soa/SoaClaimPrintModal'
import { DDClaimPrintModal } from '@/ui/components/dd/DDClaimPrintModal'

const NOOP = () => {}
const BANNED_SLANG_RE = /翻车|钓鱼|宰客|套路|暴利加严体检|踩坑/

describe('Phase 24: Invoice Revision Diff (v1 -> v2) & Synchronous FIPS SHA-256 Audit Evidence Digest', () => {
  it('matches Node native crypto SHA-256 bit-for-bit across empty, ASCII, multi-block UTF-8 & canonical key order', () => {
    const vectors = [
      '',
      'abc',
      'FreightLint v2.8.0 — 开源本地货代账单审计与 D&D 核查台 (100% Zero-Server)',
      'A'.repeat(200) + '海运费核减确认函'.repeat(40),
    ]
    for (const msg of vectors) {
      const expected = createHash('sha256').update(msg, 'utf8').digest('hex')
      expect(sha256Hex(msg)).toBe(expected)
    }

    // Canonicalization is invariant to object key insertion order and drops undefined keys
    const s1 = computeAuditEvidenceStamp({ b: 2, a: 1, nested: { y: 'yes', x: undefined, z: [3, 4] } })
    const s2 = computeAuditEvidenceStamp({ nested: { z: [3, 4], y: 'yes' }, a: 1, b: 2 })
    expect(s1.sha256).toBe(s2.sha256)
    expect(s1.shortCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/)
    expect(canonicalizeForDigest({ z: 1, a: 2 })).toBe('{"a":2,"z":1}')
  })

  it('catches bait-and-switch stealth FX hikes, newly injected fees, unresolved disputes & clean revisions accurately', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const v1Report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })
    const v2Bait = buildSampleBaitAndSwitchV2(demo2.billItems)

    const diff = diffBillRevisions({
      shipment: demo2.shipment,
      baselineItems: demo2.billItems,
      revisedItems: v2Bait,
      baselineReport: v1Report,
    })

    expect(diff.verdict).toBe('bait_and_switch_detected')
    expect(diff.hasBaitAndSwitch).toBe(true)
    expect(diff.counts.resolved_removed).toBeGreaterThanOrEqual(1)
    expect(diff.counts.reduced).toBeGreaterThanOrEqual(1)
    expect(diff.counts.stealth_increase).toBeGreaterThanOrEqual(1)
    expect(diff.counts.newly_injected).toBe(1)
    expect(diff.counts.unchanged_disputed).toBeGreaterThanOrEqual(1)
    expect(diff.totalStealthAddedMinor).toBeGreaterThan(85000) // ¥850 admin + FX hike on USD line
    expect(diff.totalReducedMinor).toBeGreaterThan(0)
    // Stealth rows sort to the very top of diff.rows
    expect(['stealth_increase', 'newly_injected']).toContain(diff.rows[0]!.kind)

    // Bilingual Round-2 pushback emails
    for (const lang of ['zh', 'en', 'bilingual'] as const) {
      const text = buildSecondRoundPushbackText(diff, demo2.shipment, lang)
      expect(text).toContain(demo2.shipment.shipmentRef!)
      expect(text).toContain('850.00')
      expect(text).not.toMatch(BANNED_SLANG_RE)
    }

    // Incomplete revision (identical v1 -> v2 with existing hard errors, zero stealth additions)
    const incomplete = diffBillRevisions({
      shipment: demo2.shipment,
      baselineItems: demo2.billItems,
      revisedItems: demo2.billItems,
      baselineReport: v1Report,
    })
    expect(incomplete.verdict).toBe('incomplete_revision')
    expect(incomplete.hasBaitAndSwitch).toBe(false)
    expect(incomplete.unresolvedDisputedCount).toBeGreaterThan(0)

    // Clean revision including an unrecognized custom fee name (exercises raw-key matching & 100% func coverage)
    const cleanItems = [
      {
        id: 'cl-1',
        rawName: 'Ocean Freight',
        currency: 'USD' as const,
        unitPrice: 2350,
        quantity: 1,
        unit: 'per_container' as const,
        billedAmount: 2350,
        billedFxRate: 7.15,
      },
      {
        id: 'cl-2',
        rawName: 'Custom Port Wharfage',
        currency: 'CNY' as const,
        unitPrice: 120,
        quantity: 1,
        unit: 'per_bl' as const,
        billedAmount: 120,
      },
    ]
    const cleanDiff = diffBillRevisions({
      shipment: { ...demo2.shipment, containerCount: 1 },
      baselineItems: cleanItems,
      revisedItems: cleanItems,
    })
    expect(cleanDiff.verdict).toBe('clean_revision')
    expect(cleanDiff.counts.unchanged_clean).toBe(2)
  })

  it('renders RevisionDiffPanel and SHA-256 stamps across all three printable A4 Claim Letters cleanly', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const v1Report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })
    const v2Bait = buildSampleBaitAndSwitchV2(demo2.billItems)
    const v2Report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: v2Bait,
      quoteItems: demo2.quoteItems,
    })
    const soaReport = runBatchSoaAudit({
      defaultShipment: MONTHLY_SOA_DEMO.defaultShipment,
      billItems: MONTHLY_SOA_DEMO.billItems,
      perBlOverrides: MONTHLY_SOA_DEMO.perBlOverrides,
      rulesPack: DEFAULT_RULES_PACK,
    })
    const ddInput = getDefaultDDInput()
    const ddRes = calculateDD(ddInput)

    for (const locale of ['zh', 'en'] as const) {
      const emptyDiffHtml = renderToStaticMarkup(
        <RevisionDiffPanel
          locale={locale}
          shipment={demo2.shipment}
          currentBillItems={demo2.billItems}
          currentReport={v1Report}
          baselineSnapshot={null}
          ledgerRecords={[]}
          rulesPack={DEFAULT_RULES_PACK}
          onLockCurrentAsBaseline={NOOP}
          onSelectLedgerAsBaseline={NOOP}
          onLoadDemoBaitAndSwitch={NOOP}
          onClearBaseline={NOOP}
          onOpenImportV2File={NOOP}
        />,
      )
      expect(emptyDiffHtml).toContain('v1')
      expect(emptyDiffHtml).not.toMatch(BANNED_SLANG_RE)

      const activeDiffHtml = renderToStaticMarkup(
        <RevisionDiffPanel
          locale={locale}
          shipment={demo2.shipment}
          currentBillItems={v2Bait}
          currentReport={v2Report}
          baselineSnapshot={{
            label: 'NGB-USWC-20260509 · v1',
            capturedAt: '2026-12-27T00:00:00.000Z',
            items: demo2.billItems,
            report: v1Report,
          }}
          ledgerRecords={[]}
          rulesPack={DEFAULT_RULES_PACK}
          onLockCurrentAsBaseline={NOOP}
          onSelectLedgerAsBaseline={NOOP}
          onLoadDemoBaitAndSwitch={NOOP}
          onClearBaseline={NOOP}
          onOpenImportV2File={NOOP}
        />,
      )
      expect(activeDiffHtml).toContain('850.00')
      expect(activeDiffHtml).not.toMatch(BANNED_SLANG_RE)
    }

    const digestPattern = /SHA-256: [0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}/

    const singleA4 = renderToStaticMarkup(
      <FormalClaimLetterView
        shipment={demo2.shipment}
        billItems={demo2.billItems}
        report={v1Report}
        includeDD={false}
        language="zh"
        companyName="Test Corp"
        contactName="Ops"
      />,
    )
    expect(singleA4).toMatch(digestPattern)

    const soaA4 = renderToStaticMarkup(
      <SoaClaimPrintModal
        locale="zh"
        forwarderName={MONTHLY_SOA_DEMO.forwarderName}
        batchReport={soaReport}
        onClose={NOOP}
      />,
    )
    expect(soaA4).toMatch(digestPattern)

    const ddA4 = renderToStaticMarkup(
      <DDClaimPrintModal
        locale="zh"
        workMode="single"
        input={ddInput}
        singleResult={ddRes}
        batchSummary={null}
        fmcReport={null}
        onClose={NOOP}
      />,
    )
    expect(ddA4).toMatch(digestPattern)
  })
})
