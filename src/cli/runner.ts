import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import {
  DEFAULT_RULES_PACK,
  type CurrencyCode,
  type IncotermCode,
  type TradeParty,
} from '@/rules'
import { validateRulePackJson, type RulePackKind } from '@/rules/rulePackValidator'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import type { DestinationRegion, ShipmentContext } from '@/domain/audit/types'
import {
  evaluateContractRateCardMatch,
  type ContractRateCard,
} from '@/domain/contracts/rateCardMatcher'
import { calculateDD, type DDCalculationInput } from '@/domain/dd/ddCalculator'
import { calculateDDBatch } from '@/domain/dd/ddBatchCalculator'
import { buildDDInputFromTemplate, getDefaultDDInput } from '@/domain/dd/ddTemplates'
import { computeAuditEvidenceStamp } from '@/domain/primitives/auditFingerprint'
import { formatMoney } from '@/domain/primitives/money'
import { evaluateRulesPackFreshness } from '@/domain/rules/benchmarkFreshness'
import { mergeMappedSheets } from '@/importers/batchSheetMerger'
import { parseCsvBuffer } from '@/importers/csvImporter'
import { parseDDBatchRowsFromTable } from '@/importers/ddBatchParser'
import { parseXlsxBuffer } from '@/importers/excelImporter'
import type { ParsedSheet } from '@/importers/tabularTypes'

export const CLI_VERSION = '3.0.0'

export interface CliRunResult {
  exitCode: number
  stdout: string
  stderr: string
}

type OutputFormat = 'table' | 'json' | 'md'

interface ParsedArgs {
  command: string
  positionals: string[]
  flags: Record<string, string | boolean>
}

const BOOLEAN_FLAGS = new Set(['help', 'version', 'soa', 'fail-on-error'])

function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = []
  const flags: Record<string, string | boolean> = {}

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '-h' || arg === '--help') {
      flags.help = true
    } else if (arg === '-v' || arg === '--version') {
      flags.version = true
    } else if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=')
      if (eqIdx > 2) {
        flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1)
      } else {
        const key = arg.slice(2)
        const next = argv[i + 1]
        if (!BOOLEAN_FLAGS.has(key) && next && !next.startsWith('-')) {
          flags[key] = next
          i += 1
        } else {
          flags[key] = true
        }
      }
    } else {
      positionals.push(arg)
    }
  }

  return {
    command: positionals[0] ?? '',
    positionals: positionals.slice(1),
    flags,
  }
}

function parseFxRates(raw: string | undefined): Partial<Record<CurrencyCode, number>> {
  const defaults: Partial<Record<CurrencyCode, number>> = { USD: 7.15, EUR: 7.75 }
  if (!raw) return defaults
  const out: Partial<Record<CurrencyCode, number>> = { ...defaults }
  for (const pair of raw.split(',')) {
    const [k, v] = pair.split('=').map((s) => s.trim())
    const num = Number(v)
    if (k && Number.isFinite(num) && num > 0) {
      out[k.toUpperCase() as CurrencyCode] = num
    }
  }
  return out
}

async function readLocalTabularFile(filePath: string): Promise<ParsedSheet[]> {
  const ext = extname(filePath).toLowerCase()
  const buf = await readFile(filePath)
  const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)

  if (ext === '.xlsx') {
    return parseXlsxBuffer(arrayBuffer)
  }
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt') {
    return parseCsvBuffer(arrayBuffer, basename(filePath))
  }
  throw new Error(`Unsupported file extension "${ext}" (CLI supports .xlsx, .csv, .tsv)`)
}

async function resolveInputFiles(targetPath: string): Promise<string[]> {
  const abs = resolve(targetPath)
  const info = await stat(abs)
  if (info.isFile()) return [abs]
  if (info.isDirectory()) {
    const entries = await readdir(abs)
    return entries
      .filter((name) => /\.(?:xlsx|csv|tsv)$/i.test(name) && !name.startsWith('~$'))
      .sort()
      .map((name) => join(abs, name))
  }
  return []
}

