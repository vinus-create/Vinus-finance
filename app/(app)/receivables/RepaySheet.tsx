'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { AccountDot } from '@/components/accounts/AccountTile'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { todayMY } from '@/lib/utils/date'
import { repay } from '@/lib/utils/receivable'
import type { Receivable } from '@/lib/types/app.types'

export interface ChipAccount { name: string; account_type: string }

/** Tap to choose, tap again for none. */
export function AccountChips({ accounts, value, onChange }: { accounts: ChipAccount[]; value: string; onChange: (name: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {accounts.map(a => (
        <button key={a.name} type="button" aria-pressed={value === a.name} onClick={() => onChange(value === a.name ? '' : a.name)}
          className={cn('flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs transition-colors', value === a.name ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-border')}>
          <AccountDot name={a.name} type={a.account_type} /> {a.name}
        </button>
      ))}
    </div>
  )
}

export default function RepaySheet({ item, accounts, onClose }: { item: Receivable; accounts: ChipAccount[]; onClose: () => void }) {
  const router = useRouter()
  const [amount, setAmount] = useState(Number(item.amount).toFixed(2))
  const [date, setDate] = useState(todayMY())
  const [account, setAccount] = useState('')
  const [saving, setSaving] = useState(false)
  const paid = parseFloat(amount)
  const patch = repay(item, paid, date, account)
  const left = patch && !patch.is_paid ? patch.amount : 0

  async function save() {
    if (!patch) return
    setSaving(true)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('未登录')
      // My own money coming back, so a transfer into the account and not income
      let txnId: string | null = null
      if (account) {
        const { data, error } = await supabase.from('transactions').insert({
          user_id: user.id, type: 'transfer', amount: paid, currency: 'MYR', account_name: '', to_account_name: account,
          transaction_date: date, merchant_name: item.debtor_name, description: `${item.debtor_name} 还钱`, ledger: 'personal',
        }).select('id').single()
        if (error) throw new Error(error.message)
        txnId = data.id
      }
      const { error } = await supabase.from('receivables').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', item.id)
      if (error) {
        if (txnId) await supabase.from('transactions').delete().eq('id', txnId)   // both or neither
        throw new Error(error.message)
      }
      toast.success(patch.is_paid ? `${item.debtor_name} 还清了` : `收到 RM ${paid.toFixed(2)}，还欠 RM ${left.toFixed(2)}`)
      onClose()
      router.refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '没有保存')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open onOpenChange={o => { if (!o) onClose() }}>
      <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-2xl pb-safe">
        <SheetHeader><SheetTitle>{item.debtor_name} 还钱</SheetTitle></SheetHeader>
        <div className="space-y-4 px-4 pb-6">
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs text-muted-foreground">收到多少 (RM)
              <Input type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} className="h-11 text-base text-foreground" />
            </label>
            <label className="space-y-1 text-xs text-muted-foreground">日期
              <Input type="date" value={date} onChange={e => setDate(e.target.value)} className="h-11 text-foreground" />
            </label>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">进了哪个户口</p>
            <AccountChips accounts={accounts} value={account} onChange={setAccount} />
            <p className="text-[11px] text-muted-foreground">不选也可以，只记还款，不动户口余额。</p>
          </div>
          <p className={cn('text-sm font-medium', patch ? 'text-emerald-600' : 'text-red-500')}>
            {!patch ? `请填 RM 0.01 到 RM ${Number(item.amount).toFixed(2)}` : left > 0 ? `还欠 RM ${left.toFixed(2)}` : '全部还清'}
          </p>
          <Button onClick={save} disabled={saving || !patch} className="h-12 w-full bg-emerald-600 text-white hover:bg-emerald-700">{saving ? '保存中…' : '确认收到'}</Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
