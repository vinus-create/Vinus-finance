import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { selectAll } from '@/lib/utils/select-all'

// Excel runs a cell that starts with one of these as a formula, and these texts come from other people's bank lines
const cell = (v: unknown) => {
  let s = v == null ? '' : String(v)
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const COLUMNS = {
  Date: 'transaction_date', Time: 'transaction_time', Type: 'type', Amount: 'amount', Currency: 'currency', Merchant: 'merchant_name', Description: 'description',
  'Expense Category': 'expense_category', 'Income Category': 'income_category', Account: 'account_name', 'To Account': 'to_account_name', Book: 'ledger',
  Reference: 'reference_number', 'Tax Deductible': 'is_tax_deductible',
} as const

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
      let q = supabase.from('transactions').select(Object.values(COLUMNS).join(', ')).eq('user_id', user.id)
      if (from) q = q.gte('transaction_date', from).lte('transaction_date', to)
      if (ledger) q = q.eq('ledger', ledger)
      return q.order('transaction_date', { ascending: false }).order('id').range(a, b) as unknown as PromiseLike<{ data: Array<Record<string, unknown>> | null; error: unknown }>
    })
  } catch {
    return NextResponse.json({ error: 'Export failed, please try again' }, { status: 500 })   // never an empty file that looks complete
  }

  const lines = [Object.keys(COLUMNS).join(','), ...rows.map(r => Object.values(COLUMNS).map(c => cell(c === 'is_tax_deductible' ? (r[c] ? 'Yes' : 'No') : r[c])).join(','))]
  // The BOM makes Excel read Chinese names as UTF-8
  return new Response('\uFEFF' + lines.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="vinus-transactions-${month ?? year ?? 'all'}${ledger ? `-${ledger}` : ''}.csv"`,
    },
  })
}