function getHelpText(): string {
  return [
    `FreightLint CLI v${CLI_VERSION} — Local-First Freight Bill & D&D Auditor (100% Zero-Server)`,
    '',
    'Usage:',
    '  freightlint audit <file-or-dir> [options]     Audit .xlsx/.csv Debit Notes or Monthly SOAs (R1–R15)',
    '  freightlint dd <file> [options]               Audit D&D JSON config or multi-container .xlsx/.csv',
    '  freightlint validate-rules [file] [--kind K]  Validate built-in or custom JSON rule packs',
    '',
    'Audit Options:',
    '  --incoterm <code>       Override Incoterm (CIF, FOB, EXW, DDP, ...)',
    '  --role <seller|buyer>   Party role (default: seller)',
    '  --port <UNLOCODE>       Origin port code (e.g. CNNGB, CNSHA, CNSZX)',
    '  --dest-port <UNLOCODE>  Destination import port code (e.g. USLAX, NLRTM)',
    '  --lane <region>         Destination trade lane (US_WEST, EUROPE, UK, ...)',
    '  --currency <CCY>        Settlement currency (default: CNY)',
    '  --etd <YYYY-MM-DD>      Shipment ETD for contract rate-card validity matching',
    '  --fx <USD=7.15,...>     Benchmark FX rates',
    '  --rate-cards <file>     Optional Contract Rate Cards JSON file',
    '  --soa                   Run unified Monthly SOA batch audit across all B/Ls',
    '  --format <table|json|md>Output format (default: table)',
    '  --fail-on-error         Exit with code 1 if hard errors or overcharges are detected',
    '',
    'D&D Options:',
    '  --template <id-or-key>  Carrier/port D&D template (e.g. USLAX_IMPORT_40HQ_SEPARATE, 40rf)',
    '  --format <table|json|md>Output format (default: table)',
    '  --fail-on-error         Exit with code 1 if overbilled or FMC § 541.7 late containers found',
  ].join('\n')
}

