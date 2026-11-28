# 01 — Sticker Feed carries ship/install, crate and GB invoice # (Entity Store)

Status: ready-for-agent (after spec approval). Repo: `Entity Store`. Review: Opus.

Spec: `../spec.md` § "How the data gets to the tracker".

## Do
- `src/sticker-feed.js` `feedRows`: rows grow from A:F to A:U. K = `fulfillment.delivery` (`ship`/`collect`/`install`, else ''), O = `fulfillment.crate` (true → `Yes`, false → `No`, else ''), U = `fulfillment.gb.invoice` trimmed (non-string or empty → ''). Every other new cell is ''.
- `src/sticker-feed-run.js`: the select adds exactly `fulfillment.delivery`, `fulfillment.crate`, `fulfillment.gb.invoice`. Nothing else.
- `src/sticker-feed-sheet.js`: ranges A5:F → A5:U (clear range too). Each row write also writes the three headers K4 `Ship/ Collection/ Install`, O4 `Shipping Crate RQD?`, U4 `GB Invoice #`, in the same batchUpdate, RAW.
- `rowsChanged` already compares out to the longer row; add a test that a sheet with the old A:F rows counts as changed (one rewrite on the first run, then stable).
- Header comments: the "only four values leave an order" text becomes the seven, with the reason (spec: not private).

## Tests (node, fake names, no real ids)
- delivery null / 'collect' / bad value; crate true / false / null; invoice '3650' / '' / null / number → expected cells.
- Row length 21; old six-column sheet → changed; the same rows twice → unchanged.
- The run's select list is exactly the six paths (assert on the fake db call).

## Not
- No change to the title guard, shouldWrite, name handling or the flag.
