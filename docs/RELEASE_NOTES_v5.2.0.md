# FreightLint v5.2.0 Release Notes — Lean Architecture & LTS Edition

**FreightLint v5.2.0** completes the planned `v5.1 → v5.2` refinement arc under our **"small, sharp, zero-bloat"** engineering covenant. Following this release, FreightLint enters **Long-Term Support (LTS)** maintenance mode (annual holiday JSON updates + real-world dirty-bill bug fixes only; zero feature creep).

## Highlights

### 1. First-Screen UX De-Cluttering (`v5.1.0` + `v5.2.0`)
- **Single-row DemoBar** on `1280×720` laptop displays (4 flagship pills + inline `More` selector for the remaining 4 specialized scenarios).
- **Progressive disclosure on Shipment Context**: 1 compact core row by default + collapsible `More Params` drawer, reclaiming ~190px above the fold while keeping R7 volumetric calculators and FX guardrails always visible.
- **Swiss-monochrome 3-step empty-bill onboarding card** for first-time visitors.

### 2. Real-World Dirty-Bill Importer Hardening
- Full-width Chinese ERP & WeChat text normalization (`￥１，１５０．００`, `（２５０．００）`, `２×４０＇ＨＱ`).
- Embedded per-row currency detection in headerless and no-currency-column sheets (`USD 2,400.00`, `€70.00`).
- Multi-section currency subtotal suppression (`Total USD`, `Sub-Total (CNY)`, `RMB Subtotal`, `税费小计`, `应付总计`) without dropping real charge lines.
- Expanded letterhead auto-extraction (`40'RF` reefer, `3*40'GP`, `SMGS` Rail, `DHL/FedEx/UPS` Express) and PDF pagination/print-timestamp footer stripping prior to column snapping.

### 3. Internal Architecture Diet & Bundle Reduction (`-29.3%`)
- Refactored all 4 oversized UI files below `500` LOC each (`App.tsx` `1,427 → ~480`, `SettingsAndExtensionsModal.tsx` `1,279 → 262`, `BillEditorTable.tsx` `1,036 → 456`, `LedgerView.tsx` `918 → 350`) with clean custom hooks and focused tab/row subcomponents.
- Lazy-loaded non-default demo scenarios, optional drawers (`CustomsValuation`, `SkuAllocation`, `CargoPacking`, `ThreeWayReconcile`, `RevisionDiff`), and secondary modals — shrinking the initial SPA bundle from **`403.29 kB` (gzip `125.17 kB`)** down to **`< 285 kB` (gzip `< 91 kB`)**.

### 4. Open-Source Finishing Touch
- Streamlined `README.md` into a high-clarity landing page; moved detailed manuals into `docs/RULES.md` and `docs/CLI.md`.
- Added ready-to-run sanitized CSV trial fixtures in `examples/sample-debit-note.csv` and `examples/sample-dd-batch.csv` for instant drag-and-drop or CLI evaluation.

## Verification Gates
- `tsc --noEmit`: 0 errors
- Vitest full regression suite: **56 test files / 222+ tests 100% PASS** (`src/domain/` **97.78% Stmts / 100% Funcs**, zero DOM/UI/Storage imports enforced statically)
- Headless CLI `validate-rules`, `doctor`, and `smoke:release` (zero trackers, HTTP 200 static serve, compiled CLI): **PASS**
