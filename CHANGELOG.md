# Changelog

All notable releases of **FreightLint** (local-first open-source international freight bill auditor & D&D verifier).

## [5.2.0] — 2026-12-29

### Internal Architecture Diet, `<290 kB` Bundle Optimization & Open-Source LTS Polish (Phase 49)
- **4 Giant UI Files Modularized (`≤ 500` LOC each · Zero Functional Regression)**:
  - `src/App.tsx` (`1,427 → ~480` LOC): extracted `useWorkspaceGovernance`, `useLedgerController`, `useAuditSession`, `useSecondaryWorkspaces`, `useGlobalShortcutsAndDrop`, and `SharedRulesBanner`.
  - `SettingsAndExtensionsModal.tsx` (`1,279 → 262` LOC): extracted `RulePacksAndBackupTab`, `TeamShareAndVaultCards`, `OfflineEvidenceVerifierCard`, and `AiExtractorTab`.
  - `BillEditorTable.tsx` (`1,036 → 456` LOC): extracted `EmptyBillOnboarding`, `BillTableRow`, and `QuoteBaselineTable`, and lazy-loaded `RevisionDiffPanel`.
  - `LedgerView.tsx` (`918 → 350` LOC): extracted `LedgerScorecardSection` and `LedgerRecordTable`, and lazy-loaded `ExecutiveAuditReportModal`.
- **Main SPA Initial Bundle Slimmed by ~29% (`403.3 kB → <285 kB` / gzip `<91 kB`)**:
  - Split lightweight `src/demos/defaultScenario.ts` (default Demo 2 + 8-scenario metadata catalog) so the 7 non-default scenario payloads, SOA/Compare demos, D&D calculator/templates, `#fl-rules=` decoder, `TextPasteModal`, and 5 on-demand drawers (`CustomsValuationPanel`, `SkuAllocationPanel`, `CargoPackingDrawer`, `ThreeWayReconcileDrawer`, `RevisionDiffPanel`) load cleanly on demand.
- **Open-Source Finishing Touch & LTS Readiness**:
  - Streamlined `README.md` into a high-clarity landing page; extracted full references into `docs/RULES.md`, `docs/CLI.md`, and `docs/RELEASE_NOTES_v5.2.0.md`.
  - Added ready-to-run sanitized CSV trial fixtures in `examples/sample-debit-note.csv` and `examples/sample-dd-batch.csv` verified end-to-end by `tests/phase49ArchitectureDietAndExamples.test.tsx`.
- **Institutional UI Typography & Daily Operator UX Ergonomics (Phase 50)**:
  - Refined institutional CJK/Latin typography (`13px–14px` dense tables/findings, `26px` baseline-aligned KPI figures, signal-first `R1–R20` inspector strip, sticky header + live `<tfoot>` totals bar).
  - Added debounced local draft recovery (`WorkspaceDraftBanner`), persistent locale preference, `Ctrl/⌘+S` (Save to Ledger), `Alt+E` (Dispute Export), `Ctrl/⌘+Enter` in `TextPasteModal`, backdrop click-to-close on modals, Excel-like numeric auto-select & `Enter`-to-append rows, inline bill search + empty-filter reset, 1-click clone-bill-as-quote onboarding, bidirectional selected-row finding floating (`仅看该行`), and 1-click single-finding WeChat/email dispute copy (`tests/phase50UxErgonomics.test.tsx`).

## [5.1.0] — 2026-12-29

### UX De-Cluttering & Real-World Dirty-Bill Import Hardening (Phase 48)
- **Progressive Disclosure on First Screen (`DemoBar.tsx` & `ShipmentContextPanel.tsx`)**:
  - Streamlined `DemoBar` into 4 high-frequency flagship scenario pills + an inline `更多场景` (`More`) selector for the remaining 4 specialized scenarios so the bar stays single-row on `1280px` laptop screens.
  - Refactored `ShipmentContextPanel` into a crisp 1-row core strip (Incoterm, Role, Mode/Size, Qty/BL, Origin Port, Settlement & USD FX) plus a slim utility bar with inline summary chips and a collapsible `更多参数` (`More Params`) drawer, reclaiming ~190px of vertical above-the-fold space while keeping R7 volumetric calculators and FX guardrail banners always visible.
  - Replaced the blank-bill one-liner in `BillEditorTable.tsx` with a calm Swiss-monochrome 3-step onboarding card (Import Excel/CSV/PDF · Paste Email/Chat Text · Manual Entry).
- **Real-World Dirty-Bill Importer Hardening (`textNormalize.ts`, `columnMapper.ts`, `debitNoteMetadata.ts`, `pdfImporter.ts`, `textParser.ts`)**:
  - Added full-width ASCII normalization (`￥１，１５０．００`, `（２５０．００）`, `２×４０＇ＨＱ`, full-width commas/headers) across CSV, Excel, PDF, and freeform paste parsers.
  - Upgraded `columnMapper.ts` to recognize embedded currency codes in headerless sheets, `40RF`/`45HQ`/`40'HQ`/`20'GP` billing units, and multi-section currency subtotals (`Total USD`, `Sub-Total (CNY)`, `RMB Subtotal`, `应付总计`, `税费小计`) without false-filtering genuine charge rows.
  - Upgraded `debitNoteMetadata.ts` to detect apostrophe/reefer container notations (`2x40'RF`, `3*40'GP`), Rail (`SMGS` / `中欧班列` with container counts), and Express (`DHL` / `FedEx` / `UPS` / `国际快递`).
  - Hardened `clusterPdfTextItems` in `pdfImporter.ts` to strip PDF pagination & print-timestamp footers (`Page 1 of 2`, `第 1 页 共 2 页`, `Printed on ...`) before inferring dominant X column anchors.
  - Added `tests/phase48UxDeclutterAndDirtyBillFixtures.test.tsx` with 7 dirty-bill golden fixtures (incl. GBK CSV bytes round-trip) and bilingual UI SSR regressions.

