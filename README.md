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

### 1. Deterministic Freight Bill Linter (20 Pluggable Rules · Single & Monthly SOA Batch)
- **R1 · Arithmetic Check**：核验 `单价 × 数量 = 原币金额` 与 `原币 × 汇率 = 折合本币`，抓出表格公式猫腻。
- **R2 · Duplicate & Alias Detector**：内置 69+ 标准国际物流费用科目（含海运、空运、国际快递、中欧班列与拖车压车/查验）与中英文暗语词典，揪出换马甲重复收费（如 `THC` + `起运港码头操作费`、`DOC` + `提单费`、`AWB` + `DOC`、`SMGS` + `DOC`）、华南 `THC + ORC` 互斥混收，以及 `All-In` 全包价下另收 `LSS/BAF/PSS` 附加费。
- **R3 · Per-B/L Unit Mismatch**：专抓多柜单票（如 `3×40HQ / 1 B/L`）下将按票收取的 `DOC / AMS / ENS / EDI / 报关费` 偷偷按柜数乘倍收取。
- **R4 · Pre-Booking Quote & Contract Rate Card Variance**：支持单票粘贴事前报价，也支持沉淀**长期协议价目表（Contract Rate Cards）**在单票与月结 SOA 中自动按「货代 + 港口 + 柜型」匹配，批量抓出未报新增杂费与涨价项。
- **R5 · Hidden FX Markup Auditor**：对比基准汇率量化每一笔外币折算的隐性汇差（基点 bps）与多收金额。
- **R6 · Incoterms 2020 Boundary & Port Benchmarks**：校验 11 个 Incoterms 2020 术语费用越界（如 FOB 卖方被收海运费/DTHC、CIF 买方被收目的港 `CISF` 倒挂陷阱），并对照亚太 13 大出口港开源市场区间体检 FOB 指定货代港杂暴利。
- **R7 · LCL / AIR Chargeable Weight & Volume Auditor**：依据实测体积（CBM）、实际毛重（KG）与计泡比（海运拼箱 `1:1000` / 美森快船 `1:363` / IATA 空运 `1:167`）核算标准计费量，抓出拼箱虚报 CBM 与空运虚报泡重。
- **R8 · Cross-Month Prior-Ledger Firewall**：自动比对浏览器本地 `IndexedDB` 已归档历史台账，当同一提单号/单号在次月月结单中被再次请款时即时拉响跨月重复请款警报。
- **R9 · LCL Zero/Negative Freight & Disguised Destination Rip-Off Detector**：卖方端在订舱前预警 `≤ $10/CBM` 甚至负海运费（退佣）背后的目的港倒挂地雷；买方端将货代拆分为多个名目的目的港杂费（CISF / CFS / DTHC / Handover / D/O）聚合折算单方成本（`/CBM`），精准识破变相高收。
- **R10 · Stealth Junk Fee & Catch-All Firewall**：拦截与文件费/操作费叠加收取的隐形管理费/系统费、纯本币国内账单违规加收的银行手续费，以及占比 ≥ 15% 的大额模糊兜底费用。
- **R11 · Air Freight & Express FSC / Weight-Break Auditor**：专诊国际空运中偷用快递 `1:200 (÷5000)` 替代 IATA `1:167 (÷6000)` 计泡系数的猫腻，核验偏高空运燃油附加费率（FSC）与安检费（SSC），并在接近 `+45 / +100 / +300 / +500 / +1000 kg` 分界线时提示「靠级计费」省钱空间。
- **R12 · Trade-Lane Geographic, Carbon & Regulatory Coherence Auditor**：校验跨航线错收安全申报费（如欧线错收美线 `AMS`、美线错收欧线 `ENS`、非日/加航线错收 `AFR/ACI`）、跨太平洋/近洋/澳新航线虚收红海/战争风险附加费（`WRS/ERS`）、**非欧线违规加收 2026 欧盟碳排放税（`EU ETS` / `FuelEU Maritime`）**，以及华东/华北 THC 港口违规收取华南专属 `ORC`。
- **R13 · International Freight VAT & Tax-Point Firewall**：依据《财税〔2016〕36号》与欧美出口零税率惯例，拦截在免征增值税的国际海/空运账单中违规加收 6% 发票税点/开票费，或将 >9%（如 13%）货物税率错用于物流服务。
- **R14 · Enterprise Custom Policy Rules Engine（可视化企业审计红线）**：无需手改 JSON，即可在「规则/插件 → 自定义红线 (R14)」可视化配置 4 类企业专属规则（**禁止收费**、**单价封顶**、**单行限额**、**大额审批提醒**），支持按货代/起运港/运输形态精准限定范围，实时作用于单票与月结 SOA，并支持通过零服务器 `#fl-rules=gz...` 链接一键共享给财务/采购团队。
- **R15 · Equipment, Reefer (`40RF`) & Container Coherence Auditor**：拦截普通干箱误收冷柜专属费用（`Reefer Plug-in` / `PTI` / `Genset`）、实时校验账单明细内箱号的 **ISO 6346 校验位**、核验混装柜型（如 `1×20GP + 2×40HQ`）按柜计费数量越界，并在月结 SOA 中自动抓出**跨提单重复计费同一集装箱号**的异常请款。
- **R16 · Historical Ledger Price-Creep Firewall & CFO Spend Intelligence (`v3.1`)**：无需云端数据或正式协议价，自动比对本机 `IndexedDB` 已归档的同货代/同港口/同柜型历史单价中位数，精准预警本地杂费 `≥ +15%` 或主运价 `≥ +35%` 的隐蔽暗涨回潮；台账新增「同航线历史单价漂移追踪」与一键可打印 A4《季度 CFO 运费审计与货代续约评估报告》（含 `PREFERRED` / `WATCHLIST` / `REBID` 决策矩阵与本地 `SHA-256` 存证）。
- **R17 · Cross-Border Express (`DHL/FedEx/UPS`) & China-Europe Railway (`中欧班列 RAIL`) Auditor (`v3.3`)**：全面覆盖海运整柜/拼箱、空运、国际快递 (`EXPRESS`) 与中欧班列 (`RAIL`) 五大运输形态——快递模式专查 `÷5000` 泡重虚报、燃油 >30%、无税款代垫却收关税垫付费、偏远/超长超重 AHS 举证核验；中欧班列模式拦截沿用海运模板错收的 `LSS`/`BAF`/`EU ETS`/`THC`/`VGM`、SMGS 联运单按柜乘倍及与 DOC 重复收费，内置中欧班列实战样本一键体验。
- **R18 · Billing Compliance, Split-Line Cap-Evasion & Late-Interest Firewall (`v3.9`)**：全额拦截处于审计/异议期或信用账期内违规加收的逾期利息/滞纳金（`Late Payment Interest`）；专抓将触发 R14 `MAX_LINE_TOTAL` 企业限额的费用拆分为多行小额（单行均未超限但合并超限）的「化整为零 / 反拆分规避」行为并精确核减超出部分；同时对 `> 14 天` 未经 D&D 逐日核验的按日计费行拉响复核提示。
- **R19 · Ocean Surcharge Distortion, BAF+EBS Double-Dip & Marine Insurance Guard (`v4.4`)**：拦截非 All-In 海运账单同时叠加收取 `BAF` + `EBS` 双重燃油附加费（100% 核减 EBS）；当 `BAF/LSS/PSS/GRI/CIC/EBS/WRS` 合计超出基础海运费 `45%`（可配置）时预警堆砌附加费倒挂；对按比例收取且费率 `> 0.50%`（可配置）的海运货运险核减溢价保费。
- **R20 · Trucking Drop-Off/Waiting, Customs Exam Pass-Through Receipt & LA/LB PierPass Firewall (`v4.5`)**：硬拦截非美西航线错套美西模板加收 `PierPass / TMF`、以及 `LCL / AIR / EXPRESS` 非整柜账单违规收取整柜落箱费或车架费（`Container Drop-Off` / `Chassis`）；对超上限（默认 `$120/柜` 可配置）整柜落箱费与超上限（默认 `$450` 可配置）海关查验/商检/熏蒸实报实销费提示核验官方原始水单；并对拖车压车/待时费（`Waiting Time / Layover`）自动提示索要 GPS 轨迹与进出闸时间戳举证。
- **ESLint-Style `R1–R20` Rule Matrix, Explainable Rule Engine & Threshold Configurator (`v4.1–v4.5`), Input Guardrails & Quick-Fix**：检查器顶部实时展示 20 条规则绿灯通过/命中/停用状态并支持按规则过滤；点击「规则与阈值」可查看全部 20 条规则完整触发逻辑与法规依据、自由开关任意规则并在线调优 16 项核心阈值（与 R14 企业红线无缝联动）；修改单价/数量/单位/汇率即时清除陈旧本币缓存触发全量重算，并对超出合理区间的汇率（如 `USD/CNY` 非 `6.5–8.5`）、按票/按柜数量冲突及极端值（`0`/负值/超大数）给出行内实时拦截与一键修正。针对 R1/R2/R3/R5 与 R12/R15/R17/R18/R19/R20 共 10 类确定性硬错收项提供 **一键试算修正 (`Quick-Fix`) 与撤回 (`Undo`)**，内置 8 套覆盖全部 5 大运输形态（海运整柜/拼箱/空运/跨境快递 DHL/中欧班列/欧线拖查验高附加费）的实战演练样本，并在账单明细每行支持一键「拉黑设为 R14 禁收红线」；月结 SOA 支持一键下载 `.xlsx` 样本模板、提单检索/状态筛选、按 **开船日 ETD 效期 + 目的航线** 精准匹配协议价，并支持**一键批量归档全月提单至本地台账**。
- **Carton Packing, CBM, IATA/Express Chargeable Weight & Three-Way Document Reconciliation (`v3.6`)**：发运参数栏内置「装箱/计费重精算器」与**「三单对碰（商业发票/装箱单 `.xlsx`/`.csv` vs 货代账单）」**抽屉，纯本地提取装箱单总件数、实测毛重、体积 CBM、ISO 6346 箱号清单与贸易术语，自动抓出幽灵箱号串单、超柜量计费与虚报方数/重量，并支持一键回填发运参数联动 R7/R15 重算与复制三单核对函。

