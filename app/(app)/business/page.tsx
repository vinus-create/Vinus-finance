import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCachedUser } from '@/lib/supabase/get-user'
import PageHeader from '@/components/layout/PageHeader'
import PnlClient from '@/components/business/PnlClient'
import { nowMY } from '@/lib/utils/date'
import { addUp } from '@/lib/utils/pnl'
import { businessYear } from '@/lib/utils/business-year'
import { getServerTranslations } from '@/lib/i18n/server'

export default async function BusinessPage({ searchParams }: { searchParams: Promise<{ y?: string }> }) {
  const { L } = await getServerTranslations()
  const user = await getCachedUser()
  if (!user) redirect('/login')
  const thisYear = nowMY().year
  const y = Number((await searchParams).y)
  const year = y >= 2000 && y <= thisYear ? y : thisYear
  const book = await businessYear(await createClient(), user.id, year)

  return (
    <div>
      <PageHeader title={L('生意损益')} showBack />
      <PnlClient key={year} year={year} thisYear={thisYear} total={addUp(book.months)} {...book} />
    </div>
  )
}