async function runAuditCommand(parsed: ParsedArgs): Promise<CliRunResult> {
  const target = parsed.positionals[0]
  if (!target) {
    return {
      exitCode: 2,
      stdout: '',
      stderr: 'Error: missing <file-or-dir> argument. Run `freightlint --help` for usage.',
    }
  }

  const format = (String(parsed.flags.format || 'table').toLowerCase() as OutputFormat)
  const failOnError = Boolean(parsed.flags['fail-on-error'])
  const soaMode = Boolean(parsed.flags.soa)
  const settlementCurrency = String(parsed.flags.currency || 'CNY').toUpperCase() as CurrencyCode
  const benchmarkFxRates = parseFxRates(
    typeof parsed.flags.fx === 'string' ? parsed.flags.fx : undefined,
  )

  let contractRateCards: ContractRateCard[] = []
  if (typeof parsed.flags['rate-cards'] === 'string') {
    const raw = await readFile(resolve(parsed.flags['rate-cards']), 'utf8')
    const json = JSON.parse(raw)
    if (Array.isArray(json)) contractRateCards = json as ContractRateCard[]
  }

  const files = await resolveInputFiles(target)
  if (files.length === 0) {
    return {
      exitCode: 2,
      stdout: '',
      stderr: `Error: no .xlsx/.csv/.tsv files found at "${target}".`,
    }
  }

  const allSheets: ParsedSheet[] = []
  const fallbackLabels: string[] = []
  for (const f of files) {
    const sheets = await readLocalTabularFile(f)
    for (const s of sheets) {
      allSheets.push(s)
      fallbackLabels.push(basename(f))
    }
  }

  const baseShipment: ShipmentContext = {
    incoterm: (typeof parsed.flags.incoterm === 'string'
      ? parsed.flags.incoterm.toUpperCase()
      : 'CIF') as IncotermCode,
    userRole: (typeof parsed.flags.role === 'string'
      ? parsed.flags.role.toLowerCase()
      : 'seller') as TradeParty,
    transportMode: 'FCL',
    containerSize: '40HQ',
    containerCount: 1,
    blCount: 1,
    originPortCode:
      typeof parsed.flags.port === 'string' ? parsed.flags.port.toUpperCase() : undefined,
    destinationPortCode:
      typeof parsed.flags['dest-port'] === 'string'
        ? parsed.flags['dest-port'].toUpperCase()
        : undefined,
    destinationRegion:
      typeof parsed.flags.lane === 'string'
        ? (parsed.flags.lane.toUpperCase() as DestinationRegion)
        : undefined,
    shipmentDate: typeof parsed.flags.etd === 'string' ? parsed.flags.etd : undefined,
    settlementCurrency,
    benchmarkFxRates,
    fxMarkupThresholdBps: 150,
  }

  const merged = mergeMappedSheets(allSheets, {
    target: soaMode || files.length > 1 ? 'soa' : 'bill',
    shipment: baseShipment,
    rulesPack: DEFAULT_RULES_PACK,
    fallbackBlLabels: fallbackLabels,
  })

  const meta = merged.mergedMetadata
  const shipment: ShipmentContext = {
    ...baseShipment,
    shipmentRef: meta?.shipmentRef ?? basename(files[0]!).replace(/\.[^.]+$/, ''),
    forwarderName: meta?.forwarderName,
    incoterm:
      typeof parsed.flags.incoterm === 'string'
        ? baseShipment.incoterm
        : (meta?.incoterm ?? baseShipment.incoterm),
    transportMode: meta?.transportMode ?? baseShipment.transportMode,
    containerSize: meta?.containerSize ?? baseShipment.containerSize,
    containerCount: meta?.containerCount ?? baseShipment.containerCount,
    originPortCode: baseShipment.originPortCode ?? meta?.originPortCode,
    destinationRegion: baseShipment.destinationRegion ?? meta?.destinationRegion,
    volumeCbm: meta?.volumeCbm,
    actualGrossWeightKg: meta?.actualGrossWeightKg,
  }

  const billItems = merged.rows.map((r) => r.item)

  if (soaMode || files.length > 1) {
    const batch = runBatchSoaAudit({
      defaultShipment: shipment,
      billItems,
      contractRateCards,
      rulesPack: DEFAULT_RULES_PACK,
    })
    const stamp = computeAuditEvidenceStamp({
      kind: 'cli_soa_audit',
      files: files.map((f) => basename(f)),
      totalBilledMinor: batch.totalBilledMinor,
      totalHardDisputedMinor: batch.totalHardDisputedMinor,
      counts: batch.counts,
    })
    const exitCode = failOnError && batch.counts.error > 0 ? 1 : 0

    if (format === 'json') {
      return {
        exitCode,
        stdout: JSON.stringify({ mode: 'soa', digest: stamp, report: batch }, null, 2),
        stderr: '',
      }
    }

    const lines: string[] = []
    if (format === 'md') {
      lines.push(`# FreightLint CLI Monthly SOA Audit (${batch.totalShipments} B/Ls)`)
      lines.push('')
      lines.push(
        `- **Total Invoiced**: ${formatMoney(batch.totalBilledMinor, batch.settlementCurrency)}`,
      )
      lines.push(
        `- **Disputable Savings**: -${formatMoney(batch.totalHardDisputedMinor, batch.settlementCurrency)}`,
      )
      lines.push(
        `- **Audited Payable**: ${formatMoney(batch.auditedPayableMinor, batch.settlementCurrency)}`,
      )
      lines.push(`- **Local SHA-256 Digest**: \`${stamp.shortCode}\``)
      lines.push('')
      lines.push('| B/L | Invoiced | Disputed | Approved | Errors |')
      lines.push('| --- | ---: | ---: | ---: | ---: |')
      for (const s of batch.shipments) {
        lines.push(
          `| ${s.blNo} | ${formatMoney(s.report.totalBilledMinor, batch.settlementCurrency)} | -${formatMoney(s.report.totalHardDisputedMinor, batch.settlementCurrency)} | ${formatMoney(s.report.auditedPayableMinor, batch.settlementCurrency)} | ${s.report.counts.error} |`,
        )
      }
    } else {
      lines.push(`FreightLint CLI v${CLI_VERSION} — Monthly SOA Audit (${files.length} file(s), ${batch.totalShipments} B/Ls)`)
      lines.push(
        `Invoiced: ${formatMoney(batch.totalBilledMinor, batch.settlementCurrency)} | Disputable: -${formatMoney(batch.totalHardDisputedMinor, batch.settlementCurrency)} | Payable: ${formatMoney(batch.auditedPayableMinor, batch.settlementCurrency)}`,
      )
      lines.push(`Findings: ${batch.counts.error} error(s), ${batch.counts.warning} warning(s), ${batch.counts.advisory} advisory | SHA-256: ${stamp.shortCode}`)
      for (const s of batch.shipments) {
        lines.push(
          `  - ${s.blNo}: billed ${formatMoney(s.report.totalBilledMinor, batch.settlementCurrency)} | disputed -${formatMoney(s.report.totalHardDisputedMinor, batch.settlementCurrency)} (${s.report.counts.error} err)`,
        )
      }
    }
    return { exitCode, stdout: lines.join('\n'), stderr: '' }
  }

  const rateCardMatch = evaluateContractRateCardMatch(shipment, contractRateCards)

  const report = runFreightAudit(
    {
      shipment,
      billItems,
      quoteItems: rateCardMatch.matchedCard?.items,
    },
    { rulesPack: DEFAULT_RULES_PACK },
  )
  const stamp = computeAuditEvidenceStamp({
    kind: 'cli_single_audit',
    shipmentRef: shipment.shipmentRef ?? '',
    totalBilledMinor: report.totalBilledMinor,
    totalHardDisputedMinor: report.totalHardDisputedMinor,
    findingIds: report.findings.map((f) => f.id),
  })
  const exitCode = failOnError && report.counts.error > 0 ? 1 : 0

  if (format === 'json') {
    return {
      exitCode,
      stdout: JSON.stringify({ mode: 'single', shipment, digest: stamp, report }, null, 2),
      stderr: '',
    }
  }

  const lines: string[] = []
  if (format === 'md') {
    lines.push(`# FreightLint Audit Report — ${shipment.shipmentRef}`)
    lines.push('')
    lines.push(
      `- **Invoiced**: ${formatMoney(report.totalBilledMinor, report.settlementCurrency)}`,
    )
    lines.push(
      `- **Disputable Savings**: -${formatMoney(report.totalHardDisputedMinor, report.settlementCurrency)}`,
    )
    lines.push(
      `- **Audited Payable**: ${formatMoney(report.auditedPayableMinor, report.settlementCurrency)}`,
    )
    lines.push(`- **Local SHA-256 Digest**: \`${stamp.shortCode}\``)
    lines.push('')
    if (report.findings.length > 0) {
      lines.push('| Rule | Severity | Finding | Disputed |')
      lines.push('| --- | --- | --- | ---: |')
      for (const f of report.findings) {
        lines.push(
          `| ${f.ruleId} | ${f.severity} | ${f.titleEn} | ${formatMoney(f.disputedAmountMinor, report.settlementCurrency)} |`,
        )
      }
    }
  } else {
    lines.push(`FreightLint CLI v${CLI_VERSION} — Single-Bill Audit (${shipment.shipmentRef})`)
    lines.push(
      `Context: ${shipment.incoterm} (${shipment.userRole}) · ${shipment.transportMode} ${shipment.containerCount}x${shipment.containerSize ?? '40HQ'} · POL ${shipment.originPortCode ?? 'N/A'}`,
    )
    lines.push(
      `Invoiced: ${formatMoney(report.totalBilledMinor, report.settlementCurrency)} | Disputable: -${formatMoney(report.totalHardDisputedMinor, report.settlementCurrency)} | Payable: ${formatMoney(report.auditedPayableMinor, report.settlementCurrency)}`,
    )
    lines.push(
      `Findings: ${report.counts.error} error(s), ${report.counts.warning} warning(s), ${report.counts.advisory} advisory | SHA-256: ${stamp.shortCode}`,
    )
    for (const f of report.findings) {
      lines.push(
        `  [${f.severity.toUpperCase()}] ${f.ruleId}: ${f.titleEn} (${formatMoney(f.disputedAmountMinor, report.settlementCurrency)})`,
      )
    }
  }

  return { exitCode, stdout: lines.join('\n'), stderr: '' }
}