### 2. Local Multi-Format File Importer & Auto-Header Extractor (Zero Upload)
- **Global Anywhere Drag-and-Drop**：将任意 `.xlsx` / `.csv` / `.tsv` / 文字型 `.pdf` 货代账单直接拖进浏览器窗口即可触发全本地解析，**自动识别单头参数**（提单号、货代抬头、柜型柜量、起运港、目的航线、贸易术语、体积毛重）并一键回填。
- **Header-Fingerprint Auto-Preset Recall, Multi-Sheet & Multi-File Batch Merge (`v2.9`)**：保存货代列映射预设时自动提取表头指纹，同货代后续账单导入即自动识别命中（即使抬头增减行仍可稳健匹配）；支持单份 `.xlsx` 多工作表勾选合并，以及在月结 SOA 中一次拖入多份独立账单自动提取单头提单号并归并批审。
- **Dirty Excel, Dual-Currency Columns & Merged-Cell SOA Ready**：基于 MIT `ExcelJS` 纯浏览器读取公式值，原生支持中国货代常见的**双币种并列金额列**（`USD金额` + `RMB金额` + `EUR金额`）、**双层合并 ERP 表头**自动融合、**纵向合并提单号单元格**向下填充，以及财务括号负数 `(250.00)` 与冲红/折扣行防误报（禁用含 CVE 的旧版 `.xls`）。
- **CSV (`.csv` / `.tsv`)**：自动兼容 UTF-8 BOM 与国内 Windows Excel 导出的 **GB18030 / GBK** 中文编码。
- **Digital PDF (`.pdf`)**：基于 `pdfjs-dist/legacy` 本地打包 Web Worker 按 `(x, y)` 坐标聚类还原表格。
- **WeChat / Email Paste Parser**：直接粘贴货代微信消息或 Excel 剪贴板，原生识别 `%` 百分比费率（如货运险 `0.85%`、空运燃油 `25%`、税点 `6%`）、`40RF/45HQ` 柜型与负数/括号冲红行 `(250.00)`，带交互式列映射器与常用货代列映射预设保存。

