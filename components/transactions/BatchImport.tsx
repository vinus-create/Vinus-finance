'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { onAccount } from '@/lib/utils/statement-rows'
import type { ParsedTransaction } from '@/lib/ai/parser'
import type { IngestMeta, IngestSaveRequest } from '@/lib/types/ingest.types'
import type { DetectedAccount } from './PDFParser'
import { ic } from '@/components/ui/icon'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { ingestFile, saveImport } from '@/lib/utils/upload'

type State = 'waiting' | 'reading' | 'ready' | 'duplicate' | 'failed' | 'saving' | 'saved'
type Parsed = IngestMeta & { transactions: ParsedTransaction[]; detectedAccount: DetectedAccount | null }
interface Item { file: File; state: State; note?: string; parsed?: Parsed; account: string; ledger: 'personal' | 'business' | 'each' }

const ICON: Record<State, string> = { waiting: '⏳', reading: '🔍', ready: '✅', duplicate: '🔁', failed: '⚠️', saving: '💾', saved: '🎉' }
const NEW = '__new__'
const NEXT = { personal: 'business', business: 'each', each: 'personal' } as const
const AT_ONCE = 3

const stmt = (p?: Parsed) => p?.detectedAccount ?? p?.candidateAccount ?? null
/** Oldest statement first, so the newest closing balance is the one that stays. */
const dateOf = (i: Item) => stmt(i.parsed)?.statement_date || i.parsed?.transactions.map(t => t.transaction_date).sort().pop() || ''

