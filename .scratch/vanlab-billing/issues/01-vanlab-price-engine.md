# 01 — VanLab price engine and invoice line types

Status: done 2026-11-28 (6b5aef2 + review fixes 009b7d2; Opus-reviewed; npm test 726/726). Note for ticket 02: `hex` must be passed as exactly true or false.

Spec: `.scratch/vanlab-billing/spec.md` — "The lines", "Code layout" (`js/vanlab-pricing.js`), check figures.

No database, no endpoint, no screen. Pure code + node tests.

## What to build

New file `js/vanlab-pricing.js`, browser global `VanlabPricing`, `module.exports` for node (same pattern as `js/pricing.js` / `js/invoice-lines.js`: an IIFE, `require` fallbacks for `Pricing` and `InvoiceLines` when the globals are absent).

### 1. The prices input (the shape ticket 03's `vanlabPrices` action will return)

```js
prices = {
  rates: { cutPerSheet: 125, cratePlywoodPerSheet: 65, cratePlywoodSheets: 3.5, recamPerHour: 100 },
  vans: {
    '30': { vanKey: '30', vanName: 'Mercedes Sprinter 170 N/S', pricedAs: 'Sprinter 170', hardware: 425.78, laborShip: 325, laborInstall: 240, crateSheets: 3 },
    ...
  }
}
```
A missing price is `null` (never 0).

### 2. `VanlabPricing.priceOrder(input)` → `{ lines, total }`

`input = { prices, vanKey, orderNum, kitSheets, delivery, hex, extras }`
- `delivery`: `'ship' | 'pickup' | 'install'`. `hex`: boolean. `kitSheets`: whole number ≥ 1.
- `extras`: array, in the order added, of `{ kind: 'recam', hours }`, `{ kind: 'recut', sheets }`, `{ kind: 'custom', description, qbItem, quantity, rate }`. `qbItem` must be one of `VanlabPricing.QB_ITEMS` (`'CNC Router Work'`, `'Materials'`, `'Labor'`, `'Digital Design'`).

Lines, in this order (spec table):
1. `vanlabKit` — qty `kitSheets`, rate `rates.cutPerSheet`.
2. `vanlabCrate` — ship/pickup only — qty `van.crateSheets`, rate `rates.cutPerSheet`.
3. `vanlabPlywood` — ship/pickup only — qty `rates.cratePlywoodSheets`, rate `rates.cratePlywoodPerSheet`.
4. `vanlabHardware` — qty 1, rate `van.hardware`.
5. `vanlabLabor` — qty 1, rate `van.laborShip` (ship/pickup) or `van.laborInstall` (install); `facts.install` true/false.
6. Extras: `vanlabRecam` (hours × `rates.recamPerHour`), `vanlabRecut` (sheets × `rates.cutPerSheet`), `vanlabCustom` (quantity × rate as typed).

Each line: `{ type, quantity, rate, amount, serviceDate: '', jobKeys: [], facts }` — the shape `InvoiceLines.finalize` already reads. `amount = Pricing.round2(quantity × rate)`. `total = Pricing.round2(sum of amounts)`. `facts` carries what the wording needs (`vanName`, `orderNum`, `hex`, `install`, and for custom `description` / `qbItem`).

Refusals: throw `Error` with a plain-words message and a `code`, never return a partial bill:
- unknown van key → `code: 'van-unknown'`, "Van 99 isn't in the Tracker prices tab."
- van with blank `hardware`, blank labor for this delivery, or (ship/pickup) blank `crateSheets` → `code: 'not-priced'`, naming the van and the missing price, e.g. "Van 37 has no labor in your cost sheet."
- a blank/invalid rate needed by a line → `code: 'not-priced'` naming it ("Cutting, per sheet is blank in the Tracker prices tab.").
- bad input (kitSheets not a whole number ≥ 1, unknown delivery, extra with hours/sheets/quantity ≤ 0 or not a number, custom with empty description or unknown qbItem, custom rate not a finite number) → `code: 'bad-input'`.
- No $5 rounding, no minimum, no weekend/rush. `Pricing.priceInvoice` is NOT called and NOT changed.

