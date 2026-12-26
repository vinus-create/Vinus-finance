import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { askGemini } from '@/lib/ai/gemini'
import { ANSWER_IN } from '@/lib/ai/prompts'
import { getServerTranslations } from '@/lib/i18n/server'
import { aiAllowed } from '@/lib/ai/limit'
import { todayMY, nowMY } from '@/lib/utils/date'
import { flow } from '@/lib/utils/money'
import { must } from '@/lib/utils/must'
import { loadBooks } from '@/lib/supabase/books'
import { ofBook, whereItWent, type BookRow } from '@/lib/utils/books'

export const maxDuration = 30

export async function GET() {
  // Identity comes from the session, never from the URL: this route used to take
  // ?user_id= and read with the service-role client, so any logged-in user could
  // pull anyone's income/expense summary. The session client also keeps RLS on.
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !(await aiAllowed(user.id))) return NextResponse.json({ tip: null }, { status: user ? 429 : 401 })
  const userId = user.id

  try {
    const { year, month } = nowMY()  // Malaysia calendar, not the server's UTC
    const mm = String(month).padStart(2, '0')
    const lastDay = new Date(year, month, 0).getDate()
    const start = `${year}-${mm}-01`
    const end = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`

    // Fetch context in parallel
    const [txnsRes, budgetsRes, remindersRes, loansRes, { isBusiness }] = await Promise.all([
      must(supabase.from('transactions').select('type, amount, currency, ledger, account_name, to_account_name, income_category, expense_category, merchant_name, transaction_date')
        .eq('user_id', userId).gte('transaction_date', start).lte('transaction_date', end).order('transaction_date', { ascending: false })),   // whole month: a limit here made the totals wrong
      supabase.from('budgets').select('expense_category, budget_amount')
        .eq('user_id', userId).eq('period_year', year).eq('period_month', month),
      supabase.from('reminders').select('title, amount, due_date')
        .eq('user_id', userId).eq('status', 'active')
        .gte('due_date', todayMY())
        .lte('due_date', todayMY(7)),
      supabase.from('loans').select('name, monthly_payment, outstanding_balance')
        .eq('user_id', userId).eq('is_active', true).gt('outstanding_balance', 0),
      loadBooks(supabase, userId),
    ])

    // The tip is for my own purse. What I took out of the shop is what I live on
    const rows = (txnsRes.data ?? []) as Array<BookRow & { expense_category: string | null; merchant_name: string | null }>
    const txns = ofBook('personal', rows, isBusiness)
    const taken = whereItWent(rows, isBusiness).toMe
    const budgets = budgetsRes.data ?? []
    const reminders = remindersRes.data ?? []
    const loans = loansRes.data ?? []

    const { income: totalIncome, expense: totalExpense } = flow(txns)
    const totalBudget = budgets.reduce((s, b) => s + Number(b.budget_amount), 0)
    const totalLoanMonthly = loans.reduce((s, l) => s + Number(l.monthly_payment), 0)

    const context = `
用户本月（${year}年${month}月）财务状况：
- 收入：RM ${totalIncome.toFixed(2)}${taken > 0 ? `\n- 从自己的生意拿给自己：RM ${taken.toFixed(2)}（不算收入，但也是可以花的钱）` : ''}
- 支出：RM ${totalExpense.toFixed(2)}
- 月度预算：RM ${totalBudget > 0 ? totalBudget.toFixed(2) : '未设定'}
- 贷款月供：RM ${totalLoanMonthly.toFixed(2)}（${loans.length} 笔贷款）
- 未来7天到期提醒：${reminders.length > 0 ? reminders.map(r => `${r.title} RM${Number(r.amount ?? 0).toFixed(2)} (${r.due_date})`).join('；') : '无'}
- 本月最近交易：${txns.filter(t => t.type !== 'transfer').slice(0, 5).map(t => `${t.merchant_name ?? t.expense_category ?? t.income_category} ${t.type === 'income' ? '+' : '-'}RM${Number(t.amount).toFixed(2)}`).join('；')}
`.trim()

    function cleanTip(raw: string): string {
      let text = raw.trim()
      // Strip markdown code blocks
      text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
      // If it looks like JSON (object OR array), extract the text values
      if (text.startsWith('{') || text.startsWith('[')) {
        try {
          let parsed: unknown = JSON.parse(text)
          if (Array.isArray(parsed)) parsed = parsed[0] ?? {}
          if (typeof parsed === 'string') return parsed.trim()
          const o = parsed as Record<string, string>
          const parts = [o.tip ?? o.advice ?? o.message ?? o.content, o.quote, o.connection].filter(Boolean)
          if (parts.length) text = parts.join('\n\n')
        } catch {
          // Remove JSON-like wrapping manually
          text = text.replace(/^\[?\s*\{\s*"[^"]+"\s*:\s*"/, '').replace(/"\s*\}\s*\]?$/, '').trim()
        }
      }
      return text
    }

    // Random famous investor to prevent repetitive responses
    const FAMOUS_INVESTORS = [
      { name: '沃伦·巴菲特', en: 'Warren Buffett', style: '价值投资，长期持有，避免负债' },
      { name: '查理·芒格', en: 'Charlie Munger', style: '心理模型，逆向思维，避免愚蠢行为' },
      { name: '彼得·林奇', en: 'Peter Lynch', style: '了解你所投资的，消费行为即投资信号' },
      { name: '瑞·达利欧', en: 'Ray Dalio', style: '原则，风险平衡，债务周期' },
      { name: '罗伯特·清崎', en: 'Robert Kiyosaki', style: '资产与负债，被动收入，财商教育' },
      { name: '本杰明·格雷厄姆', en: 'Benjamin Graham', style: '安全边际，内在价值，市场情绪' },
      { name: '约翰·博格', en: 'John Bogle', style: '低成本指数基金，长期复利，避免择时' },
      { name: '乔治·索罗斯', en: 'George Soros', style: '反身性理论，市场预期，风险管理' },
    ]
    const investor = FAMOUS_INVESTORS[Math.floor(Math.random() * FAMOUS_INVESTORS.length)]!

    const { lang } = await getServerTranslations()
    const tip = cleanTip(await askGemini(
      `你是马来西亚个人理财助手 Vinus Finance。${ANSWER_IN[lang]}

今天参考的投资人：${investor.name}（${investor.en}）
其投资哲学：${investor.style}

请严格按以下格式回复（必须包含全部两个部分）：

💡 [针对用户财务数据的具体建议，30-50字，结合用户实际数字]

📖 ${investor.name}：[用你自己的话说明他的一个理念，以及它和用户现在处境的关系，40字以内]

规则：
- 不要写成他的原话，不要用引号：没有核对过的名言不能当真
- 💡 和 📖 两部分缺一不可
- 直接输出，不要 JSON，不要代码块

用户财务数据：
${context}`, { json: false, temperature: 0.7 }))

    return NextResponse.json({ tip }, {
      headers: { 'Cache-Control': 'no-store' },  // always fresh from AI
    })
  } catch (err) {
    console.error('[AI daily tip]', err)
    return NextResponse.json({ tip: null })
  }
}
