/**
 * CNC Job Tracker endpoint — paste into script.google.com, fill the three
 * constants, then Deploy > New deployment > Web app:
 *   Execute as: Me   |   Who has access: Anyone
 * Later edits: Deploy > Manage deployments > pencil > Version: New version (a "New deployment" mints a new URL the app does not know).
 * Redeploying creates a fresh URL (rotate if the endpoint is ever abused).
 * Print-queue documents (uploadDoc/getDoc) need no constants — the folder is self-created.
 */
const TOKEN              = 'PASTE_TOKEN';
const ARCHIVE_FOLDER_ID  = 'PASTE_ARCHIVE_FOLDER_ID';
const LOG_SPREADSHEET_ID = 'PASTE_LOG_SPREADSHEET_ID';
const ORDER_LOG_SPREADSHEET_ID = 'PASTE_ORDER_LOG_SPREADSHEET_ID';
const FIREBASE_API_KEY         = 'PASTE_FIREBASE_API_KEY';
// Sticker Feed sheet (Entity Store copies order, customer, van, kit into it). Same
// layout as the Order Log. While this starts with PASTE the feed is skipped.
const FEED_SPREADSHEET_ID      = 'PASTE_FEED_SPREADSHEET_ID';
const FEED_STALE_MS            = 2 * 60 * 60 * 1000;
const PACKING_FOLDER_ID = 'PASTE_PACKING_FOLDER_ID';
// Optional allowlist: empty = any signed-in user of this Firebase project;
// non-empty = only these uids (paste from Firebase console → Authentication
// → Users) — recommended because Email/Password signup may be open.
const ALLOWED_UIDS = [];
// Owners (Travis, Eva): the only uids whose rows may carry Invoice # / PO # / Billed
// (columns K, L, N). Paste from Firebase console → Authentication → Users. Empty = nobody.
const OWNER_UIDS = [];
const ORDER_LOG_TAB        = 'Order Log';
const ORDER_LOG_HEADER_ROW = 4;   // data starts on sheet row 5

// Rows route to the tab named after each row's Customer, created on first use. Rows with no
// customer land in UNASSIGNED_TAB. Columns are only ever ADDED at the right-hand end: the
// Orville mirror (Orville - Season 4!A:L) and this script both address columns by position.
const LOG_HEADER = ['Sheet', 'Job', 'Total Time', 'Toolpath Count', 'Has V-bit',
  'Completed Time', 'Operator', 'Final Notes', 'Archive Link', 'Customer',
  'Invoice #', 'PO #', 'Sheet Key', 'Billed'];
// 0-based column positions in a LOG_HEADER-wide row.
const LOG_COL = { sheet: 0, job: 1, totalTime: 2, toolpathCount: 3, hasVbit: 4, completedTime: 5, operator: 6,
  notes: 7, archiveLink: 8, customer: 9, invoice: 10, po: 11, key: 12, billed: 13 };
