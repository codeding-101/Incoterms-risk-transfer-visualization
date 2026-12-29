import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import {
  DEFAULT_RULES_PACK,
  type CurrencyCode,
  type IncotermCode,
  type TradeParty,
  type TransportMode,
} from '@/rules'
import { validateRulePackJson, type RulePackKind } from '@/rules/rulePackValidator'
import {
  buildSingleBillGlVoucher,
  buildSoaBatchGlVoucher,
  serializeGlVoucherToCsv,
  type AccountingStandardId,
} from '@/domain/accounting/glVoucherExporter'
import {
  buildOverdueFollowUpDigest,
  computeMonthEndAccrual,
  serializeAccrualGlToCsv,
  type AccrualLedgerRecordInput,
} from '@/domain/accounting/monthEndAccrual'
import {
  buildExecutiveCfoHtmlFromRecords,
  type ExecutiveLedgerRecordInput,
} from '@/domain/analytics/executiveHtmlReportExporter'
import { DEFAULT_AUDIT_RULES, runFreightAudit } from '@/domain/audit/auditPipeline'
import { runBatchSoaAudit } from '@/domain/audit/batchAudit'
import {
  buildSingleBillHtmlReport,
  buildSoaBatchHtmlReport,
} from '@/domain/audit/htmlReportExporter'
import type { AuditRuleConfig } from '@/domain/audit/ruleConfig'
import {
  buildPaymentInstructionText,
  buildSingleBillPaymentInstruction,
  buildSoaBatchPaymentInstruction,
} from '@/domain/audit/paymentInstruction'
import { buildBatchSoaSarif, buildSingleBillSarif } from '@/domain/audit/sarifFormatter'
import type {
  CustomPolicyRule,
  DestinationRegion,
  ShipmentContext,
} from '@/domain/audit/types'
import {
  evaluateContractRateCardMatch,
  type ContractRateCard,
} from '@/domain/contracts/rateCardMatcher'
import { calculateDD, type DDCalculationInput } from '@/domain/dd/ddCalculator'
import { calculateDDBatch } from '@/domain/dd/ddBatchCalculator'
import {
  buildBatchDDHtmlReport,
  buildSingleDDHtmlReport,
} from '@/domain/dd/ddHtmlReportExporter'
import { buildDDInputFromTemplate, getDefaultDDInput } from '@/domain/dd/ddTemplates'
import { computeAuditEvidenceStamp, sha256Hex } from '@/domain/primitives/auditFingerprint'
import { decryptVaultPayload, isEncryptedVaultJson } from '@/domain/primitives/encryptedVault'
import {
  verifyEvidenceCodeOffline,
  type VerifiableLedgerRecord,
} from '@/domain/primitives/evidenceVerifier'
import { diffDays } from '@/domain/primitives/isoDate'
import { formatMoney, toMinor } from '@/domain/primitives/money'
import { evaluateRulesPackFreshness } from '@/domain/rules/benchmarkFreshness'
import { buildBatchSoaXlsxBuffer } from '@/exporters/batchDisputeExport'
import { buildDDBatchDisputeWorkbook } from '@/exporters/ddBatchExport'
import { buildDisputeXlsxBuffer, type ExportLanguage } from '@/exporters/disputeSheet'
import { mergeMappedSheets } from '@/importers/batchSheetMerger'
import { parseCsvBuffer } from '@/importers/csvImporter'
import { parseDDBatchRowsFromTable } from '@/importers/ddBatchParser'
import { parseXlsxBuffer } from '@/importers/excelImporter'
import type { ParsedSheet } from '@/importers/tabularTypes'

export const CLI_VERSION = '5.2.0'

export interface CliRunResult {
  exitCode: number
  stdout: string
  stderr: string
}

