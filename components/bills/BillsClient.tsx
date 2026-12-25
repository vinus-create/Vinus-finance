'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import AddBillSheet, { type MonthlyBill } from './AddBillSheet'
import RecurringCard from './RecurringCard'
import type { Recurring } from '@/lib/utils/recurring'
import { EXPENSE_CATEGORY_MAP } from '@/lib/constants/categories'
import type { ExpenseCategory } from '@/lib/types/app.types'
import EmptyState from '@/components/ui/EmptyState'
import { useFabAction } from '@/lib/hooks/useFabAction'
import { todayMY, nowMY } from '@/lib/utils/date'
import { Icon, IconTile, ic } from '@/components/ui/icon'
import { advanceDate } from '@/lib/utils/outlook'
import { useLang } from '@/lib/i18n/LanguageProvider'

interface Props {
  initialBills: MonthlyBill[]
  recurring: Recurring[]
}

export default function BillsClient({ initialBills, recurring }: Props) {
  const { L } = useLang()
  const router = useRouter()
  const [bills, setBills] = useState<MonthlyBill[]>(initialBills)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingBill, setEditingBill] = useState<MonthlyBill | null>(null)
  const [picked, setPicked] = useState<Recurring | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  useFabAction(openAdd)

  function openAdd() { setEditingBill(null); setPicked(null); setSheetOpen(true) }
  function openEdit(b: MonthlyBill) { setEditingBill(b); setSheetOpen(true) }

  async function handleDelete(id: string) {
    if (!confirm(L('确定要删除这个账单吗？'))) return
    setDeletingId(id)
    try {
      const supabase = createClient()
      const { error } = await supabase.from('monthly_bills').update({ is_active: false }).eq('id', id)
      if (error) throw error
      setBills(prev => prev.filter(b => b.id !== id))
      toast.success(L('账单已删除'))
    } catch {
      toast.error(L('删除失败'))
    } finally {
      setDeletingId(null)
    }
  }

  function handleSaved() {
    router.refresh()
    // Optimistically reload
    const supabase = createClient()
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) return
      supabase.from('monthly_bills').select('*').eq('user_id', user.id).eq('is_active', true)
        .order('due_day').then(({ data }) => { if (data) setBills(data as MonthlyBill[]) })
    })
  }

  const prefill = useMemo(() => picked && { ...picked, emoji: EXPENSE_CATEGORY_MAP[picked.category as ExpenseCategory]?.icon ?? '🧾' }, [picked])

  // Group by upcoming due day this month
  const today = nowMY().day
  const upcoming = bills.filter(b => b.due_day >= today)
  const past = bills.filter(b => b.due_day < today)

  return (
    <>
      <RecurringCard items={recurring} onAdd={r => { setEditingBill(null); setPicked(r); setSheetOpen(true) }} />
      {bills.length === 0 ? (
        <EmptyState
          emoji="🧾"
          title={L('没有每月账单')}
          body={L('添加固定账单，如电费、Unifi、水费等')}
        />
      ) : (
        <div className="space-y-5">
          {upcoming.length > 0 && (
            <section>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">{L('本月待缴')}</p>
              <div className="space-y-2">
                {upcoming.map(b => <BillCard key={b.id} bill={b} onEdit={openEdit} onDelete={handleDelete} deletingId={deletingId} />)}
              </div>
            </section>
          )}
          {past.length > 0 && (
            <section>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">{L('本月已过期')}</p>
              <div className="space-y-2 opacity-60">
                {past.map(b => <BillCard key={b.id} bill={b} onEdit={openEdit} onDelete={handleDelete} deletingId={deletingId} />)}
              </div>
            </section>
          )}
        </div>
      )}

      <AddBillSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onSaved={handleSaved}
        editing={editingBill}
        prefill={prefill}
      />
    </>
  )
}

