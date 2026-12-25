import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { selectAll } from '@/lib/utils/select-all'
import { transactionsCsv, TXN_COLUMNS } from '@/lib/utils/csv'

// GET /api/export?month=2026-05 · ?year=2026 · nothing = everything. &ledger=business|personal
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const p = request.nextUrl.searchParams
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.exec(p.get('month') ?? '')?.[0]
  const year = /^\d{4}$/.exec(p.get('year') ?? '')?.[0]
  const ledger = ['business', 'personal'].find(l => l === p.get('ledger'))
  const [from, to] = month ? [`${month}-01`, `${month}-${new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()}`] : year ? [`${year}-01-01`, `${year}-12-31`] : []

  let rows: Array<Record<string, unknown>>
  try {
    rows = await selectAll<Record<string, unknown>>((a, b) => {
      let q = supabase.from('transactions').select(Object.values(TXN_COLUMNS).join(', ')).eq('user_id', user.id)
      if (from) q = q.gte('transaction_date', from).lte('transaction_date', to)
      if (ledger) q = q.eq('ledger', ledger)
      return q.order('transaction_date', { ascending: false }).order('id').range(a, b) as unknown as PromiseLike<{ data: Array<Record<string, unknown>> | null; error: unknown }>
    })
  } catch {
    return NextResponse.json({ error: 'Export failed, please try again' }, { status: 500 })   // never an empty file that looks complete
  }

  return new Response(transactionsCsv(rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="vinus-transactions-${month ?? year ?? 'all'}${ledger ? `-${ledger}` : ''}.csv"`,
    },
  })
}
