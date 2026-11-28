// Payments captured by the Android companion app reach the Gastos PWA as a link:
//   https://fesil03.github.io/gastos/#receber=<base64url(JSON)>
// Nothing travels over the network — the companion has no internet permission; Android just
// opens this URL in the installed app (or the browser that owns its storage).
import type { PayChannel } from '../db/types'

export const RECEIVE_PREFIX = '#receber='

export interface CapturedPayment {
  /** Stable id from the companion; the same payment sent twice is imported once. */
  k: string
  ch: PayChannel
  /** Amount spent, positive, in minor units (fen). */
  amt: number
  /** Local naive ISO of the notification ('2026-11-28T12:30:46'). */
  at: string
  /** Counterparty, when the notification named one. */
  m?: string
}

export interface CapturePayload {
  v: 1
  items: CapturedPayment[]
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/

function toBase64Url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

export function encodePayload(p: CapturePayload): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(p)))
}

/** Parses and validates a payload. Bad items are dropped and counted, never half-imported. */
export function decodePayload(encoded: string): { items: CapturedPayment[]; rejected: number } {
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded)))
  } catch {
    throw new Error('Link de captura inválido')
  }
  const p = raw as Partial<CapturePayload>
  if (!p || p.v !== 1 || !Array.isArray(p.items)) throw new Error('Versão de captura desconhecida')
  const items: CapturedPayment[] = []
  let rejected = 0
  for (const it of p.items as Partial<CapturedPayment>[]) {
    const ok =
      typeof it?.k === 'string' &&
      it.k.length > 0 &&
      (it.ch === 'wechat' || it.ch === 'alipay') &&
      Number.isInteger(it.amt) &&
      (it.amt as number) > 0 &&
      typeof it.at === 'string' &&
      ISO.test(it.at)
    if (!ok) {
      rejected++
      continue
    }
    const m = typeof it.m === 'string' ? it.m.trim().slice(0, 80) : ''
    items.push({ k: it.k!, ch: it.ch!, amt: it.amt!, at: it.at!, ...(m ? { m } : {}) })
  }
  return { items, rejected }
}

/** The payload in a location hash, if any. */
export function payloadFromHash(hash: string): string | null {
  return hash.startsWith(RECEIVE_PREFIX) ? hash.slice(RECEIVE_PREFIX.length) : null
}
