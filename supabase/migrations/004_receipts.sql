-- 004 — receipts folder: a private bucket where everyone can only reach their own folder.
-- Safe to run more than once. Supabase Dashboard → SQL Editor → paste → Run.
-- Photos live at receipts/<user id>/<transaction id>.jpg; transactions.receipt_url holds that path.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('receipts', 'receipts', false, 5242880, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "own receipts" ON storage.objects;
CREATE POLICY "own receipts" ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text)
  WITH CHECK (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text);