type OutputFormat = 'table' | 'json' | 'md' | 'sarif'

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
    '  freightlint audit <file-or-dir> [options]     Audit .xlsx/.csv Debit Notes or Monthly SOAs (R1–R20)',
    '  freightlint dd <file> [options]               Audit D&D JSON config or multi-container .xlsx/.csv',
    '  freightlint verify <backup.json|vault.flvault> --code <XXXX-XXXX-XXXX-XXXX> [--passphrase P]',
    '                                                Offline cryptographic SHA-256 stamp verification',
    '  freightlint accrue <backup.json|vault.flvault> [--period YYYY-MM] [--standard CAS_CN|IFRS_GAAP]',
    '                                                Month-end freight accrual GL CSV & dispute aging',
    '  freightlint report <backup.json|vault.flvault> [--out cfo-dossier.html] [--period YYYY-MM]',
    '                                                Offline HTML5 Executive CFO & Renewal Dossier',
    '  freightlint validate-rules [file] [--kind K]  Validate built-in or custom JSON rule packs',
    '  freightlint doctor [--format table|json]      5-point zero-network runtime, rule & crypto self-check',
    '',
    'Audit Options:',
    '  --incoterm <code>       Override Incoterm (CIF, FOB, EXW, DDP, ...)',
    '  --mode <FCL|LCL|AIR|EXPRESS|RAIL>  Override transport mode',
    '  --role <seller|buyer>   Party role (default: seller)',
    '  --port <UNLOCODE>       Origin port code (e.g. CNNGB, CNSHA, CNSZX)',
    '  --dest-port <UNLOCODE>  Destination import port code (e.g. USLAX, NLRTM)',
    '  --lane <region>         Destination trade lane (US_WEST, EUROPE, UK, ...)',
    '  --currency <CCY>        Settlement currency (default: CNY)',
    '  --etd <YYYY-MM-DD>      Shipment ETD for contract rate-card validity matching',
    '  --fx <USD=7.15,...>     Benchmark FX rates',
    '  --rate-cards <file>     Optional Contract Rate Cards JSON file',
    '  --policies <file>       Optional Enterprise Custom Policy Rules (R14) JSON file',
    '  --rule-config <file>    Optional R1–R20 Rule Toggle & Threshold Config JSON file',
    '  --soa                   Run unified Monthly SOA batch audit across all B/Ls',
    '  --lang <zh|en|bilingual>Dispute workbook language for --out .xlsx (default: bilingual)',
    '  --format <table|json|md|sarif>  Output format (default: table)',
    '  --out <file>            Write styled dispute .xlsx or .sarif/.json/.md report to disk',
    '  --html-out <file.html>  Write self-contained offline HTML5 audit dossier (mobile/print ready)',
    '  --gl-out <file.csv>     Write balanced ERP GL Journal Voucher CSV (IAS 2 / CAS 1)',
    '  --gl-standard <CAS_CN|IFRS_GAAP>  ERP GL chart of accounts (default: CAS_CN)',
    '  --payment-out <file.md|json>      Write Treasury Multi-Currency Wire Authorization',
    '  --wire-fee <amount>     Foreign SWIFT bank wire fee in settlement currency (default: 180)',
    '  --fail-on-error         Exit with code 1 if hard errors or overcharges are detected',
    '',
    'D&D Options:',
    '  --template <id-or-key>  Carrier/port D&D template (e.g. USLAX_IMPORT_40HQ_SEPARATE, 40rf)',
    '  --lang <zh|en>          Language for D&D HTML dossier (default: en)',
    '  --format <table|json|md>Output format (default: table)',
    '  --out <file>            Write multi-container D&D dispute .xlsx or .json/.md report to disk',
    '  --html-out <file.html>  Write self-contained offline HTML5 D&D & FMC 46 CFR Part 541 dossier',
    '  --fail-on-error         Exit with code 1 if overbilled or FMC § 541.7 late containers found',
  ].join('\n')
}

async function writeOutputArtifact(outPath: string, data: string | Uint8Array): Promise<string> {
  const abs = resolve(outPath)
  await mkdir(dirname(abs), { recursive: true })
  await writeFile(abs, data)
  return abs
}

async function loadCustomPoliciesJson(filePath: string): Promise<CustomPolicyRule[]> {
  const raw = await readFile(resolve(filePath), 'utf8')
  const json = JSON.parse(raw) as unknown
  if (Array.isArray(json)) return json as CustomPolicyRule[]
  if (
    json &&
    typeof json === 'object' &&
    'customPolicies' in json &&
    Array.isArray((json as { customPolicies: unknown }).customPolicies)
  ) {
    return (json as { customPolicies: CustomPolicyRule[] }).customPolicies
  }
  return []
}

