/** A word of a PDF page. x and y in points from the top left corner of the page as a person sees it; w is its width. */
export interface PdfWord { str: string; x: number; y: number; w: number }

/** The text that stands in a PDF, page by page. null: a scan or a photo, or a file that asks for a password. No AI. */
export async function pdfWords(file: Uint8Array): Promise<PdfWord[][] | null> {
  try {
    const { getDocumentProxy } = await import('unpdf')
    const doc = await getDocumentProxy(new Uint8Array(file), { verbosity: 0 }), pages: PdfWord[][] = []      // a copy: the reader takes the buffer away
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n), view = page.getViewport({ scale: 1 })
      pages.push((await page.getTextContent()).items.flatMap(i => {
        if (!('str' in i) || !i.str.trim()) return []
        const [x, y] = view.convertToViewportPoint(i.transform[4], i.transform[5])
        return [{ str: i.str, x, y, w: i.width }]
      }))
    }
    return pages.some(p => p.length) ? pages : null
  } catch (e) {
    console.warn('[pdf-text]', e instanceof Error ? e.message : e)
    return null
  }
}

/** Words of one height, left to right, top to bottom. */
export function linesOf(page: PdfWord[]): PdfWord[][] {
  const lines: PdfWord[][] = []
  for (const w of [...page].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const last = lines.at(-1)
    if (last && Math.abs(last[0].y - w.y) < 3) last.push(w); else lines.push([w])
  }
  return lines.map(l => l.sort((a, b) => a.x - b.x))
}
