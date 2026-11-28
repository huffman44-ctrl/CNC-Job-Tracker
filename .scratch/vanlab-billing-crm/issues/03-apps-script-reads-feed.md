# 03 — Apps Script: vanlabOrder / vanlabSetInvoice use the feed (CNC_WebApp)

Status: ready-for-agent (after 01). Repo: `CNC_WebApp` `apps-script/logging-endpoint.gs` + its node tests. Review: **Fable**.

Spec: `../spec.md` § "Billing reads the feed" and step 1 of the invoice write.

## Do
- `vlReadOrderRows_(wanted)` opens `FEED_SPREADSHEET_ID`'s `ORDER_LOG_TAB` (not the Order Log). Keep the B/E/F position guard and the header-name lookup of K/O/U (the feed now writes those headers).
- Placeholder gate: `vanlabOrder` / `vanlabSetInvoice` pass `FEED_SPREADSHEET_ID` to `vlGate_`.
- Staleness: read A1 with `feedTimeMs_`; missing or older than `FEED_STALE_MS` → `{ ok: false, error: 'The CRM copy is more than 2 hours old — check Entity Store\'s 15-minute run' }`.
- `vanlabSetInvoice`: no Order Log write. Under the script lock: feed U for the order = number, or tab `Invoiced` already has order + number → `{ ok: true, written: false }`. U or an `Invoiced` row with a different number → `{ ok: false, error: 'The CRM already shows invoice N for this order' }`. Otherwise append `[new Date().toISOString(), orderNum digits, number]` to `Invoiced` (create the tab with header `Time | Order | Invoice` if missing), flush, `{ ok: true, written: true }`. Never write the `Order Log` tab of the feed.
- Remove `VL_ORDERNUM_HEADER`-style constants only if unused; keep `ORDER_LOG_*` (sticker lookup still uses them).
- Update the paste list in the top comment of the VanLab block.

## Tests
- Fake SpreadsheetApp: feed found / not found / two rows / stale / blank van; SetInvoice write / same via U / same via Invoiced / conflict via U / conflict via Invoiced / tab created when missing.
- Assert no call ever opens the Order Log spreadsheet id from these two actions.
