# Changelog

All notable releases of **FreightLint** (local-first open-source international freight bill auditor & D&D verifier).

## [3.0.0] — 2026-12-27 (Milestone Release)

### Open-Source Governance, CI Quality Gates & Release Verification (Phase 27)
- Added full open-source community governance documentation: updated [CONTRIBUTING.md](CONTRIBUTING.md), added [SECURITY.md](SECURITY.md) detailing FreightLint's zero-server privacy invariants and disclosure process, plus `.github/PULL_REQUEST_TEMPLATE.md` and structured `.github/ISSUE_TEMPLATE/` forms (port tariff updates, D&D templates / 2027+ holidays, rule false-positive reports).
- Added `.github/workflows/pr-check.yml` enforcing strict TypeScript typecheck, full Vitest coverage suite, `esbuild` CLI bundling, `freightlint validate-rules` schema & freshness validation, production SPA build, and zero-tracker smoke verification on every PR.
- Added zero-dependency `scripts/smoke-release.mjs` (`npm run smoke:release`) verifying built static assets, service worker cache version sync, bundle size guardrail, zero telemetry/tracker URLs, local HTTP static serving, and real compiled CLI end-to-end execution.

### Highlights Included Since `v2.5.0`
- **v2.10.0 (Phase 26) — Headless Local CLI Engine**: Zero-new-dependency `freightlint` CLI (`dist-cli/freightlint.mjs` bundled in ~10ms via `esbuild`) supporting `audit`, `dd`, and `validate-rules` in `table` / `json` / `md` formats with ESLint exit codes (`0 / 1 / 2`) for ERP and batch script automation.
- **v2.9.0 (Phase 25) — Header-Fingerprint Auto-Preset Recall, Multi-Sheet/Multi-File Import & Batch FMC Scan**: Automatic forwarder column preset recall (`>= 80%` header fingerprint similarity), multi-sheet `.xlsx` merge and multi-file Monthly SOA drop-in, plus per-container US FMC `46 CFR § 541.7(a)` 30-day statutory clock scanning across multi-container D&D batches.
- **v2.8.0 (Phase 24) — Invoice Revision Diff (`v1 → v2`) & Offline FIPS 180-4 SHA-256 Digest**: Line-by-line bait-and-switch detector catching stealth price/FX hikes and newly injected fees on revised invoices, paired with deterministic offline `SHA-256` evidence stamps printed on all three A4 dispute letters.
- **v2.7.0 (Phase 23) — Per-Finding Auditor Resolution & Realized Credit Note Recovery Ledger**: Per-finding `Dispute / Waive / Pending Evidence` workflow with Approved Variances Memo on A4 letters, plus realized Credit Note recovery tracking (`actualRecoveredMinor`, `creditNoteRef`, forwarder recovery rate %) in IndexedDB ledger & analytics XLSX exports.
- **v2.6.0 (Phase 22) — 2027 Global Rule Packs, Destination Import Benchmarks & Rule R15**: Complete 2027 companion holiday calendars for 8 port countries, 6 Western/APAC destination import port benchmarks (`USLAX`, `USNYC`, `NLRTM`, `DEHAM`, `GBFXT`, `AUMEL`), `40RF` reefer D&D templates, Rule **R15** (dry-cargo reefer surcharge blocker, ISO 6346 check digit verification, mixed-container over-count & SOA cross-B/L duplicate container detection), and ETD contract-validity + destination-lane R4 matching.

## [2.0.0 – 2.5.0] — 2026-12-26
- US FMC `46 CFR Part 541` statutory D&D compliance engine & printable A4 D&D Waiver Letter (`v2.5.0`)
- Printable A4 Monthly SOA Claim Letter & dual-currency split-column / 2-row ERP header importer (`v2.4.0`)
- Credit-reversal anti-false-positive hardening, R4 `All-In` equivalence & rule-pack freshness guard (`v2.3.0`)
- Swiss financial monochrome UI overhaul, EU ETS/FuelEU R12 carbon checks, batch Quick-Fix, carton packing calculator, R14 enterprise custom policies, R13 VAT firewall, Quote Comparator, and Monthly SOA Workbench (`v1.0.0 – v2.2.0`).
