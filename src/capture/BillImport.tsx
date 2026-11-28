import { useState } from 'react'
import { db } from '../db/db'
import { flush } from '../sync/autopush'
import { decodeBill, parseBill } from './bills'
import { ingestPayments, type IngestReport } from './ingest'

interface Result {
  file: string
  channel: string
  report: IngestReport
  skipped: Record<string, number>
}

/** Import a WeChat Pay / Alipay bill: what isn't already here lands "a revisar". */
export function BillImport() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)

  async function onFile(f: File) {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      if (/\.(xlsx|xls|zip)$/i.test(f.name)) throw new Error('Por enquanto só .csv. Se o extrato veio em .xlsx ou .zip, mande para o Claude adicionar esse formato.')
      const { channel, payments, skipped } = parseBill(decodeBill(await f.arrayBuffer()))
      const report = await ingestPayments(db, payments, channel === 'wechat' ? 'wechat-bill' : 'alipay-bill', { matchCaptured: true })
      setResult({ file: f.name, channel: channel === 'wechat' ? 'WeChat Pay' : 'Alipay', report, skipped })
      if (report.added) void flush(db)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const skippedTotal = result ? Object.values(result.skipped).reduce((a, b) => a + b, 0) : 0

  return (
    <section className="mx-auto mb-6 flex max-w-md flex-col gap-3 px-5" data-testid="bill-import">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Importar extrato WeChat Pay / Alipay</h2>
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-sm">
        <p className="mb-3 text-xs text-slate-400">
          Extrato “用于个人对账” (.csv). O que já está aqui — lançado à mão ou capturado por notificação — não entra de novo; o resto entra como <span className="text-sky-300">a revisar</span>.
        </p>
        <label className={`block cursor-pointer rounded-xl border-2 border-dashed border-slate-700 px-4 py-5 text-center ${busy ? 'opacity-50' : ''}`}>
          {busy ? 'Importando…' : 'Escolher extrato'}
          <input
            type="file"
            accept=".csv,text/csv,.xlsx"
            className="hidden"
            disabled={busy}
            data-testid="bill-input"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void onFile(f)
              e.target.value = ''
            }}
          />
        </label>
        {error && <p className="mt-3 text-red-400">{error}</p>}
        {result && (
          <dl className="mt-3 grid grid-cols-2 gap-y-1 text-xs" data-testid="bill-report">
            <dt className="text-slate-400">{result.channel}</dt>
            <dd className="truncate text-right text-slate-500">{result.file}</dd>
            <dt className="text-slate-400">Novos (a revisar)</dt>
            <dd className="text-right tabular-nums text-sky-300">{result.report.added}</dd>
            <dt className="text-slate-400">Já lançados à mão</dt>
            <dd className="text-right tabular-nums">{result.report.matchedManual}</dd>
            <dt className="text-slate-400">Já capturados</dt>
            <dd className="text-right tabular-nums">{result.report.matchedCaptured}</dd>
            <dt className="text-slate-400">Já importados</dt>
            <dd className="text-right tabular-nums">{result.report.alreadyHad}</dd>
            {skippedTotal > 0 && (
              <>
                <dt className="text-slate-400">Fora (não são gastos)</dt>
                <dd className="text-right tabular-nums text-slate-500">
                  {skippedTotal} · {Object.entries(result.skipped).map(([k, v]) => `${v} ${k}`).join(', ')}
                </dd>
              </>
            )}
          </dl>
        )}
      </div>
    </section>
  )
}
