# FreightLint Rules & Benchmarks Reference (`R1–R20`)

FreightLint runs **20 deterministic, explainable audit rules** 100% locally in your browser or Node.js CLI.  
All currency arithmetic uses `BigInt` fixed-point `HALF_UP` rounding (zero IEEE-754 drift), and all D&D calendars use pure UTC `YYYY-MM-DD` epoch days (immune to Daylight Saving Time shifts).

---

## 1. The 20 Pluggable Audit Rules (`R1–R20`)

| Rule ID | Name | What It Catches | Configurable / Quick-Fix |
| :--- | :--- | :--- | :--- |
| **`R1_ARITHMETIC`** | 算术与汇率折算校验 | Verifies `unitPrice × quantity = billedAmount` (skips `%` rate lines) and `orig × fxRate = billedSettlementAmount`. | Toggleable · 1-Click Quick-Fix |
| **`R2_DUPLICATE`** | 别名重复与全包重收 | Normalizes 69 canonical charges to catch disguised duplicates (`THC` + `起运港码头操作费`, `DOC` + `提单费`, `AWB` + `DOC`, `SMGS` + `DOC`), South China `THC + ORC` conflict, and `LSS/BAF/PSS` billed over `All-In`. Respects credit reversals (`-1150` / `(250.00)`). | Toggleable · 1-Click Quick-Fix |
| **`R3_UNIT_MISMATCH`** | 按票费用按柜乘倍 | Flags per-B/L document/filing fees (`DOC`, `AMS`, `ENS`, `EDI`, `SMGS`, export customs) erroneously multiplied by `containerCount` (e.g. `3×40HQ / 1 B/L`). | Toggleable · 1-Click Quick-Fix |
| **`R4_QUOTE_VARIANCE`** | 事前报价与协议价偏差 | Matches billed charges against single-bill pre-booking quotes or saved **Contract Rate Cards** (by Forwarder + Port + Mode + ETD validity) to catch unquoted add-ons and rate hikes. | Toggleable + tolerance threshold |
| **`R5_FX_MARKUP`** | 隐性汇率加点核算 | Compares billed FX rate against benchmark FX rate and quantifies basis-point (`bps`) markup and overcharge amount. | Toggleable + `fxMarkupThresholdBps` (default `150 bps` / `1.5%`) · 1-Click Quick-Fix |
| **`R6_INCOTERM_BENCHMARK`** | 贸易术语越界与港口基准 | Checks all **11 Incoterms 2020** cost boundaries (e.g. FOB seller billed ocean freight/DTHC, CIF buyer billed origin fees) and benchmarks against **23 global ports** (13 APAC origin + 10 global import hubs) with stricter ceilings for nominated forwarders. | Toggleable + warning/ceiling multipliers |
| **`R7_CHARGEABLE_WEIGHT`** | 计费重 / 计费方核查 | Computes expected chargeable volume/weight across `LCL` (`1:1000`, `1:500`, `1:363`), `AIR` (`1:167` / `÷6000`), and `EXPRESS` (`1:200` / `÷5000`) to detect inflated CBM or volumetric weight. | Toggleable + tolerance % |
| **`R8_PRIOR_LEDGER_DUPLICATE`** | 跨月台账重复请款防火墙 | Checks local `IndexedDB` archived ledger to block a B/L / shipment reference billed again in a subsequent monthly SOA. | Toggleable |
| **`R9_LCL_DESTINATION_TRAP`** | 拼箱零/负运价与目的港倒挂 | Warns sellers on `≤ $10/CBM` or negative LCL freight traps; aggregates split buyer destination charges (`CISF + CFS + DTHC + Handover + D/O`) per CBM to detect disguised high destination markups. | Toggleable + LCL trap ceiling |
| **`R10_JUNK_AND_ANOMALY_FEE`** | 隐形杂费与兜底费用拦截 | Flags stealth admin/system fees stacked on top of DOC/handling, bank charges on domestic single-currency bills, and vague catch-all charges exceeding `15%` of total spend. | Toggleable + catch-all share threshold |
| **`R11_AIR_CARGO_AUDIT`** | 空运计泡系数、燃油与靠级 | Detects courier `÷5000` divisor substituted for IATA `÷6000` on air cargo, inflated Air FSC / SSC rates, and weight-break optimization opportunities (`+45 / +100 / +300 / +500 / +1000 kg`). | Toggleable + FSC ceiling % |
| **`R12_TRADE_LANE_GEO_AUDIT`** | 航线地理、碳税与合规校验 | Blocks cross-lane filing errors (`AMS` on EU, `ENS` on US, `AFR/ACI` on non-JP/CA), `WRS/ERS` war surcharges on non-ME/EU lanes, **`EU ETS` / `FuelEU Maritime`** billed on non-EU lanes, and South China `ORC` billed at East/North China ports. | Toggleable · 1-Click Quick-Fix |
| **`R13_FREIGHT_VAT_TAX_AUDIT`** | 国际货运增值税与税点拦截 | Flags unauthorized `6%` invoice tax points on VAT-exempt international ocean/air freight (`财税〔2016〕36号`) and goods VAT (`>9%`, e.g. `13%`) misapplied to logistics services. | Toggleable |
| **`R14_CUSTOM_POLICY`** | 企业自定义红线引擎 | Evaluates user-defined `BLOCK_CHARGE`, `MAX_UNIT_PRICE`, `MAX_LINE_TOTAL`, and `REQUIRE_APPROVAL` rules scoped by forwarder, port, or transport mode. | Zero-code UI editor + `#fl-rules=` team share |
| **`R15_EQUIPMENT_COHERENCE`** | 设备类型、冷柜与箱号校验 | Blocks reefer fees (`Plug-in / PTI / Genset`) on dry containers, validates **ISO 6346** container check digits, verifies mixed-container quantities, and catches duplicate container numbers across B/Ls in Monthly SOA. | Toggleable · 1-Click Quick-Fix |
| **`R16_HISTORICAL_RATE_DRIFT`** | 历史台账隐蔽暗涨检测 | Compares current unit prices against local `IndexedDB` historical median for the same forwarder, port, and container size (`≥ +15%` local fees / `≥ +35%` freight). | Toggleable + local/freight drift thresholds |
| **`R17_EXPRESS_AND_RAIL_AUDIT`** | 跨境快递与中欧班列专项 | Express (`DHL/FedEx/UPS`): `>30%` FSC, zero-duty disbursement fees, maritime `THC` spillover, remote-area proof. Rail (`CR Express`): blocks maritime `LSS / BAF / EU ETS / THC / VGM` copied onto rail bills. | Toggleable + express FSC cap · 1-Click Quick-Fix |
| **`R18_BILLING_COMPLIANCE_AUDIT`** | 账单合规、反拆分与滞纳金 | Blocks unauthorized `Late Payment Interest` during audit/credit terms; catches split-line cap evasion against `R14 MAX_LINE_TOTAL`; flags `>14 day` per-day lines lacking D&D calendar verification. | Toggleable + long-day threshold · 1-Click Quick-Fix |
| **`R19_SURCHARGE_AND_INSURANCE_AUDIT`** | 海运附加费倒挂与保费溢价 | Blocks simultaneous `BAF + EBS` double fuel-dip; warns when non-All-In surcharges exceed `45%` of ocean freight; reduces percentage marine cargo insurance billed above `0.50%`. | Toggleable + surcharge ratio & insurance rate thresholds · 1-Click Quick-Fix |
| **`R20_TRUCKING_AND_EXAM_AUDIT`** | 拖车落箱/压车、查验与 PierPass | Blocks LA/LB `PierPass / TMF` on non-USWC lanes and container drop-off/chassis fees on non-FCL shipments; flags elevated drop-off (`>$120/cntr`), customs exam receipts (`>$450`), and trucking waiting time (`GPS` proof). | Toggleable + drop-off & exam receipt ceilings · 1-Click Quick-Fix |

