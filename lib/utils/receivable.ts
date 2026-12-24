// Money a friend pays back, whole or in parts. `amount` is always what is still owed, so every
// total in the app stays right; the parts are kept as lines in `notes`.

export interface Owed { amount: number; notes: string | null }
const LINE = /^(\d{4}-\d\d-\d\d) \+([\d.]+)(?: (.*))?$/
const cents = (n: number) => Math.round(n * 100) / 100

export function payments(notes: string | null): Array<{ date: string; amount: number; account: string }> {
  return (notes ?? '').split('\n').flatMap(l => { const m = LINE.exec(l); return m ? [{ date: m[1], amount: Number(m[2]), account: m[3] ?? '' }] : [] })
}

/** What to write after `paid` comes in. Null when the amount makes no sense (nothing, or more than is owed). */
export function repay(r: Owed, paid: number, date: string, account: string) {
  const owed = Number(r.amount)
  if (!(paid > 0) || cents(paid) > cents(owed)) return null
  const notes = [r.notes, `${date} +${cents(paid).toFixed(2)}${account ? ` ${account}` : ''}`].filter(Boolean).join('\n')
  const left = cents(owed - paid)
  return left > 0
    ? { amount: left, notes, is_paid: false, paid_date: null }
    // settled: show the whole sum that was lent, not the last part
    : { amount: cents(payments(notes).reduce((s, p) => s + p.amount, 0)), notes, is_paid: true, paid_date: date }
}
