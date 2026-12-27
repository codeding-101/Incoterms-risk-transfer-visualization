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
      const glCsvText = await readFile(glCsvOut, 'utf8')
      assert(glCsvText.startsWith('\uFEFF'), 'CLI --gl-out CSV missing UTF-8 BOM')
      const payText = await readFile(payOut, 'utf8')
      assert(payText.includes('SHA-256'), 'CLI --payment-out missing SHA-256 stamp')
      failedAsExpected = true
    }
    assert(failedAsExpected, 'CLI --fail-on-error did not return exit code 1 on disputed CSV')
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
