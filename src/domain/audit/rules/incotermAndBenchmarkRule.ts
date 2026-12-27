import {
  convertMinorCurrency,
  formatMoney,
  multiplyMinorByQuantity,
  toMinor,
} from '@/domain/primitives/money'
import type { ChargeStage, RulesPack } from '@/rules/types'
import type { AuditContext, AuditFinding, AuditRule } from '../types'

const NON_INCOTERM_STAGES = new Set<ChargeStage>(['exception_dd', 'other'])

/**
 * R6: Validates Incoterms 2020 cost boundaries (seller vs buyer), flags CIF/CFR buyer CISF kickback traps,
 * and benchmarks origin local charges against open-source Chinese port reference ranges (FOB nominated forwarder audit).
 */
export const incotermAndBenchmarkRule: AuditRule = {
  id: 'R6_INCOTERM_BENCHMARK',
  category: 'incoterm',
  evaluate(ctx: AuditContext, rules: RulesPack): AuditFinding[] {
    const findings: AuditFinding[] = []
    const {
      incoterm,
      userRole,
      isNominatedForwarder,
      transportMode,
      containerSize,
      originPortCode,
      destinationPortCode,
      settlementCurrency,
      benchmarkFxRates,
    } = ctx.shipment

    const incotermEntry = rules.incoterms.terms[incoterm]
    const originPortEntry = originPortCode ? rules.portBenchmarks.ports[originPortCode] : undefined
    const destPortEntry = destinationPortCode
      ? rules.portBenchmarks.ports[destinationPortCode]
      : undefined
    const sizeBucket = transportMode === 'LCL' ? 'LCL' : (containerSize ?? '40HQ')
    const resolveBenchmarks = (entry: typeof originPortEntry) =>
      entry?.benchmarks[sizeBucket] ?? entry?.benchmarks['40HQ']
    const originPortBenchmarks = resolveBenchmarks(originPortEntry)
    const destPortBenchmarks = resolveBenchmarks(destPortEntry)

    for (const line of ctx.lines) {
      const { item, normalized } = line
      const entry = normalized.entry
      if (!entry) continue

      // 6a. Incoterms 2020 cost boundary validation
      if (incotermEntry && !NON_INCOTERM_STAGES.has(entry.stage)) {
        const stageKey = entry.stage as Exclude<ChargeStage, 'exception_dd' | 'other'>
        const owner = incotermEntry.stages[stageKey]
        if (owner !== 'negotiable' && owner !== userRole) {
          const ownerZh = owner === 'seller' ? '卖方' : '买方'
          const roleZh = userRole === 'seller' ? '卖方' : '买方'
          findings.push({
            id: `R6_INCOTERM_${item.id}`,
            ruleId: this.id,
            category: 'incoterm',
            severity:
              entry.stage === 'main_carriage' ||
              entry.stage === 'import_duties' ||
              entry.stage === 'destination_local'
                ? 'error'
                : 'warning',
            lineItemId: item.id,
            titleZh: `超出 ${incoterm} ${roleZh}费用边界`,
            titleEn: `Outside ${incoterm} ${userRole === 'seller' ? 'Seller' : 'Buyer'} Responsibility`,
            detailZh: `按 Incoterms 2020「${incoterm} (${incotermEntry.nameZh})」惯例，「${item.rawName}」(${entry.nameZh}) 原则上应由${ownerZh}承担，但账单向${roleZh}收取了 ${formatMoney(line.billedSettlementMinor, settlementCurrency)}。`,
            detailEn: `Under Incoterms 2020 ${incoterm} (${incotermEntry.nameEn}), "${item.rawName}" (${entry.nameEn}) normally belongs to the ${owner}, not the ${userRole} (${formatMoney(line.billedSettlementMinor, settlementCurrency)}).`,
            disputedAmountMinor: Math.max(0, line.billedSettlementMinor),
            evidence: {
              incoterm,
              userRole,
              expectedOwner: owner,
              stage: entry.stage,
            },
          })
        }
      }

      // 6b. Special CIF/CFR buyer CISF kickback warning
      if (
        entry.id === 'dest_cisf' &&
        userRole === 'buyer' &&
        (incoterm === 'CIF' || incoterm === 'CFR')
      ) {
        findings.push({
          id: `R6_CISF_${item.id}`,
          ruleId: this.id,
          category: 'incoterm',
          severity: 'warning',
          lineItemId: item.id,
          titleZh: '目的港 CISF 运费倒挂风险',
          titleEn: 'Destination CISF Freight-Shifting Trap',
          detailZh: `在 ${incoterm} 条款下，买方被收取目的港 CISF「${item.rawName}」(${formatMoney(line.billedSettlementMinor, settlementCurrency)})。实务中卖方货代常以极低/负海运费揽货并在目的港通过高额 CISF 转嫁给买方，建议向卖方核实并交涉分摊。`,
          detailEn: `Under ${incoterm}, buyer is billed Destination CISF "${item.rawName}" (${formatMoney(line.billedSettlementMinor, settlementCurrency)}). Forwarders frequently subsidize low origin freight by inflating destination CISF onto buyers.`,
          disputedAmountMinor: Math.max(0, line.billedSettlementMinor),
          isAdvisory: true,
          evidence: {
            incoterm,
            chargeId: entry.id,
          },
        })
      }

      // 6c. Origin or destination port market benchmark detector (maritime FCL / LCL only)
      if (transportMode === 'EXPRESS' || transportMode === 'RAIL') continue
      const isDestCharge =
        entry.stage === 'destination_local' ||
        entry.stage === 'import_customs' ||
        entry.stage === 'destination_delivery' ||
        entry.id === 'isf_filing'
      const matchedPortEntry =
        isDestCharge && destPortBenchmarks?.[entry.id]
          ? destPortEntry
          : originPortBenchmarks?.[entry.id]
            ? originPortEntry
            : destPortBenchmarks?.[entry.id]
              ? destPortEntry
              : undefined
      const matchedPortCode =
        matchedPortEntry === destPortEntry ? destinationPortCode : originPortCode
      const benchmark =
        matchedPortEntry === destPortEntry
          ? destPortBenchmarks?.[entry.id]
          : originPortBenchmarks?.[entry.id]
      if (!benchmark || !matchedPortEntry) continue

      const maxInBenchMinor = toMinor(benchmark.max, benchmark.currency)
      const minInBenchMinor = toMinor(benchmark.min, benchmark.currency)

      // Compare per-unit price converted into settlementCurrency
      const benchToSettlementFx =
        benchmark.currency === settlementCurrency ? 1 : benchmarkFxRates[benchmark.currency]
      if (benchToSettlementFx === undefined || benchToSettlementFx <= 0) continue

      const billedUnitSettlementMinor = convertMinorCurrency(
        line.unitPriceMinor,
        item.currency,
        settlementCurrency,
        line.effectiveFxRate,
      )
      const maxUnitSettlementMinor = convertMinorCurrency(
        maxInBenchMinor,
        benchmark.currency,
        settlementCurrency,
        benchToSettlementFx,
      )

      if (billedUnitSettlementMinor <= maxUnitSettlementMinor || maxUnitSettlementMinor <= 0) {
        continue
      }

      const excessPct = Math.round(
        ((billedUnitSettlementMinor - maxUnitSettlementMinor) / maxUnitSettlementMinor) * 100,
      )
      const excessPerUnitSettlementMinor = billedUnitSettlementMinor - maxUnitSettlementMinor
      const totalExcessSettlementMinor = multiplyMinorByQuantity(
        excessPerUnitSettlementMinor,
        item.quantity,
      )

      const escalatedWarning = Boolean(isNominatedForwarder) && excessPct >= 50
      const isDestBench = matchedPortEntry.role === 'destination'
      findings.push({
        id: `R6_BENCH_${item.id}`,
        ruleId: this.id,
        category: 'benchmark',
        severity: escalatedWarning ? 'warning' : 'advisory',
        lineItemId: item.id,
        titleZh: isNominatedForwarder
          ? `指定货代港杂远超市场区间 (+${excessPct}%)`
          : isDestBench
            ? `目的港进口费用高于参考区间上限 (+${excessPct}%)`
            : `起运港费用高于参考区间上限 (+${excessPct}%)`,
        titleEn: isNominatedForwarder
          ? `Nominated Forwarder Local Charge Excess (+${excessPct}%)`
          : isDestBench
            ? `Destination Import Charge Above Market Range (+${excessPct}%)`
            : `Origin Charge Above Market Range (+${excessPct}%)`,
        detailZh: `${matchedPortEntry.nameZh} (${sizeBucket})「${entry.nameZh}」市场参考区间为 ${formatMoney(minInBenchMinor, benchmark.currency)}–${formatMoney(maxInBenchMinor, benchmark.currency)} / ${benchmark.unit}，账单单价折合 ${formatMoney(billedUnitSettlementMinor, settlementCurrency)}，超出参考上限 ${excessPct}%（按数量 ${item.quantity} 计超出上限 ${formatMoney(totalExcessSettlementMinor, settlementCurrency)}，可供议价核减参考）。`,
        detailEn: `${matchedPortEntry.nameEn} (${sizeBucket}) market reference for "${entry.nameEn}" is ${formatMoney(minInBenchMinor, benchmark.currency)}–${formatMoney(maxInBenchMinor, benchmark.currency)} (${benchmark.unit}). Invoiced unit rate equals ${formatMoney(billedUnitSettlementMinor, settlementCurrency)}, exceeding upper range by +${excessPct}% (${formatMoney(totalExcessSettlementMinor, settlementCurrency)} above range ceiling).`,
        disputedAmountMinor: totalExcessSettlementMinor,
        isAdvisory: !escalatedWarning,
        evidence: {
          portCode: matchedPortCode ?? '',
          portRole: matchedPortEntry.role ?? 'origin',
          sizeBucket,
          benchmarkMin: benchmark.min,
          benchmarkMax: benchmark.max,
          benchmarkCurrency: benchmark.currency,
          excessPct,
        },
      })
    }

    return findings
  },
}
