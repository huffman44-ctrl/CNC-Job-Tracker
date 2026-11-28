# Kit progress checklist — spec

Status: approved design (Travis, 2026-11-28). Not built.

Mock-up (approved): private artifact "Kit progress checklist mock-up", https://claude.ai/artifact/W7PR5B2KaQywuynWJ6XBkR — job sheet on the shop PC, the same on a phone, and the CRM order box.

## Why

Collin works a VanLab kit through five jobs after the sheets are cut. Today nobody can see where a kit stands without asking him. Travis wants Collin to tick each step on the job sheet, and wants that progress to show up as order status in the CRM (HQ `crm/`, vanlab-crm.web.app).

## Decisions (Travis, 2026-11-27/28, one question at a time)

| Question | Answer |
|---|---|
| The steps | Five, in this order: **1 Cut the kit, 2 Cut the crate, 3 Build the crate, 4 Pack the kit, 5 Pack the hardware** |
| Which jobs | **VanLab kit jobs only** — the same jobs the VanLab print bar shows on by itself (one order number in the sheet file names, `VanlabPrint.extractOrderNumber`) |
| Device | **Either the shop PC or a phone/tablet** — big tap targets (whole row is the button, ≥64 px tall, 48 px box), works at 390 px wide |
| Cut the kit | **Ticks itself** once every sheet of the job is Complete. Collin cannot tick it by hand |
| Order | **Any order** for steps 2–5. The list always shows them in the order above |
| Who / when / undo | **Like the print bar**: a tick records `{ at, by }` and shows "Collin, 10:42 AM" (another day adds the date); an **Undo** button clears it. Tapping a ticked row does nothing (no accidental un-tick) |
| CRM shows | **All five steps**, each with who and when |
| How fast in the CRM | **Up to 15 minutes is fine** — carried by Entity Store's 15-minute run, no instant path |

Decided by Claude while writing this (Travis can overrule): **exported jobs stay reachable.** Collin prints the paperwork during or right after cutting, and exporting takes a job off the board. A VanLab job whose five steps aren't all ticked therefore stays listed under a **Kits to pack** button on the Projects header (beside To Print) after export, so steps 2–5 can still be ticked. See ticket 03.

## The job-sheet side (this repo)

### Where it shows
A "Kit progress" card directly under the VanLab print bar on the job screen, only when the print bar showed by itself (`vanlabAuto`). Header: "KIT PROGRESS" + "N of 5 done". All five done → a green line "Kit is packed and ready to go." Footer: "Shows in the CRM order within 15 minutes." Look: the mock-up's KitCard artboard.

### Data (Firestore `cnc-job-tracker`, no new collection, **no rules change**)
On the job doc `jobs/{Keys.job(jobName)}`, a new map, written with set-merge exactly like `vanlabPrinted`:

```
kitProgress: {
  orderNum:     '1234',                 // from the sheet file names; written with every tick
  cutKit:       { at, by, auto: true }, // copy of the derived state, for the CRM only
  cutCrate:     { at, by },
  buildCrate:   { at, by },
  packKit:      { at, by },
  packHardware: { at, by }
}
```

- `at` = epoch ms; `by` = `pqDisplayName(email)` (never an email in this public repo; blank → "Someone").
- Undo = `FieldValue.delete()` on that one key. Never write the whole map from a cache.
- HQ `firestore.rules` already allows `jobs/` read/create/update for operators (checked 2026-11-28, line 65). If a rules change turns out to be needed, stop: that needs Travis plus a Fable review.

### Cut the kit (derived)
- Done ⇔ the job has ≥1 sheet and every sheet counts as cut by the job screen's own rule (`isCompleted`: a completion record that isn't `in-progress`, so old records with no `status` count too).
- `at` = the latest `completedAt` among them; `by` = that sheet's `operator`.
- Not done → the row reads "9 of 12 sheets Complete" with a dashed box and a "ticks itself" tag.
- The card always shows the derived state. The stored `cutKit` copy is only for the CRM: the browser writes it when derived-done and the stored copy is missing or different, and deletes it when a sheet is moved back off Complete. Same inputs → same value, so two open browsers writing it is harmless.

### Live
The job doc is already watched while a VanLab job is open (`vanlabWatch` → `Storage.onJobDocChange`); the card re-renders from the same snapshot. A tick on the phone shows on the shop PC without a reload.

## The CRM side (HQ + Entity Store — not built from this repo)

Read before building: vault `Brain\Projects\CRM Redesign.md` ("Job Tracker → CRM status sync", 11/27) and this repo's `.scratch/vanlab-billing-crm/spec.md` (billing's tracker→CRM write, same run, same records).

- **Path (recommended):** Entity Store's 15-minute run (`sync-intraday.js`), new step behind its own flag `INTRADAY_KIT_PROGRESS`, in its own try/catch. It reads `jobs/` docs that have `kitProgress` from `cnc-job-tracker` with a **read-only** credential (Cloud Datastore Viewer role, never an editor/owner key), finds the one `entity_orders` doc whose number matches `kitProgress.orderNum` (same matcher as billing's invoice sync; zero or two matches → skip and count), and writes `fulfillment.shopProgress` with a field path (never rewrite the `fulfillment` map), only when it changed. It mirrors the map exactly, so an Undo also clears the CRM within 15 minutes.
- **Alternative:** billing's two-hop pattern (tracker → Apps Script → a sheet tab → Entity Store). More moving parts, but no new credential. The Fable review picks.
- Two jobs carrying the same order number → skip that order and count it in the run log; never merge.
- **Never moves CRM status by itself** in this first version (no auto `cutting_started` / `cutting_completed`). Can be added later as its own decision.
- **CRM screen:** a read-only "From the shop (Job Tracker) · N of 5" box in the Orders panel (mock-up CrmOrder artboard). In the redesigned Orders page (designed, not built) these fill the Cut and Pack steps' lines by themselves.
- **Who builds it:** a session in the HQ folder (it also touches Entity Store). It changes who can read what across two Firebase projects → **Fable security review** before go-live (global rule).

## Sequencing with VanLab billing (checked 2026-11-28)

VanLab billing (`claude/vanlab-billing-d3b744`, its own worktree) changes `js/app.js`, `index.html`, `js/settings.js` and more, and its CRM part (`.scratch/vanlab-billing-crm/`) adds a step to the same Entity Store run writing the same `entity_orders` docs. So:
- Tickets 01–03 can be built in their own worktree any time, but **merge and go up and running after billing has**, rebased on it.
- Ticket 04 waits until billing-crm ticket 02 (invoice sync into the CRM) is up and running, and reuses its matcher and transaction pattern.

## Out of scope
Hardware stock counts (vault note: later, in the Job Tracker); a kit progress view for non-VanLab jobs; CRM status changes driven by ticks; notifications.

## Testing
Fake names only (repo is public). Tests never touch production: PASTE-mode copies for the browser checks (both config files blanked — see CLAUDE.md), the in-memory fake Firestore for storage tests.
