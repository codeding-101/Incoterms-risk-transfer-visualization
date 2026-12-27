## Summary
<!-- Briefly describe what this PR adds or fixes. -->

## Change Category
- [ ] Open-source Rule Pack JSON (`src/rules/*.json` — taxonomy, port benchmarks, D&D tariffs, Incoterms)
- [ ] Deterministic Audit Rule / Domain Engine (`src/domain/`)
- [ ] Local Importer / Exporter (`src/importers/`, `src/exporters/`)
- [ ] Headless CLI (`src/cli/`)
- [ ] Workbench UI / i18n (`src/ui/`)
- [ ] Docs / CI / Community Governance

## Verification Checklist
- [ ] `npm run typecheck` passes with 0 errors
- [ ] `npm run test` passes (and new behavior is covered by unit/regression tests)
- [ ] `npm run validate:rules` passes for all 4 built-in rule packs
- [ ] `npm run build` succeeds cleanly

## Privacy & Determinism Guardrails
- [ ] Zero telemetry / zero silent external network requests added
- [ ] All monetary calculations use `src/domain/primitives/money.ts` (`BigInt` fixed-point) and dates use `isoDate.ts` (UTC)
- [ ] No real customer invoices, confidential freight rates, or unredacted B/L numbers are included in commits or fixtures
