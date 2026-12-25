'use client'

import { createContext, useContext, useMemo } from 'react'
import type { LangCode, Translations } from './index'
import { LANG_COOKIE } from './index'
import { sayer, type Say, type Words } from './say'

interface LangContextValue {
  lang: LangCode
  t: Translations
  L: Say
  setLang: (code: LangCode) => void
}

const LangContext = createContext<LangContextValue | null>(null)

export function LanguageProvider({
  initialLang,
  initialT,
  words,
  children,
}: {
  initialLang: LangCode
  initialT: Translations
  words: Words
  children: React.ReactNode
}) {
  const L = useMemo(() => sayer(words), [words])

  function setLang(code: LangCode) {
    // Write cookie (1 year)
    document.cookie = `${LANG_COOKIE}=${code}; path=/; max-age=31536000; SameSite=Lax`
    // Reload to re-render all server components with new locale
    window.location.reload()
  }

  return (
    <LangContext.Provider value={{ lang: initialLang, t: initialT, L, setLang }}>
      {children}
    </LangContext.Provider>
  )
}

export function useLang(): LangContextValue {
  const ctx = useContext(LangContext)
  if (!ctx) throw new Error('useLang must be used inside <LanguageProvider>')
  return ctx
}
