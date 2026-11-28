import { useCallback, useEffect, useState } from 'react'
import { db } from '../db/db'
import { flush } from '../sync/autopush'
import { Toast, type ToastState } from '../ui/Toast'
import { ingestPayments } from './ingest'
import { decodePayload, payloadFromHash } from './payload'

/** Asks the list to open on "a revisar" (read once by ListScreen, or live via the event). */
export const OPEN_REVIEW_FLAG = 'gastos:openReview'
export const OPEN_REVIEW_EVENT = 'gastos:openReview'

/**
 * Picks up a `#receber=…` link from the companion app, files the payments "a revisar", then
 * sends the user to the list. Runs on open and whenever the link is opened again in a live app.
 */
export function Receive({ onReceived }: { onReceived: () => void }) {
  const [toast, setToast] = useState<ToastState | null>(null)
  const dismiss = useCallback((id: number) => setToast((t) => (t?.id === id ? null : t)), [])

  useEffect(() => {
    const handle = async () => {
      const enc = payloadFromHash(location.hash)
      if (enc == null) return
      history.replaceState(null, '', '#list')
      try {
        const { items, rejected } = decodePayload(enc)
        const r = await ingestPayments(
          db,
          items.map((i) => ({ key: `cap:${i.ch}:${i.k}`, channel: i.ch, amountMinor: i.amt, date: i.at, merchant: i.m })),
          'notification',
        )
        const parts = [`${r.added} ${r.added === 1 ? 'gasto novo' : 'gastos novos'}`]
        if (r.matchedManual) parts.push(`${r.matchedManual} já lançado${r.matchedManual === 1 ? '' : 's'}`)
        if (r.alreadyHad) parts.push(`${r.alreadyHad} já recebido${r.alreadyHad === 1 ? '' : 's'}`)
        if (rejected) parts.push(`${rejected} ilegíve${rejected === 1 ? 'l' : 'is'}`)
        setToast({ id: Date.now(), message: parts.join(' · '), ttlMs: 6000 })
        if (r.added) {
          sessionStorage.setItem(OPEN_REVIEW_FLAG, '1')
          window.dispatchEvent(new Event(OPEN_REVIEW_EVENT))
          void flush(db)
        }
      } catch (e) {
        setToast({ id: Date.now(), message: e instanceof Error ? e.message : String(e), ttlMs: 6000 })
      }
      onReceived()
    }
    void handle()
    window.addEventListener('hashchange', handle)
    return () => window.removeEventListener('hashchange', handle)
  }, [onReceived])

  return <Toast toast={toast} onDismiss={dismiss} />
}
