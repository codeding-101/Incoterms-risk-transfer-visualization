import { FilePlus2 } from 'lucide-react'
import type { DemoScenarioSummary } from '@/demos/defaultScenario'
import { UI_TEXT, type Locale } from '../i18n'

/**
 * Keep the 4 highest-frequency flagship scenarios as direct 1-click pills;
 * group the remaining specialized scenarios into a clean inline <select> so
 * the DemoBar stays a single uncluttered row even on 1280px laptop viewports.
 */
const FLAGSHIP_SCENARIO_IDS = new Set([
  'demo-szx-lcl-fob',
  'demo-ngb-fcl-cif',
  'demo-lax-dd-buyer',
  'demo-eu-surcharge-exam-r18-r20',
])

interface DemoBarProps {
  locale: Locale
  scenarios: DemoScenarioSummary[]
  activeScenarioId: string | null
  onSelectScenario: (scenario: DemoScenarioSummary) => void
  onResetBlank: () => void
}

export function DemoBar({
  locale,
  scenarios,
  activeScenarioId,
  onSelectScenario,
  onResetBlank,
}: DemoBarProps) {
  const t = UI_TEXT[locale]
  const activeScenario = scenarios.find((s) => s.id === activeScenarioId)
  const primaryScenarios = scenarios.filter((s) => FLAGSHIP_SCENARIO_IDS.has(s.id))
  const secondaryScenarios = scenarios.filter((s) => !FLAGSHIP_SCENARIO_IDS.has(s.id))
  const activeSecondary = secondaryScenarios.find((s) => s.id === activeScenarioId)

  return (
    <section className="flex flex-col gap-1.5 border-b border-zinc-200/80 pb-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium text-zinc-500">
            {t.demoLabel}
          </span>
          {primaryScenarios.map((scenario) => {
            const selected = scenario.id === activeScenarioId
            return (
              <button
                key={scenario.id}
                type="button"
                onClick={() => onSelectScenario(scenario)}
                className={`h-7.5 cursor-pointer rounded-md border px-2.5 text-xs font-medium transition ${
                  selected
                    ? 'border-zinc-950 bg-zinc-950 text-white'
                    : 'border-zinc-200/90 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50'
                }`}
              >
                {locale === 'zh' ? scenario.badgeZh : scenario.badgeEn}
              </button>
            )
          })}

          {secondaryScenarios.length > 0 && (
            <select
              aria-label={locale === 'zh' ? '更多实战场景' : 'More specialized scenarios'}
              value={activeSecondary?.id ?? ''}
              onChange={(e) => {
                const chosen = secondaryScenarios.find((s) => s.id === e.target.value)
                if (chosen) onSelectScenario(chosen)
              }}
              className={`h-7.5 cursor-pointer rounded-md border px-2.5 text-xs font-medium transition focus:border-zinc-950 focus:outline-none ${
                activeSecondary
                  ? 'border-zinc-950 bg-zinc-950 text-white'
                  : 'border-zinc-200/90 bg-white text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50'
              }`}
            >
              <option value="" disabled className="bg-white text-zinc-500">
                {locale === 'zh'
                  ? `更多场景 (${secondaryScenarios.length})`
                  : `More (${secondaryScenarios.length})`}
              </option>
              {secondaryScenarios.map((scenario) => (
                <option key={scenario.id} value={scenario.id} className="bg-white text-zinc-900">
                  {locale === 'zh' ? scenario.badgeZh : scenario.badgeEn}
                </option>
              ))}
            </select>
          )}
        </div>

        <button
          type="button"
          onClick={onResetBlank}
          className={`inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition ${
            activeScenarioId === null
              ? 'border-zinc-950 bg-zinc-950 text-white'
              : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-950'
          }`}
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          {t.blankBill}
        </button>
      </div>

      {activeScenario && (
        <p className="text-xs leading-relaxed text-zinc-500">
          <span className="font-semibold text-zinc-800">
            {locale === 'zh' ? activeScenario.titleZh : activeScenario.titleEn}
          </span>
          {' — '}
          {locale === 'zh' ? activeScenario.summaryZh : activeScenario.summaryEn}
        </p>
      )}
    </section>
  )
}
