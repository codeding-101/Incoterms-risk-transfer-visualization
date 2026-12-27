import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEMO_SCENARIOS } from '@/demos/scenarios'
import { runFreightAudit } from '@/domain/audit/auditPipeline'
import {
  decryptVaultPayload,
  encryptVaultPayload,
  isEncryptedVaultJson,
} from '@/domain/primitives/encryptedVault'
import {
  normalizeEvidenceShortCode,
  verifyEvidenceCodeOffline,
} from '@/domain/primitives/evidenceVerifier'
import { DEFAULT_RULES_PACK } from '@/rules'
import { createLedgerRecord, saveLedgerRecord } from '@/storage/auditLedger'
import {
  exportEncryptedWorkspaceVault,
  restoreWorkspaceBackupOrVault,
} from '@/storage/workspaceBackup'
import { FormalClaimLetterView } from '@/ui/components/FormalClaimLetterView'
import { SettingsAndExtensionsModal } from '@/ui/components/SettingsAndExtensionsModal'

describe('Phase 32: AES-256-GCM Encrypted Workspace Vault (.flvault) & Offline SHA-256 Verifier', () => {
  it('encrypts, authenticates, and decrypts .flvault payloads via Web Crypto PBKDF2-SHA256 + AES-256-GCM and rejects wrong passphrases or tampered bytes', async () => {
    const secretPayload = JSON.stringify({
      confidentialBl: 'COSU-SECRET-998877',
      contractRateUsd: 1680,
      note: '严禁外泄的年度合约运价',
    })

    const envelope = await encryptVaultPayload(secretPayload, 'FreightLint#2026!', {
      iterations: 10_000,
    })
    const serialized = JSON.stringify(envelope)

    expect(isEncryptedVaultJson(serialized)).toBe(true)
    expect(isEncryptedVaultJson(secretPayload)).toBe(false)
    expect(isEncryptedVaultJson('not-json')).toBe(false)
    // Ciphertext must not leak plaintext confidential tokens
    expect(serialized).not.toContain('COSU-SECRET-998877')
    expect(serialized).not.toContain('1680')
    expect(envelope.plaintextDigestShort).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/)

    // Valid passphrase decrypts cleanly
    const decrypted = await decryptVaultPayload(serialized, 'FreightLint#2026!')
    expect(decrypted).toBe(secretPayload)

    // Wrong passphrase rejected cleanly
    await expect(decryptVaultPayload(serialized, 'WrongPass999')).rejects.toThrow(
      /Incorrect passphrase or tampered/,
    )

    // Tampered ciphertext rejected by AES-GCM auth tag
    const tampered = {
      ...envelope,
      ciphertextB64:
        (envelope.ciphertextB64[0] === 'A' ? 'B' : 'A') + envelope.ciphertextB64.slice(1),
    }
    await expect(decryptVaultPayload(tampered, 'FreightLint#2026!')).rejects.toThrow(
      /Incorrect passphrase or tampered/,
    )

    // Guardrails on weak passphrase, bounds & empty decryption passphrase
    await expect(encryptVaultPayload('abc', '12345')).rejects.toThrow(/at least 6/)
    await expect(
      encryptVaultPayload('abc', 'validpass', { iterations: 100 }),
    ).rejects.toThrow(/out of safe bounds/)
    await expect(decryptVaultPayload(serialized, '')).rejects.toThrow(/required/)
    await expect(
      decryptVaultPayload(JSON.stringify({ schema: 'bad' }), 'validpass'),
    ).rejects.toThrow(/Invalid or unsupported/)

    // Full workspace backup -> encrypted .flvault -> restore round-trip
    const demo = DEMO_SCENARIOS[1]!
    const report = runFreightAudit({
      shipment: demo.shipment,
      billItems: demo.billItems,
      quoteItems: demo.quoteItems,
    })
    await saveLedgerRecord(
      createLedgerRecord({
        shipment: demo.shipment,
        billItems: demo.billItems,
        quoteItems: demo.quoteItems,
        report,
      }),
    )

    const { envelope: wsEnv } = await exportEncryptedWorkspaceVault({}, 'VaultKey#2026', {
      iterations: 10_000,
    })
    const restored = await restoreWorkspaceBackupOrVault(JSON.stringify(wsEnv), 'VaultKey#2026')
    expect(restored.wasEncrypted).toBe(true)
    expect(restored.ledgerCount).toBeGreaterThanOrEqual(1)
  })

  it('offline-verifies printed A4 Claim Letter SHA-256 stamp bit-for-bit, detects tampering & renders Settings modal cleanly', () => {
    const demo = DEMO_SCENARIOS[1]!
    const report = runFreightAudit({
      shipment: demo.shipment,
      billItems: demo.billItems,
      quoteItems: demo.quoteItems,
    })

    // Render real FormalClaimLetterView and extract the exact printed SHA-256 footer code
    const letterHtml = renderToStaticMarkup(
      <FormalClaimLetterView
        shipment={demo.shipment}
        billItems={demo.billItems}
        report={report}
        includeDD={false}
        language="zh"
        companyName="Test Exporter Ltd."
        contactName="Finance"
      />,
    )
    const stampMatch = letterHtml.match(/SHA-256:\s*([0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4})/)
    expect(stampMatch).not.toBeNull()
    const printedCode = stampMatch![1]!

    // Normalizer handles lowercase, prefix, and stripped dashes
    const norm = normalizeEvidenceShortCode(`sha-256: ${printedCode.toLowerCase().replace(/-/g, '')}`)
    expect(norm.validFormat).toBe(true)
    expect(norm.normalizedCode).toBe(printedCode)
    expect(normalizeEvidenceShortCode('1234').validFormat).toBe(false)

    const archived = createLedgerRecord({
      shipment: demo.shipment,
      billItems: demo.billItems,
      quoteItems: demo.quoteItems,
      report,
    })

    // Exact bit-for-bit offline match
    const verified = verifyEvidenceCodeOffline(`SHA-256: ${printedCode}`, [archived])
    expect(verified.validFormat).toBe(true)
    expect(verified.matched).toBe(true)
    expect(verified.match?.matchKind).toBe('single_bill_claim')
    expect(verified.match?.shipmentRef).toBe(demo.shipment.shipmentRef)

    // Tampered line item (altered by CNY 1) fails verification cleanly
    const tamperedRecord = {
      ...archived,
      billItems: archived.billItems.map((b, i) =>
        i === 0 ? { ...b, unitPrice: b.unitPrice + 1, billedAmount: b.billedAmount + 3 } : b,
      ),
    }
    const tamperedVerify = verifyEvidenceCodeOffline(printedCode, [tamperedRecord])
    expect(tamperedVerify.validFormat).toBe(true)
    expect(tamperedVerify.matched).toBe(false)

    // CFO executive report code verification
    const cfoVerify = verifyEvidenceCodeOffline('AAAA-BBBB-CCCC-DDDD', [archived], {
      cfoReportShortCode: 'AAAA-BBBB-CCCC-DDDD',
    })
    expect(cfoVerify.matched).toBe(true)
    expect(cfoVerify.match?.matchKind).toBe('cfo_executive_report')

    // Invalid format handled safely
    const badFormat = verifyEvidenceCodeOffline('SHORT', [archived])
    expect(badFormat.validFormat).toBe(false)
    expect(badFormat.matched).toBe(false)

    // Bilingual SSR rendering of SettingsAndExtensionsModal (vault + verifier UI)
    const NOOP = () => {}
    for (const locale of ['zh', 'en'] as const) {
      const modalHtml = renderToStaticMarkup(
        <SettingsAndExtensionsModal
          locale={locale}
          activeRulesPack={DEFAULT_RULES_PACK}
          customOverrides={{}}
          shipment={demo.shipment}
          onApplyRuleOverride={NOOP}
          onResetRuleOverride={NOOP}
          onApplyAiDrafts={NOOP}
          onClose={NOOP}
        />,
      )
      expect(modalHtml).toContain('AES-256-GCM')
      expect(modalHtml).toContain('FIPS 180-4')
      expect(modalHtml).not.toMatch(/割韭菜|大冤种|坑爹|杀猪盘/)
    }
  })
})
