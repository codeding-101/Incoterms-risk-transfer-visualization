import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const ROOT = resolve(process.cwd())
const DIST_DIR = join(ROOT, 'dist')
const CLI_PATH = join(ROOT, 'dist-cli', 'freightlint.mjs')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
}

// Strict zero-telemetry / zero-tracker guardrail for built assets
const BANNED_TRACKER_PATTERNS = [
  /google-analytics\.com/i,
  /googletagmanager\.com/i,
  /mixpanel\.com/i,
  /segment\.io/i,
  /posthog\.com/i,
  /sentry\.io/i,
]

function assert(cond, message) {
  if (!cond) {
    throw new Error(`[smoke:release] FAIL: ${message}`)
  }
}

async function verifyStaticBundleAndPrivacy(pkgVersion) {
  const indexHtml = await readFile(join(DIST_DIR, 'index.html'), 'utf8')
  assert(indexHtml.includes('FreightLint'), 'dist/index.html missing FreightLint title')

  const swJs = await readFile(join(DIST_DIR, 'sw.js'), 'utf8')
  const majorMinor = pkgVersion.split('.').slice(0, 2).join('.')
  assert(
    swJs.includes(`freightlint-offline-v${majorMinor}`),
    `dist/sw.js cache version mismatch (expected freightlint-offline-v${majorMinor})`,
  )

  const assetsDir = join(DIST_DIR, 'assets')
  const assetFiles = await readdir(assetsDir)
  const mainJs = assetFiles.find((f) => /^index-.*\.js$/.test(f))
  assert(Boolean(mainJs), 'Main index-*.js bundle missing in dist/assets')

  const mainStat = await stat(join(assetsDir, mainJs))
  assert(
    mainStat.size <= 500 * 1024,
    `Main index bundle too large (${(mainStat.size / 1024).toFixed(1)} kB > 500 kB ceiling)`,
  )

  // Verify zero tracker URLs across all built JS bundles
  for (const file of assetFiles.filter((f) => f.endsWith('.js'))) {
    const content = await readFile(join(assetsDir, file), 'utf8')
    for (const pat of BANNED_TRACKER_PATTERNS) {
      assert(!pat.test(content), `Banned tracker pattern ${pat} found in dist/assets/${file}`)
    }
  }

  return { mainJs, mainKb: (mainStat.size / 1024).toFixed(1) }
}

async function verifyLocalStaticHttpServe(mainJs) {
  const server = createServer(async (req, res) => {
    try {
      const reqPath = (req.url || '/').split('?')[0]
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '')
      const abs = join(DIST_DIR, rel)
      const data = await readFile(abs)
      res.writeHead(200, { 'Content-Type': MIME_TYPES[extname(abs)] || 'application/octet-stream' })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end('Not found')
    }
  })

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const address = server.address()
  assert(address && typeof address === 'object', 'Failed to bind local smoke HTTP server')
  const baseUrl = `http://127.0.0.1:${address.port}`

  try {
    for (const path of ['/', '/sw.js', '/manifest.webmanifest', '/icon.svg', `/assets/${mainJs}`]) {
      const resp = await fetch(`${baseUrl}${path}`)
      assert(resp.status === 200, `Expected HTTP 200 for ${path}, got ${resp.status}`)
    }
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose))
  }
}

