# VanLab billing — one QuickBooks invoice per kit order, from the Billing screen

Status: approved by Travis 2026-11-28; all six tickets done; final whole-branch Fable review 2026-11-28 = GO (fixes in). Next: go-live.md with Travis.

Date: 2026-11-28. From the 11/28 design sessions with Travis (hand-off note + this session). Branch `claude/vanlab-billing-d3b744`. Touches money and adds Apps Script actions that read and write a Google Sheet with customer data, so: spec, then tickets, then a per-ticket Opus review, with a Fable review for the Apps Script ticket and a final whole-branch Fable review before go-live (ask Travis first).

## Problem Statement

Golden Boys cuts VanLab's kits and bills VanLab through QuickBooks (customer **VanLab Holdings**). Every invoice is typed by hand from Travis's cost sheet: kit sheets × $125, crate cut + crate plywood, a hardware price per van, a labor price per van. VanLab is set to "billed outside this app", so the Billing screen ignores it. Typing is slow, the van prices get rounded differently each time, and the GB invoice number has to be copied into the VanLab Order Log by hand.

## Solution

1. VanLab Holdings gets its own card on the Billing screen, **look A**: one row per kit order with its total and a **Bill** button, like the other customer cards. Clicking a row opens its lines.
2. Prices are read **live** from the **Tracker prices** tab of Travis's cost sheet "Kit process and costs" every time a VanLab bill is drawn. The sheet is the only place VanLab prices live; the tracker keeps no copy in Settings. Each invoice stores the prices it was billed at, so a later price change never alters an old bill.
3. What the kit is (van, kit level) and how it leaves (ship, pickup or install) come from the **VanLab Order Log**. Ship and pickup get a new crate; install gets the reusable install crate, so no crate cut, no crate plywood and the lower install labor.
4. Kit sheet count = the sheets Collin actually cut on that order. Sheets with "crate" in the file name are the crate and are not counted as kit sheets.
5. Bill → the same invoice screen as today: number box (Travis checks the number in QuickBooks), lock, download the QuickBooks file, Imported OK or Cancel.
6. On Imported OK the tracker writes the invoice number into that order's empty **GB Invoice #** cell in the Order Log, and writes the Master Job Log rows as it does for every customer.

## User Stories

1. As Travis, I want each finished kit order listed with its total, so that I bill it with one click instead of typing an invoice.
2. As Travis, I want the hardware and labor prices to come from my cost sheet, so that I change a price in one place and the next bill uses it.
3. As Travis, I want the crate charged only on ship and pickup orders, so that install orders never get a crate they don't need.
4. As Travis, I want the kit sheet count to be what Collin cut, so that a kit with extra (hex floor) sheets is billed for them.
5. As Travis, I want to change ship, pickup or install on the row, so that a wrong Order Log entry doesn't block a bill.
6. As Travis, I want to add re-CAM hours, recut sheets or any other line to an order, so that unusual work goes on the same invoice.
7. As Travis, I want the order's invoice number filled into the Order Log for me, so that Eva and I stop copying it by hand.
8. As Travis, I want an order the Order Log already shows as billed to refuse to bill again, so that an old order is never billed twice.
9. As Eva (once she has Billing), I want the same card to make the same bills, so that VanLab billing doesn't depend on Travis remembering prices.
10. As Collin, I want nothing on my screens to change.

## Implementation Decisions

### The cost sheet tab (already added 11/28, Travis's OK)

