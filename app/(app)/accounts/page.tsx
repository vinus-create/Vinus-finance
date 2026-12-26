import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/layout/PageHeader'
import AccountsClient from '@/components/accounts/AccountsClient'
import { getServerTranslations } from '@/lib/i18n/server'
import { netWorth } from '@/lib/utils/money'
import type { Account } from '@/lib/types/app.types'
import BookSwitch from '@/components/layout/BookSwitch'
import { chosenBook, loadBooks } from '@/lib/supabase/books'
import { must } from '@/lib/utils/must'

export default async function AccountsPage() {
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const { t } = await getServerTranslations()

  const [{ accounts: all, isBusiness, isMixed, hasBusiness }, assetsRes, loansRes] = await Promise.all([
    loadBooks(supabase, user.id),
    must(supabase.from('user_assets').select('estimated_value').eq('user_id', user.id)),
    must(supabase.from('loans').select('outstanding_balance, loan_type').eq('user_id', user.id).eq('is_active', true)),
  ])
  const accounts = all.filter(a => a.is_active)

  // Ensure at least a "Cash" account always exists
  if (accounts.length === 0) {
    const { data: created } = await must(supabase
      .from('accounts')
      .insert({
        user_id: user.id,
        name: 'Cash',
        account_type: 'cash',
        balance: 0,
        currency: 'MYR',
        is_active: true,
        include_in_net_worth: true,
      })
      .select('*')
      .single())
    if (created) accounts.push(created as Account)
  }

  const book = await chosenBook(hasBusiness), of = (a: Account) => isBusiness(a.name) ? 'business' : 'personal'
  const shown = book === 'all' ? accounts : accounts.filter(a => of(a) === book)
  const worth = netWorth(shown, book === 'business' ? [] : assetsRes.data ?? [], (loansRes.data ?? []).filter(l => book === 'all' || (l.loan_type === 'business_loan') === (book === 'business')))
  const money = (b: 'personal' | 'business') => accounts.filter(a => a.include_in_net_worth && of(a) === b).reduce((s, a) => s + Number(a.balance), 0)

  return (
    <div>
      <PageHeader title={t.accounts_title} />
      {hasBusiness && <BookSwitch book={book} />}
      <Suspense>
        <AccountsClient
          accounts={shown}
          worth={worth}
          split={hasBusiness && book === 'all' ? { personal: money('personal'), business: money('business') } : null}
          whose={Object.fromEntries(accounts.map(a => [a.name, isMixed(a.name) ? 'both' : of(a)]))}
        />
      </Suspense>
    </div>
  )
}
