import type { ShipmentContext } from '@/domain/audit/types'
import type { ForwarderQuoteOffer } from '@/domain/quote/quoteComparator'

export interface QuoteCompareDemoBundle {
  shipment: ShipmentContext
  offers: ForwarderQuoteOffer[]
}

/**
 * Realistic 3-forwarder bidding PK on a 2x40HQ Ningbo -> Los Angeles CIF shipment:
 * - Offer A (Transparent All-In): Looks slightly higher on headline freight ($2,520), includes ALL local fees at fair FX (7.18) -> TRUE WINNER #1!
 * - Offer B (Low-Ball Bait): Headline freight looks dirt cheap ($1,980), hides LSS+PSS+CIC, uses inflated FX 7.50, AND omits THC/Seal/VGM/AMS -> Exposed as Bait!
 * - Offer C (Heavy Local Markup): Mid headline freight ($2,380), pads THC/DOC/Booking/EIR + FX 7.35 -> Most expensive true landed cost!
 */
export const QUOTE_COMPARE_DEMO: QuoteCompareDemoBundle = {
  shipment: {
    shipmentRef: 'RFQ-NGB-LAX-202606',
    incoterm: 'CIF',
    userRole: 'seller',
    transportMode: 'FCL',
    containerSize: '40HQ',
    containerCount: 2,
    blCount: 1,
    originPortCode: 'CNNGB',
    settlementCurrency: 'CNY',
    benchmarkFxRates: { USD: 7.15, EUR: 7.75, HKD: 0.92 },
    fxMarkupThresholdBps: 150,
  },
  offers: [
    {
      id: 'offer-a',
      forwarderName: 'A · 透明全包货代 (Honest All-In)',
      quotedFxRates: { USD: 7.18 },
      transitDays: 16,
      freeTimeDays: 14,
      notes: '美森/以星直靠，含全部本地港杂无隐藏附加费',
      items: [
        { id: 'oa-1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2520, quantity: 2, unit: 'per_container' },
        { id: 'oa-2', rawName: 'THC 起运港码头费', currency: 'CNY', unitPrice: 1150, quantity: 2, unit: 'per_container' },
        { id: 'oa-3', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 450, quantity: 1, unit: 'per_bl' },
        { id: 'oa-4', rawName: 'Seal 封条费', currency: 'CNY', unitPrice: 50, quantity: 2, unit: 'per_container' },
        { id: 'oa-5', rawName: 'VGM 称重费', currency: 'CNY', unitPrice: 80, quantity: 2, unit: 'per_container' },
        { id: 'oa-6', rawName: 'AMS 申报费', currency: 'USD', unitPrice: 35, quantity: 1, unit: 'per_bl' },
      ],
    },
    {
      id: 'offer-b',
      forwarderName: 'B · 低主运价漏项报价 (Low-Ball Offer)',
      quotedFxRates: { USD: 7.5 },
      transitDays: 22,
      freeTimeDays: 7,
      notes: '海运费看似最低 $1,980，但拆出 LSS/PSS/CIC、汇率按 7.50 算且故意漏报 THC/封条/VGM',
      items: [
        { id: 'ob-1', rawName: 'Ocean Freight', currency: 'USD', unitPrice: 1980, quantity: 2, unit: 'per_container' },
        { id: 'ob-2', rawName: 'LSS 低硫燃油费', currency: 'USD', unitPrice: 140, quantity: 2, unit: 'per_container' },
        { id: 'ob-3', rawName: 'PSS 旺季附加费', currency: 'USD', unitPrice: 260, quantity: 2, unit: 'per_container' },
        { id: 'ob-4', rawName: 'CIC 集装箱不平衡费', currency: 'USD', unitPrice: 110, quantity: 2, unit: 'per_container' },
        { id: 'ob-5', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 500, quantity: 1, unit: 'per_bl' },
      ],
    },
    {
      id: 'offer-c',
      forwarderName: 'C · 港杂偏高货代 (High Local Fees)',
      quotedFxRates: { USD: 7.35 },
      transitDays: 18,
      freeTimeDays: 10,
      notes: '海运费中等，但 THC/DOC/订舱费/打单费均溢价且汇率偏高',
      items: [
        { id: 'oc-1', rawName: 'Ocean Freight All-In', currency: 'USD', unitPrice: 2450, quantity: 2, unit: 'per_container' },
        { id: 'oc-2', rawName: 'THC 起运港码头费', currency: 'CNY', unitPrice: 1550, quantity: 2, unit: 'per_container' },
        { id: 'oc-3', rawName: 'DOC 文件费', currency: 'CNY', unitPrice: 750, quantity: 1, unit: 'per_bl' },
        { id: 'oc-4', rawName: 'Booking 订舱费', currency: 'CNY', unitPrice: 350, quantity: 1, unit: 'per_bl' },
        { id: 'oc-5', rawName: 'Seal 封条费', currency: 'CNY', unitPrice: 80, quantity: 2, unit: 'per_container' },
        { id: 'oc-6', rawName: 'VGM 称重费', currency: 'CNY', unitPrice: 150, quantity: 2, unit: 'per_container' },
        { id: 'oc-7', rawName: 'AMS 申报费', currency: 'USD', unitPrice: 45, quantity: 1, unit: 'per_bl' },
      ],
    },
  ],
}
