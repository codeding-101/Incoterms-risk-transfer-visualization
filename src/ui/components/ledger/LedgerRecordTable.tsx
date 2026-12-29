import { useMemo, useState } from 'react'
import { Check, Clock, Edit3, FolderOpen, Search, Trash2, X } from 'lucide-react'
import { formatMoney, fromMinor, toMinor } from '@/domain/primitives/money'
import {
  getEffectiveDisputeStatus,
  getEffectiveRealizedMinor,
  type LedgerDisputeStatus,
  type LedgerRecord,
} from '@/storage/auditLedger'
import type { Locale } from '../../i18n'

const STATUS_META: Record<LedgerDisputeStatus, { zh: string; en: string; cls: string }> = {
  pending: {
    zh: '待发异议',
    en: 'Pending',
    cls: 'border-zinc-200 bg-zinc-50 text-zinc-700',
  },
  disputing: {
    zh: '交涉核减中',
    en: 'Disputing',
    cls: 'border-amber-200 bg-amber-50/80 text-amber-800',
  },
  recovered: {
    zh: '已追回核减',
    en: 'Recovered',
    cls: 'border-emerald-200 bg-emerald-50/80 text-emerald-800',
  },
  settled: {
    zh: '已对账结清',
    en: 'Settled',
    cls: 'border-zinc-300 bg-zinc-100 text-zinc-800',
  },
}

interface LedgerRecordTableProps {
  locale: Locale
  records: LedgerRecord[]
  onReopenRecord: (record: LedgerRecord) => void
  onUpdateStatus?: (id: string, status: LedgerDisputeStatus) => void
  onUpdateSettlement?: (
    id: string,
    patch: {
      disputeStatus?: LedgerDisputeStatus
      actualRecoveredMinor?: number | null
      creditNoteRef?: string | null
      settledAt?: string | null
    },
  ) => void
  onDeleteRecord: (id: string) => void
}

