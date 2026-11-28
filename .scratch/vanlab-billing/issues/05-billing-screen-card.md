# 05 — The VanLab card on the Billing screen (look A) and the Settings switch

Status: done 2026-11-28 (f60dfea build + 37ae445 Opus review fixes: start date saved only by its Save button + SettingsValidate.vanlabStart, Back from the invoice keeps VanLab choices, stale lookups ignored; npm test 875/875; browser-check-phase2 SUITE: PASS). The VanLab screen path itself is first exercised by ticket 06.

Spec: Solution 1, "Which orders show", "The lines"; look A shown to Travis 11/28 (one row per kit order on the VanLab Holdings card, like other customer cards; click a row to see/change its lines; Bill button per row).

Display and wiring only — every figure comes from `VanlabBillingModel` (ticket 02) / `VanlabPricing` (ticket 01); the lock/import path is ticket 04's. Collin sees nothing new (Billing and Settings are owner-only already).

## New file `js/vanlab-card.js` (global `VanlabCard`, module.exports for node)
Keeps the VanLab card's screen state and builds its HTML, so billing.js only gains small hooks.

**State (per Billing visit):** `prices` (null = loading, `{ error }`, or the prices), `orders` (orderNum → lookup result as ticket 02 expects: the order | `{ notFound: true }` | `{ error }`), in-flight lookups, `choices` (orderNum → `{ delivery?, crate: { fileKey: bool }, extras: [] }`), `openOrder` (the one expanded row, or null), the open "add" form (which kind + its typed text).
- `init({ getIdToken, endpoint, onChange })` — endpoint = `Endpoint` (vanlabPrices / vanlabOrder).
- `reset()` — a fresh Billing visit: clears everything, then `loadPrices()`.
- `loadPrices()` — `endpoint.vanlabPrices(token)`; `null` back (endpoint not set up, PASTE mode) → `{ error: "The Apps Script connection isn't set up on this computer" }`; a throw → `{ error: message }`. onChange after.
- `ensureLookups(orderNums)` — for each order not in `orders` and not in flight: `endpoint.vanlabOrder(n, token)`; `null` → `{ error: "The Apps Script connection isn't set up on this computer" }`; throw → `{ error: message }`. onChange after each. Never more than one request per order per visit unless `checkAgain(n)`.
- `checkAgain(n)` — forget that order's lookup and look it up again.
- `choicesOf(n)` — what `VanlabBillingModel.build` takes.
- Mutators (each calls onChange): `toggleOpen(n)`, `setDelivery(n, d)` (ship/pickup/install only), `setCrate(n, fileKey, bool)`, `addExtra(n, extra)` (`{kind:'recam', hours}` | `{kind:'recut', sheets}` | `{kind:'custom', description, qbItem, quantity, rate}` — parsed numbers; refuse blank/NaN with a status message, let `priceOrder` refuse the rest), `removeExtra(n, index)`, `clearOrder(n)` (after a successful lock).

**Pure HTML (unit-tested in node):** `cardHtml(card, ui)` where `ui = { dataOk, openOrder, form, choices }`. Escape every value (copy the `esc` helper style from billing.js).
- Header like other customer cards: customer name; summary line e.g. "3 orders · 1 ready".
- Card-level notes instead of rows: `startMissing` → "Set the VanLab start date in Settings › Customers before billing VanLab here."; `billedOutside` → "VanLab Holdings is still set to Billed outside this app (Settings › Customers) — untick it to bill here." (rows still listed, Bill buttons disabled); `pricesError` → "Couldn't read the cost sheet — {error}." (Bill disabled); `busyInvoice` → "Finish invoice {n} first — Imported OK or Cancel." (Bill disabled).
- One row per order: ready → `Order 1213 · Sprinter 170 · ship + crate · 15 kit sheets · $3,228.28` + **Bill** (`data-act="vl-bill" data-order="1213"`); other states → `Order 1213 · ` + the row's `reason`, no Bill (a `checking` row says "Looking up order 1213…"). `lookup-failed` / `not-in-order-log` rows get **Check again** (`vl-check`). Delivery words: ship → "ship + crate", pickup → "pickup + crate", install → "install (no crate)". Clicking the row's order text toggles open (`vl-open`).
- Open row: the priced lines table (description · qty × rate · amount, from `row.lines` via `InvoiceLines.finalize(row, {})` descriptions) and total; Ship / Pickup / Install buttons (`vl-delivery`, current one marked, the `deliveryConflict` text above them when present); each sheet with a "crate sheet" checkbox (`data-act="vl-crate" data-file="…"`, checked = `crate`); extras list with × (`vl-remove`); buttons Re-CAM (hours input), Recut (sheets input), Add a line (description, item select from `VanlabPricing.QB_ITEMS`, qty, rate), each with Add / Cancel (`vl-form`, `vl-add`, `vl-form-cancel`). Shown for every row state where the order has sheets (so a delivery-unknown or not-priced row can be fixed), not for already-billed / before-start / order-conflict / checking.

