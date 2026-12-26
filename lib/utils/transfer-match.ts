import type { ParsedTransaction } from '@/lib/ai/parser'
import { namesAccount, namesItself, withoutBanks, type AccountLite } from '@/lib/utils/account-alias'
import { tidyKey } from '@/lib/utils/tidy'
import { typedTwice, type Twice } from '@/lib/utils/manual-match'

// One movement of my own money shows up twice: "out" on bank A's statement and "in" on bank B's, often weeks apart,
// and maybe a third time because I typed it in when I did it. Here the lines find each other and become one transfer.
// Pure: used on an import (new lines against the book) and on the book itself (/tidy).

export interface Me { accounts: Array<AccountLite & { account_number?: string | null }>; names: string[] }

export interface Leg {
  id?: string; type: string; amount: number | string; currency?: string | null; transaction_date: string
  account_name: string; to_account_name?: string | null
  description?: string | null; merchant_name?: string | null; reference_number?: string | null
  expense_category?: string | null; income_category?: string | null
  /** the account whose statement printed this line; null: typed in, no bank has shown it yet */
  printedOn: string | null
}
export interface Movement<T> { rows: T[]; from: string; to: string; sure: boolean }

// ─── Whose names are mine? ────────────────────────────────────

const NOT_A_NAME = /^(personal|business|company|savings?|current|joint|islamic|primary|main|account|debit|credit|card|old|new|个人|生意|公司|私人|储蓄|旧|新)$/i
/** My name, my company, and what I wrote in brackets on an account ("Maybank Islamic (MY SHOP)"). One short word is not enough: "Alice" is also in "ALICE CAFE". */
export function myNames(names: Array<string | null | undefined>, accounts: Array<{ name: string }>): string[] {
  return [...new Set([...names, ...accounts.map(a => /[(（](.+?)[)）]/.exec(a.name)?.[1])].map(n => (n ?? '').trim())
    .filter(n => !NOT_A_NAME.test(n) && (/\S\s+\S/.test(n) || n.length >= 8 || /[一-鿿]{2}/.test(n))))]
}

