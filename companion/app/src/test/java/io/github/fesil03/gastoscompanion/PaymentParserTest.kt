package io.github.fesil03.gastoscompanion

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

// Notification texts below are modelled on Alipay payment notices. They are assumptions until
// checked against real ones from the phone's raw log (main screen → "Copiar tudo").
class PaymentParserTest {
    private val A = PaymentParser.ALIPAY

    @Test fun alipayForms() {
        assertEquals(Payment("alipay", 3270, "滴滴出行"), PaymentParser.parse(A, "支付宝", "向滴滴出行付款¥32.70"))
        assertEquals(Payment("alipay", 3270, "美团"), PaymentParser.parse(A, "交易提醒", "你有一笔32.70元的支出，商户：美团"))
        assertEquals(Payment("alipay", 990, null), PaymentParser.parse(A, "支付宝", "付款成功 ¥9.90"))
        assertEquals(123450L, PaymentParser.parse(A, "支付宝", "支付成功￥1,234.50")!!.amountFen)
        assertEquals("瑞幸咖啡", PaymentParser.parse(A, "支付宝", "付款成功\n付款金额¥25.00\n收款方：瑞幸咖啡")!!.merchant)
    }

    @Test fun moneyComingInIsIgnored() {
        assertNull(PaymentParser.parse(A, "支付宝", "余额宝收益到账 1.23元"))
        assertNull(PaymentParser.parse(A, "支付宝", "你收到一笔转账 ¥100.00"))
        assertNull(PaymentParser.parse(A, "支付宝", "退款到账 ¥12.00"))
    }

    @Test fun onlyAlipayIsRead() {
        assertNull(PaymentParser.parse("com.tencent.mm", "微信支付", "已支付¥18.80"))
        assertFalse(PaymentParser.isCandidate("com.tencent.mm", "微信支付", "已支付¥18.80"))
        assertNull(PaymentParser.parse("com.android.chrome", "支付宝", "付款成功 ¥9.90"))
    }

    @Test fun nonPayments() {
        assertNull(PaymentParser.parse(A, "支付宝", "你的好友给你发来了一条消息"))
        assertNull(PaymentParser.parse(A, "支付宝", "支付成功")) // no amount
        assertTrue(PaymentParser.isCandidate(A, "支付宝", "余额宝收益到账 1.23元")) // logged raw, not parsed
    }

    @Test fun amounts() {
        assertEquals(50L, PaymentParser.amountFen("¥0.5"))
        assertEquals(1200L, PaymentParser.amountFen("12元"))
        assertNull(PaymentParser.amountFen("no money here"))
    }

    @Test fun receiveLinkMatchesTheGastosFormat() {
        val c = Captured("a1-3270", "alipay", 3270, "2026-11-28T18:05:00", "滴滴出行", 0)
        val url = Links.receiveUrl("https://fesil03.github.io/gastos", listOf(c))
        assertTrue(url.startsWith("https://fesil03.github.io/gastos/#receber="))
        val json = JSONObject(String(Base64.getUrlDecoder().decode(url.substringAfter("#receber=")), Charsets.UTF_8))
        assertEquals(1, json.getInt("v"))
        val item = json.getJSONArray("items").getJSONObject(0)
        assertEquals("a1-3270", item.getString("k"))
        assertEquals("alipay", item.getString("ch"))
        assertEquals(3270, item.getInt("amt"))
        assertEquals("2026-11-28T18:05:00", item.getString("at"))
        assertEquals("滴滴出行", item.getString("m"))
        assertFalse(url.contains("=" + "=")) // no padding
    }
}
