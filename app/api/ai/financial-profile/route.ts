import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { askGemini } from '@/lib/ai/gemini'
import { ANSWER_IN } from '@/lib/ai/prompts'
import { aiAllowed } from '@/lib/ai/limit'
import { getServerTranslations } from '@/lib/i18n/server'
import { selectAll } from '@/lib/utils/select-all'
import { todayMY } from '@/lib/utils/date'
import { netWorth as worthOf, flow } from '@/lib/utils/money'
import { loadBooks } from '@/lib/supabase/books'
import { asFlow, ofBook, type BookRow } from '@/lib/utils/books'

export const maxDuration = 45

function calcAge(dob: string): number {
  const d = new Date(dob)
  const today = new Date()
  let age = today.getFullYear() - d.getFullYear()
  if (today.getMonth() - d.getMonth() < 0 ||
    (today.getMonth() - d.getMonth() === 0 && today.getDate() < d.getDate())) age--
  return age
}

export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!(await aiAllowed(user.id))) return NextResponse.json({ error: (await getServerTranslations()).L('今天用 AI 的次数太多了，请明天再试') }, { status: 429 })

  // Fetch all needed data in parallel
  const since6m = new Date()
  since6m.setMonth(since6m.getMonth() - 6)
  const since6mStr = since6m.toISOString().slice(0, 10)

  const [profileRes, txnsRes, accountsRes, loansRes, goalsRes, epfRes, assetsRes] = await Promise.all([
    supabase.from('profiles').select('state, date_of_birth').eq('id', user.id).single(),
    // every row of the window (was .limit(500): once 6 months passed 500 rows the
    // oldest months were silently dropped and the averages came out too low)
    selectAll<BookRow & { amount: number; expense_category: string | null; transaction_date: string }>((f, t) => supabase.from('transactions')
      .select('type, amount, currency, expense_category, income_category, transaction_date, ledger, account_name, to_account_name')
      .eq('user_id', user.id).gte('transaction_date', since6mStr)
      .order('transaction_date', { ascending: false }).order('id').range(f, t)),
    loadBooks(supabase, user.id),
    supabase.from('loans').select('outstanding_balance, monthly_payment, loan_type').eq('user_id', user.id).eq('is_active', true),
    supabase.from('savings_goals').select('target_amount, current_amount, is_completed').eq('user_id', user.id),
    supabase.from('stock_holdings').select('shares').eq('user_id', user.id).eq('ticker', 'KWSP-EPF').maybeSingle(),
    supabase.from('user_assets').select('estimated_value').eq('user_id', user.id),
  ])

  const profile = profileRes.data
  // My own book. What I take from my shop is what I live on, so here it counts as money coming in
  const txns = ofBook('personal', txnsRes, accountsRes.isBusiness).map(asFlow)
  const accounts = accountsRes.accounts.filter(a => a.is_active)
  const loans = loansRes.data ?? []
  const goals = goalsRes.data ?? []
  // EPF lives in an account named EPF/KWSP, or in the older KWSP-EPF holding
  const epfAccounts = accounts.filter(a => /\b(epf|kwsp)\b/i.test(a.name))
  const epfBalance = epfAccounts.length > 0 ? epfAccounts.reduce((s, a) => s + Number(a.balance), 0) : Number(epfRes.data?.shares ?? 0)

  const dob = (profile as { date_of_birth?: string | null } | null)?.date_of_birth
  const age = dob ? calcAge(dob) : null

  // ── Financial calculations ──────────────────────────────────
  // Monthly averages (last 6 months)
  const byMonth = new Map<string, typeof txns>()
  for (const txn of txns) {
    const month = txn.transaction_date.slice(0, 7)
    byMonth.set(month, [...(byMonth.get(month) ?? []), txn])
  }
  // Average over COMPLETE months, with one shared denominator. The current month
  // is still in progress (on the 5th it holds 5 days) and dragged both averages
  // down; separate denominators also overstated irregular income (3 paid months
  // divided by 3 instead of by the 6 months observed).
  const thisMonth = todayMY().slice(0, 7)
  const done = [...byMonth.keys()].filter(m => m !== thisMonth)
  const avgMonths = done.length > 0 ? done : [...byMonth.keys()]   // brand-new user: use what exists
  const totals = flow(avgMonths.flatMap(m => byMonth.get(m) ?? []))
  const avgMonthlyIncome = totals.income / Math.max(1, avgMonths.length)
  const avgMonthlyExpense = totals.expense / Math.max(1, avgMonths.length)
  const savingsRate = avgMonthlyIncome > 0
    ? Math.round(((avgMonthlyIncome - avgMonthlyExpense) / avgMonthlyIncome) * 100) : 0

  // Net worth — same definition as the home page
  const worth = worthOf(accounts, assetsRes.data ?? [], loans)
  const netWorth = worth.total
  const totalLoanMonthly = loans.reduce((s, l) => s + Number(l.monthly_payment), 0)
  const debtServiceRatio = avgMonthlyIncome > 0
    ? Math.round((totalLoanMonthly / avgMonthlyIncome) * 100) : 0

  // Top spending categories
  const catSpend: Record<string, number> = {}
  for (const txn of txns) {
    if (txn.type === 'expense' && txn.expense_category)
      catSpend[txn.expense_category] = (catSpend[txn.expense_category] ?? 0) + Number(txn.amount)
  }
  const topCats = Object.entries(catSpend).sort(([, a], [, b]) => b - a).slice(0, 3)
    .map(([cat, amt]) => `${cat}: RM${amt.toFixed(0)}/6个月`)

  // Savings goals summary
  const activeGoals = goals.filter(g => !g.is_completed)
  const totalGoalTarget = activeGoals.reduce((s, g) => s + Number(g.target_amount), 0)
  const totalGoalSaved = activeGoals.reduce((s, g) => s + Number(g.current_amount), 0)

  const { lang } = await getServerTranslations()
  const prompt = `你是马来西亚个人理财助手（不是持牌理财顾问，不要自称是）。请根据以下真实财务数据，写一份约600字的个人财务健康评估报告。${ANSWER_IN[lang]}

用户财务数据：
- 年龄：${age !== null ? `${age} 岁` : '未填写'}
- 地区：${profile?.state ? `马来西亚 ${profile.state}` : '马来西亚'}
- 过去6个月平均月收入：RM ${avgMonthlyIncome.toFixed(0)}
- 过去6个月平均月支出：RM ${avgMonthlyExpense.toFixed(0)}
- 储蓄率：${savingsRate}%（月均储蓄 RM ${Math.max(0, avgMonthlyIncome - avgMonthlyExpense).toFixed(0)}）
- 净资产：RM ${netWorth.toFixed(0)}（户口 RM ${worth.have.toFixed(0)}，信用卡欠款 RM ${worth.owe.toFixed(0)}${worth.complete
    ? `，房产车辆等 RM ${worth.things.toFixed(0)}，贷款 RM ${worth.loans.toFixed(0)}`
    : `；另有贷款 RM ${worth.loans.toFixed(0)}，但用户还没填房子和车的市价，所以贷款没有算进净资产，请提醒他补上`}）
- EPF（公积金）余额：RM ${epfBalance.toFixed(0)}${epfAccounts.some(a => a.include_in_net_worth) ? '（已算在户口里）' : '（没算进净资产）'}
- 贷款月供占收入比例（DSR）：${debtServiceRatio}%
- 存钱目标：${activeGoals.length} 个进行中，已存 RM ${totalGoalSaved.toFixed(0)} / 目标 RM ${totalGoalTarget.toFixed(0)}
- 主要支出类别：${topCats.length > 0 ? topCats.join('、') : '暂无数据'}

请按以下结构分析（每部分用粗体标题）：

📊 **财务健康总评**
给出综合评分（0-100分），并用一句话总结当前财务状态。

💼 **收入评估**
看收入是否稳定、够不够支出。没有可靠数据就不要引用统计数字。

💰 **储蓄率分析**
${savingsRate}% 的储蓄率是否健康？（理想目标：20-30%）给出具体改善步骤。

🏦 **净资产状况**
看现金、投资、负债的比例是否健康，应急金够不够 3–6 个月支出。

🎯 **EPF退休规划**
按当前EPF余额，和 KWSP 的退休储蓄目标比较（2026 年：基本 RM290,000，2028 年升到 RM390,000；足够 RM650,000；以 60 岁为准），说明差多少。

✅ **3个具体行动建议**
针对这位用户最迫切需要改善的3个具体且可执行的步骤，每条不超过50字。

语气要直接、诚实但鼓励，避免说废话，结合马来西亚本地实际情况。`

  try {
    const analysis = (await askGemini(prompt, { json: false, temperature: 0.7 })).trim()
    return NextResponse.json({
      success: true,
      analysis,
      stats: {
        avgMonthlyIncome,
        avgMonthlyExpense,
        savingsRate,
        netWorth,
        epfBalance,
        debtServiceRatio,
        age,
      },
    })
  } catch (err) {
    console.error('[financial-profile]', err)
    return NextResponse.json({ error: String(err) }, { status: 500 })
  }
}