"Kit process and costs" (id: only in the live script and the vault, never in this public repo), tab **Tracker prices**:
- B4 Cutting, per sheet ($125) · B5 Crate plywood, per sheet ($65) · B6 Crate plywood sheets per crate (3.5).
- B7 Re-CAM, per hour ($100) — added 11/28 at approval.
- Header row 8; one row per Order Log van number from row 9: A van number (text) · B van name · C priced as (a Kit costs kit name, dropdown; the header text stays exactly "Priced as (Sheet1 column)" because the Apps Script reads it) · D Kit costs column number · E hardware · F labor, ship or pickup · G crate build and truck loading · H labor, install · I crate sheets. Since 2026-11-28, E–H are looked up in the **Kit costs** tab by row label ("Hardware total", "Labor, ship or pickup", "Crate build and truck loading", "Labor, install"); Sheet1 and Sheet2 are hidden and no longer feed billing.
- Exact sheet values are billed, not the rounded numbers on old invoices (Transit hardware $352.05, not $354).
- A van with a blank C, a blank E, or a blank F/H is **not priced**: its row says so and won't bill ("Van 37 has no labor in your cost sheet"). Today (11/28): vans 40, 44 and the SUV are blank; Chevy 155 (van 37) and Transit Connect (van 42) have hardware but no labor.

### How the tracker reads it (live)

- New Apps Script action **`vanlabPrices`** returns the tab as data: the three (four with B7) rates and one entry per van row `{ vanKey, vanName, pricedAs, hardware, laborShip, laborInstall, crateSheets }`. It reads by the header names on row 8 and the labels in A4:A7, not fixed cells, so moving a column doesn't silently shift prices. Numbers come back as numbers; a blank stays blank (never 0).
- Read once when the Billing screen opens (and on Refresh). If it fails, the VanLab card shows the error and no Bill buttons; other customers are unaffected.
- The cost sheet ID lives only in the live script (like the Order Log ID), never in this public repo.

### Which orders show (rows)

- VanLab Holdings' `customerBilling.priceList` = `'vanlab'` (Settings › Customers price list select gains **VanLab kits**). That one switch routes the customer to the VanLab card; every other customer is untouched. `billedOutsideApp` is turned off by Travis at go-live.
- New `customerBilling.vanlabStart` (YYYY-MM-DD): VanLab sheets cut before it never show. Set to go-live day so orders already billed by hand (1210, 1211, 12008, 1213, 12014) stay out. Owners already write any `customerBilling` field — no rules change.
- A row = one **order number**: the unbilled cut sheets of every VanLab job whose sheet file names carry that one order number (`VanlabPrint.extractOrderNumber`, as the print bar does). A VanLab job with no order number, or two, goes under "Needs attention" with that reason.
- A row bills only when **every sheet of the order is cut**; otherwise it shows "9 of 12 sheets cut" and no Bill button. One invoice per order, never part of one.
- **Crate sheets:** a file name containing "crate" (any case) is a crate sheet. Each sheet on the opened row has a "crate sheet" tick, pre-ticked from the name, so older crate files without the word can be ticked by hand. Ticks are kept on the screen until Bill (not saved before); crate sheets are locked onto the invoice so they turn billed, but the crate charge is the fixed crate line, never a count of those sheets.
- **Order lookup for billing:** new Apps Script action **`vanlabOrder`** (owners only) returns `{ orderNum, vanKey, vanRaw, assembly, delivery, crateRequired, gbInvoice }` from the Order Log row, columns found by their header names on row 4 ("Ship/ Collection/ Install", "Shipping Crate RQD?", "GB Invoice #"). `delivery`: Ship → `ship`, Collect/Collection → `pickup`, Install → `install`, anything else → `null` (row asks).
- **Not in the Order Log:** the row says "Order 1213 isn't in the Order Log. Add it there, then click Check again." and won't bill (Travis 11/28: every order will be in the Order Log from now on). No hand-picked van.
- **Already billed:** if the Order Log's GB Invoice # is filled in, the row says "The Order Log shows this order on invoice 3627" and won't bill.
- **Ship / Pickup / Install** buttons on the opened row, defaulted from the Order Log. If "Shipping Crate RQD?" disagrees with the default (Install + Yes, or Ship + No), the row shows the disagreement and Travis picks. A change is kept on the screen until Bill and stored on the invoice.