## [5.0.0] — 2026-12-29

### FreightLint v5.0 Enterprise Local-First Milestone: Offline HTML5 Executive CFO Dossier, CLI `report` & Pure-Domain Integrity Gate (Phase 47)
- **Standalone XSS-Hardened Offline HTML5 Executive CFO & Forwarder Renewal Dossier (`src/domain/analytics/executiveHtmlReportExporter.ts`)**:
  - Completes **100% 5-Workbench Offline HTML5 Dossier Parity** across Single-Bill, Monthly SOA, Quote Award, D&D/FMC, and Executive CFO Ledger Reports.
  - Synthesizes Multi-Currency Spend & Realized CN Recovery, Forwarder Renewal Grading (`PREFERRED` / `WATCHLIST` / `REBID`), `R1–R20` Rule Savings Pareto, `R16` Historical Rate-Creep Trends, Month-End Open Accruals & Aging, 3-Tier Executive Sign-Off, and FIPS `SHA-256` Seal into a single zero-dependency mobile/A4-print `.html` artifact.
  - Wired into `ExecutiveAuditReportModal.tsx` (`导出离线 HTML` / `Export HTML`) and Headless CLI **`freightlint report <backup.json|vault.flvault> [--out cfo-dossier.html] [--period YYYY-MM] [--company Name] [--passphrase P]`** (`src/cli/runner.ts`) + end-to-end verified in `scripts/smoke-release.mjs`.
- **Complete `@/domain` Public Barrel Export & Automated Pure-Domain Architecture Gate (`src/domain/index.ts` & `phase47` tests)**:
  - Exported the entire `v4.1–v5.0` deterministic domain engine (`R1–R20`, `ruleConfig`, `inputGuardrails`, `aliasLearner`, `negotiationPlaybook`, `monthEndAccrual`, `skuFreightAllocator`, `glVoucherExporter`, `ledgerTrends`, `budgetControl`, and all 4 HTML5 dossier builders) from `src/domain/index.ts`.
  - Added a static CI test scanning every `.ts` file under `src/domain/` to mechanically guarantee zero UI, browser DOM, or storage coupling across all 5.0 modules.

## [4.9.0] — 2026-12-29

### 3-Tier Dispute Negotiation Playbook & Counter-Offer Evaluator + Demo 8 Cross-Border Express + `rules-pack` Chunk Split (Phase 46)
- **3-Tier Negotiation Playbook & Counter-Offer Evaluator (`src/domain/audit/negotiationPlaybook.ts` & `NegotiationPlaybookView.tsx`)**:
  - Pure line-capped domain engine separating every audited invoice into **Mandatory Floor** (non-negotiable `error` findings), **Recommended Target** (`totalHardDisputedMinor`), and **Opening Anchor / Stretch** (`hard + advisory` market benchmarks) with zero double-counting and FIPS `SHA-256` stamp.
  - Interactive Counter-Offer Evaluator grades any forwarder Credit Note offer (`accept_excellent`, `accept_above_floor` with exact midpoint counter, `reject_below_floor` with exact floor shortfall, or `clean_bill`) and synthesizes ready-to-paste bilingual counter-offer replies inside the new **`谈判底线/还价` (`Negotiation`)** tab of `DisputeExportModal.tsx`.
- **Built-In Demo 8 (`跨境快递 DHL`, `demo-express-dhl-courier`)**: Completes 100% 5-mode scenario coverage (`FCL`, `LCL`, `AIR`, `EXPRESS`, `RAIL`) by showcasing `R7` Express `÷5000` volumetric overweight (`115kg` vs `96kg`), `R17a` `34.5%` FSC (`>30%`), `R17b` zero-duty disbursement fee blocker, `R17c` maritime THC spillover, and `R17d` Remote Area postcode verification with 1-click Quick-Fix.
- **Vite Production Chunk Optimization (`vite.config.ts`)**: Isolated static JSON rule packs (`src/rules/*.json`) into a dedicated independently cacheable `rules-pack` chunk, trimming main SPA bundle size and improving PWA cache longevity.

## [4.8.0] — 2026-12-29

### 4 Emerging Global Hub Ports & D&D Templates (AEJEA / CAVAN / MXZLO / JPTYO) + Offline HTML5 Quote Award Dossier (Phase 45)
- **Global Emerging Trade-Lane Rule Pack Expansion (`src/rules/port-benchmarks.json` & `src/rules/dd-tariffs.json`)**:
  - Added 4 major global destination import port benchmarks (**23 ports total**: 13 APAC origin + 10 global import hubs): **Dubai Jebel Ali (`AEJEA`)**, **Vancouver (`CAVAN` incl. ACI)**, **Manzanillo Mexico (`MXZLO`)**, and **Tokyo (`JPTYO` in zero-decimal `JPY` incl. AFR)** — immediately active in buyer-side `R6` benchmark auditing.
  - Added 4 matching carrier D&D templates (**16 templates total**): `AEJEA_IMPORT_40HQ_COMBINED`, `CAVAN_IMPORT_40HQ_SEPARATE`, `MXZLO_IMPORT_40HQ_COMBINED`, and `JPTYO_IMPORT_40HQ_COMBINED` (JPY), plus 8 new **2026–2027** holiday calendars (`AE_PORT`, `CA_PORT`, `MX_PORT`, `JP_PORT` — 23 holiday presets across 12 countries).