function BillCard({ bill, onEdit, onDelete, deletingId }: {
  bill: MonthlyBill
  onEdit: (b: MonthlyBill) => void
  onDelete: (id: string) => void
  deletingId: string | null
}) {
  const { L } = useLang()
  const today = nowMY().day
  const daysLeft = bill.due_day - today
  const isDue = daysLeft <= 3 && daysLeft >= 0
  const isOverdue = daysLeft < 0
  const [paying, setPaying] = useState(false)
  const freq = bill.frequency_months ?? 1
  const payAmount = Number(bill.amount) * freq

  async function handlePay() {
    if (!bill.auto_deduct_account) return
    const freq = bill.frequency_months ?? 1
    const payAmount2 = Number(bill.amount) * freq
    if (!confirm(L('从「{auto_deduct_account}」扣除 RM {payAmount2}{x}？', { auto_deduct_account: bill.auto_deduct_account, payAmount2: payAmount2.toFixed(2), x: freq > 1 ? L(' ({freq}个月)', { freq }) : '' }))) return
    setPaying(true)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error(L('未登录'))

      // Actual payment = monthly amount × frequency (e.g. quarterly = ×3)
      const freq = bill.frequency_months ?? 1
      const payAmount = Number(bill.amount) * freq

      // Record expense transaction
      const today = todayMY()
      const { error: txnErr } = await supabase.from('transactions').insert({
        user_id: user.id,
        type: 'expense',
        amount: payAmount,
        currency: 'MYR',
        expense_category: bill.expense_category ?? 'other_expense',
        merchant_name: bill.name,
        description: bill.name,
        account_name: bill.auto_deduct_account,
        transaction_date: today,
        ledger: 'personal',
        is_tax_deductible: false,
      })
      if (txnErr) throw new Error(txnErr.message)

      // Balance is updated automatically by DB trigger (trg_update_account_balance)

      // Its reminder (made by AddBillSheet with the same title) moves on, or the home page keeps asking for it
      const { data: rem } = await supabase.from('reminders').select('id, due_date, frequency').eq('user_id', user.id).eq('status', 'active').eq('title', bill.name).lte('due_date', todayMY(7)).limit(1)
      if (rem?.[0]) {
        const { error: remErr } = await supabase.from('reminders').update({ due_date: advanceDate(rem[0].due_date, rem[0].frequency) }).eq('id', rem[0].id)
        if (remErr) toast.error(L('已扣款，但提醒没有更新'))
      }
      toast.success(L('已从 {auto_deduct_account} 扣除 RM {payAmount}', { auto_deduct_account: bill.auto_deduct_account, payAmount: payAmount.toFixed(2) }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : L('扣款失败'))
    } finally {
      setPaying(false)
    }
  }

  return (
    <div className="rounded-2xl bg-card border border-border overflow-hidden">
      <div className="flex items-center gap-3 p-4">
        <IconTile e={bill.emoji} />

        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold truncate">{bill.name}</p>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-xs text-muted-foreground">
            {L('{x} {due_day} 日', { x: freq === 1 ? L('每月') : freq === 12 ? L('每年') : L('每{freq}个月', { freq }), due_day: bill.due_day })}
          </span>
            {isDue && <span className="text-xs bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 px-1.5 py-0.5 rounded-full font-medium"><Icon e="⚡" /> {daysLeft === 0 ? L('今天到期') : L('{daysLeft} 天后', { daysLeft })}</span>}
            {isOverdue && <span className="text-xs bg-muted text-muted-foreground px-1.5 py-0.5 rounded-full">{L('已过')}</span>}
          </div>
          <div className="flex gap-2 mt-1 flex-wrap">
            {bill.auto_remind && <span className="text-[11px] text-blue-600"><Icon e="🔔" />{' '}{L('提醒')}</span>}
            {bill.auto_deduct_account && (
              <span className="text-[11px] text-emerald-700"><Icon e="💳" /> {bill.auto_deduct_account}</span>
            )}
          </div>
        </div>

        <div className="text-right shrink-0">
          <p className="text-sm font-bold text-red-600">−RM {payAmount.toFixed(2)}</p>
        {freq > 1 && (
          <p className="text-[11px] text-muted-foreground">{L('月均 RM {amount}', { amount: Number(bill.amount).toFixed(2) })}</p>
        )}
          <div className="flex gap-1.5 mt-2 justify-end">
            <button onClick={() => onEdit(bill)} className="text-xs px-2.5 py-1 rounded-lg bg-muted hover:bg-muted/70 transition-colors">
              {L('编辑')}
            </button>
            <button
              onClick={() => onDelete(bill.id)}
              disabled={deletingId === bill.id}
              className="text-xs px-2.5 py-1 rounded-lg bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-950/30 transition-colors"
            >
              {L('删除')}
            </button>
          </div>
        </div>
      </div>

      {/* Deduct button — only if auto_deduct_account is set */}
      {bill.auto_deduct_account && (
        <button
          onClick={handlePay}
          disabled={paying}
          className="w-full py-2.5 text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800 active:scale-[0.99] transition-all"
        >
          {ic(paying ? L('扣款中...') : L('💳 从 {auto_deduct_account} 扣款 RM {payAmount}', { auto_deduct_account: bill.auto_deduct_account, payAmount: payAmount.toFixed(2) }))}
        </button>
      )}
    </div>
  )
}
