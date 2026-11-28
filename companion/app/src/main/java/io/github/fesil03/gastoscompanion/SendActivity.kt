package io.github.fesil03.gastoscompanion

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast

/** Hands the pending batch to Gastos as a link, marks it sent, and gets out of the way. */
class SendActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        send(this, PaymentStore(this).pending())
        finish()
    }

    companion object {
        fun send(activity: Activity, items: List<Captured>): Boolean {
            if (items.isEmpty()) {
                Toast.makeText(activity, "Nada para enviar", Toast.LENGTH_SHORT).show()
                return false
            }
            val store = PaymentStore(activity)
            val batch = items.take(Links.MAX_ITEMS)
            val url = Links.receiveUrl(store.baseUrl, batch)
            return try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                store.markSent(batch)
                PaymentListener.notifyPending(activity)
                true
            } catch (e: ActivityNotFoundException) {
                Toast.makeText(activity, "Nenhum navegador para abrir o Gastos", Toast.LENGTH_LONG).show()
                false
            }
        }
    }
}