- **Standalone XSS-Hardened Offline HTML5 Quote Comparison & Bid Award Dossier (`src/domain/quote/quoteHtmlReportExporter.ts` & `QuoteCompareView.tsx`)**:
  - Pure domain generator (`buildQuoteCompareHtmlReport`) emitting a mobile- & A4-print-ready offline `.html` procurement award approval dossier with ranked bids, low-ball omission bait flags, FX markup breakdown, side-by-side canonical charge matrix, 3-tier sign-off block, and `SHA-256` seal — wired as **`导出离线 HTML`** in `QuoteCompareView.tsx`.

## [4.7.0] — 2026-12-29

### Month-End Freight Accrual & Dispute Aging Center + CLI `accrue` + Percentage / 40RF / Credit-Reversal Text Parser (Phase 44)
- **Month-End Freight Accrual & Dispute Aging Engine (`src/domain/accounting/monthEndAccrual.ts` & `MonthEndAccrualPanel.tsx`)**:
  - Pure deterministic accounting engine separating open archived shipments (`pending` / `disputing`) from settled/recovered bills by accounting period (`YYYY-MM` or `ALL`), computing exact per-currency `openAccrualPayableMinor` (conservative accrual baseline), `openDisputedReserveMinor` (contingent Credit Note reserve), and UTC aging buckets (`0–7d`, `8–30d`, `>30d`).
  - Generates strictly balanced double-entry Month-End Accrual GL Journal Lines (`CAS_CN` `6601.08 / 2202.99` and `IFRS_GAAP` `5110.90 / 2110.90`) with UTF-8 BOM, CSV formula-injection neutralization, JPY zero-decimal awareness, FIPS `SHA-256` evidence seal, and 1-click bilingual Overdue Credit Note Chase List (`buildOverdueFollowUpDigest`).
  - Integrated into `LedgerView.tsx` (`月末运费暂估与异议账龄中心`) and as Headless CLI **`freightlint accrue <backup.json|vault.flvault> [--period YYYY-MM] [--standard CAS_CN|IFRS_GAAP] [--out accrual-gl.csv] [--passphrase P]`** (`src/cli/runner.ts`) + verified in `scripts/smoke-release.mjs`.
- **Upgraded WeChat/Email Freight Paste Parser (`src/importers/textParser.ts`)**: Added native parsing for percentage-billed lines (`0.85%` marine insurance, `25%` FSC, `6%` VAT across both freeform text and Excel TSV), `40RF`/`45HQ` container units, and negative / parenthesized credit reversals (`-1150`, `(250.00)`).

## [4.6.0] — 2026-12-29

### Expanded 10-Rule ESLint Quick-Fix Engine, Built-In R18–R20 Showcase Scenario & Offline HTML5 D&D / FMC Dossier (Phase 43)
- **Expanded Deterministic Quick-Fix Engine (`src/domain/audit/quickFix.ts`)**:
  - Extended 1-click & atomic batch remediation (`applyAllQuickFixes`) from `R1/R2/R3/R5` to 10 deterministic rule families by adding zero-ambiguity hard-error fixes for: `R12` (remove wrong-lane filings/EU ETS/ORC), `R15` (remove dry-cargo reefer fees & fix mixed-container over-billed quantities), `R17` (remove maritime surcharges on Rail & Express zero-duty disbursement fees), `R18` (remove unauthorized late-payment penalties), `R19` (remove stacked `EBS` double fuel-dip), and `R20` (remove non-`US_WEST` `PierPass` & non-FCL `Drop-Off/Chassis`) — all fully reversible via `Undo Fix`.
  - Fixed `R1_ARITHMETIC`, `Quick-Fix`, and `BillEditorTable` so `percentage`-billed lines (e.g., marine insurance `0.85%`, air/express FSC `25%`, freight VAT `6%`) never falsely trigger `unitPrice × quantity ≠ billedAmount` or overwrite premium amounts while still validating FX settlement conversion (`R1_SETTLE_*`).
  - Added forward-compatible `mergeTaxonomyWithDefaults` (`src/domain/normalizer/aliasLearner.ts`) so returning users with saved `localStorage` custom taxonomy overrides (e.g., from `Map Alias`) automatically inherit newly shipped built-in charges (`trucking_waiting`) and aliases (`DROP-OFF`) on upgrade without losing custom learned aliases.
- **Built-In Demo 7 (`欧线附加费/拖查验`, `src/demos/scenarios.ts`)**: Added a 7th realistic one-click audit scenario (`SHA-RTM-20260822`, Shanghai → Rotterdam `2×40HQ` CIF) showcasing `R18` late-payment penalty, `R19` (`BAF+EBS` double fuel-dip, `52.8%` surcharge distortion, `0.85%` marine insurance markup), and `R20` (non-`US_WEST` `PierPass`, elevated drop-off, high customs exam receipt gate, and trucking waiting time) with instant batch Quick-Fix remediation.
- **Standalone XSS-Hardened Offline HTML5 D&D & FMC 46 CFR Part 541 Dossier (`src/domain/dd/ddHtmlReportExporter.ts`)**:
  - Pure domain generators (`buildSingleDDHtmlReport` & `buildBatchDDHtmlReport`) creating self-contained, mobile- & A4-print-ready offline `.html` D&D evidence reports with color-coded UTC day-by-day calendar schedules, FMC `§ 541.5`/`§ 541.7` statutory findings, ISO 6346 container checks, and `SHA-256` seals.
  - Wired into `DDClaimPrintModal.tsx` (`导出离线 HTML` / `Export Offline HTML`), Headless CLI `freightlint dd --html-out <file.html>` (`src/cli/runner.ts`), and `scripts/smoke-release.mjs`.

## [4.5.0] — 2026-12-29

