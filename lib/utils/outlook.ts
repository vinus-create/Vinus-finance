// "Can I pay what's due in the next 30 days?" — pure functions, no imports, so
// lib/utils/logic.test.mjs can run them directly in Node.

/** Next due date. Month ends clamp (31 Jan → 28 Feb), where Date.setMonth would skip to 3 Mar. */
export function advanceDate(dateStr: string, freq: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const iso = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10)
  if (freq === 'weekly') return iso(y, m, d + 7)
  const step = freq === 'monthly' ? 1 : freq === 'yearly' ? 12 : 0
  if (!step) return dateStr
  const lastDay = new Date(Date.UTC(y, m - 1 + step + 1, 0)).getUTCDate()
  // ponytail: a 31st that passes through February stays on the 28th; store an anchor day if that ever matters
  return iso(y, m + step, Math.min(d, lastDay))
}

export interface ReminderLite { id: string; title: string; amount: number | null; due_date: string; frequency: string }
export interface Due { id: string; title: string; amount: number; date: string; frequency: string; next: boolean; card: boolean }

/** Every payment due up to `until`, overdue ones included. Card reminders use what the card owes now, not the typed amount. */
export function upcomingDues(reminders: ReminderLite[], cards: Array<{ name: string; balance: number }>, until: string): Due[] {
  const out: Due[] = []
  for (const r of reminders) {
    const card = cards.find(c => r.title.toLowerCase().includes(c.name.toLowerCase()))
    let date = r.due_date
    for (let i = 0; i < 60 && date <= until; i++) {   // 60: a year of weekly payments, and no endless loop on a bad date
      out.push({
        id: r.id, title: r.title, date, frequency: r.frequency, next: i === 0, card: !!card,
        amount: card ? Math.max(0, -Number(card.balance)) : Number(r.amount ?? 0),
      })
      if (card || r.frequency === 'once') break   // next month's card bill is unknown
      date = advanceDate(date, r.frequency)
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

export type Verdict = { level: 'ok' | 'borrow' | 'short'; amount: number }

/** ok = personal money covers it (amount left) · borrow = only with business money (gap) · short = not even then (gap). */
export function verdict(need: number, personal: number, business: number): Verdict {
  const gap = need - personal
  if (gap <= 0) return { level: 'ok', amount: -gap }
  if (gap <= business) return { level: 'borrow', amount: gap }
  return { level: 'short', amount: gap - Math.max(0, business) }
}
