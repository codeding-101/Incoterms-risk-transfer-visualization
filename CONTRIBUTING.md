# Contributing to FreightLint

Thank you for helping make international freight billing more transparent!  
FreightLint separates **domain rules data (`src/rules/*.json`)** from **engine code (`src/domain/`)**, so both international trade practitioners (no coding required!) and developers can contribute cleanly.

---

## 1. Contributing Open-Source Rules (1-File JSON PRs)

All rule JSON files are automatically validated for schema and referential integrity by `tests/rulesPack.test.ts`.

### A. Add a Charge Alias or Conflict Group (`src/rules/charge-taxonomy.json`)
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
> **Note on ASCII acronyms**: The normalizer uses ASCII word boundaries for pure-ASCII aliases and checks longer aliases first, preventing false matches like `DTHC` matching `THC` or `DROP OFF` matching `OF`.

### B. Add or Update Port Local Benchmarks (`src/rules/port-benchmarks.json`)
- Use standard UN/LOCODE port keys (e.g. `CNSHA`, `CNSZX`, `VNSGN`, `MYPKG`).
- Every charge key inside `20GP`, `40HQ`, or `LCL` **must** match a valid `id` in `charge-taxonomy.json`, and must satisfy `min <= typical <= max`.

### C. Add a Carrier / Port D&D Reference Template (`src/rules/dd-tariffs.json`)
- Keep `"isReferenceTemplate": true`.
- Ensure tier ranges are positive and ascending (`fromDay <= toDay`, last tier uses `"toDay": null` for open-ended days).
- If referencing `holidayPresetId`, make sure the key exists in `holidayPresets` with strictly valid `YYYY-MM-DD` dates.

---

## 2. Adding a New Pluggable Audit Rule (`src/domain/audit/rules/`)

Every audit check implements the pure `AuditRule` interface in `src/domain/audit/types.ts`:

```ts
export interface AuditRule {
  readonly id: string
  readonly category: AuditCategory
  evaluate(ctx: AuditContext, rules: RulesPack): AuditFinding[]
}
```

Steps to add a new rule (e.g., LCL volumetric weight / W/M ratio check):
1. Create a pure function file under `src/domain/audit/rules/myNewRule.ts` (zero DOM/React imports; use `money.ts` fixed-point helpers only — **never native floating-point currency math**).
2. Provide both Chinese (`titleZh` / `detailZh`) and English (`titleEn` / `detailEn`) explanations.
3. Register the rule in `DEFAULT_AUDIT_RULES` inside `src/domain/audit/auditPipeline.ts`.
4. Add unit tests covering positive hits, clean pass cases, and boundary edge cases under `tests/`.

---

## 3. Local Verification Checklist Before Opening a PR

Run all checks locally and make sure everything passes with zero errors:

```bash
npm run typecheck
npm run test
npm run build
```

All PRs targeting `main` must keep zero external data uploads in browser runtime (strict Local-First guarantee).
