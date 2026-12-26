import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/layout/PageHeader'
import StocksClient from '@/components/stocks/StocksClient'
import { getServerTranslations } from '@/lib/i18n/server'
import type { StockHolding, StockTrade, StockWatchlist } from '@/lib/types/app.types'
import { must } from '@/lib/utils/must'

export default async function StocksPage() {
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const supabase = await createClient()

  const { t } = await getServerTranslations()

  const [holdingsRes, tradesRes, watchlistRes] = await Promise.all([
    must(supabase
      .from('stock_holdings')
      .select('*')
      .eq('user_id', user.id)
      .eq('is_active', true)
      .order('created_at', { ascending: false })),
    must(supabase
      .from('stock_trades')
      .select('*')
      .eq('user_id', user.id)
      .order('trade_date', { ascending: false })
      .limit(100)),
    must(supabase
      .from('stock_watchlist')
      .select('*')
      .eq('user_id', user.id)
      .order('added_at', { ascending: false })),
  ])

  const holdings = (holdingsRes.data ?? []) as StockHolding[]
  const trades = (tradesRes.data ?? []) as StockTrade[]
  const watchlist = (watchlistRes.data ?? []) as StockWatchlist[]

  return (
    <div>
      <PageHeader title={t.stocks_title} showBack />
      <Suspense>
        <StocksClient holdings={holdings} trades={trades} watchlist={watchlist} />
      </Suspense>
    </div>
  )
}