### 3. Line types, registered with `InvoiceLines.register` at load

Words exactly as QuickBooks invoices 3627 / 3628 (single spaces):

| type | describe | qbItem | taxable |
|---|---|---|---|
| `vanlabKit` | `Cut {vanName} Kit - Order {orderNum}`; hex: `Cut {vanName} Kit (incl. hex floor) - Order {orderNum}` | `CNC Router Work` | N |
| `vanlabCrate` | `Cut {vanName} Crate` | `CNC Router Work` | N |
| `vanlabPlywood` | `Plywood For Crate` | `Materials` | N |
| `vanlabHardware` | `Hardware = Screws, Hinges, Battens, Etc` | `Materials` | N |
| `vanlabLabor` | ship/pickup `Sanding, Packaging, Crate build, Crate feet`; install `Sanding, Packaging` | `Labor` | N |
| `vanlabRecam` | `Re-CAM` | `Digital Design` | N |
| `vanlabRecut` | `Recut` | `CNC Router Work` | N |
| `vanlabCustom` | the typed description (trimmed) | the chosen item | N |

Item names are constants in this file (they are QuickBooks item names, not Settings values). Export `CUSTOMER_NAME = 'VanLab Holdings'` (the QuickBooks customer; never "VanLab Holdings, Inc.").

### 4. Comments
- Header comment of `js/vanlab-pricing.js`: VanLab's money math lives here; studio money stays in `Pricing.priceInvoice`.
- In `js/pricing.js`, change the "ONLY place money is computed" comments to say the VanLab kit bill is the one exception and lives in `js/vanlab-pricing.js`. Comment-only change in that file.
- Add `js/vanlab-pricing.js` to `docs/file-guide.md` and the file list in `CLAUDE.md` (one line each).
- `index.html`: add `<script src="js/vanlab-pricing.js?v=1"></script>` after `invoice-lines.js`. (Nothing calls it yet.)

## Tests first

New file `test/vanlab-pricing.test.mjs` (fake names only; the repo is public — vehicle names and the VanLab Holdings company name are fine). Write and run them red before the code.

- **Check figure 1 (QB 3627):** van 30 Sprinter 170 (hardware 425.78, laborShip 325, crateSheets 3), 15 kit sheets, ship, order 1213, no hex → five lines: 15 × 125 = 1875, 3 × 125 = 375, 3.5 × 65 = 227.5, 1 × 425.78, 1 × 325; total **3228.28**.
- **Check figure 2:** van 15 Transit Pass. (hardware 352.05, laborInstall 240), 11 kit sheets, install, hex, order 12014 → three lines (kit, hardware, labor), total **1967.05**; labor `facts.install === true`.
- Pickup = ship (crate + plywood + ship labor).
- Extras: re-CAM 1.5 h → 150; recut 2 sheets → 250; custom `{ description: 'Cut Folded Steel', qbItem: 'Labor', quantity: 1, rate: 40 }` → 40; they follow the standard lines in the order given; total includes them.
- Cents: a custom line 3 × 13.335 rounds half-up via `Pricing.round2`; total equals the sum of rounded line amounts.
- Every refusal above, each asserting `code` and that the message names the van or rate.
- **Words + CSV:** `InvoiceLines.finalize({ lines }, {})` on check figure 1 gives exactly the 3627 descriptions, items and Taxable N; `InvoiceLines.buildQuickBooksCsv({ number: 3627, customerName: VanlabPricing.CUSTOMER_NAME, invoiceDate: '2026-11-28', dueDate: '2026-11-28', lines })` has rows with quantity 15 / rate 125 / amount 1875, 3.5 / 65 / 227.5, etc. Hex wording on check figure 2. Install labor wording.
- **Studio untouched:** `node --test` — every existing test passes unchanged (in particular `pricing-*.test.mjs`, `invoice-lines.test.mjs`, `billing-*.test.mjs`).

## Done

`npm test` green (report the counts). One commit on branch `claude/vanlab-billing-d3b744` (not master), message ending with the Co-Authored-By line. Nothing pushed.