async function verifyCompiledCliEndToEnd(pkgVersion) {
  const cliStat = await stat(CLI_PATH)
  assert(cliStat.size > 10 * 1024, 'dist-cli/freightlint.mjs looks unexpectedly small')

  const { stdout: verOut } = await execFileAsync(process.execPath, [CLI_PATH, '--version'])
  assert(
    verOut.trim() === `freightlint v${pkgVersion}`,
    `CLI --version mismatch: expected "freightlint v${pkgVersion}", got "${verOut.trim()}"`,
  )

  const { stdout: rulesOut } = await execFileAsync(process.execPath, [
    CLI_PATH,
    'validate-rules',
    '--format',
    'json',
  ])
  const rulesJson = JSON.parse(rulesOut)
  assert(rulesJson.valid === true, 'Built-in rule packs failed CLI validate-rules')
  assert(rulesJson.results.length === 4, 'Expected 4 validated built-in rule packs')

  const { stdout: doctorOut } = await execFileAsync(process.execPath, [
    CLI_PATH,
    'doctor',
    '--format',
    'json',
  ])
  const doctorJson = JSON.parse(doctorOut)
  assert(doctorJson.healthy === true, 'Compiled CLI doctor reported unhealthy status')
  assert(doctorJson.checks.length === 5, `Expected 5 doctor checks, got ${doctorJson.checks.length}`)
  assert(doctorJson.ruleCount === 20, `Expected 20 audit rules in doctor, got ${doctorJson.ruleCount}`)

  // End-to-end audit on a synthetic CSV Debit Note with --fail-on-error
  const tempDir = await mkdtemp(join(tmpdir(), 'freightlint-smoke-'))
  try {
    const csvFile = join(tempDir, 'smoke-debit-note.csv')
    await writeFile(
      csvFile,
      [
        'Charge Name,Currency,Unit Price,Qty,Unit,FX Rate,Amount',
        'Ocean Freight All-In,USD,2400,2,per_container,7.45,35760',
        'LSS Low Sulphur Surcharge,USD,120,2,per_container,7.45,1788',
        'DOC Documentation Fee,CNY,550,2,per_container,1,1100',
      ].join('\n'),
      'utf8',
    )

    const glCsvOut = join(tempDir, 'smoke-gl.csv')
    const payOut = join(tempDir, 'smoke-payment.md')
    const htmlOut = join(tempDir, 'smoke-report.html')
    let failedAsExpected = false
    try {
      await execFileAsync(process.execPath, [
        CLI_PATH,
        'audit',
        csvFile,
        '--incoterm',
        'CIF',
        '--port',
        'CNNGB',
        '--fx',
        'USD=7.15',
        '--gl-out',
        glCsvOut,
        '--payment-out',
        payOut,
        '--html-out',
        htmlOut,
        '--format',
        'json',
        '--fail-on-error',
      ])
    } catch (err) {
      assert(err && err.code === 1, `Expected exit code 1 with --fail-on-error, got ${err?.code}`)
      const parsed = JSON.parse(String(err.stdout || '{}'))
      assert(parsed.mode === 'single', `Unexpected CLI audit JSON mode: ${parsed.mode}`)
      assert(
        parsed.report?.totalHardDisputedMinor > 0,
        'Expected CLI smoke audit to catch overcharges',
      )
      assert(typeof parsed.digest?.shortCode === 'string', 'Missing SHA-256 digest in CLI output')
      assert(typeof parsed.glVoucherFile === 'string', 'Missing glVoucherFile in CLI output')
      assert(
        typeof parsed.paymentInstructionFile === 'string',
        'Missing paymentInstructionFile in CLI output',
      )
      assert(typeof parsed.htmlReportFile === 'string', 'Missing htmlReportFile in CLI output')
      const glCsvText = await readFile(glCsvOut, 'utf8')
      assert(glCsvText.startsWith('\uFEFF'), 'CLI --gl-out CSV missing UTF-8 BOM')
      const payText = await readFile(payOut, 'utf8')
      assert(payText.includes('SHA-256'), 'CLI --payment-out missing SHA-256 stamp')
      const htmlText = await readFile(htmlOut, 'utf8')
      assert(htmlText.startsWith('<!DOCTYPE html>'), 'CLI --html-out missing HTML5 doctype')
      assert(htmlText.includes('SHA-256'), 'CLI --html-out missing SHA-256 stamp')
      failedAsExpected = true
    }
    assert(failedAsExpected, 'CLI --fail-on-error did not return exit code 1 on disputed CSV')

    // End-to-end D&D batch CSV -> offline HTML5 dossier smoke verification
    const ddCsvFile = join(tempDir, 'smoke-dd-batch.csv')
    const ddHtmlOut = join(tempDir, 'smoke-dd-dossier.html')
    await writeFile(
      ddCsvFile,
      [
        'Container No,Discharge Date,Gate Out Full,Empty Return,Invoice Issue Date,Billed Amount',
        'MSCU5284925,2026-05-01,2026-05-12,2026-05-20,2026-07-05,2400',
      ].join('\n'),
      'utf8',
    )
    const { stdout: ddOut } = await execFileAsync(process.execPath, [
      CLI_PATH,
      'dd',
      ddCsvFile,
      '--template',
      'USLAX_IMPORT_40HQ_SEPARATE',
      '--html-out',
      ddHtmlOut,
      '--format',
      'json',
    ])
    const ddParsed = JSON.parse(ddOut)
    assert(ddParsed.mode === 'batch_dd', `Unexpected CLI dd mode: ${ddParsed.mode}`)
    assert(typeof ddParsed.htmlReportFile === 'string', 'Missing htmlReportFile in CLI dd output')
    const ddHtmlText = await readFile(ddHtmlOut, 'utf8')
    assert(ddHtmlText.startsWith('<!DOCTYPE html>'), 'CLI dd --html-out missing HTML5 doctype')
    assert(ddHtmlText.includes('MSCU5284925'), 'CLI dd --html-out missing container number')
    assert(ddHtmlText.includes('SHA-256'), 'CLI dd --html-out missing SHA-256 stamp')

    // End-to-end Month-End Accrual CLI -> balanced GL CSV smoke verification
    const backupJsonFile = join(tempDir, 'smoke-backup.json')
    const accrualCsvOut = join(tempDir, 'smoke-accrual.csv')
    await writeFile(
      backupJsonFile,
      JSON.stringify({
        ledgerRecords: [
          {
            id: 'acc-1',
            savedAt: '2026-12-10T08:00:00Z',
            shipmentRef: 'NGB-ACCRUE-01',
            forwarderName: 'Pacific Link Freight',
            settlementCurrency: 'CNY',
            totalBilledMinor: 6818175,
            totalHardDisputedMinor: 1215100,
            auditedPayableMinor: 5603075,
            disputeStatus: 'disputing',
          },
          {
            id: 'acc-2',
            savedAt: '2026-12-12T08:00:00Z',
            shipmentRef: 'NGB-SETTLED-02',
            forwarderName: 'Pacific Link Freight',
            settlementCurrency: 'CNY',
            totalBilledMinor: 2000000,
            totalHardDisputedMinor: 0,
            auditedPayableMinor: 2000000,
            disputeStatus: 'settled',
          },
        ],
      }),
      'utf8',
    )
    const { stdout: accrueOut } = await execFileAsync(process.execPath, [
      CLI_PATH,
      'accrue',
      backupJsonFile,
      '--period',
      '2026-12',
      '--as-of',
      '2026-12-29',
      '--standard',
      'CAS_CN',
      '--out',
      accrualCsvOut,
      '--format',
      'json',
    ])
    const accrueParsed = JSON.parse(accrueOut)
    assert(accrueParsed.mode === 'accrue', `Unexpected CLI accrue mode: ${accrueParsed.mode}`)
    assert(accrueParsed.report?.openShipments?.length === 1, 'Expected 1 open accrual shipment')
    assert(accrueParsed.report?.isBalancedByCurrency?.CNY === true, 'Accrual GL not balanced')
    const accrualCsvText = await readFile(accrualCsvOut, 'utf8')
    assert(accrualCsvText.startsWith('\uFEFF'), 'CLI accrue CSV missing UTF-8 BOM')
    assert(accrualCsvText.includes('56030.75'), 'CLI accrue CSV missing expected payable accrual')

    // End-to-end Executive CFO Offline HTML5 Dossier CLI verification
    const cfoHtmlOut = join(tempDir, 'smoke-cfo.html')
    const cfoBackupFile = join(tempDir, 'smoke-cfo-backup.json')
    await writeFile(
      cfoBackupFile,
      JSON.stringify({
        ledgerRecords: [
          {
            id: 'cfo-1',
            savedAt: '2026-12-10T08:00:00Z',
            shipmentRef: 'NGB-CFO-01',
            forwarderName: 'Pacific Link Freight',
            settlementCurrency: 'CNY',
            totalBilledMinor: 6818175,
            totalHardDisputedMinor: 1215100,
            auditedPayableMinor: 5603075,
            disputeStatus: 'disputing',
            counts: { error: 4, warning: 2, advisory: 0 },
            categoryCounts: { duplicate: 2, fx: 2 },
            shipment: {
              shipmentRef: 'NGB-CFO-01',
              incoterm: 'CIF',
              userRole: 'seller',
              transportMode: 'FCL',
              containerSize: '40HQ',
              containerCount: 3,
              blCount: 1,
              originPortCode: 'CNNGB',
              settlementCurrency: 'CNY',
              benchmarkFxRates: { USD: 7.15 },
              fxMarkupThresholdBps: 150,
            },
            billItems: [
              {
                id: 'b1',
                rawName: 'Ocean Freight All-In',
                currency: 'USD',
                unitPrice: 2400,
                quantity: 3,
                unit: 'per_container',
                billedAmount: 7200,
                billedFxRate: 7.45,
              },
            ],
            quoteItems: [],
          },
        ],
      }),
      'utf8',
    )
    const { stdout: reportOut } = await execFileAsync(process.execPath, [
      CLI_PATH,
      'report',
      cfoBackupFile,
      '--period',
      '2026-12',
      '--company',
      'Smoke Export Corp',
      '--out',
      cfoHtmlOut,
      '--format',
      'json',
    ])
    const reportParsed = JSON.parse(reportOut)
    assert(reportParsed.mode === 'report', `Unexpected CLI report mode: ${reportParsed.mode}`)
    assert(reportParsed.totalAudits === 1, 'Expected 1 audit in CLI report')
    const cfoHtmlText = await readFile(cfoHtmlOut, 'utf8')
    assert(cfoHtmlText.startsWith('<!DOCTYPE html>'), 'CLI report missing HTML5 doctype')
    assert(cfoHtmlText.includes('Smoke Export Corp'), 'CLI report missing company name')
    assert(cfoHtmlText.includes('SHA-256'), 'CLI report missing SHA-256 seal')
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}

async function main() {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  const { mainJs, mainKb } = await verifyStaticBundleAndPrivacy(pkg.version)
  await verifyLocalStaticHttpServe(mainJs)
  await verifyCompiledCliEndToEnd(pkg.version)
  console.log(
    `[smoke:release] PASS — FreightLint v${pkg.version} (SPA main=${mainKb} kB, 0 trackers, HTTP 200 static serve, compiled CLI & 4 rule packs verified)`,
  )
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
