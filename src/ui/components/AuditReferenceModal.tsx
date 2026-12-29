import { useEffect, useRef } from 'react'
import { AlertTriangle, BookOpen, Keyboard, ListChecks, Scale, ShieldCheck, X } from 'lucide-react'
import type { Locale } from '../i18n'

interface AuditReferenceModalProps {
  locale: Locale
  focusDisclaimer?: boolean
  onClose: () => void
}

const RULE_REFERENCE_ITEMS: Array<{
  code: string
  nameZh: string
  nameEn: string
  basisZh: string
  basisEn: string
  catchesZh: string
  catchesEn: string
}> = [
  {
    code: 'R1',
    nameZh: '算术复核',
    nameEn: 'Arithmetic Integrity',
    basisZh: 'BigInt 定点 HALF_UP 金融精算（零浮点漂移）',
    basisEn: 'Exact BigInt HALF_UP fixed-point math (zero IEEE-754 drift)',
    catchesZh: '单价×数量≠原币金额、原币×汇率≠折合本币、隐藏公式篡改',
    catchesEn: 'Unit × Qty ≠ Original amount or Original × FX ≠ Settlement amount',
  },
  {
    code: 'R2',
    nameZh: '重复与暗语重叠',
    nameEn: 'Alias Duplicate & All-In Overlap',
    basisZh: '69 类国际物流标准费用词典、一键归类学习与冲突互斥组',
    basisEn: '69 standardized freight charge aliases, 1-click alias learning & mutual-exclusion groups',
    catchesZh: '中英马甲重复收（THC+码头费 / DOC+AWB / EU ETS+碳排放费）、All-In 下拆收 LSS/PSS',
    catchesEn: 'Bilingual duplicate billing (THC+Terminal / DOC+AWB), All-In surcharge unbundling',
  },
  {
    code: 'R3',
    nameZh: '按票/按柜单位错配',
    nameEn: 'Per-B/L Unit Mismatch',
    basisZh: '班轮及货代行业单证按票计费惯例',
    basisEn: 'Ocean/Air carrier per-B/L documentation & filing convention',
    catchesZh: '多柜单票（如 3×40HQ/1 B/L）把 DOC / AMS / ENS / 报关费按柜乘倍收取',
    catchesEn: 'Per-B/L fees (DOC, AMS, ENS, Customs) multiplied by container count',
  },
  {
    code: 'R4',
    nameZh: '事前报价与协议价偏差',
    nameEn: 'Quote & Contract Rate Card Variance',
    basisZh: '订舱前报价锁定 / 长期签约协议价目表',
    basisEn: 'Pre-booking quote lock & saved Contract Rate Cards',
    catchesZh: '账单单价高于事前报价或合约价、私加未报价的临时杂费',
    catchesEn: 'Unquoted surprise line items and silent unit-price hikes vs contract',
  },
  {
    code: 'R5',
    nameZh: '隐性汇率暗扣',
    nameEn: 'Hidden FX Markup',
    basisZh: 'ECB / 央行参考中间价 + 合同汇差基点阈值 (bps)',
    basisEn: 'Benchmark FX mid-rate + contract tolerance (bps)',
    catchesZh: '货代把 7.15 美金按 7.45 折算人民币等隐性汇差利润（自动量化分币种直付省汇额）',
    catchesEn: 'Inflated invoice FX conversion rates vs market mid-rate',
  },
  {
    code: 'R6',
    nameZh: '术语越界与港杂基准',
    nameEn: 'Incoterms 2020 & Port Benchmarks',
    basisZh: 'ICC Incoterms® 2020 11 术语矩阵 + 13 亚太出口港 + 10 全球进口目的港基准',
    basisEn: 'ICC Incoterms® 2020 11-term matrix + 13 APAC origin & 10 global destination import port benchmarks',
    catchesZh: 'FOB 卖方被收海运费/DTHC、CIF 买方遇目的港 CISF 倒挂、FOB 指定货代港杂暴利',
    catchesEn: 'Cross-boundary Incoterm charges & nominated-forwarder local gouging',
  },
  {
    code: 'R7',
    nameZh: '拼箱/空运计费重泡重',
    nameEn: 'LCL W/M & Air Chargeable Weight',
    basisZh: '海运 1:1000 / 美森 1:363 / IATA 空运 1:167 标准公式',
    basisEn: 'Sea W/M (1:1000), Fast-boat (1:363), IATA Air (1:167 / ÷6000)',
    catchesZh: '虚报拼箱计费方 (CBM) 或空运计费重 (KG)',
    catchesEn: 'Inflated chargeable CBM (LCL) or chargeable KG (Air)',
  },
  {
    code: 'R8',
    nameZh: '跨月重复请款防火墙',
    nameEn: 'Cross-Month Prior-Ledger Firewall',
    basisZh: '浏览器本地 IndexedDB 历史已审台账比对',
    basisEn: 'Local IndexedDB archived ledger cross-screening',
    catchesZh: '上月已审/已付提单号混入次月月结 SOA 被货代二次请款',
    catchesEn: 'Previously audited/settled B/L re-submitted in next month SOA',
  },
  {
    code: 'R9',
    nameZh: '拼箱负海运与目的港陷阱',
    nameEn: 'LCL Zero-Freight & Dest Trap',
    basisZh: 'LCL 退佣倒挂预警 + 目的港拆分杂费单方聚合',
    basisEn: 'LCL negative-freight alert & destination split-fee $/CBM aggregation',
    catchesZh: '低/负海运费背后的目的港高额 CISF/CFS/Handover 拆分高收',
    catchesEn: 'Disguised destination rip-offs split across CISF/CFS/DTHC/DO',
  },
  {
    code: 'R10',
    nameZh: '隐形杂费与大额兜底项',
    nameEn: 'Stealth Junk & Catch-All Fees',
    basisZh: '企业物流合规与费用明细透明化准则',
    basisEn: 'Transparent itemization & duplicate admin-fee firewall',
    catchesZh: '与文件费叠加收取的系统/管理费、纯本币国内单违规收银行手续费、≥15% 模糊兜底项',
    catchesEn: 'Stacked admin/system fees, domestic bank fees, vague ≥15% catch-alls',
  },
  {
    code: 'R11',
    nameZh: '空运 ÷5000 偷换与靠级',
    nameEn: 'Air ÷5000 Swap, FSC & Weight Breaks',
    basisZh: 'IATA TACT 计泡规则与 +45/+100/+300/+500/+1000kg 靠级惯例',
    basisEn: 'IATA TACT ÷6000 divisor & Lower-of-Next-Break rating rules',
    catchesZh: '空运偷用快递 ÷5000 计泡、虚高燃油费率 (FSC)/安检费 (SSC)、临近重量段未靠级',
    catchesEn: 'Courier ÷5000 swap on air cargo, inflated FSC/SSC, weight-break cliffs',
  },
  {
    code: 'R12',
    nameZh: '航线合规与 2026 碳税',
    nameEn: 'Trade-Lane Geo, Security & EU ETS',
    basisZh: '各国海关反恐舱单法规 + 2026 EU ETS / FuelEU Maritime',
    basisEn: 'US AMS/ISF, EU ENS, CA ACI, JP AFR, EU ETS / FuelEU Maritime',
    catchesZh: '跨航线错收 AMS/ENS/ACI/AFR、非红海航线虚收 WRS、非欧线错收 EU ETS、华东收 ORC',
    catchesEn: 'Wrong-lane filings, phantom Red Sea WRS, non-EU ETS carbon tax, non-PRD ORC',
  },
  {
    code: 'R13',
    nameZh: '国际货运免税/税点防线',
    nameEn: 'Freight VAT Exemption Firewall',
    basisZh: '中国《财税〔2016〕36号》/ 欧盟 EU VAT Directive Art. 146',
    basisEn: 'China Circular Caishui [2016] No. 36 & EU VAT Art. 146 zero-rating',
    catchesZh: '免征增值税的国际海/空运违规加收 6% 税点/开票费、错套 13% 货物税率',
    catchesEn: 'Bogus VAT/tax surcharges on zero-rated intl freight or >9% goods VAT',
  },
  {
    code: 'R14',
    nameZh: '企业自定义红线引擎',
    nameEn: 'Company Custom Policy Engine',
    basisZh: '企业内控红线（可视化配置 + 零服务器 #Hash 团队同步）',
    basisEn: 'User-defined compliance policies & zero-server #hash team sharing',
    catchesZh: '禁收灰色加急费、单价/单行封顶、大额财务总监签批阈值（支持按货代/港口限定）',
    catchesEn: 'Custom blocked charges, unit/line caps, approval gates scoped by lane',
  },
  {
    code: 'R15',
    nameZh: '设备、冷柜与箱号一致性',
    nameEn: 'Equipment, Reefer & Container Coherence',
    basisZh: 'ISO 6346 箱号校验位算法 + 干/冷箱设备计费规范',
    basisEn: 'ISO 6346 check-digit standard & Dry/Reefer equipment tariff scope',
    catchesZh: '普通干箱误收冷柜插电/PTI/发电费、箱号校验位错误、混装超柜计费与月结跨提单重复计费同一箱号',
    catchesEn: 'Reefer-only fees on dry cargo, invalid ISO 6346 check digits, mixed-container over-count & SOA cross-B/L duplicate containers',
  },
  {
    code: 'R16',
    nameZh: '历史同航线单价暗涨预警',
    nameEn: 'Historical Ledger Price-Creep Firewall',
    basisZh: '本机 IndexedDB 历史归档台账（同货代/同港口/同柜型单价中位数）',
    basisEn: 'Local IndexedDB historical ledger median unit price on same port & equipment',
    catchesZh: '无正式协议价时，自动对比历史已审单价抓出本地杂费 ≥15% 或主运价 ≥35% 的暗涨回潮',
    catchesEn: 'Flags ≥15% local charge creep or ≥35% main freight spikes against your own prior archived bills',
  },
  {
    code: 'R17',
    nameZh: '国际快递与中欧班列专审',
    nameEn: 'Cross-Border Express & CR Rail Auditor',
    basisZh: 'DHL/FedEx/UPS 附加费规范 + 中欧班列 SMGS 联运计费惯例',
    basisEn: 'DHL/FedEx/UPS surcharge rules & China-Europe Railway SMGS conventions',
    catchesZh: '快递无税款代垫却收垫付费、燃油 >30%、偏远/AHS 举证核验；中欧班列错套海运模板收取 LSS/EU ETS/THC/VGM 与超标口岸换装费',
    catchesEn: 'Express zero-duty disbursement fees, FSC >30%, RAS/AHS proofs; Rail bills wrongly charging sea LSS/EU ETS/THC/VGM or inflated gauge-change fees',
  },
  {
    code: 'R18',
    nameZh: '账期罚息与拆分行规避限额防线',
    nameEn: 'Billing Compliance & Split-Line Evasion Firewall',
    basisZh: '商业信用账期规范 + 企业反拆分（Anti-Smurfing）内控规则',
    basisEn: 'Commercial credit-term compliance & anti-smurfing policy controls',
    catchesZh: '账单异议期内未经授权加收逾期利息/滞纳金、将单笔费用拆分为多行规避 R14 单行封顶、以及 >14 天未核验按日计费项',
    catchesEn: 'Unauthorized late-payment interest/penalties, multi-line split-billing evading R14 line caps, and unverified >14d per-day charges',
  },
  {
    code: 'R19',
    nameZh: '附加费倒挂、双燃油叠收与货运险溢价',
    nameEn: 'Surcharge Ratio, BAF+EBS Double-Dip & Insurance Guard',
    basisZh: '海运燃油单轨计收惯例 + ICC(A) 海运货运一切险市场费率（0.15%–0.35%）',
    basisEn: 'Single-track ocean bunker practice & ICC(A) cargo insurance benchmark',
    catchesZh: '非全包单中同时叠加 BAF 与 EBS 双重燃油费、海运附加费合计超基础运费 45% 倒挂，以及费率 >0.5% 的高价货运险',
    catchesEn: 'Simultaneous BAF+EBS fuel double-dip, ocean surcharges >45% of base freight, and cargo insurance >0.5% rate',
  },
  {
    code: 'R20',
    nameZh: '拖车落箱/压车、查验水单与美西 PierPass 防线',
    nameEn: 'Trucking Drop-Off/Waiting, Exam Receipt & PierPass Firewall',
    basisZh: '洛杉矶/长滩 PierPass 适用范围 + 实报实销查验水单核验与拖车免费装卸窗口惯例',
    basisEn: 'LA/LB PierPass geographic scope, pass-through customs receipt audit & drayage free loading window',
    catchesZh: '非美西航线错收 PierPass、拼箱/空运错收整柜落箱或车架费、超上限落箱/查验/熏蒸无官方水单及压车待时无 GPS 证明',
    catchesEn: 'Non-US_WEST PierPass, LCL/AIR billed container drop-off/chassis, high exam/fumigation fees without receipts & unproven waiting time',
  },
]

