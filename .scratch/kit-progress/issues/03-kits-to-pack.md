# 03 — "Kits to pack": reach a kit after its job is exported

Status: done (2026-11-28, branch claude/kit-progress a1c529b + review fix; not merged, not pushed)

Blocked by: 02

Spec: `.scratch/kit-progress/spec.md` ("Decided by Claude while writing this")

## Why

Collin prints the kit paperwork during or right after cutting, and exporting a job takes it off the board for everyone. Without this, steps 2–5 could not be ticked once the job is exported.

## What to build

- A **Kits to pack (N)** button on the Projects header beside To Print, shown when N > 0. N = VanLab jobs (a `jobs/` doc with `kitProgress.orderNum`) whose five steps are not all done, finished or not.
- Opening one shows its job screen (sheets loaded by job name, finished sheets included — operators can read finished sheets: HQ rules `match /sheets/`), with the print bar and Kit progress card working as usual. Sheet buttons on a finished job stay read-only as they are today.
- A job leaves the list once all five steps are ticked.
- Watch for the board query: it reads `finished == false` only. Loading one finished job's sheets is a separate, one-off read by `jobName`; never add an `orderBy` (see CLAUDE.md "Board query").
- A VanLab job with no ticks yet and no `kitProgress` doc field is not listed (nothing to find it by). Ticket 02 writes `orderNum` on the first tick, and the `cutKit` copy writes it when cutting finishes, so in practice every cut kit is listed.

## Done

- Tests for the list logic (pure function over job docs). Browser check (PASTE): an exported VanLab job with 3 of 5 shows under Kits to pack, opens, takes a tick, leaves the list at 5 of 5.
- `?v=` bumped. Opus review.
- **Go-live (tickets 01–03 together):** only after VanLab billing is up and running; rebase on master first, both browser checks + `node --test` green, Travis says go, then the go-live skill. Collin's shop PC needs Ctrl+Shift+R.

## Comments

2026-11-28 — Built by a Sonnet subagent (a1c529b), reviewed by a fresh Opus subagent: no must-fix. Should-fixes fixed: the kit view may write (never clear) a missing cutKit copy, so a kit can always leave the list; a slow sheet load no longer yanks Collin out of what he opened meanwhile; new-job banner cleared. Choices: list sorted by order number; listing "done" = four hand steps + stored cutKit copy; operators open an exported kit through a `viewingKit` flag that only relaxes the owners-only finished-view gate (owner panel, billing, put-back stay owner-only); `loadJobSheets` falls back to `fileName` for sheets with no job name. HQ rules read-only: operators may read all of `sheets` and `jobs`, so no rules change. Left as nit: sort mixes number/text compare for non-digit order numbers. node --test 919/919; kit-progress, phase1, phase2 and vanlab browser checks SUITE: PASS (phase2/vanlab before the review fix).
