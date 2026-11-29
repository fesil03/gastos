# Gastos · captura (Android companion)

Reads **Alipay payment notifications** on the phone (Alipay only, by choice: one source, one
format; WeChat carries chats and is not read at all), and hands them to Gastos as
entries "a revisar". It has **no internet permission**: payments reach Gastos only as a
`#receber=` link that Android opens in the Gastos app (see `src/capture/payload.ts`).

## Install
1. On the phone, open the latest release: `companion-latest` (or `companion-<branch>` to try a
   branch) on GitHub → download `gastos-captura.apk` → install (allow "install unknown apps" for
   the browser once).
2. Open **Gastos · captura** → *Permitir leitura de notificações* → turn it on.
3. Samsung: Settings → Battery → Background usage limits → *Never sleeping apps* → add it.
   Keep Alipay notifications on, including payment/transaction ones.

## Flow
Payment → notification "N gastos para enviar ao Gastos" → tap → Gastos opens, files them under
*a revisar* → open each, pick/confirm the category, add a note → **Confirmar**. Confirming a
merchant teaches Gastos its category for next time. A payment already logged by hand (same
amount, same day or within 3 h) is linked, not doubled; the same payment sent twice is imported once.

## Tuning the parser
Notification formats are not documented and change between app versions. The main screen keeps
the last 100 Alipay notifications that carry an amount, and what was read from them (*Copiar tudo*).
Parser and tests: `app/src/main/.../PaymentParser.kt`, `app/src/test/.../PaymentParserTest.kt`.

## Build
CI (`.github/workflows/companion.yml`) runs the unit tests and builds the signed APK on every push
that touches `companion/`. Locally: Android SDK + `gradle -p companion :app:assembleRelease`.
Signing: private key from repository secrets if present, otherwise the committed sideload key
(`keystore/sideload.jks`, public password) so each build installs over the previous one.
