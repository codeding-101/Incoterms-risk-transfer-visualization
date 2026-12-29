import { useMemo, useState } from 'react'
import { Check, Copy, Handshake, ShieldAlert, ShieldCheck } from 'lucide-react'
import {
  evaluateCounterOffer,
  type NegotiationPlaybook,
} from '@/domain/audit/negotiationPlaybook'
import { formatMoney, fromMinor, toMinor } from '@/domain/primitives/money'
import type { Locale } from '../i18n'

interface NegotiationPlaybookViewProps {
  locale: Locale
  playbook: NegotiationPlaybook
}

export function NegotiationPlaybookView({ locale, playbook }: NegotiationPlaybookViewProps) {
  const isZh = locale === 'zh'
  const ccy = playbook.currency

  const [offerInput, setOfferInput] = useState<string>(() =>
    playbook.targetCreditMinor > 0
      ? String(fromMinor(Math.round(playbook.targetCreditMinor * 0.7), ccy))
      : '0',
  )
  const [copiedReply, setCopiedReply] = useState(false)

  const offeredMinor = useMemo(() => {
    const parsed = Number(offerInput)
    if (!Number.isFinite(parsed) || parsed <= 0) return 0
    return toMinor(parsed, ccy)
  }, [offerInput, ccy])

  const evaluation = useMemo(
    () => evaluateCounterOffer(playbook, offeredMinor),
    [playbook, offeredMinor],
  )

  const verdictStyle =
    evaluation.verdict === 'accept_excellent' || evaluation.verdict === 'clean_bill'
      ? 'border-emerald-200 bg-emerald-50/80 text-emerald-900'
      : evaluation.verdict === 'accept_above_floor'
        ? 'border-amber-200 bg-amber-50/80 text-amber-900'
        : 'border-red-200 bg-red-50/80 text-red-900'

  const replyText = isZh ? evaluation.replyDraftZh : evaluation.replyDraftEn

  const handleCopyReply = async () => {
    try {
      await navigator.clipboard.writeText(replyText)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = replyText
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    setCopiedReply(true)
    setTimeout(() => setCopiedReply(false), 2000)
  }

  return (
    <div className="space-y-4 text-xs">
      {/* 3-Tier Settlement Ladder */}
      <section className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="rounded-lg border border-red-200 bg-red-50/40 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-red-800">
              {isZh ? '强硬底线 (不可让步 Floor)' : 'Mandatory Floor (0% Compromise)'}
            </span>
            <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-red-700">
              {playbook.floorTactics.length} {isZh ? '项硬错' : 'err'}
            </span>
          </div>
          <p className="num-tabular mt-1.5 text-lg font-bold text-red-700">
            −{formatMoney(playbook.floorCreditMinor, ccy)}
          </p>
          <p className="num-tabular mt-0.5 text-[11px] text-zinc-600">
            {isZh ? '底线最高实付：' : 'Max payable: '}
            <strong className="text-zinc-900">{formatMoney(playbook.floorPayableMinor, ccy)}</strong>
          </p>
        </div>

        <div className="rounded-lg border border-zinc-900 bg-zinc-950 p-3.5 text-white">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-zinc-200">
              {isZh ? '推荐达成目标 (Target)' : 'Recommended Target'}
            </span>
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              {isZh ? '硬性 + 预警' : 'Err + Warn'}
            </span>
          </div>
          <p className="num-tabular mt-1.5 text-lg font-bold text-white">
            −{formatMoney(playbook.targetCreditMinor, ccy)}
          </p>
          <p className="num-tabular mt-0.5 text-[11px] text-zinc-300">
            {isZh ? '目标审定实付：' : 'Target payable: '}
            <strong className="text-white">{formatMoney(playbook.targetPayableMinor, ccy)}</strong>
          </p>
        </div>

        <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-zinc-700">
              {isZh ? '首轮谈判锚点 (Stretch)' : 'Opening Anchor (Stretch)'}
            </span>
            <span className="rounded bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-600">
              +{playbook.stretchTactics.length} {isZh ? '参考' : 'adv'}
            </span>
          </div>
          <p className="num-tabular mt-1.5 text-lg font-bold text-zinc-900">
            −{formatMoney(playbook.stretchCreditMinor, ccy)}
          </p>
          <p className="num-tabular mt-0.5 text-[11px] text-zinc-500">
            {isZh ? '锚点理想实付：' : 'Anchor payable: '}
            <strong className="text-zinc-800">{formatMoney(playbook.stretchPayableMinor, ccy)}</strong>
          </p>
        </div>
      </section>

      {/* Live Counter-Offer Evaluator */}
      <section className="rounded-lg border border-zinc-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-3">
          <div className="flex items-center gap-1.5 font-semibold text-zinc-950">
            <Handshake className="h-4 w-4 text-zinc-500" />
            <span>
              {isZh
                ? '货代还价即时评估器（输入对方承诺的 Credit Note 核减额）'
                : 'Forwarder Counter-Offer Evaluator (Proposed Credit Note)'}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-zinc-400">
            <ShieldCheck className="h-3 w-3" />
            {playbook.evidenceStamp.shortCode}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">
            <span className="font-medium text-zinc-600">
              {isZh ? `货代还价核减额 (${ccy})：` : `Offered Credit (${ccy}):`}
            </span>
            <input
              type="number"
              min="0"
              step="any"
              aria-label={isZh ? '货代还价核减额' : 'Forwarder offered credit'}
              value={offerInput}
              onChange={(e) => setOfferInput(e.target.value)}
              className="num-tabular w-36 rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-zinc-950 focus:border-zinc-900 focus:outline-none"
            />
          </label>

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                {
                  zh: '模拟折半还价 (50%)',
                  en: '50% Split',
                  minor: Math.round(playbook.targetCreditMinor * 0.5),
                },
                {
                  zh: '恰好踩底线',
                  en: 'At Floor',
                  minor: playbook.floorCreditMinor,
                },
                {
                  zh: '全额达成目标',
                  en: 'At Target',
                  minor: playbook.targetCreditMinor,
                },
              ] as const
            ).map((preset) => (
              <button
                key={preset.zh}
                type="button"
                onClick={() => setOfferInput(String(fromMinor(preset.minor, ccy)))}
                className="cursor-pointer rounded border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950"
              >
                {isZh ? preset.zh : preset.en}
              </button>
            ))}
          </div>
        </div>

        {/* Verdict Banner */}
        <div className={`mt-3 rounded-md border px-3.5 py-3 ${verdictStyle}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold">
              {evaluation.verdict === 'reject_below_floor' ? (
                <ShieldAlert className="h-4 w-4 shrink-0" />
              ) : (
                <ShieldCheck className="h-4 w-4 shrink-0" />
              )}
              <span>{isZh ? evaluation.headlineZh : evaluation.headlineEn}</span>
            </div>
            <span className="num-tabular font-mono text-[11px] font-semibold">
              {isZh ? '接受后实付：' : 'Resulting Payable: '}
              {formatMoney(evaluation.resultingPayableMinor, ccy)}
            </span>
          </div>
          <p className="mt-1.5 leading-relaxed opacity-90">
            {isZh ? evaluation.guidanceZh : evaluation.guidanceEn}
          </p>
        </div>

        {/* Ready-to-paste Counter-Offer Draft */}
        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-zinc-500">
              {isZh ? '一键复制本轮谈判回复话术：' : 'Ready-to-Paste Counter-Offer Reply:'}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyReply()}
              className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950"
            >
              {copiedReply ? (
                <Check className="h-3 w-3 text-emerald-700" />
              ) : (
                <Copy className="h-3 w-3 text-zinc-400" />
              )}
              {copiedReply
                ? isZh
                  ? '已复制话术'
                  : 'Copied Reply'
                : isZh
                  ? '复制还价话术'
                  : 'Copy Counter Reply'}
            </button>
          </div>
          <pre className="whitespace-pre-wrap rounded-md border border-zinc-200 bg-zinc-50 p-3 font-sans text-[11px] leading-relaxed text-zinc-800">
            {replyText}
          </pre>
        </div>
      </section>

      {/* Two-Column Tactical Pool */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-zinc-200 bg-white p-3.5">
          <h3 className="font-semibold text-zinc-900">
            {isZh
              ? `不可让步硬底线项 (${playbook.floorTactics.length})`
              : `Non-Negotiable Floor Items (${playbook.floorTactics.length})`}
          </h3>
          {playbook.floorTactics.length === 0 ? (
            <p className="mt-2 text-[11px] text-zinc-400">
              {isZh ? '无硬性错误底线项' : 'No mandatory error items'}
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {playbook.floorTactics.map((t) => (
                <li
                  key={t.findingId}
                  className="flex items-start justify-between gap-2 border-b border-zinc-100 pb-1.5 last:border-0"
                >
                  <span className="text-zinc-700">{isZh ? t.titleZh : t.titleEn}</span>
                  <span className="num-tabular shrink-0 font-mono font-semibold text-red-700">
                    −{formatMoney(t.disputedMinor, ccy)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border border-zinc-200 bg-white p-3.5">
          <h3 className="font-semibold text-zinc-900">
            {isZh
              ? `可策略让步池：预警与参考 (${playbook.targetTactics.length + playbook.stretchTactics.length})`
              : `Concession Pool: Warnings & Advisories (${playbook.targetTactics.length + playbook.stretchTactics.length})`}
          </h3>
          {playbook.targetTactics.length + playbook.stretchTactics.length === 0 ? (
            <p className="mt-2 text-[11px] text-zinc-400">
              {isZh ? '无预警或参考项' : 'No warning or advisory items'}
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {[...playbook.targetTactics, ...playbook.stretchTactics].map((t) => (
                <li
                  key={t.findingId}
                  className="flex items-start justify-between gap-2 border-b border-zinc-100 pb-1.5 last:border-0"
                >
                  <span className="text-zinc-700">{isZh ? t.titleZh : t.titleEn}</span>
                  <span className="num-tabular shrink-0 font-mono font-medium text-amber-800">
                    −{formatMoney(t.disputedMinor, ccy)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
