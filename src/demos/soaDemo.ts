import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'

export interface MonthlySoaDemo {
  forwarderName: string
  periodLabel: string
  defaultShipment: ShipmentContext
  perBlOverrides: Record<string, Partial<ShipmentContext>>
  billItems: BillLineItem[]
}

/**
 * Realistic 5-B/L Monthly Statement of Account (SOA) demonstrating:
 * 1. PLF-260501: Clean 1x40HQ shipment (0 issues)
 * 2. PLF-260502: 2x40HQ with per-B/L DOC & AMS billed x2 + FX markup (+4.20%)
 * 3. PLF-260503: 1x40HQ All-In ocean freight with duplicate separate LSS & THC+ORC conflict
 * 4. PLF-260504: LCL shipment (actual 4.2 CBM / 1100 KG) billed as 6.5 CBM (R7 inflated volume!)
 * 5. NGB-USWC-20260509: Same ref as Demo 2 — if Demo 2 is saved in local IndexedDB ledger, R8 catches cross-month double billing!
 */
export const MONTHLY_SOA_DEMO: MonthlySoaDemo = {
  forwarderName: 'Pacific Link Freight (2026-05 月结对账单)',
  periodLabel: '2026-05',
  defaultShipment: {
    forwarderName: 'Pacific Link Freight',
    incoterm: 'CIF',
    userRole: 'seller',
    transportMode: 'FCL',
    containerSize: '40HQ',
    containerCount: 1,
    blCount: 1,
    originPortCode: 'CNNGB',
    settlementCurrency: 'CNY',
    benchmarkFxRates: { USD: 7.15, EUR: 7.75 },
    fxMarkupThresholdBps: 150,
  },
  perBlOverrides: {
    'PLF-260502': { containerCount: 2, blCount: 1 },
    'PLF-260503': { originPortCode: 'CNSZX', containerCount: 1, blCount: 1 },
    'PLF-260504': {
      incoterm: 'FOB',
      isNominatedForwarder: true,
      transportMode: 'LCL',
      containerSize: 'LCL',
      originPortCode: 'CNSZX',
      volumeCbm: 4.2,
      actualGrossWeightKg: 1100,
      volumetricRatioKgPerCbm: 1000,
    },
    'NGB-USWC-20260509': { containerCount: 3, blCount: 1 },
  },
  billItems: [
    // B/L 1: Clean
    { id: 'soa-1', blNo: 'PLF-260501', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 2350, quantity: 1, unit: 'per_container', billedAmount: 2350, billedFxRate: 7.18 },
    { id: 'soa-2', blNo: 'PLF-260501', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 1, unit: 'per_container', billedAmount: 1150 },
    { id: 'soa-3', blNo: 'PLF-260501', rawName: 'DOC', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl', billedAmount: 450 },

    // B/L 2: 2x40HQ DOC/AMS billed x2 + FX markup 7.45
    { id: 'soa-4', blNo: 'PLF-260502', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 2400, quantity: 2, unit: 'per_container', billedAmount: 4800, billedFxRate: 7.45 },
    { id: 'soa-5', blNo: 'PLF-260502', rawName: 'THC', currency: 'CNY', unitPrice: 1150, quantity: 2, unit: 'per_container', billedAmount: 2300 },
    { id: 'soa-6', blNo: 'PLF-260502', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 500, quantity: 2, unit: 'per_container', billedAmount: 1000 },
    { id: 'soa-7', blNo: 'PLF-260502', rawName: 'AMS 申报费', currency: 'USD', unitPrice: 35, quantity: 2, unit: 'per_container', billedAmount: 70, billedFxRate: 7.45 },

    // B/L 3: All-In overlap + THC/ORC South China conflict
    { id: 'soa-8', blNo: 'PLF-260503', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2550, quantity: 1, unit: 'per_container', billedAmount: 2550, billedFxRate: 7.2 },
    { id: 'soa-9', blNo: 'PLF-260503', rawName: 'LSS 低硫油费', currency: 'USD', unitPrice: 110, quantity: 1, unit: 'per_container', billedAmount: 110, billedFxRate: 7.2 },
    { id: 'soa-10', blNo: 'PLF-260503', rawName: 'THC', currency: 'CNY', unitPrice: 1400, quantity: 1, unit: 'per_container', billedAmount: 1400 },
    { id: 'soa-11', blNo: 'PLF-260503', rawName: 'ORC 原产地收货费', currency: 'USD', unitPrice: 269, quantity: 1, unit: 'per_container', billedAmount: 269, billedFxRate: 7.2 },

    // B/L 4: LCL actual 4.2 CBM billed as 6.5 CBM (R7 + FOB benchmark)
    { id: 'soa-12', blNo: 'PLF-260504', rawName: 'CFS 拼箱费', currency: 'CNY', unitPrice: 680, quantity: 6.5, unit: 'per_cbm', billedAmount: 4420 },
    { id: 'soa-13', blNo: 'PLF-260504', rawName: '入仓登记费', currency: 'CNY', unitPrice: 140, quantity: 6.5, unit: 'per_cbm', billedAmount: 910 },
    { id: 'soa-14', blNo: 'PLF-260504', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl', billedAmount: 450 },

    // B/L 5: Same ref as Demo 2 -> triggers R8 if Demo 2 was saved in local ledger!
    { id: 'soa-15', blNo: 'NGB-USWC-20260509', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2400, quantity: 3, unit: 'per_container', billedAmount: 7200, billedFxRate: 7.2 },
    { id: 'soa-16', blNo: 'NGB-USWC-20260509', rawName: 'THC 起运港码头操作费', currency: 'CNY', unitPrice: 1150, quantity: 3, unit: 'per_container', billedAmount: 3450 },
  ],
}
