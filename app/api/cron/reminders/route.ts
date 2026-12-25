// GET /api/cron/reminders — every day 08:00 Malaysia time (vercel.json)
// One short message per person: bills due or overdue, and on Mondays the accounts whose
// statement is getting old. Goes to Telegram and to the phone; e-mail stays per reminder.
// ?dry=1 counts what would be sent and sends nothing.

import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { sendPushToSubscriptions } from '@/lib/notifications/push'
import { sendReminderEmail } from '@/lib/notifications/email'
import { tg, type TgButton } from '@/lib/notifications/telegram'
import { duesToMention, staleAccounts, dailyMessage, dailyText, paidButton, msgLang, STALE_DAYS } from '@/lib/notifications/daily'
import { todayMY } from '@/lib/utils/date'
import { getAppConfig, getShopMonths } from '@/lib/admin/config'
import { alertOwner } from '@/lib/notifications/alert'

export const runtime = 'nodejs'
export const maxDuration = 60

const APP = 'https://finance.vinustore.com.my'

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const dry = req.nextUrl.searchParams.get('dry') === '1'

  // Service-role client: a cron request carries no user session, so RLS would return zero rows
  const supabase = createAdminClient()
  const today = todayMY()
  const limit = todayMY(-STALE_DAYS)

  const [reminders, accounts, profiles, recent] = await Promise.all([
    supabase.from('reminders').select('*').eq('status', 'active').or('notify_push.eq.true,notify_email.eq.true'),
    supabase.from('accounts').select('user_id, name, account_type, balance, last_statement_date').eq('is_active', true),
    supabase.from('profiles').select('id, locale, telegram_id'),
    supabase.from('transactions').select('user_id, account_name').gte('transaction_date', limit).limit(1000),
  ])
  const failed = reminders.error ?? accounts.error ?? profiles.error ?? recent.error
  if (failed) {
    await alertOwner('08:00 reminders', failed.message)
    return NextResponse.json({ error: failed.message }, { status: 500 })
  }
  const used = new Set((recent.data ?? []).map(r => `${r.user_id}|${r.account_name}`))

  let telegram = 0, pushed = 0, emailed = 0
  const plan: Array<{ due: number; stale: number; telegram: boolean }> = []
  const errors: string[] = []

  for (const p of profiles.data ?? []) {
    const mine = (accounts.data ?? []).filter(a => a.user_id === p.id)
    const cards = mine.filter(a => a.account_type === 'credit_card').map(a => ({ name: a.name, balance: Number(a.balance) }))
    const rows = (reminders.data ?? []).filter(r => r.user_id === p.id)
    const dues = duesToMention(rows.filter(r => r.notify_push), cards, today)
    const stale = staleAccounts(mine.filter(a => !used.has(`${p.id}|${a.name}`)).map(a => ({ name: a.name, last: a.last_statement_date })), today, limit)

    const lang = msgLang(p.locale)
    const t = dailyText(lang)
    const text = dailyMessage(dues, stale, lang)
    if (dry) { if (text) plan.push({ due: dues.length, stale: stale.length, telegram: !!p.telegram_id }); continue }

    if (text && p.telegram_id) {
      const buttons: TgButton[][] = dues.slice(0, 8).map(d => [{ text: `✅ ${d.title} ${t.paid}`, callback_data: paidButton(d) }])
      const sent = await tg('sendMessage', { chat_id: p.telegram_id, text, reply_markup: { inline_keyboard: [...buttons, [{ text: t.open, url: `${APP}/dashboard` }]] } })
      if (sent.ok) telegram++
      else errors.push(`telegram: ${sent.description}`)
    }

    if (text) {
      const { data: subs } = await supabase.from('push_subscriptions').select('endpoint, p256dh, auth').eq('user_id', p.id)
      if (subs?.length) {
        try {
          const [head, ...rest] = text.split('\n')
          await sendPushToSubscriptions(subs, { title: head, body: rest.filter(Boolean).join('\n'), url: dues.length ? '/dashboard' : '/transactions?new=1&tab=pdf', tag: `daily-${today}` },
            async gone => { await supabase.from('push_subscriptions').delete().eq('endpoint', gone) })
          pushed++
        } catch (err) { errors.push(`push: ${err}`) }
      }
    }

    // E-mail: only on the chosen day, as before
    for (const r of duesToMention(rows.filter(r => r.notify_email), cards, today)) {
      const full = rows.find(x => x.id === r.id)!
      if (r.days !== (full.days_before ?? 1)) continue
      const { data: { user } } = await supabase.auth.admin.getUserById(p.id)
      if (!user?.email) continue
      try {
        await sendReminderEmail({
          to: user.email, name: user.email.split('@')[0], title: r.title, description: full.description,
          amount: r.amount, currency: full.currency ?? 'MYR', due_date: r.date, days_before: r.days,
        })
        emailed++
      } catch (err) { errors.push(`email: ${err}`) }
    }
  }

  // The backup runs on the PC at home (scripts/backup.mjs). This is the side that notices when it stops.
  const backupAge = Math.floor((Date.now() - Date.parse(await getAppConfig('backup_last_ok') || '2026-12-25')) / 86_400_000)
  if (!dry && (backupAge === 3 || (backupAge > 3 && backupAge % 7 === 0))) await alertOwner('Backup', `last good copy is ${backupAge} days old; is the PC on? See vinus-finance-backups/auto/last-run.txt`)
  // HQ sends last month's shop settlement on the 5th (shopee-ai-chat/finance_push.py). Only the owner has shops there.
  const settled = Object.keys(await getShopMonths(await getAppConfig('alert_user_id'))).sort(), lastMonth = todayMY(-Number(today.slice(8))).slice(0, 7)
  if (!dry && today.endsWith('-08') && settled.length && !settled.includes(lastMonth)) await alertOwner('HQ settlement', `${lastMonth} did not arrive; last lines of shopee-ai-chat/finance.log say why`)
  if (errors.length) await alertOwner('08:00 reminders', errors.join('; '))

  return NextResponse.json(dry
    ? { dry: true, today, plan, backupAge, settled: settled.at(-1) }
    : { success: errors.length === 0, telegram, pushed, emailed, errors: errors.length ? errors : undefined, checkedAt: new Date().toISOString() })
}
