import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { readBillFile } from './bills'
import { excelSerialToText, readXlsxRows } from './xlsx'

/** Builds a tiny .xlsx (ZIP) with the given parts, deflated like Excel/WeChat do. */
function zip(files: Record<string, string>): Uint8Array {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const nameB = Buffer.from(name)
    const data = deflateRawSync(Buffer.from(text))
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(data.length, 18)
    lh.writeUInt32LE(Buffer.byteLength(text), 22)
    lh.writeUInt16LE(nameB.length, 26)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(8, 10)
    ch.writeUInt32LE(data.length, 20)
    ch.writeUInt32LE(Buffer.byteLength(text), 24)
    ch.writeUInt16LE(nameB.length, 28)
    ch.writeUInt32LE(offset, 42)
    local.push(lh, nameB, data)
    central.push(ch, nameB)
    offset += 30 + nameB.length + data.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Object.keys(files).length, 8)
  end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...local, cd, end]))
}

const strings = ['微信支付账单明细', '交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '当前状态', '交易单号', '商户消费', 'luckin coffee', '订单付款', '支出', '支付成功', '4500000417202611286427723468', 'A &amp; B']
const s = (i: number, ref: string) => `<c r="${ref}" t="s"><v>${i}</v></c>`
const SHEET = `<?xml version="1.0"?><worksheet><sheetData>
<row r="1">${s(0, 'A1')}</row>
<row r="3">${s(1, 'A3')}${s(2, 'B3')}${s(3, 'C3')}${s(4, 'D3')}${s(5, 'E3')}${s(6, 'F3')}${s(7, 'G3')}${s(8, 'H3')}</row>
<row r="4"><c r="A4" s="1"><v>46354.620405092595</v></c>${s(9, 'B4')}${s(10, 'C4')}${s(11, 'D4')}${s(12, 'E4')}<c r="F4" s="3"><v>12.9</v></c>${s(13, 'G4')}${s(14, 'H4')}</row>
<row r="5"><c r="A5"><v>46353.5</v></c>${s(9, 'B5')}${s(15, 'C5')}${s(11, 'D5')}${s(12, 'E5')}<c r="F5"><v>100</v></c>${s(13, 'G5')}<c r="H5" t="inlineStr"><is><t>42000</t></is></c></row>
</sheetData></worksheet>`
const XLSX = zip({
  '[Content_Types].xml': '<Types/>',
  'xl/sharedStrings.xml': `<sst>${strings.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`,
  'xl/worksheets/sheet1.xml': SHEET,
})

describe('xlsx', () => {
  it('turns Excel serials into local date-times', () => {
    expect(excelSerialToText(46354.620405092595)).toBe('2026-11-28 14:53:23')
    expect(excelSerialToText(46353.5)).toBe('2026-11-27 12:00:00')
  })

  it('reads the first sheet: shared and inline strings, dates under the date header', async () => {
    const rows = await readXlsxRows(XLSX, (h) => h === '交易时间')
    expect(rows[0]).toEqual(['微信支付账单明细'])
    expect(rows[1][0]).toBe('交易时间') // empty rows are not padded in
    expect(rows[2]).toEqual(['2026-11-28 14:53:23', '商户消费', 'luckin coffee', '订单付款', '支出', '12.9', '支付成功', '4500000417202611286427723468'])
    expect(rows[3][2]).toBe('A & B')
    expect(rows[3][7]).toBe('42000')
  })

  it('reads a WeChat Pay .xlsx bill end to end', async () => {
    const r = await readBillFile('微信支付账单流水文件.xlsx', XLSX)
    expect(r.channel).toBe('wechat')
    expect(r.payments).toEqual([
      { key: 'bill:wechat:4500000417202611286427723468', channel: 'wechat', amountMinor: 1_290, date: '2026-11-28T14:53:23', merchant: 'luckin coffee', item: '订单付款' },
      { key: 'bill:wechat:42000', channel: 'wechat', amountMinor: 10_000, date: '2026-11-27T12:00:00', merchant: 'A & B', item: '订单付款' },
    ])
  })

  it('points a zipped bill to the file inside', async () => {
    await expect(readBillFile('微信支付账单.zip', XLSX)).rejects.toThrow(/senha/)
  })
})