const UNASSIGNED_TAB = 'Unassigned';

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonOut({ ok: false, error: 'invalid JSON' });
  }
  if (TOKEN.startsWith('PASTE')) {
    return jsonOut({ ok: false, error: 'endpoint not configured: TOKEN is still a placeholder' });
  }
  if (!body || body.token !== TOKEN) {
    return jsonOut({ ok: false, error: 'bad token' });
  }
  try {
    if (body.action === 'archive')     return jsonOut(archiveSheet(body));
    if (body.action === 'appendRows')  return jsonOut(appendRowsLocked(body));
    if (body.action === 'upsertRows')  return jsonOut(upsertRowsLocked(body));
    if (body.action === 'lookupOrder') return jsonOut(lookupOrder(body));
    if (body.action === 'getPackingPdf') return jsonOut(getPackingPdf(body));
    if (body.action === 'uploadDoc')   return jsonOut(uploadDoc(body));
    if (body.action === 'getDoc')      return jsonOut(getDoc(body));
    if (body.action === 'vanlabPrices')     return jsonOut(vanlabPrices(body));
    if (body.action === 'vanlabOrder')      return jsonOut(vanlabOrder(body));
    if (body.action === 'vanlabSetInvoice') return jsonOut(vanlabSetInvoice(body));
    return jsonOut({ ok: false, error: 'unknown action' });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function archiveSheet(body) {
  if (!body.fileName || !body.html) {
    return { ok: false, error: 'missing fileName or html' };
  }
  const root    = DriveApp.getFolderById(ARCHIVE_FOLDER_ID);
  const jobName = String(body.jobName || '').trim() || 'Unknown Job';
  // Lock only the find-or-create-folder step — the only part that races when
  // multiple sheets from the same job upload in parallel. The file write
  // itself (the slow part) runs unlocked so a big batch upload doesn't queue
  // every sheet behind one global lock and blow the client's 20s timeout.
  const lock = LockService.getScriptLock();
  let jobFolder;
  try {
    lock.waitLock(30000);
    const folders = root.getFoldersByName(jobName);
    jobFolder = folders.hasNext() ? folders.next() : root.createFolder(jobName);
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
  // Overwrite in place so the Drive file ID (and any links already exported
  // into old log rows) survives a re-upload of the same sheet.
  const existing = jobFolder.getFilesByName(body.fileName);
  let file;
  if (existing.hasNext()) {
    file = existing.next();
    file.setContent(body.html);
  } else {
    file = jobFolder.createFile(body.fileName, body.html, 'text/html');
  }
  // Direct-download link, not file.getUrl() — Drive's preview page shows HTML
  // files as source code rather than rendering them, so a "view" link can't
  // open them as a page. This link downloads the file instead; opening the
  // download does render correctly (the sheets are self-contained HTML).
  return { ok: true, url: 'https://drive.google.com/uc?export=download&id=' + file.getId() };
}

function appendRowsLocked(body) {
  // Full-duration lock here, unlike archiveSheet — concurrent exports must
  // not race on the same getLastRow()/setValues() range.
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    return appendRows(body);
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function appendRows(body) {
  const rows = body.rows;
  if (!Array.isArray(rows) || !rows.length) {
    return { ok: false, error: 'no rows' };
  }
  if (!rows.every(function (r) { return Array.isArray(r) && (r.length === 9 || r.length === 10); })) {
    return { ok: false, error: 'rows must be 9 or 10 columns' };
  }
  // Pad legacy 9-column rows (pre-Customer clients) to 10 so every group is
  // rectangular for setValues; the Customer cell just stays blank.
  const padded = rows.map(function (r) { return r.length === 9 ? r.concat(['']) : r; });
  const ss = SpreadsheetApp.openById(LOG_SPREADSHEET_ID);
  const groups = groupRowsByCustomer(padded);
  let appended = 0;
  // Real exports carry one customer per batch (one group); multi-group writes are not atomic on failure.
  Object.keys(groups).forEach(function (customer) {
    const sheet = findOrCreateCustomerTab(ss, customer);
    const values = groups[customer].map(function (r) { return r.map(String); });
    sheet.getRange(sheet.getLastRow() + 1, 1, values.length, values[0].length).setValues(values);
    appended += values.length;
  });
  return { ok: true, appended: appended };
}

function groupRowsByCustomer(rows) {
  const groups = Object.create(null);
  rows.forEach(function (r) {
    const customer = String(r[9] == null ? '' : r[9]).trim() || UNASSIGNED_TAB;
    (groups[customer] || (groups[customer] = [])).push(r);
  });
  return groups;
}

/**
 * upsertRows — Phase 1 of the customer-billing redesign (CNC_WebApp spec 2026-10-04 §6.2).
 * ONE row per sheet, matched by Sheet Key (column M); a pre-Phase-1 row with blank M is
 * matched on exact (Job, Sheet) and claimed. Verifies the Firebase ID token; rows that carry
 * invoice / po / billed are accepted only from OWNER_UIDS. Full-duration lock like appendRows.
 */
function upsertRowsLocked(body) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    return upsertRows(body);
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function upsertRows(body) {
  if (FIREBASE_API_KEY.startsWith('PASTE')) {
    return { ok: false, error: 'endpoint not configured: FIREBASE_API_KEY is still a placeholder' };
  }
  const auth = verifyFirebaseIdToken(body.idToken);
  if (!auth.ok) return auth;
  const rows = body.rows;
  if (!Array.isArray(rows) || !rows.length) return { ok: false, error: 'no rows' };
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!r || typeof r !== 'object' || Array.isArray(r) || !logStr_(r.key)) return { ok: false, error: 'row ' + (i + 1) + ' has no key' };
  }
  const carriesBilling = rows.some(function (r) { return logHasValue_(r.invoice) || logHasValue_(r.po) || logHasValue_(r.billed); });
  if (carriesBilling && OWNER_UIDS.indexOf(auth.uid) === -1) return { ok: false, error: 'owner only' };

  const ss = SpreadsheetApp.openById(LOG_SPREADSHEET_ID);
  const groups = Object.create(null);
  rows.forEach(function (r) {
    const customer = logStr_(r.customer) || UNASSIGNED_TAB;
    (groups[customer] || (groups[customer] = [])).push(r);
  });
  var updated = 0, appended = 0, claimed = 0;
  Object.keys(groups).forEach(function (customer) {
    const sheet = findOrCreateCustomerTab(ss, customer);
    logEnsureHeaders_(sheet);
    const values = sheet.getDataRange().getValues();          // values[i] is sheet row i + 1
    var nextRow = sheet.getLastRow() + 1;                       // next free row; tracked locally so appends don't force a flush each
    const byKey = Object.create(null), byJobSheet = Object.create(null);
    for (var i = 1; i < values.length; i++) {
      const key = logStr_(values[i][LOG_COL.key]);
      if (key) { if (byKey[key] === undefined) byKey[key] = i; }
      else { const js = logJobSheetKey_(values[i][LOG_COL.job], values[i][LOG_COL.sheet]); if (byJobSheet[js] === undefined) byJobSheet[js] = i; }
    }
    groups[customer].forEach(function (r) {
      const key = logStr_(r.key);
      var idx = byKey[key], isClaim = false;
      if (idx === undefined) {
        const js = logJobSheetKey_(r.job, r.sheet);
        idx = byJobSheet[js];
        if (idx !== undefined) { isClaim = true; delete byJobSheet[js]; }   // one claim per legacy row
      }
      if (idx === undefined) {
        const fresh = logNewRow_(r);
        sheet.getRange(nextRow, 1, 1, LOG_HEADER.length).setValues([fresh]);
        nextRow++;
        values.push(fresh);
        byKey[key] = values.length - 1;
        appended++;
      } else {
        const merged = logMergeRow_(values[idx], r);
        sheet.getRange(idx + 1, 1, 1, LOG_HEADER.length).setValues([merged]);
        values[idx] = merged;
        byKey[key] = idx;
        if (isClaim) claimed++; else updated++;
      }
    });
  });
  return { ok: true, updated: updated, appended: appended, claimed: claimed };
}

// On an EXISTING tab: appends columns at the right end if it is narrower than LOG_HEADER, and
// fills only BLANK header cells K1–N1. Never touches A1–J1, never inserts mid-sheet, never renames.
function logEnsureHeaders_(sheet) {
  const need = LOG_HEADER.length;
  const have = sheet.getMaxColumns();
  if (have < need) sheet.insertColumnsAfter(have, need - have);
  logTextKeyColumn_(sheet);
  const range = sheet.getRange(1, 1, 1, need);
  const header = range.getValues()[0];
  var changed = false;
  for (var i = LOG_COL.invoice; i < need; i++) {
    if (logStr_(header[i]) === '') { header[i] = LOG_HEADER[i]; changed = true; }
  }
  if (changed) range.setValues([header]);
}

// Sheet Key (column M) must be plain text: keys are base-36, so one like "12e5" would otherwise be
// converted to a number by setValues and never match again (a new row every export). Idempotent.
function logTextKeyColumn_(sheet) {
  sheet.getRange(1, LOG_COL.key + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
}

function logStr_(v) { return v == null ? '' : String(v).trim(); }
function logHasValue_(v) { return v !== undefined && v !== null; }
function logJobSheetKey_(job, sheetName) { return logStr_(job) + '\u0000' + logStr_(sheetName); }

function logNewRow_(r) {
  const row = [];
  for (var i = 0; i < LOG_HEADER.length; i++) row.push('');
  logWriteCoreCells_(row, r);
  row[LOG_COL.completedTime] = logStr_(r.completedTime);
  row[LOG_COL.notes] = logStr_(r.notes);
  logWriteBillingCells_(row, r);
  return row;
}

// A–E, G, I, J, M: always from the payload.
function logWriteCoreCells_(row, r) {
  row[LOG_COL.sheet] = logStr_(r.sheet);
  row[LOG_COL.job] = logStr_(r.job);
  row[LOG_COL.totalTime] = logStr_(r.totalTime);
  row[LOG_COL.toolpathCount] = logStr_(r.toolpathCount);
  row[LOG_COL.hasVbit] = logStr_(r.hasVbit);
  row[LOG_COL.operator] = logStr_(r.operator);
  row[LOG_COL.archiveLink] = logStr_(r.archiveLink);
  row[LOG_COL.customer] = logStr_(r.customer);
  row[LOG_COL.key] = logStr_(r.key);
}

// K, L, N: only when the payload carries them (owner-only, checked above).
function logWriteBillingCells_(row, r) {
  if (logHasValue_(r.invoice)) row[LOG_COL.invoice] = logStr_(r.invoice);
  if (logHasValue_(r.po)) row[LOG_COL.po] = logStr_(r.po);
  if (logHasValue_(r.billed)) row[LOG_COL.billed] = logStr_(r.billed);
}

// Returns exactly LOG_HEADER.length (A–N) cells: a tab wider than N keeps its extra columns
// untouched because callers write back only that many.
function logMergeRow_(existing, r) {
  const row = existing.slice(0, LOG_HEADER.length);
  while (row.length < LOG_HEADER.length) row.push('');
  logWriteCoreCells_(row, r);
  const invoiceSet = logStr_(row[LOG_COL.invoice]) !== '';
  if (!invoiceSet) {
    row[LOG_COL.completedTime] = logStr_(r.completedTime);
    row[LOG_COL.notes] = logStr_(r.notes);
  } else {
    // Billed row: the cut time it was priced on is frozen. A different incoming time is a
    // re-cut — record it in the notes without moving F (spec §6.2).
    const incoming = logStr_(r.completedTime);
    if (incoming && !logSameMoment_(row[LOG_COL.completedTime], incoming)) {
      const note = 'Re-cut ' + incoming;
      const notes = logStr_(row[LOG_COL.notes]);
      if (notes.indexOf(note) === -1) row[LOG_COL.notes] = notes ? notes + ' · ' + note : note;
    }
  }
  logWriteBillingCells_(row, r);
  return row;
}

// Sheets may have auto-converted a typed "Oct 1, 2026, 9:12 AM" into a Date; Chrome writes a
// narrow no-break space before AM/PM. Compare as moments when both parse, else as text.
// (logIsDate_ uses toString, not instanceof, so it also works across script realms.)
function logIsDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
function logSameMoment_(cell, incoming) {
  const a = logToMoment_(cell), b = logToMoment_(incoming);
  if (a !== null && b !== null) return Math.abs(a - b) < 60000;
  return logNormalizeTimeText_(cell) === logNormalizeTimeText_(incoming);
}
function logNormalizeTimeText_(v) {
  return (logIsDate_(v) ? v.toString() : logStr_(v)).replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();
}
function logToMoment_(v) {
  if (logIsDate_(v)) return isNaN(v.getTime()) ? null : v.getTime();
  const t = new Date(logNormalizeTimeText_(v)).getTime();
  return isNaN(t) ? null : t;
}

function findOrCreateCustomerTab(ss, customer) {
  // Match on the sanitized name: tabs only ever exist under sanitized names,
  // so this also lets "A/B Sets" find a previously created "A-B Sets" tab.
  const wanted = sanitizeTabName(customer);
  const target = wanted.toLowerCase();
  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].getName().trim().toLowerCase() === target) return sheets[i];
  }
  const sheet = ss.insertSheet(wanted, sheets.length);
  logTextKeyColumn_(sheet);
  sheet.getRange(1, 1, 1, LOG_HEADER.length).setValues([LOG_HEADER]);
  sheet.setFrozenRows(1);
  return sheet;
}

