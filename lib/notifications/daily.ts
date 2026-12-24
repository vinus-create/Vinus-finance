import { upcomingDues, type ReminderLite } from '@/lib/utils/outlook'

// What the 08:00 message says. Pure, so logic.test.mjs can check the days and the wording.

export type MsgLang = 'zh' | 'en' | 'ms'
/** profiles.locale holds the app language once the app has been opened; the database default 'ms-MY' is nobody's choice. */
export const msgLang = (locale: string | null | undefined): MsgLang => locale === 'zh' || locale === 'ms' ? locale : 'en'
export const STALE_DAYS = 35   // a monthly statement is late after this
export interface DailyReminder extends ReminderLite { days_before: number | null }
export interface DailyDue { id: string; title: string; amount: number; date: string; frequency: string; days: number }

const dayNo = (d: string) => Date.parse(d) / 86_400_000

/** Speak up `days_before` ahead, on the day, 1 and 3 days late, then once a week — not every morning. */
export function duesToMention(reminders: DailyReminder[], cards: Array<{ name: string; balance: number }>, today: string): DailyDue[] {
  return reminders.flatMap(r => {
    const days = dayNo(r.due_date) - dayNo(today)
    const speak = days === (r.days_before ?? 1) || days === 0 || days === -1 || days === -3 || (days < 0 && days % 7 === 0)
    if (!speak) return []
    const [d] = upcomingDues([r], cards, r.due_date)
    return !d || (d.card && d.amount <= 0) ? [] : [{ id: r.id, title: r.title, amount: d.amount, date: r.due_date, frequency: r.frequency, days }]
  }).sort((a, b) => a.date.localeCompare(b.date))
}

/** Mondays only: accounts whose last statement (or row) is older than a month and a bit. */
export function staleAccounts(accounts: Array<{ name: string; last: string | null }>, today: string, limit: string): Array<{ name: string; last: string }> {
  if (new Date(`${today}T00:00:00Z`).getUTCDay() !== 1) return []
  return accounts.filter((a): a is { name: string; last: string } => !!a.last && a.last < limit).sort((a, b) => a.last.localeCompare(b.last))
}

const T = {
  zh: { late: '已过期', soon: '快到期', stale: '该导入对账单了', upTo: '只到', today: '今天', tomorrow: '明天', inDays: (n: number) => `${n} 天后`, lateBy: (n: number) => `过了 ${n} 天`, open: '打开 App', paid: '已付', next: '下次', done: '已完成' },
  en: { late: 'Overdue', soon: 'Due soon', stale: 'Statements to import', upTo: 'up to', today: 'today', tomorrow: 'tomorrow', inDays: (n: number) => `in ${n} days`, lateBy: (n: number) => `${n} day${n === 1 ? '' : 's'} late`, open: 'Open the app', paid: 'Paid', next: 'next', done: 'done' },
  ms: { late: 'Lewat', soon: 'Hampir tarikh', stale: 'Penyata perlu diimport', upTo: 'hingga', today: 'hari ini', tomorrow: 'esok', inDays: (n: number) => `${n} hari lagi`, lateBy: (n: number) => `lewat ${n} hari`, open: 'Buka app', paid: 'Sudah bayar', next: 'seterusnya', done: 'selesai' },
} as const
export const dailyText = (lang: MsgLang) => T[lang]

const dm = (d: string) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`

/** Plain text (no Markdown): account names with _ or * would break the message. Null when there is nothing to say. */
export function dailyMessage(dues: DailyDue[], stale: Array<{ name: string; last: string }>, lang: MsgLang): string | null {
  const t = T[lang]
  const when = (n: number) => n < 0 ? t.lateBy(-n) : n === 0 ? t.today : n === 1 ? t.tomorrow : t.inDays(n)
  const line = (d: DailyDue) => `• ${d.title}${d.amount > 0 ? `  RM ${d.amount.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ''} · ${when(d.days)}`
  const block = (head: string, lines: string[]) => lines.length ? `${head}\n${lines.join('\n')}` : null
  const parts = [
    block(`⚠️ ${t.late}`, dues.filter(d => d.days < 0).map(line)),
    block(`🔔 ${t.soon}`, dues.filter(d => d.days >= 0).map(line)),
    block(`📄 ${t.stale}`, stale.slice(0, 6).map(a => `• ${a.name} · ${t.upTo} ${dm(a.last)}`)),
  ].filter(Boolean)
  return parts.length ? parts.join('\n\n') : null
}

/** ✅ button: fits Telegram's 64 bytes, and carries the due date so a second tap cannot skip a month. */
export const paidButton = (d: { id: string; date: string }) => `paid|${d.id}|${d.date.slice(2).replace(/-/g, '')}`
export function readPaidButton(data: string): { id: string; date: string } | null {
  const m = /^paid\|([0-9a-f-]{36})\|(\d\d)(\d\d)(\d\d)$/.exec(data)
  return m ? { id: m[1], date: `20${m[2]}-${m[3]}-${m[4]}` } : null
}