/** Several statements at once: read 3 at a time, check the list, save everything with one button. */
export default function BatchImport({ files, onCancel, onSaved }: { files: File[]; onCancel: () => void; onSaved: () => void }) {
  const { L } = useLang()
  const [items, setItems] = useState<Item[]>(() => files.map(file => ({ file, state: 'waiting', account: '', ledger: 'personal' })))
  const [accounts, setAccounts] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const started = useRef(false)
  const patch = (idx: number, p: Partial<Item>) => setItems(prev => prev.map((it, i) => i === idx ? { ...it, ...p } : it))

  async function read(idx: number) {
    patch(idx, { state: 'reading', note: undefined })
    try {
      const { status, data } = await ingestFile('pdf', files[idx], L)
      if (status === 409) return patch(idx, { state: 'duplicate', note: L('已经导入过，跳过') })
      if (!data.success) return patch(idx, { state: 'failed', note: data.error ?? L('读不出来') })
      const parsed = data as Parsed
      const rows = parsed.transactions.length
      // nobody looks at the single rows here, so a file with a hole goes through the review screen instead
      const unread = parsed.transactions.filter(t => t.date_unknown || !(t.amount > 0)).length
      if (unread) return patch(idx, { state: 'failed', note: L('有 {n} 笔的日期或金额读不到，请单独导入这一份', { n: unread }) })
      patch(idx, {
        state: rows ? 'ready' : 'duplicate',
        note: rows ? undefined : L('没有新的交易'),
        parsed,
        account: parsed.detectedAccount?.name ?? '',
        ledger: parsed.suggestedLedger === 'both' ? 'each' : parsed.suggestedLedger ?? (parsed.transactions.filter(t => t.ledger === 'business').length * 2 > rows ? 'business' : 'personal'),
      })
    } catch (e) {
      patch(idx, { state: 'failed', note: e instanceof Error ? e.message : undefined })
    }
  }

  useEffect(() => {
    if (started.current) return   // React runs effects twice in development; each read costs an AI call
    started.current = true
    let nextIdx = 0
    const worker = async () => { while (nextIdx < files.length) await read(nextIdx++) }
    for (let i = 0; i < AT_ONCE; i++) void worker()
    createClient().from('accounts').select('name').eq('is_active', true).order('created_at')
      .then(({ data }) => setAccounts((data ?? []).map(a => a.name)))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const busy = items.some(i => i.state === 'waiting' || i.state === 'reading')
  const ready = items.map((it, idx) => ({ it, idx })).filter(({ it }) => it.state === 'ready')
  const toSave = ready.filter(({ it }) => it.account)
  const rowsToSave = toSave.reduce((s, { it }) => s + it.parsed!.transactions.length, 0)
  const finished = !busy && !saving && ready.length === 0

  async function saveAll() {
    setSaving(true)
    for (const { it, idx } of [...toSave].sort((a, b) => dateOf(a.it).localeCompare(dateOf(b.it)))) {
      patch(idx, { state: 'saving' })
      const p = it.parsed!
      const parsedAs = p.detectedAccount?.name ?? p.candidateAccount?.suggested_name ?? null
      const isNew = it.account === NEW && !!p.candidateAccount
      const account = isNew ? p.candidateAccount!.suggested_name : it.account
      const info = stmt(p)
      const payload: IngestSaveRequest = {
        batchId: p.batchId,
        transactions: onAccount(p.transactions, parsedAs, account).map(t => it.ledger === 'each' ? t : { ...t, ledger: it.ledger }),
        createAccount: isNew ? p.candidateAccount : null,
        statementSync: info ? { account_name: account, closing_balance: info.closing_balance, statement_date: info.statement_date ?? null, last4: info.last4 } : null,
      }
      try {
        const { data } = await saveImport(payload, L)
        if (!data.success) throw new Error(data.error)
        const extra = `${data.mergedTransfers ? L('，{n} 笔和另一个户口对上了', { n: String(data.mergedTransfers) }) : ''}${data.skippedDuplicates ? L('，跳过 {duplicates} 笔重复', { duplicates: String(data.skippedDuplicates) }) : ''}${data.mergedManual ? L('，{mergedManual} 笔和你手记的合并', { mergedManual: String(data.mergedManual) }) : ''}`
        patch(idx, { state: 'saved', note: data.warning ?? L('存了 {n} 笔{extra}', { n: String(data.insertedIds.length), extra }) })
      } catch (e) {
        patch(idx, { state: 'ready', note: L('没存成功：{x}', { x: e instanceof Error ? e.message : L('请再试') }) })
      }
    }
    setSaving(false)
  }

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-2xl border border-border">
        {items.map((it, idx) => {
          const skip = (it.parsed?.duplicates.length ?? 0) + (it.parsed?.suspected.length ?? 0)
          const candidate = it.parsed?.candidateAccount
          const off = it.state === 'ready' ? it.parsed!.reconcile?.diff ?? 0 : 0
          const canCreate = candidate && !/unknown|tidak diketahui|未知/i.test(candidate.suggested_name)
          return (
            <li key={idx} className="p-3">
              <div className="flex items-center gap-3">
                <span className={`text-xl ${it.state === 'reading' || it.state === 'saving' ? 'animate-pulse' : ''}`}>{ic(ICON[it.state])}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{it.account && it.account !== NEW ? it.account : it.file.name}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {it.note ?? (it.state === 'ready'
                      ? L('{it} · {n} 笔新的{x}', { it: dateOf(it), n: it.parsed!.transactions.length, x: skip ? L(' · 跳过 {skip} 笔重复', { skip }) : '' })
                      : it.state === 'reading' ? L('正在读…') : it.state === 'saving' ? L('正在存…') : L('排队中'))}
                  </p>
                </div>
                {it.state === 'ready' && (
                  <button onClick={() => patch(idx, { ledger: NEXT[it.ledger] })} disabled={saving}
                    aria-label={L('换个人或生意账本')} className="h-9 px-3 rounded-full border border-border text-xs whitespace-nowrap">
                    {ic(it.ledger === 'business' ? L('🏪 生意') : it.ledger === 'personal' ? L('👤 个人') : L('两边都有'))}
                  </button>
                )}
                {it.state === 'failed' && (
                  <button onClick={() => read(idx)} className="h-9 px-3 rounded-full border border-border text-xs">{L('重试')}</button>
                )}
              </div>
              {Math.abs(off) >= 0.01 && (
                <p className="mt-2 text-xs text-amber-800 dark:text-amber-400">{L('和对账单差 RM {off}，可能漏读一笔。保存后请核对这份', { off: Math.abs(off).toFixed(2) })}</p>
              )}
              {it.state === 'ready' && it.parsed!.detectedAccount?.other_number && (
                <p className="mt-2 text-xs text-amber-800 dark:text-amber-400">{L('同一家银行，但号码不同：对账单是 ••••{printed}，你存的是 ••••{saved}', { printed: it.parsed!.detectedAccount.last4, saved: it.parsed!.detectedAccount.other_number })}</p>
              )}
              {it.state === 'ready' && (!it.parsed!.detectedAccount || it.parsed!.detectedAccount.other_number) && (
                <select value={it.account} onChange={e => patch(idx, { account: e.target.value })} disabled={saving} aria-label={L('这份对账单是哪个户口')}
                  className={`mt-2 w-full h-11 px-3 text-sm rounded-xl border bg-background ${it.account ? 'border-border' : 'border-amber-500'}`}>
                  <option value="">{L('这是哪个户口？请选')}</option>
                  {accounts.map(a => <option key={a} value={a}>{a}</option>)}
                  {canCreate && <option value={NEW}>{L('新建「{suggested_name}」', { suggested_name: candidate.suggested_name })}</option>}
                </select>
              )}
            </li>
          )
        })}
      </ul>

      {finished ? (
        <button onClick={items.some(i => i.state === 'saved') ? onSaved : onCancel} className="w-full h-12 rounded-xl bg-emerald-700 text-white font-semibold">{L('完成')}</button>
      ) : (
        <button onClick={saveAll} disabled={busy || saving || toSave.length === 0}
          className="w-full h-12 rounded-xl bg-emerald-700 text-white font-semibold disabled:opacity-40">
          {busy ? L('正在读 {n}/{n2}', { n: items.filter(i => i.state !== 'waiting' && i.state !== 'reading').length, n2: items.length })
            : saving ? L('正在存…') : L('全部保存（{rowsToSave} 笔）', { rowsToSave })}
        </button>
      )}
      {!busy && !saving && ready.length > toSave.length && (
        <p className="text-xs text-amber-700 dark:text-amber-500 text-center">{L('还有 {x} 份没选户口，不会保存', { x: ready.length - toSave.length })}</p>
      )}
    </div>
  )
}
