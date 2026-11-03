import { ImageResponse } from 'next/og'
import { NextRequest } from 'next/server'

export const runtime = 'edge'

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ size: string }> }
) {
  const { size: sizeParam } = await params
  const size = Math.max(16, Math.min(1024, parseInt(sizeParam) || 192))

  const radius = Math.round(size * 0.22)
  const fontSize = Math.round(size * 0.58)

  return new ImageResponse(
    (
      <div
        style={{
          width: size,
          height: size,
          background: '#10b981',
          borderRadius: radius,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <span
          style={{
            color: 'white',
            fontSize,
            fontWeight: 700,
            fontFamily: 'sans-serif',
            lineHeight: 1,
          }}
        >
          V
        </span>
      </div>
    ),
    { width: size, height: size }
  )
}