function sanitizeTabName(name) {
  // Sheets forbids / \ ? * [ ] in tab names and a leading apostrophe; caps at 100 chars.
  const cleaned = String(name)
    .trim()
    .replace(/[\/\\?*\[\]]/g, '-')
    .replace(/^'/, '-');
  return (cleaned || UNASSIGNED_TAB).slice(0, 100);
}

/**
 * Look up ONE order: the Sticker Feed first (when configured), then the live
 * VanLab Order Log. Auth note: the repo (and ENDPOINT_CONFIG.token) is public,
 * so this action additionally demands a Firebase ID token and verifies it with
 * Google before reading anything. Returns only the printing fields, delivery
 * ('ship' | 'pickup' | 'install' | null, for the kit card's crate steps),
 * installer ('yes' | 'no' | 'unknown'; only the Sticker Feed's column V can say
 * yes or no), source and feed freshness (or a conflict when the two sources
 * disagree) — no bulk read exists.
 */
function lookupOrder(body) {
  if (ORDER_LOG_SPREADSHEET_ID.startsWith('PASTE') || FIREBASE_API_KEY.startsWith('PASTE')) {
    return { ok: false, error: 'endpoint not configured: order-log constants are still placeholders' };
  }
  const auth = verifyFirebaseIdToken(body.idToken);
  if (!auth.ok) return auth;
  const wanted = normalizeOrderId(body.orderNum);
  if (!wanted) return { ok: false, error: 'missing orderNum' };
  const feedOn = !FEED_SPREADSHEET_ID.startsWith('PASTE');
  if (!feedOn) {
    const only = readOrderLogOrder_(wanted, false);
    if (only.state === 'found') {
      return { ok: true, order: Object.assign(orderFields_(only.row), { delivery: only.delivery, installer: 'unknown' }) };
    }
    if (only.state === 'unreadable') return { ok: false, error: only.error };
    return { ok: false, error: 'order ' + String(body.orderNum) + ' not found in Order Log' };
  }

  const feed = readFeedOrder_(wanted);
  const log = readOrderLogOrder_(wanted, true);
  const logOrder = log.state === 'found' ? Object.assign(orderFields_(log.row), { delivery: log.delivery }) : null;

  if (!feed.order) {
    if (logOrder) {
      logOrder.installer = 'unknown';
      logOrder.source = 'orderLog';
      logOrder.feedUpdatedAt = feed.updatedAt;
      logOrder.feedStale = feed.stale;
      logOrder.orderLogChecked = true;
      return { ok: true, order: logOrder };
    }
    if (log.state === 'unreadable') {
      if (log.thrown) throw log.thrown;
      return { ok: false, error: log.error };
    }
    return { ok: false, error: 'order ' + String(body.orderNum) + ' not found in the sticker feed or the Order Log' };
  }

  const customer = feed.order.customer || (logOrder ? logOrder.customer : '');
  if (logOrder && ordersDisagree_(feed.order, logOrder)) {
    return { ok: true, order: null, conflict: {
      orderNum: feed.order.orderNum,
      customer: customer,
      feed: { vanRaw: feed.order.vanRaw, vanKey: feed.order.vanKey, assembly: feed.order.assembly },
      orderLog: { vanRaw: logOrder.vanRaw, vanKey: logOrder.vanKey, assembly: logOrder.assembly },
      feedUpdatedAt: feed.updatedAt,
      feedStale: feed.stale,
    } };
  }
  return { ok: true, order: {
    orderNum: feed.order.orderNum,
    customer: customer,
    vanRaw: feed.order.vanRaw,
    vanKey: feed.order.vanKey,
    assembly: feed.order.assembly,
    delivery: feed.order.delivery || (logOrder ? logOrder.delivery : null),
    installer: feed.order.installer,
    source: 'feed',
    feedUpdatedAt: feed.updatedAt,
    feedStale: feed.stale,
    orderLogChecked: log.state !== 'unreadable',
  } };
}

function cellText_(v) {
  return String(v == null ? '' : v).trim();
}

// The five printing fields from one sheet row (columns B, C, E, F).
function orderFields_(row) {
  const vanRaw = cellText_(row[4]);
  return {
    orderNum: cellText_(row[1]),
    customer: cellText_(row[2]),
    vanRaw: vanRaw,
    vanKey: parseVanKey(vanRaw),
    assembly: cellText_(row[5]),
  };
}

// 'ship' | 'pickup' | 'install' | null for one row: the "Ship/ Collection/ Install" column, found by its row-4
// header NAME (column K in the Order Log; the CRM copy may differ). No column, or the header twice, is null —
// never an error: the kit card then shows all five steps. Kept out of orderFields_ so billing and the
// feed/Order Log conflict check stay as they were. Uses the VanLab billing block's VL_DELIVERY_HEADER,
// vlFindHeaderCol_, vlParseDelivery_ and vlNorm_ (in the live script since 11/28); the whole body is in a
// try so a missing piece can only blank the delivery, never break the sticker / packing-list lookup.
function deliveryOf_(values, row) {
  try {
    const header = values[ORDER_LOG_HEADER_ROW - 1];
    if (!header) return null;
    const col = vlFindHeaderCol_(header, VL_DELIVERY_HEADER);
    return col === -1 ? null : vlParseDelivery_(row[col]);
  } catch (err) {
    return null;
  }
}

// First data row (row 5 on) whose order number matches exactly, or null.
function findOrderRow_(values, wanted) {
  for (let i = ORDER_LOG_HEADER_ROW; i < values.length; i++) {
    const orderNum = cellText_(values[i][1]);
    if (orderNum && normalizeOrderId(orderNum) === wanted) return values[i];
  }
  return null;
}

// Order Log read for one order. state: 'found' | 'none' | 'unreadable'.
// With catchErrors false a thrown error propagates, as it always did.
function readOrderLogOrder_(wanted, catchErrors) {
  let values;
  try {
    const sheet = SpreadsheetApp.openById(ORDER_LOG_SPREADSHEET_ID).getSheetByName(ORDER_LOG_TAB);
    if (!sheet) return { state: 'unreadable', error: 'Order Log tab not found', thrown: null };
    values = sheet.getDataRange().getValues();
  } catch (err) {
    if (!catchErrors) throw err;
    return { state: 'unreadable', error: 'Order Log could not be read', thrown: err };
  }
  const row = findOrderRow_(values, wanted);
  return row ? { state: 'found', row: row, delivery: deliveryOf_(values, row) } : { state: 'none' };
}

// Sticker Feed column V (index 21): 'Yes' / 'No' = does the order go to an installer.
// Anything else, including a missing cell on an old 21-cell row, is 'unknown'.
// Feed only: Order Log rows use column V for something else.
function installerAnswer_(cell) {
  const t = cellText_(cell).toLowerCase();
  return t === 'yes' ? 'yes' : t === 'no' ? 'no' : 'unknown';
}

// Feed read for one order. Never throws and never logs: any problem is "no row".
// Returns { order: fields | null, updatedAt: ISO or '', stale: boolean }.
function readFeedOrder_(wanted) {
  try {
    const sheet = SpreadsheetApp.openById(FEED_SPREADSHEET_ID).getSheetByName(ORDER_LOG_TAB);
    if (!sheet) return { order: null, updatedAt: '', stale: true };
    const values = sheet.getDataRange().getValues();
    const ms = feedTimeMs_(values.length && values[0] ? values[0][0] : '');
    let order = null;
    for (let i = ORDER_LOG_HEADER_ROW; i < values.length && !order; i++) {
      const num = cellText_(values[i][1]);
      if (!num || normalizeOrderId(num) !== wanted) continue;
      const fields = orderFields_(values[i]);
      fields.installer = installerAnswer_(values[i][21]);
      if (fields.vanRaw && fields.vanKey && fields.assembly) order = Object.assign(fields, { delivery: deliveryOf_(values, values[i]) });
    }
    return {
      order: order,
      updatedAt: ms == null ? '' : new Date(ms).toISOString(),
      stale: ms == null || Date.now() - ms > FEED_STALE_MS,
    };
  } catch (err) {
    return { order: null, updatedAt: '', stale: true };
  }
}

// A1 arrives as a string or a Date. Check for getTime rather than instanceof:
// a Date from Apps Script services is not guaranteed to share this realm.
function feedTimeMs_(v) {
  let ms = NaN;
  if (v && typeof v.getTime === 'function') ms = v.getTime();
  else if (typeof v === 'string' && v.trim()) ms = Date.parse(v.trim());
  return isNaN(ms) ? null : ms;
}

// Disagree only when both sides have the value and it differs. Never compares van wording.
function ordersDisagree_(feedOrder, logOrder) {
  if (feedOrder.vanKey && logOrder.vanKey && feedOrder.vanKey !== logOrder.vanKey) return true;
  const a = feedOrder.assembly.toLowerCase();
  const b = logOrder.assembly.toLowerCase();
  return !!(a && b && a !== b);
}

function normalizeOrderId(id) {
  return String(id == null ? '' : id).trim().replace(/^#/, '').toLowerCase();
}

// Mirrors parse_van_key in the Python tools' order_data.py.
function parseVanKey(vanRaw) {
  const text = String(vanRaw == null ? '' : vanRaw).trim();
  if (!text) return null;
  const m = text.match(/^\s*(\d+)/);
  if (m) return m[1];
  if (text.toUpperCase().indexOf('SUV') === 0) return 'SUV01';
  return null;
}

/**
 * Serve ONE packing-list template PDF from the designated Drive folder.
 * Same auth posture as lookupOrder: the repo-public TOKEN is junk filtering
 * only, so a Firebase ID token is verified before Drive is touched. Serves
 * by exact filename, only from PACKING_FOLDER_ID — no listing action exists
 * (the templates are VanLab's proprietary product docs).
 */
function getPackingPdf(body) {
  if (PACKING_FOLDER_ID.startsWith('PASTE') || FIREBASE_API_KEY.startsWith('PASTE')) {
    return { ok: false, error: 'endpoint not configured: packing constants are still placeholders' };
  }
  const auth = verifyFirebaseIdToken(body.idToken);
  if (!auth.ok) return auth;
  const fileName = String(body.fileName == null ? '' : body.fileName).trim();
  if (!fileName) return { ok: false, error: 'missing fileName' };
  const files = DriveApp.getFolderById(PACKING_FOLDER_ID).getFilesByName(fileName);
  if (!files.hasNext()) {
    return { ok: false, error: "packing list '" + fileName + "' not found in the library folder" };
  }
  return { ok: true, pdfBase64: Utilities.base64Encode(files.next().getBlob().getBytes()) };
}

/**
 * Print-queue documents (the Job Tracker's "To Print" panel). Files live in
 * one Drive folder this script creates on first use and remembers in a script
 * property — nothing to paste. Both actions verify the Firebase ID token
 * before touching Drive, like getPackingPdf. getDoc only serves files whose
 * parent is that folder: the script runs as the owner, so without that guard
 * any allowlisted user could pull any file id in the owner's Drive.
 */
const PRINT_QUEUE_FOLDER_NAME = 'CNC Print Queue';
const PRINT_QUEUE_FOLDER_PROP = 'PRINT_QUEUE_FOLDER_ID';
const DOC_MAX_BASE64_CHARS    = 14000000;   // ≈10 MB decoded — the same cap the client enforces

function printQueueFolder() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty(PRINT_QUEUE_FOLDER_PROP);
  if (id) return DriveApp.getFolderById(id);
  // Same lock pattern as archiveSheet: only the create step races.
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    id = props.getProperty(PRINT_QUEUE_FOLDER_PROP);   // re-check under the lock
    if (!id) {
      const folder = DriveApp.createFolder(PRINT_QUEUE_FOLDER_NAME);
      props.setProperty(PRINT_QUEUE_FOLDER_PROP, folder.getId());
      return folder;
    }
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
  return DriveApp.getFolderById(id);
}

function uploadDoc(body) {
  if (FIREBASE_API_KEY.startsWith('PASTE')) {
    return { ok: false, error: 'endpoint not configured: FIREBASE_API_KEY is still a placeholder' };
  }
  const auth = verifyFirebaseIdToken(body.idToken);
  if (!auth.ok) return auth;
  const fileName = String(body.fileName == null ? '' : body.fileName).trim();
  const base64   = String(body.base64 == null ? '' : body.base64);
  if (!fileName || !base64) return { ok: false, error: 'missing fileName or base64' };
  if (base64.length > DOC_MAX_BASE64_CHARS) return { ok: false, error: fileName + ' is over the 10 MB limit' };
  const bytes = Utilities.base64Decode(base64);
  // Apps Script bytes are signed (-128..127); mask before comparing.
  const head = bytes.slice(0, 5).map(function (b) { return String.fromCharCode(b & 0xff); }).join('');
  if (head !== '%PDF-') return { ok: false, error: fileName + " isn't a PDF" };
  const file = printQueueFolder().createFile(Utilities.newBlob(bytes, 'application/pdf', fileName));
  return { ok: true, fileId: file.getId() };
}

function getDoc(body) {
  if (FIREBASE_API_KEY.startsWith('PASTE')) {
    return { ok: false, error: 'endpoint not configured: FIREBASE_API_KEY is still a placeholder' };
  }
  const auth = verifyFirebaseIdToken(body.idToken);
  if (!auth.ok) return auth;
  const fileId = String(body.fileId == null ? '' : body.fileId).trim();
  if (!fileId) return { ok: false, error: 'missing fileId' };
  const folderId = printQueueFolder().getId();
  let file;
  try { file = DriveApp.getFileById(fileId); } catch (e) { return { ok: false, error: 'document not found' }; }
  const parents = file.getParents();
  let inFolder = false;
  while (parents.hasNext()) {
    if (parents.next().getId() === folderId) { inFolder = true; break; }
  }
  if (!inFolder) return { ok: false, error: 'not a print-queue file' };
  return { ok: true, pdfBase64: Utilities.base64Encode(file.getBlob().getBytes()) };
}

function verifyFirebaseIdToken(idToken) {
  if (!idToken) return { ok: false, error: 'missing idToken' };
  const res = UrlFetchApp.fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_API_KEY,
    { method: 'post', contentType: 'application/json',
      payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return { ok: false, error: 'sign-in rejected' };
  let data;
  try { data = JSON.parse(res.getContentText()); } catch (e) { return { ok: false, error: 'sign-in rejected' }; }
  if (!data.users || !data.users.length) return { ok: false, error: 'sign-in rejected' };
  const uid = data.users[0].localId;
  if (ALLOWED_UIDS.length && ALLOWED_UIDS.indexOf(uid) === -1) return { ok: false, error: 'sign-in rejected' };
  return { ok: true, uid: uid };
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * VanLab billing actions (CNC_WebApp ticket 03; vanlab-billing-crm ticket 03). Owner-only: the
 * tracker's VanLab bill reads the cost sheet's "Tracker prices" tab (vanlabPrices) and one order
 * row of the STICKER FEED's "Order Log" tab (vanlabOrder: the CRM copy Entity Store refreshes every
 * 15 minutes; refused when A1 is older than FEED_STALE_MS). vanlabSetInvoice never writes the Order
 * Log or the feed's Order Log tab: it appends [time, order, invoice] to the feed spreadsheet's
 * "Invoiced" tab, and Entity Store copies that number into the CRM. Each action checks its
 * constants are pasted, verifies the Firebase ID token, then demands an OWNER_UIDS uid.
 * Never returns the customer name, email or any column not listed below.
 * Order numbers are compared as plain digits (vlOrderDigits_: "#", "VL-" and leading zeros dropped;
 * anything else never matches), the same way Entity Store matches an Invoiced row to a CRM order.
 * To paste into the live script (never the whole repo file):
 *   1. every constant below (COST_SHEET_SPREADSHEET_ID with the real id, TRACKER_PRICES_TAB,
 *      INVOICED_TAB, INVOICED_HEADER, every VL_*) and every vl* function, vanlabPrices, vanlabOrder,
 *      vanlabSetInvoice;
 *   2. the three "body.action === 'vanlab…'" lines in doPost;
 *   3. the owner uids in OWNER_UIDS (empty = nobody). If ALLOWED_UIDS is not empty an owner must
 *      be on that list too, or verifyFirebaseIdToken turns them away before the owner check.
 * They rely on pieces the live script already has: FEED_SPREADSHEET_ID, FEED_STALE_MS, ORDER_LOG_TAB,
 * ORDER_LOG_HEADER_ROW, FIREBASE_API_KEY, OWNER_UIDS, ALLOWED_UIDS, cellText_, orderFields_,
 * parseVanKey, feedTimeMs_, verifyFirebaseIdToken.
 */
const COST_SHEET_SPREADSHEET_ID = 'PASTE_COST_SHEET_SPREADSHEET_ID';
const TRACKER_PRICES_TAB        = 'Tracker prices';
const INVOICED_TAB    = 'Invoiced';
const INVOICED_HEADER = ['Time', 'Order', 'Invoice'];
const VL_STALE_ERROR  = "The CRM copy is more than 2 hours old — check Entity Store's 15-minute run";
// A feed time further ahead of now than this is not a real "just written": refuse it like a stale one.
const VL_FUTURE_SLACK_MS = 5 * 60 * 1000;
const VL_DELIVERY_HEADER = 'Ship/ Collection/ Install';
const VL_CRATE_HEADER    = 'Shipping Crate RQD?';
const VL_INVOICE_HEADER  = 'GB Invoice #';
// orderFields_ reads columns B, E, F by POSITION. These are the row-4 headers those positions must
// carry; if a column is inserted the guard in vlReadOrderRows_ refuses instead of returning wrong data.
// The first name of each list is what the Sticker Feed's row 4 really says (typed once when the feed
// was made: "Order #", "Van", "Kit"); the second is the real Order Log's name for the same column,
// accepted so retyping the feed's headers to match the Order Log never breaks billing.
const VL_ORDERNUM_HEADERS = ['Order #', 'VanLab Order Number'];
const VL_VAN_HEADERS      = ['Van', 'Customer Van'];
const VL_ASSEMBLY_HEADERS = ['Kit', 'Kit Level/Assembly Number (Link)'];

// Placeholder check, then sign-in, then owner. Returns null when the caller may proceed.
function vlGate_(body, sheetId) {
  if (sheetId.startsWith('PASTE') || FIREBASE_API_KEY.startsWith('PASTE')) {
    return { ok: false, error: 'endpoint not configured: VanLab billing constants are still placeholders' };
  }
  const auth = verifyFirebaseIdToken(body.idToken);
  if (!auth.ok) return auth;
  if (OWNER_UIDS.indexOf(auth.uid) === -1) return { ok: false, error: 'owner only' };
  return null;
}

// An order number as plain digits with no leading zeros, or '' when it is not one. Accepts "#1213",
// "VL-01213", 1213. Text that is not digits ("12a", "=1+1", 12.5) is '' and so never matches a row
// and is never written to the Invoiced tab.
function vlOrderDigits_(v) {
  if (v != null && typeof v === 'object') return '';
  const m = cellText_(v).replace(/^#/, '').replace(/^vl-/i, '').match(/^\d{1,10}$/);
  return m ? m[0].replace(/^0+/, '') : '';
}

// Header / label compare key: text, all whitespace removed, lower case.
function vlNorm_(s) {
  return String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase();
}

// A finite number or null. Never Number(): Number('') is 0 and a blank price must stay blank.
function vlNumOrNull_(v) {
  return (typeof v === 'number' && isFinite(v)) ? v : null;
}

// 0-based column of the header named `name`; -1 when absent; throws when named twice.
function vlFindHeaderCol_(headerRow, name) {
  const want = vlNorm_(name);
  let found = -1;
  for (let i = 0; i < headerRow.length; i++) {
    if (vlNorm_(headerRow[i]) !== want) continue;
    if (found !== -1) throw new Error('Two columns are named "' + name + '"');
    found = i;
  }
  return found;
}

function vlParseDelivery_(v) {
  const n = vlNorm_(v);
  if (n === 'ship') return 'ship';
  if (n === 'collect' || n === 'collection') return 'pickup';
  if (n === 'install') return 'install';
  return null;
}

function vlParseCrate_(v) {
  const n = vlNorm_(v);
  if (n === 'yes') return true;
  if (n === 'no') return false;
  return null;
}

// 'write' (cell blank) | 'same' (already this number) | 'conflict' (holds something else).
function vlSetDecision_(cellValue, invoiceNumber) {
  const have = cellText_(cellValue);
  if (have === '') return 'write';
  return have === String(invoiceNumber) ? 'same' : 'conflict';
}

// The tab's grid -> { rates, vans } in the shape js/vanlab-pricing.js priceOrder takes.
function vlReadPrices_(values) {
  const rateLabels = [
    ['Cutting, per sheet', 'cutPerSheet'],
    ['Crate plywood, per sheet', 'cratePlywoodPerSheet'],
    ['Crate plywood sheets per crate', 'cratePlywoodSheets'],
    ['Re-CAM, per hour', 'recamPerHour'],
  ];
  const rates = {};
  rateLabels.forEach(function (pair) {
    const want = vlNorm_(pair[0]);
    let hit = -1;
    for (let i = 0; i < values.length; i++) {
      if (vlNorm_(values[i][0]) !== want) continue;
      if (hit !== -1) throw new Error('Tracker prices: "' + pair[0] + '" is in column A twice');
      hit = i;
    }
    if (hit === -1) throw new Error('Tracker prices: no "' + pair[0] + '" row in column A');
    rates[pair[1]] = vlNumOrNull_(values[hit][1]);
  });

  let headerIdx = -1;
  for (let i = 0; i < values.length; i++) {
    if (vlNorm_(values[i][0]) === 'vannumber') { headerIdx = i; break; }
  }
  if (headerIdx === -1) throw new Error('Tracker prices: no "Van number" header row');
  const header = values[headerIdx];
  const col = {};
  [['vanKey', 'Van number'], ['vanName', 'Van'], ['pricedAs', 'Priced as (Sheet1 column)'],
   ['hardware', 'Hardware'], ['laborShip', 'Labor, ship or pickup'], ['laborInstall', 'Labor, install'],
   ['crateSheets', 'Crate sheets']].forEach(function (pair) {
    const c = vlFindHeaderCol_(header, pair[1]);
    if (c === -1) throw new Error('Tracker prices: no "' + pair[1] + '" column');
    col[pair[0]] = c;
  });

  const vans = {};
  for (let i = headerIdx + 1; i < values.length; i++) {
    const row = values[i];
    const vanKey = cellText_(row[col.vanKey]);
    if (!vanKey) continue;
    if (Object.prototype.hasOwnProperty.call(vans, vanKey)) {
      throw new Error('Tracker prices: van number ' + vanKey + ' is on two rows');
    }
    vans[vanKey] = {
      vanKey: vanKey,
      vanName: cellText_(row[col.vanName]),
      pricedAs: cellText_(row[col.pricedAs]),
      hardware: vlNumOrNull_(row[col.hardware]),
      laborShip: vlNumOrNull_(row[col.laborShip]),
      laborInstall: vlNumOrNull_(row[col.laborInstall]),
      crateSheets: vlNumOrNull_(row[col.crateSheets]),
    };
  }
  return { rates: rates, vans: vans };
}

// One Order Log row -> the billing fields only (no customer).
function vlOrderFromRow_(row, cols) {
  const f = orderFields_(row);
  const inv = cellText_(row[cols.invoice]);
  return {
    orderNum: f.orderNum,
    vanKey: f.vanKey,
    vanRaw: f.vanRaw,
    assembly: f.assembly,
    delivery: vlParseDelivery_(row[cols.delivery]),
    crateRequired: vlParseCrate_(row[cols.crate]),
    gbInvoice: inv === '' ? null : inv,
  };
}

// Reads the Sticker Feed's Order Log tab and collects EVERY row for the order. Returns
// { error } | { ss, sheet, cols, matches: [{ index, row }] } where index is the 0-based grid index.
function vlReadOrderRows_(wanted) {
  const ss = SpreadsheetApp.openById(FEED_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(ORDER_LOG_TAB);
  if (!sheet) return { error: 'The CRM copy has no Order Log tab' };
  const values = sheet.getDataRange().getValues();
  const ms = feedTimeMs_(values.length && values[0] ? values[0][0] : '');
  const age = ms == null ? null : Date.now() - ms;
  if (age == null || age > FEED_STALE_MS || age < -VL_FUTURE_SLACK_MS) return { error: VL_STALE_ERROR };
  const header = values[ORDER_LOG_HEADER_ROW - 1];
  if (!header) return { error: 'The CRM copy has no header row' };
  const positional = [[1, 'B', VL_ORDERNUM_HEADERS], [4, 'E', VL_VAN_HEADERS], [5, 'F', VL_ASSEMBLY_HEADERS]];
  for (let p = 0; p < positional.length; p++) {
    const have = vlNorm_(header[positional[p][0]]);
    const names = positional[p][2];
    if (!names.some(function (n) { return vlNorm_(n) === have; })) {
      return { error: 'CRM copy column ' + positional[p][1] + ' is not "' + names[0] + '" — the columns have moved' };
    }
  }
  const cols = {};
  try {
    [['delivery', VL_DELIVERY_HEADER], ['crate', VL_CRATE_HEADER], ['invoice', VL_INVOICE_HEADER]].forEach(function (pair) {
      const c = vlFindHeaderCol_(header, pair[1]);
      if (c === -1) throw new Error('CRM copy: no "' + pair[1] + '" column');
      cols[pair[0]] = c;
    });
  } catch (err) {
    return { error: String(err && err.message ? err.message : err) };
  }
  const matches = [];
  for (let i = ORDER_LOG_HEADER_ROW; i < values.length; i++) {
    if (vlOrderDigits_(values[i][1]) === wanted) matches.push({ index: i, row: values[i] });
  }
  return { ss: ss, sheet: sheet, cols: cols, matches: matches };
}

function vanlabPrices(body) {
  const refused = vlGate_(body, COST_SHEET_SPREADSHEET_ID);
  if (refused) return refused;
  const sheet = SpreadsheetApp.openById(COST_SHEET_SPREADSHEET_ID).getSheetByName(TRACKER_PRICES_TAB);
  if (!sheet) return { ok: false, error: 'Tracker prices tab not found' };
  try {
    return { ok: true, prices: vlReadPrices_(sheet.getDataRange().getValues()) };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

function vanlabOrder(body) {
  const refused = vlGate_(body, FEED_SPREADSHEET_ID);
  if (refused) return refused;
  if (!cellText_(body.orderNum)) return { ok: false, error: 'missing orderNum' };
  const wanted = vlOrderDigits_(body.orderNum);
  if (!wanted) return { ok: true, notFound: true };   // every CRM order number is digits
  const read = vlReadOrderRows_(wanted);
  if (read.error) return { ok: false, error: read.error };
  if (read.matches.length === 0) return { ok: true, notFound: true };
  if (read.matches.length > 1) return { ok: false, error: 'Order ' + wanted + ' is on ' + read.matches.length + ' rows of the CRM copy' };
  return { ok: true, order: vlOrderFromRow_(read.matches[0].row, read.cols) };
}

function vanlabSetInvoice(body) {
  const refused = vlGate_(body, FEED_SPREADSHEET_ID);
  if (refused) return refused;
  if (!cellText_(body.orderNum)) return { ok: false, error: 'missing orderNum' };
  const wanted = vlOrderDigits_(body.orderNum);
  if (!wanted) return { ok: false, error: 'bad orderNum' };
  const raw = body.invoiceNumber;
  const text = typeof raw === 'number' ? String(raw) : (typeof raw === 'string' ? raw.trim() : '');
  const invoice = /^\d{1,6}$/.test(text) ? Number(text) : 0;
  if (invoice < 1 || invoice > 999999) return { ok: false, error: 'bad invoiceNumber' };
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
    const read = vlReadOrderRows_(wanted);
    if (read.error) return { ok: false, error: read.error };
    if (read.matches.length === 0) return { ok: false, error: 'Order ' + wanted + ' not found in the CRM copy' };
    if (read.matches.length > 1) return { ok: false, error: 'Order ' + wanted + ' is on ' + read.matches.length + ' rows of the CRM copy' };
    const have = vlSetDecision_(read.matches[0].row[read.cols.invoice], invoice);
    if (have === 'same') return { ok: true, written: false };
    if (have === 'conflict') return { ok: false, error: 'The CRM already shows invoice ' + cellText_(read.matches[0].row[read.cols.invoice]) + ' for this order' };
    // The queue tab: one row per Imported OK. Entity Store copies it into the CRM.
    let queue = read.ss.getSheetByName(INVOICED_TAB);
    if (!queue) {
      queue = read.ss.insertSheet(INVOICED_TAB);   // the header goes on below (blank tab)
    }
    let rows = queue.getDataRange().getValues();
    const blankTab = rows.every(function (r) { return r.every(function (c) { return cellText_(c) === ''; }); });
    if (blankTab) {   // a tab made by hand, or one whose header write failed: never put data on line 1
      queue.getRange('A:B').setNumberFormat('@');
      queue.appendRow(INVOICED_HEADER);
      rows = [INVOICED_HEADER];
    }
    for (let c = 0; c < INVOICED_HEADER.length; c++) {
      if (vlNorm_(rows[0][c]) !== vlNorm_(INVOICED_HEADER[c])) {
        return { ok: false, error: 'The Invoiced tab of the CRM copy does not start Time | Order | Invoice — fix it by hand' };
      }
    }
    // Read EVERY row for this order before deciding: one row with another number refuses, even
    // when a row with this number sits above it.
    let already = false;
    for (let i = 1; i < rows.length; i++) {   // row 0 is the header
      if (vlOrderDigits_(rows[i][1]) !== wanted) continue;
      const d = vlSetDecision_(rows[i][2], invoice);
      if (d === 'conflict') return { ok: false, error: 'The CRM already shows invoice ' + cellText_(rows[i][2]) + ' for this order' };
      if (d === 'write') return { ok: false, error: 'The Invoiced tab of the CRM copy has a row for order ' + wanted + ' with no invoice number — fix it by hand' };
      already = true;
    }
    if (already) return { ok: true, written: false };
    // Formula-proof: an ISO time, digits only (text column), and a real number.
    queue.appendRow([new Date().toISOString(), wanted, invoice]);
    SpreadsheetApp.flush();   // push the write out before the lock is released
    return { ok: true, written: true };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}
