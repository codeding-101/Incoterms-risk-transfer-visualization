# FreightLint Headless Local CLI Guide (`v5.2.0`)

FreightLint ships with a zero-server, zero-network Node.js CLI bundled into `dist-cli/freightlint.mjs` (Node.js ≥ 20).  
It shares the exact same pure TypeScript `src/domain/` engine, `R1–R20` rules, `BigInt` currency math, and FIPS `SHA-256` evidence stamping as the browser SPA.

## Build Once

```bash
npm install
npm run build:cli
```

---

## Command Overview (7 Commands)

| Command | Purpose |
| :--- | :--- |
| `audit <file\|dir>` | Audit a single `.xlsx` / `.csv` Debit Note or batch-audit a folder as a Monthly SOA. |
| `dd <file>` | Verify a D&D JSON config or multi-container `.xlsx` / `.csv` D&D statement (incl. US FMC 46 CFR Part 541 scan). |
| `verify <backup\|vault>` | Verify a printed A4 / HTML5 letter's 16-char `SHA-256` evidence code offline. |
| `accrue <backup\|vault>` | Generate balanced Month-End Freight Accrual ERP GL CSV (`CAS_CN` / `IFRS_GAAP`) & open-dispute aging digest. |
| `report <backup\|vault>` | Generate a standalone offline HTML5 Executive CFO & Forwarder Renewal Dossier. |
| `validate-rules [dir]` | Validate all 4 built-in or custom JSON rule packs against strict schema & freshness checks. |
| `doctor` | Run a 5-point offline runtime self-check (WebCrypto AES-256-GCM, rule packs, `R1–R20` probe, `BigInt`/UTC, FIPS `SHA-256`). |

---

## 1. `freightlint audit <file|dir>`

Audit a single invoice or an entire directory of invoices (`--soa`):

```bash
# Single invoice -> terminal table + Dispute .xlsx + Offline HTML5 Dossier + ERP GL CSV + Wire Slip
node dist-cli/freightlint.mjs audit examples/sample-debit-note.csv \
  --port CNNGB \
  --incoterm CIF \
  --role seller \
  --mode FCL \
  --fx USD=7.15,EUR=7.75 \
  --out ./out/dispute.xlsx \
  --html-out ./out/audit-dossier.html \
  --gl-out ./out/erp-voucher.csv \
  --gl-standard CAS_CN \
  --payment-out ./out/wire-auth.md \
  --fail-on-error

# Monthly SOA folder batch -> SOA Dispute .xlsx + IFRS GL CSV + OASIS SARIF 2.1.0 (for GitHub Code Scanning / CI)
node dist-cli/freightlint.mjs audit ./may-2026-invoices/ --soa \
  --out ./out/soa-dispute.xlsx \
  --gl-out ./out/soa-gl.csv \
  --gl-standard IFRS_GAAP

node dist-cli/freightlint.mjs audit ./may-2026-invoices/ --soa \
  --format sarif \
  --out ./out/freightlint.sarif
```

### Common Flags for `audit`
- `--soa`: Treat `<file|dir>` as a multi-B/L Monthly Statement of Account.
- `--port <code>`: Origin port UN/LOCODE (e.g. `CNNGB`, `CNSHA`, `CNSZX`).
- `--dest-port <code>`: Destination import hub UN/LOCODE (e.g. `USLAX`, `NLRTM`, `AEJEA`, `JPTYO`).
- `--region <lane>`: Destination trade lane (`US_WEST`, `US_EAST`, `EUROPE`, `UK`, `CANADA`, `JAPAN`, `SE_ASIA`, `AUSTRALIA`, `MIDDLE_EAST`, `OTHER`).
- `--incoterm <code>`: Incoterms 2020 code (`EXW`..`DDP`).
- `--role <seller|buyer>`: Auditing party perspective.
- `--mode <FCL|LCL|AIR|EXPRESS|RAIL>`: Transport mode override.
- `--fx <USD=7.15,EUR=7.75>`: Benchmark FX rates relative to settlement currency.
- `--policies <file.json>`: Apply exported enterprise `R14` Custom Policy Rules JSON.
- `--rule-config <file.json>`: Apply exported `AuditRuleConfig` (`disabledRuleIds` & custom thresholds).
- `--format <table|json|md|sarif>`: Stdout output format (default `table`).
- `--out <path>`: Write output file (`.xlsx` dispute workbook, or `.json`/`.md`/`.sarif` matching `--format`).
- `--html-out <path.html>`: Emit standalone XSS-hardened offline HTML5 Audit Dossier.
- `--gl-out <path.csv>` & `--gl-standard <CAS_CN|IFRS_GAAP>`: Emit balanced ERP General Ledger voucher CSV.
- `--payment-out <path.md>`: Emit Multi-Currency Treasury Wire Authorization Slip.
- `--fail-on-error`: Exit with code `2` when any hard `error` finding is detected (ideal for CI/AP gates).

---

## 2. `freightlint dd <file>`

Verify a multi-container `.xlsx`/`.csv` D&D invoice or single-container `.json` config:

```bash
node dist-cli/freightlint.mjs dd examples/sample-dd-batch.csv \
  --template USLAX_IMPORT_40HQ_SEPARATE \
  --out ./out/dd-dispute.xlsx \
  --html-out ./out/dd-dossier.html \
  --fail-on-error
```

- `--template <id>`: Built-in D&D tariff template ID (e.g. `USLAX_IMPORT_40HQ_SEPARATE`, `NLRTM_IMPORT_40HQ_COMBINED`, `AEJEA_IMPORT_40HQ_COMBINED`, `JPTYO_IMPORT_40HQ_COMBINED`).
- `--out <path.xlsx>`: Export bilingual multi-container D&D Dispute Workbook.
- `--html-out <path.html>`: Export standalone offline HTML5 D&D Day-by-Day Dossier with US FMC `46 CFR Part 541` findings.
- `--fail-on-error`: Exit with code `2` if carrier overcharge or FMC statutory violation is detected.

---

## 3. `freightlint verify <backup.json|vault.flvault>`

Verify any 16-character `SHA-256` footer code printed on a FreightLint A4 Claim Letter or CFO Report offline:

```bash
node dist-cli/freightlint.mjs verify ./workspace-backup.flvault \
  --code DF04-914E-C77C-C0D8 \
  --passphrase "your-vault-passphrase"
```

Exit code `0` = verified match; exit code `1` = tampered / not found / invalid code.

---

## 4. `freightlint accrue <backup.json|vault.flvault>`

Generate month-end accrual accounting entries and overdue dispute follow-up reminders:

```bash
node dist-cli/freightlint.mjs accrue ./workspace-backup.flvault \
  --period 2026-12 \
  --standard CAS_CN \
  --out ./out/accrual-2026-12.csv \
  --passphrase "your-vault-passphrase"
```

---

## 5. `freightlint report <backup.json|vault.flvault>`

Generate a standalone offline HTML5 Executive CFO & Forwarder Renewal Dossier:

```bash
node dist-cli/freightlint.mjs report ./workspace-backup.flvault \
  --period 2026-12 \
  --company "Acme Global Trade Ltd." \
  --out ./out/cfo-dossier-2026-12.html \
  --passphrase "your-vault-passphrase"
```

---

## 6. `validate-rules` & `doctor`

```bash
# Validate built-in src/rules/*.json (or pass a custom rule-pack directory)
node dist-cli/freightlint.mjs validate-rules

# 5-point deterministic runtime self-check
node dist-cli/freightlint.mjs doctor
```
