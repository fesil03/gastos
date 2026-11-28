package io.github.fesil03.gastoscompanion

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/**
 * Watches notifications from WeChat and Alipay only. Everything else is ignored without being read
 * further. A payment is stored on the phone and summarised in one "N gastos para enviar" notification.
 */
class PaymentListener : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val pkg = sbn.packageName ?: return
        if (PaymentParser.channelOf(pkg) == null) return
        val n = sbn.notification ?: return
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        val extras = n.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
        val text = listOfNotNull(
            extras.getCharSequence(Notification.EXTRA_BIG_TEXT),
            extras.getCharSequence(Notification.EXTRA_TEXT),
            extras.getCharSequence(Notification.EXTRA_SUB_TEXT),
            extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT),
        ).map { it.toString() }.plus(extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)?.map { it.toString() } ?: emptyList())
            .distinct().joinToString("\n")

        val store = PaymentStore(this)
        val payment = PaymentParser.parse(pkg, title, text)
        if (PaymentParser.isCandidate(pkg, title, text) || payment != null) {
            store.addRaw(RawCapture(PaymentStore.iso(sbn.postTime), pkg, title.orEmpty(), text, payment?.let { "¥%.2f %s".format(it.amountFen / 100.0, it.merchant ?: "") } ?: "ignorado"))
        }
        if (payment != null && store.add(payment, sbn.postTime, sbn.key) != null) notifyPending(this)
    }

    companion object {
        private const val CHANNEL = "pending"
        private const val NOTIF_ID = 1

        fun notifyPending(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "Gastos para enviar", NotificationManager.IMPORTANCE_DEFAULT))
            val pending = PaymentStore(ctx).pending()
            if (pending.isEmpty()) {
                nm.cancel(NOTIF_ID)
                return
            }
            val total = pending.sumOf { it.amountFen } / 100.0
            val open = PendingIntent.getActivity(ctx, 0, Intent(ctx, SendActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val n = Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(if (pending.size == 1) "1 gasto para enviar ao Gastos" else "${pending.size} gastos para enviar ao Gastos")
                .setContentText("¥%.2f · toque para abrir no Gastos".format(total))
                .setContentIntent(open)
                .setOnlyAlertOnce(true)
                .setAutoCancel(true)
                .build()
            nm.notify(NOTIF_ID, n)
        }
    }
}
