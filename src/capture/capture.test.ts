import { beforeEach, describe, expect, it } from 'vitest'
import { GastosDB } from '../db/db'
import { ensureTaxonomy } from '../db/taxonomy'
import type { Transaction } from '../db/types'
import { decodePayload, encodePayload, payloadFromHash, RECEIVE_PREFIX } from './payload'
import { ensureReviewCategory, getMerchantRules, ingestPayments, learnFromConfirmation, merchantKey, REVIEW_CATEGORY, type IncomingPayment } from './ingest'

let db: GastosDB
let cafe: number
let taxi: number

beforeEach(async () => {
  db = new GastosDB(`capture-${Math.random()}`)
  const groups = await ensureTaxonomy(db)
  cafe = (await db.categories.add({ name: 'Café', groupId: groups.get('Alimentação')!, archived: 0, isTopUp: 0 })) as number
  taxi = (await db.categories.add({ name: 'Táxi', groupId: groups.get('Transporte')!, archived: 0, isTopUp: 0 })) as number
})

const pay = (over: Partial<IncomingPayment> = {}): IncomingPayment => ({
  key: 'cap:wechat:1',
  channel: 'wechat',
  amountMinor: 2_500,
  date: '2026-11-28T12:30:00',
  merchant: '瑞幸咖啡',
  ...over,
})

const manual = (over: Partial<Transaction> = {}): Transaction => ({
  amountMinor: -2_500,
  currency: 'CNY',
  refAmountMinor: -2_500,
  fxRate: 1,
  date: '2026-11-28T12:31:00',
  categoryId: cafe,
  tags: [],
  source: 'manual',
  createdAt: '2026-11-28T12:31:05',
  ...over,
})

describe('capture payload', () => {
  it('round-trips Chinese merchant names through the link', () => {
    const enc = encodePayload({ v: 1, items: [{ k: 'a', ch: 'alipay', amt: 1_890, at: '2026-11-28T09:00:00', m: '美团 · 北京大学店' }] })
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/) // URL-safe, no padding
    expect(payloadFromHash(`${RECEIVE_PREFIX}${enc}`)).toBe(enc)
    expect(decodePayload(enc)).toEqual({ items: [{ k: 'a', ch: 'alipay', amt: 1_890, at: '2026-11-28T09:00:00', m: '美团 · 北京大学店' }], rejected: 0 })
  })

  it('drops malformed items and keeps the rest', () => {
    const enc = encodePayload({
      v: 1,
      items: [
        { k: 'ok', ch: 'wechat', amt: 100, at: '2026-11-28T09:00:00' },
        { k: 'neg', ch: 'wechat', amt: -100, at: '2026-11-28T09:00:00' },
        { k: 'frac', ch: 'wechat', amt: 1.5, at: '2026-11-28T09:00:00' },
        { k: 'date', ch: 'wechat', amt: 100, at: '28/11/2026' },
        { k: 'ch', ch: 'paypal' as never, amt: 100, at: '2026-11-28T09:00:00' },
      ],
    })
    const r = decodePayload(enc)
    expect(r.items.map((i) => i.k)).toEqual(['ok'])
    expect(r.rejected).toBe(4)
  })

  it('rejects garbage and unknown versions', () => {
    expect(() => decodePayload('%%%')).toThrow()
    expect(() => decodePayload(encodePayload({ v: 2 } as never))).toThrow()
    expect(payloadFromHash('#list')).toBeNull()
  })
})

