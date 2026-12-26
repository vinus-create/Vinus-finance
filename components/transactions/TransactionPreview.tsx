'use client'

import { toast } from 'sonner'
import { useState, useEffect, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { createClient } from '@/lib/supabase/client'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, EXPENSE_CATEGORY_MAP, INCOME_CATEGORY_MAP } from '@/lib/constants/categories'
import { useCustomCategories, type CustomCategory } from '@/lib/hooks/useCustomCategories'
import { cn } from '@/lib/utils'
import type { ParsedTransaction } from '@/lib/ai/parser'
import type { Account, LedgerType, ExpenseCategory, IncomeCategory } from '@/lib/types/app.types'
import type { IngestMeta, IngestSaveRequest, SaveTransactionRow } from '@/lib/types/ingest.types'
import { AccountDot } from '@/components/accounts/AccountTile'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { getCategoryLabel } from '@/lib/utils/category-i18n'
import type { LangCode } from '@/lib/i18n'
import SuccessCelebration from '@/components/ui/SuccessCelebration'
import type { DetectedAccount } from './PDFParser'
import StatementCheck from './StatementCheck'
import { todayMY } from '@/lib/utils/date'
import { pickAccount } from '@/lib/utils/account-alias'
import { asType, onAccount } from '@/lib/utils/statement-rows'
import { shortNames } from '@/lib/utils/books'
import { Icon, IconTile, ic } from '@/components/ui/icon'
import { shrinkPhoto, storeReceipt } from '@/lib/utils/receipt'
import { saveImport } from '@/lib/utils/upload'

interface Props {
  transactions: ParsedTransaction[]
  detectedAccount?: DetectedAccount | null
  ingestMeta?: IngestMeta | null
  onDiscard: () => void
  onSaved: () => void
}

type SkippedRow = ParsedTransaction & { certain: boolean }

/** Category slug on a row, or null for transfers / uncategorized. */
function catSlug(t: ParsedTransaction): string | null {
  if (t.type === 'expense') return t.expense_category ?? null
  if (t.type === 'income') return t.income_category ?? null
  return null
}

function builtinMeta(slug: string, type: ParsedTransaction['type']) {
  return type === 'expense'
    ? EXPENSE_CATEGORY_MAP[slug as ExpenseCategory]
    : INCOME_CATEGORY_MAP[slug as IncomeCategory]
}

function getTxnIcon(t: ParsedTransaction, custom: CustomCategory[]): string {
  const slug = catSlug(t)
  if (!slug) return '🔄'
  return builtinMeta(slug, t.type)?.icon
    ?? custom.find(c => c.slug === slug)?.icon
    ?? (t.type === 'income' ? '💰' : '💸')
}

function getTxnLabel(txn: ParsedTransaction, fallback: string, lang: LangCode, custom: CustomCategory[]): string {
  const slug = catSlug(txn)
  if (!slug) return fallback
  if (builtinMeta(slug, txn.type)) return getCategoryLabel(slug, txn.type, lang)
  return custom.find(c => c.slug === slug)?.label ?? slug
}

