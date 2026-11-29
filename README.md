# Gastos

Local-first personal expense tracker. Vite + React + TypeScript, Dexie (IndexedDB), Tailwind, vite-plugin-pwa. No backend, no CDN, no web fonts, no analytics — everything ships in `dist/` and works offline on a mainland-China network.

## Run

```
npm install
npm run dev        # http://localhost:5173
npm test           # vitest: unit tests incl. acceptance against the real export
                   # (fixtures/*.csv is personal data and not committed — those suites skip without it)
npm run build      # tsc -b && vite build → dist/  (root-path build)
npm run build:pages   # same, for GitHub Pages at /gastos/
npm run smoke:pages   # headless-Chromium end-to-end run of the /gastos/ build, all six phases
                      # (CHROMIUM_PATH=… to use a specific binary, else: npx playwright install chromium)
```

## Deploy — GitHub Pages

The live app is the `gh-pages` branch, served at `https://<user>.github.io/gastos/`.

**Automatic:** `.github/workflows/ci.yml` runs `npm ci`, `npm test` and `npm run build:pages` on every push.
A push to `main` that passes all of them commits the new build to `gh-pages` (one commit per deploy).
Nothing deploys if anything fails. Work happens on a branch; merging to `main` is the release.

**Manual** (same result, e.g. from the laptop):

```
npm run build:pages
git worktree add ../gastos-pages gh-pages   # once
rm -rf ../gastos-pages/* && cp -r dist/* ../gastos-pages/ && touch ../gastos-pages/.nojekyll
(cd ../gastos-pages && git add -A && git commit -m "deploy" && git push)
```

**Rollback points.** Before a release, keep a ref to what's live: a tag (`git tag live-$(date +%F) gh-pages && git push --tags`)
or a `backup/…` branch. To roll back the live site, revert the last deploy commit on `gh-pages`
(`git revert --no-edit HEAD && git push` in a `gh-pages` checkout); the phone picks it up on the next open. No data
is affected either way — it lives in IndexedDB on the device, never in this repo.

`dist/` is otherwise a plain static site (Cloudflare Pages / Vercel work too: build `npm run build`, output `dist`).

On the phone: open the URL in Safari → Share → *Add to Home Screen*. Always open from the icon; that is what keeps IndexedDB persistent and the offline shell active. Settings → App shows install / offline / persistence status. The app itself never talks to the network after install — all data is in IndexedDB on the device; the URL only matters for installing and updating.

## Status — phases 1–6 done (spec v1)

| Phase | What's there |
|---|---|
| 1 | Dexie schema v2 (v1 → v2 upgrade in place) · 3-tier taxonomy seed with `isTopUp` (Cantina) · Wallet CSV importer with sha256 dedupe, collision review, idempotent re-import · seeds the declared untracked period Jan–Apr 2025 once · import screen (under Ajustes). Payment method is not stored (spec §2). |
| 2 | Entry screen: keypad open on launch, 8 chips ranked by 90-day frequency (all-time backfill), tap-to-save, long-press = repeat last amount, Hoje/Ontem toggle, "mais…" drawer (note, tags, currency + rate, custom date, income), undo toast, "today so far" strip |
| 3 | List: search (accent-insensitive; notes, items, category names), period chips + month pager, category & tag filters, day grouping with totals, top-up label on rows, edit sheet (every field), delete with undo |
| 4 | Insights: hero total, 7/30/90-day daily averages (untracked days out of the denominator), monthly columns — incomplete months hollow, declared-untracked months drawn as gaps and never averaged — group donut, ranked category bars (top-ups labelled), hour×weekday heatmap and small-ticket leakage / median ticket **without top-ups**, streak, category drift; **Cobertura** panel with one-tap "não estava registrando" that turns a suspected lapse (or a run of them) into a declared period; **Conferência de saldo** (§8.1): capture rate from two balance checks, silent otherwise, "receita não registrada" instead of >100% |
| 5 | Export: Markdown bundle (schema note names top-up categories and separates *untracked* from *incomplete* months · monthly rollup with 3-state coverage · category rollup · compact CSV) with range presets, copy / share / download; full CSV; JSON backup v2 (+ untracked periods, balance checks; reads v1 backups); restore (merge or replace) |
| 6 | PWA: manifest + icons, service worker (precache, prompt-to-update banner), install prompt (Android) / iOS hint, `navigator.storage.persist()`, base-path aware build for GitHub Pages, verified in airplane mode by the smoke test |

Acceptance (spec §6) verified against `fixtures/gastos_report_2026-05-02_203027.csv`: 1,617 rows imported, 41 categories (Cantina flagged top-up, 145 rows / 15,313.30), 9 groups, 2 income rows, 15 BRL rows, expense total −9,523,734 minor (= 95,237.34 nominal), re-import imports 0 / skips 1,617, untracked period seeded exactly once.

