import { Sparkles, FilePlus2 } from 'lucide-react'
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
    <section className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Sparkles className="h-3.5 w-3.5 text-teal-600" />
            {t.demoLabel}
          </span>
          {scenarios.map((scenario) => {
            const selected = scenario.id === activeScenarioId
            return (
              <button
                key={scenario.id}
                type="button"
                onClick={() => onSelectScenario(scenario)}
                className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  selected
                    ? 'border-slate-900 bg-slate-900 text-white shadow-2xs'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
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
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
            activeScenarioId === null
              ? 'border-teal-600 bg-teal-50 text-teal-800'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          {t.blankBill}
        </button>
      </div>

      {activeScenario && (
        <p className="mt-2.5 border-t border-slate-100 pt-2 text-xs text-slate-600">
          <span className="font-semibold text-slate-800">
            {locale === 'zh' ? activeScenario.titleZh : activeScenario.titleEn}：
          </span>
          {locale === 'zh' ? activeScenario.summaryZh : activeScenario.summaryEn}
        </p>
      )}
    </section>
  )
}
