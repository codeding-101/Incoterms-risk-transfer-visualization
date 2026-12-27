import { DEFAULT_RULES_PACK, type DDTariffTemplate, type RulesPack } from '@/rules'
import type { DDCalculationInput, DisputeReasonCode } from './ddCalculator'

export const DISPUTE_REASONS: Array<{
  code: DisputeReasonCode
  labelZh: string
  labelEn: string
  shortZh: string
  shortEn: string
}> = [
  {
    code: 'no_appointment_slot',
    labelZh: '码头无预约号 (No Appointment Slot)',
    labelEn: 'No Terminal Appointment Slot',
    shortZh: '无预约号',
    shortEn: 'No Slot',
  },
  {
    code: 'terminal_unavailable',
    labelZh: '码头未放行 / 关闸 (Terminal Unavailable)',
    labelEn: 'Terminal Unavailable / Gate Closed',
    shortZh: '码头关闸',
    shortEn: 'Closed',
  },
  {
    code: 'carrier_vessel_delay',
    labelZh: '船期延误 / 改港甩柜 (Vessel Delay)',
    labelEn: 'Carrier Vessel Delay / Rollover',
    shortZh: '船期延误',
    shortEn: 'Vessel Delay',
  },
  {
    code: 'port_congestion_strike',
    labelZh: '码头拥堵 / 罢工 / 恶劣天气',
    labelEn: 'Port Congestion / Strike / Weather',
    shortZh: '拥堵罢工',
    shortEn: 'Strike/Cong',
  },
  {
    code: 'customs_hold_non_shipper',
    labelZh: '非货主原因海关/系统滞留',
    labelEn: 'Non-Shipper Customs / System Hold',
    shortZh: '系统/查验',
    shortEn: 'Hold',
  },
  {
    code: 'public_holiday_closure',
    labelZh: '港口法定假日关闭',
    labelEn: 'Port Public Holiday Closure',
    shortZh: '假日关门',
    shortEn: 'Holiday',
  },
  {
    code: 'other',
    labelZh: '其他免责抗辩理由',
    labelEn: 'Other Excusable Reason',
    shortZh: '其他免责',
    shortEn: 'Other',
  },
]

export function getDisputeReasonMeta(code: DisputeReasonCode) {
  return DISPUTE_REASONS.find((r) => r.code === code) ?? DISPUTE_REASONS[DISPUTE_REASONS.length - 1]!
}

/**
 * Builds a complete DDCalculationInput from an open-source carrier/port reference template,
 * optionally preserving user dates, container count, and billed amount.
 */
export function buildDDInputFromTemplate(
  template: DDTariffTemplate,
  overrides?: Partial<
    Pick<
      DDCalculationInput,
      | 'dischargeDate'
      | 'availableDate'
      | 'gateOutFullDate'
      | 'emptyReturnDate'
      | 'containerCount'
      | 'billedAmount'
      | 'disputedDays'
    >
  >,
  rulesPack: RulesPack = DEFAULT_RULES_PACK,
): DDCalculationInput {
  const holidayPreset = template.holidayPresetId
    ? rulesPack.ddTariffs.holidayPresets[template.holidayPresetId]
    : undefined
  const companion2027Id = template.holidayPresetId?.endsWith('_2026')
    ? template.holidayPresetId.replace(/_2026$/, '_2027')
    : undefined
  const companion2027 = companion2027Id
    ? rulesPack.ddTariffs.holidayPresets[companion2027Id]
    : undefined
  const mergedHolidays = Array.from(
    new Set([...(holidayPreset?.dates ?? []), ...(companion2027?.dates ?? [])]),
  ).sort()

  const defaultDemurrage = template.demurrage
    ? {
        freeDays: template.demurrage.freeDays,
        tiers: template.demurrage.tiers.map((t) => ({ ...t })),
      }
    : {
        freeDays: 4,
        tiers: [
          { fromDay: 1, toDay: 4, dailyRate: 200 },
          { fromDay: 5, toDay: null, dailyRate: 280 },
        ],
      }

  const defaultDetention = template.detention
    ? {
        freeDays: template.detention.freeDays,
        tiers: template.detention.tiers.map((t) => ({ ...t })),
      }
    : {
        freeDays: 4,
        tiers: [
          { fromDay: 1, toDay: 4, dailyRate: 160 },
          { fromDay: 5, toDay: null, dailyRate: 220 },
        ],
      }

  const defaultCombined = template.combined
    ? {
        freeDays: template.combined.freeDays,
        tiers: template.combined.tiers.map((t) => ({ ...t })),
      }
    : {
        freeDays: 7,
        tiers: [
          { fromDay: 1, toDay: 5, dailyRate: 110 },
          { fromDay: 6, toDay: 10, dailyRate: 160 },
          { fromDay: 11, toDay: null, dailyRate: 220 },
        ],
      }

  return {
    mode: template.mode,
    currency: template.currency,
    containerCount: overrides?.containerCount ?? 1,
    freeTimeDayType: template.freeTimeDayType,
    chargeableDayType: template.chargeableDayType,
    startDayInclusive: template.startDayInclusive,
    holidays: mergedHolidays,
    disputedDays: overrides?.disputedDays ? overrides.disputedDays.map((d) => ({ ...d })) : [],
    dischargeDate: overrides?.dischargeDate ?? '2026-05-21',
    availableDate: overrides?.availableDate,
    gateOutFullDate: overrides?.gateOutFullDate ?? '2026-06-02',
    emptyReturnDate: overrides?.emptyReturnDate ?? '2026-06-09',
    combinedSchedule: defaultCombined,
    demurrageSchedule: defaultDemurrage,
    detentionSchedule: defaultDetention,
    billedAmount: overrides?.billedAmount,
  }
}

export function getDefaultDDInput(rulesPack: RulesPack = DEFAULT_RULES_PACK): DDCalculationInput {
  const usLax = rulesPack.ddTariffs.templates[0]!
  return buildDDInputFromTemplate(
    usLax,
    {
      dischargeDate: '2026-05-21',
      gateOutFullDate: '2026-06-02',
      emptyReturnDate: '2026-06-09',
      containerCount: 1,
      billedAmount: 2200,
      disputedDays: [
        {
          date: '2026-05-29',
          reason: 'no_appointment_slot',
          note: 'Terminal booking portal showed zero pickup slots',
        },
        {
          date: '2026-05-30',
          reason: 'terminal_unavailable',
          note: 'Weekend terminal gate closure',
        },
      ],
    },
    rulesPack,
  )
}