async function runDDCommand(parsed: ParsedArgs): Promise<CliRunResult> {
  const target = parsed.positionals[0]
  if (!target) {
    return {
      exitCode: 2,
      stdout: '',
      stderr: 'Error: missing <file> argument for `dd` command.',
    }
  }

  const format = (String(parsed.flags.format || 'table').toLowerCase() as OutputFormat)
  const failOnError = Boolean(parsed.flags['fail-on-error'])
  const abs = resolve(target)
  const ext = extname(abs).toLowerCase()

  if (ext === '.json') {
    const raw = await readFile(abs, 'utf8')
    const input = JSON.parse(raw) as DDCalculationInput
    const result = calculateDD(input)
    const hasOvercharge = (result.overchargeVsBilledMinor ?? 0) > 0
    const exitCode = failOnError && hasOvercharge ? 1 : 0
    if (format === 'json') {
      return { exitCode, stdout: JSON.stringify({ mode: 'single_dd', result }, null, 2), stderr: '' }
    }
    const out = [
      `FreightLint CLI v${CLI_VERSION} — D&D Single Verification (${result.mode})`,
      `Strict Tariff: ${formatMoney(result.strictTotalMinor, result.currency)} | Audited Payable: ${formatMoney(result.auditedTotalMinor, result.currency)} | Dispute Savings: ${formatMoney(result.disputeSavingsMinor, result.currency)}`,
      ...(result.billedTotalMinor !== undefined
        ? [
            `Billed: ${formatMoney(result.billedTotalMinor, result.currency)} | Overcharge vs Audited: ${formatMoney(Math.max(0, result.overchargeVsBilledMinor ?? 0), result.currency)}`,
          ]
        : []),
    ].join('\n')
    return { exitCode, stdout: out, stderr: '' }
  }

  // Tabular multi-container D&D batch file (.xlsx / .csv)
  const sheets = await readLocalTabularFile(abs)
  const rows = sheets.flatMap((s) => parseDDBatchRowsFromTable(s.rows))
  if (rows.length === 0) {
    return {
      exitCode: 2,
      stdout: '',
      stderr: `Error: no valid D&D container rows found in "${target}".`,
    }
  }

  let baseInput = getDefaultDDInput(DEFAULT_RULES_PACK)
  if (typeof parsed.flags.template === 'string') {
    const q = parsed.flags.template.toLowerCase()
    const tpl = DEFAULT_RULES_PACK.ddTariffs.templates.find(
      (t) =>
        t.id.toLowerCase() === q ||
        t.id.toLowerCase().includes(q) ||
        t.portCode.toLowerCase() === q,
    )
    if (!tpl) {
      return {
        exitCode: 2,
        stdout: '',
        stderr: `Error: unknown D&D template "${parsed.flags.template}".`,
      }
    }
    baseInput = buildDDInputFromTemplate(tpl, {}, DEFAULT_RULES_PACK)
  }

  const summary = calculateDDBatch(baseInput, rows)
  const exitCode =
    failOnError && (summary.overbilledContainerCount > 0 || summary.fmcLateContainerCount > 0)
      ? 1
      : 0

  if (format === 'json') {
    return { exitCode, stdout: JSON.stringify({ mode: 'batch_dd', summary }, null, 2), stderr: '' }
  }

  const ccy = summary.currency
  if (format === 'md') {
    const mdLines = [
      `# FreightLint Multi-Container D&D Audit (${summary.containerCount} Containers)`,
      '',
      `- **Invoiced**: ${formatMoney(summary.totalBilledMinor, ccy)}`,
      `- **Audited Payable**: ${formatMoney(summary.totalAuditedMinor, ccy)}`,
      `- **Recoverable Overcharge**: -${formatMoney(summary.totalRecoverableMinor, ccy)}`,
      ...(summary.fmcLateContainerCount > 0
        ? [
            `- **US FMC 46 CFR § 541.5 Late Invoices**: ${summary.fmcLateContainerCount} container(s) (${formatMoney(summary.totalFmcStatutoryWaiverMinor, ccy)} statutory waiver)`,
          ]
        : []),
      '',
      '| Container | Invoiced | Audited | Recoverable | FMC § 541.7 |',
      '| --- | ---: | ---: | ---: | --- |',
      ...summary.containers.map(
        (c) =>
          `| ${c.row.containerNo} | ${formatMoney(c.billedMinor, ccy)} | ${formatMoney(c.auditedMinor, ccy)} | -${formatMoney(c.recoverableMinor, ccy)} | ${c.fmcObligationEliminated ? `LATE (+${c.fmcDaysOverdue}d)` : 'OK'} |`,
      ),
    ]
    return { exitCode, stdout: mdLines.join('\n'), stderr: '' }
  }

  const lines = [
    `FreightLint CLI v${CLI_VERSION} — Multi-Container D&D Batch Audit (${summary.containerCount} containers)`,
    `Invoiced: ${formatMoney(summary.totalBilledMinor, ccy)} | Audited: ${formatMoney(summary.totalAuditedMinor, ccy)} | Recoverable: -${formatMoney(summary.totalRecoverableMinor, ccy)}`,
    ...(summary.fmcLateContainerCount > 0
      ? [
          `US FMC 46 CFR § 541.5 Late Invoices: ${summary.fmcLateContainerCount} container(s) (${formatMoney(summary.totalFmcStatutoryWaiverMinor, ccy)} statutory waiver)`,
        ]
      : []),
    ...summary.containers.map(
      (c) =>
        `  - ${c.row.containerNo}: billed ${formatMoney(c.billedMinor, ccy)} | audited ${formatMoney(c.auditedMinor, ccy)} | recoverable -${formatMoney(c.recoverableMinor, ccy)}${c.fmcObligationEliminated ? ` [§541.5 LATE +${c.fmcDaysOverdue}d]` : ''}`,
    ),
  ]
  return { exitCode, stdout: lines.join('\n'), stderr: '' }
}

