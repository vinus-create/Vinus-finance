import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/layout/PageHeader'
import { getServerTranslations } from '@/lib/i18n/server'
import type { SavingsGoal } from '@/lib/types/app.types'
import SavingsGoalsClient from './SavingsGoalsClient'
import { nowMY } from '@/lib/utils/date'
import { must } from '@/lib/utils/must'

function monthsRemaining(targetDate: string): number {
  const { year, month } = nowMY()  // Malaysia calendar, not the server's UTC
  const [ty, tm] = targetDate.split('-').map(Number)
  const months = (ty - year) * 12 + (tm - month)
  return Math.max(0, months)
}

export default async function SavingsGoalsPage() {
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const { t, L } = await getServerTranslations()

  const [{ data: goalsData }, { data: profile }] = await Promise.all([
    must(supabase.from('savings_goals').select('*').eq('user_id', user.id).order('created_at', { ascending: false })),
    must(supabase.from('profiles').select('date_of_birth').eq('id', user.id).single()),
  ])

  const goals = (goalsData ?? []) as SavingsGoal[]
  const userDob = (profile as { date_of_birth?: string | null } | null)?.date_of_birth ?? null

  const active = goals.filter(g => !g.is_completed)
  const completed = goals.filter(g => g.is_completed)

  const totalSaved = active.reduce((s, g) => s + g.current_amount, 0)
  const totalTarget = active.reduce((s, g) => s + g.target_amount, 0)

  // Sum monthly needed across all active goals that have a future target date
  const totalMonthlyNeeded = active
    .filter(g => g.target_date && monthsRemaining(g.target_date) > 0)
    .reduce((s, g) => {
      const months = monthsRemaining(g.target_date!)
      const remaining = Math.max(0, g.target_amount - g.current_amount)
      return s + Math.ceil(remaining / months)
    }, 0)

  return (
    <div>
      <PageHeader title={t.savings_goals_title} showBack />

      {active.length > 0 && (
        <div className="mx-4 mt-4 p-4 rounded-2xl bg-card border border-border space-y-3">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-xs text-muted-foreground">{t.savings_goals_total_saved}</p>
              <p className="text-lg font-bold text-emerald-700">
                RM {totalSaved.toLocaleString('en-MY', { minimumFractionDigits: 2 })}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{t.savings_goals_total_target}</p>
              <p className="text-lg font-bold">
                RM {totalTarget.toLocaleString('en-MY', { minimumFractionDigits: 2 })}
              </p>
            </div>
          </div>
          {totalMonthlyNeeded > 0 && (
            <div className="pt-2 border-t border-border">
              <p className="text-xs text-muted-foreground">{L('每月需存总计')}</p>
              <p className="text-xl font-bold text-blue-600">
                RM {totalMonthlyNeeded.toLocaleString('en-MY', { minimumFractionDigits: 2 })}
                <span className="text-xs font-normal text-muted-foreground ml-1">{L('/ 月')}</span>
              </p>
            </div>
          )}
        </div>
      )}

      <SavingsGoalsClient active={active} completed={completed} userDob={userDob} />
    </div>
  )
}