### 3. D&D (Demurrage & Detention) Day-by-Day Verifier & US FMC 46 CFR Part 541 Auditor
- **Interactive Calendar Timeline**：绿色（免箱期）、青色（周末/假日顺延）、虚线（FMC 未放行不计钟）、标记日（抗辩免责日）、琥珀→橙→红（T1/T2/T3+ 阶梯计费日）。
- **US FMC 46 CFR Part 541 Statutory Compliance Engine (OSRA 2022)**：基于纯 UTC 日历精确核查 VOCC / NVOCC **30 个自然日法定开票时限（`§ 541.7`）**、**适格受票主体（`§ 541.4`）**、**最低 30 日异议窗口（`§ 541.8`）**、**6 项法定账单必备要件（`§ 541.6`）** 与 **激励原则（`§ 545.5`）**，自动判定是否触发 `46 CFR § 541.5` 法定免除付款义务。
- **Printable A4 D&D Waiver Letter, Standalone Offline HTML5 D&D Dossier (`v4.6`) & Single-Bill Sync**：支持单柜与多柜批量模式一键生成正式 A4《D&D 逐日核算与豁免抗辩函》（中/英/双语，可一键复制附带 CFR 法律条款的抗辩邮件正文）与零依赖自包含**离线 HTML5 D&D 逐日抗辩存证报告 (`导出离线 HTML` / CLI `freightlint dd --html-out`)**，并可将经日历核定的滞港滞箱金额一键同步至「单票审计」工作台锁定整票核减。
- **Open-Source Carrier Templates, Custom Editor & RFP Free-Time Negotiation Simulator (`v3.7–v4.8`)**：内置 16 套全球枢纽港干箱与冷柜 (`40RF`) 参考模板（覆盖美西/美东/欧洲/英国/新加坡/澳洲/迪拜/温哥华/墨西哥曼萨尼约/东京）及 2026–2027 跨年 12 国港口假日表，支持 `Separate` / `Combined` 阶梯编辑与 **船东免箱期 RFP 谈判敏感性模拟器**——量化「多谈 +3/+5/+7 天免箱期」在港口拥堵时的单天单柜价值与海运费溢价盈亏平衡点，支持竞品船东方案 PK 并一键复制 RFP 谈判摘要。

