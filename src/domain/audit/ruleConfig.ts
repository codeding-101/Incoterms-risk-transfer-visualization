import type { AuditCategory } from './types'

export interface AuditRuleThresholds {
  /** R1: Allowed integer minor-unit rounding tolerance (default: 0 = strict exact cent). */
  arithmeticToleranceMinor: number
  /** R5: Hidden FX markup alert threshold in bps (default: 150 = 1.50%). */
  fxMarkupThresholdBps: number
  /** R5: Severe FX markup threshold upgrading warning -> error in bps (default: 300 = 3.00%). */
  fxSevereMarkupBps: number
  /** R7: Chargeable weight/volume overstatement tolerance % (default: 2%). */
  chargeableWeightTolerancePct: number
  /** R9: Buyer LCL destination local charges healthy ceiling USD/CBM (default: 95). */
  lclDestHealthyUsdPerCbm: number
  /** R10: Unrecognized high-value catch-all fee minimum invoice share % (default: 15%). */
  catchAllMinSharePct: number
  /** R11: Air Freight FSC reference ceiling % (default: 25%). */
  airFscMaxPct: number
  /** R13: Statutory logistics service VAT max rate % (default: 9%). */
  maxLogisticsVatPct: number
  /** R16: Historical ledger local-charge price-creep warning threshold % (default: 15%). */
  historicalLocalDriftPct: number
  /** R16: Historical ledger main-carriage price-creep advisory threshold % (default: 35%). */
  historicalMainDriftPct: number
  /** R17: Express courier FSC ceiling % (default: 30%). */
  expressFscMaxPct: number
  /** R18: Unverified per_day charge duration warning threshold in days (default: 14). */
  longPerDayThresholdDays: number
  /** R19: Ocean ancillary surcharges ceiling as % of base ocean freight (default: 45%). */
  maxOceanSurchargeRatioPct: number
  /** R19: Marine cargo insurance maximum market rate % (default: 0.5%). */
  maxCargoInsuranceRatePct: number
  /** R20: Origin container drop-off fee ceiling in USD per container (default: 120). */
  maxDropOffUsdPerCntr: number
  /** R20: Pass-through customs exam / fumigation receipt check ceiling in USD (default: 450). */
  maxPassThroughExamUsd: number
}

export interface AuditRuleConfig {
  /** List of ruleIds (e.g. 'R10_JUNK_AND_ANOMALY_FEE') temporarily disabled by the user. */
  disabledRuleIds: string[]
  /** Partial overrides applied on top of DEFAULT_RULE_THRESHOLDS. */
  thresholds: Partial<AuditRuleThresholds>
}

export const DEFAULT_RULE_THRESHOLDS: AuditRuleThresholds = {
  arithmeticToleranceMinor: 0,
  fxMarkupThresholdBps: 150,
  fxSevereMarkupBps: 300,
  chargeableWeightTolerancePct: 2,
  lclDestHealthyUsdPerCbm: 95,
  catchAllMinSharePct: 15,
  airFscMaxPct: 25,
  maxLogisticsVatPct: 9,
  historicalLocalDriftPct: 15,
  historicalMainDriftPct: 35,
  expressFscMaxPct: 30,
  longPerDayThresholdDays: 14,
  maxOceanSurchargeRatioPct: 45,
  maxCargoInsuranceRatePct: 0.5,
  maxDropOffUsdPerCntr: 120,
  maxPassThroughExamUsd: 450,
}

export const DEFAULT_AUDIT_RULE_CONFIG: AuditRuleConfig = {
  disabledRuleIds: [],
  thresholds: {},
}

export interface ThresholdFieldSpec {
  key: keyof AuditRuleThresholds
  labelZh: string
  labelEn: string
  unit: string
  min: number
  max: number
  step: number
  defaultValue: number
}

export interface RuleCatalogEntry {
  code: string
  ruleId: string
  category: AuditCategory
  shortZh: string
  shortEn: string
  nameZh: string
  nameEn: string
  logicZh: string
  logicEn: string
  basisZh: string
  basisEn: string
  thresholdFields: ThresholdFieldSpec[]
}

