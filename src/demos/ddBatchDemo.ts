import type { DDContainerRowInput } from '@/domain/dd/ddBatchCalculator'

/**
 * Realistic 4-Container LA/LB (USLAX_IMPORT_40HQ_SEPARATE) Carrier D&D Statement Demo:
 * - MSCU4829103: Carrier ignored FMC 4-day pre-availability (05-21 -> 05-25) & Memorial Day -> Huge overcharge!
 * - MSCU5190342: Returned strictly within 4 working free days (Memorial Day 05-25 + weekend skipped) -> Carrier erroneously billed $690 -> 100% recoverable!
 * - MSCU6044817: Heavy overrun + 1 terminal gate closure dispute day (05-30) -> Partial reduction!
 * - MSCU7721095: Accurately billed $230 -> Verified Clean!
 */
export const DD_BATCH_DEMO_ROWS: DDContainerRowInput[] = [
  {
    id: 'ddb-demo-1',
    containerNo: 'MSCU4829103',
    blNo: 'MSCUUSLAX260521',
    containerSize: '40HQ',
    dischargeDate: '2026-05-21',
    availableDate: '2026-05-25',
    gateOutFullDate: '2026-06-02',
    emptyReturnDate: '2026-06-09',
    invoiceIssueDate: '2026-07-17', // +38d -> exceeds 46 CFR § 541.7 30-day statutory clock!
    billedAmount: 2200,
    disputedDays: [
      { date: '2026-05-29', reason: 'no_appointment_slot', note: 'Terminal portal showed zero slots' },
    ],
    note: 'FMC 未放行 4 天 + 约柜系统无号 + 逾期 38 天开票 (§541.5)',
  },
  {
    id: 'ddb-demo-2',
    containerNo: 'MSCU5190342',
    blNo: 'MSCUUSLAX260521',
    containerSize: '40HQ',
    dischargeDate: '2026-05-21',
    gateOutFullDate: '2026-05-28',
    emptyReturnDate: '2026-06-01',
    invoiceIssueDate: '2026-06-15',
    billedAmount: 690,
    disputedDays: [],
    note: '阵亡将士纪念日顺延免箱期内，船东误按自然日多收 3 天',
  },
  {
    id: 'ddb-demo-3',
    containerNo: 'MSCU6044817',
    blNo: 'MSCUUSLAX260521',
    containerSize: '40HQ',
    dischargeDate: '2026-05-21',
    gateOutFullDate: '2026-06-04',
    emptyReturnDate: '2026-06-12',
    invoiceIssueDate: '2026-06-25',
    billedAmount: 3150,
    disputedDays: [
      { date: '2026-05-30', reason: 'terminal_unavailable', note: 'Weekend closed gate' },
    ],
    note: '高阶梯超期 + 周六码头封闸抗辩',
  },
  {
    id: 'ddb-demo-4',
    containerNo: 'MSCU7721095',
    blNo: 'MSCUUSLAX260521',
    containerSize: '40HQ',
    dischargeDate: '2026-05-21',
    gateOutFullDate: '2026-05-29',
    emptyReturnDate: '2026-06-04',
    invoiceIssueDate: '2026-06-18',
    billedAmount: 230,
    disputedDays: [],
    note: '核对无误（1 天超期滞港）',
  },
]

export const DD_BATCH_PASTE_SAMPLE = `Container No\tDischarge\tAvailable\tGate-Out Full\tEmpty Return\tBilled Amount
MSCU4829103\t2026-05-21\t2026-05-25\t2026-06-02\t2026-06-09\t2200
MSCU5190342\t2026-05-21\t\t2026-05-28\t2026-06-01\t690
MSCU6044817\t2026-05-21\t\t2026-06-04\t2026-06-12\t3150
MSCU7721095\t2026-05-21\t\t2026-05-29\t2026-06-04\t230`