### 4. Actionable Dispute Exports & Local IndexedDB Ledger
- **Bilingual Dispute Sheet, Printable A4 Claim Letters, Treasury Wire Authorization & ERP GL Accounting Voucher (`v3.8–v3.9`)**：单票与月结 SOA 均支持一键复制交涉话术、正式 A4《Credit Note / 月结核减确认函》打印 PDF、带审计高亮的 `.xlsx` 对账反馈表，以及**《财务多币种付汇核准指令单 (A4)》**——自动将审定应付合并拆解为分币种银行电汇明细（`USD` / `EUR` / `CNY`），结合银行外币电汇手续费自动判定「原币直付省汇损」或「并入本币付更经济」，内嵌遵循 **中国企业会计准则 (`CAS_CN` 金蝶/用友)** 与 **国际会计准则 (`IFRS_GAAP` IAS 2 存货资本化 · SAP/NetSuite/Xero)** 的借贷严格平衡总账凭证分录并支持防公式注入一键导出 **ERP 凭证 CSV**，附三级财务签批栏与 `SHA-256` 存证。
- **Local IndexedDB Ledger, Month-End Freight Accrual & Visual Spend Analytics (`v4.3–v4.7`)**：本地归档历史审计记录，自动生成多币种累计核减总额、货代合规评分卡、**月末运费暂估与异议账龄中心（按会计期间汇总未闭环审定暂估基准、争议待核减敞口与 `0–7d / 8–30d / >30d` 账龄分布，支持一键复制催办清单及导出借贷平衡 `CAS_CN / IFRS_GAAP` 月末暂估总账凭证 CSV）**、**月度运费预算红线与「审计核减拉回预算内 (`saved_by_audit`)」ROI 监控 + 年化节支预测**、**R1–R20 规则核减金额帕累托贡献榜**、**同航线/运输形态单位成本基准（`/40HQ` · `/CBM` · `/KG` 与偏高异常标注）**，支持全量 JSON / 加密 `.flvault` 备份恢复与一键「载入复盘」。
- **Standalone XSS-Hardened Offline HTML5 Audit Dossiers Across All 5 Workbenches (`v4.3–v5.0`)**：单票核减、月结 SOA、多货代比价定标、D&D 逐日抗辩及季度 CFO 续约评估报告 5 大工作台全部支持一键导出零依赖自包含离线 `.html` 审定报告（附 `SHA-256` 存证封条，移动端/微信/桌面直接查阅或打印 A4 PDF），并与无头 CLI `--html-out` / `freightlint report` 完全对齐。
- **PWA Offline Ready**：支持断网离线使用，静态部署于 GitHub Pages / Cloudflare Pages 零成本零运维。

