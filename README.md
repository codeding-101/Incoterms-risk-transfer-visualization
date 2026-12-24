# FreightLint

**Local-First, Open-Source Freight Bill Auditor & Demurrage/Detention (D&D) Verifier**  
**开源、零服务器、纯本地运行的国际货代账单审计与 D&D 滞期核查台**

> *Like ESLint, but for international freight Debit Notes & Demurrage/Detention invoices.*  
> Your freight rates, supplier quotes, B/L numbers, and forwarder invoices **never leave your browser**. Zero backend server, zero data upload, 100% deterministic financial & calendar math.

---

## Why FreightLint? / 为什么做 FreightLint？

- **Single-party tools are solved; cross-party billing is still broken.** Carriers have tracking maps, forwarders have TMS, and exporters generate invoices—yet SMEs still audit messy Debit Notes and D&D bills by eyeball across Excel and WeChat/email, losing **5%–12%** of freight spend to duplicates, FX markups, per-B/L-billed-per-container errors, FOB nominated-forwarder gouging, and miscalculated free time.
- **Privacy as a first-class feature.** Exporters and importers cannot upload confidential contract freight rates to unknown SaaS clouds. FreightLint runs **100% locally in your browser** (static SPA + PWA offline cache + `IndexedDB` local ledger), making it free to host on GitHub Pages with zero server maintenance.
- **Zero-hallucination deterministic engine.** All amounts use exact `BigInt` fixed-point `HALF_UP` math (no IEEE-754 float drift) and pure UTC `YYYY-MM-DD` epoch-day arithmetic (immune to US/EU Daylight Saving Time off-by-one bugs).

---

## Key Features / 核心能力

### 1. Deterministic Freight Bill Linter (10 Pluggable Rules · Single & Monthly SOA Batch)
- **R1 · Arithmetic Check**：核验 `单价 × 数量 = 原币金额` 与 `原币 × 汇率 = 折合本币`，抓出表格公式猫腻。
- **R2 · Duplicate & Alias Detector**：内置 49+ 标准国际物流费用科目与中英文暗语词典，揪出换马甲重复收费（如 `THC` + `起运港码头操作费`、`DOC` + `提单费`）、华南 `THC + ORC` 互斥混收，以及 `All-In` 全包价下另收 `LSS/BAF/PSS` 附加费。
- **R3 · Per-B/L Unit Mismatch**：专抓多柜单票（如 `3×40HQ / 1 B/L`）下将按票收取的 `DOC / AMS / ENS / EDI / 报关费` 偷偷按柜数乘倍收取。
- **R4 · Pre-Booking Quote & Contract Rate Card Variance**：支持单票粘贴事前报价，也支持沉淀**长期协议价目表（Contract Rate Cards）**在单票与月结 SOA 中自动按「货代 + 港口 + 柜型」匹配，批量抓出未报新增杂费与涨价项。
- **R5 · Hidden FX Markup Auditor**：对比基准汇率量化每一笔外币折算的隐性汇差（基点 bps）与多收金额。
- **R6 · Incoterms 2020 Boundary & Port Benchmarks**：校验 11 个 Incoterms 2020 术语费用越界（如 FOB 卖方被收海运费/DTHC、CIF 买方被收目的港 `CISF` 倒挂陷阱），并对照亚太 13 大出口港开源市场区间体检 FOB 指定货代港杂暴利。
- **R7 · LCL / AIR Chargeable Weight & Volume Auditor**：依据实测体积（CBM）、实际毛重（KG）与计泡比（海运拼箱 `1:1000` / 美森快船 `1:363` / IATA 空运 `1:167`）核算标准计费量，抓出拼箱虚报 CBM 与空运虚报泡重。
- **R8 · Cross-Month Prior-Ledger Firewall**：自动比对浏览器本地 `IndexedDB` 已归档历史台账，当同一提单号/单号在次月月结单中被再次请款时即时拉响跨月重复请款警报。
- **R9 · LCL Zero/Negative Freight & Disguised Destination Rip-Off Detector**：卖方端在订舱前预警 `≤ $10/CBM` 甚至负海运费（退佣）背后的目的港倒挂地雷；买方端将货代拆分为多个名目的目的港杂费（CISF / CFS / DTHC / Handover / D/O）聚合折算单方成本（`/CBM`），精准识破变相高收。
- **R10 · Stealth Junk Fee & Catch-All Firewall**：拦截与文件费/操作费叠加收取的隐形管理费/系统费、纯本币国内账单违规加收的银行手续费，以及占比 ≥ 15% 的大额模糊兜底费用。
- **Monthly SOA Batch Audit**：支持拖入包含数十票提单的货代月结对账单，按提单号自动拆分组并自动匹配长期协议价目表，逐票跑完 R1–R10 并一键导出月结汇总核减 `.xlsx`。

