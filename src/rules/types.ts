export type CurrencyCode = 'CNY' | 'USD' | 'EUR' | 'GBP' | 'HKD' | 'JPY'

export type ChargeStage =
  | 'origin_local'
  | 'export_customs'
  | 'security_filing'
  | 'main_carriage'
  | 'main_surcharge'
  | 'insurance'
  | 'destination_local'
  | 'import_customs'
  | 'import_duties'
  | 'destination_delivery'
  | 'exception_dd'
  | 'other'

export type BillingUnit =
  | 'per_bl'
  | 'per_container'
  | 'per_cbm'
  | 'per_kg'
  | 'per_day'
  | 'per_shipment'
  | 'percentage'
  | 'flexible'

export type IncotermCode =
  | 'EXW'
  | 'FCA'
  | 'FAS'
  | 'FOB'
  | 'CFR'
  | 'CIF'
  | 'CPT'
  | 'CIP'
  | 'DAP'
  | 'DPU'
  | 'DDP'

export type TradeParty = 'seller' | 'buyer'
export type StageResponsibility = TradeParty | 'negotiable'
export type ContainerSizeMode = '20GP' | '40GP' | '40HQ' | '40RF' | 'LCL'
export type TransportMode = 'FCL' | 'LCL' | 'AIR' | 'EXPRESS' | 'RAIL'

export interface ChargeTaxonomyEntry {
  id: string
  stage: ChargeStage
  nameZh: string
  nameEn: string
  expectedUnitFcl: BillingUnit
  expectedUnitLcl: BillingUnit
  conflictGroup?: string
  includesCharges?: string[]
  aliases: string[]
}

export interface ChargeTaxonomyPack {
  version: string
  updatedAt: string
  sourceNote: string
  charges: ChargeTaxonomyEntry[]
}

export interface IncotermRuleEntry {
  nameZh: string
  nameEn: string
  stages: Record<Exclude<ChargeStage, 'exception_dd' | 'other'>, StageResponsibility>
}

export interface IncotermsMatrixPack {
  version: string
  updatedAt: string
  sourceNote: string
  terms: Record<IncotermCode, IncotermRuleEntry>
}

export interface BenchmarkRange {
  currency: CurrencyCode
  unit: BillingUnit
  min: number
  max: number
  typical: number
}

export interface PortBenchmarkEntry {
  nameZh: string
  nameEn: string
  /** Optional port role: defaults to 'origin' for export ports, 'destination' for import destination ports. */
  role?: 'origin' | 'destination'
  benchmarks: Record<'20GP' | '40HQ' | 'LCL', Record<string, BenchmarkRange>> &
    Partial<Record<'40GP' | '40RF', Record<string, BenchmarkRange>>>
}

export interface PortBenchmarksPack {
  version: string
  updatedAt: string
  sourceNote: string
  ports: Record<string, PortBenchmarkEntry>
}

export interface DDTier {
  fromDay: number
  toDay: number | null
  dailyRate: number
}

export interface DDSchedule {
  freeDays: number
  tiers: DDTier[]
}

export type DDMode = 'combined' | 'separate'
export type DDDayType = 'calendar' | 'working'

export interface DDTariffTemplate {
  id: string
  isReferenceTemplate: boolean
  carrier: string
  portCode: string
  portNameZh: string
  portNameEn: string
  containerType: '20GP' | '40HQ' | '40GP' | '40RF'
  currency: CurrencyCode
  mode: DDMode
  freeTimeDayType: DDDayType
  chargeableDayType: DDDayType
  startDayInclusive: boolean
  holidayPresetId?: string
  combined?: DDSchedule
  demurrage?: DDSchedule
  detention?: DDSchedule
}

export interface HolidayPreset {
  nameZh: string
  nameEn: string
  dates: string[]
}

export interface DDTariffsPack {
  version: string
  updatedAt: string
  sourceNote: string
  holidayPresets: Record<string, HolidayPreset>
  templates: DDTariffTemplate[]
}

export interface RulesPack {
  taxonomy: ChargeTaxonomyPack
  incoterms: IncotermsMatrixPack
  portBenchmarks: PortBenchmarksPack
  ddTariffs: DDTariffsPack
}
