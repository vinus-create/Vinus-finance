# Vinus Finance

One person's money and a small online business in one phone app (PWA, Chinese / English / Malay, Malaysian tax rules).
Statements, receipts and Telegram messages are read by AI, checked by a person, and booked once.

**Rules for changing it: [CLAUDE.md](CLAUDE.md).** What changed when: `lib/changelog.ts`.

## Run it on a PC with fake data

```bash
npm install
node scripts/local-test.mjs     # http://localhost:3100, demo@localhost.test / demo-local-only
```

A real Postgres in memory with this repo's schema, a fake AI and a fake Telegram. It cannot reach production.

## Tests

```bash
npm run check       # lint, logic, words in 3 languages, database rules (also runs before every build)
npm run test:app    # the whole app, used the way a person uses it
```

## Where things are

| | |
|---|---|
| Money rules (transfers, refunds, double imports) | `lib/utils/money.ts`, `lib/utils/dedup.ts` |
| My own money: bank A says out, bank B says in, one row | `lib/utils/transfer-match.ts`, `lib/utils/match-book.ts` |
| Two books, the shop's and mine | `lib/utils/books.ts`, `lib/supabase/books.ts` |
| Business profit, shop settlements sent by HQ once a month | `lib/utils/pnl.ts`, `lib/utils/shops.ts`, `lib/utils/business-year.ts` |
| Tax reliefs and the year's pack for the accountant | `lib/utils/tax-calc.ts`, `lib/utils/tax-auto.ts`, `lib/utils/tax-pack.ts` |
| Cash for the next 90 days | `lib/utils/forecast.ts` |
| Database | `supabase/schema.sql` + `supabase/migrations/`, tested in `supabase/tests/` |
| Daily backup and restore test | `scripts/backup.mjs` |
