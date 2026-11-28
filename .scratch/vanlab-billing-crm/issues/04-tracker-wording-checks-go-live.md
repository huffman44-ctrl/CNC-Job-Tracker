# 04 — Tracker wording, browser check, go-live checklist (CNC_WebApp)

Status: ready-for-agent (after 03). Review: Opus.

Spec: `../spec.md` § "Tracker changes" and § "Go-live".

## Do
- `js/vanlab-billing-model.js`, `js/vanlab-card.js`, `js/invoice-store.js`, `js/billing-done.js`: every user-facing "Order Log" in VanLab text → "CRM" with the spec's wording; row-state ids unchanged. Comments updated. Bump the `?v=` of every changed file in `index.html`.
- `written: true` → Recent invoices "Invoice number sent to the CRM (shows there within 15 minutes)".
- Tests: update the expected strings; `npm test` green.
- `tools/browser-check-vanlab.mjs`: update expected strings; add a stub reply for the stale-feed error and assert its message shows. `SUITE: PASS`, plus `browser-check-phase2` still PASS.
- `.scratch/vanlab-billing/go-live.md`: steps 3–5 point to `../vanlab-billing-crm/spec.md` § Go-live; drop the Order Log access and header steps.
- `docs/file-guide.md` entries for the three Apps Script actions: say they read the Sticker Feed.
