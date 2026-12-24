import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES_PACK } from '@/rules'
import { calculateDD, type DDCalculationInput } from '@/domain/dd/ddCalculator'

const usLax40HqTemplate = DEFAULT_RULES_PACK.ddTariffs.templates.find(
  (t) => t.id === 'USLAX_IMPORT_40HQ_SEPARATE',
)!
const nlRtm40HqTemplate = DEFAULT_RULES_PACK.ddTariffs.templates.find(
  (t) => t.id === 'NLRTM_IMPORT_40HQ_COMBINED',
)!
const usHolidays2026 = DEFAULT_RULES_PACK.ddTariffs.holidayPresets['US_PORT_2026']!.dates

describe('D&D day-by-day tiered reconstructor', () => {
  it('calculates separate Demurrage & Detention with working-day free time, US holiday, and tiered calendar billing', () => {
    // Timeline (2026):
    // Discharge: Thu 2026-05-21 (startDayInclusive=false -> clock starts Fri 2026-05-22)
    // Free Demurrage (4 working days):
    //   Fri 05-22 (Free #1)
    //   Sat 05-23 (Weekend - skipped)
    //   Sun 05-24 (Weekend - skipped)
    //   Mon 05-25 (Memorial Day holiday - skipped!)
    //   Tue 05-26 (Free #2)
    //   Wed 05-27 (Free #3)
    //   Thu 05-28 (Free #4)
    // Billable Demurrage (calendar days):
    //   Fri 05-29 (#1 $230), Sat 05-30 (#2 $230), Sun 05-31 (#3 $230), Mon 06-01 (#4 $230), Tue 06-02 (#5 Tier2 $305)
    //   Total Demurrage = 4*230 + 305 = $1,225
    // Gate-Out Full: Tue 2026-06-02 -> Detention clock starts Wed 2026-06-03
    // Free Detention (4 working days):
    //   Wed 06-03 (#1), Thu 06-04 (#2), Fri 06-05 (#3), Sat 06-06 (skip), Sun 06-07 (skip), Mon 06-08 (#4)
    // Empty Return: Tue 2026-06-09 -> Billable Detention #1 = $175
    // Total strict = 1225 + 175 = $1,400
    const result = calculateDD({
      mode: 'separate',
      currency: 'USD',
      containerCount: 1,
      freeTimeDayType: usLax40HqTemplate.freeTimeDayType,
      chargeableDayType: usLax40HqTemplate.chargeableDayType,
      startDayInclusive: usLax40HqTemplate.startDayInclusive,
      holidays: usHolidays2026,
      dischargeDate: '2026-05-21',
      gateOutFullDate: '2026-06-02',
      emptyReturnDate: '2026-06-09',
      demurrageSchedule: usLax40HqTemplate.demurrage,
      detentionSchedule: usLax40HqTemplate.detention,
      billedAmount: 2200,
    })

    expect(result.demurrageSummary?.freeDaysUsed).toBe(4)
    expect(result.demurrageSummary?.skippedWeekendHolidayDays).toBe(3) // Sat, Sun, Memorial Day
    expect(result.demurrageSummary?.chargeableDays).toBe(5)
    expect(result.demurrageSummary?.totalMinor).toBe(122500)

    expect(result.detentionSummary?.freeDaysUsed).toBe(4)
    expect(result.detentionSummary?.chargeableDays).toBe(1)
    expect(result.detentionSummary?.totalMinor).toBe(17500)

    expect(result.strictTotalMinor).toBe(140000)
    expect(result.auditedTotalMinor).toBe(140000)
    expect(result.overchargeVsBilledMinor).toBe(80000) // $2,200 - $1,400 = $800 overcharge
  })

  it('honors FMC pre-availability (availableDate > dischargeDate) without consuming free time', () => {
    // Discharged Mon 2026-06-01, NOT available until Thu 2026-06-04
    // startDayInclusive=false -> clock starts Fri 2026-06-05
    // Free (4 working days): Fri 06-05 (#1), Sat/Sun skip, Mon 06-08 (#2), Tue 06-09 (#3), Wed 06-10 (#4)
    // Gate-Out Full: Wed 2026-06-10 -> 0 chargeable demurrage!
    const result = calculateDD({
      mode: 'separate',
      currency: 'USD',
      containerCount: 1,
      freeTimeDayType: 'working',
      chargeableDayType: 'calendar',
      startDayInclusive: false,
      holidays: [],
      dischargeDate: '2026-06-01',
      availableDate: '2026-06-04',
      gateOutFullDate: '2026-06-10',
      emptyReturnDate: '2026-06-11',
      demurrageSchedule: usLax40HqTemplate.demurrage,
      detentionSchedule: usLax40HqTemplate.detention,
    })

    expect(result.demurrageSummary?.unavailablePreClockDays).toBe(3) // Jun 1, 2, 3
    expect(result.demurrageSummary?.chargeableDays).toBe(0)
    expect(result.auditedTotalMinor).toBe(0)
  })

  it('recomputes tier charges and exact savings when user marks excusable disputed days', () => {
    // Without dispute: 5 chargeable demurrage days ($1,225) + 1 detention day ($175) = $1,400
    // Excuse 2 days during demurrage (2026-05-29 & 2026-05-30: no_appointment_slot)
    // Remaining billable demurrage days drop from 5 to 3 -> 3 * $230 = $690 (Tier 2 $305 eliminated + one $230 eliminated = $535 saved!)
    const result = calculateDD({
      mode: 'separate',
      currency: 'USD',
      containerCount: 1,
      freeTimeDayType: 'working',
      chargeableDayType: 'calendar',
      startDayInclusive: false,
      holidays: usHolidays2026,
      dischargeDate: '2026-05-21',
      gateOutFullDate: '2026-06-02',
      emptyReturnDate: '2026-06-09',
      demurrageSchedule: usLax40HqTemplate.demurrage,
      detentionSchedule: usLax40HqTemplate.detention,
      disputedDays: [
        { date: '2026-05-29', reason: 'no_appointment_slot', note: 'Terminal booking portal full' },
        { date: '2026-05-30', reason: 'terminal_unavailable', note: 'Gate closed' },
      ],
      billedAmount: 2200,
    })

    expect(result.strictTotalMinor).toBe(140000)
    expect(result.demurrageSummary?.disputedExcusedDays).toBe(2)
    expect(result.demurrageSummary?.chargeableDays).toBe(3)
    expect(result.demurrageSummary?.totalMinor).toBe(69000)
    expect(result.auditedTotalMinor).toBe(86500) // $690 + $175
    expect(result.disputeSavingsMinor).toBe(53500)
    expect(result.overchargeVsBilledMinor).toBe(133500) // $2,200 - $865 = $1,335
  })

  it('calculates combined mode (Rotterdam EUR) across Tier 1 and Tier 2', () => {
    // Rotterdam: 7 calendar days free, startDayInclusive=true
    // 2026-07-01 through 2026-07-14 = 14 days inclusive
    // Free: Days 1-7 (Jul 1..7)
    // Chargeable: 7 days (Jul 8..14): Tier 1 (5 * €95 = €475) + Tier 2 (2 * €140 = €280) = €755
    const result = calculateDD({
      mode: 'combined',
      currency: 'EUR',
      containerCount: 1,
      freeTimeDayType: nlRtm40HqTemplate.freeTimeDayType,
      chargeableDayType: nlRtm40HqTemplate.chargeableDayType,
      startDayInclusive: nlRtm40HqTemplate.startDayInclusive,
      dischargeDate: '2026-07-01',
      gateOutFullDate: '2026-07-09',
      emptyReturnDate: '2026-07-14',
      combinedSchedule: nlRtm40HqTemplate.combined,
    })

    expect(result.combinedSummary?.totalSpanDays).toBe(14)
    expect(result.combinedSummary?.freeDaysUsed).toBe(7)
    expect(result.combinedSummary?.chargeableDays).toBe(7)
    expect(result.auditedTotalMinor).toBe(75500)
  })

  it('scales totals accurately across multiple containers', () => {
    const base: DDCalculationInput = {
      mode: 'combined',
      currency: 'EUR',
      containerCount: 3,
      freeTimeDayType: 'calendar',
      chargeableDayType: 'calendar',
      startDayInclusive: true,
      dischargeDate: '2026-07-01',
      gateOutFullDate: '2026-07-09',
      emptyReturnDate: '2026-07-14',
      combinedSchedule: nlRtm40HqTemplate.combined,
    }
    const result = calculateDD(base)
    expect(result.auditedTotalMinor).toBe(75500 * 3)
  })

  it('handles zero free days, Tier 3 overflow, and startDayInclusive toggle accurately', () => {
    const common = {
      mode: 'combined' as const,
      currency: 'USD' as const,
      containerCount: 1,
      freeTimeDayType: 'calendar' as const,
      chargeableDayType: 'calendar' as const,
      dischargeDate: '2026-08-01',
      gateOutFullDate: '2026-08-06',
      emptyReturnDate: '2026-08-11', // 11 days inclusive
      combinedSchedule: {
        freeDays: 0,
        tiers: [
          { fromDay: 1, toDay: 4, dailyRate: 100 },
          { fromDay: 5, toDay: 9, dailyRate: 150 },
          { fromDay: 10, toDay: null, dailyRate: 200 },
        ],
      },
    }

    // Inclusive: 11 billable days = 4*100 + 5*150 + 2*200 = 400 + 750 + 400 = $1,550
    const incl = calculateDD({ ...common, startDayInclusive: true })
    expect(incl.combinedSummary?.chargeableDays).toBe(11)
    expect(incl.auditedTotalMinor).toBe(155000)

    // Exclusive: 10 billable days = 4*100 + 5*150 + 1*200 = $1,350
    const excl = calculateDD({ ...common, startDayInclusive: false })
    expect(excl.combinedSummary?.chargeableDays).toBe(10)
    expect(excl.auditedTotalMinor).toBe(135000)
  })

  it('handles US DST spring-forward and leap-year Feb 29 spans with zero off-by-one drift', () => {
    // Across 2026-03-08 US DST change: 2026-03-05..2026-03-14 = 10 days inclusive
    const dst = calculateDD({
      mode: 'combined',
      currency: 'USD',
      containerCount: 1,
      freeTimeDayType: 'calendar',
      chargeableDayType: 'calendar',
      startDayInclusive: true,
      dischargeDate: '2026-03-05',
      gateOutFullDate: '2026-03-10',
      emptyReturnDate: '2026-03-14',
      combinedSchedule: { freeDays: 5, tiers: [{ fromDay: 1, toDay: null, dailyRate: 100 }] },
    })
    expect(dst.combinedSummary?.totalSpanDays).toBe(10)
    expect(dst.combinedSummary?.chargeableDays).toBe(5)
    expect(dst.auditedTotalMinor).toBe(50000)

    // Across 2024 leap day: 2024-02-27..2024-03-02 = 5 days inclusive (27, 28, 29, 1, 2)
    const leap = calculateDD({
      mode: 'combined',
      currency: 'USD',
      containerCount: 1,
      freeTimeDayType: 'calendar',
      chargeableDayType: 'calendar',
      startDayInclusive: true,
      dischargeDate: '2024-02-27',
      gateOutFullDate: '2024-02-29',
      emptyReturnDate: '2024-03-02',
      combinedSchedule: { freeDays: 3, tiers: [{ fromDay: 1, toDay: null, dailyRate: 100 }] },
    })
    expect(leap.combinedSummary?.totalSpanDays).toBe(5)
    expect(leap.combinedSummary?.chargeableDays).toBe(2)
    expect(leap.auditedTotalMinor).toBe(20000)
  })

  it('supports working-day chargeable billing skipping weekends and holidays after free time', () => {
    // Mon 2026-06-01..Sun 2026-06-07 (7 days), startDayInclusive=true, freeDays=3 (Mon,Tue,Wed)
    // Chargeable working days: Thu 06-04, Fri 06-05 (Sat & Sun skipped!) -> 2 days * $100 = $200
    const res = calculateDD({
      mode: 'combined',
      currency: 'USD',
      containerCount: 1,
      freeTimeDayType: 'working',
      chargeableDayType: 'working',
      startDayInclusive: true,
      dischargeDate: '2026-06-01',
      gateOutFullDate: '2026-06-05',
      emptyReturnDate: '2026-06-07',
      combinedSchedule: { freeDays: 3, tiers: [{ fromDay: 1, toDay: null, dailyRate: 100 }] },
    })
    expect(res.combinedSummary?.chargeableDays).toBe(2)
    expect(res.auditedTotalMinor).toBe(20000)
  })

  it('throws descriptive errors on inverted timelines or missing schedules', () => {
    expect(() =>
      calculateDD({
        mode: 'combined',
        currency: 'USD',
        containerCount: 1,
        freeTimeDayType: 'calendar',
        chargeableDayType: 'calendar',
        startDayInclusive: true,
        dischargeDate: '2026-06-10',
        gateOutFullDate: '2026-06-05',
        emptyReturnDate: '2026-06-12',
        combinedSchedule: { freeDays: 5, tiers: [{ fromDay: 1, toDay: null, dailyRate: 100 }] },
      }),
    ).toThrow()

    expect(() =>
      calculateDD({
        mode: 'separate',
        currency: 'USD',
        containerCount: 1,
        freeTimeDayType: 'calendar',
        chargeableDayType: 'calendar',
        startDayInclusive: true,
        dischargeDate: '2026-06-01',
        gateOutFullDate: '2026-06-05',
        emptyReturnDate: '2026-06-10',
      }),
    ).toThrow()
  })

  it('returns zero charges when container is returned strictly within free time', () => {
    const res = calculateDD({
      mode: 'combined',
      currency: 'EUR',
      containerCount: 2,
      freeTimeDayType: 'calendar',
      chargeableDayType: 'calendar',
      startDayInclusive: true,
      dischargeDate: '2026-07-01',
      gateOutFullDate: '2026-07-03',
      emptyReturnDate: '2026-07-06', // 6 days <= 7 free days
      combinedSchedule: nlRtm40HqTemplate.combined,
      billedAmount: 190, // carrier mistakenly billed 2 days
    })
    expect(res.combinedSummary?.chargeableDays).toBe(0)
    expect(res.auditedTotalMinor).toBe(0)
    expect(res.overchargeVsBilledMinor).toBe(19000)
  })

  it('pauses free-time consumption when an excusable disputed day occurs inside free time', () => {
    // 2026-08-01..2026-08-06 (6 days), startDayInclusive=true, freeDays=4
    // Without dispute: 4 free + 2 billable ($200)
    // Mark Day 2 (2026-08-02) as terminal strike -> free time shifts by 1 day -> only 1 billable day ($100)
    const res = calculateDD({
      mode: 'combined',
      currency: 'USD',
      containerCount: 1,
      freeTimeDayType: 'calendar',
      chargeableDayType: 'calendar',
      startDayInclusive: true,
      dischargeDate: '2026-08-01',
      gateOutFullDate: '2026-08-04',
      emptyReturnDate: '2026-08-06',
      combinedSchedule: { freeDays: 4, tiers: [{ fromDay: 1, toDay: null, dailyRate: 100 }] },
      disputedDays: [{ date: '2026-08-02', reason: 'port_congestion_strike' }],
    })
    expect(res.strictTotalMinor).toBe(20000)
    expect(res.auditedTotalMinor).toBe(10000)
    expect(res.disputeSavingsMinor).toBe(10000)
  })

  it('ignores availableDate if it is earlier than or equal to dischargeDate', () => {
    const res = calculateDD({
      mode: 'combined',
      currency: 'USD',
      containerCount: 1,
      freeTimeDayType: 'calendar',
      chargeableDayType: 'calendar',
      startDayInclusive: true,
      dischargeDate: '2026-08-05',
      availableDate: '2026-08-03', // earlier than discharge
      gateOutFullDate: '2026-08-07',
      emptyReturnDate: '2026-08-10', // 6 days inclusive
      combinedSchedule: { freeDays: 4, tiers: [{ fromDay: 1, toDay: null, dailyRate: 100 }] },
    })
    expect(res.combinedSummary?.unavailablePreClockDays).toBe(0)
    expect(res.combinedSummary?.chargeableDays).toBe(2)
    expect(res.auditedTotalMinor).toBe(20000)
  })
})