### Rule R20 Trucking Drop-Off/Waiting, Customs Exam Pass-Through Receipt & LA/LB PierPass Firewall + CLI `doctor` Self-Check (Phase 42)
- **Rule `R20_TRUCKING_EXAM_AND_PORT_FEE_AUDIT` (`src/domain/audit/rules/truckingExamAndPortFeeRule.ts`) & `trucking_waiting` Taxonomy Charge (69 Canonical Charges)**:
  - **20a · US-West-Only PierPass / TMF Firewall**: Hard-blocks LA/LB-only `PierPass` / Traffic Mitigation Fees erroneously billed on non-`US_WEST` trade lanes (`100%` disputable).
  - **20b · Non-FCL Container Drop-Off / Chassis Blocker & Elevated FCL Drop-Off Guard**: Hard-blocks full-container `Drop-Off` and `Chassis` charges on `LCL` / `AIR` / `EXPRESS` shipments (`100%` disputable), and flags elevated `FCL` / `RAIL` drop-off charges exceeding the configurable cap (`$120/cntr` default).
  - **20c · Pass-Through Customs Exam / Inspection / Fumigation Receipt Gate**: Flags high-value `customs_exam_fee`, `export_inspection`, and `fumigation_fee` charges above the configurable ceiling (`$450` default) to verify official customs exam notices and terminal/CIQ receipts before payment.
  - **20d · Trucking Waiting / Layover GPS & Gate Timestamp Proof**: Prompts driver GPS logs and factory/terminal in-out gate timestamps against standard 3–4h free loading time whenever `trucking_waiting` (`压车费 / 待时费`) is billed.
  - Registered across `DEFAULT_AUDIT_RULES` and `RULE_CATALOG` (`R1–R20`, 16 configurable thresholds), Findings Inspector, KPI strip, Audit Reference Manual, Monthly SOA, Ledger Pareto, and Offline HTML5 Dossier.
- **Headless CLI `freightlint doctor [--format table|json]` (`src/cli/runner.ts` & `scripts/smoke-release.mjs`)**: Added a 5-point zero-network offline diagnostic command verifying Node WebCrypto AES-256-GCM readiness, all 4 built-in JSON rule packs, live synthetic `R1–R20` rule probe triggers (`R2`/`R5`/`R19`/`R20`), `HALF_UP` fixed-point currency + UTC DST calendar immunity, and the NIST FIPS 180-4 `SHA-256("abc")` vector — enforced automatically in `npm run smoke:release`.

## [4.4.0] — 2026-12-29

### Rule R19 Surcharge Distortion, BAF+EBS Double-Dip & Marine Insurance Guard + Monthly Freight Budget Control (Phase 41)
- **Rule `R19_SURCHARGE_AND_INSURANCE_AUDIT` (`src/domain/audit/rules/surchargeAndInsuranceRule.ts`)**:
  - **19a · Ocean Surcharge-to-Base-Freight Ratio Guard**: Alerts when stacked non-All-In ocean surcharges (`BAF`/`LSS`/`PSS`/`GRI`/`CIC`/`EBS`/`CAF`/`WRS`, excluding statutory `EU ETS`) exceed the configurable ceiling (`45%` default) of base ocean freight.
  - **19b · Simultaneous BAF + EBS Double Fuel-Dip Blocker**: Hard-blocks overlapping `BAF` + `EBS` fuel surcharges on the same non-All-In bill (100% EBS credit) with linked `relatedLineItemIds`.
  - **19c · Marine Cargo Insurance Rate Markup Guard**: Flags percentage-billed marine insurance above the configurable ICC(A) market ceiling (`0.50%` default) and computes exact premium excess.
  - Registered in `DEFAULT_AUDIT_RULES` and `RULE_CATALOG` (`R1–R19`, 14 configurable thresholds) across Single-Bill, Monthly SOA, Findings Inspector, KPI strip, Audit Reference Manual, HTML Dossier, and CLI help.
- **Monthly Freight Budget Control & Audit ROI Engine (`src/domain/analytics/budgetControl.ts` & `LedgerAnalyticsCharts.tsx`)**: Compares monthly gross invoiced spend and audited payable against a configurable local monthly freight budget (`localStorage`), spotlighting **`saved_by_audit`** months where FreightLint deductions brought over-budget invoices back under budget, plus annualized freight spend and savings run-rate projections.

## [4.3.0] — 2026-12-29

### Ledger Rule-Savings Pareto & Lane Unit-Cost Benchmarks + Standalone Offline HTML5 Audit Dossier (Phase 40)
- **Ledger Visual Intelligence Engine (`src/domain/analytics/ledgerTrends.ts` & `LedgerAnalyticsCharts.tsx`)**:
  - **R1–R18 Rule Savings Attribution Pareto**: Attributes exact disputable savings per rule (`R1–R18`) across archived IndexedDB records, ranking which audit rules protect the most freight spend (`hitCount`, `totalDisputedMinor`, `% share`) with zero third-party charting bloat.
  - **Per-Lane & Transport-Mode Normalized Unit Cost Benchmarks**: Normalizes audited payables into `/40HQ`, `/20GP`, `/CBM`, or `/KG` unit freight baselines across archived lanes, computing `min / median / max` corridors and flagging `>= +20%` outlier shipments, stamped with offline `SHA-256`.
- **Self-Contained XSS-Hardened Offline HTML5 Audit Dossier (`src/domain/audit/htmlReportExporter.ts`)**:
  - Pure domain generator (`buildSingleBillHtmlReport` & `buildSoaBatchHtmlReport`) producing mobile-friendly, `@media print` A4-ready single-file `.html` reports embedding KPIs, itemized audit status, R1–R18 findings, Treasury Multi-Currency Wire breakdown, balanced CAS/IFRS ERP GL Journal Voucher, and `SHA-256` seal — strictly HTML-escaped against XSS payloads.
  - Integrated as 1-click **`导出离线 HTML`** in `DisputeExportModal` & `SoaBatchView`, and as **`--html-out <file.html>`** across Single-Bill and `--soa` runs in the Headless CLI (`src/cli/runner.ts`) + end-to-end verified in `scripts/smoke-release.mjs`.

