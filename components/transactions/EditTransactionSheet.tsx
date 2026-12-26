'use client'

import { useState, useEffect } from 'react'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '@/lib/constants/categories'
import { getCategoryLabel } from '@/lib/utils/category-i18n'
import { useCustomCategories } from '@/lib/hooks/useCustomCategories'
import { cn } from '@/lib/utils'
import { AccountDot } from '@/components/accounts/AccountTile'
import { useLang } from '@/lib/i18n/LanguageProvider'
import type { ExpenseCategory, IncomeCategory, TransactionType, LedgerType } from '@/lib/types/app.types'
import type { Account } from '@/lib/types/app.types'
import { IconTile, ic } from '@/components/ui/icon'
import ReceiptField from '@/components/receipts/ReceiptField'
import { asType } from '@/lib/utils/statement-rows'

interface Txn {
  id: string
  type: TransactionType
  amount: number
  currency: string
  description: string | null
  merchant_name: string | null
  expense_category: string | null
  income_category: string | null
  transaction_date: string
  transaction_time: string | null
  account_name: string
  to_account_name?: string | null
  ledger?: LedgerType
}

interface Props {
  txn: Txn
  open: boolean
  onClose: () => void
  onSaved: () => void
}

export default function EditTransactionSheet({ txn, open, onClose, onSaved }: Props) {
  const { t, lang, L } = useLang()
  const [type, setType] = useState<TransactionType>(txn.type)
  const [amount, setAmount] = useState(txn.amount)
  const [description, setDescription] = useState(txn.merchant_name || txn.description || '')
  const [date, setDate] = useState(txn.transaction_date)
  const [time, setTime] = useState(txn.transaction_time ?? '')
  const [accountName, setAccountName] = useState(txn.account_name)   // a transfer: where it left. '' = one of mine, not known which
  const [toAccount, setToAccount] = useState(txn.to_account_name ?? '')
  const [expenseCat, setExpenseCat] = useState<ExpenseCategory | null>(txn.expense_category as ExpenseCategory | null)
  const [incomeCat, setIncomeCat] = useState<IncomeCategory | null>(txn.income_category as IncomeCategory | null)
  const [ledger, setLedger] = useState<LedgerType>(txn.ledger ?? 'personal')
  const [accounts, setAccounts] = useState<Account[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showCatPicker, setShowCatPicker] = useState(false)

  // Reset state when txn changes
  useEffect(() => {
    setType(txn.type)
    setAmount(txn.amount)
    setDescription(txn.merchant_name || txn.description || '')
    setDate(txn.transaction_date)
    setTime(txn.transaction_time ?? '')
    setAccountName(txn.account_name)
    setToAccount(txn.to_account_name ?? '')
    setLedger(txn.ledger ?? 'personal')
    setExpenseCat(txn.expense_category as ExpenseCategory | null)
    setIncomeCat(txn.income_category as IncomeCategory | null)
    setError(null)
    setShowCatPicker(false)
  }, [txn])

  // Load accounts
  useEffect(() => {
    if (!open) return
    const load = async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data } = await supabase.from('accounts').select('*').eq('user_id', user.id).eq('is_active', true).order('created_at')
      if (data) setAccounts(data as Account[])
    }
    load()
  }, [open])

  function handleTypeChange(newType: TransactionType) {
    const r = asType({ type, account_name: accountName, to_account_name: toAccount || null, expense_category: expenseCat, income_category: incomeCat }, newType)
    setType(r.type); setAccountName(r.account_name); setToAccount(r.to_account_name ?? ''); setExpenseCat(r.expense_category); setIncomeCat(r.income_category)
  }

  async function handleSave() {
    if (type === 'transfer' && accountName === toAccount) { setError(accountName ? L('来源和目标户口不能相同') : L('至少选一个户口')); return }
    setSaving(true)
    setError(null)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Session expired')

      // Update transaction
      const { error: updateError } = await supabase
        .from('transactions')
        .update({
          type,
          amount,
          // The bank's own words (description) stay: a statement that overlaps finds its line by them. Only a transfer shows them, so there a new name goes in
          ...(description !== (txn.merchant_name || txn.description || '') && { merchant_name: description || null, ...(type === 'transfer' && { description: description || null }) }),
          expense_category: type === 'expense' ? expenseCat : null,
          income_category: type === 'income' ? incomeCat : null,
          transaction_date: date,
          transaction_time: time || null,
          account_name: accountName,
          to_account_name: type === 'transfer' ? toAccount || null : null,
          ledger,
        })
        .eq('id', txn.id)
        .eq('user_id', user.id)
      if (updateError) throw new Error(updateError.message)

      // Category changed → propagate to the whole merchant:
      // 1. remember the choice (future imports auto-apply it)
      // 2. backfill ALL other transactions of this merchant to the new category
      if (type === 'expense' && expenseCat && expenseCat !== txn.expense_category && description.trim()) {
        import('@/lib/utils/merchant-memory-client').then(({ rememberUserChoice }) =>
          rememberUserChoice(supabase, user.id, description, expenseCat)
        ).catch(() => {})

        const { data: synced } = await supabase
          .from('transactions')
          .update({ expense_category: expenseCat })
          .eq('user_id', user.id)
          .eq('type', 'expense')
          .ilike('merchant_name', description.trim()) // case-insensitive exact match
          .neq('id', txn.id)
          .select('id')
        if (synced && synced.length > 0) {
          toast.success(L('已同步 {n} 笔「{description}」交易为相同分类', { n: synced.length, description: description.trim() }))
        }
      }

      // Balance is updated automatically by DB trigger (trg_update_account_balance)
      onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  // Built-in categories (localized) + the user's own custom ones
  const customCats = useCustomCategories(type === 'income' ? 'income' : 'expense')
  const catOptions = type === 'transfer' ? [] : [
    ...(type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES).map(c => ({
      value: c.value as string, icon: c.icon, label: getCategoryLabel(c.value, type, lang),
    })),
    ...customCats.map(c => ({ value: c.slug, icon: c.icon, label: c.label })),
  ]
  const currentCatValue = type === 'expense' ? expenseCat : type === 'income' ? incomeCat : null
  const currentCatMeta = catOptions.find(o => o.value === currentCatValue) ?? null

  return (
    <Sheet open={open} onOpenChange={v => { if (!v) onClose() }}>
      <SheetContent side="bottom" className="rounded-t-2xl max-h-[90dvh] overflow-y-auto" showCloseButton={false}>
        <SheetHeader className="pb-2">
          <SheetTitle className="text-base">{t.edit_txn_title}</SheetTitle>
        </SheetHeader>

        <div className="px-4 space-y-3">
          {/* Type switcher */}
          <div className="grid grid-cols-3 gap-1.5">
            {(['expense', 'income', 'transfer'] as const).map(tp => (
              <button
                key={tp}
                onClick={() => handleTypeChange(tp)}
                className={`py-2 text-xs rounded-lg border transition-colors ${
                  type === tp ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-border hover:bg-muted'
                }`}
              >
                {ic(tp === 'expense' ? t.preview_type_expense : tp === 'income' ? t.preview_type_income : t.preview_type_transfer)}
              </button>
            ))}
          </div>

          {/* Personal / Business ledger toggle. A transfer has none: its two accounts say whose money it is */}
          {type !== 'transfer' && <div className="flex items-center gap-2">
            <span className="text-[11px] text-muted-foreground font-medium">{t.ledger_label}:</span>
            <div className="flex rounded-lg border border-border overflow-hidden text-xs">
              {(['personal', 'business'] as LedgerType[]).map(l => (
                <button
                  key={l}
                  onClick={() => setLedger(l)}
                  className={`px-3 py-1.5 transition-colors ${
                    ledger === l
                      ? 'bg-emerald-700 text-white font-semibold'
                      : 'bg-background text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {ic(l === 'personal' ? `👤 ${t.ledger_personal}` : `🏪 ${t.ledger_business}`)}
                </button>
              ))}
            </div>
          </div>}

          {/* Description + Amount */}
          <div className="grid grid-cols-5 gap-2">
            <Input
              className="col-span-3 h-10 text-sm bg-background"
              placeholder={t.edit_txn_name_placeholder}
              value={description}
              onChange={e => setDescription(e.target.value)}
            />
            <Input
              type="number"
              step="0.01"
              className="col-span-2 h-10 text-sm bg-background"
              value={amount}
              onChange={e => setAmount(Math.round((parseFloat(e.target.value) || 0) * 100) / 100)}
            />
          </div>

          {/* Date + Time */}
          <div className="grid grid-cols-2 gap-2">
            <Input
              type="date"
              className="h-10 text-sm bg-background"
              value={date}
              onChange={e => setDate(e.target.value)}
            />
            <Input
              type="time"
              className="h-10 text-sm bg-background"
              value={time}
              onChange={e => setTime(e.target.value)}
              placeholder={L('时间（选填）')}
            />
          </div>

          {/* Category picker */}
          {type !== 'transfer' && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">{t.edit_txn_category_label}</p>
              <button
                onClick={() => setShowCatPicker(!showCatPicker)}
                className="flex items-center gap-2 w-full px-3 py-2 rounded-lg border border-border bg-background text-sm hover:bg-muted transition-colors"
              >
                <span className="text-lg">{ic(currentCatMeta?.icon ?? '📌')}</span>
                <span className="flex-1 text-left">{currentCatMeta?.label ?? t.edit_txn_category_placeholder}</span>
                <span className="text-muted-foreground text-xs">{showCatPicker ? '▲' : '▼'}</span>
              </button>
              {showCatPicker && (
                <div className="grid grid-cols-4 gap-1 max-h-52 overflow-y-auto p-1 bg-muted/30 rounded-lg">
                  {catOptions.map(opt => (
                    <button
                      key={opt.value}
                      onClick={() => {
                        if (type === 'expense') setExpenseCat(opt.value as ExpenseCategory)
                        else setIncomeCat(opt.value as IncomeCategory)
                        setShowCatPicker(false)
                      }}
                      className={cn(
                        'flex flex-col items-center gap-0.5 p-1.5 rounded-lg text-[11px] transition-colors',
                        currentCatValue === opt.value
                          ? 'bg-emerald-700 text-white'
                          : 'bg-background hover:bg-muted'
                      )}
                    >
                      <IconTile e={opt.icon} className="size-9 text-base" />
                      <span className="leading-tight text-center line-clamp-2">{ic(opt.label)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Account picker */}
          {type === 'transfer' ? (
            <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
              {([[L('从'), accountName, setAccountName], [L('到'), toAccount, setToAccount]] as const).map(([label, value, set], i) => (
                <label key={label} className={`min-w-0 text-[11px] font-semibold text-muted-foreground ${i ? 'col-start-3' : ''}`}>{label}
                  <select value={value} onChange={e => set(e.target.value)} className="mt-1 h-11 w-full rounded-xl border border-border bg-background px-2 text-sm font-normal text-foreground">
                    <option value="">{L('另一个户口（还不知道）')}</option>
                    {value && !accounts.some(a => a.name === value) && <option value={value}>{value}</option>}
                    {accounts.map(a => <option key={a.id} value={a.name}>{a.name}</option>)}
                  </select>
                </label>
              ))}
              <span aria-hidden className="col-start-2 row-start-1 pb-3 text-muted-foreground">→</span>
            </div>
          ) : <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">{t.preview_account_label}</p>
            <div className="flex gap-1.5 flex-wrap">
              {accounts.map(acct => (
                <button
                  key={acct.id}
                  onClick={() => setAccountName(acct.name)}
                  className={`flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-full border transition-colors ${
                    accountName === acct.name
                      ? 'bg-emerald-700 border-emerald-700 text-white'
                      : 'border-border hover:bg-muted'
                  }`}
                >
                  <AccountDot name={acct.name} type={acct.account_type} />
                  <span>{acct.name}</span>
                </button>
              ))}
            </div>
          </div>}

          {type !== 'transfer' && <ReceiptField txnId={txn.id} />}

          {error && <p className="text-xs text-red-600">{error}</p>}

          {/* Save / Cancel */}
          <div className="grid grid-cols-2 gap-2 pt-1 pb-4">
            <Button variant="outline" onClick={onClose} disabled={saving}>{t.cancel}</Button>
            <Button
              className="bg-emerald-700 text-white hover:bg-emerald-800"
              onClick={handleSave}
              disabled={saving || amount <= 0}
            >
              {ic(saving ? t.edit_txn_saving : `💾 ${t.save}`)}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
