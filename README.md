# FreightLint

**Local-First, Open-Source Freight Bill Auditor & Demurrage/Detention (D&D) Verifier**  
**开源、零服务器、纯本地运行的国际货代账单审计与 D&D 滞期核查台**

> *Like ESLint, but for international freight Debit Notes & Demurrage/Detention invoices.*  
> **100% browser-local execution** — your freight rates, supplier quotes, B/L numbers, and invoices **never leave your device**. Zero backend server, zero account login, exact `BigInt` currency math & DST-immune UTC calendar arithmetic.

- **Online Static App (GitHub Pages)**: https://codeding-101.github.io/Incoterms-risk-transfer-visualization/
- **Version**: `v5.2.0` (LTS-ready) · **License**: MIT · **Zero Trackers**

---

## Why FreightLint? / 解决什么痛点？

| 国际贸易常见账单漏损 | FreightLint 本地确定性核查（10 秒定位） |
| :--- | :--- |
| **换马甲重复收费 & All-In 拆收**（`THC + ORC`、`DOC + 提单费`、全包价另收 `LSS/PSS`） | 内置 **69 类科目词典**与一键「归类学习」，自动合并中英文别名并拦截重复/叠收（`R2 / R19`） |
| **按票费用偷偷按柜乘倍**（`3×40HQ / 1 B/L` 却按 3 倍收 `DOC / AMS / ENS / SMGS`） | 自动比对提单票数与计费单位，精准核减多乘金额并支持一键试算修正（`R3`） |
| **隐性汇率加点 & 术语越界**（USD 账单汇率虚高、FOB 收海运费/DTHC、CIF 目的港 `CISF` 倒挂） | `BigInt` 逐行量化隐性汇差基点（bps），对照 **Incoterms 2020** 与 **23 港口基准**核查（`R5 / R6 / R9 / R12`） |
| **D&D 滞港滞箱天数错算**（吞掉周末/法定假日、无视美线 FMC 未放行日及 30 天法定开票期） | 逐日可视化日历 + **US FMC 46 CFR Part 541** 合规引擎 + 16 套全球枢纽港模板，一键生成抗辩函 |

---

## 5 Focused Workbenches / 五大精简工作台

| 工作台 | 核心能力 |
| :--- | :--- |
| **1. 单票审计 (`Single Bill`)** | 拖入 `.xlsx` / `.csv` (UTF-8 & GBK) / 文字型 `.pdf` 或粘贴微信报价，实时执行 **`R1–R20` 全规则核查**（覆盖 `FCL / LCL / AIR / EXPRESS / RAIL` 5 种形态）、事前报价与协议价匹配、三单对碰（装箱单 vs 账单）、版本复核（`v1 → v2`）、多 SKU 运费分摊、关务完税拆分与一键导出核减单/离线 HTML/A4 付汇凭证。 |
| **2. 月结批审 (`SOA Batch`)** | 一次拖入单份多 Sheet 或多份账单自动按提单号归并批审，联动本地历史台账防跨月重复请款（`R8`）与跨提单重复箱号（`R15`），一键导出月结 A4 核减函与带高亮 `.xlsx`。 |
| **3. 多货代比价 (`Quote Compare`)** | 跨 5 种运输形态并排拉齐 2–4 家货代报价，自动补估漏报起运港杂费与隐性汇差，识别低主运价漏项陷阱，支持一键导出离线 HTML 定标审批表或锁定为事前基线。 |
| **4. D&D 逐日核查 (`D&D Verifier`)** | 支持单柜逐日日历与多箱号批量导入（含 ISO 6346 箱号校验、12 国 2026–2027 法定假日、FMC `46 CFR § 541.7` 30 日开票期扫描与船东 RFP 免箱期谈判模拟）。 |
| **5. 本地台账 (`Ledger · IndexedDB`)** | 浏览器本地持久化归档与 Credit Note 实收追回率追踪、货代 `A+–F` 合规评分卡、`R16` 单价暗涨追踪、月末暂估总账凭证、季度 CFO 离线报告及 `AES-256-GCM` 加密 `.flvault` 备份。 |

> 完整 20 条规则逻辑、港口基准与自定义配置见 **[docs/RULES.md](docs/RULES.md)**。

---

## 30-Second Quick Start / 30 秒上手

