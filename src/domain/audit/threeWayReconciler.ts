import type { CurrencyCode, IncotermCode } from '@/rules/types'
import {
  computeAuditEvidenceStamp,
  type AuditEvidenceStamp,
} from '@/domain/primitives/auditFingerprint'
import type { AuditSeverity, BillLineItem, ShipmentContext } from './types'

export interface PackingListSummary {
  sourceFileName: string
  invoiceOrBlRef?: string
  incoterm?: IncotermCode
  totalCartons?: number
  totalGrossWeightKg?: number
  totalVolumeCbm?: number
  cargoValueMajor?: number
  cargoCurrency?: CurrencyCode
  containerNos: string[]
  containerCount?: number
  lineCount: number
}

export type ThreeWayDiscrepancyKind =
  | 'container_ghost_billed'
  | 'container_count_mismatch'
  | 'volume_cbm_inflated'
  | 'weight_kg_inflated'
  | 'incoterm_mismatch'
  | 'ref_mismatch'

export interface ThreeWayDiscrepancy {
  id: string
  kind: ThreeWayDiscrepancyKind
  severity: AuditSeverity
  titleZh: string
  titleEn: string
  detailZh: string
  detailEn: string
  packingListValue: string
  invoiceValue: string
}

export interface ThreeWayReconcileReport {
  status: 'matched' | 'discrepancies_found'
  packingList: PackingListSummary
  billedContainerNos: string[]
  ghostContainers: string[]
  discrepancies: ThreeWayDiscrepancy[]
  suggestedShipmentPatch: Partial<ShipmentContext>
  evidenceStamp: AuditEvidenceStamp
}

function normCntr(raw: string): string {
  return raw.trim().toUpperCase().replace(/[\s-]+/g, '')
}

