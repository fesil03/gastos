// Bill exports ("用于个人对账") from WeChat Pay and Alipay → IncomingPayment[].
// Both are CSVs with a block of metadata lines before the real header row; Alipay's is GB18030.
// Only money going OUT (收/支 = 支出) that actually went through is kept.
import Papa from 'papaparse'
import type { PayChannel } from '../db/types'
import type { IncomingPayment } from './ingest'
import { readXlsxRows } from './xlsx'

export interface BillParse {
  channel: PayChannel
  payments: IncomingPayment[]
  /** Rows left out, by reason, so the import report can say why. */
  skipped: Record<string, number>
}

/** UTF-8 if it decodes cleanly (WeChat), otherwise GB18030 (Alipay). */
export function decodeBill(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(u8).replace(/^﻿/, '')
  } catch {
    return new TextDecoder('gb18030').decode(u8)
  }
}

const COLS = {
  time: ['交易时间', '交易创建时间', '付款时间'],
  party: ['交易对方'],
  item: ['商品', '商品说明', '商品名称'],
  dir: ['收/支'],
  amount: ['金额(元)', '金额（元）', '金额'],
  status: ['当前状态', '交易状态'],
  order: ['交易单号', '交易订单号', '交易号'],
  refund: ['成功退款（元）', '成功退款(元)'],
} as const

const clean = (s: string | undefined) => (s ?? '').replace(/[\t ]/g, ' ').trim()
const blank = (s: string) => !s || s === '/' || s === '-'

function money(s: string): number | null {
  const m = clean(s).replace(/[¥￥,\s]/g, '').match(/^(\d+)(?:\.(\d{1,2}))?$/)
  if (!m) return null
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
}

function isoDate(s: string): string | null {
  const m = clean(s).match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/)
  if (!m) return null
  const p = (x: string) => x.padStart(2, '0')
  return `${m[1]}-${p(m[2])}-${p(m[3])}T${p(m[4])}:${m[5]}:${m[6] ?? '00'}`
}

/** Short stable key for a row without an order number. */
function fallbackKey(...parts: string[]): string {
  let h = 2166136261
  for (const ch of parts.join('|')) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619)
  return (h >>> 0).toString(36)
}

export function parseBill(text: string): BillParse {
  // Alipay ends its preamble lines with CRLF and the table with LF; one newline style for Papa.
  return parseBillRows(Papa.parse<string[]>(text.replace(/\r\n?/g, '\n'), { delimiter: ',', newline: '\n', skipEmptyLines: true }).data)
}

/** A bill file as the user picked it: .csv (WeChat or Alipay) or .xlsx (WeChat's current export). */
export async function readBillFile(name: string, bytes: ArrayBuffer | Uint8Array): Promise<BillParse> {
  if (/\.xlsx$/i.test(name)) return parseBillRows(await readXlsxRows(bytes, (h) => (COLS.time as readonly string[]).includes(h.trim())))
  if (/\.(zip|xls)$/i.test(name)) throw new Error('Abra o .zip (a senha vem no app) e escolha o .csv ou .xlsx de dentro.')
  return parseBill(decodeBill(bytes))
}

export function parseBillRows(raw: string[][]): BillParse {
  const rows = raw.map((r) => r.map(clean))
  const headerAt = rows.findIndex((r) => r.some((c) => (COLS.time as readonly string[]).includes(c)) && r.some((c) => c.startsWith('金额')) && r.includes('收/支'))
  if (headerAt < 0) throw new Error('Não reconheci este arquivo como extrato do WeChat Pay ou do Alipay.')
  const header = rows[headerAt]
  const col = (names: readonly string[]) => header.findIndex((h) => names.includes(h))
  const c = Object.fromEntries(Object.entries(COLS).map(([k, v]) => [k, col(v)])) as Record<keyof typeof COLS, number>

  const preamble = rows.slice(0, headerAt).flat().join(' ')
  const channel: PayChannel = header.includes('当前状态') || /微信/.test(preamble) ? 'wechat' : 'alipay'

  const skipped: Record<string, number> = {}
  const skip = (why: string) => (skipped[why] = (skipped[why] ?? 0) + 1)
  const payments: IncomingPayment[] = []

  for (const r of rows.slice(headerAt + 1)) {
    if (r.length < header.length / 2 || /^-+/.test(r[0] ?? '')) continue // footer / separator lines
    const dir = r[c.dir] ?? ''
    if (dir !== '支出') {
      skip(dir === '收入' ? 'entradas' : 'sem efeito no saldo')
      continue
    }
    const status = r[c.status] ?? ''
    if (/关闭|失败|撤销|已全额退款|退款成功|对方已退还/.test(status)) {
      skip('canceladas ou reembolsadas')
      continue
    }
    const date = isoDate(r[c.time] ?? '')
    let amount = money(r[c.amount] ?? '')
    if (!date || amount == null) {
      skip('ilegíveis')
      continue
    }
    // Partial refunds: WeChat writes them in the status ("已退款(￥5.00)"), old Alipay has a column.
    const partial = status.match(/已退款[(（]?[¥￥]?\s*([\d.,]+)/)
    const refund = partial ? money(partial[1]) : c.refund >= 0 ? money(r[c.refund] ?? '') : null
    if (refund) amount -= refund
    if (amount <= 0) {
      skip('canceladas ou reembolsadas')
      continue
    }
    const party = r[c.party] ?? ''
    const item = c.item >= 0 ? r[c.item] ?? '' : ''
    const order = c.order >= 0 ? (r[c.order] ?? '').replace(/\s/g, '') : ''
    const p: IncomingPayment = {
      key: `bill:${channel}:${order || fallbackKey(date, String(amount), party, item)}`,
      channel,
      amountMinor: amount,
      date,
    }
    if (!blank(party)) p.merchant = party
    else if (!blank(item)) p.merchant = item
    if (!blank(item) && item !== p.merchant) p.item = item.slice(0, 80)
    payments.push(p)
  }
  return { channel, payments, skipped }
}
