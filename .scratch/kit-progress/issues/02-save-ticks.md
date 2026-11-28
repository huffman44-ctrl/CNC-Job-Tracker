# 02 — Save ticks on the job doc, live across devices

Status: done (2026-11-28, branch claude/kit-progress 7ad3d3d + review fix; not merged, not pushed)

Blocked by: 01

Spec: `.scratch/kit-progress/spec.md` ("Data", "Cut the kit (derived)", "Live")

## What to build

- `js/storage.js`, beside `setVanlabPrinted` / `clearVanlabPrinted`:
  - `setKitStep(jobKey, jobName, orderNum, key, record)` → `jobs/{jobKey}.set({ jobName, kitProgress: { orderNum, [key]: record } }, { merge: true })`.
  - `clearKitStep(jobKey, key)` → `set({ kitProgress: { [key]: FieldValue.delete() } }, { merge: true })`.
  - Unknown key throws before anything is written. No-database (PASTE) mode keeps it in the per-tab job doc and calls listeners, like `changeLocalJobDoc`.
- `app.js`: a tick calls `setKitStep` with `by = pqDisplayName(signed-in email)`; Undo calls `clearKitStep`. Capture the job name and order number when the tap happens (a job switch mid-save must not land on the wrong job).
- The `cutKit` copy: when the derived state is done and the stored `kitProgress.cutKit` is missing or differs, write it (`auto: true`); when derived is not done and a copy exists, delete it. Same inputs → same value.
- The card reads ticks from the job-doc snapshot `vanlabWatch` already receives, so the phone and the shop PC agree without a reload.
- **No rules change.** `jobs/` is already operator-writable (HQ `firestore.rules` line 65, checked 2026-11-28). If anything says otherwise, stop and ask Travis (a rules change needs a Fable review).

## Done

- Storage tests with the fake Firestore (`test/helpers/fake-firestore.cjs`): merge shape keeps the other steps, Undo shape, refused key, cutKit write/delete, listener + unsubscribe, no-db mode.
- Browser check (PASTE): tick reaches the card through the no-db listener path (two real devices can't be tested offline; the emulator can if wanted); Undo; cutKit copy appears when the last sheet goes Complete and goes away when it is moved back.
- `?v=` bumped. Opus review of the diff (fresh subagent).

## Comments

2026-11-28 — Built by a Sonnet subagent (7ad3d3d), reviewed by a fresh Opus subagent. One should-fix: two devices that disagree could rewrite the cutKit copy in a loop; fixed (copy acts only on this browser's own derived change, never from the finished view). Choices: a tick is never drawn before the snapshot holds it; a failed save shows a red line under the card; no cutKit copy when the completion time is unreadable. HQ rules checked read-only: jobs/ is isJtOperator() with no field allowlist, so no rules change. Not tested: two real devices (offline only). node --test 906/906; both browser checks SUITE: PASS.
