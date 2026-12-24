import type { ContainerSizeMode, TransportMode } from '@/rules/types'
import type { QuoteBaselineItem, ShipmentContext } from '@/domain/audit/types'

export interface ContractRateCard {
  id: string
  name: string
  forwarderName: string
  originPortCode?: string
  transportMode: TransportMode
  containerSize?: ContainerSizeMode
  validFrom?: string
  validTo?: string
  fxMarkupLimitBps?: number
  items: QuoteBaselineItem[]
  notes?: string
  updatedAt: string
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

/**
 * Deterministically selects the best matching saved Contract Rate Card for a shipment
 * based on transport mode, container size, origin port, and forwarder name.
 */
export function matchContractRateCard(
  shipment: ShipmentContext,
  cards: ContractRateCard[],
): ContractRateCard | null {
  if (cards.length === 0) return null

  const shipFwd = normalizeName(shipment.forwarderName)
  let bestCard: ContractRateCard | null = null
  let bestScore = -1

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

    let score = 10 // base mode match

    if (card.originPortCode && card.originPortCode === shipment.originPortCode) {
      score += 40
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

    if (score > bestScore && score >= 10) {
      bestScore = score
      bestCard = card
    }
  }

  return bestCard
}