async function loadRuleConfigJson(filePath: string): Promise<AuditRuleConfig | undefined> {
  const raw = await readFile(resolve(filePath), 'utf8')
  const json = JSON.parse(raw) as unknown
  if (!json || typeof json !== 'object') return undefined
  const obj = json as Record<string, unknown>
  const candidate =
    'auditRuleConfig' in obj && obj.auditRuleConfig && typeof obj.auditRuleConfig === 'object'
      ? (obj.auditRuleConfig as Partial<AuditRuleConfig>)
      : (obj as Partial<AuditRuleConfig>)
  return {
    disabledRuleIds: Array.isArray(candidate.disabledRuleIds)
      ? candidate.disabledRuleIds.filter((id): id is string => typeof id === 'string')
      : [],
    thresholds:
      candidate.thresholds && typeof candidate.thresholds === 'object'
        ? candidate.thresholds
        : {},
  }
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

  const outFile = typeof parsed.flags.out === 'string' ? parsed.flags.out : undefined
  const outExt = outFile ? extname(outFile).toLowerCase() : ''
  const htmlOutFile =
    typeof parsed.flags['html-out'] === 'string' ? parsed.flags['html-out'] : undefined
  const glOutFile = typeof parsed.flags['gl-out'] === 'string' ? parsed.flags['gl-out'] : undefined
  const glStandard: AccountingStandardId =
    String(parsed.flags['gl-standard'] || 'CAS_CN').toUpperCase() === 'IFRS_GAAP'
      ? 'IFRS_GAAP'
      : 'CAS_CN'
  const paymentOutFile =
    typeof parsed.flags['payment-out'] === 'string' ? parsed.flags['payment-out'] : undefined
  const wireFeeNum =
    typeof parsed.flags['wire-fee'] === 'string' && Number.isFinite(Number(parsed.flags['wire-fee']))
      ? Math.max(0, Number(parsed.flags['wire-fee']))
      : undefined
  const inferredFormat: OutputFormat =
    parsed.flags.format !== undefined
      ? (String(parsed.flags.format).toLowerCase() as OutputFormat)
      : outExt === '.sarif'
        ? 'sarif'
        : outExt === '.json'
          ? 'json'
          : outExt === '.md'
            ? 'md'
            : 'table'
  const format = inferredFormat
  const failOnError = Boolean(parsed.flags['fail-on-error'])
  const soaMode = Boolean(parsed.flags.soa)
  const lang = (String(parsed.flags.lang || 'bilingual').toLowerCase() as ExportLanguage)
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

  let customPolicies: CustomPolicyRule[] = []
  if (typeof parsed.flags.policies === 'string') {
    customPolicies = await loadCustomPoliciesJson(parsed.flags.policies)
  }

  let ruleConfig: AuditRuleConfig | undefined
  if (typeof parsed.flags['rule-config'] === 'string') {
    ruleConfig = await loadRuleConfigJson(parsed.flags['rule-config'])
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
    transportMode: (typeof parsed.flags.mode === 'string'
      ? parsed.flags.mode.toUpperCase()
      : 'FCL') as TransportMode,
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
    transportMode:
      typeof parsed.flags.mode === 'string'
        ? baseShipment.transportMode
        : (meta?.transportMode ?? baseShipment.transportMode),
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
      customPolicies,
      ruleConfig,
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

    let writtenPath: string | null = null
    if (outFile && outExt === '.xlsx') {
      const buf = await buildBatchSoaXlsxBuffer(
        batch,
        shipment.forwarderName || 'Monthly SOA Forwarder',
        lang,
      )
      writtenPath = await writeOutputArtifact(outFile, new Uint8Array(buf))
    }

    let glWrittenPath: string | null = null
    if (glOutFile) {
      const glVoucher = buildSoaBatchGlVoucher({
        batch,
        forwarderName: shipment.forwarderName || 'Monthly SOA Forwarder',
        standard: glStandard,
      })
      const glLocale: 'zh' | 'en' = lang === 'zh' ? 'zh' : 'en'
      glWrittenPath = await writeOutputArtifact(
        glOutFile,
        serializeGlVoucherToCsv(glVoucher, glLocale),
      )
    }

    let paymentWrittenPath: string | null = null
    if (paymentOutFile) {
      const paySummary = buildSoaBatchPaymentInstruction({
        batch,
        forwarderName: shipment.forwarderName || 'Monthly SOA Forwarder',
        foreignWireFeeInSettlementMajor: wireFeeNum,
      })
      const payBody =
        extname(paymentOutFile).toLowerCase() === '.json'
          ? JSON.stringify(paySummary, null, 2)
          : buildPaymentInstructionText(paySummary, { locale: lang === 'zh' ? 'zh' : 'en' })
      paymentWrittenPath = await writeOutputArtifact(paymentOutFile, payBody)
    }

    let htmlWrittenPath: string | null = null
    if (htmlOutFile) {
      const html = buildSoaBatchHtmlReport({
        batch,
        forwarderName: shipment.forwarderName || 'Monthly SOA Forwarder',
        locale: lang === 'zh' ? 'zh' : 'en',
        glStandard,
        wireFeeMajor: wireFeeNum,
      })
      htmlWrittenPath = await writeOutputArtifact(htmlOutFile, html)
    }

    if (format === 'sarif') {
      const sarifJson = JSON.stringify(
        buildBatchSoaSarif({
          batch,
          artifactUri: basename(resolve(target)),
          toolVersion: CLI_VERSION,
          stamp,
        }),
        null,
        2,
      )
      if (outFile && outExt !== '.xlsx') {
        writtenPath = await writeOutputArtifact(outFile, sarifJson)
      }
      return { exitCode, stdout: sarifJson, stderr: '' }
    }

    if (format === 'json') {
      const jsonOut = JSON.stringify(
        {
          mode: 'soa',
          digest: stamp,
          ...(writtenPath ? { outputFile: writtenPath } : {}),
          ...(htmlWrittenPath ? { htmlReportFile: htmlWrittenPath } : {}),
          ...(glWrittenPath ? { glVoucherFile: glWrittenPath } : {}),
          ...(paymentWrittenPath ? { paymentInstructionFile: paymentWrittenPath } : {}),
          report: batch,
        },
        null,
        2,
      )
      if (outFile && outExt !== '.xlsx') {
        await writeOutputArtifact(outFile, jsonOut)
      }
      return { exitCode, stdout: jsonOut, stderr: '' }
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
    if (writtenPath) {
      lines.push(`Wrote dispute workbook: ${writtenPath}`)
    }
    if (htmlWrittenPath) {
      lines.push(`Wrote offline HTML dossier: ${htmlWrittenPath}`)
    }
    if (glWrittenPath) {
      lines.push(`Wrote ERP GL voucher (${glStandard}): ${glWrittenPath}`)
    }
    if (paymentWrittenPath) {
      lines.push(`Wrote treasury payment instruction: ${paymentWrittenPath}`)
    }
    const textOut = lines.join('\n')
    if (outFile && outExt !== '.xlsx') {
      await writeOutputArtifact(outFile, textOut)
    }
    return { exitCode, stdout: textOut, stderr: '' }
  }

  const rateCardMatch = evaluateContractRateCardMatch(shipment, contractRateCards)

  const report = runFreightAudit(
    {
      shipment,
      billItems,
      quoteItems: rateCardMatch.matchedCard?.items,
      customPolicies,
      ruleConfig,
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

  let writtenPath: string | null = null
  if (outFile && outExt === '.xlsx') {
    const buf = await buildDisputeXlsxBuffer({
      shipment,
      billItems,
      report,
      language: lang,
    })
    writtenPath = await writeOutputArtifact(outFile, new Uint8Array(buf))
  }

  let glWrittenPath: string | null = null
  if (glOutFile) {
    const glVoucher = buildSingleBillGlVoucher({
      shipment,
      billItems,
      report,
      standard: glStandard,
    })
    const glLocale: 'zh' | 'en' = lang === 'zh' ? 'zh' : 'en'
    glWrittenPath = await writeOutputArtifact(
      glOutFile,
      serializeGlVoucherToCsv(glVoucher, glLocale),
    )
  }

  let paymentWrittenPath: string | null = null
  if (paymentOutFile) {
    const paySummary = buildSingleBillPaymentInstruction({
      shipment,
      billItems,
      report,
      foreignWireFeeInSettlementMajor: wireFeeNum,
    })
    const payBody =
      extname(paymentOutFile).toLowerCase() === '.json'
        ? JSON.stringify(paySummary, null, 2)
        : buildPaymentInstructionText(paySummary, { locale: lang === 'zh' ? 'zh' : 'en' })
    paymentWrittenPath = await writeOutputArtifact(paymentOutFile, payBody)
  }

  let htmlWrittenPath: string | null = null
  if (htmlOutFile) {
    const html = buildSingleBillHtmlReport({
      shipment,
      billItems,
      report,
      locale: lang === 'zh' ? 'zh' : 'en',
      glStandard,
      wireFeeMajor: wireFeeNum,
    })
    htmlWrittenPath = await writeOutputArtifact(htmlOutFile, html)
  }

  if (format === 'sarif') {
    const sarifJson = JSON.stringify(
      buildSingleBillSarif({
        report,
        artifactUri: basename(files[0]!),
        toolVersion: CLI_VERSION,
        shipmentRef: shipment.shipmentRef,
        stamp,
      }),
      null,
      2,
    )
    if (outFile && outExt !== '.xlsx') {
      await writeOutputArtifact(outFile, sarifJson)
    }
    return { exitCode, stdout: sarifJson, stderr: '' }
  }

  if (format === 'json') {
    const jsonOut = JSON.stringify(
      {
        mode: 'single',
        shipment,
        digest: stamp,
        ...(writtenPath ? { outputFile: writtenPath } : {}),
        ...(htmlWrittenPath ? { htmlReportFile: htmlWrittenPath } : {}),
        ...(glWrittenPath ? { glVoucherFile: glWrittenPath } : {}),
        ...(paymentWrittenPath ? { paymentInstructionFile: paymentWrittenPath } : {}),
        report,
      },
      null,
      2,
    )
    if (outFile && outExt !== '.xlsx') {
      await writeOutputArtifact(outFile, jsonOut)
    }
    return { exitCode, stdout: jsonOut, stderr: '' }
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
  if (writtenPath) {
    lines.push(`Wrote dispute workbook: ${writtenPath}`)
  }
  if (htmlWrittenPath) {
    lines.push(`Wrote offline HTML dossier: ${htmlWrittenPath}`)
  }
  if (glWrittenPath) {
    lines.push(`Wrote ERP GL voucher (${glStandard}): ${glWrittenPath}`)
  }
  if (paymentWrittenPath) {
    lines.push(`Wrote treasury payment instruction: ${paymentWrittenPath}`)
  }

  const textOut = lines.join('\n')
  if (outFile && outExt !== '.xlsx') {
    await writeOutputArtifact(outFile, textOut)
  }
  return { exitCode, stdout: textOut, stderr: '' }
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
  const htmlOutFile =
    typeof parsed.flags['html-out'] === 'string' ? parsed.flags['html-out'] : undefined
  const ddLocale: 'zh' | 'en' =
    String(parsed.flags.lang || 'en').toLowerCase() === 'zh' ? 'zh' : 'en'
  const abs = resolve(target)
  const ext = extname(abs).toLowerCase()

  if (ext === '.json') {
    const raw = await readFile(abs, 'utf8')
    const input = JSON.parse(raw) as DDCalculationInput
    const result = calculateDD(input)
    const hasOvercharge = (result.overchargeVsBilledMinor ?? 0) > 0
    const exitCode = failOnError && hasOvercharge ? 1 : 0
    let htmlWrittenPath: string | null = null
    if (htmlOutFile) {
      const html = buildSingleDDHtmlReport({
        input,
        result,
        locale: ddLocale,
        referenceNo: basename(abs).replace(/\.[^.]+$/, ''),
      })
      htmlWrittenPath = await writeOutputArtifact(htmlOutFile, html)
    }
    if (format === 'json') {
      return {
        exitCode,
        stdout: JSON.stringify(
          {
            mode: 'single_dd',
            ...(htmlWrittenPath ? { htmlReportFile: htmlWrittenPath } : {}),
            result,
          },
          null,
          2,
        ),
        stderr: '',
      }
    }
    const out = [
      `FreightLint CLI v${CLI_VERSION} — D&D Single Verification (${result.mode})`,
      `Strict Tariff: ${formatMoney(result.strictTotalMinor, result.currency)} | Audited Payable: ${formatMoney(result.auditedTotalMinor, result.currency)} | Dispute Savings: ${formatMoney(result.disputeSavingsMinor, result.currency)}`,
      ...(result.billedTotalMinor !== undefined
        ? [
            `Billed: ${formatMoney(result.billedTotalMinor, result.currency)} | Overcharge vs Audited: ${formatMoney(Math.max(0, result.overchargeVsBilledMinor ?? 0), result.currency)}`,
          ]
        : []),
      ...(htmlWrittenPath ? [`Wrote offline HTML D&D dossier: ${htmlWrittenPath}`] : []),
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

  const outFile = typeof parsed.flags.out === 'string' ? parsed.flags.out : undefined
  const outExt = outFile ? extname(outFile).toLowerCase() : ''

  const summary = calculateDDBatch(baseInput, rows)
  const exitCode =
    failOnError && (summary.overbilledContainerCount > 0 || summary.fmcLateContainerCount > 0)
      ? 1
      : 0

  let writtenPath: string | null = null
  if (outFile && outExt === '.xlsx') {
    const blob = await buildDDBatchDisputeWorkbook(summary, {
      templateName: typeof parsed.flags.template === 'string' ? parsed.flags.template : undefined,
      blNo: basename(abs).replace(/\.[^.]+$/, ''),
    })
    writtenPath = await writeOutputArtifact(outFile, new Uint8Array(await blob.arrayBuffer()))
  }

  let htmlWrittenPath: string | null = null
  if (htmlOutFile) {
    const html = buildBatchDDHtmlReport({
      summary,
      locale: ddLocale,
      referenceNo: basename(abs).replace(/\.[^.]+$/, ''),
      templateName: typeof parsed.flags.template === 'string' ? parsed.flags.template : undefined,
    })
    htmlWrittenPath = await writeOutputArtifact(htmlOutFile, html)
  }

  if (format === 'json') {
    const jsonOut = JSON.stringify(
      {
        mode: 'batch_dd',
        ...(writtenPath ? { outputFile: writtenPath } : {}),
        ...(htmlWrittenPath ? { htmlReportFile: htmlWrittenPath } : {}),
        summary,
      },
      null,
      2,
    )
    if (outFile && outExt !== '.xlsx') {
      await writeOutputArtifact(outFile, jsonOut)
    }
    return { exitCode, stdout: jsonOut, stderr: '' }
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
    const mdOut = mdLines.join('\n')
    if (outFile && outExt !== '.xlsx') {
      await writeOutputArtifact(outFile, mdOut)
    }
    return { exitCode, stdout: mdOut, stderr: '' }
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
    ...(writtenPath ? [`Wrote D&D dispute workbook: ${writtenPath}`] : []),
    ...(htmlWrittenPath ? [`Wrote offline HTML D&D dossier: ${htmlWrittenPath}`] : []),
  ]
  const textOut = lines.join('\n')
  if (outFile && outExt !== '.xlsx') {
    await writeOutputArtifact(outFile, textOut)
  }
  return { exitCode, stdout: textOut, stderr: '' }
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

async function runVerifyCommand(parsed: ParsedArgs): Promise<CliRunResult> {
  const target = parsed.positionals[0]
  const code = typeof parsed.flags.code === 'string' ? parsed.flags.code : ''
  const format = String(parsed.flags.format || 'table').toLowerCase()
  const passphrase =
    typeof parsed.flags.passphrase === 'string' ? parsed.flags.passphrase : undefined

  if (!target || !code) {
    return {
      exitCode: 2,
      stdout: '',
      stderr:
        'Error: usage `freightlint verify <workspace-backup.json|vault.flvault> --code <XXXX-XXXX-XXXX-XXXX> [--passphrase <secret>]`.',
    }
  }

  const rawText = await readFile(resolve(target), 'utf8')
  let sourceKind: 'encrypted_vault' | 'plaintext_backup' = 'plaintext_backup'
  let snapshotObj: unknown

  if (isEncryptedVaultJson(rawText)) {
    sourceKind = 'encrypted_vault'
    if (!passphrase) {
      return {
        exitCode: 2,
        stdout: '',
        stderr:
          'Error: input file is an AES-256-GCM encrypted .flvault; supply --passphrase <secret>.',
      }
    }
    try {
      const decrypted = await decryptVaultPayload(rawText, passphrase)
      snapshotObj = JSON.parse(decrypted)
    } catch (err) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `Vault decryption failed: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
  } else {
    snapshotObj = JSON.parse(rawText) as unknown
  }

  const snapshot = (snapshotObj && typeof snapshotObj === 'object' ? snapshotObj : {}) as {
    ledgerRecords?: VerifiableLedgerRecord[]
    customPolicies?: CustomPolicyRule[]
  }
  const records = Array.isArray(snapshot.ledgerRecords)
    ? snapshot.ledgerRecords
    : Array.isArray(snapshotObj)
      ? (snapshotObj as VerifiableLedgerRecord[])
      : []
  const policies = Array.isArray(snapshot.customPolicies) ? snapshot.customPolicies : []

  const result = verifyEvidenceCodeOffline(code, records, {
    rulesPack: DEFAULT_RULES_PACK,
    customPolicies: policies,
  })
  const exitCode = result.matched ? 0 : 1

  if (format === 'json') {
    return {
      exitCode,
      stdout: JSON.stringify({ mode: 'verify', sourceKind, result }, null, 2),
      stderr: '',
    }
  }

  if (result.matched && result.match) {
    const m = result.match
    const out = [
      `[VERIFIED] SHA-256 ${result.normalizedCode} (${m.matchKind}) via ${sourceKind}`,
      `  Shipment Ref : ${m.shipmentRef}`,
      `  Forwarder    : ${m.forwarderName}`,
      `  Invoiced     : ${formatMoney(m.totalBilledMinor, m.settlementCurrency)}`,
      `  Disputed     : -${formatMoney(m.totalHardDisputedMinor, m.settlementCurrency)}`,
      `  Payable      : ${formatMoney(m.auditedPayableMinor, m.settlementCurrency)}`,
      `  Checked      : ${result.checkedRecordCount} archived record(s)`,
    ].join('\n')
    return { exitCode: 0, stdout: out, stderr: '' }
  }

  return {
    exitCode: 1,
    stdout: `[NOT MATCHED] SHA-256 ${result.normalizedCode || code} did not match any of ${result.checkedRecordCount} archived record(s) in ${basename(target)} (${sourceKind}).`,
    stderr: '',
  }
}

interface DoctorCheckResult {
  id: string
  passed: boolean
  detail: string
}

async function runDoctorCommand(parsed: ParsedArgs): Promise<CliRunResult> {
  const format = String(parsed.flags.format || 'table').toLowerCase()
  const checks: DoctorCheckResult[] = []

  // 1. Node runtime & WebCrypto AES-256-GCM readiness
  const hasWebCrypto = typeof globalThis.crypto?.subtle?.encrypt === 'function'
  checks.push({
    id: 'runtime_webcrypto',
    passed: hasWebCrypto,
    detail: `Node ${process.version} · WebCrypto AES-256-GCM ${hasWebCrypto ? 'available' : 'missing'}`,
  })

  // 2. All 4 built-in rule packs schema integrity
  const kinds: RulePackKind[] = ['taxonomy', 'incoterms', 'portBenchmarks', 'ddTariffs']
  const failedKinds: string[] = []
  for (const kind of kinds) {
    const res = validateRulePackJson(kind, DEFAULT_RULES_PACK[kind], DEFAULT_RULES_PACK)
    if (!res.valid) failedKinds.push(`${kind}(${res.issues.length})`)
  }
  const chargeCount = DEFAULT_RULES_PACK.taxonomy.charges.length
  checks.push({
    id: 'rule_packs_schema',
    passed: failedKinds.length === 0,
    detail:
      failedKinds.length === 0
        ? `4/4 built-in JSON packs valid (${chargeCount} canonical charges)`
        : `Failed rule packs: ${failedKinds.join(', ')}`,
  })

  // 3. R1–R20 deterministic engine probe (R2 + R5 + R19 + R20)
  const probeReport = runFreightAudit(
    {
      shipment: {
        shipmentRef: 'DOCTOR-PROBE-001',
        incoterm: 'CIF',
        userRole: 'seller',
        transportMode: 'FCL',
        containerSize: '40HQ',
        containerCount: 1,
        blCount: 1,
        originPortCode: 'CNNGB',
        destinationRegion: 'EUROPE',
        settlementCurrency: 'CNY',
        benchmarkFxRates: { USD: 7.15 },
        fxMarkupThresholdBps: 150,
      },
      billItems: [
        {
          id: 'doc-1',
          rawName: 'Ocean Freight',
          currency: 'USD',
          unitPrice: 2000,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 2000,
          billedFxRate: 7.45,
        },
        {
          id: 'doc-2',
          rawName: 'DOC Documentation Fee',
          currency: 'CNY',
          unitPrice: 500,
          quantity: 1,
          unit: 'per_bl',
          billedAmount: 500,
        },
        {
          id: 'doc-3',
          rawName: 'Document Fee',
          currency: 'CNY',
          unitPrice: 500,
          quantity: 1,
          unit: 'per_bl',
          billedAmount: 500,
        },
        {
          id: 'doc-4',
          rawName: 'BAF Bunker Adjustment Factor',
          currency: 'USD',
          unitPrice: 180,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 180,
          billedFxRate: 7.15,
        },
        {
          id: 'doc-5',
          rawName: 'EBS Emergency Bunker Surcharge',
          currency: 'USD',
          unitPrice: 120,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 120,
          billedFxRate: 7.15,
        },
        {
          id: 'doc-6',
          rawName: 'PierPass TMF Fee',
          currency: 'USD',
          unitPrice: 75,
          quantity: 1,
          unit: 'per_container',
          billedAmount: 75,
          billedFxRate: 7.15,
        },
      ],
    },
    { rulesPack: DEFAULT_RULES_PACK },
  )
  const probeRuleIds = new Set(probeReport.findings.map((f) => f.ruleId))
  const requiredRules = [
    'R2_DUPLICATE',
    'R5_FX_MARKUP',
    'R19_SURCHARGE_AND_INSURANCE_AUDIT',
    'R20_TRUCKING_EXAM_AND_PORT_FEE_AUDIT',
  ]
  const missingRules = requiredRules.filter((r) => !probeRuleIds.has(r))
  const engineOk = DEFAULT_AUDIT_RULES.length === 20 && missingRules.length === 0
  checks.push({
    id: 'rule_engine_20',
    passed: engineOk,
    detail: engineOk
      ? `${DEFAULT_AUDIT_RULES.length}/20 rules active · probe fired R2/R5/R19/R20 (${probeReport.findings.length} findings)`
      : `Rule count=${DEFAULT_AUDIT_RULES.length}, missing probe triggers: ${missingRules.join(', ')}`,
  })

  // 4. Fixed-point HALF_UP minor money math & UTC DST calendar immunity
  const halfUpMinor = toMinor(1.005, 'USD')
  const dstDiff = diffDays('2026-03-08', '2026-03-09')
  const mathOk = halfUpMinor === 101 && dstDiff === 1
  checks.push({
    id: 'money_and_utc_calendar',
    passed: mathOk,
    detail: `toMinor(1.005, USD)=${halfUpMinor} (HALF_UP) · UTC DST diff(2026-03-08..09)=${dstDiff}d`,
  })

  // 5. FIPS 180-4 SHA-256 deterministic vector check
  const expectedSha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  const actualSha256 = sha256Hex('abc')
  const shaOk = actualSha256 === expectedSha256
  checks.push({
    id: 'fips180_4_sha256',
    passed: shaOk,
    detail: shaOk
      ? `SHA-256("abc")=${actualSha256.slice(0, 16)}... verified (FIPS 180-4)`
      : `SHA-256 mismatch: got ${actualSha256}`,
  })

  const healthy = checks.every((c) => c.passed)
  const exitCode = healthy ? 0 : 1

  if (format === 'json') {
    return {
      exitCode,
      stdout: JSON.stringify(
        {
          mode: 'doctor',
          version: CLI_VERSION,
          healthy,
          ruleCount: DEFAULT_AUDIT_RULES.length,
          canonicalChargeCount: chargeCount,
          checks,
        },
        null,
        2,
      ),
      stderr: '',
    }
  }

  const lines = [
    `FreightLint CLI v${CLI_VERSION} — Offline Self-Check [${healthy ? 'HEALTHY' : 'UNHEALTHY'}]`,
    ...checks.map((c) => `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id}: ${c.detail}`),
  ]
  return { exitCode, stdout: lines.join('\n'), stderr: '' }
}

async function runAccrueCommand(parsed: ParsedArgs): Promise<CliRunResult> {
  const target = parsed.positionals[0]
  if (!target) {
    return {
      exitCode: 2,
      stdout: '',
      stderr:
        'Error: usage `freightlint accrue <workspace-backup.json|vault.flvault> [--period YYYY-MM] [--standard CAS_CN|IFRS_GAAP] [--out accrual-gl.csv] [--passphrase P]`.',
    }
  }

  const format = String(parsed.flags.format || 'table').toLowerCase()
  const passphrase =
    typeof parsed.flags.passphrase === 'string' ? parsed.flags.passphrase : undefined
  const period = typeof parsed.flags.period === 'string' ? parsed.flags.period : 'all'
  const asOfDate =
    typeof parsed.flags['as-of'] === 'string' ? parsed.flags['as-of'] : undefined
  const standard: AccountingStandardId =
    String(parsed.flags.standard || 'CAS_CN').toUpperCase() === 'IFRS_GAAP'
      ? 'IFRS_GAAP'
      : 'CAS_CN'
  const lang: 'zh' | 'en' =
    String(parsed.flags.lang || 'en').toLowerCase() === 'zh' ? 'zh' : 'en'
  const outFile = typeof parsed.flags.out === 'string' ? parsed.flags.out : undefined
  const failOnError = Boolean(parsed.flags['fail-on-error'])

  const rawText = await readFile(resolve(target), 'utf8')
  let sourceKind: 'encrypted_vault' | 'plaintext_backup' = 'plaintext_backup'
  let snapshotObj: unknown

  if (isEncryptedVaultJson(rawText)) {
    sourceKind = 'encrypted_vault'
    if (!passphrase) {
      return {
        exitCode: 2,
        stdout: '',
        stderr:
          'Error: input file is an AES-256-GCM encrypted .flvault; supply --passphrase <secret>.',
      }
    }
    try {
      const decrypted = await decryptVaultPayload(rawText, passphrase)
      snapshotObj = JSON.parse(decrypted)
    } catch (err) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `Vault decryption failed: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
  } else {
    snapshotObj = JSON.parse(rawText) as unknown
  }

  const snapshot = (snapshotObj && typeof snapshotObj === 'object' ? snapshotObj : {}) as {
    ledgerRecords?: AccrualLedgerRecordInput[]
    records?: AccrualLedgerRecordInput[]
  }
  const records = Array.isArray(snapshot.ledgerRecords)
    ? snapshot.ledgerRecords
    : Array.isArray(snapshot.records)
      ? snapshot.records
      : Array.isArray(snapshotObj)
        ? (snapshotObj as AccrualLedgerRecordInput[])
        : []

  const report = computeMonthEndAccrual(records, {
    period,
    asOfDate,
    standard,
  })
  const exitCode = failOnError && report.agingCounts.over_30d > 0 ? 1 : 0

  let writtenPath: string | null = null
  if (outFile) {
    const ext = extname(outFile).toLowerCase()
    const payload =
      ext === '.csv'
        ? serializeAccrualGlToCsv(report, lang)
        : ext === '.json'
          ? JSON.stringify({ mode: 'accrue', sourceKind, report }, null, 2)
          : buildOverdueFollowUpDigest(report, { locale: lang, minAgeDays: 0 })
    writtenPath = await writeOutputArtifact(outFile, payload)
  }

  if (format === 'json') {
    return {
      exitCode,
      stdout: JSON.stringify(
        {
          mode: 'accrue',
          sourceKind,
          ...(writtenPath ? { outputFile: writtenPath } : {}),
          report,
        },
        null,
        2,
      ),
      stderr: '',
    }
  }

  if (format === 'md') {
    const md = [
      buildOverdueFollowUpDigest(report, { locale: lang, minAgeDays: 0 }),
      ...(writtenPath ? ['', `Wrote accrual artifact: ${writtenPath}`] : []),
    ].join('\n')
    return { exitCode, stdout: md, stderr: '' }
  }

  const lines = [
    `FreightLint CLI v${CLI_VERSION} — Month-End Freight Accrual (${report.periodLabel} · ${standard} · ${sourceKind})`,
    `Matched: ${report.totalMatchedRecords} record(s) | Open: ${report.openShipments.length} (0-7d: ${report.agingCounts['0_7d']}, 8-30d: ${report.agingCounts['8_30d']}, >30d: ${report.agingCounts.over_30d}) | SHA-256: ${report.evidenceStamp.shortCode}`,
    ...report.currencySummaries.map(
      (c) =>
        `  - ${c.currency}: Open Accrual ${formatMoney(c.openAccrualPayableMinor, c.currency)} | Disputed Reserve ${formatMoney(c.openDisputedReserveMinor, c.currency)} | Open ${c.openCount} / Closed ${c.closedCount}`,
    ),
    ...(writtenPath ? [`Wrote accrual artifact: ${writtenPath}`] : []),
  ]
  return { exitCode, stdout: lines.join('\n'), stderr: '' }
}

async function runReportCommand(parsed: ParsedArgs): Promise<CliRunResult> {
  const target = parsed.positionals[0]
  if (!target) {
    return {
      exitCode: 2,
      stdout: '',
      stderr:
        'Error: usage `freightlint report <workspace-backup.json|vault.flvault> [--out cfo-report.html] [--period YYYY-MM] [--company Name] [--passphrase P]`.',
    }
  }

  const format = String(parsed.flags.format || 'table').toLowerCase()
  const passphrase =
    typeof parsed.flags.passphrase === 'string' ? parsed.flags.passphrase : undefined
  const periodLabel = typeof parsed.flags.period === 'string' ? parsed.flags.period : 'ALL'
  const companyName =
    typeof parsed.flags.company === 'string' ? parsed.flags.company : 'Global Trade Operations'
  const asOfDate =
    typeof parsed.flags['as-of'] === 'string' ? parsed.flags['as-of'] : undefined
  const lang: 'zh' | 'en' =
    String(parsed.flags.lang || 'en').toLowerCase() === 'zh' ? 'zh' : 'en'
  const outFile = typeof parsed.flags.out === 'string' ? parsed.flags.out : undefined

  const rawText = await readFile(resolve(target), 'utf8')
  let sourceKind: 'encrypted_vault' | 'plaintext_backup' = 'plaintext_backup'
  let snapshotObj: unknown

  if (isEncryptedVaultJson(rawText)) {
    sourceKind = 'encrypted_vault'
    if (!passphrase) {
      return {
        exitCode: 2,
        stdout: '',
        stderr:
          'Error: input file is an AES-256-GCM encrypted .flvault; supply --passphrase <secret>.',
      }
    }
    try {
      const decrypted = await decryptVaultPayload(rawText, passphrase)
      snapshotObj = JSON.parse(decrypted)
    } catch (err) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `Vault decryption failed: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
  } else {
    snapshotObj = JSON.parse(rawText) as unknown
  }

  const snapshot = (snapshotObj && typeof snapshotObj === 'object' ? snapshotObj : {}) as {
    ledgerRecords?: ExecutiveLedgerRecordInput[]
    records?: ExecutiveLedgerRecordInput[]
  }
  const records = Array.isArray(snapshot.ledgerRecords)
    ? snapshot.ledgerRecords
    : Array.isArray(snapshot.records)
      ? snapshot.records
      : Array.isArray(snapshotObj)
        ? (snapshotObj as ExecutiveLedgerRecordInput[])
        : []

  const { html, intelligence, accrual, savingsByCurrency } = buildExecutiveCfoHtmlFromRecords(
    records,
    {
      companyName,
      periodLabel,
      locale: lang,
      asOfDate,
      rulesPack: DEFAULT_RULES_PACK,
    },
  )

  let writtenPath: string | null = null
  if (outFile) {
    writtenPath = await writeOutputArtifact(outFile, html)
  }

  if (format === 'json') {
    return {
      exitCode: 0,
      stdout: JSON.stringify(
        {
          mode: 'report',
          sourceKind,
          ...(writtenPath ? { htmlReportFile: writtenPath } : {}),
          periodLabel,
          totalAudits: intelligence.totalAudits,
          cleanRatePct: intelligence.cleanRatePct,
          savingsByCurrency,
          forwarderCount: intelligence.forwarderRenewals.length,
          openAccrualCount: accrual.openShipments.length,
          digest: intelligence.evidenceStamp,
        },
        null,
        2,
      ),
      stderr: '',
    }
  }

  const lines = [
    `FreightLint CLI v${CLI_VERSION} — Executive CFO Audit Dossier (${companyName} · ${periodLabel} · ${sourceKind})`,
    `Audits: ${intelligence.totalAudits} (${intelligence.cleanRatePct}% clean) | Forwarders: ${intelligence.forwarderRenewals.length} | Open Accruals: ${accrual.openShipments.length} | SHA-256: ${intelligence.evidenceStamp.shortCode}`,
    ...savingsByCurrency.map(
      (c) =>
        `  - ${c.currency}: Invoiced ${formatMoney(c.billedMinor, c.currency)} | Disputed -${formatMoney(c.savedMinor, c.currency)} | Realized ${formatMoney(c.realizedRecoveredMinor, c.currency)}`,
    ),
    ...(writtenPath ? [`Wrote offline HTML Executive CFO dossier: ${writtenPath}`] : []),
  ]
  return { exitCode: 0, stdout: lines.join('\n'), stderr: '' }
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
    if (parsed.command === 'verify') return await runVerifyCommand(parsed)
    if (parsed.command === 'accrue') return await runAccrueCommand(parsed)
    if (parsed.command === 'report') return await runReportCommand(parsed)
    if (parsed.command === 'validate-rules') return await runValidateRulesCommand(parsed)
    if (parsed.command === 'doctor') return await runDoctorCommand(parsed)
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
