import { FilePlus2 } from 'lucide-react'
import type { DemoScenario } from '@/demos/scenarios'
import { UI_TEXT, type Locale } from '../i18n'

interface DemoBarProps {
  locale: Locale
  scenarios: DemoScenario[]
  activeScenarioId: string | null
  onSelectScenario: (scenario: DemoScenario) => void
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

  return (
    <section className="flex flex-col gap-1.5 border-b border-zinc-200/80 pb-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium tracking-wide text-zinc-500">
            {t.demoLabel}
          </span>
          {scenarios.map((scenario) => {
            const selected = scenario.id === activeScenarioId
            return (
              <button
                key={scenario.id}
                type="button"
                onClick={() => onSelectScenario(scenario)}
                className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                  selected
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-zinc-200/90 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50'
                }`}
              >
                {locale === 'zh' ? scenario.badgeZh : scenario.badgeEn}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          onClick={onResetBlank}
          className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
            activeScenarioId === null
              ? 'border-zinc-900 bg-zinc-900 text-white'
              : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-900'
          }`}
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          {t.blankBill}
        </button>
      </div>

      {activeScenario && (
        <p className="text-[11px] leading-relaxed text-zinc-500">
          <span className="font-medium text-zinc-700">
            {locale === 'zh' ? activeScenario.titleZh : activeScenario.titleEn}
          </span>
          {' — '}
          {locale === 'zh' ? activeScenario.summaryZh : activeScenario.summaryEn}
        </p>
      )}
    </section>
  )
}
