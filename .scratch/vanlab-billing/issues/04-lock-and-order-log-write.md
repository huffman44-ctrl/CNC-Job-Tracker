# 04 — Endpoint client, VanLab lock, and the Order Log write after Imported OK

Status: done 2026-11-28 (37542e7 build + ef0d9b6 Opus review fix: a reused cancelled number never inherits kind/vanlab; npm test 839/839; browser-check-phase2 SUITE: PASS; emulator-check-phase2 SUITE: PASS against HQ master rules — no rules change).

Spec: "Lock, Imported OK, Cancel". Draft shape: ticket 02 (`VanlabBillingModel.buildDraft`). Apps Script actions: ticket 03.

Files: `js/endpoint.js`, `js/invoice-store.js`, `js/app.js` (one line: the InvoiceStore.init deps), `tools/browser-check-phase2.mjs` (the same deps line in its stub), `tools/emulator-check-phase2.mjs` (a VanLab scenario), tests. Bump `?v=` in index.html for every changed js file. **No Firestore rules change** — if anything here seems to need one, stop and report instead.

## 1. `js/endpoint.js` — three client calls (same style as `lookupOrder` / `upsertLogRows`)
- `vanlabPrices(idToken)` → not enabled: `null`; else `post({ action:'vanlabPrices', idToken })` → `data.prices`.
- `vanlabOrder(orderNum, idToken)` → not enabled: `null`; else → `data.notFound ? { notFound: true } : data.order`.
- `vanlabSetInvoice(orderNum, invoiceNumber, idToken)` → not enabled: `{ ok: true, written: false, offline: true }` (mirrors `upsertLogRows`' offline reply so `logWriteOutcome` judges it the same way: counts only in PASTE mode with no database); else `post({ action:'vanlabSetInvoice', orderNum, invoiceNumber, idToken })` → the reply.
- Server errors already throw via `post` (err.message = the script's error text).

## 2. `InvoiceStore.planLock` — `kind: 'vanlab'`
For a draft with `kind === 'vanlab'`:
- Extra draft checks (refuse `bad-draft`): `draft.vanlab` exists with a non-empty `orderNum`; `laborLineRefs` is empty; `sheetKeys` is exactly kitSheetKeys ∪ crateSheetKeys (same set, no duplicates, kit non-empty).
- Customer check: `docs.customer` must exist with `priceList === 'vanlab'`, else refuse `bad-draft` "This customer isn't set to VanLab kits (Settings › Customers)." And the reverse for every NON-vanlab draft: a customer whose `priceList === 'vanlab'` refuses a studio draft with the same kind of message ("…is set to VanLab kits — bill it from the VanLab card.").
- Skip ONLY the job-billing loop (the `for (const jk of jobKeys)` block — no jobBilling doc needed, no turnaround/material compare). Every other check stays exactly as today: number, too-big, perSheet rows, number-used, billed outside, one open invoice per customer, sheet-taken, and the per-sheet fingerprint (completedAt, cutDateOverride).
- Writes are today's: the invoice doc (draft minus fingerprint — so `kind` and `vanlab` are stored), each sheetBilling → in-progress, customerBilling.openInvoice. No jobBilling writes (laborLineRefs is empty).
- Studio drafts: byte-for-byte unchanged behaviour apart from the reverse customer check.

## 3. `gatherLock` / `gatherStored`
For a vanlab draft/invoice, read no jobBilling docs (`jobBilling: {}`): `jobKeysOf` must return [] when `kind === 'vanlab'`. planImport / planCancel / planAddPo then work unchanged (they only touch jobBilling through laborLineRefs, which is empty) — prove it with tests.

## 4. `writeBack` — the Order Log write for a vanlab invoice
After the Master Job Log upsert (unchanged), when `cur.kind === 'vanlab'`:
- Call `deps.vanlabSetInvoice(cur.vanlab.orderNum, number, token)` (same token). Judge its reply with `EP().logWriteOutcome(reply, hasDatabase())`. A thrown error → its message. A missing `deps.vanlabSetInvoice` → "The Order Log write isn't set up on this computer".
- Run it even when the Master Job Log write failed (both are idempotent; Retry runs both again).
- Fold both into the existing fields only: `logWritten = masterOk && orderLogOk`; `logError` = null when both ok, else the failing part(s) joined with " · ", each prefixed: `"Master Job Log: …"`, `"Order Log: …"`. `logWrittenAt` only when both ok. NO new invoice fields (the imported-invoice rules `hasOnly` the log flags).
- Studio invoices: exactly today's behaviour and messages (no prefix).
- Cancel: unchanged — never calls vanlabSetInvoice.

## 5. Wiring
- `js/app.js` ~3141: add `vanlabSetInvoice: Endpoint.vanlabSetInvoice` to the InvoiceStore.init deps.
- `tools/browser-check-phase2.mjs` ~95: same dep in the stub; CLAUDE.md's PASTE console snippet (Testing safety step 6): same.

## Tests first
`test/invoice-store.test.mjs` / `invoice-store-exec.test.mjs` style (fake Firestore helper in `test/helpers/fake-firestore.cjs`), fake names:
- vanlab lock with NO jobBilling docs succeeds; writes = invoice (+kind, vanlab, no fingerprint) + sheetBilling per sheet + customerBilling.openInvoice, nothing in jobBilling.
- refusals: vanlab draft without vanlab.orderNum; with laborLineRefs; sheetKeys ≠ kit ∪ crate; customer not priceList 'vanlab'; a studio draft for a 'vanlab' customer; a sheet taken since drawing; a completedAt changed since drawing; customer busy; billed outside.
- import and cancel of a vanlab invoice work with no jobBilling docs.
- writeBack: vanlab calls upsertLogRows then vanlabSetInvoice once with (orderNum, number, token); both ok → logWritten true; Order Log refusal ("GB Invoice # already holds 3601") → logWritten false, logError "Order Log: GB Invoice # already holds 3601", invoice stays imported; Master fails + Order Log ok → "Master Job Log: …"; both fail → both joined; thrown error; missing dep; offline reply with/without database; Retry calls both again. Studio writeBack messages unchanged (existing tests untouched).
- endpoint: the three calls in PASTE mode and with a stubbed fetch (see `test/endpoint-lookup.test.mjs`).
- Every existing test green unchanged.

## Emulator check (Opus/main session runs it, not the builder)
Add a VanLab scenario to `tools/emulator-check-phase2.mjs`: fake VanLab customer with `priceList:'vanlab'`, two sheets with completions and NO jobBilling; owner locks a vanlab draft → Imported OK → a second vanlab draft locks → Cancel. Assert each step succeeds against the real rules and that a non-owner (Collin's fake account) is denied the lock. The builder writes it; the main session runs it inside `firebase emulators:exec` from the HQ checkout (HQ_WORKTREE env), since that needs Java on PATH.

Commit: `feat(vanlab-billing): ticket 04 — endpoint calls, VanLab lock, Order Log write-back`.