## `js/billing.js` hooks (small)
- `buildVanlabModel()` — `VanlabBillingModel.build` with the same accessors `model()` passes, plus `prices: VanlabCard.prices`, `orders: VanlabCard.orders`, `choicesOf: VanlabCard.choicesOf`. Export it next to `buildModel`.
- `show()` (fresh visit, not resume) and Refresh → `VanlabCard.reset()`.
- `render()`: build the VanLab model (a throw → an error note in place of the card, studio cards unaffected); put its cards in `els.customers` with the studio cards (sorted by name together), merge its `needsAttention` into the needs list; then `VanlabCard.ensureLookups(<order numbers of rows in state checking>)`.
- `onClick`: any `data-act` starting `vl-` → `VanlabCard` handler (read the inputs of the open form from the DOM at that moment); `vl-bill` → `opts.openInvoice({ kind: 'vanlab', customerKey, orderNum })`.
- `init`: `VanlabCard.init({ getIdToken: opts.getIdToken, endpoint: Endpoint, onChange: render })`; app.js passes `getIdToken: () => Auth.getIdToken()` into BillingScreen.init (check what it passes today; add only if missing).

## `js/invoice-screen.js` — the VanLab draft
- `openNew(d)`: keep `d.kind` and `d.orderNum` in `st`.
- `computeView()` when `st.kind === 'vanlab'` (and not locked): `BillingScreen.buildVanlabModel()`; find the card (customerKey) and row (orderNum). Missing → "There is nothing to bill for this order any more."; `busyInvoice` → the finish-first error; `billedOutside` → its error; row not `ready` → its `reason`. Else view = `{ kind:'vanlab', card, row, customerName: VanlabPricing.CUSTOMER_NAME, breakdown: lines → { label: description, amount }, total: row.total, sheetCount: kit + crate sheets, lines: InvoiceLines.finalize(row, {}) }`.
- `buildDraft` for vanlab: csv with `customerName: VanlabPricing.CUSTOMER_NAME`, then `VanlabBillingModel.buildDraft({ card, row, number, invoiceDate, dueDate, dueTerm, poNumber, lines, csv })`.
- After a successful lock for a vanlab invoice: `VanlabCard.clearOrder(orderNum)`.
- Locked/existing VanLab invoices already show their stored lines/breakdown (check `fromInvoice` handles `breakdown: []` by showing the stored lines instead — VanLab drafts store `breakdown: []`, so show `inv.lines` descriptions/amounts when breakdown is empty).
- Studio path unchanged.

## `js/settings.js` — Settings › Customers
- The price list select always offers `<option value="vanlab">VanLab kits</option>` (not one of the pricing lists; don't list it twice).
- When the customer's price list is `vanlab`: show `VanLab bills start on <input type="date" data-vanlabstart=…>` (value = `customerBilling.vanlabStart`), saved with `OwnerStore.mutateCustomerBilling(... vanlabStart: value || null)` and a status line; hide the Weekly/Everything-to-date select for that customer (not used by VanLab). Hint text: "Sheets cut before this date were billed by hand and never show."

## Cache-busting
Add `<script src="js/vanlab-card.js?v=1">` (after vanlab-billing-model.js, before billing.js) and bump `?v=` of every changed js file and style.css if touched.

## Tests first
- `test/vanlab-card.test.mjs` (fake names): `cardHtml` for each card note and each row state (Bill only on ready; Check again only on lookup-failed / not-in-order-log; delivery words; escaping of a description with `<b>` and quotes); the open-row controls; the controller with a stub endpoint: loadPrices null/throw/ok, ensureLookups de-dupes and caches, checkAgain re-fetches, addExtra/removeExtra/setDelivery/setCrate feed `choicesOf`, clearOrder.
- Existing tests green unchanged; `node tools/browser-check-phase2.mjs` → SUITE: PASS (studio unchanged; the VanLab screen path itself is ticket 06's browser check).

Commit: `feat(vanlab-billing): ticket 05 — VanLab card on Billing + Settings switch`.
