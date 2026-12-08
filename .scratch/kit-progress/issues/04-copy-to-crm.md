# 04 — Entity Store copies kit progress into the CRM order (HQ / Entity Store session)

Status: ready-for-human

Blocked by: 03 up and running; `.scratch/vanlab-billing-crm/issues/02-invoice-sync-into-crm.md` up and running

Spec: `.scratch/kit-progress/spec.md` ("The CRM side")

## Not built from this repo

Start a session in the HQ folder (it also edits `Entity Store`). Read first: this spec, billing-crm ticket 02 (same run, same records, the matcher and transaction to reuse), vault `Brain\Projects\CRM Redesign.md`, and the HQ memory folder.

## What to build

- New step in Entity Store's 15-minute run (`sync-intraday.js`), flag `INTRADAY_KIT_PROGRESS` (default off), own try/catch, so a failure never stops the Sticker Feed or the invoice sync.
- Read `cnc-job-tracker` `jobs/` docs that have `kitProgress` with a **read-only** credential (Cloud Datastore Viewer role on that project). Or billing's two-hop sheet pattern, if the review prefers it.
- Match `kitProgress.orderNum` → exactly one `entity_orders` doc (zero or two → skip and count). Two jobs with the same order number → skip and count.
- Write `fulfillment.shopProgress = { cutKit, cutCrate, buildCrate, packKit, packHardware }` (each `{ at, by }` or absent) by field path, only when changed. Mirror exactly, so an Undo clears it. Never touch `fulfillment.status`.
- Also copy `kitProgress.noCrate` (true or absent; added 2026-12-08) as `fulfillment.shopProgress.noCrate`. It marks an install order: no crate is built, so `cutCrate` / `buildCrate` don't count (any stray crate tick on such a kit is ignored, as the Tracker does).
- Never run the whole `sync-intraday.js` from a worktree (its lock is per checkout). Dry run first.

## Review

New cross-project read access and new writes into customer order data → **Fable security review** before the flag goes on (global rule). Also check the CRM rules allow nothing new from the browser side (this is a server write only).
