// A receipt read by the bot travels inside the ✅ button until it is pressed.
// Telegram allows 64 bytes, "save|" included, so only the name is shortened:
// a shortened category ("loan_repayme") matches nothing in the app.
export interface TgTxn {
  type: 'expense' | 'income' | 'transfer'; amount: number; category: string; name: string
  date: string; ledger: 'personal' | 'business'; isTax: boolean
}
const bytes = (s: string) => new TextEncoder().encode(s).length

export function encodeTxn(t: TgTxn): string {
  const parts = (name: string) => [t.type[0], t.amount.toFixed(2), t.category, name, t.date.slice(2).replace(/-/g, ''), `${t.ledger[0]}${t.isTax ? 1 : 0}`].join('|')
  const name = [...t.name.replace(/\|/g, ' ')]
  while (name.length && bytes(`save|${parts(name.join(''))}`) > 64) name.pop()
  return parts(name.join(''))
}

/** `year` is only for buttons sent before the year was part of the data. */
export function decodeTxn(data: string, year: number): TgTxn | null {
  const [t, amount, category, name = '', d = '', lt = 'p0'] = data.split('|')
  const date = /^\d{6}$/.test(d) ? `20${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}` : /^\d\d-\d\d$/.test(d) ? `${year}-${d}` : null
  if (!date || !(Number(amount) > 0)) return null
  return {
    type: t === 'i' ? 'income' : t === 't' ? 'transfer' : 'expense', amount: Number(amount), category: category ?? '', name, date,
    ledger: lt[0] === 'b' ? 'business' : 'personal', isTax: lt[1] === '1',
  }
}
