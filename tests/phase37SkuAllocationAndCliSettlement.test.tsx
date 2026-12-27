import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runCli } from '@/cli/runner'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import {
  allocateFreightAcrossSkus,
  allocateMinorByWeights,
  DEFAULT_DEMO_SKUS,
  serializeSkuAllocationToCsv,
  type SkuCostInput,
} from '@/domain/accounting/skuFreightAllocator'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import { encryptVaultPayload } from '@/domain/primitives/encryptedVault'
import { computeRecordClaimStamp } from '@/domain/primitives/evidenceVerifier'
import { buildSampleDualCurrencyXlsxBlob, buildSampleSoaXlsxBlob } from '@/importers/sampleFiles'
import { createLedgerRecord } from '@/storage/auditLedger'
import { SkuAllocationPanel } from '@/ui/components/SkuAllocationPanel'

describe('Phase 37 (v4.0.0): Multi-SKU Zero-Drift Landed Freight Allocation & CLI Settlement/Verify Suite', () => {
  it('distributes minor units via exact BigInt Hamilton largest-remainder with zero rounding drift', () => {
    // 100.00 split equally across 3 items -> 33.34 + 33.33 + 33.33 = 100.00 (0 cent drift)
    const threeWay = allocateMinorByWeights(10000, [1, 1, 1])
    expect(threeWay).toEqual([3334, 3333, 3333])
    expect(threeWay.reduce((a, b) => a + b, 0)).toBe(10000)

    // Negative totals preserve exact sign & sum
    const negSplit = allocateMinorByWeights(-100, [1, 1, 1])
    expect(negSplit.reduce((a, b) => a + b, 0)).toBe(-100)

    // All-zero weights gracefully fall back to equal split
    const zeroFallback = allocateMinorByWeights(10, [0, 0, 0])
    expect(zeroFallback).toEqual([4, 3, 3])
    expect(allocateMinorByWeights(0, [1, 2])).toEqual([0, 0])
    expect(allocateMinorByWeights(500, [])).toEqual([])
  })

  it('allocates audited freight across SKUs across all 4 bases, matches totals to the cent, and emits formula-safe ERP CSV', () => {
    const demo2 = DEMO_SCENARIOS[1]!
    const report = runFreightAudit({
      shipment: demo2.shipment,
      billItems: demo2.billItems,
      quoteItems: demo2.quoteItems,
    })

    // Test all 4 allocation bases
    const byCbm = allocateFreightAcrossSkus({
      skus: DEFAULT_DEMO_SKUS,
      basis: 'by_cbm',
      transportMode: 'FCL',
      currency: report.settlementCurrency,
      shipmentRef: demo2.shipment.shipmentRef,
      totalBilledMinor: report.totalBilledMinor,
      totalAuditedPayableMinor: report.auditedPayableMinor,
    })
    expect(byCbm.isZeroDriftBalanced).toBe(true)
    expect(byCbm.sumAllocatedAuditedMinor).toBe(report.auditedPayableMinor)
    expect(byCbm.rows.reduce((s, r) => s + r.shareBps, 0)).toBe(10000)
    expect(byCbm.rows.reduce((s, r) => s + r.allocatedAuditSavingMinor, 0)).toBe(
      report.totalBilledMinor - report.auditedPayableMinor,
    )
    // Under CBM, bulky FOAM-INS-40 (38 CBM) absorbs the largest share
    expect(byCbm.basisSpread.find((b) => b.basis === 'by_cbm')?.topSkuCode).toBe('FOAM-INS-40')
    // Under Weight, dense VALVE-CI-200 (6,200 KG) absorbs the largest share
    expect(byCbm.basisSpread.find((b) => b.basis === 'by_weight')?.topSkuCode).toBe('VALVE-CI-200')
    // Under Value, high-value PLC-MOD-X9 (255,000) absorbs the largest share
    expect(byCbm.basisSpread.find((b) => b.basis === 'by_value')?.topSkuCode).toBe('PLC-MOD-X9')
    expect(byCbm.evidenceStamp.shortCode).toMatch(
      /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/,
    )

    // Verify AIR & EXPRESS hybrid volumetric ratios + zero-weight unit fallback + CSV formula neutralization
    const airHybrid = allocateFreightAcrossSkus({
      skus: [
        {
          id: 'a1',
          skuCode: '=HYPERLINK("http://evil")',
          description: 'Formula, "Test" Item',
          units: 100,
          volumeCbm: 1,
          grossWeightKg: 50,
          fobValueMajor: 10000,
        },
        {
          id: 'a2',
          skuCode: 'AIR-HEAVY',
          description: 'Dense Metal Part',
          units: 50,
          volumeCbm: 0.2,
          grossWeightKg: 400,
          fobValueMajor: 20000,
        },
      ],
      basis: 'by_hybrid_chargeable',
      transportMode: 'AIR',
      currency: 'USD',
      totalBilledMinor: 300000,
      totalAuditedPayableMinor: 250000,
    })
    expect(airHybrid.isZeroDriftBalanced).toBe(true)
    expect(airHybrid.sumAllocatedAuditedMinor).toBe(250000)
    // AIR volumetric: 1 CBM * 166.67 = 166.67 > 50 KG -> basisMetric = 166.67
    expect(airHybrid.rows[0]!.basisMetric).toBeCloseTo(166.67, 1)

    const expressHybrid = allocateFreightAcrossSkus({
      skus: [{ id: 'e1', skuCode: 'EXP-1', description: 'Sample', units: 10, volumeCbm: 0, grossWeightKg: 0, fobValueMajor: 0 } satisfies SkuCostInput],
      basis: 'by_hybrid_chargeable',
      transportMode: 'EXPRESS',
      currency: 'CNY',
      totalBilledMinor: 10000,
      totalAuditedPayableMinor: 8000,
    })
    expect(expressHybrid.fallbackUsed).toBe(true)
    expect(expressHybrid.sumAllocatedAuditedMinor).toBe(8000)

    const csvZh = serializeSkuAllocationToCsv(airHybrid, 'zh')
    expect(csvZh.startsWith('\uFEFF提单/参考号,分摊基准,SKU 编码')).toBe(true)
    expect(csvZh).toContain("'=HYPERLINK")
    expect(csvZh).not.toMatch(/,=HYPERLINK/)

    const csvEn = serializeSkuAllocationToCsv(byCbm, 'en')
    expect(csvEn.startsWith('\uFEFFShipment Ref,Allocation Basis,SKU Code')).toBe(true)
    expect(csvEn).toContain('VALVE-CI-200')

    // Bilingual SSR rendering of SkuAllocationPanel
    for (const locale of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(
        <SkuAllocationPanel locale={locale} report={report} shipment={demo2.shipment} />,
      )
      expect(html).toContain(locale === 'zh' ? '零尾差平衡 ✓' : 'Zero-Drift Balanced ✓')
      expect(html).toContain(locale === 'zh' ? '导出 SKU 分摊 CSV' : 'Export SKU CSV')
      expect(html).toContain('VALVE-CI-200')
      expect(html).toContain('FOAM-INS-40')
      expect(html).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })

  it('emits balanced ERP GL CSV & Treasury Wire Instruction via CLI audit and verifies SHA-256 stamps offline against .json & .flvault', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'freightlint-phase37-'))
    try {
      // 1) Single-bill CLI: --gl-out (IFRS_GAAP) + --payment-out (.md)
      const singleXlsx = join(tempDir, 'single.xlsx')
      const singleGlCsv = join(tempDir, 'single-gl.csv')
      const singlePayMd = join(tempDir, 'single-pay.md')
      await writeFile(singleXlsx, Buffer.from(await (await buildSampleDualCurrencyXlsxBlob()).arrayBuffer()))

      const singleRes = await runCli([
        'audit',
        singleXlsx,
        '--port',
        'CNNGB',
        '--fx',
        'USD=7.15',
        '--gl-out',
        singleGlCsv,
        '--gl-standard',
        'IFRS_GAAP',
        '--payment-out',
        singlePayMd,
        '--wire-fee',
        '180',
        '--format',
        'json',
      ])
      expect(singleRes.exitCode).toBe(0)
      const singleJson = JSON.parse(singleRes.stdout)
      expect(singleJson.glVoucherFile).toBe(singleGlCsv)
      expect(singleJson.paymentInstructionFile).toBe(singlePayMd)

      const glText = await readFile(singleGlCsv, 'utf8')
      expect(glText.startsWith('\uFEFF')).toBe(true)
      expect(glText).toContain('6110')
      expect(glText).toContain('2010')

      const payText = await readFile(singlePayMd, 'utf8')
      expect(payText).toContain('TREASURY MULTI-CURRENCY WIRE PAYMENT AUTHORIZATION')
      expect(payText).toContain('SHA-256')

      // 2) Monthly SOA CLI: --soa --gl-out (CAS_CN) + --payment-out (.json)
      const soaXlsx = join(tempDir, 'soa.xlsx')
      const soaGlCsv = join(tempDir, 'soa-gl.csv')
      const soaPayJson = join(tempDir, 'soa-pay.json')
      await writeFile(soaXlsx, Buffer.from(await (await buildSampleSoaXlsxBlob()).arrayBuffer()))

      const soaRes = await runCli([
        'audit',
        soaXlsx,
        '--soa',
        '--lang',
        'zh',
        '--gl-out',
        soaGlCsv,
        '--gl-standard',
        'CAS_CN',
        '--payment-out',
        soaPayJson,
      ])
      expect(soaRes.exitCode).toBe(0)
      expect(soaRes.stdout).toContain('Wrote ERP GL voucher (CAS_CN)')
      expect(soaRes.stdout).toContain('Wrote treasury payment instruction')
      const soaGlText = await readFile(soaGlCsv, 'utf8')
      expect(soaGlText).toContain('2202.01')
      const soaPayParsed = JSON.parse(await readFile(soaPayJson, 'utf8'))
      expect(soaPayParsed.scope).toBe('soa')

      // 3) CLI `verify` subcommand against plaintext backup JSON AND AES-256-GCM .flvault
      const demo2 = DEMO_SCENARIOS[1]!
      const demoReport = runFreightAudit({
        shipment: demo2.shipment,
        billItems: demo2.billItems,
        quoteItems: demo2.quoteItems,
      })
      const record = createLedgerRecord({
        shipment: demo2.shipment,
        billItems: demo2.billItems,
        quoteItems: demo2.quoteItems,
        report: demoReport,
      })
      const validShortCode = computeRecordClaimStamp(record)
      const backupPayload = JSON.stringify({
        schema: 'freightlint-workspace-backup',
        version: 1,
        ledgerRecords: [record],
        customPolicies: [],
      })

      const plainFile = join(tempDir, 'backup.json')
      await writeFile(plainFile, backupPayload, 'utf8')

      const verifyPlain = await runCli(['verify', plainFile, '--code', validShortCode])
      expect(verifyPlain.exitCode).toBe(0)
      expect(verifyPlain.stdout).toContain('[VERIFIED]')
      expect(verifyPlain.stdout).toContain(demo2.shipment.shipmentRef!)

      // Encrypted .flvault round-trip via CLI verify
      const vaultEnvelope = await encryptVaultPayload(backupPayload, 'AuditPass#2026', {
        iterations: 15_000,
      })
      const vaultFile = join(tempDir, 'workspace.flvault')
      await writeFile(vaultFile, JSON.stringify(vaultEnvelope), 'utf8')

      // Missing passphrase -> exitCode 2
      const missingPass = await runCli(['verify', vaultFile, '--code', validShortCode])
      expect(missingPass.exitCode).toBe(2)

      // Wrong passphrase -> exitCode 1
      const wrongPass = await runCli([
        'verify',
        vaultFile,
        '--code',
        validShortCode,
        '--passphrase',
        'WrongSecret999',
      ])
      expect(wrongPass.exitCode).toBe(1)
      expect(wrongPass.stderr).toContain('Vault decryption failed')

      // Correct passphrase + JSON output -> exitCode 0 & matched === true
      const verifyVault = await runCli([
        'verify',
        vaultFile,
        '--code',
        validShortCode,
        '--passphrase',
        'AuditPass#2026',
        '--format',
        'json',
      ])
      expect(verifyVault.exitCode).toBe(0)
      const verifyVaultJson = JSON.parse(verifyVault.stdout)
      expect(verifyVaultJson.sourceKind).toBe('encrypted_vault')
      expect(verifyVaultJson.result.matched).toBe(true)

      // Tampered/unmatched code -> exitCode 1
      const notMatched = await runCli(['verify', plainFile, '--code', 'DEAD-BEEF-0000-1111'])
      expect(notMatched.exitCode).toBe(1)
      expect(notMatched.stdout).toContain('[NOT MATCHED]')
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  })
})
