# Security Policy

## Local-First & Zero-Server Privacy Architecture

FreightLint is architected from the ground up so confidential international trade data (**freight rates, forwarder Debit Notes, Bills of Lading, container numbers, contract rate cards, and D&D disputes**) never leaves your machine:

- **Zero backend server & zero telemetry**: The deployed application is a pure static SPA + PWA hosted on GitHub Pages with no analytics, tracking scripts, user accounts, or remote database.
- **100% local document parsing**: `.xlsx` (`ExcelJS`), `.csv`/`.tsv` (`PapaParse` + UTF-8/GB18030 detection), and digital `.pdf` (`pdfjs-dist` local Web Worker) are parsed exclusively inside browser memory (or locally via the Node.js `freightlint` CLI).
- **Legacy binary `.xls` blocked by design**: Legacy BIFF `.xls` files are explicitly rejected to avoid vulnerable legacy parser CVEs; users are guided to re-save as `.xlsx` or `.csv`.
- **Offline cryptographic audit trail & encrypted `.flvault` backups**: All printable A4 dispute letters and CFO executive reports compute deterministic FIPS 180-4 `SHA-256` evidence stamps locally (verifiable offline in the built-in Evidence Verifier), and full workspace backups can be encrypted locally via browser-native Web Crypto **`PBKDF2-SHA256` (210,000 iterations) + `AES-256-GCM`** authenticated encryption (`.flvault`).
- **Zero-server team rule sharing**: Team rule share links (`#fl-rules=gz...`) live strictly in the URL fragment (`window.location.hash`), which browsers never transmit over HTTP requests, and imported payloads undergo strict schema validation before activation.

### Explicit Opt-In External Requests (Off by Default)
FreightLint makes **zero** network requests on page load or during standard auditing. External connections occur **only** when explicitly initiated by the user:
1. **ECB Public Reference FX Rates** (`https://api.frankfurter.dev`): Triggered only when clicking **"Fetch ECB FX"**; sends no business or invoice data.
2. **Optional Scanned-Bill AI Extractor**: Disabled by default. Users may optionally configure a local Ollama server (`http://localhost:11434`, 100% offline) or their own BYOK OpenAI-compatible API key stored only in browser local storage. Even when enabled, all arithmetic, rule auditing (R1–R15), and D&D calculations are still executed deterministically by FreightLint's local engine.

---

## Supported Versions

| Version | Supported |
| --- | --- |
| `3.x` (Current) | :white_check_mark: Active security & rule maintenance |
| `2.x` | :warning: Upgrade to `3.x` |
| `< 2.0` | :x: Unsupported |

---

## Reporting a Vulnerability

If you discover a security vulnerability (such as XSS in imported spreadsheet cells, malicious `#fl-rules=` payload handling, dependency CVE, or accidental data leakage):

1. **Do NOT open a public GitHub issue** with exploit details or real freight documents.
2. Report privately via **GitHub Security Advisories** (`Security` → `Advisories` → `Report a vulnerability` on this repository).
3. Include a minimal reproduction (using synthetic anonymized data), affected version, and expected vs. actual behavior.

We aim to acknowledge reports within **72 hours** and publish patched static releases promptly.