export function LedgerRecordTable({
  locale,
  records,
  onReopenRecord,
  onUpdateStatus,
  onUpdateSettlement,
  onDeleteRecord,
}: LedgerRecordTableProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | LedgerDisputeStatus>('all')
  const [editingRecId, setEditingRecId] = useState<string | null>(null)
  const [editRecoveredMajor, setEditRecoveredMajor] = useState('')
  const [editCnRef, setEditCnRef] = useState('')

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return records.filter((rec) => {
      const status = getEffectiveDisputeStatus(rec)
      if (statusFilter !== 'all' && status !== statusFilter) return false
      if (!q) return true
      return (
        rec.shipmentRef.toLowerCase().includes(q) ||
        rec.forwarderName.toLowerCase().includes(q) ||
        rec.incoterm.toLowerCase().includes(q) ||
        (rec.originPortCode ?? '').toLowerCase().includes(q)
      )
    })
  }, [records, searchQuery, statusFilter])

  const startEditSettlement = (rec: LedgerRecord) => {
    const curMinor = getEffectiveRealizedMinor(rec)
    setEditingRecId(rec.id)
    setEditRecoveredMajor(
      rec.actualRecoveredMinor !== undefined
        ? String(fromMinor(rec.actualRecoveredMinor, rec.settlementCurrency))
        : curMinor > 0
          ? String(fromMinor(curMinor, rec.settlementCurrency))
          : String(fromMinor(rec.totalHardDisputedMinor, rec.settlementCurrency)),
    )
    setEditCnRef(rec.creditNoteRef ?? '')
  }

  const saveEditSettlement = (rec: LedgerRecord) => {
    const trimmed = editRecoveredMajor.trim()
    const parsed = trimmed === '' ? null : Number(trimmed)
    const minor =
      parsed !== null && Number.isFinite(parsed) && parsed >= 0
        ? toMinor(parsed, rec.settlementCurrency)
        : null
    const nextStatus: LedgerDisputeStatus | undefined =
      minor !== null && minor > 0 && getEffectiveDisputeStatus(rec) === 'disputing'
        ? 'recovered'
        : undefined
    onUpdateSettlement?.(rec.id, {
      actualRecoveredMinor: minor,
      creditNoteRef: editCnRef.trim() || null,
      ...(nextStatus ? { disputeStatus: nextStatus } : {}),
    })
    setEditingRecId(null)
  }

  return (
    <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-zinc-200 px-4 py-2.5">
        <h2 className="text-xs font-semibold text-zinc-900">
          {locale === 'zh'
            ? `历史归档明细 (${filteredRecords.length} / ${records.length})`
            : `Saved Audit Records (${filteredRecords.length} / ${records.length})`}
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                locale === 'zh' ? '搜索单号 / 货代 / 术语...' : 'Search Ref / Forwarder...'
              }
              className="w-48 rounded-md border border-zinc-200 bg-zinc-50 py-1 pl-8 pr-2.5 text-xs text-zinc-800 focus:border-zinc-900 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {(['all', 'disputing', 'recovered', 'settled'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`cursor-pointer rounded border px-2 py-1 text-[11px] font-medium transition ${
                  statusFilter === st
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900'
                }`}
              >
                {st === 'all'
                  ? locale === 'zh'
                    ? '全部'
                    : 'All'
                  : locale === 'zh'
                    ? STATUS_META[st].zh
                    : STATUS_META[st].en}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[960px] border-collapse text-left text-xs">
          <thead className="border-b border-zinc-200 bg-zinc-50/70 text-[11px] text-zinc-500">
            <tr>
              <th className="whitespace-nowrap px-4 py-2.5 font-medium">
                {locale === 'zh' ? '归档时间' : 'Saved At'}
              </th>
              <th className="px-3 py-2.5 font-medium">
                {locale === 'zh' ? '单号 / 货代 / 条款' : 'Ref / Forwarder / Term'}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">
                {locale === 'zh' ? '账单总额' : 'Invoiced'}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">
                {locale === 'zh' ? '主张核减' : 'Claimed'}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">
                {locale === 'zh' ? '实收追回 / CN 单号' : 'Realized / CN #'}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                {locale === 'zh' ? '关联 D&D' : 'D&D'}
              </th>
              <th className="whitespace-nowrap px-3 py-2.5 font-medium">
                {locale === 'zh' ? '核减闭环状态' : 'Status'}
              </th>
              <th className="whitespace-nowrap px-4 py-2.5 text-right font-medium">
                {locale === 'zh' ? '操作' : 'Actions'}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {filteredRecords.map((rec) => {
              const status = getEffectiveDisputeStatus(rec)
              const meta = STATUS_META[status]
              const realizedMinor = getEffectiveRealizedMinor(rec)
              const recRate =
                rec.totalHardDisputedMinor > 0 && realizedMinor > 0
                  ? Math.min(100, Math.round((realizedMinor / rec.totalHardDisputedMinor) * 100))
                  : null
              const isEditing = editingRecId === rec.id

              return (
                <tr key={rec.id} className="bg-white hover:bg-zinc-50/70">
                  <td className="num-tabular whitespace-nowrap px-4 py-2.5 text-zinc-500">
                    {rec.savedAt.slice(0, 16).replace('T', ' ')}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-zinc-900">
                        {rec.shipmentRef}
                      </span>
                      {rec.waivedCount && rec.waivedCount > 0 && (
                        <span className="rounded border border-zinc-200 bg-zinc-50 px-1 py-0.5 text-[10px] font-medium text-zinc-600">
                          {locale === 'zh' ? `含 ${rec.waivedCount} 放行` : `${rec.waivedCount} waived`}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-500">
                      {rec.forwarderName} ·{' '}
                      <span className="font-medium text-zinc-700">{rec.incoterm}</span>
                    </div>
                  </td>
                  <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-right font-medium text-zinc-800">
                    {formatMoney(rec.totalBilledMinor, rec.settlementCurrency)}
                  </td>
                  <td className="num-tabular whitespace-nowrap px-3 py-2.5 text-right font-semibold text-red-700">
                    {formatMoney(rec.totalHardDisputedMinor, rec.settlementCurrency)}
                  </td>
                  <td className="num-tabular px-3 py-2.5 text-right">
                    {isEditing ? (
                      <div className="inline-flex flex-col items-end gap-1">
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={editRecoveredMajor}
                            onChange={(e) => setEditRecoveredMajor(e.target.value)}
                            placeholder={locale === 'zh' ? '实收追回额' : 'Recovered'}
                            className="num-tabular w-24 rounded border border-zinc-300 bg-white px-1.5 py-0.5 text-right text-[11px] text-zinc-900 focus:border-zinc-900 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => saveEditSettlement(rec)}
                            className="cursor-pointer rounded bg-zinc-950 p-1 text-white hover:bg-zinc-800"
                            aria-label={locale === 'zh' ? '保存核销' : 'Save recovery'}
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRecId(null)}
                            className="cursor-pointer rounded border border-zinc-200 bg-white p-1 text-zinc-500 hover:bg-zinc-100"
                            aria-label={locale === 'zh' ? '取消' : 'Cancel'}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={editCnRef}
                          onChange={(e) => setEditCnRef(e.target.value)}
                          placeholder={locale === 'zh' ? 'CN / 更正单号' : 'Credit Note #'}
                          className="w-36 rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-zinc-700 focus:border-zinc-900 focus:outline-none"
                        />
                      </div>
                    ) : (
                      <div className="inline-flex flex-col items-end">
                        <div className="inline-flex items-center gap-1 whitespace-nowrap">
                          <span
                            className={`whitespace-nowrap font-semibold ${
                              realizedMinor > 0 ? 'text-emerald-700' : 'text-zinc-400'
                            }`}
                          >
                            {realizedMinor > 0
                              ? formatMoney(realizedMinor, rec.settlementCurrency)
                              : '—'}
                          </span>
                          {recRate !== null && (
                            <span className="rounded bg-emerald-50 px-1 py-0.5 text-[10px] font-semibold text-emerald-700">
                              {recRate}%
                            </span>
                          )}
                          {onUpdateSettlement && (
                            <button
                              type="button"
                              onClick={() => startEditSettlement(rec)}
                              title={
                                locale === 'zh'
                                  ? '登记实际追回金额与 CN 单号'
                                  : 'Record actual CN recovery'
                              }
                              className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                        {rec.creditNoteRef && (
                          <span className="mt-0.5 font-mono text-[10px] text-zinc-500">
                            {rec.creditNoteRef}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {rec.ddSnapshot ? (
                      <span className="num-tabular inline-flex items-center gap-1 rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-[11px] font-medium text-zinc-700">
                        <Clock className="h-3 w-3 text-zinc-400" />
                        {formatMoney(rec.ddSnapshot.overchargeMinor, rec.ddSnapshot.currency)}
                      </span>
                    ) : (
                      <span className="text-zinc-400">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <select
                      value={status}
                      aria-label={locale === 'zh' ? '核减状态' : 'Dispute status'}
                      onChange={(e) =>
                        onUpdateStatus?.(rec.id, e.target.value as LedgerDisputeStatus)
                      }
                      className={`cursor-pointer whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-semibold focus:outline-none ${meta.cls}`}
                    >
                      {(['pending', 'disputing', 'recovered', 'settled'] as const).map((opt) => (
                        <option key={opt} value={opt}>
                          {locale === 'zh' ? STATUS_META[opt].zh : STATUS_META[opt].en}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onReopenRecord(rec)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-800 hover:bg-zinc-100"
                      >
                        <FolderOpen className="h-3 w-3 text-zinc-500" />
                        {locale === 'zh' ? '载入复盘' : 'Reopen'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRecord(rec.id)}
                        className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-700"
                        aria-label="Delete record"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
