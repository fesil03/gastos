package io.github.fesil03.gastoscompanion

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

/** One screen: permissions, what's waiting, send/resend, and the raw log for tuning the parser. */
class MainActivity : Activity() {
    private lateinit var store: PaymentStore
    private lateinit var root: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = PaymentStore(this)
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(24), dp(16), dp(24))
        }
        setContentView(ScrollView(this).apply { addView(root) })
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    private fun render() {
        root.removeAllViews()
        heading("Gastos · captura")
        note("Lê só as notificações de pagamento do WeChat Pay e do Alipay. Sem acesso à internet: os gastos vão para o Gastos por um link que você toca.")

        val listening = listenerEnabled()
        section("1. Permissão")
        note(if (listening) "✓ Lendo notificações de pagamento." else "✗ Ainda sem permissão para ler notificações.")
        if (!listening) button("Permitir leitura de notificações") { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
        note("Samsung: em Configurações → Bateria → Limites de uso em segundo plano, ponha este app em \"Apps que nunca suspendem\". E deixe ligadas as notificações do WeChat (微信支付) e do Alipay.")

        val pending = store.pending()
        section("2. Para enviar (${pending.size})")
        if (pending.isEmpty()) note("Nada esperando. Os próximos pagamentos aparecem aqui e numa notificação.")
        pending.forEach { c ->
            row("${c.at.substring(5, 16).replace('T', ' ')} · ${label(c.channel)} · ¥%.2f".format(c.amountFen / 100.0) + (c.merchant?.let { " · $it" } ?: "")) {
                store.discardPending(c.key)
                PaymentListener.notifyPending(this)
                render()
            }
        }
        if (pending.isNotEmpty()) button("Enviar ${pending.size} ao Gastos") { if (SendActivity.send(this, pending)) render() }
        val sent = store.sent()
        if (sent.isNotEmpty()) button("Reenviar os últimos ${minOf(20, sent.size)} enviados") { SendActivity.send(this, sent.takeLast(20)) }
        button("Simular um pagamento (teste, ¥0,01)") {
            store.add(Payment("wechat", 1, "TESTE"), System.currentTimeMillis())
            PaymentListener.notifyPending(this)
            render()
        }
        note("Toque num item para descartá-lo. No Gastos, o mesmo pagamento nunca entra duas vezes.")

        val raw = store.raw()
        section("3. Notificações lidas (${raw.size})")
        note("O que chegou do WeChat Pay e do Alipay e o que foi entendido. Se algum pagamento não for reconhecido, copie e cole no Claude para ajustar.")
        if (raw.isNotEmpty()) {
            button("Copiar tudo") {
                val txt = raw.joinToString("\n\n") { "[${it.at}] ${it.pkg}\nTÍTULO: ${it.title}\nTEXTO: ${it.text}\n→ ${it.parsed}" }
                getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("capturas", txt))
                Toast.makeText(this, "Copiado", Toast.LENGTH_SHORT).show()
            }
            button("Limpar") { store.clearRaw(); render() }
            raw.takeLast(15).reversed().forEach { note("${it.at.substring(5, 16).replace('T', ' ')} · ${label(PaymentParser.channelOf(it.pkg) ?: it.pkg)}\n${it.title}\n${it.text}\n→ ${it.parsed}", mono = true) }
        }

        section("Endereço do Gastos")
        val url = EditText(this).apply {
            setText(store.baseUrl)
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            textSize = 13f
        }
        root.addView(url, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        button("Salvar endereço") {
            store.baseUrl = url.text.toString()
            Toast.makeText(this, "Salvo", Toast.LENGTH_SHORT).show()
        }
    }

    private fun listenerEnabled(): Boolean =
        Settings.Secure.getString(contentResolver, "enabled_notification_listeners")?.contains(packageName) == true

    private fun label(ch: String) = when (ch) {
        "wechat" -> "WeChat"
        "alipay" -> "Alipay"
        else -> ch
    }

    private fun heading(t: String) = root.addView(TextView(this).apply { text = t; textSize = 22f; setTypeface(typeface, Typeface.BOLD) })
    private fun section(t: String) = root.addView(TextView(this).apply { text = t; textSize = 16f; setTypeface(typeface, Typeface.BOLD); setPadding(0, dp(20), 0, dp(4)) })
    private fun note(t: String, mono: Boolean = false) = root.addView(TextView(this).apply {
        text = t
        textSize = if (mono) 12f else 14f
        alpha = 0.85f
        if (mono) typeface = Typeface.MONOSPACE
        setPadding(0, dp(4), 0, dp(4))
    })
    private fun button(t: String, onClick: (View) -> Unit) = root.addView(Button(this).apply { text = t; isAllCaps = false; setOnClickListener(onClick) }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
    private fun row(t: String, onClick: (View) -> Unit) = root.addView(TextView(this).apply {
        text = t
        textSize = 15f
        setPadding(0, dp(8), 0, dp(8))
        setOnClickListener(onClick)
    })
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
}