function normRef(raw: string | undefined): string {
  return (raw ?? '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

/**
 * Pure deterministic Three-Way Document Reconciler (Commercial Invoice / Packing List vs.
 * Shipment Context & Forwarder Debit Note).
 * Detects ghost-billed containers, container over-counts, inflated LCL CBM / Air-Express KG,
 * Incoterm mismatches, and cross-shipment reference mismatches, and outputs a safe 1-click patch.
 */
export function reconcileThreeWayDocuments(params: {
  packingList: PackingListSummary
  shipment: ShipmentContext
  billItems: BillLineItem[]
}): ThreeWayReconcileReport {
  const { packingList, shipment, billItems } = params
  const discrepancies: ThreeWayDiscrepancy[] = []
  const suggestedShipmentPatch: Partial<ShipmentContext> = {}

  const plContainers = Array.from(new Set(packingList.containerNos.map(normCntr).filter(Boolean)))
  const plContainerSet = new Set(plContainers)

  const billedContainersSet = new Set<string>()
  for (const item of billItems) {
    if (item.billedAmount <= 0) continue
    const c = item.containerNo ? normCntr(item.containerNo) : ''
    if (c) billedContainersSet.add(c)
  }
  const billedContainerNos = Array.from(billedContainersSet)

  // 1. Ghost container billed on forwarder Debit Note (absent from Packing List)
  const ghostContainers =
    plContainerSet.size > 0
      ? billedContainerNos.filter((c) => !plContainerSet.has(c))
      : []

  for (const ghost of ghostContainers) {
    discrepancies.push({
      id: `3W_GHOST_CNTR_${ghost}`,
      kind: 'container_ghost_billed',
      severity: 'error',
      titleZh: `货代账单出现装箱单外的异常箱号（${ghost}）`,
      titleEn: `Ghost Container Billed Not Found on Packing List (${ghost})`,
      detailZh: `货代账单向我司收取了集装箱号「${ghost}」的相关费用，但装箱单实装集装箱清单仅包含 [${plContainers.join(', ')}]，高度疑似串单或误挂他司集装箱，须立即拒付核查。`,
      detailEn: `Forwarder invoice bills container "${ghost}", which does not appear in your Packing List container roster [${plContainers.join(', ')}]. Likely cross-client misbilling — dispute immediately.`,
      packingListValue: plContainers.join(', '),
      invoiceValue: ghost,
    })
  }

  // 2. Container count mismatch (FCL / RAIL)
  const plContainerCount =
    packingList.containerCount ?? (plContainers.length > 0 ? plContainers.length : undefined)
  if (
    plContainerCount !== undefined &&
    plContainerCount > 0 &&
    (shipment.transportMode === 'FCL' || shipment.transportMode === 'RAIL')
  ) {
    const maxBilledContainerQty = billItems
      .filter((i) => i.billedAmount > 0 && i.unit === 'per_container')
      .reduce((m, i) => Math.max(m, i.quantity), 0)
    const effectiveBilledCntrs = Math.max(shipment.containerCount, maxBilledContainerQty)

    if (effectiveBilledCntrs > plContainerCount) {
      suggestedShipmentPatch.containerCount = plContainerCount
      discrepancies.push({
        id: '3W_CNTR_COUNT',
        kind: 'container_count_mismatch',
        severity: 'error',
        titleZh: `账单计费柜量超出装箱单实装柜数（收 ${effectiveBilledCntrs} 柜 vs 实装 ${plContainerCount} 柜）`,
        titleEn: `Billed Container Count Exceeds Packing List (${effectiveBilledCntrs} vs ${plContainerCount})`,
        detailZh: `装箱单/发票确认本票实装 ${plContainerCount} 柜，但当前审单参数或按柜计费行高达 ${effectiveBilledCntrs} 柜，建议立即按装箱单回填柜量重算。`,
        detailEn: `Packing List confirms ${plContainerCount} container(s), whereas invoice/context reflects ${effectiveBilledCntrs} container(s). Sync container count to trigger over-count audit.`,
        packingListValue: `${plContainerCount} CNTR`,
        invoiceValue: `${effectiveBilledCntrs} CNTR`,
      })
    }
  }

  // 3. Volume (CBM) reconciliation (especially LCL)
  if (packingList.totalVolumeCbm !== undefined && packingList.totalVolumeCbm > 0) {
    const plCbm = Number(packingList.totalVolumeCbm.toFixed(3))
    const maxBilledCbm = billItems
      .filter((i) => i.billedAmount > 0 && i.unit === 'per_cbm')
      .reduce((m, i) => Math.max(m, i.quantity), 0)

    if (shipment.volumeCbm !== plCbm) {
      suggestedShipmentPatch.volumeCbm = plCbm
    }

    const comparedCbm = maxBilledCbm > 0 ? maxBilledCbm : (shipment.volumeCbm ?? 0)
    if (comparedCbm > plCbm * 1.02) {
      const diffPct = Number((((comparedCbm - plCbm) / plCbm) * 100).toFixed(1))
      discrepancies.push({
        id: '3W_CBM_INFLATED',
        kind: 'volume_cbm_inflated',
        severity: diffPct >= 10 ? 'error' : 'warning',
        titleZh: `货代计费体积高于装箱单实测体积 (+${diffPct}%)`,
        titleEn: `Billed Volume Exceeds Packing List CBM (+${diffPct}%)`,
        detailZh: `装箱单实测总体积为 ${plCbm} CBM，而货代账单/参数按 ${comparedCbm} CBM 计费（高出 +${diffPct}%）。点击「一键回填参数」后 R7 引擎将自动精准核算多收方数金额。`,
        detailEn: `Packing List total volume is ${plCbm} CBM vs. ${comparedCbm} CBM on the freight bill (+${diffPct}%). Apply Packing List metrics to run deterministic R7 deduction math.`,
        packingListValue: `${plCbm} CBM`,
        invoiceValue: `${comparedCbm} CBM`,
      })
    }
  }

  // 4. Gross Weight / Chargeable Weight reconciliation (AIR / EXPRESS / LCL)
  if (packingList.totalGrossWeightKg !== undefined && packingList.totalGrossWeightKg > 0) {
    const plKg = Number(packingList.totalGrossWeightKg.toFixed(2))
    if (shipment.actualGrossWeightKg !== plKg) {
      suggestedShipmentPatch.actualGrossWeightKg = plKg
    }

    const maxBilledKg = billItems
      .filter((i) => i.billedAmount > 0 && i.unit === 'per_kg')
      .reduce((m, i) => Math.max(m, i.quantity), 0)

    if (maxBilledKg > 0) {
      const ratio =
        shipment.volumetricRatioKgPerCbm ??
        (shipment.transportMode === 'EXPRESS' ? 200 : 167)
      const plVolKg =
        packingList.totalVolumeCbm !== undefined ? packingList.totalVolumeCbm * ratio : 0
      const expectedCwKg = Math.ceil(Math.max(plKg, plVolKg) * 2) / 2

      if (maxBilledKg > expectedCwKg * 1.02) {
        const diffPct = Number((((maxBilledKg - expectedCwKg) / expectedCwKg) * 100).toFixed(1))
        discrepancies.push({
          id: '3W_WEIGHT_INFLATED',
          kind: 'weight_kg_inflated',
          severity: diffPct >= 10 ? 'error' : 'warning',
          titleZh: `货代计费重量高于装箱单核算计费重 (+${diffPct}%)`,
          titleEn: `Billed Weight Exceeds Packing List Chargeable Weight (+${diffPct}%)`,
          detailZh: `依据装箱单毛重 ${plKg} KG${plVolKg > 0 ? ` / 体积重 ${plVolKg.toFixed(1)} KG (1:${ratio})` : ''}，理论计费重为 ${expectedCwKg} KG，但账单按 ${maxBilledKg} KG 计费（高出 +${diffPct}%）。回填参数后 R7/R11 将自动计算核减额。`,
          detailEn: `Packing List gross weight ${plKg} KG${plVolKg > 0 ? ` / vol weight ${plVolKg.toFixed(1)} KG (1:${ratio})` : ''} yields ${expectedCwKg} KG chargeable weight, vs ${maxBilledKg} KG billed (+${diffPct}%).`,
          packingListValue: `${expectedCwKg} KG`,
          invoiceValue: `${maxBilledKg} KG`,
        })
      }
    }
  }

  // 5. Incoterm consistency check
  if (packingList.incoterm && packingList.incoterm !== shipment.incoterm) {
    suggestedShipmentPatch.incoterm = packingList.incoterm
    discrepancies.push({
      id: '3W_INCOTERM_MISMATCH',
      kind: 'incoterm_mismatch',
      severity: 'warning',
      titleZh: `商业发票/装箱单条款 (${packingList.incoterm}) 与当前审单条款 (${shipment.incoterm}) 不一致`,
      titleEn: `Commercial Doc Incoterm (${packingList.incoterm}) Differs from Audit Context (${shipment.incoterm})`,
      detailZh: `装箱单/发票载明贸易术语为 ${packingList.incoterm}，但当前审单参数设为 ${shipment.incoterm}。建议同步术语后再执行 R6 费用归属边界核查。`,
      detailEn: `Commercial document specifies ${packingList.incoterm} while audit context is set to ${shipment.incoterm}. Sync Incoterm before finalizing R6 boundary findings.`,
      packingListValue: packingList.incoterm,
      invoiceValue: shipment.incoterm,
    })
  }

  // 6. Shipment / Invoice Ref cross-check
  if (
    packingList.invoiceOrBlRef &&
    shipment.shipmentRef &&
    normRef(packingList.invoiceOrBlRef) !== normRef(shipment.shipmentRef)
  ) {
    discrepancies.push({
      id: '3W_REF_MISMATCH',
      kind: 'ref_mismatch',
      severity: 'advisory',
      titleZh: `单据编号提示核对（装箱单：${packingList.invoiceOrBlRef} vs 账单：${shipment.shipmentRef}）`,
      titleEn: `Document Ref Differs (Packing List: ${packingList.invoiceOrBlRef} vs Bill: ${shipment.shipmentRef})`,
      detailZh: `装箱单单号与货代账单业务单号字面不一致（常见于发票号与船东提单号并存），请确认两份文件确属同一票货物。`,
      detailEn: `Packing List reference differs from Debit Note B/L reference (common when invoice no. and B/L no. differ). Confirm both documents belong to the same shipment.`,
      packingListValue: packingList.invoiceOrBlRef,
      invoiceValue: shipment.shipmentRef,
    })
  }

  const hasHardOrWarn = discrepancies.some((d) => d.severity === 'error' || d.severity === 'warning')
  const evidenceStamp = computeAuditEvidenceStamp({
    kind: 'three_way_reconcile',
    shipmentRef: shipment.shipmentRef ?? '',
    packingListFile: packingList.sourceFileName,
    plCbm: packingList.totalVolumeCbm ?? 0,
    plKg: packingList.totalGrossWeightKg ?? 0,
    plContainers,
    ghostContainers,
    discrepancyIds: discrepancies.map((d) => d.id),
  })

  return {
    status: hasHardOrWarn ? 'discrepancies_found' : 'matched',
    packingList,
    billedContainerNos,
    ghostContainers,
    discrepancies,
    suggestedShipmentPatch,
    evidenceStamp,
  }
}

/**
 * Formats a concise bilingual Three-Way Reconciliation Discrepancy Memo for forwarder pushback.
 */
export function buildThreeWayMemoText(
  report: ThreeWayReconcileReport,
  shipment: ShipmentContext,
  locale: 'zh' | 'en',
): string {
  const isZh = locale === 'zh'
  const pl = report.packingList
  const lines: string[] = []

  lines.push(
    isZh
      ? `【三单对碰核对说明 / Three-Way Shipment Reconciliation】`
      : `[THREE-WAY SHIPMENT RECONCILIATION NOTICE]`,
  )
  lines.push(
    isZh
      ? `业务单号：${shipment.shipmentRef || 'N/A'} ｜ 装箱单文件：${pl.sourceFileName}`
      : `Shipment Ref: ${shipment.shipmentRef || 'N/A'} | Packing List: ${pl.sourceFileName}`,
  )
  lines.push(
    isZh
      ? `装箱单实装数据：${pl.totalCartons ?? '—'} 件 ｜ 毛重 ${pl.totalGrossWeightKg ?? '—'} KG ｜ 体积 ${pl.totalVolumeCbm ?? '—'} CBM${pl.containerNos.length > 0 ? ` ｜ 箱号 ${pl.containerNos.join(', ')}` : ''}`
      : `Packing List Verified Totals: ${pl.totalCartons ?? '—'} ctns | Gross Wt ${pl.totalGrossWeightKg ?? '—'} KG | Volume ${pl.totalVolumeCbm ?? '—'} CBM${pl.containerNos.length > 0 ? ` | Containers ${pl.containerNos.join(', ')}` : ''}`,
  )
  lines.push('')

  if (report.discrepancies.length === 0) {
    lines.push(
      isZh
        ? '✓ 装箱单实装体积、毛重、柜数与箱号与货代账单完全一致。'
        : '✓ Packing List volume, gross weight, container count & numbers match the freight bill.',
    )
  } else {
    lines.push(isZh ? '发现以下三单不符项，请贵司核实并更正账单：' : 'Discrepancies identified vs. Packing List:')
    report.discrepancies.forEach((d, idx) => {
      lines.push(
        `${idx + 1}. [${d.severity.toUpperCase()}] ${isZh ? d.titleZh : d.titleEn} — ${isZh ? d.detailZh : d.detailEn}`,
      )
    })
  }

  lines.push('')
  lines.push(`Local SHA-256 Digest: ${report.evidenceStamp.shortCode} (FreightLint Local-First)`)
  return lines.join('\n')
}
