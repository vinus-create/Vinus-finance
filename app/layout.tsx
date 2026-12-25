import type { Metadata, Viewport } from 'next'
import { Geist } from 'next/font/google'
import './globals.css'
import { Toaster } from '@/components/ui/sonner'
import { getServerTranslations } from '@/lib/i18n/server'
import { LanguageProvider } from '@/lib/i18n/LanguageProvider'
import PushNotificationManager from '@/components/PushNotificationManager'

const geist = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
})

export const metadata: Metadata = {
  title: 'Vinus Finance',
  description: 'Malaysian Personal Finance & Wallet — Zero-Friction Automation',
  applicationName: 'Vinus Finance',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Vinus Finance',
  },
  manifest: '/manifest.json',
  icons: {
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: '#10b981',
  // NOTE: do NOT set interactiveWidget: 'resizes-content'.
  // vaul's keyboard repositioning relies on window.innerHeight staying
  // constant while visualViewport.height shrinks (default 'resizes-visual').
  // 'resizes-content' shrinks both together → vaul can't detect the keyboard
  // → drawer stays tall → big white gap above the keyboard.
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const { t, lang, words } = await getServerTranslations()

  return (
    <html lang={lang} className={`${geist.variable} h-full antialiased`}>
      <body className="min-h-full bg-background text-foreground">
        <LanguageProvider initialLang={lang} initialT={t} words={words}>
          <PushNotificationManager />
          {children}
        </LanguageProvider>
        <Toaster position="top-center" richColors />
      </body>
    </html>
  )
}
