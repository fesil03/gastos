package io.github.fesil03.gastoscompanion

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/** Builds the `#receber=` link the Gastos PWA understands (src/capture/payload.ts, v1). */
object Links {
    const val DEFAULT_BASE = "https://fesil03.github.io/gastos/"
    /** Keep the link comfortably short for Android intents. */
    const val MAX_ITEMS = 60

    fun payloadJson(items: List<Captured>): String {
        val arr = JSONArray()
        for (c in items.take(MAX_ITEMS)) {
            val o = JSONObject()
            o.put("k", c.key)
            o.put("ch", c.channel)
            o.put("amt", c.amountFen)
            o.put("at", c.at)
            if (!c.merchant.isNullOrBlank()) o.put("m", c.merchant)
            arr.put(o)
        }
        return JSONObject().put("v", 1).put("items", arr).toString()
    }

    fun receiveUrl(base: String, items: List<Captured>): String {
        val enc = Base64.getUrlEncoder().withoutPadding().encodeToString(payloadJson(items).toByteArray(Charsets.UTF_8))
        val b = if (base.endsWith("/")) base else "$base/"
        return "${b}#receber=$enc"
    }
}