export function AuditReferenceModal({
  locale,
  focusDisclaimer = false,
  onClose,
}: AuditReferenceModalProps) {
  const isZh = locale === 'zh'
  const disclaimerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (focusDisclaimer && disclaimerRef.current) {
      disclaimerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [focusDisclaimer])

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-ref-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-zinc-950 text-white">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <h2 id="audit-ref-title" className="text-sm font-semibold tracking-tight text-zinc-950">
                {isZh
                  ? 'FreightLint 审计规则标准手册（R1–R20 依据 · 工作流 · 快捷键）'
                  : 'FreightLint Audit Reference Manual (R1–R20 Basis & Quick Guide)'}
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                {isZh
                  ? '确定性金融与日历审计引擎 · 依据公开国际贸易条款与行业惯例'
                  : '100% deterministic audit & calendar engine grounded in public trade standards'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            aria-label="Close"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {/* 30-Second Quick Start */}
          <section className="rounded-lg border border-zinc-200 bg-zinc-50/80 p-4">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              <ListChecks className="h-4 w-4 text-zinc-600" />
              {isZh ? '标准审单操作流程' : 'Standard Audit Workflow'}
            </h3>
            <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {(isZh
                ? [
                    ['1. 导入或拖拽', '把货代 Excel / CSV / 文字型 PDF 直接拖进浏览器任意位置，或粘贴报价文本；系统自动识别单头与合并提单号。'],
                    ['2. 核对条款参数', '确认 Incoterms 2020、起运港/目的航线与基准汇率（可拉取免 Key ECB 汇率或使用装箱精算器复核 CBM/泡重）。'],
                    ['3. 审定分级告警', '在右侧 R1–R20 检查器逐项核验，支持一键批量试算修正或点击费用行盾牌图标加入企业永久红线。'],
                    ['4. 导出确认函与归档', '生成带公司抬头的正式 A4《Credit Note 核减确认函》或审定 Excel，并存入本地台账开启次月 R8 跨月防重。'],
                  ]
                : [
                    ['1. Drop or Paste', 'Drag any .xlsx/.csv/.pdf Debit Note anywhere onto the window or paste raw WeChat/email lines; headers & merged B/Ls auto-extract.'],
                    ['2. Verify Context', 'Confirm Incoterms 2020, POL/POD/Lane, ETD, and benchmark FX (1-click ECB mid-rate or carton CBM/chargeable weight calculator).'],
                    ['3. Inspect R1–R20', 'Review deterministic findings, run 1-click Quick-Fix simulations, or block junk fees permanently via R14 policies.'],
                    ['4. Export & Archive', 'Print formal A4 Credit Note Claim Letters or styled .xlsx sheets, then archive into IndexedDB for R8 cross-month protection.'],
                  ]
              ).map(([title, desc]) => (
                <div key={title} className="rounded-md border border-zinc-200 bg-white p-3">
                  <p className="font-semibold text-zinc-900">{title}</p>
                  <p className="mt-1 leading-relaxed text-zinc-600">{desc}</p>
                </div>
              ))}
            </div>
          </section>

          {/* R1-R20 Regulatory & Legal Basis Table */}
          <section>
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
              <Scale className="h-4 w-4 text-zinc-600" />
              {isZh
                ? '20 大确定性审计规则依据一览（另含 D&D US FMC 46 CFR Part 541 与 ISO 6346 箱号模 11 验真）'
                : 'R1–R20 Deterministic Rules & Industry Basis (+ FMC 46 CFR Part 541 D&D & ISO 6346 Mod-11)'}
            </h3>
            <div className="mt-2 overflow-x-auto rounded-lg border border-zinc-200">
              <table className="w-full min-w-[640px] border-collapse text-left text-[11px]">
                <thead className="bg-zinc-950 text-white">
                  <tr>
                    <th className="w-12 px-2.5 py-2 font-mono">ID</th>
                    <th className="w-36 px-2.5 py-2">{isZh ? '审计维度' : 'Rule'}</th>
                    <th className="w-56 px-2.5 py-2">{isZh ? '行业规范 / 法规依据' : 'Standard / Legal Basis'}</th>
                    <th className="px-2.5 py-2">{isZh ? '重点拦截实务痛点' : 'Discrepancies Caught'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {RULE_REFERENCE_ITEMS.map((r) => (
                    <tr key={r.code} className="odd:bg-white even:bg-zinc-50/60">
                      <td className="px-2.5 py-2 font-mono font-semibold text-zinc-900">{r.code}</td>
                      <td className="px-2.5 py-2 font-semibold text-zinc-900">
                        {isZh ? r.nameZh : r.nameEn}
                      </td>
                      <td className="px-2.5 py-2 text-zinc-600">{isZh ? r.basisZh : r.basisEn}</td>
                      <td className="px-2.5 py-2 text-zinc-700">
                        {isZh ? r.catchesZh : r.catchesEn}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Keyboard Shortcuts & Zero-Server Guarantee */}
          <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-4">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
                <Keyboard className="h-4 w-4 text-zinc-600" />
                {isZh ? '键盘快捷键' : 'Keyboard Shortcuts'}
              </h3>
              <ul className="mt-2 space-y-1.5 text-[11px] text-zinc-700">
                <li className="flex items-center justify-between">
                  <span>{isZh ? '切换五大工作台（单票 / SOA / 报价对比 / D&D / 台账）' : 'Switch 5 Workbenches'}</span>
                  <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                    Alt + 1..5
                  </kbd>
                </li>
                <li className="flex items-center justify-between">
                  <span>{isZh ? '一键归档当前账单至本地台账' : 'Save Current Audit to Local Ledger'}</span>
                  <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                    Ctrl / ⌘ + S
                  </kbd>
                </li>
                <li className="flex items-center justify-between">
                  <span>{isZh ? '快速打开核减单 / 付汇凭证导出弹窗' : 'Open Dispute Sheet & Export Modal'}</span>
                  <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                    Alt + E
                  </kbd>
                </li>
                <li className="flex items-center justify-between">
                  <span>{isZh ? '打开 / 查看审计规则手册' : 'Open Audit Reference Guide'}</span>
                  <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                    ?
                  </kbd>
                </li>
                <li className="flex items-center justify-between">
                  <span>{isZh ? '关闭当前弹窗' : 'Close Active Modal'}</span>
                  <kbd className="rounded border border-zinc-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                    Esc
                  </kbd>
                </li>
              </ul>
            </div>

            <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-4">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-900">
                <ShieldCheck className="h-4 w-4 text-zinc-600" />
                {isZh ? '本地隐私与零服务器声明' : 'Local-First Privacy Architecture'}
              </h3>
              <p className="mt-2 leading-relaxed text-[11px] text-zinc-600">
                {isZh
                  ? '运价、提单号、协议价目表、企业红线与历史台账全程保存在本机浏览器中（IndexedDB / localStorage），无后端数据库，不向任何第三方上传业务数据。团队共享规则通过纯 URL #Hash Gzip 传输，不经过 HTTP 服务器。'
                  : 'Your freight rates, B/L numbers, contract rate cards, policies, and ledger stay 100% inside your local browser (IndexedDB / localStorage) with zero backend servers. Team sharing uses fragment-only #hash gzip URLs never sent over HTTP.'}
              </p>
            </div>
          </section>

          {/* Formal Legal & Operational Disclaimer */}
          <section
            id="freightlint-disclaimer"
            ref={disclaimerRef}
            className="rounded-lg border border-amber-200/90 bg-amber-50/50 p-4"
          >
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-zinc-950">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              {isZh ? '免责声明与使用边界（Disclaimer & Limitations）' : 'Legal & Operational Disclaimer'}
            </h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-4 text-[11px] leading-relaxed text-zinc-700">
              <li>
                <strong className="text-zinc-900">
                  {isZh ? '非法律、财税或报关专业意见：' : 'Not Legal, Tax, or Customs Advice: '}
                </strong>
                {isZh
                  ? '本工具内置的 R1–R20 审计规则、Incoterms 2020 费用归属映射、US FMC 46 CFR Part 541 校验、关务完税拆分与总账凭证模板仅用于企业内部费用核查与对账准备，不替代执业律师、注册会计师、报关行或海商顾问的专业意见。'
                  : 'Built-in R1–R20 rules, Incoterms 2020 mappings, US FMC 46 CFR Part 541 checks, customs valuation splits, and GL voucher exports are for internal operational auditing only and do not substitute for licensed legal, accounting, customs brokerage, or maritime counsel.'}
              </li>
              <li>
                <strong className="text-zinc-900">
                  {isZh ? '基准数据实效性与商业合约优先：' : 'Benchmarks vs. Executed Contracts: '}
                </strong>
                {isZh
                  ? '内置 23 港口费率基准、16 套 D&D 模板、12 国法定节假日及公开参考汇率来源于开源社区维护的公开资料，港口附加费、免箱期与船东政策可能随时调整；最终费用核减与财务结算请严格以双方签署的正式合同、报价确认单、提单（B/L）条款及官方税单为准。'
                  : 'Port benchmarks (23 ports), D&D tariff templates (16), holiday calendars (12 countries), and public FX references are community-maintained estimates subject to carrier/terminal changes; final billing settlement always follows executed contracts, rate confirmations, Bills of Lading, and official customs notices.'}
              </li>
              <li>
                <strong className="text-zinc-900">
                  {isZh ? '本机数据留存责任：' : 'Local Data Retention: '}
                </strong>
                {isZh
                  ? '因采用纯本地零服务器架构，清理浏览器缓存或更换设备可能导致本地台账丢失，请定期使用「工作区全量备份（.json / .flvault）」妥善存档。'
                  : 'Because all records remain strictly on your device, clearing browser storage or switching devices may erase local ledger data; please export periodic .json or encrypted .flvault backups.'}
              </li>
              <li>
                <strong className="text-zinc-900">
                  {isZh ? '开源协议（MIT · 按现状提供）：' : 'Open-Source Warranty (MIT — AS IS): '}
                </strong>
                {isZh
                  ? '本软件依据 MIT 协议以“现状（AS IS）”免费开源提供，不附带任何明示或暗示的适用性或无差错担保；作者与贡献者不对因使用本工具输出内容引发的商业争议、谈判结果或直接/间接经济损益承担责任。'
                  : 'Provided open-source under the MIT License on an "AS IS" basis without warranty of any kind; the authors and contributors accept no liability for commercial disputes, negotiation outcomes, or financial losses arising from reliance on its outputs.'}
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  )
}
