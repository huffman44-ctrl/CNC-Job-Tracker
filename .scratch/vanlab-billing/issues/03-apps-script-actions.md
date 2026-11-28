# 03 — Apps Script: vanlabPrices, vanlabOrder, vanlabSetInvoice

Status: done 2026-11-28 (537e63b build + 537f41a Fable review fixes: header guard on positional columns B/E/F, flush inside the lock, re-read the row before writing; npm test 812/812). Go-live paste list is in ticket 06.

Spec: "How the tracker reads it (live)", "Order lookup for billing", "Imported OK", "Who can do what".

Repo copy only: `apps-script/logging-endpoint.gs` + new test file `test/logging-endpoint-vanlab.test.mjs`. Travis pastes ONLY the new functions/constants into the live script at go-live (ticket 06 checklist) — never the whole file (the live doPost differs from the repo). So: keep every addition self-contained (new functions + 3 new `if (body.action === …)` lines in doPost + new constants), and do not change any existing function's behaviour.

## Shared rules for all three actions
- Placeholder check first: `FIREBASE_API_KEY` or the sheet ID the action needs (`COST_SHEET_SPREADSHEET_ID` / `ORDER_LOG_SPREADSHEET_ID`) still starting with `PASTE` → `{ ok: false, error: 'endpoint not configured: …' }`.
- Then `verifyFirebaseIdToken(body.idToken)`; not ok → return it.
- Then `OWNER_UIDS.indexOf(auth.uid) === -1` → `{ ok: false, error: 'owner only' }` (empty OWNER_UIDS = nobody, same as billing upserts today).
- Never return the customer name, email, or any column not listed below.

## New constants
`COST_SHEET_SPREADSHEET_ID = 'PASTE_COST_SHEET_SPREADSHEET_ID'` (the real id goes only in the live script — this repo is public), `TRACKER_PRICES_TAB = 'Tracker prices'`, and the Order Log header names as constants: `'Ship/ Collection/ Install'`, `'Shipping Crate RQD?'`, `'GB Invoice #'`.

## Pure helpers (exported to tests via the vm sandbox, like the existing endpoint tests)
- `vlNorm_(s)` — header/label compare key: String, remove all whitespace, lower case. Used for every header and label match.
- `vlNumOrNull_(v)` — `typeof v === 'number' && isFinite(v)` → v, else null. An empty cell (`''`), text, a formula error string like `'#N/A'`, a boolean, a Date → null. **An empty cell must come back as `null`, never 0** (`Number('') === 0` is the trap — never call Number() on a cell). Ticket 01 also refuses 0 prices, but this is the first line of defence.
- `vlFindHeaderCol_(headerRow, name)` → 0-based column index; none → -1; the same name twice → throw `'Two columns are named "…"'`.
- `vlParseDelivery_(v)` — after vlNorm_: `ship` → 'ship'; `collect` or `collection` → 'pickup'; `install` → 'install'; anything else (blank, "Ship/Install", typos) → null.
- `vlParseCrate_(v)` — vlNorm_ `yes` → true, `no` → false, else null.
- `vlSetDecision_(cellValue, invoiceNumber)` → `'write'` when the cell is blank (`''`/null/whitespace), `'same'` when `cellText_(cell) === String(invoiceNumber)`, else `'conflict'`.
- `vlReadPrices_(values)` — from the tab's `getValues()` grid → `{ rates, vans }` in ticket 01's shape (see `js/vanlab-pricing.js` header and `.scratch/vanlab-billing/issues/01-vanlab-price-engine.md`):
  - Rates: the row whose column A label (vlNorm_) matches each of `Cutting, per sheet` → cutPerSheet, `Crate plywood, per sheet` → cratePlywoodPerSheet, `Crate plywood sheets per crate` → cratePlywoodSheets, `Re-CAM, per hour` → recamPerHour; value from column B via vlNumOrNull_. A missing label → throw `'Tracker prices: no "Re-CAM, per hour" row in column A'`. The same label twice → throw.
  - Header row: the first row whose column A is `Van number`. Columns by header name: `Van number`, `Van`, `Priced as (Sheet1 column)`, `Hardware`, `Labor, ship or pickup`, `Labor, install`, `Crate sheets`. A missing header → throw naming it.
  - Van rows: every row below the header whose Van number cell (cellText_; a number 13 becomes `'13'`) is non-blank. `vans[vanKey] = { vanKey, vanName: cellText_ or '', pricedAs: cellText_ or '', hardware, laborShip, laborInstall, crateSheets }` (numbers via vlNumOrNull_). The same van number twice → throw.