One thing the data showed that the spec didn't mention: the export has **9 rows in May 2023 and then nothing until January 2024**. Those seven months surface as a suspected lapse in Cobertura — one tap declares them if that was deliberate.

Two places where the data disagreed with the spec text: the export has **41** distinct categories (spec said 44), and Wallet's reference currency was already **CNY** in this export (every CNY row has `ref == amount`; BRL rows carry `fxRate ≈ 1.459`), so `refCurrency = CNY` needs no reconversion of history.

## Layout

```
src/db/          types · Dexie schema (v1→v2 upgrade) · taxonomy seed (colours validated for the dark surface) · live-query hooks · mutations (incl. untracked periods, balance checks)
src/import/      Wallet CSV primitives (PapaParse, string-arithmetic money, naive local dates, sha256) · importer
src/entry/       keypad · category chips (long-press) · picker · "mais" drawer · 90-day ranking · EntryScreen
src/list/        filter/group (pure) · ListScreen · EditSheet
src/insights/    engine (pure, tested: coverage flavours, top-up exclusions, capture rate) · projection + budget (pure, tested) · MonthPanel · charts (hand-rolled SVG) · CoveragePanel · BalancePanel · InsightsScreen
src/export/      bundle (Markdown/CSV) · backup (JSON, restore merge/replace) · deliver (share/download/copy) · ExportScreen
src/settings/    SettingsScreen (ref currency, sync, untracked periods, PWA status, import)
src/sync/        github (Contents API client) · snapshot (push/pull + the shrink guard) · autopush (debounced writer)
src/pwa.ts       service-worker update, install prompt, storage persistence
src/lib/         money (minor units ↔ display) · dates (naive local ISO)
scripts/smoke.mjs  Playwright end-to-end (import → entry → list → insights → export → offline)
fixtures/        the real Wallet export — your data; git-ignored, lives only on your machine
```

## Invariants (spec §5)

- Money is signed integers in minor units; parsing and formatting are string-based, floats never touch a stored amount.
- Dates are local naive ISO strings (`2026-05-02T20:21:39`); no `Date` in the storage path, never `toISOString()`.
- Transactions join to categories by `categoryId`; renaming or regrouping a category never touches transaction rows.
- `refCurrency` lives in settings (default `CNY`). Each transaction stores `fxRate` at entry; totals use `refAmountMinor`.

## Dedupe

`externalHash = sha256(date|amountMinor|currency|category)`. For a hash with *m* copies in the DB and *k* in the file: copies 1..*m* are skipped, the next is imported, further copies are held as *collisions* for review. Accepting collisions imports them; running the same file again afterwards is still a no-op.

## Sincronização (um sentido só)

Entries are made on the phone, so the phone is the only writer. It pushes a full JSON snapshot to
a **private** GitHub repo; every other device pulls that snapshot and replaces its local database
with it. There is no merge and no conflict resolution, because with a single writer there is
nothing to merge — which is why this needs no global ids, no `updatedAt` and no tombstones.

The cost, stated plainly: **a change made on a device that only pulls is lost at the next pull.**
That is the trade accepted in exchange for the whole feature being ~300 lines instead of a
distributed-systems problem. If entries ever start happening on two devices, this design has to be
replaced rather than extended.

Two asymmetries keep it safe:

- **Sending is automatic, fetching is manual.** A push can only add a version to the repo, so it
  runs on a 20-second debounce after any change (and on app open, on going online, and when the
  app is backgrounded). A pull destroys local data, so it always asks first.
- **A push that would shrink the snapshot is refused.** If the repo holds more transactions than
  this device, the push stops and explains — this is the laptop-clobbers-phone accident, and it is
  the one failure mode that would silently lose real data. Overriding it takes a second, explicit tap.

Setup: create a private repo, then a **fine-grained** PAT limited to that one repo with
`Contents: read and write`. Ajustes → Sincronização. The token is stored in IndexedDB on the
device in plain text, like any app that keeps a session — scope it narrowly and revoke it if the
device is lost. The snapshot itself is not encrypted; it relies on the repo being private.

## Coverage & top-ups (spec §3, §8)

- A month wholly inside a declared untracked period is `untracked`: drawn as a dotted gap, never a zero, never in any mean or baseline. Rolling daily averages divide by tracked days only.
- Otherwise a month is `incomplete` when its expense count is below 40% of the median of the trailing six baseline months; a partially untracked month is judged against a threshold scaled by its tracked-day share and stays out of the baseline.
- Top-up categories (`isTopUp`) stay in every spend total and every breakdown, and are removed only from the heatmap, small-ticket leakage and median/mean ticket.

## Projeção do mês e orçamento

Insights opens with **Este mês**: spent so far, where the month is heading, and — once a monthly
budget is set — what that means per day. The entry screen shows one line of it under today's
entries. Logic lives in `src/insights/projection.ts` (pure, tested in `projection.test.ts`).

