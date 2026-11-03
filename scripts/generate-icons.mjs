import { deflateSync } from 'zlib'
import { writeFileSync, mkdirSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))

// CRC32
const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  crcTable[n] = c
}
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32BE(data.length)
  const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])))
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function createPNG(w, h, getPixel) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8; ihdr[9] = 2 // 8-bit RGB

  const rows = []
  for (let y = 0; y < h; y++) {
    rows.push(0) // filter: None
    for (let x = 0; x < w; x++) {
      const [r, g, b] = getPixel(x, y)
      rows.push(r, g, b)
    }
  }

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// Distance from point (px,py) to line segment (x1,y1)-(x2,y2)
function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return Math.hypot(px - x1, py - y1)
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

// Emerald #10b981 background, white "V" letter
function makeVinusPixel(w, h) {
  const sw = w * 0.085        // stroke width
  const lx = w * 0.22, rx = w * 0.78  // top-left / top-right of V
  const ty = h * 0.28                  // top y
  const mx = w * 0.50, my = h * 0.74  // tip of V
  const r = w * 0.22                   // corner radius for bg card

  return (x, y) => {
    // Rounded background: fill with emerald-700 (#047857)
    // rounded rect inset
    const margin = w * 0.04
    const inX = x - margin, inY = y - margin
    const bw = w - 2 * margin, bh = h - 2 * margin

    // outer fill = emerald gradient-ish: use solid #10b981
    const onV = distToSeg(x, y, lx, ty, mx, my) < sw / 2 ||
                distToSeg(x, y, rx, ty, mx, my) < sw / 2

    if (onV) return [255, 255, 255]   // white V
    return [16, 185, 129]             // emerald-500
  }
}

mkdirSync(join(__dirname, '../public/icons'), { recursive: true })

const sizes = [192, 512, 180]
const names = ['icon-192x192.png', 'icon-512x512.png', 'apple-touch-icon.png']

for (let i = 0; i < sizes.length; i++) {
  const s = sizes[i]
  const png = createPNG(s, s, makeVinusPixel(s, s))
  writeFileSync(join(__dirname, '../public/icons', names[i]), png)
  console.log(`✓ ${names[i]} (${s}×${s})`)
}
console.log('\nDone! Icons saved to public/icons/')
