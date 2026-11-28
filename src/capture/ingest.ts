// Turns automatically captured payments (companion notifications now, bill exports later) into
// entries "a revisar". Three outcomes per payment:
//   - already here (same key imported before)            → skipped
//   - matches an entry logged by hand (same amount, close in time) → linked, nothing added
//   - new                                                  → added with review = 1
import type { GastosDB } from '../db/db'
import { getSetting, setSetting } from '../db/db'
import { ensureTaxonomy } from '../db/taxonomy'
import { DEFAULT_REF_CURRENCY, type PayChannel, type Transaction, type TxSource } from '../db/types'
import { convertMinor } from '../lib/money'
import { fromLocalIso, nowIso, toLocalIso } from '../lib/dates'

/** Placeholder for captured entries whose merchant has no learned category yet. Archived: never offered in the picker. */
export const REVIEW_CATEGORY = 'A classificar'
export const MERCHANT_RULES_KEY = 'merchantRules'
/** A hand-logged entry this close to a captured payment, for the same amount, is the same spend. */
export const MATCH_WINDOW_MIN = 180

export interface IncomingPayment {
  key: string // unique per payment and source, e.g. 'cap:wechat:…' or 'bill:alipay:<order no>'
  channel: PayChannel
  amountMinor: number // spent, positive, CNY fen
  date: string // local naive ISO
  merchant?: string
  /** What was bought, when the source says (bill imports). Goes to the entry's item field. */
  item?: string
}

export interface IngestReport {
  added: number
  alreadyHad: number
  matchedManual: number
  /** Bill rows that a notification had already brought in. */
  matchedCaptured: number
  /** Ids of the entries added, in input order. */
  addedIds: number[]
}

export function merchantKey(m: string): string {
  return m.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

export async function ensureReviewCategory(db: GastosDB): Promise<number> {
  const existing = await db.categories.where('name').equals(REVIEW_CATEGORY).first()
  if (existing) return existing.id!
  const groups = await ensureTaxonomy(db)
  const outros = groups.get('Outros') ?? [...groups.values()][0]
  return (await db.categories.add({ name: REVIEW_CATEGORY, groupId: outros, archived: 1, isTopUp: 0 })) as number
}

export async function getMerchantRules(db: GastosDB): Promise<Record<string, number>> {
  return getSetting<Record<string, number>>(db, MERCHANT_RULES_KEY, {})
}

const shift = (iso: string, minutes: number) => toLocalIso(new Date(fromLocalIso(iso).getTime() + minutes * 60_000))
const minutesApart = (a: string, b: string) => Math.abs(fromLocalIso(a).getTime() - fromLocalIso(b).getTime()) / 60_000

export interface IngestOptions {
  /**
   * Bill imports: also recognise payments a notification already brought in (captured rows, and
   * hand entries a notification was linked to). Their order number isn't stored; the match is by
   * amount and time again on every import, so re-importing a bill stays idempotent.
   */
  matchCaptured?: boolean
}

export async function ingestPayments(db: GastosDB, payments: IncomingPayment[], source: TxSource, opts: IngestOptions = {}): Promise<IngestReport> {
  const reviewCat = await ensureReviewCategory(db)
  const report: IngestReport = { added: 0, alreadyHad: 0, matchedManual: 0, matchedCaptured: 0, addedIds: [] }
  await db.transaction('rw', db.transactions, db.settings, async () => {
    const refCurrency = await getSetting(db, 'refCurrency', DEFAULT_REF_CURRENCY)
    const fx = refCurrency === 'CNY' ? 1 : ((await getSetting<number | null>(db, 'fxRate:CNY', null)) ?? 1)
    const rules = await getMerchantRules(db)
    const claimed = new Set<number>()
    const createdAt = nowIso()

    for (const p of payments) {
      if (await db.transactions.where('externalHash').equals(p.key).count()) {
        report.alreadyHad++
        continue
      }
      // Same spend already logged by hand? Closest same-amount entry within the window, or on the
      // same day when the hand entry's clock time was never recorded.
      const refMinor = -convertMinor(p.amountMinor, fx)
      const lo = [`${p.date.slice(0, 10)}T00:00:00`, shift(p.date, -MATCH_WINDOW_MIN)].sort()[0]
      const hi = [`${p.date.slice(0, 10)}T23:59:59`, shift(p.date, MATCH_WINDOW_MIN)].sort()[1]
      const near = await db.transactions.where('date').between(lo, hi, true, true).toArray()
      const isCaptured = (t: Transaction) => t.source === 'notification' || (t.source === 'manual' && !!t.externalHash?.startsWith('cap:'))
      const match = near
        .filter((t) => !claimed.has(t.id!) && t.refAmountMinor === refMinor)
        .filter((t) => (t.source === 'manual' && !t.externalHash) || (!!opts.matchCaptured && isCaptured(t)))
        .filter((t) => t.timeUnknown === 1 ? t.date.slice(0, 10) === p.date.slice(0, 10) : minutesApart(t.date, p.date) <= MATCH_WINDOW_MIN)
        .sort((a, b) => minutesApart(a.date, p.date) - minutesApart(b.date, p.date))[0]
      if (match && isCaptured(match)) {
        claimed.add(match.id!)
        report.matchedCaptured++
        continue
      }
      if (match) {
        claimed.add(match.id!)
        // Link it, so a later bill import recognises this spend too. The entry itself is untouched.
        const link: Partial<Transaction> = { externalHash: p.key, channel: p.channel }
        if (p.merchant && !match.merchant) link.merchant = p.merchant
        await db.transactions.update(match.id!, link)
        report.matchedManual++
        continue
      }
      const tx: Transaction = {
        amountMinor: -p.amountMinor,
        currency: 'CNY',
        refAmountMinor: refMinor,
        fxRate: fx,
        date: p.date,
        categoryId: (p.merchant && rules[merchantKey(p.merchant)]) || reviewCat,
        tags: [],
        source,
        externalHash: p.key,
        review: 1,
        channel: p.channel,
        createdAt,
      }
      if (p.merchant) tx.merchant = p.merchant
      if (p.item) tx.item = p.item
      const id = (await db.transactions.add(tx)) as number
      report.added++
      report.addedIds.push(id)
    }
  })
  return report
}

/**
 * Confirms a captured entry: saves the edits, clears the review flag and, when it has a merchant
 * and a real category, remembers merchant → category for next time — and applies it to the other
 * pending entries from that merchant still waiting for a category (they stay "a revisar").
 */
export async function learnFromConfirmation(db: GastosDB, tx: Transaction, categoryId: number): Promise<number> {
  if (!tx.merchant) return 0
  const reviewCat = await ensureReviewCategory(db)
  if (categoryId === reviewCat) return 0
  const key = merchantKey(tx.merchant)
  const rules = await getMerchantRules(db)
  if (rules[key] !== categoryId) await setSetting(db, MERCHANT_RULES_KEY, { ...rules, [key]: categoryId })
  return db.transactions
    .where('categoryId')
    .equals(reviewCat)
    .filter((t) => t.review === 1 && t.id !== tx.id && !!t.merchant && merchantKey(t.merchant) === key)
    .modify({ categoryId })
}
