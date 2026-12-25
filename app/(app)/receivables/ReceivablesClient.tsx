'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useFabAction } from '@/lib/hooks/useFabAction'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { createClient } from '@/lib/supabase/client'
import { useLang } from '@/lib/i18n/LanguageProvider'
import EmptyState from '@/components/ui/EmptyState'
import type { Receivable } from '@/lib/types/app.types'
import { cn } from '@/lib/utils'
import { todayMY } from '@/lib/utils/date'
import { ic } from '@/components/ui/icon'
import { toast } from 'sonner'
import { payments } from '@/lib/utils/receivable'
import RepaySheet, { AccountChips, type ChipAccount } from './RepaySheet'

interface Props {
  unpaid: Receivable[]
  paid: Receivable[]
  accounts: ChipAccount[]
}

export default function ReceivablesClient({ unpaid, paid, accounts }: Props) {
  const { t, L } = useLang()
  const router = useRouter()
  const [addOpen, setAddOpen] = useState(false)
  useFabAction(() => setAddOpen(true))
  const [paying, setPaying] = useState<Receivable | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Form state
  const [debtorName, setDebtorName] = useState('')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [fromAccount, setFromAccount] = useState('')

  function resetForm() {
    setDebtorName(''); setAmount(''); setDescription(''); setDueDate(''); setFromAccount(''); setError(null)
  }

  async function handleAdd() {
    if (!debtorName.trim() || !amount) { setError(t.form_err_receivable); return }
    setSaving(true); setError(null)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error(t.err_session)
      const { error: e } = await supabase.from('receivables').insert({
        user_id: user.id,
        debtor_name: debtorName.trim(),
        amount: parseFloat(amount),
        description: description.trim() || null,
        due_date: dueDate || null,
        is_paid: false,
      })
      if (e) throw new Error(e.message)
      // Lending is not spending: the money leaves the account as a transfer
      if (fromAccount) {
        const { error: txnErr } = await supabase.from('transactions').insert({
          user_id: user.id, type: 'transfer', amount: parseFloat(amount), currency: 'MYR', account_name: fromAccount, to_account_name: null,
          transaction_date: todayMY(), merchant_name: debtorName.trim(), description: L('借给 {debtorName}', { debtorName: debtorName.trim() }), ledger: 'personal',
        })
        if (txnErr) toast.error(L('借出已记录，但没有从 {fromAccount} 扣款', { fromAccount }))
      }
      setAddOpen(false); resetForm(); router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : t.err_unknown)
    } finally { setSaving(false) }
  }

  async function handleDelete(id: string) {
    if (!confirm(t.receivable_delete_confirm)) return
    const supabase = createClient()
    const { error: e } = await supabase.from('receivables').delete().eq('id', id)
    if (e) toast.error(e.message)
    router.refresh()
  }

  function renderItem(item: Receivable) {
    const today = todayMY()
    const isOverdue = !item.is_paid && item.due_date && item.due_date < today

    const parts = payments(item.notes)

    return (
      <div key={item.id} className="p-4 rounded-2xl bg-card border border-border space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-sm">{item.debtor_name}</p>
            {item.description && <p className="text-xs text-muted-foreground truncate">{item.description}</p>}
            {item.due_date && !item.is_paid && (
              <p className={cn('text-xs', isOverdue ? 'text-red-600 font-medium' : 'text-muted-foreground')}>
                {ic(isOverdue ? t.receivable_overdue : `${t.receivable_due}: ${item.due_date}`)}
              </p>
            )}
            {item.is_paid && item.paid_date && (
              <p className="text-xs text-emerald-700">{t.receivable_paid_on} {item.paid_date}</p>
            )}
            {!item.is_paid && parts.length > 0 && (
              <p className="text-xs text-emerald-700">{L('已收回 RM {x}（{n} 次）', { x: parts.reduce((s, p) => s + p.amount, 0).toFixed(2), n: parts.length })}</p>
            )}
          </div>
          <div className="text-right shrink-0">
            <p className="font-bold text-amber-700">RM {item.amount.toLocaleString('en-MY', { minimumFractionDigits: 2 })}</p>
            <button onClick={() => handleDelete(item.id)} className="text-xs text-muted-foreground hover:text-red-600 mt-0.5">{L('删除')}</button>
          </div>
        </div>
        {!item.is_paid && (
          <Button size="sm" variant="outline" onClick={() => setPaying(item)}
            className="w-full h-10 text-xs border-emerald-300 text-emerald-700 hover:bg-emerald-50">
            {L('收到还款')}
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="px-4 mt-4 pb-24">
      <Tabs defaultValue="unpaid">
        <TabsList className="grid grid-cols-2 w-full mb-4">
          <TabsTrigger value="unpaid">{t.receivables_unpaid_tab} ({unpaid.length})</TabsTrigger>
          <TabsTrigger value="paid">{t.receivables_paid_tab} ({paid.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="unpaid" className="space-y-3">
          {unpaid.length === 0
            ? <EmptyState emoji="🤝" title={t.receivables_empty} body={t.receivables_empty_hint} />
            : unpaid.map(renderItem)
          }
        </TabsContent>

        <TabsContent value="paid" className="space-y-3">
          {paid.length === 0
            ? <EmptyState emoji="✅" title={t.receivables_paid_empty} body="" />
            : paid.map(renderItem)
          }
        </TabsContent>
      </Tabs>


      {paying && <RepaySheet key={paying.id} item={paying} accounts={accounts} onClose={() => setPaying(null)} />}

      {/* Add Sheet */}
      <Sheet open={addOpen} onOpenChange={setAddOpen}>
        <SheetContent side="bottom" className="rounded-t-2xl max-h-[85dvh] overflow-y-auto pb-safe">
          <SheetHeader className="mb-4"><SheetTitle>{t.form_add_receivable}</SheetTitle></SheetHeader>
          <div className="space-y-3 px-4 pb-6">
            <div>
              <p className="text-xs text-muted-foreground mb-1">{t.form_debtor_name}</p>
              <Input value={debtorName} onChange={e => setDebtorName(e.target.value)} placeholder={t.form_debtor_placeholder} />
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">{t.form_receivable_amount}</p>
              <Input type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} placeholder="100.00" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">{t.form_receivable_desc}</p>
              <Input value={description} onChange={e => setDescription(e.target.value)} placeholder={L('例：借去买东西、飞机票')} />
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">{t.form_receivable_due}</p>
              <Input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} />
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-1">{L('从哪个户口借出（现在才借出才选，会扣余额）')}</p>
              <AccountChips accounts={accounts} value={fromAccount} onChange={setFromAccount} />
            </div>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <Button onClick={handleAdd} disabled={saving} className="w-full bg-amber-700 hover:bg-amber-800 text-white h-11">
              {ic(saving ? t.loading : t.form_save_receivable)}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
