# Contributing to FreightLint

Thank you for helping make international freight billing transparent, auditable, and fair.  
FreightLint cleanly separates **open-source domain rule packs (`src/rules/*.json`)** from **deterministic engine code (`src/domain/`)**, so both international trade practitioners (no coding required!) and TypeScript engineers can contribute with fast automated CI feedback.

---

## 1. Contributing Open-Source Rules (1-File JSON PRs — No React/TS Needed)

Every Pull Request is automatically validated by `.github/workflows/pr-check.yml` using `npm run validate:rules` (powered by the headless `freightlint validate-rules` CLI) and `tests/rulesPack.test.ts`.

### A. Add Charge Aliases, Equipment Charges, or Conflict Groups (`src/rules/charge-taxonomy.json`)
Add regional abbreviations or Chinese/English aliases to an existing charge's `aliases` array, or add a new canonical entry:

```json
{
  "id": "example_fee",
  "stage": "origin_local",
  "nameZh": "示例费用",
  "nameEn": "Example Charge",
  "expectedUnitFcl": "per_bl",
  "expectedUnitLcl": "per_bl",
  "aliases": ["EXAMPLE FEE", "示例费"]
}
```

- **ASCII boundary discipline**: Pure-ASCII aliases use word boundaries and longest-match-first sorting, preventing false hits like `DTHC` matching `THC` or `DROP OFF` matching `OF`.
- **Update `updatedAt`** (`YYYY-MM-DD`) when submitting substantive updates so the rule freshness guard reflects the latest verification date.

### B. Add or Update Port Benchmarks (`src/rules/port-benchmarks.json`)
- Use standard 5-character **UN/LOCODE** keys (e.g., `CNNGB`, `VNSGN`, `USLAX`, `NLRTM`, `AUMEL`).
- Set `"role": "origin"` (default) for export origin local charges (FOB/FCA/EXW seller benchmarks), or `"role": "destination"` for import destination port benchmarks (DTHC / PierPass / Chassis / Import Customs, audited on the buyer side in R6).
- Supported equipment buckets: `20GP`, `40GP` (optional), `40HQ`, `40RF` (optional reefer), and `LCL`.
- Every charge key must match an existing `id` in `charge-taxonomy.json` and satisfy `0 <= min <= typical <= max`.

### C. Add Carrier D&D Templates or 2027+ Port Holiday Presets (`src/rules/dd-tariffs.json`)
- **Holiday presets**: Add annual port holiday lists using `<REGION>_PORT_<YYYY>` naming (e.g., `US_PORT_2027`, `NL_PORT_2027`). All dates must be strict `YYYY-MM-DD` strings. The D&D engine automatically merges matching 2026 + 2027 companion holiday presets for cross-year shipments.
- **D&D templates**: Keep `"isReferenceTemplate": true`, support `20GP` / `40GP` / `40HQ` / `40RF` container types, ensure ascending positive tier ranges (`fromDay <= toDay`, final tier `"toDay": null`), and reference a valid `holidayPresetId`.

---

## 2. Contributing Code & Deterministic Audit Rules

### Core Engineering Invariants (Strictly Enforced)
1. **100% Local-First & Zero-Server Privacy**: Never introduce telemetry, analytics, cloud APIs, or silent external network calls. All file parsing, auditing, SHA-256 digesting, and IndexedDB storage must remain strictly local.
2. **Exact Fixed-Point Financial Math**: Always use `src/domain/primitives/money.ts` (`BigInt` fixed-point minor units with `HALF_UP` rounding). Never use IEEE-754 floating-point arithmetic for monetary totals or FX conversions.
3. **DST-Immune UTC Calendar Math**: Always use `src/domain/primitives/isoDate.ts` pure UTC epoch-day helpers. Never use local-timezone `new Date(y, m, d)` arithmetic for D&D free-time or US FMC 30-day statutory windows.
4. **Zero-DOM Domain Layer**: `src/domain/` and `src/rules/` must stay 100% DOM-free so they run identically in the browser SPA, PWA, Vitest, and the Node.js `freightlint` CLI.

### Adding a New Pluggable Audit Rule (`src/domain/audit/rules/`)
Implement `AuditRule` from `src/domain/audit/types.ts`:

```ts
export interface AuditRule {
  readonly id: string
  readonly category: AuditCategory
  evaluate(ctx: AuditContext, rules: RulesPack): AuditFinding[]
}
```

1. Add your pure rule module under `src/domain/audit/rules/` with complete bilingual (`titleZh`/`detailZh` and `titleEn`/`detailEn`) copy.
2. Register the rule in `DEFAULT_AUDIT_RULES` in `src/domain/audit/auditPipeline.ts`.
3. Add unit tests covering positive detections, clean pass cases, credit/reversal lines (must never false-positive on negative adjustments), and boundary edge cases.

---

## 3. Local Verification Checklist Before Opening a PR

Run the exact same gates enforced by GitHub Actions CI:

```bash
npm run typecheck       # Strict TypeScript (0 errors)
npm run test:coverage   # Full Vitest + React UI + CLI suite (domain >= 97% stmts / 100% funcs)
npm run build:cli       # Bundle headless CLI to dist-cli/freightlint.mjs
npm run validate:rules  # Validate all 4 built-in rule packs & freshness
npm run build           # Production Vite static SPA bundle
```

> **Privacy Reminder**: Never commit real customer invoices, confidential contract rate sheets, or unredacted B/L numbers in issues, fixtures, or PRs. Use anonymized synthetic sample data instead.