export const RULE_CATALOG: readonly RuleCatalogEntry[] = [
  {
    code: 'R1',
    ruleId: 'R1_ARITHMETIC',
    category: 'arithmetic',
    shortZh: '算术',
    shortEn: 'Math',
    nameZh: '行内算术与汇率折算验算',
    nameEn: 'Line Arithmetic & FX Conversion Verification',
    logicZh:
      '采用 BigInt 定点 HALF_UP 精算核验「单价 × 数量 = 原币金额」及「原币金额 × 账单汇率 = 折合本币」，差额超过容差即触发异常并将多收差额计入硬核减。',
    logicEn:
      'Verifies (unitPrice × quantity == billedAmount) and (billedAmount × billedFxRate == billedSettlementAmount) using exact BigInt HALF_UP math; excess beyond tolerance is disputed.',
    basisZh: '财务凭证四舍五入与发票复核规范',
    basisEn: 'Financial Invoice Arithmetic Standard',
    thresholdFields: [
      {
        key: 'arithmeticToleranceMinor',
        labelZh: '允许尾差容差',
        labelEn: 'Rounding Tolerance',
        unit: '分 (minor)',
        min: 0,
        max: 100,
        step: 1,
        defaultValue: 0,
      },
    ],
  },
  {
    code: 'R2',
    ruleId: 'R2_DUPLICATE',
    category: 'duplicate',
    shortZh: '重收',
    shortEn: 'Dup',
    nameZh: '中英文别名重收、互斥与 All-In 拆项拦截',
    nameEn: 'Duplicate Alias, Conflict Group & All-In Double-Billing',
    logicZh:
      '基于 69 项标准物流词典归一化费用名：拦截同科目换马甲重收（如 THC + 码头操作费、SMGS + DOC）、互斥组混收（如华南 THC + ORC），以及 All-In 全包价下另行拆收 LSS/BAF/PSS 等已含附加费（自动排除负值冲红行）。',
    logicEn:
      'Normalizes 69 canonical charges to block duplicate aliases (e.g., THC + Terminal Handling), mutually exclusive pairs (THC + ORC), and surcharges billed on top of All-In freight while respecting negative credit reversals.',
    basisZh: '国际海空铁货运标准费用词典（FreightLint Taxonomy v1.2）',
    basisEn: 'International Freight Charge Taxonomy v1.2',
    thresholdFields: [],
  },
  {
    code: 'R3',
    ruleId: 'R3_UNIT_MISMATCH',
    category: 'unit',
    shortZh: '单位',
    shortEn: 'Unit',
    nameZh: '按票费用错按柜数乘倍检测',
    nameEn: 'Per-B/L Fee Multiplied by Container Count',
    logicZh:
      '当单票多柜（如 3×40HQ / 1 B/L 或中欧班列 1 SMGS）时，核查 DOC、AMS、ENS、EDI、报关费、SMGS 联运单等按票计费科目是否被错误按柜数乘倍计收，精确核减 (实收数量 - 提单票数) × 单价。',
    logicEn:
      'Detects per-B/L or per-SMGS fees (DOC, AMS, ENS, Customs, EDI) erroneously multiplied by container count on multi-container shipments and disputes the excess (qty - blCount) × unitPrice.',
    basisZh: '海运提单 / 中欧班列 SMGS 按票计费惯例',
    basisEn: 'Ocean B/L & Rail SMGS Per-Document Billing Practice',
    thresholdFields: [],
  },
  {
    code: 'R4',
    ruleId: 'R4_QUOTE_VARIANCE',
    category: 'quote',
    shortZh: '报价',
    shortEn: 'Quote',
    nameZh: '事前报价与长期协议价目表比对',
    nameEn: 'Pre-Booking Quote & Contract Rate Card Variance',
    logicZh:
      '将账单逐行对照事前报价或按「货代 + 港口 + 柜型 + ETD 效期」匹配的长期协议价目表，自动抓出未曾报价的新增杂费以及单价高于协议约定的涨价差额。',
    logicEn:
      'Reconciles invoice lines against pre-booking quotes or matched Contract Rate Cards (by forwarder, port, equipment & ETD validity) to flag unquoted add-ons and rate hikes.',
    basisZh: '订舱确认书（Booking Confirmation）与年度运价协议',
    basisEn: 'Booking Confirmation & Annual Contract Rate Cards',
    thresholdFields: [],
  },
  {
    code: 'R5',
    ruleId: 'R5_FX_MARKUP',
    category: 'fx',
    shortZh: '汇差',
    shortEn: 'FX',
    nameZh: '外币折算隐性汇差（暗扣汇率）审计',
    nameEn: 'Hidden Exchange-Rate Markup Auditor',
    logicZh:
      '计算每行外币账单汇率相对基准参考汇率的基点溢价 (账单汇率 - 基准汇率) / 基准汇率 × 10000 bps；超出预警阈值即量化并核减隐性汇差，达到严重阈值升级为硬性错误。',
    logicEn:
      'Computes FX markup in basis points vs benchmark FX rate; flags and disputes hidden FX spread once markup exceeds the warning bps ceiling, escalating to error at the severe ceiling.',
    basisZh: '银行现汇卖出价 / ECB 参考中间价公平结算原则',
    basisEn: 'Fair FX Settlement Benchmark Standard',
    thresholdFields: [
      {
        key: 'fxMarkupThresholdBps',
        labelZh: '汇差预警阈值',
        labelEn: 'Warning Threshold',
        unit: 'bps (150=1.5%)',
        min: 10,
        max: 1000,
        step: 10,
        defaultValue: 150,
      },
      {
        key: 'fxSevereMarkupBps',
        labelZh: '硬性错误阈值',
        labelEn: 'Severe Error Cap',
        unit: 'bps (300=3.0%)',
        min: 50,
        max: 2000,
        step: 25,
        defaultValue: 300,
      },
    ],
  },
  {
    code: 'R6',
    ruleId: 'R6_INCOTERM_BENCHMARK',
    category: 'incoterm',
    shortZh: '术语',
    shortEn: 'Term',
    nameZh: 'Incoterms 2020 费用边界与全球港口港杂基准',
    nameEn: 'Incoterms 2020 Cost Boundary & Port Local Benchmarks',
    logicZh:
      '按 11 个 Incoterms 2020 术语校验买卖方费用越界（如 FOB 卖方被收海运费/DTHC），并结合亚太 13 大出口港及欧美澳 6 大目的港基准体检 FOB 指定货代港杂暴利。',
    logicEn:
      'Enforces all 11 Incoterms 2020 seller/buyer cost boundaries and benchmarks origin/destination local charges against 19 global port reference ceilings (with stricter FOB nominated-forwarder checks).',
    basisZh: 'ICC Incoterms® 2020 及全球港口公开港杂区间',
    basisEn: 'ICC Incoterms® 2020 & Global Port Reference Benchmarks',
    thresholdFields: [],
  },
  {
    code: 'R7',
    ruleId: 'R7_CHARGEABLE_WEIGHT',
    category: 'weight_volume',
    shortZh: '泡重',
    shortEn: 'W/M',
    nameZh: 'LCL 计费方与空运/快递计费重（泡重）核验',
    nameEn: 'LCL Volume & Air/Express Chargeable Weight Audit',
    logicZh:
      '依据实测体积 CBM、实际毛重 KG 与渠道计泡比（海运拼箱 1:1000 / 空运 IATA 1:167 / 快递 1:200）算出标准计费量；当账单计费量超出标准量 + 容差比例时核减虚报差额。',
    logicEn:
      'Computes standard chargeable volume/weight from actual CBM, gross KG, and mode volumetric ratio (1:1000 LCL, 1:167 Air, 1:200 Express); disputes billed excess above the tolerance buffer.',
    basisZh: '海运拼箱 W/M 计费规则与 IATA TACT 泡重标准',
    basisEn: 'LCL W/M Revenue Ton & IATA TACT Volumetric Standards',
    thresholdFields: [
      {
        key: 'chargeableWeightTolerancePct',
        labelZh: '尺码/重量复核容差',
        labelEn: 'Measurement Tolerance',
        unit: '%',
        min: 0,
        max: 20,
        step: 1,
        defaultValue: 2,
      },
    ],
  },
  {
    code: 'R8',
    ruleId: 'R8_PRIOR_LEDGER_DUP',
    category: 'prior_duplicate',
    shortZh: '跨月',
    shortEn: 'Prior',
    nameZh: '本地历史台账跨月重复请款防火墙',
    nameEn: 'Cross-Month Prior-Ledger Duplicate Billing Firewall',
    logicZh:
      '自动比对浏览器本地 IndexedDB 已归档台账，若同一提单号（B/L / AWB）的同费用科目在历史月份已请款归档，即时发出跨月重复请款硬性拦截。',
    logicEn:
      'Cross-checks current shipment references and charges against archived local IndexedDB history to block repeat billing of already-audited B/Ls in subsequent months.',
    basisZh: '企业应付账款（AP）防重复付款内控规范',
    basisEn: 'Accounts Payable Anti-Duplicate Payment Control',
    thresholdFields: [],
  },
  {
    code: 'R9',
    ruleId: 'R9_LCL_DEST_TRAP',
    category: 'lcl_trap',
    shortZh: '拼箱',
    shortEn: 'LCL',
    nameZh: 'LCL 零/负海运费与目的港拆分高收（CISF）陷阱检测',
    nameEn: 'LCL Zero/Negative Freight & Disguised Destination Rip-Off',
    logicZh:
      '卖方端预警 ≤ $10/CBM 或负海运费背后的目的港倒挂风险；买方端聚合全部目的港杂费（CISF/CFS/DTHC/Handover/DO）折算单方成本，超出健康每方上限即提示核减。',
    logicEn:
      'Warns sellers on subsidized <= $10/CBM LCL quotes and aggregates all buyer destination local fees into a unified $/CBM total to expose disguised CISF kickback gouging.',
    basisZh: '国际海运拼箱目的港费用透明惯例',
    basisEn: 'International LCL Destination Charge Transparency Standard',
    thresholdFields: [
      {
        key: 'lclDestHealthyUsdPerCbm',
        labelZh: '目的港杂费健康上限',
        labelEn: 'Healthy Dest Ceiling',
        unit: 'USD/CBM',
        min: 30,
        max: 300,
        step: 5,
        defaultValue: 95,
      },
    ],
  },
  {
    code: 'R10',
    ruleId: 'R10_JUNK_AND_ANOMALY_FEE',
    category: 'junk_fee',
    shortZh: '杂费',
    shortEn: 'Junk',
    nameZh: '隐形管理杂费、纯本币银行费与大额模糊兜底费拦截',
    nameEn: 'Stealth Admin Junk Fee, Domestic Bank Fee & Catch-All Guard',
    logicZh:
      '拦截纯本币国内账单违规转嫁的银行汇款费、已收 DOC/操作费时叠加的系统费/管理费/归档费，以及不在标准词典且占比超过阈值的大额模糊兜底费用。',
    logicEn:
      'Blocks bank wire fees on pure domestic invoices, redundant system/admin/archive fees stacked atop DOC/Handling, and unrecognized catch-all fees exceeding the invoice share ceiling.',
    basisZh: '供应链费用明晰化与第三方实付凭据审核要求',
    basisEn: 'Logistics Fee Itemization & Third-Party Receipt Policy',
    thresholdFields: [
      {
        key: 'catchAllMinSharePct',
        labelZh: '大额模糊费占比触发线',
        labelEn: 'Unknown Fee Share Floor',
        unit: '%',
        min: 5,
        max: 50,
        step: 1,
        defaultValue: 15,
      },
    ],
  },
  {
    code: 'R11',
    ruleId: 'R11_AIR_FSC_WEIGHT_BREAK',
    category: 'air_surcharge',
    shortZh: '空运',
    shortEn: 'Air',
    nameZh: '空运偷换 ÷5000 泡重、燃油/安检费率与靠级省钱优化',
    nameEn: 'Air Divisor Substitution, FSC/SSC Ceilings & Weight-Break Optimizer',
    logicZh:
      '诊断空运偷用快递 ÷5000 (1:200) 替代 IATA ÷6000 (1:167) 计泡系数的虚增重量，核验偏高空运燃油附加费率（FSC）与安检费（SSC），并提示接近 +45/+100/+300/+500/+1000kg 时的靠级计费空间。',
    logicEn:
      'Detects sneak ÷5000 divisor substitution on IATA air freight, audits elevated Air FSC % and SSC $/kg, and alerts shippers near +45/+100/+300/+500/+1000kg breaks.',
    basisZh: 'IATA TACT 空运计费规范与航司燃油指数',
    basisEn: 'IATA TACT Air Cargo Rules & Carrier Fuel Index',
    thresholdFields: [
      {
        key: 'airFscMaxPct',
        labelZh: '空运燃油费参考上限',
        labelEn: 'Air FSC Reference Cap',
        unit: '%',
        min: 10,
        max: 60,
        step: 1,
        defaultValue: 25,
      },
    ],
  },
  {
    code: 'R12',
    ruleId: 'R12_TRADE_LANE_GEO_AUDIT',
    category: 'trade_lane',
    shortZh: '航线',
    shortEn: 'Lane',
    nameZh: '跨航线安全申报费、红海战险与 2026 欧盟碳税（EU ETS）地理校验',
    nameEn: 'Trade-Lane Security Filing, War Risk & 2026 EU ETS Coherence',
    logicZh:
      '核查地理航线一致性：拦截欧线错收美线 AMS、美线错收欧线 ENS、非日/加航线错收 AFR/ACI、非红海航线虚收战险 WRS、非欧线错收 2026 欧盟碳排放税 EU ETS / FuelEU 及华东华北错收华南 ORC。',
    logicEn:
      'Validates geographic coherence across trade lanes: blocks US AMS on EU lanes, EU ENS on US lanes, EU ETS / FuelEU carbon surcharges on non-EU lanes, and South China ORC at Northern ports.',
    basisZh: 'US CBP AMS / EU ICS2 ENS / 2026 EU ETS 100% 碳配额法规',
    basisEn: 'US CBP AMS, EU ICS2 ENS & 2026 EU ETS Maritime Directive',
    thresholdFields: [],
  },
  {
    code: 'R13',
    ruleId: 'R13_FREIGHT_VAT_TAX_AUDIT',
    category: 'tax_vat',
    shortZh: '税点',
    shortEn: 'VAT',
    nameZh: '国际货运免征增值税与超法定税率防火墙',
    nameEn: 'International Freight VAT-Exemption & Statutory Cap Firewall',
    logicZh:
      '拦截将高于法定物流服务税率上限（默认 9%，如错用 13% 货物税率）套用于货运代理账单的硬性多收，并对免征增值税的国际海/空运账单违规加收 6% 开票税点发出警示。',
    logicEn:
      'Blocks goods-rate VAT exceeding the statutory logistics cap (default 9%, e.g., 13% error) and flags VAT/tax-point surcharges added to 0% exempt international ocean/air freight.',
    basisZh: '《财税〔2016〕36号》国际货运代理免税政策及欧美出口零税率规则',
    basisEn: 'China Caishui [2016] No. 36 & EU/UK 0% Export Freight VAT Rules',
    thresholdFields: [
      {
        key: 'maxLogisticsVatPct',
        labelZh: '物流服务法定最高税率',
        labelEn: 'Statutory Logistics VAT Cap',
        unit: '%',
        min: 3,
        max: 20,
        step: 1,
        defaultValue: 9,
      },
    ],
  },
  {
    code: 'R14',
    ruleId: 'R14_CUSTOM_POLICY',
    category: 'custom_policy',
    shortZh: '红线',
    shortEn: 'Policy',
    nameZh: '企业自定义审计红线引擎（禁收 / 封顶 / 限额 / 审批）',
    nameEn: 'Enterprise Custom Policy Rules Engine',
    logicZh:
      '执行企业在「自定义红线 (R14)」中配置的所有启用规则（禁止收费、单价封顶、单行总价限额、大额审批提醒），支持按货代名称、起运港与运输形态精准限定生效范围。',
    logicEn:
      'Enforces all user-configured enterprise policies (Forbid Charge, Max Unit Price, Max Line Total, Approval Threshold) scoped by forwarder, origin port, and transport mode.',
    basisZh: '企业内部采购合规与财务付款审批制度',
    basisEn: 'Internal Corporate Procurement & AP Compliance Policy',
    thresholdFields: [],
  },
  {
    code: 'R15',
    ruleId: 'R15_EQUIPMENT_AND_CONTAINER_AUDIT',
    category: 'equipment',
    shortZh: '设备',
    shortEn: 'Equip',
    nameZh: '冷柜专属费误收、ISO 6346 箱号验真与混装/跨单重箱检测',
    nameEn: 'Reefer Surcharge Guard, ISO 6346 Check Digit & Equipment Coherence',
    logicZh:
      '拦截普通干箱误收冷柜插电/PTI/发电机费，数学校验账单内箱号的 ISO 6346 第 11 位校验码，核查混装柜型按柜数量越界，并在月结 SOA 中抓出跨提单重复计费同一箱号。',
    logicEn:
      'Blocks reefer surcharges on dry containers, mathematically validates ISO 6346 container check digits, verifies mixed equipment counts, and catches duplicate container billing across SOA B/Ls.',
    basisZh: 'ISO 6346 集装箱识别码国际标准',
    basisEn: 'ISO 6346 Freight Container Coding & Identification Standard',
    thresholdFields: [],
  },
  {
    code: 'R16',
    ruleId: 'R16_HISTORICAL_PRICE_DRIFT',
    category: 'historical_drift',
    shortZh: '暗涨',
    shortEn: 'Drift',
    nameZh: '历史台账同航线单价隐蔽暗涨（Price-Creep）追踪',
    nameEn: 'Historical Ledger Price-Creep Firewall',
    logicZh:
      '在未附协议价时，自动对比本机 IndexedDB 历史归档中同货代/同港口/同柜型的历史单价中位数；本地杂费涨幅超过本地阈值或主运价涨幅超过主运阈值时自动预警。',
    logicEn:
      'Compares unquoted unit prices against your own locally archived median prices on the same port/mode/equipment lane, alerting when local or main-carriage rates creep above thresholds.',
    basisZh: '历史成交价中位数偏离度统计控制',
    basisEn: 'Historical Median Rate-Drift Statistical Control',
    thresholdFields: [
      {
        key: 'historicalLocalDriftPct',
        labelZh: '港杂暗涨预警线',
        labelEn: 'Local Charge Creep Alert',
        unit: '%',
        min: 5,
        max: 100,
        step: 5,
        defaultValue: 15,
      },
      {
        key: 'historicalMainDriftPct',
        labelZh: '主运价暴涨提醒线',
        labelEn: 'Main Freight Spike Alert',
        unit: '%',
        min: 10,
        max: 150,
        step: 5,
        defaultValue: 35,
      },
    ],
  },
  {
    code: 'R17',
    ruleId: 'R17_EXPRESS_AND_RAIL_AUDIT',
    category: 'express_rail',
    shortZh: '快铁',
    shortEn: 'Exp/Rail',
    nameZh: '国际快递（DHL/FedEx/UPS）与中欧班列（RAIL）专项审计',
    nameEn: 'Cross-Border Express & China-Europe Railway Auditor',
    logicZh:
      '快递模式核查燃油超上限、无税款代垫却收关税垫付费、偏远/AHS 举证及海运杂费错收；中欧班列模式拦截沿用海运模板错收的 LSS/BAF/EU ETS/THC/VGM 并校验口岸换装费合理上限。',
    logicEn:
      'Express mode audits FSC caps, bogus duty disbursement fees, and maritime fee bleed; Rail mode blocks sea-only surcharges (LSS/BAF/EU ETS/THC/VGM) and audits border gauge-change fees.',
    basisZh: '国际商业快递费率规则与中欧班列 SMGS 国际铁路联运协定',
    basisEn: 'Global Express Tariffs & SMGS International Rail Agreement',
    thresholdFields: [
      {
        key: 'expressFscMaxPct',
        labelZh: '国际快递燃油上限',
        labelEn: 'Express FSC Ceiling',
        unit: '%',
        min: 10,
        max: 60,
        step: 1,
        defaultValue: 30,
      },
    ],
  },
  {
    code: 'R18',
    ruleId: 'R18_BILLING_COMPLIANCE_AUDIT',
    category: 'billing_compliance',
    shortZh: '合规',
    shortEn: 'Split',
    nameZh: '逾期滞纳金拦截、反拆分规避限额与超长按日计费核验',
    nameEn: 'Late-Interest Firewall, Anti-Smurfing Split-Line & Extended Per-Day Check',
    logicZh:
      '全额拦截审单/异议期违规加收的逾期滞纳金；联动 R14 单行限额抓出拆分为多行小额（单行未超但合并超限）的反拆分规避行为；并对超长按日计费行提示联动 D&D 逐日核验。',
    logicEn:
      'Blocks unilateral late-payment interest, catches charges split across 2+ lines to evade R14 MAX_LINE_TOTAL ceilings, and flags extended per_day lines exceeding the day threshold.',
    basisZh: '商业账单合规结算与反拆分审批（Anti-Smurfing）内控准则',
    basisEn: 'Commercial Billing Compliance & Anti-Smurfing AP Controls',
    thresholdFields: [
      {
        key: 'longPerDayThresholdDays',
        labelZh: '按日计费复核警戒天数',
        labelEn: 'Per-Day Verification Alert',
        unit: '天 (days)',
        min: 3,
        max: 60,
        step: 1,
        defaultValue: 14,
      },
    ],
  },
  {
    code: 'R19',
    ruleId: 'R19_SURCHARGE_AND_INSURANCE_AUDIT',
    category: 'surcharge_insurance',
    shortZh: '附加费',
    shortEn: 'Surchg',
    nameZh: '海运附加费倒挂、双燃油叠收（BAF+EBS）与货运险溢价拦截',
    nameEn: 'Ocean Surcharge Distortion, BAF+EBS Double-Dip & Marine Insurance Guard',
    logicZh:
      '非 All-In 海运账单中：拦截同时叠加收取 BAF 燃油费与 EBS 紧急燃油费的双重燃油计费（100% 核减 EBS）；当 BAF/LSS/PSS/GRI/CIC/EBS/WRS 合计超出基础海运费配置比例（默认 45%）时预警拆项加价；对按比例收取且费率超上限（默认 0.50%）的货运险核减溢价保费。',
    logicEn:
      'On non-All-In ocean bills: blocks simultaneous BAF + EBS double fuel dipping (100% EBS credit), alerts when combined surcharges exceed the configured % of base ocean freight (default 45%), and disputes marine cargo insurance billed above the market rate cap (default 0.50%).',
    basisZh: '海运燃油附加费单轨计收惯例与 ICC(A) 货运一切险市场费率区间（0.15%–0.35%）',
    basisEn: 'Ocean Single-Track Bunker Practice & ICC(A) Marine Cargo Insurance Benchmark (0.15%–0.35%)',
    thresholdFields: [
      {
        key: 'maxOceanSurchargeRatioPct',
        labelZh: '附加费占基础运费警戒比',
        labelEn: 'Surcharge / Base Freight Cap',
        unit: '%',
        min: 15,
        max: 100,
        step: 5,
        defaultValue: 45,
      },
      {
        key: 'maxCargoInsuranceRatePct',
        labelZh: '海运货运险费率上限',
        labelEn: 'Marine Insurance Rate Cap',
        unit: '%',
        min: 0.1,
        max: 3,
        step: 0.05,
        defaultValue: 0.5,
      },
    ],
  },
  {
    code: 'R20',
    ruleId: 'R20_TRUCKING_EXAM_AND_PORT_FEE_AUDIT',
    category: 'trucking_exam',
    shortZh: '拖查验',
    shortEn: 'Truck/Exam',
    nameZh: '拖车压车/落箱、查验实报实销与美国码头费防火墙',
    nameEn: 'Trucking Drop-Off/Waiting, Customs Exam Receipt & PierPass Firewall',
    logicZh:
      '拦截非美西航线错收洛杉矶/长滩专属 PierPass 费（100% 核减）及非整柜（LCL/空运/快递）误收落箱费/车架费；对超出可配置上限的整柜落箱费与海关查验/熏蒸实报实销费用拉响原单凭证核验；对拖车压车/待时费要求提供 GPS 及工厂/码头进出闸时间凭据。',
    logicEn:
      'Blocks US-West-only PierPass fees on non-USWC lanes (100% credit) and container drop-off/chassis fees on non-FCL shipments; flags elevated drop-off and customs exam/fumigation fees for third-party receipt audit; requests GPS/gate-timestamp proof on trucking waiting fees.',
    basisZh: '美西 PierPass 地理适用规范、集装箱拖车实务与海关查验实报实销凭据要求',
    basisEn: 'LA/LB PierPass Scope, Drayage Standards & Pass-Through Customs Exam Receipt Policy',
    thresholdFields: [
      {
        key: 'maxDropOffUsdPerCntr',
        labelZh: '单柜落箱费参考上限',
        labelEn: 'Drop-Off Cap / Cntr',
        unit: 'USD',
        min: 40,
        max: 400,
        step: 10,
        defaultValue: 120,
      },
      {
        key: 'maxPassThroughExamUsd',
        labelZh: '查验/熏蒸实付凭据核验线',
        labelEn: 'Exam Receipt Gate',
        unit: 'USD',
        min: 100,
        max: 2000,
        step: 50,
        defaultValue: 450,
      },
    ],
  },
] as const