---

## 2. Built-In Open-Source JSON Rule Packs (`src/rules/`)

All 4 packs can be exported, edited, validated, and hot-loaded inside **规则与配置 → 规则包与备份**, or modified via a 1-file PR validated by `npm run validate:rules`:

1. **`src/rules/charge-taxonomy.json`** — **69 canonical international freight charges** (aliases, expected FCL/LCL units, All-In inclusions, conflict groups, Incoterm stages). You can also map unknown forwarder jargon with 1 click via **归类学习 (`Map Alias`)** in the bill table without touching JSON.
2. **`src/rules/port-benchmarks.json`** — **23 global ports**:
   - **13 APAC Origin Ports**: `CNSHA`, `CNNGB`, `CNSZX`, `CNTAO`, `CNTXG`, `CNXMN`, `CNGZU`, `HKHKG`, `TWKHH`, `VNSGN`, `VNHPH`, `MYPKG`, `THLCH`
   - **10 Global Import Hubs**: `USLAX`, `USNYC`, `NLRTM`, `DEHAM`, `GBFXT`, `AUMEL`, `AEJEA`, `CAVAN`, `MXZLO`, `JPTYO` (zero-decimal `JPY`)
3. **`src/rules/dd-tariffs.json`** — **16 global D&D templates** (dry + `40RF` reefer, `separate` & `combined` tiers) + **23 holiday calendars across 12 countries (`2026–2027`)**.
4. **`src/rules/incoterms-matrix.json`** — Complete **Incoterms 2020** cost allocation matrix across all 11 terms (`EXW` through `DDP`) and 10 logistics cost stages.

---

## 3. US FMC 46 CFR Part 541 Statutory Compliance (D&D Workbench)

When auditing US import/export Demurrage & Detention invoices, the D&D engine automatically evaluates **OSRA 2022 / 46 CFR Part 541**:
- **§ 541.4 (Properly Billed Party)**: Verifies billing against contractual shipper/consignee.
- **§ 541.6 (Minimum Invoice Contents)**: Checks the 6 mandatory statutory invoice elements.
- **§ 541.7 (30-Calendar-Day Invoicing Clock)**: Flags VOCC/NVOCC invoices issued `> 30` calendar days after the last incurred charge date.
- **§ 541.8 (30-Day Dispute Window)** & **§ 541.5 (Elimination of Obligation to Pay)**: Determines when statutory non-compliance eliminates the obligation to pay.
- **§ 545.5 (Incentive Principle)**: Excuses days where terminal availability, appointment scarcity, or government holds prevented retrieval/return.
