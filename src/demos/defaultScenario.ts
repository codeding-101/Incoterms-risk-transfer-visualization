import type { BillLineItem, QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'

export interface DemoScenarioSummary {
  id: string
  badgeZh: string
  badgeEn: string
  titleZh: string
  titleEn: string
  summaryZh: string
  summaryEn: string
}

export interface DefaultDemoScenario extends DemoScenarioSummary {
  shipment: ShipmentContext
  billItems: BillLineItem[]
  quoteItems: QuoteBaselineItem[]
}

export const BLANK_SHIPMENT_CONTEXT: ShipmentContext = {
  shipmentRef: 'NEW-2026-001',
  forwarderName: '',
  incoterm: 'FOB',
  userRole: 'seller',
  isNominatedForwarder: false,
  transportMode: 'FCL',
  containerSize: '40HQ',
  containerCount: 1,
  blCount: 1,
  originPortCode: 'CNSHA',
  settlementCurrency: 'CNY',
  benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
  fxMarkupThresholdBps: 150,
}

export const DEFAULT_SINGLE_BILL_DEMO: DefaultDemoScenario = {
  id: 'demo-ngb-fcl-cif',
  badgeZh: 'CIF 宁波整柜',
  badgeEn: 'CIF Ningbo FCL',
  titleZh: 'CIF 宁波整柜（3×40HQ）含事前报价基线合审',
  titleEn: 'CIF Ningbo FCL (3×40HQ) with Pre-Booking Baseline',
  summaryZh: '涵盖：All-In 全包价下重复拆收 LSS/PSS、DOC/AMS 按柜乘倍计费、USD 折算汇率溢价 0.30。',
  summaryEn:
    'With quote baseline: catches LSS/PSS billed over All-In, DOC/AMS billed ×3 containers, +4.20% FX.',
  shipment: {
    shipmentRef: 'NGB-USWC-20260509',
    forwarderName: 'Pacific Link Freight',
    incoterm: 'CIF',
    userRole: 'seller',
    isNominatedForwarder: false,
    transportMode: 'FCL',
    containerSize: '40HQ',
    containerCount: 3,
    blCount: 1,
    originPortCode: 'CNNGB',
    destinationRegion: 'US_WEST',
    settlementCurrency: 'CNY',
    benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
    fxMarkupThresholdBps: 150,
  },
  quoteItems: [
    { id: 'ngb-q1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2400, quantity: 3, unit: 'per_container' },
    { id: 'ngb-q2', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 3, unit: 'per_container' },
    { id: 'ngb-q3', rawName: 'DOC', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl' },
    { id: 'ngb-q4', rawName: 'AMS', currency: 'USD', unitPrice: 35, quantity: 1, unit: 'per_bl' },
    { id: 'ngb-q5', rawName: 'Seal 封条费', currency: 'CNY', unitPrice: 50, quantity: 3, unit: 'per_container' },
    { id: 'ngb-q6', rawName: 'VGM', currency: 'CNY', unitPrice: 80, quantity: 3, unit: 'per_container' },
  ],
  billItems: [
    {
      id: 'ngb-1',
      rawName: 'Ocean Freight All-In',
      currency: 'USD',
      unitPrice: 2400,
      quantity: 3,
      unit: 'per_container',
      billedAmount: 7200,
      billedFxRate: 7.45,
    },
    {
      id: 'ngb-2',
      rawName: 'LSS 低硫燃油附加费',
      currency: 'USD',
      unitPrice: 120,
      quantity: 3,
      unit: 'per_container',
      billedAmount: 360,
      billedFxRate: 7.45,
    },
    {
      id: 'ngb-3',
      rawName: 'THC 起运港码头操作费',
      currency: 'CNY',
      unitPrice: 1150,
      quantity: 3,
      unit: 'per_container',
      billedAmount: 3450,
    },
    {
      id: 'ngb-4',
      rawName: 'DOC 文件费',
      currency: 'CNY',
      unitPrice: 550,
      quantity: 3,
      unit: 'per_container',
      billedAmount: 1650,
    },
    {
      id: 'ngb-5',
      rawName: 'AMS 申报费',
      currency: 'USD',
      unitPrice: 35,
      quantity: 3,
      unit: 'per_container',
      billedAmount: 105,
      billedFxRate: 7.45,
    },
    {
      id: 'ngb-6',
      rawName: 'Seal 封条费',
      currency: 'CNY',
      unitPrice: 50,
      quantity: 3,
      unit: 'per_container',
      billedAmount: 150,
    },
    {
      id: 'ngb-7',
      rawName: 'VGM 称重费',
      currency: 'CNY',
      unitPrice: 80,
      quantity: 3,
      unit: 'per_container',
      billedAmount: 240,
    },
    {
      id: 'ngb-8',
      rawName: 'PSS 旺季附加费',
      currency: 'USD',
      unitPrice: 250,
      quantity: 3,
      unit: 'per_container',
      billedAmount: 750,
      billedFxRate: 7.45,
    },
  ],
}

/**
 * Lightweight metadata for all 8 built-in scenarios so DemoBar renders instantly
 * without bundling the 7 non-default scenario payloads into the initial SPA chunk.
 */
export const DEMO_SCENARIO_CATALOG: DemoScenarioSummary[] = [
  {
    id: 'demo-szx-lcl-fob',
    badgeZh: 'FOB 深圳拼箱',
    badgeEn: 'FOB Shenzhen LCL',
    titleZh: 'FOB 深圳拼箱（6.5 CBM）指定货代本地费用核查',
    titleEn: 'FOB Shenzhen LCL (6.5 CBM) Nominated Forwarder Bill',
    summaryZh: '涵盖：CFS 偏离基准 +144%、DOC 与提单费重复列支、USD 汇差 +5.59%、FOB 术语越界收取 DTHC。',
    summaryEn:
      'Catches +144% inflated CFS, duplicate DOC/B/L fee, +5.59% FX markup, and out-of-scope DTHC.',
  },
  {
    id: DEFAULT_SINGLE_BILL_DEMO.id,
    badgeZh: DEFAULT_SINGLE_BILL_DEMO.badgeZh,
    badgeEn: DEFAULT_SINGLE_BILL_DEMO.badgeEn,
    titleZh: DEFAULT_SINGLE_BILL_DEMO.titleZh,
    titleEn: DEFAULT_SINGLE_BILL_DEMO.titleEn,
    summaryZh: DEFAULT_SINGLE_BILL_DEMO.summaryZh,
    summaryEn: DEFAULT_SINGLE_BILL_DEMO.summaryEn,
  },
  {
    id: 'demo-lax-dd-buyer',
    badgeZh: '美西进口 D&D',
    badgeEn: 'USLAX Import + D&D',
    titleZh: 'CIF 洛杉矶进口目的港账单及 40HQ D&D 滞期核查',
    titleEn: 'CIF Los Angeles Buyer Arrival Bill + 40HQ D&D Dispute',
    summaryZh: '涵盖：目的港 CISF 倒挂、查验费算术差错、海运费越界列支，联动 LA/LB D&D 逐日抗辩核减 $1,335。',
    summaryEn:
      'Catches CIF CISF kickback trap, arithmetic error, duplicate origin freight, plus $1,335 USLAX D&D recovery.',
  },
  {
    id: 'demo-rtm-lcl-trap',
    badgeZh: '拼箱目的港费用',
    badgeEn: 'Rotterdam LCL Dest',
    titleZh: 'CIF 鹿特丹拼箱（5 CBM / 1.2T）目的港拆分费用与计费方核查',
    titleEn: 'CIF Rotterdam Buyer LCL (5 CBM / 1.2T) Destination Fees & W/M Audit',
    summaryZh: '涵盖：目的港 4 项拆分杂费折合 €251/CBM（超参考区间 +153%）、5 CBM 货物按 6.5 CBM 计费（R7）。',
    summaryEn:
      'Catches €251/CBM disguised split destination charges (+153% over ceiling, R9) plus 6.5 vs 5 CBM W/M overbill (R7).',
  },
  {
    id: 'demo-pvg-air-fsc',
    badgeZh: '空运计泡与燃油',
    badgeEn: 'PVG Air Cargo FSC',
    titleZh: 'CIF 上海浦东空运洛杉矶（2.4 CBM / 280 KG）计泡系数与燃油核查',
    titleEn: 'CIF Shanghai PVG Air Cargo (2.4 CBM / 280 KG) Divisor, FSC & AWB Audit',
    summaryZh: '涵盖：快递 1:200 (÷5000) 替代 IATA 1:167 多计 79 KG、燃油费占比 34%、AWB 与 DOC 重复及系统录入费。',
    summaryEn:
      'Catches sneaky courier ÷5000 divisor (+79 KG, R7+R11), 34% inflated Air FSC (R11), AWB/DOC duplicate & stealth system fee.',
  },
  {
    id: 'demo-rail-crexpress',
    badgeZh: '中欧班列 RAIL',
    badgeEn: 'CR Express Rail',
    titleZh: '西安→杜伊斯堡中欧班列（2×40HQ）错套海运附加费与 SMGS 重复收费',
    titleEn: 'Xi’an → Duisburg CR Express Rail (2×40HQ): Sea Surcharge Spillover & SMGS Dup',
    summaryZh:
      '涵盖：中欧班列账单被沿用海运模板误收 LSS 低硫燃油费与 EU ETS 海运碳税 (R17)、SMGS 联运单费按 2 柜乘倍收费 (R3) 且与 DOC 文件费重复计费 (R2)，以及偏高口岸换装费。',
    summaryEn:
      'Demonstrates R17 blocking maritime LSS & EU ETS carbon fees copied onto a Rail bill, R3 per-SMGS multiplied by 2 containers, R2 SMGS + DOC overlap, and elevated border transshipment fee.',
  },
  {
    id: 'demo-eu-surcharge-exam-r18-r20',
    badgeZh: '欧线附加费/拖查验',
    badgeEn: 'EU Surcharge & Exam',
    titleZh: '上海→鹿特丹整柜（2×40HQ）附加费倒挂、滞纳金与美西错收综合演练',
    titleEn: 'Shanghai → Rotterdam FCL (2×40HQ): R18–R20 Surcharge, Penalty & Exam Audit',
    summaryZh:
      '涵盖：审单异议期违规加收滞纳金 (R18)、BAF+EBS 双重燃油叠收 + 附加费占基础运费 52.8% 倒挂 + 0.85% 高价货运险 (R19)、欧线错收美西 PierPass + 超标落箱/海关查验水单核验与压车待时举证 (R20)，支持一键试算修正。',
    summaryEn:
      'Showcases R18 unauthorized late penalty, R19 BAF+EBS double fuel-dip + 52.8% surcharge stuffing + 0.85% insurance markup, and R20 non-USWC PierPass + elevated drop-off/exam receipt & waiting proof, ready for 1-click Quick-Fix.',
  },
  {
    id: 'demo-express-dhl-courier',
    badgeZh: '跨境快递 DHL',
    badgeEn: 'Express DHL/FedEx',
    titleZh: '跨境商业快递（DHL 0.48 CBM / 72kg）泡重虚报、燃油超标与零代垫关税手续费',
    titleEn: 'Cross-Border Express (DHL 0.48 CBM / 72kg): Volumetric Overweight, >30% FSC & Phantom Fees',
    summaryZh:
      '涵盖：快递 ÷5000 泡重应为 96kg 却按 115kg 计费 (R7)、燃油附加费 34.5% 超 30% 上限 (R17a)、无税款代垫却收关税垫付费 (R17b)、误套海运码头操作费 THC (R17c) 及偏远地区派送费邮编举证 (R17d)。',
    summaryEn:
      'Showcases Express ÷5000 chargeable weight audit (115kg vs 96kg, R7), 34.5% FSC (>30% ceiling), zero-duty disbursement fee blocker, maritime THC spillover (R17), and Remote Area postcode proof.',
  },
]
