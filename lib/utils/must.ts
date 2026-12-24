/** Supabase returns an error instead of throwing it, so an unchecked write fails in silence. Wrap every write that has no check of its own. */
export async function must<R extends { error: { message: string } | null }>(query: PromiseLike<R>): Promise<R> {
  const r = await query
  if (r.error) throw new Error(r.error.message)
  return r
}
