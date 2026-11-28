# 02 — VanLab card rows and the invoice draft (pure model)

Status: done 2026-11-28 (f6103ab build + 4b2a660 and the next commit, Opus review fixes: straddling orders → before-start, two-order jobs → order-conflict, shared BillingModel.jobCustomerKey, card.billedOutside; npm test 766/766). Ticket 05 must read VanlabBillingModel at call time and show card.billedOutside / startMissing.

Spec: "Which orders show (rows)", "Lock, Imported OK, Cancel" (draft shape).

Pure: no DOM, no Firestore, no endpoint calls, no clock. New file `js/vanlab-billing-model.js` (browser global `VanlabBillingModel`, `module.exports` for node), plus ONE small change in `js/billing-model.js` (below). Do not touch `js/pricing.js`, `js/vanlab-pricing.js` (except reading it), `js/billing.js`, `js/invoice-screen.js`, `js/invoice-store.js`, `index.html` script tags beyond adding this file.

## Which jobs are VanLab jobs

A job's customer key = `jobBilling.customerKey` || `customerKeyOf(jobBilling.customerName)` || `customerKeyOf(projectCustomerOf(jobKey))` (owners fill job details at upload, but a job Collin uploaded may have only `projectCustomer`). The job is a VanLab job when `customerBillingOf(thatKey).priceList === 'vanlab'`.

### Change in `BillingModel.build` (js/billing-model.js)
Today a VanLab job with no material/turnaround would land in `needsDetails`, and one with details would hit "Price list not set up" (priceListFor has no numbers for 'vanlab'). Add, at the top of the per-job loop, before the job-details check: work out the customer key as above (jb first, then projectCustomer); if that customer's `customerBillingOf(ck).priceList === 'vanlab'`, `return` (skip the job — the VanLab model owns it). Nothing else in build changes. Every existing `billing-model` / `billing-weekly` test must stay green unchanged; add a test that a vanlab job (with and without jobBilling) appears in none of `customers`, `needsDetails`, `needsAttention`.

## `VanlabBillingModel.build(input)` → the VanLab card(s)

