import { beforeEach, describe, expect, it } from 'vitest'
import { GastosDB } from '../db/db'
import { ensureTaxonomy } from '../db/taxonomy'
import { decodeBill, parseBill } from './bills'
import { ingestPayments } from './ingest'

// Synthetic files shaped like the "用于个人对账" exports (metadata block, then the table; WeChat
// pads ids with tabs). To be checked against real exports before relying on them.
const WECHAT = `微信支付账单明细,,,,,,,,,,
微信昵称：[某人],,,,,,,,,,
起始时间：[2026-11-01 00:00:00] 终止时间：[2026-11-28 23:59:59],,,,,,,,,,
导出类型：[全部],,,,,,,,,,
共5笔记录,,,,,,,,,,
----------------------微信支付账单明细列表--------------------,,,,,,,,,,
交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注
2026-11-28 12:30:00,商户消费,瑞幸咖啡,"生椰拿铁",支出,¥25.00,零钱,支付成功,4200001\t,1001\t,/
2026-11-27 09:10:00,转账,张三,转账备注:饭钱,支出,¥50.00,零钱,对方已收钱,1000050\t,/,/
2026-11-26 20:00:00,微信红包,李四,/,收入,¥8.88,/,已存入零钱,1000060\t,/,/
2026-11-25 19:00:00,商户消费,美团,外卖订单,支出,¥40.00,零钱,已退款(￥10.00),4200002\t,1002\t,/
2026-11-24 18:00:00,商户消费,某店,/,支出,¥15.00,零钱,已全额退款,4200003\t,1003\t,/
`

const ALIPAY = `------------------------------------------------------------------------------------
导出信息：
姓名：某人
起始时间：[2026-11-01 00:00:00]    终止时间：[2026-11-28 23:59:59]
共4笔记录
------------------------支付宝（中国）网络技术有限公司  电子客户回单------------------------
交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,
2026-11-28 18:05:00,交通出行,滴滴出行,***,滴滴快车,支出,32.70,花呗,交易成功,2026112822001\t,T100\t,,
2026-11-27 08:00:00,投资理财,余额宝,***,收益发放,不计收支,0.12,,交易成功,2026112722002\t,,,
2026-11-26 13:00:00,餐饮美食,麦当劳,***,午餐,支出,"1,035.50",余额,交易成功,2026112622003\t,T101\t,,
2026-11-25 13:00:00,餐饮美食,麦当劳,***,午餐,支出,30.00,余额,交易关闭,2026112522004\t,T102\t,,
`

describe('parseBill', () => {
  it('reads a WeChat Pay export: only completed spending, partial refunds netted', () => {
    const r = parseBill(WECHAT)
    expect(r.channel).toBe('wechat')
    expect(r.payments).toEqual([
      { key: 'bill:wechat:4200001', channel: 'wechat', amountMinor: 2_500, date: '2026-11-28T12:30:00', merchant: '瑞幸咖啡', item: '生椰拿铁' },
      { key: 'bill:wechat:1000050', channel: 'wechat', amountMinor: 5_000, date: '2026-11-27T09:10:00', merchant: '张三', item: '转账备注:饭钱' },
      { key: 'bill:wechat:4200002', channel: 'wechat', amountMinor: 3_000, date: '2026-11-25T19:00:00', merchant: '美团', item: '外卖订单' },
    ])
    expect(r.skipped).toEqual({ entradas: 1, 'canceladas ou reembolsadas': 1 })
  })

  it('reads an Alipay export, thousands separators included', () => {
    const gbk = new Uint8Array(Buffer.from(new TextEncoder().encode(ALIPAY))) // utf-8 path
    const r = parseBill(decodeBill(gbk))
    expect(r.channel).toBe('alipay')
    expect(r.payments.map((p) => [p.key, p.amountMinor, p.merchant, p.item])).toEqual([
      ['bill:alipay:2026112822001', 3_270, '滴滴出行', '滴滴快车'],
      ['bill:alipay:2026112622003', 103_550, '麦当劳', '午餐'],
    ])
    expect(r.skipped).toEqual({ 'sem efeito no saldo': 1, 'canceladas ou reembolsadas': 1 })
  })

  it('copes with Alipay mixing CRLF (preamble) and LF (table) in one file', () => {
    const [pre, table] = ALIPAY.split('交易时间,')
    const mixed = pre.replace(/\n/g, '\r\n') + '交易时间,' + table
    expect(parseBill(mixed).payments).toHaveLength(2)
  })

  it('decodes GB18030 bytes', () => {
    // "支出" in GB18030
    expect(decodeBill(new Uint8Array([0xd6, 0xa7, 0xb3, 0xf6]))).toBe('支出')
  })

  it('refuses a file that is not a bill', () => {
    expect(() => parseBill('a,b,c\n1,2,3')).toThrow(/Não reconheci/)
  })
})

describe('importing a bill on top of notifications and hand entries', () => {
  let db: GastosDB
  beforeEach(async () => {
    db = new GastosDB(`bills-${Math.random()}`)
    const groups = await ensureTaxonomy(db)
    await db.categories.add({ name: 'Café', groupId: groups.get('Alimentação')!, archived: 0, isTopUp: 0 })
  })

  it('adds only what neither a notification nor a hand entry already has, and stays idempotent', async () => {
    // the coffee came in by notification
    await ingestPayments(db, [{ key: 'cap:wechat:x', channel: 'wechat', amountMinor: 2_500, date: '2026-11-28T12:30:04', merchant: '瑞幸咖啡' }], 'notification')
    // the transfer was logged by hand an hour later
    await db.transactions.add({ amountMinor: -5_000, currency: 'CNY', refAmountMinor: -5_000, fxRate: 1, date: '2026-11-27T10:15:00', categoryId: 1, tags: [], source: 'manual', createdAt: '2026-11-27T10:15:00' })

    const { payments } = parseBill(WECHAT)
    const r = await ingestPayments(db, payments, 'wechat-bill', { matchCaptured: true })
    expect(r).toMatchObject({ matchedCaptured: 1, matchedManual: 1, added: 1 })
    const added = (await db.transactions.get(r.addedIds[0]))!
    expect(added).toMatchObject({ amountMinor: -3_000, merchant: '美团', item: '外卖订单', review: 1, source: 'wechat-bill' })

    const again = await ingestPayments(db, payments, 'wechat-bill', { matchCaptured: true })
    expect(again.added).toBe(0)
    expect(await db.transactions.count()).toBe(3)
  })
})