## [4.2.0] — 2026-12-29

### Deterministic Charge Alias Learning, Full `AuditRuleConfig` Portability & 5-Mode Quote Comparator (Phase 39)
- **Zero-JSON Charge Alias Learner (`src/domain/normalizer/aliasLearner.ts`)**: Pure immutable domain helper (`learnChargeAlias`, `listLearnedAliases`, `removeLearnedAlias`) allowing auditors to click **`归类学习` (`Map Alias`)** directly next to any `未识别科目` row in `BillEditorTable.tsx` and permanently map quirky forwarder fee names to any of the 68 canonical charges — immediately unlocking R2 duplicate detection, R3 unit checks, R4 contract matching, R6 benchmarks, and ERP GL mapping while protecting built-in aliases from deletion. Learned custom aliases are inspectable and removable inside `RuleEngineConfigPanel.tsx`.
- **Portable `AuditRuleConfig` Across Backup, `.flvault`, `#fl-rules=` Team Share Links & Headless CLI**:
  - `src/storage/workspaceBackup.ts`: Persists and restores sanitized `auditRuleConfig` (R1–R18 toggles & 12 thresholds) in plaintext JSON backups and `AES-256-GCM` `.flvault` vaults (100% backwards-compatible with prior snapshots).
  - `src/storage/shareLink.ts` & `SettingsAndExtensionsModal.tsx`: Embeds validated `auditRuleConfig`, contract rate cards, and R14 policies into zero-server `#fl-rules=gz...` share links.
  - `src/cli/runner.ts`: Added `--rule-config <file.json>` supporting both standalone config JSON and workspace backup snapshots across Single-Bill and `--soa` CLI audits.
- **5-Mode Quote Comparator (`quoteComparator.ts` & `QuoteCompareView.tsx`)**: Extended forwarder quote normalization & omission estimation from 3 modes to all 5 supported modes (`FCL`, `LCL`, `AIR`, `EXPRESS` with `1:200` volumetric factor & FSC/customs alignment, and `RAIL` with `SMGS`/`DOC` alignment & `40RF` reefer support).

## [4.1.0] — 2026-12-27

### Real-Time Reactivity Fix, Input Boundary Guardrails & R1–R18 Rule Explainability / Threshold Configurator (Phase 38)
- **Full Real-Time Calculation & State Sync (`BillEditorTable.tsx`, `ShipmentContextPanel.tsx`, `App.tsx`)**: Fixed stale `billedSettlementAmount` freezing totals and findings when users edited `billedFxRate`, `quantity`, `unitPrice`, `currency`, or `unit` on imported/pre-populated invoices; cleared stale FX & settlement amounts automatically on settlement currency switches; fixed `.toFixed(1)` mid-typing interference on FX threshold input; added `clampSafeNumber` protection so `NaN` / `Infinity` / catastrophic magnitudes never break `BigInt` calculations.
- **Deterministic Input Guardrails Engine (`src/domain/audit/inputGuardrails.ts`)**:
  - **Plausible FX Corridors**: Validates both Shipment benchmark FX and per-line invoice FX against realistic commercial ranges (e.g. `USD/CNY` `6.50–8.50`, `EUR/CNY` `7.00–9.20`, `GBP/CNY` `8.00–10.80`, plus symmetric inverse & cross-currency corridors) with instant amber/red inline alerts and 1-click benchmark reset.
  - **Unit × Quantity Semantic Conflict Alerts**: Immediately detects `per_bl`/`per_shipment` rows populated with container counts, `per_container` rows exceeding `containerCount`, and standard per-B/L charges (`DOC`/`AMS`/`ENS`/`Customs`) billed per-container, offering 1-click inline correction pills.
  - **Extreme Value Interception**: Friendly inline alerts for negative quantities, zero-value rows, credit-reversal lines (`冲红/减免行`), and extreme single-line magnitudes (`> 10M` unit / `> 100M` amount / `> 500` containers).
- **R1–R18 Rule Explainability, Toggle & Threshold Configurator (`src/domain/audit/ruleConfig.ts`, `src/storage/ruleConfig.ts`, `RuleEngineConfigPanel.tsx`)**:
  - Added full bilingual trigger logic & legal/industry citations for all 18 rules (`R1–R18`), per-rule ON/OFF toggles, and 12 live configurable thresholds (`arithmeticToleranceMinor`, `fxMarkupThresholdBps`, `fxSevereMarkupBps`, `chargeableWeightTolerancePct`, `lclDestHealthyUsdPerCbm`, `catchAllMinSharePct`, `airFscMaxPct`, `maxLogisticsVatPct`, `historicalLocalDriftPct`, `historicalMainDriftPct`, `expressFscMaxPct`, `longPerDayThresholdDays`) wired across both Single-Bill and Monthly SOA pipelines.
  - Added direct **`规则与阈值`** entry button in `FindingsInspector` (showing disabled rules clearly in the `R1–R18` matrix) and a dedicated first-class **`规则详情与阈值 (R1–R18)`** tab inside `SettingsAndExtensionsModal` linked straight to **`自定义红线 (R14)`**.

## [4.0.0] — 2026-12-27 (Major Milestone Release)

