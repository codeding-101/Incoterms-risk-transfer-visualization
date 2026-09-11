// Incoterms 2020 责任矩阵数据
//
// 经典脚本而非 ES module：NODE_ORDER 与 TERMS 声明在顶层作用域，由后加载的
// app.js 直接读取。这样双击 index.html（file:// 协议）也能运行——file:// 下
// 浏览器会以 CORS 为由拒绝加载 module 脚本。
//
// responsibilities 用 10 位模式串生成，顺序与 NODE_ORDER 一致：
// S = 该节点的费用/操作由卖方承担，B = 由买方承担。
// 模式串可直接与 PLAN.md 里的责任矩阵表逐字对照。

const NODE_ORDER = [
  'seller-factory',    // 1 卖方工厂
  'loading',           // 2 装货
  'export-clearance',  // 3 出口清关
  'carrier',           // 4 承运人
  'on-board',          // 5 装船
  'main-carriage',     // 6 国际运输
  'destination-port',  // 7 目的港
  'import-clearance',  // 8 进口清关
  'duties',            // 9 缴税
  'destination',       // 10 目的地
]

const split = (pattern) =>
  Object.fromEntries(
    NODE_ORDER.map((node, index) => [node, pattern[index] === 'S' ? 'seller' : 'buyer']),
  )

const TERMS = {
  EXW: {
    name: 'Ex Works',
    nameZh: '工厂交货',
    mode: 'any',
    responsibilities: split('SBBBBBBBBB'),
    riskTransfer: 'seller-factory',
    note: '卖方只需在自己的场所把货物备好（包装、标记），既不负责装货，也不办理出口清关。买方从卖方场所提货起，承担全部运输、手续与费用。',
    contrast: '费用与风险在卖方工厂一并转移，是两者完全重合的一端。注意出口清关由买方办理，而买方通常不是出口国居民，这是 EXW 在实务中最常出问题的地方。',
  },

  FCA: {
    name: 'Free Carrier',
    nameZh: '货交承运人',
    mode: 'any',
    responsibilities: split('SSSSBBBBBB'),
    riskTransfer: 'carrier',
    note: '卖方办理出口清关，并把货物交给买方指定的承运人；若在卖方场所交货，卖方还要负责装上承运人的运输工具。买方承担主运费及之后的全部环节。',
    contrast: '费用与风险同在「交给承运人」这一节点转移，两者重合。',
  },

  FAS: {
    name: 'Free Alongside Ship',
    nameZh: '装运港船边交货',
    mode: 'sea',
    responsibilities: split('SSSSBBBBBB'),
    riskTransfer: 'on-board',
    note: '卖方办理出口清关，把货物运到装运港船边；装船由买方负责。风险在货物置于船边时转移给买方。本图以「装船」节点承载船边这一位置，装船动作本身已属买方责任。',
    contrast: '费用与风险都在船边一并转移，两者重合。',
  },

  FOB: {
    name: 'Free On Board',
    nameZh: '装运港船上交货',
    mode: 'sea',
    responsibilities: split('SSSSSBBBBB'),
    riskTransfer: 'on-board',
    note: '卖方办理出口清关并负责装船，费用付到货物装上船为止。主运费与保险由买方自行安排。',
    contrast: '费用与风险都在装船完成时转移，是「两者一致」的标准样本。',
  },

  CFR: {
    name: 'Cost and Freight',
    nameZh: '成本加运费',
    mode: 'sea',
    responsibilities: split('SSSSSSBBBB'),
    riskTransfer: 'on-board',
    note: '卖方支付到目的港的海运费，但风险在装船完成时就已经转给买方。保险由买方自行安排。',
    contrast: '卖方付钱到国际运输（第 6 节），风险却在装船（第 5 节）就转走了——付款范围与风险范围在这里第一次分叉。',
  },

  CIF: {
    name: 'Cost, Insurance and Freight',
    nameZh: '成本、保险费加运费',
    mode: 'sea',
    insurance: 'ICC (C)',
    responsibilities: split('SSSSSSBBBB'),
    riskTransfer: 'on-board',
    note: '在 CFR 基础上，卖方还必须投保货运险并支付保费，Incoterms 2020 要求的最低险别为协会货物条款 ICC (C)。保单的索赔权归买方。',
    contrast: '卖方付运费又付保费，一直付到目的港，风险却在装船就转走。「卖方负责保险，所以风险也在卖方」是最常见的误解——卖方只出保费，货在海上出事要由买方凭保单向保险公司索赔。',
  },

  CPT: {
    name: 'Carriage Paid To',
    nameZh: '运费付至',
    mode: 'any',
    responsibilities: split('SSSSSSBBBS'),
    riskTransfer: 'carrier',
    note: '卖方办理出口清关，并支付到指定目的地的全程运费。风险在货物交给第一承运人时就转移给买方。',
    contrast: '卖方付钱到目的地（第 10 节），风险却在交给承运人（第 4 节）就走了——比 CFR/CIF 分叉得更早。多式联运下最常用。',
  },

  CIP: {
    name: 'Carriage and Insurance Paid To',
    nameZh: '运费和保险费付至',
    mode: 'any',
    insurance: 'ICC (A)',
    responsibilities: split('SSSSSSBBBS'),
    riskTransfer: 'carrier',
    note: '在 CPT 基础上，卖方还须投保并支付保费，Incoterms 2020 要求至少按 ICC (A) 一切险投保，险别要求高于 CIF。风险同样在交给第一承运人时转移。',
    contrast: '与 CPT 一样是「付到目的地、风险在承运人」，但卖方被强制投保的险别更高。',
  },

  DAP: {
    name: 'Delivered At Place',
    nameZh: '目的地交货',
    mode: 'any',
    responsibilities: split('SSSSSSSBBS'),
    riskTransfer: 'destination',
    note: '卖方负责把货运到指定目的地，在目的地置于买方处置之下即完成交货，卸货由买方负责。进口清关与税费也由买方承担。',
    contrast: '卖方把货送到目的地（第 10 节），却跳过进口清关与缴税（第 8、9 节）——责任链条在终点前留了一个缺口，需要买方补齐。',
  },

  DPU: {
    name: 'Delivered at Place Unloaded',
    nameZh: '卸货地交货',
    mode: 'any',
    responsibilities: split('SSSSSSSBBS'),
    riskTransfer: 'destination',
    tags: { destination: '卖方负责卸货' },
    note: '与 DAP 的唯一区别是交货方式：卖方必须在目的地把货卸下才算完成交货，风险在卸货完成后转移。DPU 是 11 个术语中唯一要求卖方在目的地卸货的（它取代了 Incoterms 2010 的 DAT）。',
    contrast: '费用划分与 DAP 完全相同，「谁卸货」是两者唯一的分界。本图在「目的地」节点上用标签标出这一格。',
  },

  DDP: {
    name: 'Delivered Duty Paid',
    nameZh: '完税后交货',
    mode: 'any',
    responsibilities: split('SSSSSSSSSS'),
    riskTransfer: 'destination',
    note: '卖方承担全程运费、进口清关以及进出口环节的税费，是卖方责任最重的术语。买方唯一负责的是在目的地卸货。',
    contrast: '卖方几乎一路负责到目的地，但目的地卸货仍是买方的——DDP 也不是卖方全包。全表两端：EXW 卖方责任最少，DDP 最多。',
  },
}
