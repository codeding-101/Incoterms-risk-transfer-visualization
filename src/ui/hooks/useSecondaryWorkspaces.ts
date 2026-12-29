import { useCallback, useEffect, useState } from 'react'
import type { BillLineItem, ShipmentContext } from '@/domain/audit/types'
import type { DDCalculationInput, DDCalculationResult } from '@/domain/dd/ddCalculator'
import type { ForwarderQuoteOffer } from '@/domain/quote/quoteComparator'
import type { ExtractedDebitNoteMetadata } from '@/importers/debitNoteMetadata'
import { BLANK_SHIPMENT_CONTEXT } from '@/demos/defaultScenario'
import type { WorkspaceView } from '../components/TopBar'

interface UseSecondaryWorkspacesParams {
  activeView: WorkspaceView
  exportModalOpen: boolean
  hasLinkedDD: boolean
  fallbackForwarderName?: string
}

export function useSecondaryWorkspaces({
  activeView,
  exportModalOpen,
  hasLinkedDD,
  fallbackForwarderName,
}: UseSecondaryWorkspacesParams) {
  const [ddInput, setDdInput] = useState<DDCalculationInput | null>(null)
  const [ddResult, setDdResult] = useState<DDCalculationResult | null>(null)
  const [ddTemplateId, setDdTemplateId] = useState<string | null>('USLAX_IMPORT_40HQ_SEPARATE')

  const [soaLoaded, setSoaLoaded] = useState(false)
  const [soaForwarder, setSoaForwarder] = useState<string>('')
  const [soaDefaultShipment, setSoaDefaultShipment] =
    useState<ShipmentContext>(BLANK_SHIPMENT_CONTEXT)
  const [soaOverrides, setSoaOverrides] = useState<Record<string, Partial<ShipmentContext>>>({})
  const [soaItems, setSoaItems] = useState<BillLineItem[]>([])

  const [compareLoaded, setCompareLoaded] = useState(false)
  const [compareShipment, setCompareShipment] = useState<ShipmentContext>(BLANK_SHIPMENT_CONTEXT)
  const [compareOffers, setCompareOffers] = useState<ForwarderQuoteOffer[]>([])

  const loadSoaDemo = useCallback(async () => {
    const { MONTHLY_SOA_DEMO } = await import('@/demos/soaDemo')
    setSoaForwarder(MONTHLY_SOA_DEMO.forwarderName)
    setSoaDefaultShipment({
      ...MONTHLY_SOA_DEMO.defaultShipment,
      benchmarkFxRates: { ...MONTHLY_SOA_DEMO.defaultShipment.benchmarkFxRates },
    })
    setSoaOverrides(MONTHLY_SOA_DEMO.perBlOverrides)
    setSoaItems(MONTHLY_SOA_DEMO.billItems.map((i) => ({ ...i })))
    setSoaLoaded(true)
  }, [])

  const loadCompareDemo = useCallback(async () => {
    const { QUOTE_COMPARE_DEMO } = await import('@/demos/quoteCompareDemo')
    setCompareShipment({
      ...QUOTE_COMPARE_DEMO.shipment,
      benchmarkFxRates: { ...QUOTE_COMPARE_DEMO.shipment.benchmarkFxRates },
    })
    setCompareOffers(
      QUOTE_COMPARE_DEMO.offers.map((o) => ({
        ...o,
        quotedFxRates: o.quotedFxRates ? { ...o.quotedFxRates } : undefined,
        items: o.items.map((i) => ({ ...i })),
      })),
    )
    setCompareLoaded(true)
  }, [])

  useEffect(() => {
    if (activeView === 'soa' && !soaLoaded) void loadSoaDemo()
  }, [activeView, soaLoaded, loadSoaDemo])

  useEffect(() => {
    if (activeView === 'compare' && !compareLoaded) void loadCompareDemo()
  }, [activeView, compareLoaded, loadCompareDemo])

  useEffect(() => {
    if ((activeView === 'dd' || (exportModalOpen && hasLinkedDD)) && !ddInput) {
      void import('@/domain/dd/ddTemplates').then(({ getDefaultDDInput }) => {
        setDdInput((prev) => prev ?? getDefaultDDInput())
      })
    }
  }, [activeView, exportModalOpen, hasLinkedDD, ddInput])

  useEffect(() => {
    if (!ddInput) {
      setDdResult(null)
      return
    }
    let cancelled = false
    void import('@/domain/dd/ddCalculator').then(({ calculateDD }) => {
      if (cancelled) return
      try {
        setDdResult(calculateDD(ddInput))
      } catch {
        setDdResult(null)
      }
    })
    return () => {
      cancelled = true
    }
  }, [ddInput])

  const applySoaImport = (
    importedBills: BillLineItem[],
    mode: 'replace' | 'append',
    detectedMeta?: ExtractedDebitNoteMetadata,
  ) => {
    setSoaItems((prev) => (mode === 'replace' ? importedBills : [...prev, ...importedBills]))
    setSoaLoaded(true)
    if (mode === 'replace') setSoaOverrides({})
    setSoaForwarder(
      detectedMeta?.forwarderName || fallbackForwarderName || 'Imported Monthly SOA',
    )
    if (detectedMeta) {
      setSoaDefaultShipment((prev) => ({
        ...prev,
        ...(detectedMeta.forwarderName ? { forwarderName: detectedMeta.forwarderName } : {}),
        ...(detectedMeta.originPortCode ? { originPortCode: detectedMeta.originPortCode } : {}),
        ...(detectedMeta.destinationRegion
          ? { destinationRegion: detectedMeta.destinationRegion }
          : {}),
        ...(detectedMeta.incoterm ? { incoterm: detectedMeta.incoterm } : {}),
      }))
    }
  }

  return {
    ddInput,
    setDdInput,
    ddResult,
    ddTemplateId,
    setDdTemplateId,
    soaForwarder,
    soaDefaultShipment,
    soaOverrides,
    soaItems,
    compareShipment,
    setCompareShipment,
    compareOffers,
    setCompareOffers,
    loadSoaDemo,
    loadCompareDemo,
    applySoaImport,
  }
}