### 5. Power-User Local Extensions (Phase 6)
- **Live Rule Pack Validator, Freshness Guard & Hot-Loader**：在浏览器内直接查看 4 套参考规则包的版本与时效状态（`当前有效` / `半年以上` / `已超一年` / `本地覆盖`），导出、校验并热加载自定义的 `charge-taxonomy.json`、`port-benchmarks.json`、`dd-tariffs.json` 与 `incoterms-matrix.json`（即时生效并可一键还原默认），社区 PR 修改规则文件时 GitHub Actions 自动校验。
- **Optional Local Ollama / BYOK Scanned Bill Extractor**：面对扫描图片型账单或极度杂乱的多语种邮件，可选配置本机 Ollama（`http://localhost:11434` 100% 离线）或个人 OpenAI/DeepSeek API Key 由浏览器直连提取原始费用行，所有财务算数与审计规则仍 100% 由确定性引擎执行。
- **Optional One-Click ECB Public FX Rates**：仅在用户主动点击时从免 Key 公开源 `api.frankfurter.dev` 拉取欧洲央行参考中间价（不发送任何业务数据），断网优雅降级。

### 6. Pre-Booking Forwarder Quote Comparator & Expanded Global Rules (v1.2–v1.7)
- **Forwarder Quote Comparator (`报价对比`)**：支持 **FCL / LCL / AIR / EXPRESS / RAIL** 全部 5 种运输形态同时录入 2–4 家货代报价，按标准科目（含空运 `1:167` / 快递 `1:200` 计泡与中欧班列 `SMGS` 联运单对齐）与同一币种拉齐，自动补估漏报的必备起运港杂费并量化隐性汇率溢价，识别「低主运价漏项报价」；支持一键**复制定标审批摘要**、**导出双 Sheet 比价表 (`.xlsx`)**、**导出离线 HTML5 竞价定标审批表 (`v4.8`)**、沉淀进长期协议库，或锁定为单票事前报价基准。
- **13 APAC Origin Ports + 10 Global Destination Import Ports (`v4.8`)**：除中国及东南亚 13 大出口港外，覆盖洛杉矶 (`USLAX`)、纽约 (`USNYC`)、鹿特丹 (`NLRTM`)、汉堡 (`DEHAM`)、菲力斯托 (`GBFXT`)、墨尔本 (`AUMEL`)、迪拜杰贝阿里 (`AEJEA`)、温哥华 (`CAVAN`)、墨西哥曼萨尼约 (`MXZLO`)、东京 (`JPTYO`) 10 大全球进口目的港基准（DTHC / PierPass / Chassis / ISF / ACI / AFR / Import Customs），全面支持买方端 R6 审计。
- **16 Global Port D&D Reference Templates & 2026–2027 Holiday Presets (`v4.8`)**：含干箱与 `40RF` 冷柜参考阶梯模板（新增迪拜/温哥华/曼萨尼约/东京日元模板），自动合并 2026–2027 跨年欧美亚澳中东拉美 12 国港口法定假日表。

