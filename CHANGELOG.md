# Changelog

All notable releases of **FreightLint** (local-first open-source international freight bill auditor & D&D verifier).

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
