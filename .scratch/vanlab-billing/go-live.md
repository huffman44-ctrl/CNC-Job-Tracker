# VanLab billing — go-live checklist

Written 2026-11-28 for Travis. One step at a time; Claude walks through it with you in a session. Nothing here happens without your OK on that step. This file is in a public repo: no real ids, uids or names go in it.

Order matters: the website change is invisible until step 4 switches VanLab on, so it can go up first and nothing changes for anyone.

## 0. Before go-live (Claude, with your OK)
- Final whole-branch review on Fable — done 2026-11-28, verdict GO; its fixes are in.
- Merge the branch into `master` locally as ONE **squash** commit, and never push the branch itself: commit 1aaeeca on the branch still holds the cost sheet's id in the spec (and 69a01bb's removal diff shows it too). A squash merge leaves both off GitHub. Run every test and both browser checks again on master.
- Then delete this branch and its worktree (only they hold those two commits), so a later "push all branches" can never leak them.

## 1. Check the cost sheet tab (you, ~5 minutes) — done 2026-11-28
"Kit process and costs" → tab **Tracker prices**. Since the 11/28 rebuild it reads the **Kit costs** tab (Sheet1 and Sheet2 are hidden and no longer feed billing):
- Column C picks which Kit costs kit each van is priced as — the prices follow by themselves. Change part prices, hardware counts and labor hours in **Kit costs**, never in Tracker prices.
- The cost sheet is the source of truth: van 29 bills whatever its Kit costs kit says (invoice 3624's $300 labor is not the rule).
- Chevy 155 (van 37) and Transit Connect (van 42) have hardware but no labor hours yet (yellow cells in Kit costs); vans 40, 44 and the SUV are blank. Their orders will say "not priced" until filled in — fine to leave until one comes in.

## 2. Put the website change up (Claude, with your OK)
- Push `master` (this IS the live deploy — GitHub Pages).
- Shop PC: **Ctrl + Shift + R** on the job tracker after the deploy.
- Nothing looks different yet: VanLab is still "Billed outside this app".

## 3–5. Apps Script, switching VanLab on, the first real bill
Replaced by the CRM-based build: follow `../vanlab-billing-crm/spec.md` § Go-live (Entity Store feed columns first, then the live Apps Script paste with the three doPost lines and a New version on the existing deployment, then fill `gb.invoice` in the CRM for orders already billed by hand and set the start date, then Settings › Customers › VanLab Holdings: price list → **VanLab kits**, untick **Billed outside this app**, bill one real order and check QuickBooks → the CRM within 15 minutes). The Order Log access and header checks are no longer needed: billing reads the Sticker Feed (a CRM copy), not the Order Log.

## Later — Eva
When Eva starts billing, all three, or she'll hit a wall somewhere:
1. The live script's `ALLOWED_UIDS` **and** `OWNER_UIDS` (today she gets "sign-in rejected" on these actions).
2. The owner list in `HQ/firestore.rules` (today it lists only one owner) — a rules deploy from the HQ repo.
3. The Billing feature switch in the tracker (Settings › owner switches) with her email.

## Backlog (not this build)
- **ProMaster panel kits priced from the cost sheet** ("don't forget about it", 11/28). Until then, type them with Add a line.
- A "usually N kit sheets" check (needs a tab column).
- Recut or late crate sheets for an order already billed show "already billed" for good — bill them by hand, then mark those sheets **No charge** to clear the row.