### Multi-SKU Zero-Drift Landed Cost Allocation & Headless CLI Enterprise Settlement Suite (Phase 37)
- **Multi-SKU Landed Freight Allocator (`src/domain/accounting/skuFreightAllocator.ts`)**: Allocates audited freight payables and audit savings across mixed-SKU shipments using exact `BigInt` Hamilton / Largest-Remainder integer distribution (`Sum(allocatedMinor) === auditedPayableMinor`, zero cent drift) across 4 international trade bases — **Volume (CBM)**, **Gross Weight (KG)**, **FOB Value**, and **Hybrid Chargeable Weight** (dynamically linked to Ocean `1:1000`, Air `1:167`, or Express `1:200` volumetric factors). Includes cross-basis sensitivity spread comparison, formula-safe UTF-8 BOM ERP CSV export (`serializeSkuAllocationToCsv`), and offline `SHA-256` evidence stamping.
- **Interactive Multi-SKU Allocation Drawer (`src/ui/components/SkuAllocationPanel.tsx`)**: Embedded inside `KpiSummaryStrip` (`成本/SKU分摊`) alongside the quick single-SKU guard with inline SKU editing, live 4-basis switching, zero-drift balance badge (`零尾差平衡 ✓`), and 1-click ERP CSV export.
- **Headless CLI `v4.0.0` Enterprise Settlement & Verification Commands (`src/cli/runner.ts`)**:
  - `--gl-out <file.csv>` & `--gl-standard <CAS_CN|IFRS_GAAP>`: Writes balanced double-entry ERP GL Journal Voucher CSVs directly from Single-Bill and Monthly SOA (`--soa`) CLI runs.
  - `--payment-out <file.md|json>` & `--wire-fee <amount>`: Writes Treasury Multi-Currency Wire Payment Authorizations with SWIFT fee break-even analysis and `SHA-256` digests.
  - **`freightlint verify <backup.json|vault.flvault> --code <XXXX-XXXX-XXXX-XXXX> [--passphrase <secret>]`**: Offline cryptographic verification of printed A4 Dispute Letters and CFO Executive Reports against plaintext snapshots or `AES-256-GCM` encrypted `.flvault` archives from the command line.
- **Release Smoke Upgrade (`scripts/smoke-release.mjs`)**: Extended end-to-end smoke checks to validate compiled CLI `--gl-out` UTF-8 BOM CSV and `--payment-out` `SHA-256` artifact generation alongside zero-tracker static SPA serving.

### Highlights Included in the `v3.1.0 → v4.0.0` Enterprise Wave
- **v3.9.0**: Rule `R18` (Unauthorized Late-Interest Firewall + Anti-Smurfing Split-Line Cap-Evasion + `>14d` Per-Day Advisory) & Double-Entry IAS 2 / CAS 1 ERP GL Journal Voucher CSV.
- **v3.8.0**: Treasury Multi-Currency Wire Splitter & Printable A4 Payment Authorization Slip (Single-Bill & Monthly SOA).
- **v3.7.0**: D&D Free-Time RFP Negotiation & Two-Carrier Tariff Sensitivity Simulator.
- **v3.6.0**: Three-Way Document Reconciler (Packing List / Commercial Invoice `.xlsx`/`.csv` vs. Freight Bill).
- **v3.5.0**: Web Crypto `PBKDF2-SHA256` + `AES-256-GCM` Encrypted Workspace Vault (`.flvault`) & Offline `SHA-256` Evidence Verifier.
- **v3.4.0**: Headless CLI `--out .xlsx`, `--policies`, `--mode` & OASIS SARIF 2.1.0 output.
- **v3.3.0**: 5-Mode Transport Support (`EXPRESS` & China-Europe `RAIL`) + Rule `R17` + Built-In CR Express Demo.
- **v3.2.0**: WTO Art. 8 Multi-Jurisdiction Customs Valuation & Duty-Base Reconciler (`CN` / `US` / `EU` / `UK` / `AU`).
- **v3.1.0**: Rule `R16` Historical Ledger Price-Creep Firewall & Printable A4 Quarterly CFO Spend Intelligence Report.

## [3.9.0] — 2026-12-27

### Rule R18 Billing Compliance & Anti-Smurfing Firewall + IAS 2 / CAS 1 ERP GL Accounting Voucher (Phase 36)
- **Rule `R18_BILLING_COMPLIANCE_AUDIT` (`src/domain/audit/rules/billingComplianceRule.ts`)**:
  - **18a · Unauthorized Late-Payment Interest Firewall**: Added `late_payment_interest` to `src/rules/charge-taxonomy.json` (68 canonical charges); blocks unilateral finance penalties / overdue interest (`滞纳金`/`逾期利息`) billed on disputed or unaudited invoices as hard errors (100% disputable).
  - **18b · Anti-Smurfing Split-Line Cap-Evasion Detector**: Cross-checks active R14 `MAX_LINE_TOTAL` enterprise policies across split lines — catches charges intentionally split into 2+ lines each staying below the per-line cap whose combined total breaches the cap, disputing the exact integer excess with linked `relatedLineItemIds` without double-counting R14.
  - **18c · Extended Per-Day Advisory Check**: Flags unverified `per_day` charges exceeding 14 days for D&D Workbench day-by-day calendar verification.
- **Double-Entry ERP GL Accounting Voucher Engine (`src/domain/accounting/glVoucherExporter.ts`)**: Generates strictly balanced (`Sum(Dr) === Sum(Cr)` in exact minor units) double-entry journal vouchers for both Single-Bill (`buildSingleBillGlVoucher`) and consolidated Monthly SOA batches (`buildSoaBatchGlVoucher`) across **Chinese CAS (`CAS_CN`: 1405.01 / 6601.xx / 2221.01 / 2202.01)** and **IFRS/US GAAP IAS 2 (`IFRS_GAAP`: 1210 Inventory Capitalization / 6110–6190 / 1420 / 2010)**, plus formula-injection-hardened UTF-8 BOM CSV export (`serializeGlVoucherToCsv`) and offline `SHA-256` stamping.
- **UI Integration & `R1–R18` Matrix**: Embedded the balanced GL voucher preview, `CAS_CN`/`IFRS_GAAP` switcher, and 1-click `导出 ERP 凭证 CSV` button inside `PaymentInstructionView` (both Single-Bill Export Modal and Monthly SOA Payment Modal), and upgraded live rule coverage matrices across the workspace and CLI help to **R1–R18 (18 deterministic rules)**.

