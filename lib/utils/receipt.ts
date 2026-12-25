import type { SupabaseClient } from '@supabase/supabase-js'

// Receipt photos: private bucket "receipts" (migration 004), one JPEG per transaction.
export const RECEIPTS = 'receipts'
export const receiptPath = (userId: string, txnId: string) => `${userId}/${txnId}.jpg`

/** Keep the photo and note its path on the transaction. Returns what went wrong, or null. */
export async function storeReceipt(supabase: SupabaseClient, userId: string, txnId: string, jpeg: Blob | Buffer): Promise<string | null> {
  const path = receiptPath(userId, txnId)
  const { error } = await supabase.storage.from(RECEIPTS).upload(path, jpeg, { upsert: true, contentType: 'image/jpeg' })
  if (error) return /bucket not found/i.test(error.message) ? '单据夹还没有开通' : error.message
  const { error: rowErr } = await supabase.from('transactions').update({ receipt_url: path }).eq('id', txnId).eq('user_id', userId)
  return rowErr?.message ?? null
}

/** After rows are deleted: their photos go too. Best effort, a photo left behind is only visible to its owner. */
export async function removeReceipts(supabase: SupabaseClient, deleted: Array<{ receipt_url: string | null }> | null) {
  const paths = (deleted ?? []).map(r => r.receipt_url).filter((p): p is string => !!p)
  if (paths.length) await supabase.storage.from(RECEIPTS).remove(paths)
}

/** Browser only: phone photos are 3–8 MB; 1800 px at 80 % stays readable at about 0.3 MB. */
export async function shrinkPhoto(file: File, longest = 1800, quality = 0.8): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, longest / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * scale)
  canvas.height = Math.round(img.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'   // a see-through PNG would turn black
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close()
  return new Promise((ok, fail) => canvas.toBlob(b => b ? ok(b) : fail(new Error('照片打不开')), 'image/jpeg', quality))
}