const plain = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9一-鿿]+/g, ' ').trim()} `
const textOf = (t: Pick<Leg, 'description' | 'merchant_name'>) => `${t.merchant_name ?? ''} ${t.description ?? ''}`
/** The whole name, or its beginning where the bank cut the line. 18 letters at least: many people share the first two words of a name. */
function named(field: string | null | undefined, name: string): boolean {
  const said = plain(field ?? ''), n = plain(name)
  if (said.includes(n)) return true
  for (let cut = n.length - 2; cut >= 19; cut--) if (said.trimEnd().endsWith(n.slice(0, cut).trimEnd())) return true
  return false
}
export function nameIn(t: Pick<Leg, 'description' | 'merchant_name'>, names: string[]): string | null {
  const others = names.reduce((s, n) => s.replace(plain(n), ' '), plain(t.merchant_name ?? ''))
  if (COMPANY.test(others) && strange(others)) return null                   // "GREEN ENTERPRISE TAN AH KOW": they paid, my name is only the reference
  return names.find(n => named(t.merchant_name, n) || named(t.description, n)) ?? null
}
const accountOfName = (name: string | null, accounts: Me['accounts']) => {
  const hits = name ? accounts.filter(a => plain(a.name).includes(plain(name))) : []
  return hits.length === 1 ? hits[0].name : null
}

// ─── What a line says ─────────────────────────────────────────

const TRANSFERISH = /transfer|trf\b|trsf|duitnow|ibg|instant|ibft|top.?up|topup|reload|own acc|pemindahan|pindah|m2u|sendiri/i
const CARDISH = /\b(cards?|kad|kredit|cc|jompay|visa|mastercard)\b/i
const CARD_PAID = /\bcc clear|credit card (payment|bill)|(bayaran|byr) kad kredit|kad kredit (bayaran|payment)/i
const FILLED = /\b(reload|top.?up|cash.?in)\b/i
export const COMPANY = /\b(sdn|bhd|berhad|enterprise|trading|plt|holdings?|resources|services?|ventures?|restaurant|restoran|kedai|cafe)\b/i
const PAID = /\b(payment|bayaran|thank)/i
/** The instalment of a loan, as the bank that lent the money prints it. "HOME LOAN" alone is what people write on a transfer. */
export const LOAN_PAID = /\b(loan (pymt|payment|repayment|instal\w*)|(pymt|payment|bayaran|byr) (to )?(loan|pinjaman|financing))\b/i
/** Sent to a person or an account, not a bill the bank collects */
const SENT = /\b(duitnow|trsf|ibg|ibft|instant transfer|interbank transfer|transfer (to|fr|from))\b/i
const AT_ATM = /\b(atm w|cash w|withdraw|wdl|w\/d|pengeluaran tunai|tunai)/i
const UNDONE = /cancel|refund|revers|rebate|cash ?back|batal/i
/** Categories that only mean "money went" or "money came". Anything else says what it was for. */
const VAGUE = new Set(['other_expense', 'touch_n_go', 'savings', 'investment', 'loan_repayment', 'other_income', 'business_income', 'interest'])
const NOISE = new Set(('transfer trf trsf duitnow ibg giro instant ibft interbank inter fund funds payment pay paid online banking bank bhd sdn berhad the and to from ac acc account akaun credit credits debit advice own third party jompay fpx '
  + 'mobile maybank2u m2u cdm cash deposit atm withdrawal reload topup top ewallet wallet saving savings sendiri pemindahan bayaran thank thanks you received rec recd with ref via qr card cards kad kredit clear autopay auto misc others settlement myr transaction amount').split(' '))

const wage = (t: Leg) => t.expense_category === 'staff_salary' || ['salary', 'bonus', 'allowance'].includes(t.income_category ?? '')
const vague = (t: Leg) => VAGUE.has((t.type === 'income' ? t.income_category : t.expense_category) ?? 'other_expense')
/** Names somebody who is neither me nor one of my banks. */
function stranger(t: Leg, me: Me): boolean {
  if (nameIn(t, me.names)) return false
  return strange(t.merchant_name || t.description || '')
}
const strange = (text: string) => withoutBanks(text).split(' ').some(w => /[a-z]{3}|[一-鿿]{2}/.test(w) && !NOISE.has(w))
/** Money that left for a wallet or an investment of mine: the bank prints the company's name. null: not said, or it could be two of them. */
function fills(t: Leg, me: Me): string | null {
  const text = textOf(t)
  if (t.type === 'income' || UNDONE.test(text) || BILL.test(text)) return null
  const others = me.accounts.filter(a => a.name !== t.account_name), wallets = others.filter(a => a.account_type === 'ewallet' && namesAccount(text, a))
  const hits = wallets.length ? wallets.filter(() => FILLED.test(text) || /\b(digital|e-?wallet)\b/i.test(text)) : others.filter(a => a.account_type === 'investment' && namesItself(text, a))
  return hits.length === 1 ? hits[0].name : null
}
/** Money that arrives on a card or in a wallet without anybody having earned it. */
const topsUp = (t: Leg, kind: string | undefined) => t.type === 'income' && !UNDONE.test(textOf(t))
  && ((kind === 'credit_card' && PAID.test(textOf(t))) || ((kind === 'ewallet' || kind === 'investment') && FILLED.test(textOf(t))))

/** The bank prints my name on these too, and they are bills */
const BILL = /\b(loan|pinjaman|insurance|insurans|takaful|premium|tax|cukai|lhdn|zakat|rent|rental|sewa|epf|kwsp|asb)\b/i
/** One line alone is enough: a card being paid, a wallet being filled, or my own name on it. A wage stays a wage, and what already says what it was for stays that. */
export function isOwnMoney(t: Leg, me: Me, kind = me.accounts.find(a => a.name === t.account_name)?.account_type): boolean {
  if (t.type === 'transfer' || wage(t)) return false
  return topsUp(t, kind) || (!LOAN_PAID.test(textOf(t)) && !!fills(t, me)) || (t.type === 'expense' && kind !== 'credit_card' && CARD_PAID.test(textOf(t)))
    || (vague(t) && !LOAN_PAID.test(textOf(t)) && (!BILL.test(textOf(t)) || SENT.test(textOf(t))) && !!nameIn(t, me.names) && accountOfName(nameIn(t, me.names), me.accounts) !== t.account_name)      // an account's own name says nothing about the other end
}

/** The line itself says that this is my money going to, or coming from, `other`. */
function says(t: Leg, other: string, me: Me): boolean {
  const there = me.accounts.find(a => a.name === other), text = textOf(t)
  return !!nameIn(t, me.names)
    || (!!there && namesAccount(`${text} ${t.reference_number ?? ''}`, there))
    || (t.type === 'expense' && there?.account_type === 'credit_card' && CARDISH.test(text))
    || topsUp(t, me.accounts.find(a => a.name === t.account_name)?.account_type)
}

// ─── Finding the pairs ────────────────────────────────────────

interface Side<T> { rows: T[]; from: string | null; to: string | null; printed: string[]; day: string; outDay: string | null; inDay: string | null; own: boolean; old: boolean }
const DAY = 86_400_000
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY)

function sideOf<T extends Leg>(r: T, old: boolean): Side<T> {
  const from = r.type === 'income' ? null : r.account_name?.trim() || null
  const to = r.type === 'expense' ? null : (r.type === 'income' ? r.account_name : r.to_account_name)?.trim() || null
  return {
    rows: [r], from, to, printed: r.printedOn ? [r.printedOn] : [], day: r.transaction_date, own: r.type === 'transfer', old,
    outDay: r.printedOn && r.printedOn === from ? r.transaction_date : null, inDay: r.printedOn && r.printedOn === to ? r.transaction_date : null,
  }
}

/** Can these two be one movement? null = no, otherwise how sure, and how well they fit. */
function fit<T extends Leg>(a: Side<T>, b: Side<T>, me: Me): { sure: boolean; score: number } | null {
  if ((a.old && b.old) || a.printed.some(p => b.printed.includes(p))) return null      // one statement never prints a movement twice
  const from = a.from ?? b.from, to = a.to ?? b.to
  if (!from || !to || from === to || (a.from && b.from && a.from !== b.from) || (a.to && b.to && a.to !== b.to)) return null
  const gap = a.outDay && b.inDay ? days(a.outDay, b.inDay) : b.outDay && a.inDay ? days(b.outDay, a.inDay) : null
  const apart = Math.abs(gap ?? days(a.day, b.day))
  if (gap === null ? apart > 3 : gap < -1 || gap > 4) return null                        // GIRO before a long weekend arrives four days later

  // A transfer with one end missing that names somebody else: money lent, or a payment that was taken for a transfer
  const elsewhere = (s: Side<T>) => s.own && (!s.from || !s.to) && s.rows.some(r => stranger(r, me)) && !s.rows.some(r => says(r, s.from ? to : from, me))
  const lent = elsewhere(a) || elsewhere(b)
  const score = (sure: boolean, proof: number) => ({ sure: sure && !lent, score: proof * 10 - apart })
  if (a.own && b.own) {
    // "to me" on the paying bank is my bank account, not the card or wallet that got the same amount that week
    const there = me.accounts.find(x => x.name === to), out = a.from ? a : b, arrived = a.from ? b : a
    const plastic = there?.account_type === 'credit_card' || there?.account_type === 'ewallet'
    const other = plastic && !out.to && out.rows.some(r => nameIn(r, me.names) && !namesAccount(textOf(r), there)) && !arrived.from && !arrived.rows.some(r => says(r, from, me))
    return score(!other, 3)
  }
  if (a.own || b.own) {
    const [mine, line] = a.own ? [a, b] : [b, a], row = line.rows[0]
    const proof = says(row, line.from ? to : from, me), typed = !!mine.from && !!mine.to && mine.printed.length === 0 && apart <= 1
    if (wage(row)) return proof ? score(false, 1) : null
    if (proof) return score(true, 4)
    // a transfer I typed must stand on the bank's list too, whatever the bank calls it
    return vague(row) ? score(typed || !stranger(row, me), 1) : typed ? score(false, 1) : null
  }
  const [x, y] = [a.rows[0], b.rows[0]], other = (s: Side<T>) => s.from ? to : from
  if (wage(x) || wage(y)) return null
  const px = says(x, other(a), me), py = says(y, other(b), me)
  if (px && py) return score(true, 4)
  if (px || py) { const silent = px ? y : x; return vague(silent) ? score(!stranger(silent, me), 2) : null }
  return vague(x) && vague(y) && TRANSFERISH.test(`${textOf(x)} ${textOf(y)}`) ? score(false, 0) : null
}

/**
 * Lines that are one movement between my own accounts. sure = false: the amount and the days fit, but only a person can say.
 * old: rows that are already in the book. Two of them are left alone here; without `old` everything may pair.
 * ponytail: every line of one amount against every other, fine for a few years of one person's book
 */
export function findMovements<T extends Leg>(rows: T[], me: Me, old: (r: T) => boolean = () => false): Movement<T>[] {
  const byAmount = new Map<string, Side<T>[]>()
  for (const r of rows) {
    const k = `${r.currency ?? 'MYR'}${Number(r.amount).toFixed(2)}`
    byAmount.set(k, [...byAmount.get(k) ?? [], sideOf(r, old(r))])
  }
  const found: Movement<T>[] = []
  for (let list of byAmount.values()) for (const sure of [true, false]) {
    if (!sure) list = list.filter(s => s.rows.length === 1)
    for (;;) {
      let best: { i: number; j: number; score: number } | null = null
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        if (!sure && (list[i].rows.length > 1 || list[j].rows.length > 1)) continue
        const f = fit(list[i], list[j], me)
        if (f && f.sure === sure && (!best || f.score > best.score)) best = { i, j, score: f.score }
      }
      if (!best) break
      const [a, b] = [list[best.i], list[best.j]]
      const one: Side<T> = {
        rows: [...a.rows, ...b.rows], from: a.from ?? b.from, to: a.to ?? b.to, printed: [...a.printed, ...b.printed], day: a.day,
        outDay: a.outDay ?? b.outDay, inDay: a.inDay ?? b.inDay, own: true, old: a.old || b.old,
      }
      list = [...list.filter((_, n) => n !== best.i && n !== best.j), one]
    }
    for (const s of list) if (s.rows.length > 1) found.push({ rows: s.rows, from: s.from!, to: s.to!, sure })
  }
  return found
}

/**
 * What is still wrong in the book: my own money that is there twice, or once as income or spending. ask: only a person can say.
 * same: not my own money, one payment that is there typed and printed; also asked. is_duplicate_override is a person's "no, these are two things".
 */
export function ownMoneyTodo<T extends Leg & { is_duplicate_override?: boolean | null }>(rows: T[], me: Me): { twice: Movement<T>[]; ask: Movement<T>[]; single: T[]; same: Twice<T>[] } {
  const open = rows.filter(r => !r.is_duplicate_override), found = findMovements(open, me), used = new Set(found.flatMap(m => m.rows))
  const single = open.filter(r => !used.has(r) && isOwnMoney(r, me)); single.forEach(r => used.add(r))
  return { twice: found.filter(m => m.sure), ask: found.filter(m => !m.sure), single, same: typedTwice(open.filter(r => !used.has(r))) }
}

export interface OwnFix { patch: { type: 'transfer'; account_name: string; to_account_name: string | null; expense_category: null; income_category: null; is_tax_deductible: false } }
const asTransfer = (from: string, to: string | null): OwnFix['patch'] => ({ type: 'transfer', account_name: from, to_account_name: to, expense_category: null, income_category: null, is_tax_deductible: false })
/** One movement, one row: the line of the bank it left stays (else the one it reached), and knows both ends. The others go. */
export function mergePlan<T extends Leg>(m: Pick<Movement<T>, 'rows' | 'from' | 'to'>): { keep: T; drop: T[] } & OwnFix {
  const keep = m.rows.find(r => r.printedOn === m.from) ?? m.rows.find(r => r.printedOn === m.to) ?? m.rows.find(r => r.type === 'transfer') ?? m.rows[0]
  return { keep, drop: m.rows.filter(r => r !== keep), patch: asTransfer(m.from, m.to) }
}
/** One line that can only be my own money. The other end is known when the name on it belongs to one account of mine. */
export function singlePlan<T extends Leg>(r: T, me: Me): { keep: T; drop: T[] } & OwnFix {
  const name = fills(r, me) ?? accountOfName(nameIn(r, me.names), me.accounts), other = name === r.account_name ? null : name
  return { keep: r, drop: [], patch: r.type === 'income' ? asTransfer(other ?? '', r.account_name) : asTransfer(r.account_name, other) }
}

// ─── Statement lines, before anything is compared ─────────────

/**
 * What the AI made of a statement's transfers, put right. It writes the card on both ends ("UOB → UOB"), a person's name as
 * the other account, or calls a card payment income.
 * - into this account: to = its exact name, from = one of my accounts or "" (unknown; the paying bank's statement fills it in)
 * - out of it: to = one of my accounts, or null (mine, but which one?); never a bank I have no account with
 * - a line that can only be my own money is a transfer, whatever the AI called it
 * - money to or from somebody else, and the instalment of a loan, is spending or income, never a transfer; a card only spends
 */
export function normalizeStatementTransfers(rows: ParsedTransaction[], opts: { account: string; kind: string | undefined; me: Me; resolve: (name: string) => string | null }): void {
  const { me, account, kind, resolve } = opts
  const tight = (x: string) => plain(x).replace(/ /g, '')
  const here = (x: string) => { const [p, q] = [tight(x), tight(account)]; return p.length >= 3 && q.length >= 3 && (p.includes(q) || q.includes(p)) }
  const mineOf = (n: string) => me.accounts.find(a => tight(a.name) === tight(n))?.name ?? resolve(n) ?? accountOfName(nameIn({ merchant_name: n }, me.names), me.accounts)
  const other = (n: string) => strange(n) && !nameIn({ merchant_name: n }, me.names)
  /** "to Maybank" is my Maybank, unless the line says whose Maybank it is */
  const mineAt = (n: string, t: ParsedTransaction) => t.merchant_name && !nameIn(t, me.names) && other(t.merchant_name) && tight(t.merchant_name) !== tight(n) ? null : mineOf(n)
  const spent = (t: ParsedTransaction, who: string) => Object.assign(t, { type: 'expense', expense_category: LOAN_PAID.test(textOf(t)) ? 'loan_repayment' : 'other_expense', merchant_name: t.merchant_name || who || null, account_name: account, to_account_name: null })
  for (const t of rows) {
    const there = fills({ ...t, account_name: account, printedOn: account }, me) ?? accountOfName(nameIn(t, me.names), me.accounts)
    if (t.type !== 'transfer') {
      if (!isOwnMoney({ ...t, account_name: account, printedOn: account }, me, kind)) continue
      if (t.type === 'income') { t.to_account_name = account; t.account_name = there ?? '' }
      else { t.to_account_name = there; t.account_name = account }
      t.type = 'transfer'; t.expense_category = null; t.income_category = null; t.is_tax_deductible = false
      continue
    }
    const from = (t.account_name ?? '').trim(), to = (t.to_account_name ?? '').trim()
    const out = here(from), into = from === '' || here(to)
    if ((into && !out) || (out && into && kind === 'credit_card')) {          // a card has no outgoing transfers
      const source = out || !from ? there : there ?? mineAt(from, t)
      const giver = !source && !nameIn(t, me.names) && kind !== 'credit_card' && !topsUp({ ...t, type: 'income', printedOn: account }, kind) && (from && !out ? other(from) : other(t.merchant_name || t.description))
      if (giver) { t.type = 'income'; t.income_category = UNDONE.test(textOf(t)) ? 'refund' : 'other_income'; t.merchant_name ||= from || null; t.account_name = account; t.to_account_name = null }
      else { t.to_account_name = account; t.account_name = source ?? '' }
      continue
    }
    const goal = here(to) ? '' : to                                             // the statement's own account on both ends
    if (kind === 'credit_card' || LOAN_PAID.test(textOf(t))) { spent(t, goal); continue }
    t.to_account_name = there ?? ((goal && mineAt(goal, t)) || null)
    if (!t.to_account_name && !nameIn(t, me.names) && !AT_ATM.test(textOf(t)) && !CARD_PAID.test(textOf(t)) && (other(goal) || other(t.merchant_name || t.description))) spent(t, goal)
  }
}

/**
 * What I put right once stays right: the monthly EVERGREEN FUND debit that I turned into "→ my savings" goes there again, and a payer
 * keeps the category I gave him. past: rows of this account, newest first. My own name proves nothing, it goes everywhere.
 */
export function asLastTime(rows: ParsedTransaction[], past: Array<Pick<Leg, 'type' | 'account_name' | 'to_account_name' | 'merchant_name' | 'description' | 'income_category'>>, account: string, me: Me): void {
  const key = (r: { merchant_name?: string | null; description?: string | null }) => tidyKey({ merchant_name: r.merchant_name ?? null, description: r.description ?? null })
  const went = new Map<string, Set<string>>(), income = new Map<string, string>()
  for (const p of past) {
    if (nameIn(p, me.names) || key(p).length < 4) continue
    if (p.type === 'transfer' && p.account_name === account && me.accounts.some(a => a.name === p.to_account_name)) went.set(key(p), (went.get(key(p)) ?? new Set()).add(p.to_account_name!))
    if (p.type === 'income' && p.income_category && p.income_category !== 'other_income' && !income.has(key(p))) income.set(key(p), p.income_category)
  }
  // the bank writes "EVERGREEN ASSET MGMT", the AI once wrote "Evergreen Asset Management"
  const goalOf = (k: string) => went.get(k) ?? (k.length < 9 ? undefined : [...went].find(([w]) => w.slice(0, 9) === k.slice(0, 9))?.[1])
  for (const t of rows) {
    if (nameIn(t, me.names)) continue
    const goals = t.type === 'expense' && vague({ ...t, printedOn: null }) ? goalOf(key(t)) : undefined
    if (goals?.size === 1) Object.assign(t, { type: 'transfer', account_name: account, to_account_name: [...goals][0], expense_category: null, income_category: null, is_tax_deductible: false })
    else if (t.type === 'income' && t.income_category === 'other_income') t.income_category = (income.get(key(t)) as ParsedTransaction['income_category'] | undefined) ?? t.income_category
  }
}