- **Two projections.** *Pace* is this month alone: spent so far plus the everyday daily rate carried
  over the days left. *Trend* (the headline when there's history) blends that rate with the last
  three fully tracked months' — weighted `elapsed / (elapsed + 7)` toward this month — and adds the
  large spends a typical (median) month still has ahead, so one exceptional purchase in the history
  doesn't leak into every month after it.
- **One-offs aren't multiplied out.** Any ticket at or above the 95th percentile of the last six
  months' tickets (floor 400) counts once. Rent on the 1st doesn't become 30× rent.
- **Top-ups are everyday spend.** A card load is a lump on its day, but loads come back every few
  days, so the daily rate carries them — they're never reserved as a "large spend still to come".
- **Time away isn't zero spending.** A run of 5+ days with no entry at all, closed by a later entry,
  leaves the day counts like a declared untracked period (projection only; coverage still follows
  declared periods). A trip no longer drags the daily rate down. No lookahead: a run still open
  today counts as ordinary days.
- **Backtest it yourself.** `npx tsx scripts/backtest-projection.ts <export.md> [start:end …]` runs
  the trend projection on every past month, every day, against a "paste into Claude" export
  (kept outside the repo), and prints the error by part of the month.
- **The band is earned.** The trend projection is re-run on each of the last six tracked months as
  of the same day of the month and compared with how they really ended; the median miss is the ±.
  Fewer than three such months → no band.
- **Coverage rules carry over.** Declared untracked days leave both the elapsed and remaining day
  counts; incomplete or partly untracked months never serve as history.
- **Budget.** One amount per month in the reference currency (setting `monthlyBudget`, stored with
  its currency so a currency switch can't silently re-denominate it). Guidance: status against the
  projection, and a daily allowance for everyday spending = (budget − spent before today − large
  spends still expected) ÷ days left including today. Suggested starting value: the median of the
  last six tracked months. The setting travels with the sync snapshot.

## Captura automática (WeChat Pay / Alipay)

Two ways in, both landing as entries **a revisar** (`review = 1`, counted in every total):

- **Companion app** (`companion/`, Android): reads payment notifications on the phone and opens
  `#receber=<base64url JSON>` (`src/capture/payload.ts`). No network involved.
- **Bill import** (Ajustes → *Importar extrato*): the "用于个人对账" export — WeChat's .xlsx (read
  by `src/capture/xlsx.ts`, no dependency) or a CSV (UTF-8 WeChat, GB18030 Alipay with mixed
  newlines); only completed spending (`收/支 = 支出`), partial refunds netted.

Dedupe (`src/capture/ingest.ts`): the same key is imported once; a payment with the same amount
as a hand-logged entry on the same day (or within 3 h across midnight) is linked to it, not
added; a bill row also recognises what a notification already brought in. New entries go to the
archived **A classificar** placeholder or to the category learned for the merchant. Confirming an
entry in the edit sheet clears the flag and teaches merchant → category (setting `merchantRules`).

## Category migrations

Categories live in the phone's IndexedDB, so changing them for an existing install takes a migration:
`src/db/migrations.ts` → `TAXONOMY_MIGRATIONS`, run once per database on app open (settings `taxonomyVersion`),
with sync change-tracking off so the push on open carries the result.

- **Rename**: changes the name only; transactions join by `categoryId`, so no row is touched. The old name goes
  into `aliases`, which the Wallet importer and the backup *merge* restore both honour — an old name never comes back.
- **Merge**: only when explicitly chosen. Moves the rows, logs their ids under settings `taxonomyLog` (reversible),
  deletes the emptied category, adds its names to the survivor's aliases.
- **Archive**: hidden from the entry picker and chips; history and Insights unchanged; still selectable in the List filter.
- **Add**: skipped if a category with an equivalent name already exists.
- **Never put entry data (dates, amounts, notes) in a migration** — the repo is public. Describe the set with a rule.

v1 (Oct 2026): Saúde renamed by *what* was bought — Higiene & skincare (creme, sabonete, desodorante, retinol),
Massagem & salão (massagem, cabelo, spa), Médico & exames, Farmácia; the two gift categories merged into
Presentes & doações (Vida & Lazer); Fora de Casa and Lojinhas archived (replaced in Jul 2025); Bike added to Transporte.
v2 (Oct 2026): every 2026 Farmácia entry that existed when Felipe confirmed it was skincare (25 Oct, 21:39) moves to
Higiene & skincare — a **move rule** (category + date window + created-before cut-off), so later entries are never
swept along and no entry data lives in this public repo. Moved ids are logged like a merge.

## Not in v1 (spec §7, phase 7)

Per-category budgets, recurring engine, receipt photos, bank sync, multi-user, cloud accounts, payment method. Tag/category management UI beyond inline create (rename / archive / regroup / toggle top-up) and structured-note editing are the natural phase-7 items.
