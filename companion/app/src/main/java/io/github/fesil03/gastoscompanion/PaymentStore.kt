package io.github.fesil03.gastoscompanion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** A captured payment waiting to be (or already) handed to Gastos. */
data class Captured(val key: String, val channel: String, val amountFen: Long, val at: String, val merchant: String?, val postedAt: Long, val notifKey: String = "") {
    fun toJson(): JSONObject = JSONObject().put("key", key).put("ch", channel).put("amt", amountFen).put("at", at).put("m", merchant ?: "").put("t", postedAt).put("nk", notifKey)

    companion object {
        fun fromJson(o: JSONObject) = Captured(
            o.getString("key"), o.getString("ch"), o.getLong("amt"), o.getString("at"),
            o.optString("m").ifBlank { null }, o.optLong("t"), o.optString("nk"),
        )
    }
}

/** A raw notification kept for tuning the parser: what came in, and what we made of it. */
data class RawCapture(val at: String, val pkg: String, val title: String, val text: String, val parsed: String)

/** Tiny on-device store (SharedPreferences + JSON). Nothing here ever leaves the phone by itself. */
class PaymentStore(context: Context) {
    private val prefs = context.getSharedPreferences("gastos-companion", Context.MODE_PRIVATE)

    var baseUrl: String
        get() = prefs.getString("baseUrl", Links.DEFAULT_BASE) ?: Links.DEFAULT_BASE
        set(v) = prefs.edit().putString("baseUrl", v.trim()).apply()

    fun pending(): List<Captured> = read("pending").map(Captured::fromJson)
    fun sent(): List<Captured> = read("sent").map(Captured::fromJson)
    fun raw(): List<RawCapture> = read("raw").map { RawCapture(it.getString("at"), it.getString("pkg"), it.getString("title"), it.getString("text"), it.getString("parsed")) }

    /**
     * Adds a payment unless it is the same one again: the same notification updated (same key and
     * amount), or the same channel + amount within 30 seconds (one payment, two notifications).
     */
    @Synchronized
    fun add(p: Payment, postedAt: Long, notifKey: String = ""): Captured? {
        val seen = (pending() + sent()).any {
            it.channel == p.channel && it.amountFen == p.amountFen &&
                ((notifKey.isNotEmpty() && it.notifKey == notifKey) || kotlin.math.abs(it.postedAt - postedAt) < 30_000)
        }
        if (seen) return null
        val c = Captured("${p.channel.first()}$postedAt-${p.amountFen}", p.channel, p.amountFen, iso(postedAt), p.merchant, postedAt, notifKey)
        write("pending", pending() + c)
        return c
    }

    /** The batch was handed to Gastos: keep it as "sent" (last 100) so it can be resent. */
    @Synchronized
    fun markSent(items: List<Captured>) {
        val keys = items.map { it.key }.toSet()
        write("pending", pending().filterNot { it.key in keys })
        write("sent", (sent().filterNot { it.key in keys } + items).takeLast(100))
    }

    @Synchronized
    fun discardPending(key: String) = write("pending", pending().filterNot { it.key == key })

    @Synchronized
    fun addRaw(r: RawCapture) {
        val arr = read("raw").toMutableList()
        arr.add(JSONObject().put("at", r.at).put("pkg", r.pkg).put("title", r.title).put("text", r.text).put("parsed", r.parsed))
        prefs.edit().putString("raw", JSONArray(arr.takeLast(100)).toString()).apply()
    }

    fun clearRaw() = prefs.edit().remove("raw").apply()

    private fun read(key: String): List<JSONObject> {
        val arr = JSONArray(prefs.getString(key, "[]"))
        return (0 until arr.length()).map { arr.getJSONObject(it) }
    }

    private fun write(key: String, items: List<Captured>) {
        prefs.edit().putString(key, JSONArray(items.map { it.toJson() }).toString()).apply()
    }

    companion object {
        fun iso(ms: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).format(Date(ms))
    }
}
