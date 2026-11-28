# VanLab billing — go-live checklist

Written 2026-11-28 for Travis. One step at a time; Claude walks through it with you in a session. Nothing here happens without your OK on that step. This file is in a public repo: no real ids, uids or names go in it.

Order matters: the website change is invisible until VanLab is switched on (item 5 under steps 3–5), so it can go up first and nothing changes for anyone.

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
Replaced by the CRM-based build: follow `../vanlab-billing-crm/spec.md` § Go-live, in its order. The Order Log access and header checks are gone: billing reads the Sticker Feed (a CRM copy), never the Order Log.
1. Entity Store: merge its tickets 01 + 02 with `INTRADAY_INVOICE_SYNC` left OFF. **There is no switch for the new feed columns**: the Sticker Feed flag is already on, so the first 15-minute run after the merge rewrites the feed with K / O / U. To see a dry run first: disable the scheduled task "Entity Store Intraday", merge, run `node scripts\sync-intraday.js --dry-run` from the main Entity Store folder (the log should say it would write the rows), then enable the task again. After the next run, read back K / O / U on the feed for three known orders against the CRM, and print one sticker from the Job Tracker (sticker printing reads B / C / E / F of the same tab; those columns don't change).
   - Undo: revert the merge in Entity Store, **then clear K4:U of the feed's Order Log tab by hand**. The old code never clears those columns, so they would sit there going stale under a fresh "last updated" time.
2. Before the paste: the Google account the live Apps Script runs as needs **edit** access to the Sticker Feed (until now it only read it). Imported OK adds a tab named `Invoiced` and one row per bill; with view-only access every bill ends with "CRM: … permission" under Recent invoices (Retry log update fixes it once access is given). The headers on row 4 of the feed stay as they are (`Order #`, `Customer`, `Van`, `Kit`): the script expects them in B, E and F.
   Live Apps Script: paste only the VanLab block (now reading the feed) and the three doPost lines — never the whole repo file — then **Deploy → Manage deployments → the deployment whose URL matches the tracker → Edit (pencil) → Version: New version → Deploy** (a brand-new deployment gets a new URL the tracker wouldn't see).
   - Undo: Manage deployments → Edit → pick the previous version. VanLab is still "Billed outside this app" at this point, so nothing bills either way.
3. Fill **GB invoice #** in the CRM for every order already billed by hand (those orders then refuse to bill again even if they show). Then Settings › Customers › **VanLab Holdings** → VanLab bills start on → **the day after the last cut day you billed by hand** → **Save**. Sheets cut ON the start date count as new; everything cut before it never shows (an order fully cut before that date but not yet billed by hand will not show either — bill it by hand).
4. Turn `INTRADAY_INVOICE_SYNC` on (without it the invoice number never reaches the CRM). Undo: set it back to 0; nothing it wrote needs undoing.
   - The `Invoiced` tab is the record. A number deleted from the CRM's GB invoice # box comes back on the next run unless its `Invoiced` row is deleted too; a different number typed in the CRM is left alone and raises one line in Entity Sync Alerts.
   - The CRM and the feed (and so "The CRM shows this order on invoice N" in the tracker) both show the number within 15 minutes: the invoice sync runs before the Sticker Feed step in the same run. The tracker's own records block a second bill in between.
5. Switch VanLab on, same Settings card: Price list → **VanLab kits**, untick **Billed outside this app**. VanLab jobs don't take design/CAM hours: bill that time with **Re-CAM** on the order (a VanLab job with hours entered shows under "Needs attention" until they're deleted from its job card).
6. Bill one real order: Billing → the VanLab Holdings card → the first order that says ready; check van, ship / pickup / install, sheet count and total against how you'd have typed it by hand. Bill → check the number in QuickBooks → Download → import → **Imported OK**. Within 15 minutes the CRM shows that **GB invoice #**. If anything is off, stop — Cancel undoes a bill that wasn't imported.

## Later — Eva
When Eva starts billing, all three, or she'll hit a wall somewhere:
1. The live script's `ALLOWED_UIDS` **and** `OWNER_UIDS` (today she gets "sign-in rejected" on these actions).
2. The owner list in `HQ/firestore.rules` (today it lists only one owner) — a rules deploy from the HQ repo.
3. The Billing feature switch in the tracker (Settings › owner switches) with her email.

## Backlog (not this build)
- **ProMaster panel kits priced from the cost sheet** ("don't forget about it", 11/28). Until then, type them with Add a line.
- A "usually N kit sheets" check (needs a tab column).
- Recut or late crate sheets for an order already billed show "already billed" for good — bill them by hand, then mark those sheets **No charge** to clear the row.
