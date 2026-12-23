-- ============================================================================
-- Vinus Finance v1.111 — net-worth history + budgets on any category
-- Safe to run repeatedly. Run after 002.
-- ============================================================================
BEGIN;

-- One row per user per day. History can't be rebuilt later (balances are
-- overwritten in place), so /api/cron/keepalive records it daily from now on.
CREATE TABLE IF NOT EXISTS public.net_worth_snapshots (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day     DATE NOT NULL,
  assets  NUMERIC(15,2) NOT NULL,
  debts   NUMERIC(15,2) NOT NULL,
  PRIMARY KEY (user_id, day)
);
ALTER TABLE public.net_worth_snapshots ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own snapshots" ON public.net_worth_snapshots;
CREATE POLICY "own snapshots" ON public.net_worth_snapshots
  FOR SELECT USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.snapshot_net_worth()
RETURNS VOID LANGUAGE sql SET search_path = public, pg_temp AS $$
  INSERT INTO public.net_worth_snapshots (user_id, day, assets, debts)
  SELECT user_id, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date,
         sum(greatest(balance, 0)), sum(greatest(-balance, 0))
  FROM public.accounts
  WHERE is_active AND include_in_net_worth
  GROUP BY user_id
  ON CONFLICT (user_id, day) DO UPDATE SET assets = EXCLUDED.assets, debts = EXCLUDED.debts;
$$;
REVOKE EXECUTE ON FUNCTION public.snapshot_net_worth() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.snapshot_net_worth() TO service_role;

-- transactions.expense_category became text in v1.098 (custom categories);
-- budgets kept the old enum, so a budget on a custom/new category failed to save.
ALTER TABLE public.budgets ALTER COLUMN expense_category TYPE TEXT USING expense_category::text;

COMMIT;