### The lines (QuickBooks wording copied from invoices 3627 and 3628)

All lines Taxable N, quantity × rate in the CSV (the CSV already carries both).

| Line | When | Item | Qty × rate |
|---|---|---|---|
| `Cut {van name} Kit - Order {n}`, plus ` (incl. hex floor)` when the kit level is a hex level (03, 04, 09, 10, 13, 14) | always | CNC Router Work | kit sheets × B4 |
| `Cut {van name} Crate` | ship, pickup | CNC Router Work | crate sheets (col I) × B4 |
| `Plywood For Crate` | ship, pickup | Materials | B6 × B5 |
| `Hardware = Screws, Hinges, Battens, Etc` | always | Materials | 1 × hardware |
| `Sanding, Packaging, Crate build, Crate feet` | ship, pickup | Labor | 1 × labor, ship |
| `Sanding, Packaging` | install | Labor | 1 × labor, install |
| `Re-CAM` (quick pick) | added | Digital Design | hours × B7 |
| `Recut` (quick pick) | added | CNC Router Work | sheets × B4 |
| Add a line: Travis types description, picks item (CNC Router Work / Materials / Labor / Digital Design), qty, rate | added | chosen | qty × rate |

`{van name}` = the tab's column B. Customer on the CSV = **VanLab Holdings** (QuickBooks customer id 14; a duplicate "VanLab Holdings, Inc." exists — never use it), a constant in the VanLab file. No $5 rounding, no cut minimum, no weekend or rush charge: those are studio rules.

Check figures (tests): order 1213 (Sprinter 170, 15 kit sheets, ship) = 1,875 + 375 + 227.50 + 425.78 + 325 = **$3,228.28** (= QB 3627). Order 12014 (Transit Pass., 11 sheets, hex, install) = 1,375 + 352.05 + 240 = **$1,967.05** (QB 3628 was $1,969 because it used the old rounded $354).

### Code layout (VanLab logic in its own small files)

- `js/vanlab-pricing.js` — pure. `priceOrder({ prices, van, kitSheets, delivery, hex, extras })` → `{ lines, total }`, each line `{ type, quantity, rate, amount, facts }`, cents rounded half-up (`Pricing.round2`). Refuses (throws a plain-words error) on a missing price. This is VanLab's money math; `Pricing.priceInvoice` is not touched and studio prices cannot change. Update the "ONLY place money is computed" comments in `pricing.js` to name this file as the VanLab exception.
- Same file registers its line types with `InvoiceLines.register` (`vanlabKit`, `vanlabCrate`, `vanlabPlywood`, `vanlabHardware`, `vanlabLabor`, `vanlabRecam`, `vanlabRecut`, `vanlabCustom`): words, item, Taxable N.
- `js/vanlab-billing-model.js` — pure. Builds the VanLab card's rows from the same inputs `BillingModel.build` gets plus the prices and the order lookups: grouping by order, cut / not-cut, crate detection, delivery default and disagreement, not-in-Order-Log, already-billed, not-priced. Builds the invoice draft.
- `js/billing.js` / `js/invoice-screen.js` — display only: draw the VanLab card when the customer's price list is `vanlab`, open a row, Ship / Pickup / Install, crate ticks, quick picks, Add a line, Bill.
- `js/endpoint.js` — client calls for `vanlabPrices`, `vanlabOrder`, `vanlabSetInvoice`.
- `apps-script/logging-endpoint.gs` — the three actions (repo copy; Travis pastes them into the live script at go-live, never the whole file).

### Lock, Imported OK, Cancel (the invoice lifecycle stays the same)

