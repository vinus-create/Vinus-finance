import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/layout/PageHeader'
import { getServerTranslations } from '@/lib/i18n/server'
import type { Receivable } from '@/lib/types/app.types'
import ReceivablesClient from './ReceivablesClient'
import { must } from '@/lib/utils/must'

export default async function ReceivablesPage() {
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const { t, L } = await getServerTranslations()

  const [{ data }, { data: accounts }] = await Promise.all([
    must(supabase.from('receivables').select('*').eq('user_id', user.id).order('created_at', { ascending: false })),
    must(supabase.from('accounts').select('name, account_type').eq('user_id', user.id).eq('is_active', true).in('account_type', ['bank', 'ewallet', 'cash']).order('created_at')),
  ])

  const all = (data ?? []) as Receivable[]
  const unpaid = all.filter(r => !r.is_paid)
  const paid = all.filter(r => r.is_paid)
  const totalOwed = unpaid.reduce((s, r) => s + r.amount, 0)

  return (
    <div>
      <PageHeader title={t.receivables_title} showBack />

      {unpaid.length > 0 && (
        <div className="mx-4 mt-4 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
          <p className="text-xs text-muted-foreground">{t.receivables_total_owed}</p>
          <p className="text-2xl font-bold text-amber-700">
            RM {totalOwed.toLocaleString('en-MY', { minimumFractionDigits: 2 })}
          </p>
          <p className="text-xs text-muted-foreground mt-0.5">{L('{n} 人欠款', { n: unpaid.length })}</p>
        </div>
      )}

      <ReceivablesClient unpaid={unpaid} paid={paid} accounts={accounts ?? []} />
    </div>
  )
}
