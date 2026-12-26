import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { ANSWER_IN, buildWeeklyDigestPrompt } from '@/lib/ai/prompts'
import { askGemini } from '@/lib/ai/gemini'
import { aiAllowed } from '@/lib/ai/limit'
import { getServerTranslations } from '@/lib/i18n/server'
import { flow } from '@/lib/utils/money'
import { must } from '@/lib/utils/must'

// POST /api/digest — generate AI spending roast for the last 7 days
export async function POST() {
  const { L } = await getServerTranslations()
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(await aiAllowed(user.id))) return NextResponse.json({ error: (await getServerTranslations()).L(L('今天用 AI 的次数太多了，请明天再试')) }, { status: 429 })

  // Fetch last 7 days of transactions
  const since = new Date()
  since.setDate(since.getDate() - 7)
  const sinceStr = since.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })

  const { data: txns } = await must(supabase
    .from('transactions')
    .select('type, amount, currency, expense_category, income_category, merchant_name, description, transaction_date, ledger')
    .eq('user_id', user.id)
    .neq('ledger', 'business')   // what the shop buys is not my spending
    .neq('type', 'transfer')
    .gte('transaction_date', sinceStr)
    .order('transaction_date', { ascending: false }))

  const transactions = txns ?? []
  const { income: totalIncome, expense: totalExpense } = flow(transactions)

  // Find top expense category
  const catSpend: Record<string, number> = {}
  for (const txn of transactions) {
    if (txn.type === 'expense' && txn.expense_category) {
      catSpend[txn.expense_category] = (catSpend[txn.expense_category] ?? 0) + Number(txn.amount)
    }
  }
  const topEntry = Object.entries(catSpend).sort(([, a], [, b]) => b - a)[0]
  const topCategory = topEntry?.[0] ?? null
  const topCategoryAmount = topEntry?.[1] ?? 0

  try {
    const { lang } = await getServerTranslations()
    const prompt = buildWeeklyDigestPrompt(transactions.slice(0, 100), totalIncome, totalExpense, topCategory, topCategoryAmount)
    const digest = (await askGemini(`${prompt}\n${ANSWER_IN[lang]}`, { json: false, temperature: 0.85 })).trim()
    return NextResponse.json({ success: true, digest, stats: { totalIncome, totalExpense, txnCount: transactions.length } })
  } catch (err) {
    console.error('[digest]', err)
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 })
  }
}