describe('ingestPayments', () => {
  it('adds a new payment as "a revisar" under the placeholder category', async () => {
    const r = await ingestPayments(db, [pay()], 'notification')
    expect(r).toMatchObject({ added: 1, alreadyHad: 0, matchedManual: 0 })
    const t = (await db.transactions.get(r.addedIds[0]))!
    expect(t).toMatchObject({ amountMinor: -2_500, refAmountMinor: -2_500, review: 1, source: 'notification', channel: 'wechat', merchant: '瑞幸咖啡', externalHash: 'cap:wechat:1' })
    const cat = (await db.categories.get(t.categoryId))!
    expect(cat.name).toBe(REVIEW_CATEGORY)
    expect(cat.archived).toBe(1) // never offered in the picker
  })

  it('imports the same payment once, however many times the link is opened', async () => {
    await ingestPayments(db, [pay()], 'notification')
    const r = await ingestPayments(db, [pay()], 'notification')
    expect(r).toMatchObject({ added: 0, alreadyHad: 1 })
    expect(await db.transactions.count()).toBe(1)
  })

  it('links to an entry already logged by hand instead of doubling it', async () => {
    const id = (await db.transactions.add(manual())) as number
    const r = await ingestPayments(db, [pay()], 'notification')
    expect(r).toMatchObject({ added: 0, matchedManual: 1 })
    expect(await db.transactions.count()).toBe(1)
    const t = (await db.transactions.get(id))!
    expect(t).toMatchObject({ categoryId: cafe, source: 'manual', externalHash: 'cap:wechat:1', merchant: '瑞幸咖啡' })
    expect(t.review).toBeUndefined()
  })

  it('does not match a different amount, or another day more than 3 hours away', async () => {
    await db.transactions.add(manual({ amountMinor: -2_600, refAmountMinor: -2_600 }))
    await db.transactions.add(manual({ date: '2026-11-29T16:00:00' }))
    const r = await ingestPayments(db, [pay()], 'notification')
    expect(r.added).toBe(1)
  })

  it('matches a hand entry logged later the same day', async () => {
    await db.transactions.add(manual({ date: '2026-11-28T22:55:00' }))
    expect((await ingestPayments(db, [pay()], 'notification')).matchedManual).toBe(1)
  })

  it('matches across midnight within 3 hours', async () => {
    await db.transactions.add(manual({ date: '2026-11-29T01:10:00' }))
    expect((await ingestPayments(db, [pay({ date: '2026-11-28T23:30:00' })], 'notification')).matchedManual).toBe(1)
  })

  it('matches a hand entry with no recorded time on the same day', async () => {
    await db.transactions.add(manual({ date: '2026-11-28T00:00:03', timeUnknown: 1 }))
    expect((await ingestPayments(db, [pay()], 'notification')).matchedManual).toBe(1)
  })

  it('uses each hand entry for one payment only — two coffees, one logged', async () => {
    await db.transactions.add(manual())
    const r = await ingestPayments(db, [pay(), pay({ key: 'cap:wechat:2', date: '2026-11-28T12:40:00' })], 'notification')
    expect(r).toMatchObject({ matchedManual: 1, added: 1 })
  })

  it('uses the category learned for the merchant, but still asks for review', async () => {
    const first = await ingestPayments(db, [pay()], 'notification')
    const t = (await db.transactions.get(first.addedIds[0]))!
    await learnFromConfirmation(db, t, cafe)
    const next = await ingestPayments(db, [pay({ key: 'cap:wechat:9', merchant: ' 瑞幸咖啡 ', date: '2026-11-29T09:00:00' })], 'notification')
    const t2 = (await db.transactions.get(next.addedIds[0]))!
    expect(t2.categoryId).toBe(cafe)
    expect(t2.review).toBe(1)
  })
})

describe('learnFromConfirmation', () => {
  it('remembers merchant → category and fills the other pending entries from that merchant', async () => {
    const r = await ingestPayments(
      db,
      [pay(), pay({ key: 'k2', date: '2026-11-28T18:00:00' }), pay({ key: 'k3', merchant: '滴滴出行', amountMinor: 3_000 })],
      'notification',
    )
    const [a, b, c] = await Promise.all(r.addedIds.map((id) => db.transactions.get(id)))
    expect(await learnFromConfirmation(db, a!, cafe)).toBe(1)
    expect((await getMerchantRules(db))[merchantKey('瑞幸咖啡')]).toBe(cafe)
    expect(await db.transactions.get(b!.id!)).toMatchObject({ categoryId: cafe, review: 1 })
    expect((await db.transactions.get(c!.id!))!.categoryId).toBe(await ensureReviewCategory(db))
  })

  it('learns nothing from an entry left in the placeholder, or without a merchant', async () => {
    const r = await ingestPayments(db, [pay(), pay({ key: 'k2', merchant: undefined })], 'notification')
    const [a, b] = await Promise.all(r.addedIds.map((id) => db.transactions.get(id)))
    await learnFromConfirmation(db, a!, await ensureReviewCategory(db))
    await learnFromConfirmation(db, b!, taxi)
    expect(await getMerchantRules(db)).toEqual({})
  })
})