## [3.8.0] — 2026-12-27

### Treasury Multi-Currency Wire Splitter & Printable Payment Authorization Slip (Phase 35)
- **Treasury Payment Instruction Engine (`src/domain/audit/paymentInstruction.ts`)**: Aggregates audited Single-Bill (`buildSingleBillPaymentInstruction`) and Monthly SOA batch (`buildSoaBatchPaymentInstruction`) payables into consolidated per-currency bank wire instructions (`USD` / `EUR` / `CNY`), weighing hidden forwarder FX markup saved against configurable per-wire SWIFT bank fees to recommend `wire_direct` vs `settle_local` mathematically via `BigInt` fixed-point math.
- **Printable A4 Treasury Payment Slip (`PaymentInstructionView.tsx` & `SoaPaymentInstructionModal`)**: Integrated as the 3rd preview tab (`财务付汇核准单`) inside `DisputeExportModal` and as a 1-click `付汇指令 (A4)` modal inside `SoaBatchView`, complete with editable SWIFT fee & beneficiary bank/SWIFT notes, 3-level finance sign-off block, OA/ERP memo copy, and offline FIPS 180-4 `SHA-256` seal.

## [3.7.0] — 2026-12-27

### D&D Free-Time RFP Negotiation & Carrier Tariff Sensitivity Simulator (Phase 34)
- **D&D Negotiation Sensitivity Engine (`src/domain/dd/ddNegotiationSimulator.ts`)**: Reuses the holiday-aware UTC `calculateDD()` engine to sweep total container dwell durations (`5d..18d`) across negotiated extra free days (`+0d / +3d / +5d / +7d`) for Demurrage, Detention, Both, or Combined pools — quantifying peak dollar value per extra free day per container, max congestion savings, and exact break-even dwell day against an ocean freight premium.
- **Two-Carrier Offer PK (`compareTwoCarrierOffers`)**: Compares competing carrier D&D tariff templates (Offer A vs Offer B + ocean freight spread) across dwell scenarios to pinpoint the exact cross-over dwell day where extended free time beats a cheaper base freight rate.
- **RFP Simulator Tab (`DDNegotiationSimulatorPanel.tsx`)**: Added as the 3rd mode (`免箱期谈判 RFP`) inside `DDWorkbench.tsx` with 3-column ROI cards, full dwell sensitivity matrix, carrier template PK strip, offline `SHA-256` stamp, and 1-click bilingual RFP brief copy.

## [3.6.0] — 2026-12-27

### Three-Way Shipment Document Reconciliation: Packing List / Commercial Invoice vs. Freight Bill (Phase 33)
- **Three-Way Reconciler Domain Engine (`src/domain/audit/threeWayReconciler.ts`)**: Cross-checks supplier Packing List / Commercial Invoice metrics against Shipment Context and forwarder Debit Note line items across 6 deterministic controls: ghost-billed container numbers (absent from Packing List), container over-counts, inflated LCL volume (CBM), inflated Air/Express chargeable weight (KG), Incoterm mismatches, and document ref verification — outputting a 1-click `suggestedShipmentPatch`, offline `SHA-256` stamp, and bilingual discrepancy memo.
- **Local Packing List `.xlsx`/`.csv` Parser & Sample Builder (`src/importers/packingListParser.ts`)**: Extracts cartons, gross weight, CBM, cargo value, Incoterm, B/L/Invoice ref, and ISO 6346 container numbers locally without double-counting `TOTAL` rows, plus a downloadable sample Packing List `.xlsx`.
- **Three-Way Reconcile Drawer (`ThreeWayReconcileDrawer.tsx`)**: Embedded directly inside `ShipmentContextPanel` (`三单对碰 (装箱单)`) with 1-click demo load, `.xlsx`/`.csv` import, template download, and 1-click parameter sync to trigger live R7/R15 recalculation.

## [3.5.0] — 2026-12-27

### Web Crypto `AES-256-GCM` Encrypted Workspace Vault (`.flvault`) & Offline `SHA-256` Evidence Verifier (Phase 32)
- **Zero-Dependency Web Crypto Vault (`src/domain/primitives/encryptedVault.ts`)**: Encrypts and authenticates full workspace backup snapshots locally using `PBKDF2-SHA256` (210,000 iterations, random 16-byte salt) + `AES-256-GCM` (random 12-byte IV, authenticated ciphertext detecting any byte tampering or wrong passphrase).
- **Offline `SHA-256` Evidence Verifier (`src/domain/primitives/evidenceVerifier.ts`)**: Re-computes deterministic `single_bill_claim` (matching `FormalClaimLetterView` bit-for-bit, including auditor-waived findings and R14 policies) and CFO Executive Report stamps against locally archived IndexedDB records with zero server dependency.
- **Settings & Extensions UI (`SettingsAndExtensionsModal.tsx`)**: Upgraded the Full Workspace Backup card to support passphrase-protected `.flvault` export & auto-detected decryption restore, plus added the dedicated **Offline SHA-256 Evidence Verifier** panel.

## [3.4.0] — 2026-12-27