### 7. Multi-Container D&D Batch & Zero-Server Team Collaboration (v1.3)
- **Multi-Container D&D Invoice Importer, Batch FMC `46 CFR § 541.7` Scan & Verifier**：支持直接导入船东/货代 Excel (`.xlsx`)、CSV 或粘贴文本中的多箱号 D&D 账单（内置一键下载 `.xlsx` 模板），逐箱套用免箱期/假日顺延/FMC 未放行重算，实时执行 **ISO 6346 校验位数学验真** 与 **逐箱 US FMC 30 日法定开票期扫描（超期即标注 `§ 541.5` 免付）**，并支持下钻逐日日历及导出双语多柜 A4 抗辩函与 `.xlsx` 核减单。
- **Zero-JSON One-Click Charge Alias Learning (`归类学习`) & Portable `AuditRuleConfig` Governance (`v4.2`)**：账单明细表遇到货代自造暗语（`未识别科目`）时支持一键「归类学习」至 69 项标准科目，无需手改 JSON 即时解锁 R2/R3/R4/R6/R12/R20 与 ERP 科目映射；已学别名及 R1–R20 规则开关/16 项阈值全部打通工作区备份、`.flvault` 加密保险箱、`#fl-rules=` 零服务器团队分享链接与 CLI `--rule-config`。
- **Full Local Workspace Backup, `AES-256-GCM` Encrypted Vault (`.flvault`) & Offline `SHA-256` Verifier (`v3.5`)**：一键导出或恢复包含 `IndexedDB` 历史台账、货代列映射预设、长期协议价目表、企业红线与自定义规则包的明文 JSON 或 **Web Crypto `PBKDF2-SHA256` + `AES-256-GCM` 口令加密 `.flvault` 保险箱**；并内置**离线 `SHA-256` 存证核验器**，输入打印版 A4 核减函或 CFO 报告页脚 16 位指纹即可离线验真防篡改。

