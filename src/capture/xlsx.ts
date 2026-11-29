// Minimal .xlsx reader for the WeChat Pay bill: first sheet → rows of strings. No dependency:
// the ZIP is read by hand and inflated with the platform's DecompressionStream('deflate-raw')
// (browsers and Node ≥ 18). Dates are stored as Excel serial numbers; the caller says which
// header names are date columns, and those cells come back as 'YYYY-MM-DD HH:mm:ss'.

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Reads the files we need out of a ZIP (central directory → local headers). */
async function unzip(buf: Uint8Array, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Arquivo .xlsx inválido')
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  const out = new Map<string, string>()
  const dec = new TextDecoder()
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Arquivo .xlsx inválido')
    const method = dv.getUint16(p + 10, true)
    const size = dv.getUint32(p + 20, true)
    const nameLen = dv.getUint16(p + 28, true)
    const extraLen = dv.getUint16(p + 30, true)
    const commentLen = dv.getUint16(p + 32, true)
    const local = dv.getUint32(p + 42, true)
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen))
    p += 46 + nameLen + extraLen + commentLen
    if (!wanted(name)) continue
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true)
    const raw = buf.subarray(start, start + size)
    const bytes = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null
    if (!bytes) throw new Error('Compressão .xlsx não suportada')
    out.set(name, dec.decode(bytes))
  }
  return out
}

const unescapeXml = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
    e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : e === 'amp' ? '&' : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)),
  )

/** Text of all <t> runs inside an <si> or <is>. */
const textOf = (xml: string) => unescapeXml([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''))

const colIndex = (ref: string) => {
  let n = 0
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Excel serial (1900 date system, no timezone) → local naive 'YYYY-MM-DD HH:mm:ss'. */
export function excelSerialToText(serial: number): string {
  const ms = Math.round((serial - 25569) * 86_400) * 1000 // 25569 = 1970-01-01
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
}

/** First worksheet as rows of cell text. Numeric cells under a date header are read as Excel dates. */
export async function readXlsxRows(bytes: ArrayBuffer | Uint8Array, isDateCell: (header: string) => boolean = () => false): Promise<string[][]> {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const files = await unzip(u8, (n) => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet1\.xml$/.test(n))
  const sheet = files.get('xl/worksheets/sheet1.xml')
  if (!sheet) throw new Error('Planilha vazia')
  const shared = [...(files.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
  const rows: string[][] = []
  let header: string[] | null = null
  for (const rm of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = []
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1]
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1]
      const t = attrs.match(/\bt="(\w+)"/)?.[1]
      const inner = cm[2] ?? ''
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      let text = ''
      if (t === 's' && v != null) text = shared[Number(v)] ?? ''
      else if (t === 'inlineStr') text = textOf(inner)
      else if (v != null) text = unescapeXml(v)
      const i = ref ? colIndex(ref) : row.length
      while (row.length < i) row.push('')
      row[i] = text
    }
    // Below the header row, numbers in date columns are Excel serials.
    if (header) {
      header.forEach((h, i) => {
        if (isDateCell(h) && /^\d+(\.\d+)?$/.test(row[i] ?? '')) row[i] = excelSerialToText(Number(row[i]))
      })
    } else if (row.some((c) => isDateCell(c))) header = row
    rows.push(row)
  }
  return rows
}