### Enterprise Headless CLI Automation: `--out .xlsx`, `--policies`, `--mode` & SARIF 2.1.0 (Phase 31)
- **OASIS SARIF 2.1.0 Formatter (`src/domain/audit/sarifFormatter.ts`)**: Pure domain formatter emitting standard SARIF 2.1.0 logs (`buildSingleBillSarif` & `buildBatchSoaSarif`) with severity mapping, rule descriptors, SHA-256 digest metadata, and itemized disputable amounts for GitHub Code Scanning / ERP CI pipelines.
- **Enterprise CLI Flags (`src/cli/runner.ts`)**:
  - `--out <file.xlsx|sarif|json|md>`: Directly writes styled multi-sheet Dispute Workbooks (`.xlsx`) to disk for Single-Bill, Monthly SOA (`--soa`), and Multi-Container D&D batches (reusing existing `ExcelJS` exporters with zero new dependencies), or persists `.sarif`/`.json`/`.md` artifacts.
  - `--policies <file.json>`: Loads enterprise custom redline rules (`R14`) from either a raw JSON array or a FreightLint workspace backup file into CLI single-bill and Monthly SOA runs.
  - `--mode <FCL|LCL|AIR|EXPRESS|RAIL>` & `--lang <zh|en|bilingual>`: Explicit CLI transport mode override (enabling headless `R17` Express/Rail batch audits) and workbook language control.

## [3.3.0] — 2026-12-27

### Cross-Border Express (DHL/FedEx/UPS) & China-Europe Railway (RAIL) Audit Mode + Rule R17 (Phase 30)
- **5-Mode Transport Support (`FCL` / `LCL` / `AIR` / `EXPRESS` / `RAIL`)**: Expanded `TransportMode`, upgraded `src/rules/charge-taxonomy.json` to `v1.2.0` (67 canonical charges including `express_freight`, `express_oversize_ahs`, `express_disbursement_fee`, `express_address_correction`, `rail_freight`, `rail_smgs_waybill` in `bl_document_fee` conflict group, and `rail_border_transshipment`).
- **Rule `R17_EXPRESS_AND_RAIL_AUDIT` (`src/domain/audit/rules/expressAndRailRule.ts`)**:
  - **Express (`EXPRESS`)**: Audits Express `1:200 (÷5000)` chargeable weight via R7, flags FSC `> 30%`, blocks Duty Disbursement Fees billed without actual tax outlay (and flags disbursement fees `> 3% / $35`), blocks ocean/port charges on door-to-door courier invoices, and provides evidence verification prompts for Remote Area (RAS), Oversize/AHS (>120cm/>30kg), and Address Correction surcharges.
  - **China-Europe Railway (`RAIL`)**: Blocks maritime-only surcharges erroneously copied from sea templates (`LSS`, `BAF`, `EU ETS`, `THC/ORC`, `VGM`, `AMS/ENS`, `WRS`), extends R3 to catch per-SMGS waybill fees multiplied by container count, catches `SMGS` + `DOC` duplicates via R2, and audits elevated border gauge-change / transshipment fees (`> $450/cntr`).
- **Built-In Demo 6 (`中欧班列 RAIL`) & `R1–R17` Matrix**: Added realistic Xi’an → Duisburg CR Express scenario in `src/demos/scenarios.ts`, updated `ShipmentContextPanel`, `ContractRateCardManager`, `CustomPolicyManager`, `FormalClaimLetterView`, `disputeSheet.ts`, and upgraded live audit matrices to **R1–R17 (17 deterministic rules)**.

## [3.2.0] — 2026-12-27

### Customs Valuation & Freight Duty-Base Reconciler (Phase 29)
- **WTO Art. 8 Multi-Jurisdiction Valuation Engine (`src/domain/customs/customsValuation.ts`)**: Splits audited Debit Note line items into statutory **Dutiable**, **GST-Only (AU VoTI)**, **Non-Dutiable / Legally Deductible**, and **Review Required** buckets across 5 major jurisdictions: China GACC Decree No. 213 (CIF), US CBP `19 CFR § 152.103` (FOB), EU `UCC Art. 71–72` (CIF), UK HMRC TCTA 2018 (CIF), and Australia ABF Customs Act s.154 (FOB Duty + VoTI GST).
- **Exact BigInt Compounded Duty + Import VAT Savings Math**: Quantifies exact customs duty and compounded Import VAT/GST overpayment avoided when separating post-arrival charges (DTHC, PierPass, Chassis, Demurrage/Detention, Import Brokerage) and international carriage (under US/AU FOB duty rules), complete with Incoterms double-counting / omission advisories.
- **UI Drawer & Broker Split Memo (`CustomsValuationPanel.tsx`)**: Embedded directly inside `KpiSummaryStrip` (`关务完税` collapsible panel) with auto-inferred destination jurisdiction, audited-vs-billed toggle, itemized statutory table, offline `SHA-256` stamp, and 1-click bilingual Customs Broker Split Memo copy.

## [3.1.0] — 2026-12-27

### Rule R16 Historical Ledger Price-Creep Firewall & CFO Spend Intelligence (Phase 28)
- **Rule `R16_HISTORICAL_PRICE_DRIFT` (`src/domain/audit/rules/historicalPriceDriftRule.ts`)**: Automatically cross-checks billed unit prices against your own locally archived `IndexedDB` history on the same origin port, transport mode, and container size (preferring same-forwarder records). Flags silent `>= +15%` local-charge rate creep (`warning`) and `>= +35%` main-carriage spikes (`advisory`) while strictly skipping same-B/L records, R4-quoted charges, and credit reversals.
- **CFO Spend Intelligence Engine (`src/domain/analytics/spendIntelligence.ts`)**: Pure deterministic multi-shipment unit-price drift analyzer (`spiking` / `rising` / `stable` / `declining`), forwarder renewal grading (`PREFERRED` / `WATCHLIST` / `REBID`), Markdown executive brief generator, and offline FIPS 180-4 `SHA-256` evidence stamping.
- **Ledger Rate-Creep Panel & Printable A4 Quarterly CFO Report (`ExecutiveAuditReportModal.tsx`)**: Added lane-level rate-creep table inside `LedgerView` and FreightLint's 4th printable A4 institutional document for quarterly finance & procurement forwarder renewal reviews.
- Upgraded live rule coverage matrix across Single-Bill, Monthly SOA, KPI strip, and Audit Reference Manual to **R1–R16 (16 deterministic rules)**.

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
