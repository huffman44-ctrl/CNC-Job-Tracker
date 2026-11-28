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

## 3. Add the three new actions to the live Apps Script (you, Claude reading along)
Never paste the whole repo file over the live script (the live one differs).
1. Open the live script (script.google.com → the job tracker's logging endpoint project).
2. Click **+** next to Files → **Script** → name it `vanlab`.
3. Paste in, from the repo's `apps-script/logging-endpoint.gs`, only these:
   - Constants: `COST_SHEET_SPREADSHEET_ID` (replace the PASTE value with the cost sheet's id — the long code in its web address between `/d/` and `/edit`), `TRACKER_PRICES_TAB`, `VL_DELIVERY_HEADER`, `VL_CRATE_HEADER`, `VL_INVOICE_HEADER`, `VL_ORDERNUM_HEADER`, `VL_VAN_HEADER`, `VL_ASSEMBLY_HEADER`.
   - Functions: `vlGate_`, `vlNorm_`, `vlNumOrNull_`, `vlFindHeaderCol_`, `vlParseDelivery_`, `vlParseCrate_`, `vlSetDecision_`, `vlReadPrices_`, `vlOrderFromRow_`, `vlReadOrderRows_`, `vanlabPrices`, `vanlabOrder`, `vanlabSetInvoice`.
4. In the live `doPost`, inside its `try { … }`, add the three `if (body.action === 'vanlab…')` lines (copy them from the repo's doPost).
5. Check the live script already has: `verifyFirebaseIdToken`, `cellText_`, `orderFields_`, `parseVanKey`, `normalizeOrderId`, `jsonOut`, `FIREBASE_API_KEY`, `OWNER_UIDS` (with your uid), `ALLOWED_UIDS`, `ORDER_LOG_SPREADSHEET_ID`, `ORDER_LOG_TAB`, `ORDER_LOG_HEADER_ROW`, and a try/catch around the actions in doPost. The live script was hand-edited for the Sticker Feed, so also check the live `orderFields_` still reads columns B, E and F (index 1, 4, 5) — not only that it exists.
   - Checked 2026-11-28: the Order Log sits in the VanLab shared drive and Travis's personal account can only **view** it. Find which account the script runs as (Deploy → Manage deployments → "Execute as") and share the Order Log with that account as **Editor** before step 4.
   - The account the script runs as must be able to **edit** the Order Log (until now the script only read it) and **view** the cost sheet. If it can't, nothing breaks: the invoice still imports, the Recent invoices list shows the Order Log error, and Retry works once access is fixed.
6. Check the Order Log's row-4 headers match the constants (taken from the July xlsx copy): B "VanLab Order Number", E "Customer Van", F "Kit Level/Assembly Number (Link)", K "Ship/ Collection/ Install", O "Shipping Crate RQD?", U "GB Invoice #". If one differs, change the **constant**, never the sheet. "Shipping Crate RQD?" must hold Yes/No text, not checkboxes.
7. **Deploy → Manage deployments → the deployment whose URL matches the tracker → Edit (pencil) → Version: New version → Deploy.** (A brand-new deployment gets a new URL and the tracker wouldn't see it.)

## 4. Switch VanLab on (you, in the tracker)
Settings → Customers → **VanLab Holdings**:
1. Price list → **VanLab kits**.
2. First make sure every order you billed by hand has its **GB Invoice #** filled in the Order Log (those orders then refuse to bill again even if they show).
3. VanLab bills start on → **the day after the last cut day you billed by hand** → **Save**. Sheets cut ON the start date count as new; everything cut before it was billed by hand and never shows. (An order fully cut before that date but not yet billed by hand will not show either — bill it by hand.)
4. Untick **Billed outside this app**.
- VanLab jobs don't take design/CAM hours: bill that time with **Re-CAM** on the order. A VanLab job with hours entered shows under "Needs attention" until the hours are deleted from its job card.

## 5. Bill the first real order and compare (you + Claude)
1. Billing → the VanLab Holdings card → the first order that says ready.
2. Open it; check van, ship / pickup / install, sheet count and total against how you'd have typed it by hand.
3. Bill → check the number in QuickBooks → Download → import into QuickBooks → **Imported OK**.
4. Check the Order Log: that order's **GB Invoice #** now holds the number.
If anything is off, stop — Cancel undoes a bill that wasn't imported.

## Later — Eva
When Eva starts billing, all three, or she'll hit a wall somewhere:
1. The live script's `ALLOWED_UIDS` **and** `OWNER_UIDS` (today she gets "sign-in rejected" on these actions).
2. The owner list in `HQ/firestore.rules` (today it lists only one owner) — a rules deploy from the HQ repo.
3. The Billing feature switch in the tracker (Settings › owner switches) with her email.

## Backlog (not this build)
- **ProMaster panel kits priced from the cost sheet** ("don't forget about it", 11/28). Until then, type them with Add a line.
- A "usually N kit sheets" check (needs a tab column).
- Recut or late crate sheets for an order already billed show "already billed" for good — bill them by hand, then mark those sheets **No charge** to clear the row.
