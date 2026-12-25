// A .zip made in the browser, without compression: the photos are JPEGs already and the texts are small.
// ponytail: the plain format, so at most 65,535 files and 4 GB. A year of receipts is nowhere near that.

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n })
function crc32(data: Uint8Array): number {
  let c = -1
  for (const byte of data) c = TABLE[(c ^ byte) & 255] ^ (c >>> 8)
  return ~c >>> 0
}

/** Little-endian fields: [2 or 4 bytes, value] */
function pack(...fields: Array<[2 | 4, number]>): Uint8Array<ArrayBuffer> {
  const out = new DataView(new ArrayBuffer(fields.reduce((n, [size]) => n + size, 0)))
  let at = 0
  for (const [size, value] of fields) { if (size === 2) out.setUint16(at, value, true); else out.setUint32(at, value, true); at += size }
  return new Uint8Array(out.buffer)
}

export function zip(files: Array<{ name: string; data: Uint8Array<ArrayBuffer> }>, now = new Date()): Blob {
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1
  const date = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate()
  const body: Uint8Array<ArrayBuffer>[] = [], index: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  for (const { name, data } of files) {
    const path = new TextEncoder().encode(name)
    // version 2.0, flag "names are UTF-8", method 0 = stored
    const same: Array<[2 | 4, number]> = [[2, 20], [2, 0x0800], [2, 0], [2, time], [2, date], [4, crc32(data)], [4, data.length], [4, data.length], [2, path.length], [2, 0]]
    index.push(pack([4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]), path)
    const head = pack([4, 0x04034b50], ...same)
    body.push(head, path, data)
    offset += head.length + path.length + data.length
  }
  const size = index.reduce((n, x) => n + x.length, 0)
  return new Blob([...body, ...index, pack([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0])], { type: 'application/zip' })
}
