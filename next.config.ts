import type { NextConfig } from 'next'

const dev = process.env.NODE_ENV === 'development'
const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''

// What a page of this app may load, and that nobody may show it inside another site.
// The browser only ever talks to this app and to Supabase; Gemini, Telegram and Yahoo are called by the server.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,   // Next puts small scripts into the page
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: ${supabase}`,
  "media-src 'self' blob:",
  "font-src 'self'",
  `connect-src 'self' ${supabase} ${supabase.replace(/^http/, 'ws')}${dev ? ' ws:' : ''}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `frame-ancestors ${dev ? "'self'" : "'none'"}`,
].join('; ')

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{
    source: '/(.*)',
    headers: [
      { key: 'Content-Security-Policy', value: csp },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()' },
    ],
  }],
}

export default nextConfig
