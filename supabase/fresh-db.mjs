// A new database in memory, built only from this repo's SQL, the way a new Supabase project would be.
// Used by the local test server, the database tests and the restore check of the daily backup.
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'

const sql = f => readFileSync(new URL(f, import.meta.url), 'utf8')
/** 001 is already part of schema.sql */
export const MIGRATIONS = readdirSync(new URL('migrations/', import.meta.url)).filter(f => /^\d{3}_.*\.sql$/.test(f) && !f.startsWith('001')).sort()

export async function freshDb({ skip = [] } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp } })
  // the parts of Supabase the SQL relies on
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb DEFAULT '{}');
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.uid', true), '')::uuid $$;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
    CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
    GRANT ALL ON storage.objects TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;`)
  await db.exec(sql('schema.sql'))
  for (const m of MIGRATIONS) if (!skip.some(s => m.startsWith(s))) await db.exec(sql(`migrations/${m}`))
  return db
}

/** Run a query the way the API does for a signed-in user (or anon / service_role). */
export const as = (db, role, uid, query, params) => db.transaction(async t => {
  await t.exec(`SET LOCAL ROLE ${role}; SELECT set_config('request.uid', '${uid ?? ''}', true)`)
  return (await t.query(query, params)).rows
})