- `vlOrderFromRow_(row, cols)` → `{ orderNum, vanKey, vanRaw, assembly, delivery, crateRequired, gbInvoice }`. orderNum/vanRaw/assembly/vanKey exactly as `orderFields_` does (reuse it, then drop `customer`). `gbInvoice` = cellText_ of the GB Invoice # cell, `''` → null.

## The actions (add to doPost)
- **`vanlabPrices`** → `{ ok: true, prices }`. Opens `COST_SHEET_SPREADSHEET_ID`, tab `TRACKER_PRICES_TAB` (missing tab → `{ ok:false, error:'Tracker prices tab not found' }`), `getDataRange().getValues()`, `vlReadPrices_`. A thrown helper error → `{ ok: false, error: <its message> }`.
- **`vanlabOrder { orderNum }`** → Order Log tab (`ORDER_LOG_TAB`), header row `ORDER_LOG_HEADER_ROW` (row 4). Find the three columns by name (missing → error naming it). Order rows: same match rule as `findOrderRow_` (`normalizeOrderId`), but collect ALL matches: none → `{ ok: true, notFound: true }`; two or more → `{ ok: false, error: 'Order 1213 is on 2 rows of the Order Log' }`; one → `{ ok: true, order: vlOrderFromRow_(…) }`. Missing orderNum → `{ ok:false, error:'missing orderNum' }`. Reads the Order Log only (never the sticker feed).
- **`vanlabSetInvoice { orderNum, invoiceNumber }`** → `invoiceNumber` must be a whole number 1–999999 (number, or a string of digits), else `{ ok:false, error:'bad invoiceNumber' }`. Under `LockService.getScriptLock()` (waitLock 30000, release in finally, like upsertRowsLocked): read the Order Log as vanlabOrder does (same refusals: not found → `{ ok:false, error:'Order 1213 not found in the Order Log' }`, two rows → error), then `vlSetDecision_` on that row's GB Invoice # cell: `write` → `sheet.getRange(rowNumber, col + 1).setValue(Number(invoiceNumber))`, return `{ ok: true, written: true }`; `same` → `{ ok: true, written: false }`; `conflict` → `{ ok: false, error: 'GB Invoice # already holds 3601' }`. Exactly one cell, nothing else written, ever. rowNumber = grid index + 1 (sheet rows are 1-based; getDataRange starts at row 1 — assert that in a test with the real header-on-row-4 layout).

## Tests first — `test/logging-endpoint-vanlab.test.mjs`
Follow `test/lookup-order.test.mjs` / `test/logging-endpoint-upsert.test.mjs` (vm sandbox, source substitution for the PASTE constants and OWNER_UIDS, fake SpreadsheetApp / UrlFetchApp / LockService). Fake names only. Cover:
- helpers: header lookup with extra spaces/case, missing header, duplicate header; delivery and crate parsing (each value + junk); vlNumOrNull_ on `''`, `'125'`, `'#N/A'`, true, 0, 125.5; set decision blank / same (number cell 3627 vs '3627') / conflict.
- vanlabPrices: a grid shaped like the real tab (title row 1, note row 2, rates rows 4–7, header row 8, vans from row 9, van number 13 as a number) → exact prices object; a blank hardware cell → null (not 0); a moved label row still found; a missing label → error; placeholder constant → not configured.
- vanlabOrder: found (customer column present in the grid but absent from the result), not found, two rows, missing header, delivery/crate/gbInvoice parsed.
- vanlabSetInvoice: writes exactly one setValue on the right sheet row/column when blank; same number → written:false and no setValue; other number → error and no setValue; not found → error; bad invoiceNumber; the lock is taken and released.
- gate, for each action: no idToken, rejected token, signed-in non-owner → 'owner only', empty OWNER_UIDS → 'owner only'.
- The existing logging-endpoint tests stay green unchanged.

Commit: `feat(vanlab-billing): ticket 03 — Apps Script vanlabPrices, vanlabOrder, vanlabSetInvoice`.
