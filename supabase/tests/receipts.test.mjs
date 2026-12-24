// node supabase/tests/receipts.test.mjs — runs migration 004 twice on an in-memory Postgres and tries to read someone else's photo
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
await db.exec(`
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth; CREATE SCHEMA storage;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.uid', true), '')::uuid $$;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
  CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT USAGE ON SCHEMA storage, auth TO authenticated, anon; GRANT ALL ON storage.objects TO authenticated, anon;`)
const sql = readFileSync(new URL('../migrations/004_receipts.sql', import.meta.url), 'utf8')
await db.exec(sql); await db.exec(sql)

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'
const as = (role, uid, q) => db.transaction(async t => { await t.exec(`SET LOCAL ROLE ${role}; SELECT set_config('request.uid', '${uid}', true)`); return (await t.query(q)).rows })
const put = (uid, name) => `INSERT INTO storage.objects (bucket_id, name) VALUES ('receipts', '${name}') RETURNING id`

assert.equal((await db.query('SELECT public FROM storage.buckets')).rows[0].public, false)
assert.equal((await as('authenticated', A, put(A, `${A}/t1.jpg`))).length, 1, 'own folder works')
await assert.rejects(as('authenticated', A, put(A, `${B}/t1.jpg`)), /row-level security/, 'not into another folder')
assert.equal((await as('authenticated', B, 'SELECT * FROM storage.objects')).length, 0, 'B cannot see A')
assert.equal((await as('authenticated', B, 'DELETE FROM storage.objects RETURNING id')).length, 0, 'B cannot delete A')
assert.equal((await as('anon', '', 'SELECT * FROM storage.objects')).length, 0, 'nothing without a login')
console.log('receipts: all checks passed')
