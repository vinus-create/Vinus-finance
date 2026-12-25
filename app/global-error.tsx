'use client'

// The root layout itself failed, so there is no language and no style sheet to rely on.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', minHeight: '100dvh', margin: 0, display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 16, textAlign: 'center', padding: 24 }}>
        <h1 style={{ fontSize: 18 }}>Vinus Finance</h1>
        <p>打不开，请再试一次 · Something went wrong · Ada masalah</p>
        <button onClick={() => retry()} style={{ height: 48, padding: '0 32px', borderRadius: 12, border: 0, background: '#007a55', color: '#fff', fontWeight: 600 }}>↻</button>
      </body>
    </html>
  )
}