### Option A · Browser (Zero Install)
1. 打开在线静态页面（或本地运行 `npm install && npm run dev`）。
2. 将仓库自带的脱敏试用样本 **[examples/sample-debit-note.csv](examples/sample-debit-note.csv)** 直接拖入浏览器窗口，或切换至「D&D 核查 → 多箱批量」拖入 **[examples/sample-dd-batch.csv](examples/sample-dd-batch.csv)**。
3. 查看 `R1–R20` 异常定位与核减金额，点击「导出核减单」生成中/英/双语交涉邮件、`.xlsx`、正式 A4 PDF 或离线 `.html` 报告。

### Option B · Headless Local CLI (Node.js ≥ 20)

```bash
npm install
npm run build:cli

# 审计脱敏示例账单并导出争议核减 .xlsx + 离线 HTML5 报告
node dist-cli/freightlint.mjs audit examples/sample-debit-note.csv --port CNNGB --fx USD=7.15 --out ./out/dispute.xlsx --html-out ./out/dossier.html

# 核验多箱号 D&D 账单（含 US FMC 46 CFR Part 541 30 日开票期扫描）
node dist-cli/freightlint.mjs dd examples/sample-dd-batch.csv --template USLAX_IMPORT_40HQ_SEPARATE --html-out ./out/dd-dossier.html

# 规则包结构校验 & 离线运行环境自检
node dist-cli/freightlint.mjs validate-rules
node dist-cli/freightlint.mjs doctor
```

> 全部 7 条 CLI 命令（`audit / dd / verify / accrue / report / validate-rules / doctor`）、SARIF 2.1.0 CI 接入及 `.flvault` 参数详见 **[docs/CLI.md](docs/CLI.md)**。

---

## Architecture / 极简分层架构

```text
src/
├── domain/        # 100% 纯 TypeScript 确定性核心（零 DOM/存储耦合 · 测试覆盖率 97.78% / 函数 100%）
├── rules/         # 4 份社区可编辑开源 JSON 规则包（69 科目 · 23 港口 · 16 D&D 模板 · 12 国假日）
├── importers/     # 本地延迟加载解析器（XLSX / UTF-8 & GBK CSV / 文字型 PDF / 微信文本）
├── exporters/     # 中英双语核减单、A4 函件（SHA-256 防篡改摘要）、ERP 凭证与离线 HTML5 报告
├── storage/       # 浏览器 IndexedDB 台账、协议价目表、AES-256-GCM 保险箱与 #Hash 团队分享
├── cli/           # 零外部运行依赖无头本地 CLI（dist-cli/freightlint.mjs）
└── ui/            # React 19 + Tailwind CSS v4 模块化工作台（首屏主包 < 290 kB / gzip < 92 kB）
examples/          # 开箱即用的脱敏 CSV 试用样本
docs/              # R1–R20 规则手册、CLI 全参数指南与发布说明
```

### Local Verification / 开发与质检命令

```bash
npm run typecheck      # 严格 TypeScript 校验
npm run test:coverage  # Vitest 全量单测与 domain 覆盖率门禁
npm run build          # 构建零服务器静态产物 dist/
npm run smoke:release  # 静态包体积、零追踪器、HTTP 服务与 CLI 烟雾门禁
```

---

## Contributing, Security & Maintenance

- **1-File JSON Contributions**: 无需编写 TypeScript，修改 `src/rules/*.json` 提 PR 即可新增港口基准、跨年假日或费用别名（CI 自动运行 `freightlint validate-rules`）。详见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- **Privacy & Security**: 零服务器架构与漏洞披露流程见 [SECURITY.md](SECURITY.md)。
- **Release History & LTS Policy**: 自 `v5.2.0` 起进入精益维护态（专注真实脏单修复与年度假日 JSON 更新），详见 [CHANGELOG.md](CHANGELOG.md) 与 [docs/RELEASE_NOTES_v5.2.0.md](docs/RELEASE_NOTES_v5.2.0.md)。

## Disclaimer / 免责声明

- **中文**：FreightLint 为纯本地开源辅助工具（MIT 协议按“现状”提供），其 `R1–R20` 审计结论、港口费率基准、D&D 计费、US FMC 46 CFR Part 541 校验及关务/税务拆分仅供企业内部对账与商务核查参考，**不构成法律、财税、报关或海商专业意见**；最终结算请严格以双方签署的合同、协议价目表、提单（B/L）及官方税单为准。作者与贡献者不对因依赖本工具输出产生的商业争议或经济损益承担责任。
- **English**: FreightLint is provided open-source under the MIT License on an **"AS IS"** basis for internal operational auditing, cost benchmarking, and dispute preparation only. It does **not** constitute legal, tax, customs, or maritime advice; final commercial settlement always follows your executed contracts, service agreements, Bills of Lading, and official regulatory notices.

Licensed under the [MIT License](LICENSE).
