-- ============================================================================
-- Vinus Finance v1.120 — whose account, whose payment: mine or the shop's
-- Safe to run more than once. Supabase Dashboard → SQL Editor → paste → Run.
-- The app works without it: it then goes by what most rows of an account say.
-- ============================================================================
BEGIN;

-- NULL = not said yet. both = my own card or account that sometimes pays for the shop
ALTER TABLE public.accounts  ADD COLUMN IF NOT EXISTS ledger TEXT CHECK (ledger IN ('personal', 'business', 'both'));
ALTER TABLE public.reminders ADD COLUMN IF NOT EXISTS ledger TEXT NOT NULL DEFAULT 'personal' CHECK (ledger IN ('personal', 'business'));

-- Start with what the rows say. The same rule as accountBooks() in lib/utils/books.ts. Only once: afterwards the owner decides.
UPDATE public.accounts a
SET ledger = CASE WHEN s.share > 0.5 THEN 'business' WHEN s.share > 0.1 THEN 'both' ELSE 'personal' END
FROM (
  SELECT a2.id, coalesce(avg((t.ledger::text = 'business')::int), 0) AS share
  FROM public.accounts a2
  LEFT JOIN public.transactions t ON t.user_id = a2.user_id AND t.account_name = a2.name AND t.type::text <> 'transfer'
  WHERE NOT EXISTS (SELECT 1 FROM public.accounts said WHERE said.user_id = a2.user_id AND said.ledger IS NOT NULL)
  GROUP BY a2.id
) s
WHERE s.id = a.id;

COMMIT;