- The invoice doc is today's shape plus `kind: 'vanlab'` and `vanlab: { orderNum, vanKey, vanName, delivery, hex, kitSheetKeys, crateSheetKeys, extras, prices }` (`prices` = the snapshot used). `sheetKeys` = kit + crate sheets, `laborLineRefs` = []. `perSheet[k]` keeps the Master Job Log row built at lock and `priced: { priceList: 'vanlab', role: 'kit' | 'crate', rate }`.
- `InvoiceStore.planLock`: a `kind: 'vanlab'` draft skips the job-billing checks (VanLab jobs carry no jobBilling data); every sheet check (still unbilled, cut time unchanged since the screen was drawn), the one-open-invoice-per-customer rule, the used-number rule and the "billed outside" refusal stay. No other planner changes.
- **Rules: no change.** The invoice create rule already accepts extra fields; `sheetBilling` and `customerBilling` writes are today's. Confirm against `HQ/firestore.rules` in review and in the emulator check.
- **Imported OK:** after the money change commits, the log write-back runs as today and then calls **`vanlabSetInvoice`** `{ orderNum, invoiceNumber }`: it writes the number into the order's GB Invoice # cell only if the cell is empty or already holds that number; anything else is an error with the cell's current value. Its result is folded into the invoice's existing `logWritten` / `logError` (no new fields, so no rules change), so the existing "Retry log update" retries both. A failure never undoes Imported OK.
- **Cancel:** writes nothing to the Order Log (the number is written only at Imported OK).

### Who can do what

- Billing is owners only (unchanged). The three new Apps Script actions verify the Firebase ID token and accept only `OWNER_UIDS`. `vanlabSetInvoice` can write one cell, in one column, of one existing order row; no action returns customer names, emails or anything beyond the fields listed above.
- Eva will need to be on the live script's `ALLOWED_UIDS` and `OWNER_UIDS` when she starts billing, exactly as for today's billing write-back.
- Collin's screens do not change.

### Later (not in this build)

- **ProMaster panel kits priced from the cost sheet** — Travis 11/28: "in the future, yes. Don't forget about it." For now they are typed with Add a line. Keep this in the backlog ticket list.
- A "usually N kit sheets" check beside the kit count (needs a column in the tab).
- The hand-off mentioned "Chevy $100" for the crate cut; the tab has 3 crate sheets for every van. Change column I if a van differs.

## Testing Decisions

- **Node tests, pure, fake names only (public repo):**
  - `vanlab-pricing`: the two check figures above; install drops crate cut, plywood and uses install labor; hex wording; quick picks and Add a line; a blank price refuses with the van named; cents rounding; `InvoiceLines.finalize` + `buildQuickBooksCsv` give the exact 3627 descriptions, items, quantities and rates.
  - `vanlab-billing-model`: grouping by order number across jobs; partly cut waits; crate by name and by tick; delivery default, disagreement, change; not in Order Log; already billed; not priced; sheets before `vanlabStart` never show; a non-VanLab customer's rows are byte-for-byte what `BillingModel.build` gives today.
  - `invoice-store`: a `kind: 'vanlab'` lock with no jobBilling docs succeeds; a sheet taken since drawing still refuses; studio locks unchanged.
  - Apps Script pure helpers (header lookup, delivery parsing, write-only-if-empty) in the existing `logging-endpoint` test style.
- **PASTE browser check** (extend `tools/browser-check-phase2.mjs`, fake VanLab customer, stubbed endpoint): card shows a ship order and an install order with the right totals → open a row → untick/tick a crate sheet → Pickup ↔ Install changes the total → add Re-CAM → Bill → Invoice → Imported OK → the stubbed `vanlabSetInvoice` was called once with the right order and number → studio customers' cards unchanged → Collin sees nothing.
- **Emulator** (`tools/emulator-check-phase2.mjs`): lock + Imported OK + Cancel of a `kind: 'vanlab'` invoice against the real rules.
- **Go-live (Travis):** add B7 to the tab; paste the three actions into the live script + New version; set VanLab Holdings to VanLab kits, `vanlabStart`, turn off billed outside; bill the first real order and check it against the hand method.