### 8. Contract Rate Cards, Forwarder Scorecard & Landed Cost Guard (v1.4–v1.5)
- **Contract Rate Card Manager & Team Share**：在「规则/插件 → 协议价目表库」可视化新建、编辑、删除与微信粘贴长期协议价目表（含有效期到期警示），支持通过零服务器 `#fl-rules=gz...` 链接一键同步给同事，并在单票与月结 SOA 中自动匹配触发 R4 审计。
- **Formal Printable A4 Credit Note Letter, Negotiation Playbook & Counter-Offer Evaluator (`v4.9`), Split-Currency FX Exposure, Multi-SKU Landed Cost Allocation (`v4.0`) & Customs Valuation Reconciler (`v3.2`)**：导出核减单支持在**「正式 A4 核减与 Credit Note 确认函」**、**「财务付汇核准单 + ERP 凭证」**、**「谈判底线与货代还价即时评估器（自动拆分不可让步硬底线 / 推荐达成目标 / 首轮锚点，输入货代承诺 Credit Note 金额即时给出接受/折中/拒绝判定与中英还价话术）」**与**「微信/邮件纯文本」**间自由切换；KPI 汇总条内置可展开的「分币种/汇损拆解」、**「多 SKU 落地运费精确分摊（IAS 2 / CAS 1 最大余额无尾差算法：支持按体积 CBM / 按毛重 KG / 按货值 Value / 按计费重混合 4 基准对比与一键导出 ERP SKU 分摊 CSV）」**以及**「关务完税价格与运费拆分核对器 (WTO Art. 8)」**——支持中国海关 213 号令 (CIF)、美国 CBP `19 CFR § 152.103` (FOB)、欧盟 `UCC Art. 71–72` (CIF)、英国 HMRC 与澳洲 ABF (FOB 关税 / VoTI GST)，采用 `BigInt` 精算依法可扣减目的港费用避免多缴的关税与复利进口增值税，一键复制《报关行运费拆分说明函》。
- **Invoice Revision Diff (`版本复核 v1 → v2`) & Local FIPS `SHA-256` Audit Digest (`v2.8`)**：锁定初版账单（或直接从本地台账选取 v1）后，逐项比对货代发回的更正版 v2 账单，自动标出**已删除 / 已降价 / 未修正争议项**，并重点拦截**“改 A 暗涨 B”**的隐蔽汇率上调与新增杂费（支持一键复制三语《二轮复核催改函》）；全部三类正式 A4 核减函页脚均附带纯本地确定性计算的 **`SHA-256` 防篡改存证摘要**，满足企业财务内控留痕需求。
- **Per-Finding Auditor Resolution & Realized Credit Note Recovery Ledger (`v2.7`)**：在异常检查器中支持对单条发现标记**「认可放行 (Waive)」**或**「待补凭证 (Hold)」**并附批注，实时重算 KPI 应付总额并在正式 A4 核减函底部自动附注「经核准放行备忘」；归档至本地 `IndexedDB` 台账后支持登记**实际追回金额（支持部分折中核减）与 Credit Note / 更正单号**，在货代评分卡与管理层 `.xlsx` 报表中量化各家货代的真实追回率（%）。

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
npm run build:cli      # Bundle headless local CLI into dist-cli/freightlint.mjs
npm run validate:rules # Validate all 4 built-in open-source JSON rule packs
npm run smoke:release  # Verify static SPA bundle, zero trackers, HTTP serve & compiled CLI
npm run preview        # Preview production static bundle locally
```

### Headless Local CLI (v5.0 · 7 Commands: `audit / dd / verify / accrue / report / validate-rules / doctor`)

```bash
npm run build:cli

# Audit a Debit Note and emit Dispute .xlsx + Offline HTML Dossier + ERP GL Voucher CSV + Treasury Wire Slip in one pass
node dist-cli/freightlint.mjs audit ./debit-note.xlsx --port CNNGB --fx USD=7.15 --policies ./company-redlines.json --rule-config ./rule-config.json \
  --out ./out/dispute.xlsx --html-out ./out/audit-dossier.html --gl-out ./out/erp-voucher.csv --gl-standard CAS_CN --payment-out ./out/wire-auth.md --fail-on-error

# Batch-audit an entire folder of invoices as a unified Monthly SOA (.xlsx + SARIF 2.1.0 + IFRS GL CSV)
node dist-cli/freightlint.mjs audit ./may-2026-invoices/ --soa --out ./out/soa-dispute.xlsx --gl-out ./out/soa-gl.csv --gl-standard IFRS_GAAP
node dist-cli/freightlint.mjs audit ./may-2026-invoices/ --soa --format sarif --out ./out/freightlint.sarif

# Audit a China-Europe Rail or Express invoice explicitly via --mode
node dist-cli/freightlint.mjs audit ./rail-bill.xlsx --mode RAIL --fail-on-error

# Verify a printed A4 letter's SHA-256 digest offline against a plaintext backup or AES-256-GCM .flvault
node dist-cli/freightlint.mjs verify ./workspace-backup.flvault --code DF04-914E-C77C-C0D8 --passphrase "your-secret"

