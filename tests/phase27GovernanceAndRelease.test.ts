import { access, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLI_VERSION } from '@/cli/runner'

const ROOT = resolve(process.cwd())

async function fileExists(relPath: string): Promise<boolean> {
  try {
    await access(join(ROOT, relPath))
    return true
  } catch {
    return false
  }
}

describe('Phase 27: v3.0.0 Open-Source Governance, CI Gate & Version Synchronization', () => {
  it('ships complete open-source governance docs, GitHub Issue/PR templates, and CI workflows', async () => {
    const requiredFiles = [
      'README.md',
      'CONTRIBUTING.md',
      'SECURITY.md',
      'CHANGELOG.md',
      'LICENSE',
      '.github/PULL_REQUEST_TEMPLATE.md',
      '.github/ISSUE_TEMPLATE/config.yml',
      '.github/ISSUE_TEMPLATE/port-tariff-update.yml',
      '.github/ISSUE_TEMPLATE/dd-template-request.yml',
      '.github/ISSUE_TEMPLATE/false-positive-report.yml',
      '.github/workflows/pr-check.yml',
      '.github/workflows/deploy.yml',
      'scripts/smoke-release.mjs',
    ]

    for (const rel of requiredFiles) {
      expect(await fileExists(rel), `Missing required release file: ${rel}`).toBe(true)
    }

    const prWorkflow = await readFile(join(ROOT, '.github/workflows/pr-check.yml'), 'utf8')
    expect(prWorkflow).toContain('npm run typecheck')
    expect(prWorkflow).toContain('npm run test:coverage')
    expect(prWorkflow).toContain('npm run build:cli')
    expect(prWorkflow).toContain('validate-rules')
    expect(prWorkflow).toContain('npm run build')
    expect(prWorkflow).toContain('npm run smoke:release')

    const securityDoc = await readFile(join(ROOT, 'SECURITY.md'), 'utf8')
    expect(securityDoc).toContain('Zero backend server')
    expect(securityDoc).toContain('SHA-256')
    expect(securityDoc).toContain('api.frankfurter.dev')
  })

  it('keeps package.json, CLI_VERSION, TopBar badge, and PWA service worker cache version synchronized', async () => {
    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
      version: string
      scripts: Record<string, string>
      bin?: Record<string, string>
    }
    expect(pkg.version).toMatch(/^[34]\.\d+\.\d+$/)
    expect(CLI_VERSION).toBe(pkg.version)
    expect(pkg.bin?.freightlint).toBe('./dist-cli/freightlint.mjs')
    expect(pkg.scripts['validate:rules']).toBeTruthy()
    expect(pkg.scripts['smoke:release']).toBeTruthy()

    const majorMinor = pkg.version.split('.').slice(0, 2).join('.')
    const sw = await readFile(join(ROOT, 'public/sw.js'), 'utf8')
    expect(sw).toContain(`freightlint-offline-v${majorMinor}`)

    const topBar = await readFile(join(ROOT, 'src/ui/components/TopBar.tsx'), 'utf8')
    expect(topBar).toContain(`>v${majorMinor}<`)
  })
})
