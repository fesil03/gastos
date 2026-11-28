package io.github.fesil03.gastoscompanion

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

// Notification texts below are modelled on WeChat Pay / Alipay payment notices. They are
// assumptions until checked against real ones from the phone's raw log (Main screen → "Copiar tudo").
class PaymentParserTest {
    private val W = PaymentParser.WECHAT
    private val A = PaymentParser.ALIPAY

    @Test fun wechatPayReceipt() {
        val p = PaymentParser.parse(W, "微信支付", "微信支付凭证\n付款金额¥25.00\n收款方：瑞幸咖啡")!!
        assertEquals(Payment("wechat", 2500, "瑞幸咖啡"), p)
    }

    @Test fun wechatShortForms() {
        assertEquals(1880L, PaymentParser.parse(W, "微信支付", "已支付¥18.80")!!.amountFen)
        assertEquals(123450L, PaymentParser.parse(W, "微信支付", "你已成功付款￥1,234.50")!!.amountFen)
        assertEquals("美团", PaymentParser.parse(W, "微信支付", "向美团付款 ¥42.00")!!.merchant)
    }

    @Test fun wechatChatsAreNeverPayments() {
        assertNull(PaymentParser.parse(W, "张三", "我刚付款了¥50，你转我一半"))
        assertNull(PaymentParser.parse(W, "宿舍群", "[微信红包] 恭喜发财"))
        assertFalse(PaymentParser.isCandidate(W, "张三", "¥50"))
    }

    @Test fun moneyComingInIsIgnored() {
        assertNull(PaymentParser.parse(W, "微信支付", "收款到账通知 ¥50.00"))
        assertNull(PaymentParser.parse(W, "微信支付", "退款到账 ¥12.00"))
        assertNull(PaymentParser.parse(A, "支付宝", "余额宝收益到账 1.23元"))
        assertNull(PaymentParser.parse(A, "支付宝", "你收到一笔转账 ¥100.00"))
    }

    @Test fun alipayForms() {
        assertEquals(Payment("alipay", 3270, "滴滴出行"), PaymentParser.parse(A, "支付宝", "向滴滴出行付款¥32.70"))
        assertEquals(Payment("alipay", 3270, "美团"), PaymentParser.parse(A, "交易提醒", "你有一笔32.70元的支出，商户：美团"))
        assertEquals(Payment("alipay", 990, null), PaymentParser.parse(A, "支付宝", "付款成功 ¥9.90"))
    }

    @Test fun nonPaymentsAndOtherApps() {
        assertNull(PaymentParser.parse(A, "支付宝", "你的好友给你发来了一条消息"))
        assertNull(PaymentParser.parse("com.android.chrome", "微信支付", "已支付¥18.80"))
        assertNull(PaymentParser.parse(W, "微信支付", "支付成功")) // no amount
        assertTrue(PaymentParser.isCandidate(A, "支付宝", "余额宝收益到账 1.23元")) // logged raw, not parsed
    }

    @Test fun amounts() {
        assertEquals(50L, PaymentParser.amountFen("¥0.5"))
        assertEquals(1200L, PaymentParser.amountFen("12元"))
        assertNull(PaymentParser.amountFen("no money here"))
    }

    @Test fun receiveLinkMatchesTheGastosFormat() {
        val c = Captured("w1-2500", "wechat", 2500, "2026-11-28T12:30:00", "瑞幸咖啡", 0)
        val url = Links.receiveUrl("https://fesil03.github.io/gastos", listOf(c))
        assertTrue(url.startsWith("https://fesil03.github.io/gastos/#receber="))
        val json = JSONObject(String(Base64.getUrlDecoder().decode(url.substringAfter("#receber=")), Charsets.UTF_8))
        assertEquals(1, json.getInt("v"))
        val item = json.getJSONArray("items").getJSONObject(0)
        assertEquals("w1-2500", item.getString("k"))
        assertEquals("wechat", item.getString("ch"))
        assertEquals(2500, item.getInt("amt"))
        assertEquals("2026-11-28T12:30:00", item.getString("at"))
        assertEquals("瑞幸咖啡", item.getString("m"))
        assertFalse(url.contains("="  + "=")) // no padding
    }
}
