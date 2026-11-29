package io.github.fesil03.gastoscompanion

import java.math.BigDecimal
import java.math.RoundingMode

/** A payment read from a notification. Amount in fen (1/100 yuan), always positive. */
data class Payment(val channel: String, val amountFen: Long, val merchant: String?)

/**
 * Reads Alipay payment notifications — Alipay only, by choice: payments are concentrated there and
 * it carries few non-payment notifications, so there is one source and one format to get right.
 * Pure Kotlin, no Android types, so it is unit tested on the JVM. Anything that reads like money
 * coming IN (收款, 到账, 退款 …) is ignored.
 */
object PaymentParser {
    const val ALIPAY = "com.eg.android.AlipayGphone"

    private val EXPENSE = Regex("支付成功|付款成功|成功付款|已支付|支付凭证|付款凭证|消费|支出|扣款|付款|交易提醒|自动扣费")
    // "收款方 / 收款商户" names who was PAID, so it is not income.
    private val INCOME = Regex("收款(?!方|商户|人)|到账|退款|退回|转入|收益|已收|收到|返现")

    private val AMOUNT_SYMBOL = Regex("[¥￥]\\s*([0-9]{1,6}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)")
    private val AMOUNT_YUAN = Regex("([0-9]{1,6}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)\\s*元")

    private val MERCHANT = listOf(
        Regex("(?:商户名称|商户|收款方|收款商户|对方)[:：]\\s*([^\\n\\r,，。;；]{1,40})"),
        Regex("付款给\\s*([^\\n\\r,，。;；¥￥]{1,30})"),
        Regex("向\\s*([^\\n\\r,，。;；¥￥]{1,30}?)\\s*(?:付款|支付)"),
        Regex("在\\s*([^\\n\\r,，。;；¥￥]{1,30}?)\\s*(?:消费|付款|支付)"),
        Regex("「([^」]{1,30})」"),
    )

    fun channelOf(pkg: String): String? = if (pkg == ALIPAY) "alipay" else null

    /** Worth keeping in the raw log (for tuning the parser): any Alipay notification with an amount. */
    fun isCandidate(pkg: String, title: String?, text: String?): Boolean {
        if (channelOf(pkg) == null) return false
        val all = "${title.orEmpty()}\n${text.orEmpty()}"
        return AMOUNT_SYMBOL.containsMatchIn(all) || AMOUNT_YUAN.containsMatchIn(all)
    }

    fun parse(pkg: String, title: String?, text: String?): Payment? {
        val ch = channelOf(pkg) ?: return null
        val all = "${title.orEmpty()}\n${text.orEmpty()}"
        if (INCOME.containsMatchIn(all)) return null
        if (!EXPENSE.containsMatchIn(all)) return null
        val amount = amountFen(all) ?: return null
        if (amount <= 0) return null
        return Payment(ch, amount, merchant(all))
    }

    fun amountFen(s: String): Long? {
        val m = AMOUNT_SYMBOL.find(s) ?: AMOUNT_YUAN.find(s) ?: return null
        return try {
            BigDecimal(m.groupValues[1].replace(",", "")).movePointRight(2).setScale(0, RoundingMode.HALF_UP).longValueExact()
        } catch (e: ArithmeticException) {
            null
        } catch (e: NumberFormatException) {
            null
        }
    }

    fun merchant(s: String): String? {
        for (re in MERCHANT) {
            val v = re.find(s)?.groupValues?.get(1)?.trim()?.trimEnd('。', '.', '，', ',')
            if (!v.isNullOrBlank() && !v.contains("支付宝")) return v
        }
        return null
    }
}
