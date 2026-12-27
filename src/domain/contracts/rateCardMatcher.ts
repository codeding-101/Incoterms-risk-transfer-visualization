import type { ContainerSizeMode, TransportMode } from '@/rules/types'
import type { DestinationRegion, QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'

export interface ContractRateCard {
  id: string
  name: string
  forwarderName: string
  originPortCode?: string
  /** Optional trade-lane destination scope (e.g. US_WEST, EUROPE) to prevent cross-lane mismatches. */
  destinationRegion?: DestinationRegion
  transportMode: TransportMode
  containerSize?: ContainerSizeMode
  validFrom?: string
  validTo?: string
  fxMarkupLimitBps?: number
  items: QuoteBaselineItem[]
  notes?: string
  updatedAt: string
}

export interface ContractRateCardMatchResult {
  matchedCard: ContractRateCard | null
  /** Best matching card that was skipped solely because shipmentDate fell outside [validFrom, validTo]. */
  expiredCandidate: ContractRateCard | null
}

function normalizeName(s: string | undefined): string {
  return (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function containerSizeMatches(
  cardSize: ContainerSizeMode | undefined,
  shipSize: ContainerSizeMode | undefined,
): 'exact' | 'compatible' | 'mismatch' {
  if (!cardSize || !shipSize) return 'compatible'
  if (cardSize === shipSize) return 'exact'
  return 'mismatch'
}

function isDateWithinValidity(
  shipmentDate: string | undefined,
  validFrom: string | undefined,
  validTo: string | undefined,
): boolean {
  if (!shipmentDate || !/^\d{4}-\d{2}-\d{2}$/.test(shipmentDate)) return true
  if (validFrom && /^\d{4}-\d{2}-\d{2}$/.test(validFrom) && shipmentDate < validFrom) {
    return false
  }
  if (validTo && /^\d{4}-\d{2}-\d{2}$/.test(validTo) && shipmentDate > validTo) {
    return false
  }
  return true
}

/**
 * Evaluates all saved Contract Rate Cards against shipment mode, container size, origin port,
 * destination trade-lane, forwarder name, and optional shipmentDate validity window.
 */
export function evaluateContractRateCardMatch(
  shipment: ShipmentContext,
  cards: ContractRateCard[],
): ContractRateCardMatchResult {
  if (cards.length === 0) return { matchedCard: null, expiredCandidate: null }

  const shipFwd = normalizeName(shipment.forwarderName)
  let bestCard: ContractRateCard | null = null
  let bestScore = -1
  let bestExpired: ContractRateCard | null = null
  let bestExpiredScore = -1

  for (const card of cards) {
    if (card.items.length === 0) continue
    if (card.transportMode !== shipment.transportMode) continue

    if (card.transportMode === 'FCL') {
      const sizeFit = containerSizeMatches(card.containerSize, shipment.containerSize)
      if (sizeFit === 'mismatch') continue
    }

    // If card is scoped to a specific origin port, require matching origin port
    if (card.originPortCode && shipment.originPortCode && card.originPortCode !== shipment.originPortCode) {
      continue
    }

    // If both card and shipment specify destinationRegion, require matching trade lane
    if (
      card.destinationRegion &&
      shipment.destinationRegion &&
      card.destinationRegion !== shipment.destinationRegion
    ) {
      continue
    }

    let score = 10 // base mode match

    if (card.originPortCode && card.originPortCode === shipment.originPortCode) {
      score += 40
    }

    if (card.destinationRegion && card.destinationRegion === shipment.destinationRegion) {
      score += 25
    }

    const cardFwd = normalizeName(card.forwarderName)
    if (cardFwd && shipFwd) {
      if (cardFwd === shipFwd) {
        score += 50
      } else if (shipFwd.includes(cardFwd) || cardFwd.includes(shipFwd)) {
        score += 35
      } else {
        // Explicit forwarder mismatch penalizes score so generic cards win instead
        score -= 20
      }
    }

    if (card.containerSize && card.containerSize === shipment.containerSize) {
      score += 10
    }

    if (score < 10) continue

    if (!isDateWithinValidity(shipment.shipmentDate, card.validFrom, card.validTo)) {
      if (score > bestExpiredScore) {
        bestExpiredScore = score
        bestExpired = card
      }
      continue
    }

    if (score > bestScore) {
      bestScore = score
      bestCard = card
    }
  }

  return {
    matchedCard: bestCard,
    expiredCandidate: bestCard ? null : bestExpired,
  }
}

/**
 * Deterministically selects the best active matching saved Contract Rate Card for a shipment
 * based on transport mode, container size, origin port, destination lane, forwarder, and validity dates.
 */
export function matchContractRateCard(
  shipment: ShipmentContext,
  cards: ContractRateCard[],
): ContractRateCard | null {
  return evaluateContractRateCardMatch(shipment, cards).matchedCard
}
