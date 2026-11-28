# 02 — Invoiced tab → CRM gb.invoice (Entity Store, 15-minute run)

Status: ready-for-agent (after 01). Repo: `Entity Store`. Review: **Fable** (writes customer order data).

Spec: `../spec.md` § "The invoice number goes back into the CRM".

## Do
- `src/sticker-feed-sheet.js`: add `readInvoiced()` → rows of tab `Invoiced` A2:C (row 1 = header `Time | Order | Invoice`). Read only; same sheet id closure, same scrub, same title check before use.
- New pure module `src/invoice-sync.js`: `planInvoiceSync({ rows, orders })` → `{ writes: [{ docId, invoice }], same, conflicts: [orderNum], unmatched, bad }`.
  - Order number = digits only; match a doc whose `VL-<digits>` number is numerically equal; 0 or 2+ matches → unmatched.
  - Invoice = 1–6 digits, else bad. Last row wins for the same order + same number; two different numbers for one order in the tab → conflict, write neither.
  - Existing `fulfillment.gb.invoice` null or '' → write; equal → same; different → conflict.
- New run step `src/invoice-sync-run.js`, called from `scripts/sync-intraday.js` after the Sticker Feed step under flag `INTRADAY_INVOICE_SYNC=1`, its own try/catch, dry-run aware.
  - Each write in its own Firestore transaction: re-read the doc, re-check gb.invoice is still empty and `fulfillment.gb` is a map, then `update({ 'fulfillment.gb.invoice': String(n), 'fulfillment.updatedAt': nowIso, 'fulfillment.updatedBy': <the import-order-log.js convention> })`.
  - **Never** call `validateFulfillment` on the merged map (its status list is older than the CRM rules and would refuse `at_installer` / `canceled` orders).
  - Conflicts: one line each to the vault `Inbox\Entity Sync Alerts.md` through the existing alert writer (order number + both invoice numbers, no names). Logs carry counts only.
- Never writes to the sheet. Never touches any field but those three.

## Tests
- Pure planner: every branch above (fake orders, numbers ≥ 9900).
- Run with a fake db + fake sheet: transaction re-check (doc filled between plan and write → no write), dry run writes nothing, flag off does nothing, a thrown sheet read is caught.

## Fable review asks
Can anything here write a wrong number onto a real order, overwrite a hand-typed one, or touch another field? Is the transaction re-check sound?
