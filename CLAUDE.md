@AGENTS.md

# Vinus Finance — Project Rules for Claude

## 🔴 MANDATORY: Every git commit MUST include version + changelog update

Before creating ANY git commit, you MUST:

1. **Bump `APP_VERSION`** in `lib/changelog.ts`
   - Format: `'1.XXX'` (increment the 3-digit suffix: 1.004 → 1.005 → 1.006 …)

2. **Add a new entry** at the TOP of the `CHANGELOG` array in `lib/changelog.ts`
   - Include today's date in `YYYY-MM-DD` format
   - Write a meaningful title (Chinese preferred)
   - List every feature, fix, and improvement with an emoji prefix

3. **Bump `version`** in `package.json` to match
   - Map: APP_VERSION `1.005` → package.json `"1.5.0"`

**No exceptions. Do not commit code without updating the changelog.**

---

## 🔁 localhost ↔ Vercel Sync Rule

- **Vercel** (`vinus-finance.vercel.app`) auto-deploys from GitHub `main` branch on every push
- **localhost** (`localhost:3000`) runs `npm run dev` from the local files

They are identical ONLY when local files = what is pushed to GitHub.

**Rule:** Always `git push origin main` after committing. Never leave unpushed commits.
The user should see the same version number on both `localhost:3000` and Vercel.

---

## Database SQL changes

When a feature requires a DB schema change (new column, new table, new trigger), always:
1. Write the SQL as a clearly labelled block in your response
2. Tell the user to run it in **Supabase SQL Editor** before testing
3. Make the SQL idempotent (use `IF NOT EXISTS`, `OR REPLACE`, `ADD COLUMN IF NOT EXISTS`)
4. Put it in `supabase/migrations/NNN_*.sql`, never only in the SQL Editor: `schema.sql` + migrations must rebuild
   production. The daily backup (`scripts/backup.mjs`) restores into exactly that and fails when something is missing.

---

## Tests and release

- `npm run check` = lint + all `*.test.mjs` (about 20 s, no network). `npm run build` runs it first, so on Vercel a failing
  test stops the release and the old version stays online.
- `npm run test:app` = the whole app with fake data, a fake AI and a fake Telegram (`scripts/e2e.mjs`, about 30 s). Run it before pushing.
- `node scripts/ai-accuracy.mjs <models>` before changing the AI model (real Gemini calls, a few sen).
- Everything Supabase answers can carry an `error`: check it or wrap the call in `must()`.
- Something that breaks where nobody looks: `alertOwner('where', error)` (Telegram).

---

## Tech stack quick reference

- Framework: Next.js 16.5.3 App Router (server + client components)
- Database: Supabase PostgreSQL with Row Level Security
- AI: Gemini over plain HTTPS, `askGemini()` in `lib/ai/gemini.ts` (no SDK); models in `lib/constants/ai-models.ts`
- Auth: Supabase Auth (cookie-based SSR)
- Styling: Tailwind CSS v4 + shadcn/ui components
- Deployment: Vercel (auto from GitHub main)
- i18n: Cookie-based (`lang` cookie), 3 locales: `en` / `ms` / `zh`. New text: write the Chinese sentence in `L('还有 {n} 笔', { n })`
  (`useLang()` in the browser, `getServerTranslations()` on the server) and put its English and Malay into `lib/i18n/words.ts`;
  `words.test.mjs` fails on anything missing, unused or not wrapped. Dates: `dayMonth()` / `monthName()`. `t.xyz` keys are the older way.
- Colours: white text needs a `-700` background, coloured text on white `-700` (red `-600`); 4.5 to 1 or better
- Version tracking: `lib/changelog.ts` → `APP_VERSION` + `CHANGELOG[]`

---

## AI 用量打点（勿删）

`lib/ai/gemini.ts` 的 `askGemini()` 里那一行 `logUsage(...)` + `lib/ai/usage-log.ts` 把每次 Gemini 调用的真实 token 上报到统一 AI 用量 Dashboard（Vercel env: USAGE_INGEST_URL/KEY，未配置时自动 no-op）。改这个文件时必须保留；dashboard 的「连接自检」会在打点消失时报警。