function inferRulePackKind(filePath: string): RulePackKind | null {
  const lower = basename(filePath).toLowerCase()
  if (lower.includes('taxonomy')) return 'taxonomy'
  if (lower.includes('incoterm')) return 'incoterms'
  if (lower.includes('port') || lower.includes('benchmark')) return 'portBenchmarks'
  if (lower.includes('dd') || lower.includes('tariff')) return 'ddTariffs'
  return null
}

async function runValidateRulesCommand(parsed: ParsedArgs): Promise<CliRunResult> {
  const format = (String(parsed.flags.format || 'table').toLowerCase() as OutputFormat)
  const target = parsed.positionals[0]

  if (!target) {
    // Validate all 4 built-in open-source rule packs + freshness
    const kinds: RulePackKind[] = ['taxonomy', 'incoterms', 'portBenchmarks', 'ddTariffs']
    const results = kinds.map((kind) => {
      const checked = validateRulePackJson(kind, DEFAULT_RULES_PACK[kind], DEFAULT_RULES_PACK)
      return {
        kind,
        valid: checked.valid,
        issues: checked.issues,
      }
    })
    const freshness = evaluateRulesPackFreshness(DEFAULT_RULES_PACK)
    const allValid = results.every((r) => r.valid)
    const exitCode = allValid ? 0 : 1

    if (format === 'json') {
      return {
        exitCode,
        stdout: JSON.stringify({ valid: allValid, results, freshness }, null, 2),
        stderr: '',
      }
    }

    const lines = [
      `FreightLint CLI v${CLI_VERSION} — Built-In Rule Packs Validation`,
      ...results.map(
        (r) =>
          `  [${r.valid ? 'PASS' : 'FAIL'}] ${r.kind} (${freshness.packs[r.kind].updatedAt}, ${freshness.packs[r.kind].status}) — ${r.issues.length} issue(s)`,
      ),
    ]
    return { exitCode, stdout: lines.join('\n'), stderr: '' }
  }

  const kind =
    (typeof parsed.flags.kind === 'string' ? (parsed.flags.kind as RulePackKind) : null) ??
    inferRulePackKind(target)
  if (!kind) {
    return {
      exitCode: 2,
      stdout: '',
      stderr:
        'Error: unable to infer rule pack kind from filename; pass --kind taxonomy|incoterms|portBenchmarks|ddTariffs.',
    }
  }

  const raw = JSON.parse(await readFile(resolve(target), 'utf8'))
  const res = validateRulePackJson(kind, raw, DEFAULT_RULES_PACK)
  const exitCode = res.valid ? 0 : 1

  if (format === 'json') {
    return {
      exitCode,
      stdout: JSON.stringify({ kind, valid: res.valid, issues: res.issues }, null, 2),
      stderr: '',
    }
  }
  const lines = [
    `[${res.valid ? 'PASS' : 'FAIL'}] ${basename(target)} (${kind}) — ${res.issues.length} issue(s)`,
    ...res.issues.map((iss) => `  - ${iss.path}: ${iss.messageEn}`),
  ]
  return { exitCode, stdout: lines.join('\n'), stderr: '' }
}

/**
 * Pure entry point for the headless FreightLint CLI engine.
 * Exit codes follow ESLint conventions: 0 = pass, 1 = findings/validation error, 2 = CLI usage/input error.
 */
export async function runCli(argv: string[]): Promise<CliRunResult> {
  const parsed = parseArgv(argv)

  if (parsed.flags.version) {
    return { exitCode: 0, stdout: `freightlint v${CLI_VERSION}`, stderr: '' }
  }
  if (parsed.flags.help || !parsed.command) {
    return { exitCode: 0, stdout: getHelpText(), stderr: '' }
  }

  try {
    if (parsed.command === 'audit') return await runAuditCommand(parsed)
    if (parsed.command === 'dd') return await runDDCommand(parsed)
    if (parsed.command === 'validate-rules') return await runValidateRulesCommand(parsed)
    return {
      exitCode: 2,
      stdout: '',
      stderr: `Unknown command "${parsed.command}". Run \`freightlint --help\` for available commands.`,
    }
  } catch (err) {
    return {
      exitCode: 2,
      stdout: '',
      stderr: `Error: ${err instanceof Error ? err.message : String(err)}`,
    }
  }
}
