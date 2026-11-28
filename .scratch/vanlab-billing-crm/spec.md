# VanLab billing reads the CRM, not the Order Log — spec

Status: draft 2026-11-28, waiting on Travis's approval.

Public repo: fake names only; no sheet ids, uids, emails or keys anywhere in this folder.

## Why

Travis, 2026-11-28: "CRM is now the source of truth for that stuff." VanLab kit billing (pushed 11/28, still switched off) reads each order's van, kit, ship/pickup/install and crate from the **VanLab Order Log** Google Sheet, and writes the QuickBooks invoice number back into that sheet's "GB Invoice #" column. Both must move to the CRM before go-live. Side effect: the Order Log edit-access problem found 11/28 goes away, because billing no longer touches the Order Log.

Moves the VanLab goal only indirectly: this is groundwork that lets kit billing go live.

## What the CRM already has

Collection `entity_orders/{VL-#####}` in the CRM's Firestore. The CRM owns the `fulfillment` map:

| Billing needs | CRM field |
|---|---|
| Order number | doc id `VL-<digits>` (older ids may not be zero-padded; compare the number, not the text) |
| Kit / assembly ("30-01") | `fulfillment.assembly` |
| Van number | prefix of `assembly` (`parseAssembly`), label from `entity_vans/{number}` |
| Ship / pickup / install | `fulfillment.delivery`: `ship` / `collect` / `install` / null |
| Crate needed | `fulfillment.crate`: true / false / null |
| GB invoice # | `fulfillment.gb.invoice`: string / null (the CRM screen calls it "GB invoice #") |

## How the data gets to the tracker: the Sticker Feed, extended

The tracker never reads the CRM directly. Collin has no CRM login, and the two are separate Firebase projects. The CRM already reaches the tracker through the **Sticker Feed** sheet: Entity Store's 15-minute run copies order number (B), customer (C), van (E, `"29: <label>"`) and kit (F) into its `Order Log` tab. That tab copies the Order Log's layout on purpose, and the live Apps Script already reads it (`FEED_SPREADSHEET_ID`, `readFeedOrder_`).

**Change:** the feed also fills the three columns billing needs, at the same positions and header names the real Order Log uses. The billing code that finds them by header name then works unchanged:

| Column | Row-4 header (exact) | Value |
|---|---|---|
| K | `Ship/ Collection/ Install` | `ship` / `collect` / `install`, blank when null |
| O | `Shipping Crate RQD?` | `Yes` / `No`, blank when null |
| U | `GB Invoice #` | `fulfillment.gb.invoice`, blank when null or empty |

- The run writes those three header cells (K4, O4, U4) itself, so the layout can never drift from the code.
- Only these three extra fields leave Firestore (select them by path, as today). Delivery, crate and an invoice number are not private, so the shop-floor visibility rule is unchanged. Still never email, phone, price or notes.
- The existing guards stay: an exact "Sticker Feed" title check, and never blanking the sheet on a bad read.

## Billing reads the feed

In the Apps Script, `vanlabOrder` and `vanlabSetInvoice` read the **feed** spreadsheet instead of the Order Log. Same tab name (`Order Log`), same header row 4, same column-B/E/F position guard. Nothing else changes in what `vanlabOrder` returns, so the tracker's pricing and model code is untouched.

- A blank van (E) means the kit can't be tied to a CRM van. The order then shows "not priced" with CRM wording, never a guess.
- A feed older than 2 hours (`FEED_STALE_MS`) is refused with "The CRM copy is more than 2 hours old — check Entity Store's 15-minute run." Billing must never price from stale data.

## The invoice number goes back into the CRM

The Apps Script can't write to the CRM: it is a different Firebase project, its owner-only rules need a CRM login, and a service-account key must never sit in Apps Script. So the write takes two hops:

1. **Imported OK → the Apps Script appends one row** to a new tab **`Invoiced`** in the Sticker Feed spreadsheet: `A` time (ISO), `B` order number (digits), `C` invoice number. Under the script lock it first checks:
   - the feed's U for that order already holds this number, or `Invoiced` already has the same order + number → `{ ok: true, written: false }` (already done);
   - U, or an earlier `Invoiced` row, holds a **different** number → refuse ("The CRM already shows invoice N for this order");
   - otherwise → append, flush, `{ ok: true, written: true }`.
2. **Entity Store's 15-minute run** (new step, its own flag `INTRADAY_INVOICE_SYNC`, its own try/catch) reads `Invoiced`. For each row it finds the one `entity_orders` doc whose number matches (zero or two matches → skip and count). Then, inside a Firestore transaction:
   - `gb.invoice` is null or empty → set `fulfillment.gb.invoice` to the number as a string, plus `fulfillment.updatedAt` / `updatedBy` by the same convention `scripts/import-order-log.js` uses;
   - equal → nothing;
   - different → nothing, count it as a conflict, and add one line to the vault's `Inbox\Entity Sync Alerts.md` (order number only, no names).

   Writes use field paths (`fulfillment.gb.invoice`) and never rewrite the whole map. **Trap:** `validateFulfillment` in `src/schema.js` has an older status list than the CRM rules (no `at_installer`, `canceled`), so validating the merged map would wrongly refuse real orders. Check only that `fulfillment.gb` is a map before writing.
3. The next feed write shows the number in U, so the order reads as already billed. The CRM screen shows it within 15 minutes.

The `Invoiced` rows stay as a record and are never deleted; the sync is idempotent, so re-reading old rows costs nothing. That's about one row a week.

**Double-billing guard during the 15-minute gap:** the tracker's own `sheetBilling` and `invoices` records already mark the order's sheets billed at lock time. Billing never depends on the CRM catching up.

## Tracker changes (wording only)

- Every "Order Log" message on the VanLab card and in Recent invoices says "CRM" instead. For example: "Order 1234 isn't in the CRM yet. Add it there, wait for the 15-minute copy, then click Check again." Row-state ids (`not-in-order-log`, …) keep their names, so tests and code paths don't churn.
- `written: true` now means "queued for the CRM". Recent invoices says "Invoice number sent to the CRM (shows there within 15 minutes)".
- Install-plus-crate conflict wording: "The CRM says install but also asks for a shipping crate — pick one."

## Not changing

- Prices still come from the cost sheet's Tracker prices tab.
- Sticker printing (`lookupOrder`) keeps its feed-first, Order-Log-fallback behavior.
- The Order Log sheet itself is not touched or retired here.

## Go-live (replaces go-live.md steps 3–5 of the first build)

1. Entity Store: ship tickets 01 + 02 with the new flag OFF; check one dry run; turn the feed columns on; read back K/O/U on the feed for three known orders against the CRM.
2. Live Apps Script: paste the VanLab block (now reading the feed), the three doPost lines, and a New version on the existing deployment. Never paste the whole repo file.
3. Fill `gb.invoice` in the CRM for every order already billed by hand. Set the tracker's start date to the day after the last hand-billed cut day.
4. Turn `INTRADAY_INVOICE_SYNC` on.
5. Travis switches VanLab on (Settings › Customers › VanLab Holdings), bills one real order, and checks QuickBooks → CRM within 15 minutes.

## Review

Tickets 02 and 03 touch who writes what into customer order data, so they get a **Fable** security review before go-live (global rule). Tickets 01 and 04 get an Opus review.

## Later

- Retire the Order Log fallback in sticker lookups, once Travis says the Order Log is no longer updated.
- `gb.sheets` (kit sheet count) could flow back the same way. Not asked for.