# Generate balanced Month-End Freight Accrual GL CSV & dispute aging report from backup or .flvault
node dist-cli/freightlint.mjs accrue ./workspace-backup.flvault --period 2026-12 --standard CAS_CN --out ./out/accrual-gl.csv --passphrase "your-secret"

# Generate standalone offline HTML5 Executive CFO & Forwarder Renewal Dossier from backup or .flvault
node dist-cli/freightlint.mjs report ./workspace-backup.flvault --period 2026-12 --company "Acme Global Trade" --out ./out/cfo-dossier.html --passphrase "your-secret"

# Verify a D&D JSON config or multi-container .xlsx/.csv invoice & export D&D Dispute Workbook (.xlsx) + Offline HTML5 Dossier
node dist-cli/freightlint.mjs dd ./carrier-dd.xlsx --template USLAX_IMPORT_40HQ_SEPARATE --out ./out/dd-dispute.xlsx --html-out ./out/dd-dossier.html --fail-on-error

# Validate all built-in or custom JSON rule packs & run 5-point offline runtime self-check
node dist-cli/freightlint.mjs validate-rules
node dist-cli/freightlint.mjs doctor
```

---

## Architecture / 分层架构

```text
src/
├── domain/                  # 100% pure TypeScript core engine (zero DOM dependency)
│   ├── primitives/          # Fixed-point BigInt Money, UTC IsoDate, ISO 6346 & FIPS SHA-256
│   ├── normalizer/          # Bilingual freight jargon normalizer & zero-JSON alias learner
│   ├── audit/               # Pluggable 20-rule audit pipeline (R1–R20), Resolution, HTML Dossier & v1→v2 Diff
│   ├── accounting/          # IAS 2 / CAS 1 ERP GL Voucher, Month-End Freight Accrual & Hamilton SKU Allocator
│   ├── analytics/           # Historical lane rate-creep, R1–R20 Pareto, Budget ROI & CFO renewal grading
│   ├── customs/             # WTO Art. 8 / US CBP / EU UCC / GACC / AU ABF customs duty-base splitter
│   └── dd/                  # Day-by-day tiered D&D calculator, batch & FMC 46 CFR Part 541 engine
├── cli/                     # Zero-dep headless local CLI (`freightlint audit / dd / verify / accrue / report / validate-rules / doctor`)
├── rules/                   # Community-editable open-source JSON rule packs
│   ├── charge-taxonomy.json
│   ├── incoterms-matrix.json
│   ├── port-benchmarks.json
│   └── dd-tariffs.json
├── importers/               # Lazy-loaded local XLSX, UTF-8/GBK CSV, PDF, auto-preset & multi-sheet merger
├── exporters/               # Bilingual Dispute Sheet generator (Text, A4 Print w/ SHA-256, XLSX)
├── storage/                 # Browser IndexedDB audit ledger, Credit Note tracking & mapping presets
├── demos/                   # 8 realistic built-in disputed scenarios covering all 5 modes (FCL, LCL, AIR, EXPRESS, RAIL, D&D)
└── ui/                      # React 19 + Tailwind CSS v4 bilingual Swiss-ledger workbench UI
scripts/
└── smoke-release.mjs        # Zero-dependency release bundle, privacy & CLI smoke gate
```

---

## Contributing, Security & Releases / 开源共建、安全承诺与版本记录

- Even without writing TypeScript, you can open a 1-file JSON PR to contribute new port benchmarks, 2027+ holiday calendars, carrier D&D templates, or charge aliases — GitHub Actions automatically validates every PR via `freightlint validate-rules`. See [CONTRIBUTING.md](CONTRIBUTING.md).
- Zero-server privacy guarantees and vulnerability disclosure policy: [SECURITY.md](SECURITY.md).
- Release history: [CHANGELOG.md](CHANGELOG.md).

## Disclaimer & License

FreightLint is provided for operational auditing, cost benchmarking, and dispute preparation; final commercial settlement always follows your executed contracts, service agreements, and Bills of Lading.

Licensed under the [MIT License](LICENSE).