export default function TransactionPreview({ transactions, detectedAccount, ingestMeta, onDiscard, onSaved }: Props) {
  // Rows start on the detected/candidate account; from then on the row value is
  // the single source of truth — save() must never override a user's choice.
  const [edited, setEdited] = useState<SaveTransactionRow[]>(() => {
    const defaultAccount = detectedAccount?.name ?? ingestMeta?.candidateAccount?.suggested_name ?? null
    return onAccount(transactions, defaultAccount, defaultAccount)
  })
  const [skipped, setSkipped] = useState<SkippedRow[]>(() => [
    ...(ingestMeta?.suspected ?? []).map(t => ({ ...t, certain: false })),
    ...(ingestMeta?.duplicates ?? []).map(t => ({ ...t, certain: true })),
  ])
  // An unidentified bank ("Unknown Bank") should not silently become a new account
  const unknownBank = /unknown|tidak diketahui|未知/i.test(ingestMeta?.candidateAccount?.suggested_name ?? '')
  const candidate = ingestMeta?.candidateAccount ?? null
  const [createCandidate, setCreateCandidate] = useState(!!candidate && !detectedAccount && !unknownBank)
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null)
  const [customAccount, setCustomAccount] = useState<Record<number, string>>({})
  const [showCustomInput, setShowCustomInput] = useState<Record<number, boolean>>({})
  const [accounts, setAccounts] = useState<Account[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showCelebration, setShowCelebration] = useState(false)
  // Rows whose category the user set by hand here — remembered on save so the
  // same merchant auto-categorizes on the next import.
  const [catTouched, setCatTouched] = useState<Set<number>>(new Set())
  const [globalLedger, setGlobalLedger] = useState<LedgerType | 'each'>(() => ingestMeta?.suggestedLedger === 'both' ? 'each'
    : ingestMeta?.suggestedLedger ?? (transactions.some(tx => tx.ledger === 'business') ? 'business' : 'personal'))
  const [globalAccount, setGlobalAccount] = useState<string>(detectedAccount?.name ?? candidate?.suggested_name ?? '')
  const { t, lang, L } = useLang()
  const customCats = useCustomCategories()

  const candidateName = candidate?.suggested_name
  const loadAccounts = useCallback(async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const { data } = await supabase
      .from('accounts')
      .select('*')
      .eq('user_id', user.id)
      .eq('is_active', true)
      .order('created_at', { ascending: true })
    if (data && data.length > 0) {
      const accts = data as Account[]
      setAccounts(accts)
      // Same strict mapping the save route applies, so the preview shows the
      // account each row will really land in ("Touch n Go" → "TNG eWallet").
      // Exact names (incl. the user's own picks) are never touched.
      const fix = (n: string | null | undefined) =>
        !n || n === candidateName || accts.some(a => a.name === n) ? n : (pickAccount(n, accts)?.name ?? n)
      setEdited(prev => prev.map(t => ({
        ...t,
        account_name: fix(t.account_name) ?? t.account_name,
        to_account_name: t.type === 'transfer' ? (fix(t.to_account_name) ?? null) : t.to_account_name,
      })))
    }
  }, [candidateName])

  useEffect(() => { loadAccounts() }, [loadAccounts])

  function update(idx: number, patch: Partial<ParsedTransaction>) {
    setEdited(prev => prev.map((txn, i) => i === idx ? { ...txn, ...patch } : txn))
  }

  /** Drop a row from this import entirely (it is simply never saved). */
  function removeRow(idx: number) {
    setEdited(prev => prev.filter((_, i) => i !== idx))
    setCatTouched(prev => new Set([...prev].filter(i => i !== idx).map(i => i > idx ? i - 1 : i)))   // the rows below move up
    setShowCustomInput({})
    setExpandedIdx(null)
  }

  /** Built-in (localized) + user's custom categories for a row's type. */
  function catOptionsFor(type: ParsedTransaction['type']) {
    if (type === 'transfer') return []
    const builtins = type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES
    return [
      ...builtins.map(c => ({ value: c.value as string, icon: c.icon, label: getCategoryLabel(c.value, type, lang) })),
      ...customCats.filter(c => c.kind === type).map(c => ({ value: c.slug, icon: c.icon, label: c.label })),
    ]
  }

  function applyGlobalAccount(name: string) {
    setGlobalAccount(name)
    setEdited(prev => onAccount(prev, globalAccount || null, name))
    setCreateCandidate(name === candidateName)
    setShowCustomInput({})
  }

  function resolvedAccountName(idx: number): string {
    if (showCustomInput[idx]) return customAccount[idx] ?? ''
    return edited[idx].account_name
  }

  function selectAccount(idx: number, name: string) {
    setShowCustomInput(prev => ({ ...prev, [idx]: false }))
    update(idx, { account_name: name })
  }

  function selectCustom(idx: number) {
    setShowCustomInput(prev => ({ ...prev, [idx]: true }))
    setCustomAccount(prev => ({ ...prev, [idx]: edited[idx].account_name }))
  }

  function commitCustom(idx: number, name: string) {
    if (name.trim()) update(idx, { account_name: name.trim() })
    setShowCustomInput(prev => ({ ...prev, [idx]: false }))
  }

  /** Pull a default-skipped (suspected duplicate) row back into the import list */
  function includeSkipped(idx: number) {
    const row = skipped[idx]
    if (!row) return
    setSkipped(prev => prev.filter((_, i) => i !== idx))
    setEdited(prev => [...prev, { ...row, is_duplicate_override: true }])
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    try {
      const rows: SaveTransactionRow[] = edited
        .filter(txn => txn.amount > 0)
        .map(txn => ({
          ...txn,
          // a transfer's source may legitimately be unknown ("") — never invent 'Cash'
          account_name: txn.type === 'transfer'
            ? (txn.account_name ?? '')
            : (txn.account_name || globalAccount || 'Cash'),
          to_account_name: txn.type === 'transfer' ? (txn.to_account_name ?? null) : null,
          ledger: globalLedger === 'each' ? txn.ledger : globalLedger,
        }))

      // Balance and number belong to whichever account the user says the statement is
      const info = detectedAccount ?? candidate
      const statementSync = info && globalAccount
        ? { account_name: globalAccount, closing_balance: info.closing_balance, statement_date: info.statement_date ?? null, last4: info.last4 }
        : null

      const payload: IngestSaveRequest = {
        batchId: ingestMeta?.batchId ?? null,
        transactions: rows,
        createAccount: createCandidate ? candidate : null,
        statementSync,
      }

      const { data } = await saveImport(payload, L)
      if (!data.success) throw new Error(data.error ?? t.preview_error_save)
      if (data.warning) toast.error(data.warning)
      if (data.mergedTransfers) toast.success(L('{n} 笔转账和另一个户口对上了，合成一笔', { n: String(data.mergedTransfers) }))
      if (data.mergedManual) toast.success(L('{mergedManual} 笔你手记过，已和对账单合并', { mergedManual: String(data.mergedManual) }))

      // Keep the photo with what it paid for. The rows are saved already, so a failure here only says so.
      const photo = ingestMeta?.receipt
      if (photo && data.insertedIds?.length) {
        try {
          const supabase = createClient()
          const { data: { user } } = await supabase.auth.getUser()
          if (!user) throw new Error(L('未登录'))
          const jpeg = await shrinkPhoto(photo)
          const problems = await Promise.all((data.insertedIds as string[]).map(id => storeReceipt(supabase, user.id, id, jpeg)))
          const problem = problems.find(Boolean)
          if (problem) throw new Error(problem)
        } catch (e) {
          toast.error(L('交易已保存，但照片没有存进单据夹：{x}', { x: e instanceof Error ? L(e.message) : '' }))
        }
      }

      // Remember hand-picked categories so the next import auto-applies them.
      // Fire-and-forget: a failed memory write must never block the save.
      if (catTouched.size > 0) {
        void (async () => {
          try {
            const { rememberUserChoice } = await import('@/lib/utils/merchant-memory-client')
            const supabase = createClient()
            const { data: { user } } = await supabase.auth.getUser()
            if (!user) return
            const seen = new Set<string>()
            for (const idx of catTouched) {
              const row = edited[idx]
              const merchant = row?.merchant_name?.trim()
              if (!row || row.type !== 'expense' || !merchant || !row.expense_category) continue
              const key = merchant.toLowerCase()
              if (seen.has(key)) continue
              seen.add(key)
              await rememberUserChoice(supabase, user.id, merchant, row.expense_category)
            }
          } catch { /* memory is best-effort */ }
        })()
      }

      // Balances are applied by the DB trigger; closing balance synced server-side
      setShowCelebration(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : t.preview_error_save)
    } finally {
      setSaving(false)
    }
  }

  // Every row is shown, also one the AI could not read completely: a row that quietly goes missing
  // is worse than a row that asks. Saving waits until each has a date and an amount.
  const unread = edited.filter(txn => !(txn.amount > 0) || txn.date_unknown).length
  const saveLabel = edited.length > 1
    ? t.preview_save_many.replace('{n}', String(edited.length))
    : t.preview_save

  return (
    <div className="px-4 pb-4 space-y-3 relative">
      {showCelebration && <SuccessCelebration onDone={onSaved} />}

      {/* Detected account badge */}
      {detectedAccount && (
        <div className={`flex items-center gap-2 p-3 rounded-xl text-xs ${
          detectedAccount.was_created
            ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-400'
            : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400'
        }`}>
          <span className="text-base"><Icon e="🏦" /></span>
          <div>
            <p className="font-semibold">{L('认出户口：{name}', { name: detectedAccount.name })}</p>
            <p className="opacity-80">
              {detectedAccount.last4 && `••••${detectedAccount.last4} · `}
              {detectedAccount.closing_balance !== null && L('结余 RM {closing_balance}', { closing_balance: detectedAccount.closing_balance.toLocaleString('en-MY', { minimumFractionDigits: 2 }) })}
            </p>
          </div>
        </div>
      )}
      {detectedAccount?.other_number && (
        <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-400">
          <Icon e="⚠️" />{' '}{L('同一家银行，但号码不同：对账单是 ••••{printed}，你存的是 ••••{saved}。如果是另一个户口，请点下面新建', { printed: detectedAccount.last4, saved: detectedAccount.other_number })}
        </p>
      )}

      {/* Account auto-discovery: offer to create the statement's account */}
      {candidate && (
        <button
          onClick={() => !createCandidate ? applyGlobalAccount(candidate.suggested_name) : detectedAccount ? applyGlobalAccount(detectedAccount.name) : setCreateCandidate(false)}
          className={`w-full flex items-center gap-2 p-3 rounded-xl text-xs text-left transition-colors ${
            createCandidate
              ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-400'
              : 'bg-muted text-muted-foreground'
          }`}
        >
          <span className="text-base">{ic(createCandidate ? '✅' : '⬜')}</span>
          <div>
            <p className="font-semibold"><Icon e="✨" />{' '}{L('自动创建户口：{suggested_name}', { suggested_name: candidate.suggested_name })}</p>
            {unknownBank && <p className="text-amber-700">{L('没认出是哪家银行 —— 建议不要新建，直接在下面「户口」里选你的户口')}</p>}
            <p className="opacity-80">
              {candidate.last4 && `••••${candidate.last4} · `}
              {candidate.closing_balance !== null
                ? L('结余 RM {closing_balance}', { closing_balance: candidate.closing_balance.toLocaleString('en-MY', { minimumFractionDigits: 2 }) })
                : L('从对账单检测到新户口')}
            </p>
          </div>
        </button>
      )}

      <StatementCheck check={ingestMeta?.reconcile} noAi={ingestMeta?.noAi} />

      {/* Personal / Business ledger toggle */}
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-muted-foreground font-medium">{t.ledger_label}:</span>
        <div className="flex rounded-lg border border-border overflow-hidden text-xs">
          {(edited.length > 1 ? ['personal', 'business', 'each'] as const : ['personal', 'business'] as const).map(l => (
            <button key={l} onClick={() => setGlobalLedger(l)}
              className={`px-3 py-1.5 transition-colors ${globalLedger === l ? 'bg-emerald-700 text-white font-semibold' : 'bg-background text-muted-foreground hover:bg-muted'}`}>
              {ic(l === 'personal' ? `👤 ${t.ledger_personal}` : l === 'business' ? `🏪 ${t.ledger_business}` : L('一笔一笔分'))}
            </button>
          ))}
        </div>
      </div>

      {/* Global account picker */}
      {accounts.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">{t.preview_account_label}</p>
          <div className="flex gap-1.5 flex-wrap">
            {accounts.map(acct => (
              <button key={acct.id} onClick={() => applyGlobalAccount(acct.name)}
                className={`flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-full border transition-colors ${
                  globalAccount === acct.name
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'border-border hover:bg-muted'}`}>
                <AccountDot name={acct.name} type={acct.account_type} />
                <span>{acct.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <p className="text-xs text-muted-foreground">{edited.length} {t.preview_detected}</p>

      {/* Transaction cards */}
      <div className="space-y-2 max-h-[50dvh] overflow-y-auto pr-0.5">
        {edited.map((txn, origIdx) => {
          const isExpanded = expandedIdx === origIdx
          const acctName = resolvedAccountName(origIdx)
          const [from, to] = shortNames(acctName, txn.to_account_name), words = txn.merchant_name || txn.description
          const catOptions = catOptionsFor(txn.type)
          const currentCat = catSlug(txn)

          return (
            <Card key={txn.id ?? origIdx} className="bg-muted border-0 overflow-hidden py-0">
              <CardContent className="p-0">
                <div className="p-3 flex items-start gap-2">
                  <IconTile e={getTxnIcon(txn, customCats)} className="size-9 text-base" />
                  <div className="flex-1 min-w-0">
                    <p className="line-clamp-2 text-sm font-medium">
                      {txn.confidence < 0.6 && <span title={L('AI 解析置信度低，请核对')} className="mr-1"><Icon e="⚠️" /></span>}
                      {txn.is_duplicate_override && <span title={L('疑似重复 — 已强制导入')} className="mr-1 text-amber-700"><Icon e="🔁" /></span>}
                      {txn.type === 'transfer' ? `${from || L('另一个户口')} → ${to || L('另一个户口')}` : words || t.txn_unnamed}
                    </p>
                    <p className="text-xs text-muted-foreground">{txn.type === 'transfer' ? words || t.preview_transfer
                      : `${getTxnLabel(txn, t.preview_transfer, lang, customCats)}${acctName && acctName === globalAccount ? '' : ` • ${acctName || 'Cash'}`}`}</p>
                    {txn.joins && <p className="text-xs text-blue-700 dark:text-blue-400"><Icon e="🔗" />{' '}{L('另一个户口 {date} 已经有这笔，会合成一笔', { date: txn.joins.slice(5).replace('-', '/') })}</p>}
                    {txn.date_unknown ? (
                      <button onClick={() => setExpandedIdx(origIdx)} className="text-xs font-medium text-amber-700 dark:text-amber-400 underline">{L('日期读不到，点这里填')}</button>
                    ) : (
                      <p className="text-xs text-muted-foreground">{txn.transaction_date}</p>
                    )}
                    {!(txn.amount > 0) && <button onClick={() => setExpandedIdx(origIdx)} className="block text-xs font-medium text-amber-700 dark:text-amber-400 underline">{L('金额读不到，点这里填')}</button>}
                    {accounts.length > 0 && (() => {
                      const creating = createCandidate ? candidateName : null
                      const known = (n?: string | null) => !n || n === creating || accounts.some(a => a.name === n)
                      if (txn.type === 'transfer' && !known(txn.to_account_name)) return (
                        <p className="text-[11px] text-amber-700"><Icon e="⚠️" /> {L('「{name}」不是你的户口，保存会新建它 —— 如果是付给别人的钱，请改成「支出」', { name: txn.to_account_name ?? '' })}</p>
                      )
                      if (!known(acctName)) return (
                        <p className="text-[11px] text-amber-700"><Icon e="⚠️" />{' '}{L('「{acctName}」不是你启用中的户口，保存会新建它 —— 点「编辑」可改成已有户口', { acctName })}</p>
                      )
                      return null
                    })()}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className={cn('text-sm font-semibold tabular-nums', txn.type === 'income' ? 'text-emerald-700' : txn.type === 'transfer' ? 'text-muted-foreground' : 'text-foreground')}>
                      {txn.type === 'income' ? '+' : txn.type === 'transfer' ? '' : '−'}{txn.currency && txn.currency !== 'MYR' ? txn.currency : 'RM'} {txn.amount.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {globalLedger === 'each' && txn.type !== 'transfer' && (
                        <button onClick={() => update(origIdx, { ledger: txn.ledger === 'business' ? 'personal' : 'business' })}
                          aria-label={txn.ledger === 'business' ? L('这笔是生意的，点一下改成个人') : L('这笔是个人的，点一下改成生意')}
                          className={cn('flex h-9 items-center gap-1 rounded-lg px-2 text-xs', txn.ledger === 'business' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-background text-muted-foreground')}>
                          {ic(txn.ledger === 'business' ? `🏪 ${t.ledger_business}` : `👤 ${t.ledger_personal}`)}
                        </button>
                      )}
                      <button onClick={() => setExpandedIdx(isExpanded ? null : origIdx)}
                        className="h-9 rounded-lg bg-background px-2.5 text-xs text-muted-foreground hover:bg-foreground/10">
                        {isExpanded ? t.preview_done : t.preview_edit}
                      </button>
                      <button onClick={() => removeRow(origIdx)} title={L('不导入这笔')} aria-label={L('不导入这笔')}
                        className="flex size-9 items-center justify-center text-sm text-muted-foreground hover:text-red-600">
                        <Icon e="🗑️" />
                      </button>
                    </div>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-border/50 px-3 pb-3 pt-2 space-y-3 bg-background/50">
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['expense', 'income', 'transfer'] as const).map(tp => (
                        <button key={tp}
                          onClick={() => update(origIdx, asType(txn, tp))}
                          className={`py-1.5 text-xs rounded-lg border transition-colors ${txn.type === tp ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-border hover:bg-muted'}`}>
                          {ic(tp === 'expense' ? t.preview_type_expense : tp === 'income' ? t.preview_type_income : t.preview_type_transfer)}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-5 gap-2">
                      <Input className="col-span-3 h-9 text-sm bg-background" placeholder={t.txn_unnamed}
                        value={txn.merchant_name || txn.description || ''}
                        onChange={e => update(origIdx, { merchant_name: e.target.value, description: e.target.value })} />
                      <Input type="number" step="0.01" className="col-span-2 h-9 text-sm bg-background"
                        value={txn.amount || ''} onChange={e => update(origIdx, { amount: Math.round((parseFloat(e.target.value) || 0) * 100) / 100 })} />
                    </div>

                    <div className="flex gap-2">
                      <Input type="date" aria-label={L('日期')} className={cn('h-9 text-sm bg-background', txn.date_unknown && 'border-amber-500')} value={txn.date_unknown ? '' : txn.transaction_date}
                        onChange={e => e.target.value && update(origIdx, { transaction_date: e.target.value, date_unknown: false })} />
                      {txn.date_unknown && <Button variant="outline" className="h-9 text-xs shrink-0" onClick={() => update(origIdx, { transaction_date: todayMY(), date_unknown: false })}>{L('用今天')}</Button>}
                    </div>

                    {/* Category picker — built-in (localized) + custom, per row type */}
                    {catOptions.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                          {t.edit_txn_category_label}
                        </p>
                        <div className="grid grid-cols-4 gap-1 max-h-40 overflow-y-auto p-1 bg-muted/30 rounded-lg">
                          {catOptions.map(opt => (
                            <button
                              key={opt.value}
                              onClick={() => {
                                update(origIdx, txn.type === 'expense'
                                  ? { expense_category: opt.value as ExpenseCategory, income_category: null }
                                  : { income_category: opt.value as IncomeCategory, expense_category: null })
                                setCatTouched(prev => new Set(prev).add(origIdx))
                              }}
                              className={cn(
                                'flex flex-col items-center gap-0.5 p-1.5 rounded-lg text-[11px] transition-colors',
                                currentCat === opt.value ? 'bg-emerald-700 text-white' : 'bg-background hover:bg-muted'
                              )}
                            >
                              <IconTile e={opt.icon} className="size-9 text-base" />
                              <span className="leading-tight text-center line-clamp-2">{ic(opt.label)}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                        {txn.type === 'transfer' ? L('从 (From)') : t.preview_account_label}
                      </p>
                      {txn.type === 'transfer' && !txn.account_name?.trim() && (
                        <p className="text-[11px] text-amber-700">
                          {L('不知道是哪个户口也没关系，留空就好：导入那个银行的对账单时会自动补上')}
                        </p>
                      )}
                      <div className="flex gap-1.5 flex-wrap">
                        {accounts.map(acct => (
                          <button key={acct.id} onClick={() => selectAccount(origIdx, acct.name)}
                            className={`flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-full border transition-colors ${
                              txn.account_name === acct.name && !showCustomInput[origIdx]
                                ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-border hover:bg-muted'}`}>
                            <AccountDot name={acct.name} type={acct.account_type} />
                            <span>{acct.name}</span>
                          </button>
                        ))}
                        <button onClick={() => selectCustom(origIdx)}
                          className={`text-xs px-2.5 py-1.5 rounded-full border transition-colors ${
                            showCustomInput[origIdx] ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-dashed border-border hover:bg-muted text-muted-foreground'}`}>
                          {t.preview_custom_account}
                        </button>
                      </div>
                      {showCustomInput[origIdx] && (
                        <div className="flex gap-2 mt-1">
                          <Input autoFocus className="h-8 text-sm flex-1 bg-background" placeholder="e.g. Alliance Bank"
                            value={customAccount[origIdx] ?? ''} onChange={e => setCustomAccount(prev => ({ ...prev, [origIdx]: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') commitCustom(origIdx, customAccount[origIdx] ?? '') }} />
                          <button onClick={() => commitCustom(origIdx, customAccount[origIdx] ?? '')}
                            className="text-xs px-3 py-1.5 rounded-lg bg-emerald-700 text-white">{t.preview_done}</button>
                        </div>
                      )}
                    </div>

                    {txn.type === 'transfer' && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">{L('到 (To)')}</p>
                        <div className="flex gap-1.5 flex-wrap">
                          {accounts.filter(acct => acct.name !== txn.account_name).map(acct => (
                            <button key={acct.id} onClick={() => update(origIdx, { to_account_name: acct.name })}
                              className={`flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-full border transition-colors ${
                                txn.to_account_name === acct.name ? 'bg-blue-600 border-blue-600 text-white' : 'border-border hover:bg-muted'}`}>
                              <AccountDot name={acct.name} type={acct.account_type} />
                              <span>{acct.name}</span>
                            </button>
                          ))}
                        </div>
                        {!txn.to_account_name && <p className="text-[11px] text-amber-700">{L('不知道是哪个户口也没关系，留空就好：导入那个银行的对账单时会自动补上')}</p>}
                      </div>
                    )}

                    {txn.is_tax_deductible && <p className="text-xs text-blue-600">{t.preview_tax_deductible}</p>}
                  </div>
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Skipped duplicates — default not imported, tap to override */}
      {skipped.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-amber-700">
            <Icon e="⚠️" />{' '}{L('{n} 笔疑似重复（已自动跳过 — 点击可强制导入）', { n: skipped.length })}
          </p>
          <div className="space-y-1.5 max-h-[22dvh] overflow-y-auto pr-0.5">
            {skipped.map((txn, i) => (
              <button key={i} onClick={() => includeSkipped(i)}
                className="w-full flex items-center gap-2 p-2.5 rounded-xl bg-muted/60 opacity-60 hover:opacity-100 text-left transition-opacity">
                <span className="text-base shrink-0">{ic(txn.certain ? '🔒' : '🔁')}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium truncate line-through">{txn.merchant_name || txn.description || t.txn_unnamed}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {txn.transaction_date} · {txn.certain ? L('参考号相同 {x}', { x: txn.reference_number ?? '' }) : L('日期/金额/户口相同')}
                  </p>
                </div>
                <span className="text-xs font-semibold shrink-0">RM {txn.amount.toFixed(2)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <p className="text-xs text-red-600">{error}</p>}

      <Button className="w-full bg-emerald-700 text-white hover:bg-emerald-800 h-11"
        onClick={handleSave} disabled={saving || edited.length === 0 || unread > 0}>
        {ic(saving ? t.preview_saving : unread > 0 ? L('还有 {n} 笔要补日期或金额', { n: unread }) : `💾 ${saveLabel}`)}
      </Button>

      <Button variant="ghost" className="w-full" onClick={onDiscard} disabled={saving}>
        {t.preview_discard}
      </Button>
    </div>
  )
}