const FIELD_BOUNDS = new Map<keyof AuditRuleThresholds, { min: number; max: number }>()
for (const entry of RULE_CATALOG) {
  for (const field of entry.thresholdFields) {
    FIELD_BOUNDS.set(field.key, { min: field.min, max: field.max })
  }
}

/**
 * Resolves a complete, bounds-clamped AuditRuleThresholds object from partial user overrides.
 */
export function resolveRuleThresholds(config?: AuditRuleConfig): AuditRuleThresholds {
  const out: AuditRuleThresholds = { ...DEFAULT_RULE_THRESHOLDS }
  if (!config?.thresholds) return out

  for (const key of Object.keys(DEFAULT_RULE_THRESHOLDS) as Array<keyof AuditRuleThresholds>) {
    const raw = config.thresholds[key]
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue
    const bounds = FIELD_BOUNDS.get(key)
    out[key] = bounds ? Math.min(bounds.max, Math.max(bounds.min, raw)) : raw
  }

  // Ensure severe FX threshold is never lower than warning FX threshold
  if (out.fxSevereMarkupBps < out.fxMarkupThresholdBps) {
    out.fxSevereMarkupBps = out.fxMarkupThresholdBps
  }
  return out
}

/**
 * Counts how many custom threshold overrides differ from defaults.
 */
export function countCustomizedThresholds(config?: AuditRuleConfig): number {
  if (!config?.thresholds) return 0
  const resolved = resolveRuleThresholds(config)
  let count = 0
  for (const key of Object.keys(DEFAULT_RULE_THRESHOLDS) as Array<keyof AuditRuleThresholds>) {
    if (resolved[key] !== DEFAULT_RULE_THRESHOLDS[key]) count += 1
  }
  return count
}
