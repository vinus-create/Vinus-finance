'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ic } from '@/components/ui/icon'
import { useLang } from '@/lib/i18n/LanguageProvider'
import type { Book } from '@/lib/utils/books'

const keep = (b: Book) => { document.cookie = `book=${b}; path=/; max-age=31536000; samesite=lax` }

/** Both books, only mine or only the shop's. One choice for the whole app, kept in a cookie so the server draws the right page. */
export default function BookSwitch({ book }: { book: Book }) {
  const { L } = useLang()
  const router = useRouter()
  const [busy, start] = useTransition()
  const books: Array<[Book, string]> = [['all', L('全部')], ['personal', L('👤 个人')], ['business', L('🏪 生意')]]

  function pick(b: Book) {
    keep(b)
    start(() => router.refresh())
  }

  return (
    <div className="px-4 pt-3">
      <div className={`flex rounded-xl bg-muted p-1 text-sm ${busy ? 'opacity-60' : ''}`} role="group" aria-label={L('看哪一本账')}>
        {books.map(([b, label]) => (
          <button key={b} onClick={() => pick(b)} aria-pressed={book === b}
            className={`flex-1 h-10 rounded-lg ${book === b ? 'bg-background font-semibold shadow-sm' : 'text-muted-foreground'}`}>
            {ic(label)}
          </button>
        ))}
      </div>
    </div>
  )
}