### 2. Local Multi-Format File Importer (Zero Upload)
- **Excel (`.xlsx`)**：基于 MIT `ExcelJS` 纯浏览器读取多工作表与公式结果值（禁用含 CVE 的旧版 `.xls`）。
- **CSV (`.csv` / `.tsv`)**：自动兼容 UTF-8 BOM 与国内 Windows Excel 导出的 **GB18030 / GBK** 中文编码。
- **Digital PDF (`.pdf`)**：基于 `pdfjs-dist/legacy` 本地打包 Web Worker 按 `(x, y)` 坐标聚类还原表格。
- **WeChat / Email Paste Parser**：直接粘贴货代微信消息或 Excel 剪贴板，带交互式列映射器与常用货代列映射预设保存。

### 3. D&D (Demurrage & Detention) Day-by-Day Verifier
- **Interactive Calendar Timeline**：绿色（免箱期）、青色（周末/假日顺延）、虚线蓝紫（FMC 未放行不计钟）、天蓝色（★ 抗辩免责日）、琥珀→橙→红（T1/T2/T3+ 阶梯计费日）。
- **One-Click Dispute Brush**：在日历上点击任意日期即可标记「无预约号 / 码头关闸 / 船期延误 / 拥堵罢工」等抗辩理由与举证备注，实时重算多收金额。
- **Open-Source Carrier Templates & Custom Editor**：内置洛杉矶/纽约/鹿特丹/汉堡参考模板，支持 `Separate` / `Combined`、工作日/自然日、自定义假日与阶梯费率及 JSON 配置导入导出。

### 4. Actionable Dispute Exports & Local IndexedDB Ledger
- **Bilingual Dispute Sheet (`中文` / `English` / `中英双语`)**：一键复制专业微信/邮件交涉话术、A4 专业打印 PDF、导出带审计高亮与 D&D 逐日明细的 `.xlsx` 对账反馈表。
- **Local IndexedDB Ledger**：本地归档历史审计记录，自动生成多币种累计省钱总额、货代历史多收排行榜、高频踩坑科目分布，支持全量 JSON 备份恢复与一键「载入复盘」。
- **PWA Offline Ready**：支持断网离线使用，静态部署于 GitHub Pages / Cloudflare Pages 零成本零运维。

### 5. Power-User Local Extensions (Phase 6)
- **Live Rule Pack Validator & Hot-Loader**：在浏览器内直接导出、校验并热加载自定义的 `charge-taxonomy.json`、`port-benchmarks.json`、`dd-tariffs.json` 与 `incoterms-matrix.json`（即时生效并可一键还原默认），社区 PR 修改规则文件时 GitHub Actions 自动校验。
- **Optional Local Ollama / BYOK Scanned Bill Extractor**：面对扫描图片型账单或极度杂乱的多语种邮件，可选配置本机 Ollama（`http://localhost:11434` 100% 离线）或个人 OpenAI/DeepSeek API Key 由浏览器直连提取原始费用行，所有财务算数与审计规则仍 100% 由确定性引擎执行。
- **Optional One-Click ECB Public FX Rates**：仅在用户主动点击时从免 Key 公开源 `api.frankfurter.dev` 拉取欧洲央行参考中间价（不发送任何业务数据），断网优雅降级。

