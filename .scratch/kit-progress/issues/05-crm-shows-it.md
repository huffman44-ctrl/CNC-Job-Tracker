# 05 — The CRM order shows "From the shop" (HQ session)

Status: ready-for-human

Blocked by: 04

Spec: `.scratch/kit-progress/spec.md` · Mock-up: CrmOrder artboard

## Not built from this repo

HQ folder, `crm/`. Read the HQ memory and vault `Brain\Projects\CRM Redesign.md` first: the Orders page redesign is designed but not built, and may be under way.

## What to build

- Today's Orders panel (`crm/js/orders-sheet.js` `buildPanel`, or wherever the redesign puts the order walkthrough): a read-only box "From the shop (Job Tracker) · N of 5" (N of 3 when `noCrate` is set: an install has no crate rows — added 2026-12-08), the rows in the fixed order, each "✓ step · by · day date, time" or "○ step · not yet", plus "Updated every 15 min".
- In the redesign: these records tick the Cut and Pack steps' lines by themselves (Cut = Cut the kit; Pack = Cut the crate, Build the crate, Pack the kit, Pack the hardware — confirm the grouping with Travis then).
- The box is read-only: a tick is changed only on the job sheet.

## Done

HQ's own test suite and verify:crm green; checked by eye on a fake order; Travis looks at a real order.
