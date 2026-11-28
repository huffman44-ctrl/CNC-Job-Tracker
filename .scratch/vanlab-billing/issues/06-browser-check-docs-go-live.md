# 06 — PASTE browser check, docs, go-live checklist

Status: done 2026-11-28 (0678780 browser check + docs; the check found billed orders never left the card → fixed in the next commit). npm test 876/876; browser-check-vanlab SUITE: PASS (44 checks); browser-check-phase2 SUITE: PASS. Go-live checklist: go-live.md.

## 1. New browser check `tools/browser-check-vanlab.mjs`
A separate file (the phase-2 suite stays as it is). Copy `tools/browser-check-phase2.mjs`'s setup exactly: temp copy, BOTH configs overwritten with PASTE values before the server listens, in-process static server on port 0, Playwright chromium, `fresh()`, `ownerInit`, `uploadJob`, `cutAll`, PASS:/FAIL: lines, `SUITE: PASS|FAIL`, exit 1 on any FAIL or uncaught page error, temp dir removed at the end. Never the real config. Fake names only.

**Fake data:** make sheet files from the tracked sample like phase 2's `jobFile` (replace `Order_1195`):
- Order 9901: 3 kit sheets + 1 sheet whose file name contains `Crate` (e.g. `..._Order_9901_Crate.html`) — one job.
- Order 9902: 2 kit sheets — one job.
- Order 9903: 1 kit sheet — not in the Order Log at first.
- Plus one studio job for a fake studio customer (to show studio cards still render next to VanLab).
Upload them with the job-details step customer "Northwind Van Kits" (fake) for the VanLab jobs; cut every sheet with `cutAll` (so cut dates = today).

**Stub the endpoint in the page** (PASTE mode makes the real calls return null): replace `Endpoint.vanlabPrices` / `vanlabOrder` / `vanlabSetInvoice` with functions that record their calls on `window.__vl` and return:
- prices: ticket 01 shape with fake rates (cut 125, plywood 65, plywood sheets 3.5, re-CAM 100) and vans `'30'` (vanName "Test Van 170", hardware 425.78, laborShip 325, laborInstall 240, crateSheets 3) and `'15'` (vanName "Test Van Pass", hardware 352.05, laborShip 325, laborInstall 240, crateSheets 3).
- orders: 9901 → `{ orderNum:'9901', vanKey:'30', vanRaw:'30 Test', assembly:'30-01', delivery:'ship', crateRequired:true, gbInvoice:null }`; 9902 → vanKey '15', assembly '15-03' (hex), delivery 'install', crateRequired:false; 9903 → `{ notFound: true }` until the test flips it.
- vanlabSetInvoice → `{ ok: true, written: true }`.
Work out the expected totals in node with the real `js/vanlab-pricing.js` (require it), never by hand.

**Steps (assert each):**
1. Settings › Customers: Northwind Van Kits → price list "VanLab kits". The start date box + Save appear and the Weekly/Everything select hides. Typing a date into the box alone writes nothing (`OwnerStore.getCustomerBilling(k).vanlabStart` unchanged). Save with `0002-11-01` → refused, status says so, nothing written. Save with a real date ≤ today (e.g. 2026-01-01) → saved. Untick "Billed outside this app" if ticked.
2. Billing: the VanLab card shows Order 9901 ready with the node-computed total (3 kit sheets, ship) and a Bill button; Order 9902 ready (install, hex wording in its lines when opened); Order 9903 says it isn't in the Order Log, with Check again and no Bill. The studio customer's card still shows. Each order was looked up once (`window.__vl` counts).
3. Order 9903: flip the stub to return a real order, click Check again → it becomes ready.
4. Open 9901: untick the crate-named sheet → 4 kit sheets, total changes to the node figure; tick it back. Click Pickup → total unchanged from ship (both crate); click Install → total drops to the install figure; back to Ship. Add Re-CAM 1.5 h → total +150. Add a custom line ("Extra handles", Materials, 2 × 12.50) → +25. Remove the custom line (×) → −25.
5. Bill 9901 → the invoice screen shows the VanLab lines and total. Click Back → Billing shows 9901 with Ship + the Re-CAM extra still there (choices kept). Bill again → set a fake invoice number → Download: the invoice locks (`InvoiceStore.get(n).kind === 'vanlab'`, `vanlab.orderNum === '9901'`); the downloaded CSV contains "VanLab Holdings", "Cut Test Van 170 Kit - Order 9901", "Re-CAM", and the node total. Imported OK → the invoice is imported, `vanlabSetInvoice` was called exactly once with ('9901', n), `logWritten === true`; Order 9901 no longer shows on the card (its sheets are billed).
6. Cancel path: Bill 9902 → lock → Cancel → `vanlabSetInvoice` NOT called again; 9902 shows again as ready.
7. Collin (a fresh page with no owner switches): no Billing button, no Settings button.
8. No uncaught page errors.

Also run `node tools/browser-check-phase2.mjs` → still `SUITE: PASS`.

## 2. Docs
- `docs/file-guide.md`: check every new file has an entry (`js/vanlab-pricing.js`, `js/vanlab-billing-model.js`, `js/vanlab-card.js`, the three Apps Script actions, `tools/browser-check-vanlab.mjs`); add what's missing. CLAUDE.md file list: add `tools/browser-check-vanlab.mjs` (one line, next to the other browser checks).
- CLAUDE.md "Testing safety" step 6: one sentence that the VanLab card in a PASTE copy needs `Endpoint.vanlabPrices` / `vanlabOrder` stubbed (point at `tools/browser-check-vanlab.mjs`).
- Do not change the spec's or tickets' status lines (the main session does).

## 3. Go-live checklist (main session)
`.scratch/vanlab-billing/go-live.md` — includes the Apps Script paste list from the ticket 03 Fable review (moved there from this ticket).

## Backlog (not this build)
- **ProMaster panel kits priced from the cost sheet** (Travis 11/28: "don't forget about it").
- A "usually N kit sheets" check (needs a tab column).
- Sheet2's newer part prices.
- Recut sheets for an order already billed: today the row says "already billed" — bill them by hand with Add a line on a new order or by hand in QuickBooks.

Commit: `test(vanlab-billing): ticket 06 — VanLab browser check + docs`.