### 6. Pre-Booking Forwarder Quote Comparator & Expanded Global Rules (v1.2)
- **Forwarder Quote PK Workbench (`报价 PK`)**：同时粘贴 2–4 家货代微信/邮件报价，按标准科目与同一币种拉齐，依据起运港市场基准自动补估漏报的必备起运港杂费（THC/DOC/Seal/VGM/CFS）并量化隐性汇率溢价，直接扒出「低海运费钓鱼报价」，选定冠军后一键锁定为单票事前报价基准供 R4 事后审计。
- **13 Major APAC Export Ports**：除中国 7 大出口港外，新增胡志明 (`VNSGN`)、海防 (`VNHPH`)、巴生港 (`MYPKG`)、林查班 (`THLCH`)、香港 (`HKHKG`)、高雄 (`TWKHH`) 港杂市场基准。
- **10 Global Port D&D Reference Templates**：新增萨凡纳 (`USSAV`)、菲力斯托 (`GBFXT`)、安特卫普 (`BEANR`)、新加坡 (`SGSIN`)、墨尔本 (`AUMEL`) 阶梯模板与 2026 年英/比/新/澳法定假日表。

### 7. Multi-Container D&D Batch & Zero-Server Team Collaboration (v1.3)
- **Multi-Container D&D Invoice Importer & Verifier**：支持直接导入船东/货代 Excel (`.xlsx`)、CSV 或粘贴文本中的多箱号 D&D 账单，逐箱套用免箱期/假日顺延/FMC 未放行重算，支持点击任意箱号下钻逐日交互日历实时增减抗辩日，并一键导出双语多柜抗辩函与带逐日举证页的 `.xlsx` 核减单。
- **Zero-Server Team Rule Share Links (`#fl-rules=`)**：利用浏览器原生 `CompressionStream('gzip')` 将公司自定义协议价/港口基准压缩进 URL `#hash`（永不经 HTTP 上传至任何服务器），同事打开链接经严格 Schema 校验后一键同步。
- **Full Local Workspace Backup / Restore**：一键导出或恢复包含 `IndexedDB` 历史台账、货代列映射预设、长期协议价目表与自定义规则包的单文件 JSON 快照，换机无忧。

### 8. Contract Rate Cards & Forwarder Integrity Scorecard (v1.4)
- **Reusable Contract Rate Card Library**：支持从「报价 PK 冠军」或「单票事前报价」一键沉淀为长期协议价目表，并在单票套用及月结 SOA 中自动按货代/起运港/柜型匹配触发 R4 审计（同时纳入本地全量工作区备份快照）。
- **Forwarder Integrity Scorecard (`0–100 / A+–D`) & Monthly Recovery Trend**：基于本地 `IndexedDB` 历史台账自动计算每家货代的综合诚信分、零异常率、平均多收率与高频踩坑类型，附月度核减追回趋势柱状图与管理层季度复盘 `.xlsx` 一键导出。

---

## Quick Start / 本地运行与测试

```bash
# Requires Node.js >= 20
npm install
npm run dev          # Local dev server
npm run typecheck    # Strict TypeScript check
npm run test         # Run full Vitest unit & fixture suite
npm run test:coverage
npm run build        # Build static zero-server bundle into dist/
npm run preview      # Preview production static bundle locally
```

---

## Architecture / 分层架构

```text
src/
├── domain/                  # 100% pure TypeScript core engine (zero DOM dependency)
│   ├── primitives/          # Fixed-point BigInt Money + DST-immune UTC IsoDate
│   ├── normalizer/          # Bilingual freight jargon normalizer
│   ├── audit/               # Pluggable 6-rule audit pipeline
│   └── dd/                  # Day-by-day tiered D&D calculator & template helpers
├── rules/                   # Community-editable open-source JSON rule packs
│   ├── charge-taxonomy.json
│   ├── incoterms-matrix.json
│   ├── port-benchmarks.json
│   └── dd-tariffs.json
├── importers/               # Lazy-loaded local XLSX, UTF-8/GBK CSV, PDF & text parsers
├── exporters/               # Bilingual Dispute Sheet generator (Text, A4 Print, XLSX)
├── storage/                 # Browser IndexedDB audit ledger & mapping presets
├── demos/                   # 3 realistic built-in disputed scenarios
└── ui/                      # React 19 + Tailwind CSS v4 bilingual workbench UI
```

---

## Contributing Rules / 参与开源规则共建

Even without writing TypeScript, you can open a 1-file PR to contribute new port benchmarks, carrier D&D tariff templates, or regional charge aliases! See [CONTRIBUTING.md](CONTRIBUTING.md).

## Disclaimer & License

FreightLint is provided for operational auditing, cost benchmarking, and dispute preparation; final commercial settlement always follows your executed contracts, service agreements, and Bills of Lading.

Licensed under the [MIT License](LICENSE).
