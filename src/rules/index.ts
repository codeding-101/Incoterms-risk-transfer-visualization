import chargeTaxonomyRaw from './charge-taxonomy.json'
import incotermsMatrixRaw from './incoterms-matrix.json'
import portBenchmarksRaw from './port-benchmarks.json'
import ddTariffsRaw from './dd-tariffs.json'
import type {
  ChargeTaxonomyPack,
  DDTariffsPack,
  IncotermsMatrixPack,
  PortBenchmarksPack,
  RulesPack,
} from './types'

export const DEFAULT_RULES_PACK: RulesPack = {
  taxonomy: chargeTaxonomyRaw as ChargeTaxonomyPack,
  incoterms: incotermsMatrixRaw as IncotermsMatrixPack,
  portBenchmarks: portBenchmarksRaw as PortBenchmarksPack,
  ddTariffs: ddTariffsRaw as DDTariffsPack,
}

export * from './types'