Input = the same accessors `BillingModel.build` gets (`sheets`, `completionOf`, `sheetBillingOf`, `jobBillingOf`, `customerBillingOf`, `projectCustomerOf`, `customerKeyOf`, `jobKeyOf`, `compare`, `billingStart`, `inProgressInvoices`) plus:
- `prices` — ticket 01 shape, or `{ error: 'text' }` when the fetch failed, or `null` while loading.
- `orders` — map orderNum → the `vanlabOrder` result `{ orderNum, vanKey, vanRaw, assembly, delivery, crateRequired, gbInvoice }` | `{ notFound: true }` | `{ error: 'text' }`; a missing key = not looked up yet.
- `choicesOf(orderNum)` → `{ delivery?: 'ship'|'pickup'|'install', crate?: { [fileKey]: true|false }, extras?: [] }` (the screen's unsaved choices; may return undefined).

Returns `{ cards: [card], needsAttention: [{ jobKey, jobName, reason }] }`, one card per customer whose price list is 'vanlab' and who has anything to show (in practice one, VanLab Holdings). Card: `{ customerKey, customerName (customerBilling.name || jobBilling.customerName || projectCustomer), vanlabStart, busyInvoice (same rule as BillingModel: in-progress invoice for this customer, else customerBilling.openInvoice), pricesError, startMissing, rows: [...] }`.

- `customerBilling.vanlabStart` missing or not YYYY-MM-DD → `startMissing: true` and NO rows (so orders billed by hand never appear). Sheets whose effective cut date (`Pricing.effectiveCutDate`) is before `vanlabStart` (or before `billingStart` when set) are left out entirely.
- Sheets whose `sheetBilling.status` is `external` are left out. `in-progress` / `billed` sheets are not billable — see `already-billed` below.
- Order number per job: `VanlabPrint.extractOrderNumber(fileNames of ALL the job's sheets)`. None → needsAttention "No order number in the sheet file names"; a conflict → needsAttention "Sheet file names carry more than one order number: 1213, 1214". A row = one order number across every VanLab job carrying it.
- Row shape: `{ orderNum, jobKeys, jobNames, state, reason, sheets: [{ fileKey, jobKey, sheetLabel, cutDate, cut, crate, crateFromName }], cutCount, sheetCount, kitSheetKeys, crateSheetKeys, vanKey, vanName, delivery, deliveryFromLog, deliveryConflict, crateRequired, hex, extras, lines, total, captured }`. Sheets ordered by `compare` within each job, jobs by first sheet. `captured` = per-sheet `{ sheet, completion, cutDateOverride }` copies exactly like BillingModel's `captured.sheets` (planLock fingerprints from them).
- **Crate sheets:** `isCrateFile(fileName)` (exported) = name contains "crate", any case. `crateFromName` from that; `crate` = the caller's override for that fileKey if boolean, else `crateFromName`. `kitSheetKeys` = order sheets not crate; `crateSheetKeys` = crate ones.
- **Delivery:** `deliveryFromLog` = lookup's delivery (ship/pickup/install/null); `delivery` = choice if valid, else `deliveryFromLog`. `deliveryConflict` (text or null) when `crateRequired` disagrees with the delivery in use: install + true → "The Order Log says install but also asks for a shipping crate — pick one."; ship/pickup + false → "The Order Log says {ship|pickup} but no shipping crate — pick one." A conflict blocks Bill until the caller passes a delivery choice.
- **Hex:** true when `AssemblyLevels.decode(assembly)` has `['Hex Flooring', true]`; false otherwise (including a level it can't decode).
- **Money:** `VanlabPricing.priceOrder({ prices, vanKey, orderNum, kitSheets: kitSheetKeys.length, delivery, hex, extras })` — no arithmetic in this file. A thrown refusal → state `not-priced`, reason = the error message.

### Row states (first that applies, in this order)
1. `already-billed` — some sheet of the order is `in-progress`/`billed` in sheetBilling (reason "Order 1213 is already on invoice 3627.", invoice from sheetBilling.invoiceNumber), OR the lookup's `gbInvoice` is filled ("The Order Log shows this order on invoice 3627."). Never priced.
2. `partly-cut` — not every listed sheet is cut: "9 of 12 sheets cut."
3. `checking` — order not in `orders` yet: "Looking up order 1213…"
4. `lookup-failed` — `{ error }`: "Couldn't read the Order Log: {error}"
5. `not-in-order-log` — `{ notFound: true }`: "Order 1213 isn't in the Order Log. Add it there, then click Check again."
6. `prices-missing` — `prices` null ("Loading prices…") or `{ error }` (card `pricesError` = text; reason "Couldn't read the cost sheet: {error}")
7. `delivery-unknown` — no delivery: "The Order Log doesn't say ship, pickup or install — pick one."; or a deliveryConflict with no choice: reason = the conflict text.
8. `no-kit-sheets` — every sheet ticked crate: "Every sheet is ticked as a crate sheet — untick the kit sheets."
9. `not-priced` — priceOrder refused (its message).
10. `ready` — `lines`/`total` from priceOrder.
`lines`/`total` are null unless ready. `defaultIncluded` is not needed (one order = one invoice).

## `VanlabBillingModel.buildDraft(a)` → the invoice draft

`a = { card, row, number, invoiceDate, dueDate, dueTerm, poNumber, lines, csv }` (`lines` = `InvoiceLines.finalize(row priced, ctx)` output, `csv` built by the caller; both like the studio flow). Refuses (throws) unless `row.state === 'ready'`. Returns today's draft keys (see `BillingModel.buildDraft`) with:
- `customerKey: card.customerKey`, `customerName: VanlabPricing.CUSTOMER_NAME` (the QuickBooks customer on the CSV and the download folder), `throughDate: null`, `sheetKeys` = kit + crate keys, `laborLineRefs: []`, `breakdown: []`, `total: row.total`, `priceListName: 'vanlab'`, `settingsSnapshot: null`.
- `kind: 'vanlab'`, `vanlab: { orderNum, vanKey, vanName, delivery, hex, kitSheetKeys, crateSheetKeys, extras, prices }` (`prices` = the snapshot that priced it; deep copy).
- `perSheet[k] = { jobKey, cutAt, cutDate, operator, priced: { priceList: 'vanlab', role: 'kit'|'crate', rate: kit → prices.rates.cutPerSheet, crate → null }, row: LogRows.build(captured sheet, captured completion, logCustomer) }` where `logCustomer` = `projectCustomerOf(jobKey)` captured at build time, else card.customerName — the SAME name Collin's export routes the Master Job Log by, never "VanLab Holdings" (a different name would open a new log tab).
- `fingerprint: { sheets: { [k]: { completedAt, cutDateOverride } }, jobs: {} }` from `captured`, never a fresh read.

## Tests first — `test/vanlab-billing-model.test.mjs` (fake names, fake order numbers)
Use a fake prices object like test/vanlab-pricing.test.mjs. Cover: every row state above, in its precedence; one order across two jobs; a job with no order number / two order numbers → needsAttention; crate by name and by override (both directions); kit/crate keys; delivery default, conflict (both kinds), choice wins; hex level vs non-hex vs undecodable; vanlabStart missing → startMissing and no rows; sheet cut before vanlabStart left out; external left out; busyInvoice; job recognised by jobBilling key and by projectCustomer alone; a non-vanlab customer's job never appears here; `ready` total equals the 1213 check figure ($3,228.28: Sprinter 170, 15 kit + 1 crate-named sheet, ship); buildDraft shape (kind, vanlab, perSheet roles/rates, log customer = projectCustomer name, fingerprint from captured, refuses a non-ready row). Plus the BillingModel skip test above. Full `npm test` green.

Add `<script src="js/vanlab-billing-model.js?v=1">` to index.html after vanlab-pricing.js and before billing-model.js's consumers (load order: it needs Keys, Pricing, VanlabPrint, AssemblyLevels, LogRows, VanlabPricing). One line each in CLAUDE.md's file list and docs/file-guide.md.
