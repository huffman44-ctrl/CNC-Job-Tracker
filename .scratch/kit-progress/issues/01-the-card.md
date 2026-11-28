# 01 — The Kit progress card (no database writes)

Status: done (2026-11-28, branch claude/kit-progress 2121db7 + 7ef27b4; not merged, not pushed)

Spec: `.scratch/kit-progress/spec.md` · Mock-up: https://claude.ai/artifact/W7PR5B2KaQywuynWJ6XBkR (KitCard + Main + Phone artboards)

## What to build

- New pure module `js/kit-progress.js` (no DOM, Node-testable like `js/vanlab-bar.js`):
  - `STEPS` — the five keys in order: `cutKit, cutCrate, buildCrate, packKit, packHardware`, with titles "Cut the kit", "Cut the crate", "Build the crate", "Pack the kit", "Pack the hardware".
  - `cutKitState(sheets, completions)` → `{ done, cut, total, at, by }` per the spec's "Cut the kit (derived)".
  - `progressFrom(jobDoc)` → the four hand-ticked records from `jobDoc.kitProgress`, dropping malformed entries (same shape rules as `VanlabBar.printedFrom`).
  - `stepView(key, rec, cutState, now)` → `{ title, done, auto, note, canUndo }`; note = "Tap when done" / "Collin, 10:42 AM" (other day adds the date — reuse `VanlabBar.when`) / "9 of 12 sheets Complete" / "All 12 sheets Complete · last one Collin, 11/25 3:10 PM".
  - `summary(views)` → `{ count, allDone }`.
- The card under the print bar on the job screen, shown only when the print bar showed by itself (`vanlabAuto`). Markup in `index.html`, styles in `css/style.css` (light + dark), wiring in `app.js` next to `vanlabRenderPrinted`. Whole row is a `<button>` (≥64 px), 48 px box, Undo ≥48 px; works at 390 px wide.
- In this ticket a tick only lives in the tab (an in-memory object) — **no Firestore writes**. Ticket 02 saves them.
- Re-render when completions change (a sheet marked Complete flips "Cut the kit" live).

## Done

- `node --test` green, including new `test/kit-progress.test.mjs` (derivation: 0 sheets, some complete, all complete, one moved back to In Progress; latest completedAt wins; malformed records dropped; notes and dates).
- A browser check in a PASTE copy (extend `tools/browser-check-phase1.mjs` or a new `tools/browser-check-kit-progress.mjs`): card shows on a VanLab job and not on a plain job; tick → "Collin, …" + Undo; Undo clears; last sheet Complete ticks "Cut the kit"; 390 px wide has no sideways scroll.
- `?v=` cache bump on changed files. Fake names only.
- **Stop here and report to Travis** (screenshot of the card on a PASTE copy) before ticket 02.

## Comments

2026-11-28 — Built by a Sonnet subagent, reviewed by a fresh Opus subagent (no must-fix). Review nits fixed in 7ef27b4: old no-status completion records count as cut (matches `isCompleted`), null `completedAt` skipped, `renderKitCard` wrapped in try/catch. Left for later: keyboard focus drops after a tick (list is re-rendered) and ticked rows have no `aria-disabled`; browser check doesn't open two VanLab jobs in one tab. In a PASTE copy a tick reads "Someone, …" (no sign-in); live it reads Collin/Travis. The footer "Shows in the CRM order within 15 minutes" isn't true until tickets 02 + 04. `node --test` 895/895; kit-progress and phase1 browser checks SUITE: PASS.
