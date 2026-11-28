import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const rawSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../apps-script/logging-endpoint.gs'), 'utf8');

// Values built inside the .gs source belong to the vm sandbox's V8 realm (different
// Object/Array.prototype), so compare plain data via a JSON round trip.
const plain = v => JSON.parse(JSON.stringify(v));

const DELIVERY_H = 'Ship/ Collection/ Install';
const CRATE_H = 'Shipping Crate RQD?';
const INVOICE_H = 'GB Invoice #';
const ORDERNUM_H = 'VanLab Order Number';
const VAN_H = 'Customer Van';
const ASSEMBLY_H = 'Kit Level/Assembly Number (Link)';

// Order Log fixture: real layout, header on sheet row 4, data from row 5. Fake names only.
function orderLogGrid(extraRows = [], header, stamp) {
  const blank = ['', '', '', '', '', '', '', '', ''];
  const a1 = [stamp === undefined ? new Date().toISOString() : stamp, '', '', '', '', '', '', '', ''];
  return [
    a1, blank, blank,
    header || ['', ORDERNUM_H, 'Customer', '', VAN_H, ASSEMBLY_H, DELIVERY_H, CRATE_H, INVOICE_H],
    ['', '1213', 'Jane Sample', '', '30 Mercedes Sprinter 170', '3806', 'Ship', 'Yes', ''],
    ['', '#1220', 'Fake Name', '', '13 Ford Transit', '4001', 'Collect', 'No', 3601],
    ...extraRows,
  ];
}

function fakeSheet(grid, log, hooks = {}) {
  return {
    getDataRange() { return { getValues: () => grid.map(r => r.slice()) }; },
    appendRow(r) { grid.push(r.slice()); log.push({ append: r.slice() }); },
    getRange(row, col, numRows, numCols) {
      return {
        setNumberFormat() { return this; },
        setValue(v) { log.push({ row, col, value: v }); },
        getValues() {
          if (hooks.beforeReread) hooks.beforeReread(grid);
          hooks.rereads = (hooks.rereads || 0) + 1;
          const out = [];
          for (let i = 0; i < numRows; i++) out.push((grid[row - 1 + i] || []).slice(col - 1, col - 1 + numCols));
          return out;
        },
      };
    },
  };
}

function pricesGrid() {
  return [
    ['Tracker prices (read by the Job Tracker)', '', '', '', '', '', '', ''],
    ['Do not rename the labels.', '', '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', ''],
    ['Cutting, per sheet', 125, '', '', '', '', '', ''],
    ['Crate plywood, per sheet', 65, '', '', '', '', '', ''],
    ['Crate plywood sheets per crate', 3.5, '', '', '', '', '', ''],
    ['Re-CAM, per hour', 100, '', '', '', '', '', ''],
    ['Van number', 'Van', 'Priced as (Sheet1 column)', 'Hardware', 'Labor, ship or pickup', 'Labor, install', 'Crate sheets', 'Notes'],
    [30, 'Mercedes Sprinter 170 N/S', 'Sprinter 170', 425.78, 325, 240, 3, ''],
    [13, 'Ford Transit 148', 'Transit 148', '', 300, '#N/A', 3, ''],
    ['SUV01', 'SUV', '', 100, 200, 150, 2, ''],
  ];
}

const OWNER = 'owner-uid';
// opts: grid, invoiced (grid; undefined = no tab), pricesTab (grid | null), orderTab (null = missing), uid, owners, tokenOk, keepPlaceholders
function load(opts = {}) {
  const { owners = [OWNER], uid = OWNER, tokenOk = true, keepPlaceholders = [] } = opts;
  let src = rawSource.replace('const OWNER_UIDS = [];', 'const OWNER_UIDS = ' + JSON.stringify(owners) + ';');
  const subs = [
    ['PASTE_FIREBASE_API_KEY', 'APIKEY1'],
    ['PASTE_FEED_SPREADSHEET_ID', 'FEED1'],
    ['PASTE_COST_SHEET_SPREADSHEET_ID', 'COSTSHEET1'],
  ];
  for (const [from, to] of subs) {
    if (keepPlaceholders.includes(from)) continue;
    assert.ok(src.includes("'" + from + "'"), from + ' must exist in the template');
    src = src.replace("'" + from + "'", "'" + to + "'");
  }
  const writes = [];
  const events = [];
  const hooks = { beforeReread: opts.beforeReread };
  let opens = 0;
  const grid = opts.grid || orderLogGrid();
  const feedTabs = { 'Order Log': opts.orderTab === null ? null : fakeSheet(grid, writes, hooks) };
  if (opts.invoiced) feedTabs.Invoiced = fakeSheet(opts.invoiced, writes);
  const created = [];
  const tabs = {
    FEED1: feedTabs,
    COSTSHEET1: { 'Tracker prices': opts.pricesTab === null ? null : fakeSheet(opts.pricesTab || pricesGrid(), writes) },
  };
  const sandbox = {
    SpreadsheetApp: {
      openById(id) {
        opens++;
        assert.ok(tabs[id], 'unexpected spreadsheet ' + id);
        return {
          getSheetByName: name => tabs[id][name] || null,
          insertSheet(name) { created.push(name); const g2 = []; tabs[id][name] = fakeSheet(g2, writes); tabs[id][name]._grid = g2; return tabs[id][name]; },
        };
      },
    },
    LockService: {
      getScriptLock: () => ({
        waitLock(ms) { events.push('wait:' + ms); },
        releaseLock() { events.push('release'); },
      }),
    },
    UrlFetchApp: {
      fetch() {
        return {
          getResponseCode: () => (tokenOk ? 200 : 400),
          getContentText: () => (tokenOk ? JSON.stringify({ users: [{ localId: uid }] }) : '{}'),
        };
      },
    },
    ContentService: { createTextOutput: () => ({ setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    DriveApp: {},
  };
  vm.runInNewContext(src, sandbox);
  sandbox.SpreadsheetApp.flush = () => events.push('flush');
  sandbox._created = created; sandbox._tabs = tabs; sandbox._writes = writes; sandbox._events = events; sandbox._opens = () => opens; sandbox._hooks = hooks;
  return sandbox;
}

// ---------- helpers ----------
test('vlNorm_ strips all whitespace and lower-cases', () => {
  const g = load();
  assert.equal(g.vlNorm_('  Ship/ Collection / Install '), 'ship/collection/install');
  assert.equal(g.vlNorm_(null), '');
  assert.equal(g.vlNorm_(12), '12');
});

test('vlNumOrNull_: only finite numbers; blank is null, never 0', () => {
  const g = load();
  assert.strictEqual(g.vlNumOrNull_(''), null);
  assert.strictEqual(g.vlNumOrNull_('125'), null);
  assert.strictEqual(g.vlNumOrNull_('#N/A'), null);
  assert.strictEqual(g.vlNumOrNull_(true), null);
  assert.strictEqual(g.vlNumOrNull_(null), null);
  assert.strictEqual(g.vlNumOrNull_(undefined), null);
  assert.strictEqual(g.vlNumOrNull_(NaN), null);
  assert.strictEqual(g.vlNumOrNull_(Infinity), null);
  assert.strictEqual(g.vlNumOrNull_(new Date()), null);
  assert.strictEqual(g.vlNumOrNull_(0), 0);
  assert.strictEqual(g.vlNumOrNull_(125), 125);
  assert.strictEqual(g.vlNumOrNull_(125.5), 125.5);
});

test('vlFindHeaderCol_: extra spaces and case ok, missing -1, duplicate throws', () => {
  const g = load();
  assert.equal(g.vlFindHeaderCol_(['a', '  ship/  COLLECTION/ install ', 'x'], DELIVERY_H), 1);
  assert.equal(g.vlFindHeaderCol_(['a', 'b'], DELIVERY_H), -1);
  assert.throws(() => g.vlFindHeaderCol_(['GB Invoice #', 'x', 'gb invoice #'], INVOICE_H), /Two columns are named "GB Invoice #"/);
});

test('vlParseDelivery_', () => {
  const g = load();
  assert.equal(g.vlParseDelivery_('Ship'), 'ship');
  assert.equal(g.vlParseDelivery_(' SHIP '), 'ship');
  assert.equal(g.vlParseDelivery_('Collect'), 'pickup');
  assert.equal(g.vlParseDelivery_('Collection'), 'pickup');
  assert.equal(g.vlParseDelivery_('Install'), 'install');
  assert.strictEqual(g.vlParseDelivery_('Ship/Install'), null);
  assert.strictEqual(g.vlParseDelivery_('Shiping'), null);
  assert.strictEqual(g.vlParseDelivery_(''), null);
  assert.strictEqual(g.vlParseDelivery_(null), null);
});

test('vlParseCrate_', () => {
  const g = load();
  assert.strictEqual(g.vlParseCrate_('Yes'), true);
  assert.strictEqual(g.vlParseCrate_(' no '), false);
  assert.strictEqual(g.vlParseCrate_('Y'), null);
  assert.strictEqual(g.vlParseCrate_(''), null);
  assert.strictEqual(g.vlParseCrate_(true), null);
});

test('vlSetDecision_: blank writes, same number is same, other is conflict', () => {
  const g = load();
  assert.equal(g.vlSetDecision_('', 3601), 'write');
  assert.equal(g.vlSetDecision_(null, 3601), 'write');
  assert.equal(g.vlSetDecision_('   ', 3601), 'write');
  assert.equal(g.vlSetDecision_(3627, 3627), 'same');
  assert.equal(g.vlSetDecision_(3627, '3627'), 'same');
  assert.equal(g.vlSetDecision_('3627', 3627), 'same');
  assert.equal(g.vlSetDecision_(3601, 3627), 'conflict');
  assert.equal(g.vlSetDecision_(0, 3627), 'conflict');
});

test('vlReadPrices_ reads rates and vans in the ticket-01 shape', () => {
  const g = load();
  assert.deepEqual(plain(g.vlReadPrices_(pricesGrid())), {
    rates: { cutPerSheet: 125, cratePlywoodPerSheet: 65, cratePlywoodSheets: 3.5, recamPerHour: 100 },
    vans: {
      '30': { vanKey: '30', vanName: 'Mercedes Sprinter 170 N/S', pricedAs: 'Sprinter 170', hardware: 425.78, laborShip: 325, laborInstall: 240, crateSheets: 3 },
      '13': { vanKey: '13', vanName: 'Ford Transit 148', pricedAs: 'Transit 148', hardware: null, laborShip: 300, laborInstall: null, crateSheets: 3 },
      'SUV01': { vanKey: 'SUV01', vanName: 'SUV', pricedAs: '', hardware: 100, laborShip: 200, laborInstall: 150, crateSheets: 2 },
    },
  });
});

test('vlReadPrices_: a moved label row is still found; blank hardware is null not 0', () => {
  const g = load();
  const grid = pricesGrid();
  const rec = grid.splice(6, 1)[0];       // move Re-CAM row up above Cutting
  grid.splice(3, 0, rec);
  const out = plain(g.vlReadPrices_(grid));
  assert.equal(out.rates.recamPerHour, 100);
  assert.equal(out.rates.cutPerSheet, 125);
  assert.strictEqual(out.vans['13'].hardware, null);
});

test('vlReadPrices_: blank or text rate is null', () => {
  const g = load();
  const grid = pricesGrid();
  grid[3][1] = '';
  grid[4][1] = 'sixty five';
  const out = plain(g.vlReadPrices_(grid));
  assert.strictEqual(out.rates.cutPerSheet, null);
  assert.strictEqual(out.rates.cratePlywoodPerSheet, null);
});

test('vlReadPrices_: missing label, duplicate label, missing header, duplicate van all throw', () => {
  const g = load();
  const noRecam = pricesGrid(); noRecam.splice(6, 1);
  assert.throws(() => g.vlReadPrices_(noRecam), /Tracker prices: no "Re-CAM, per hour" row in column A/);
  const dup = pricesGrid(); dup.push(['Cutting, per sheet', 99, '', '', '', '', '', '']);
  assert.throws(() => g.vlReadPrices_(dup), /Cutting, per sheet/);
  const noHdr = pricesGrid(); noHdr[7][3] = 'Hardwares';
  assert.throws(() => g.vlReadPrices_(noHdr), /Hardware/);
  const dupVan = pricesGrid(); dupVan.push([30, 'Again', '', 1, 1, 1, 1, '']);
  assert.throws(() => g.vlReadPrices_(dupVan), /30/);
  const noVanHeader = pricesGrid().filter((r, i) => i !== 7);
  assert.throws(() => g.vlReadPrices_(noVanHeader), /Van number/);
});

test('vlOrderFromRow_ parses the fields and drops the customer', () => {
  const g = load();
  const cols = { delivery: 6, crate: 7, invoice: 8 };
  const row = ['', '#1213', 'Jane Sample', '', '30 Mercedes Sprinter 170', '3806', 'Collect', 'No', 3601];
  assert.deepEqual(plain(g.vlOrderFromRow_(row, cols)), {
    orderNum: '#1213', vanKey: '30', vanRaw: '30 Mercedes Sprinter 170', assembly: '3806',
    delivery: 'pickup', crateRequired: false, gbInvoice: '3601',
  });
  const blank = ['', '1', 'X', '', 'weird', '', '', '', ''];
  const o = plain(g.vlOrderFromRow_(blank, cols));
  assert.equal(o.vanKey, null); assert.equal(o.delivery, null); assert.equal(o.crateRequired, null); assert.equal(o.gbInvoice, null);
});

// ---------- vanlabPrices ----------
test('vanlabPrices returns the prices for an owner', () => {
  const g = load();
  const r = plain(g.vanlabPrices({ idToken: 'T' }));
  assert.equal(r.ok, true);
  assert.equal(r.prices.rates.cutPerSheet, 125);
  assert.equal(r.prices.vans['30'].hardware, 425.78);
  assert.strictEqual(r.prices.vans['13'].hardware, null);
});

test('vanlabPrices: missing tab, helper error, placeholders', () => {
  assert.deepEqual(plain(load({ pricesTab: null }).vanlabPrices({ idToken: 'T' })), { ok: false, error: 'Tracker prices tab not found' });
  const bad = pricesGrid(); bad.splice(6, 1);
  const r = plain(load({ pricesTab: bad }).vanlabPrices({ idToken: 'T' }));
  assert.equal(r.ok, false);
  assert.match(r.error, /Re-CAM, per hour/);
  const p = load({ keepPlaceholders: ['PASTE_COST_SHEET_SPREADSHEET_ID'] }).vanlabPrices({ idToken: 'T' });
  assert.equal(p.ok, false);
  assert.match(p.error, /^endpoint not configured/);
  const k = load({ keepPlaceholders: ['PASTE_FIREBASE_API_KEY'] });
  assert.match(k.vanlabPrices({ idToken: 'T' }).error, /^endpoint not configured/);
});

// ---------- vanlabOrder ----------
test('vanlabOrder found: parsed fields, no customer anywhere', () => {
  const g = load();
  const r = plain(g.vanlabOrder({ idToken: 'T', orderNum: '#1213' }));
  assert.deepEqual(r, { ok: true, order: {
    orderNum: '1213', vanKey: '30', vanRaw: '30 Mercedes Sprinter 170', assembly: '3806',
    delivery: 'ship', crateRequired: true, gbInvoice: null,
  } });
  assert.ok(!JSON.stringify(r).includes('Jane Sample'));
  const r2 = plain(g.vanlabOrder({ idToken: 'T', orderNum: 1220 }));
  assert.equal(r2.order.gbInvoice, '3601');
  assert.equal(r2.order.delivery, 'pickup');
  assert.equal(r2.order.crateRequired, false);
});

test('vanlabOrder: not found, two rows, missing orderNum, missing header, missing tab', () => {
  assert.deepEqual(plain(load().vanlabOrder({ idToken: 'T', orderNum: '9999' })), { ok: true, notFound: true });
  const dup = orderLogGrid([['', '1213', 'Other Person', '', '30 x', '1', 'Ship', 'Yes', '']]);
  assert.deepEqual(plain(load({ grid: dup }).vanlabOrder({ idToken: 'T', orderNum: '1213' })), { ok: false, error: 'Order 1213 is on 2 rows of the CRM copy' });
  assert.deepEqual(plain(load().vanlabOrder({ idToken: 'T' })), { ok: false, error: 'missing orderNum' });
  const hdr = ['', ORDERNUM_H, 'Customer', '', VAN_H, ASSEMBLY_H, DELIVERY_H, CRATE_H, 'Something else'];
  const r = plain(load({ grid: orderLogGrid([], hdr) }).vanlabOrder({ idToken: 'T', orderNum: '1213' }));
  assert.equal(r.ok, false);
  assert.match(r.error, /GB Invoice #/);
  const t = plain(load({ orderTab: null }).vanlabOrder({ idToken: 'T', orderNum: '1213' }));
  assert.equal(t.ok, false);
  assert.match(t.error, /The CRM copy has no Order Log tab/);
});

test('vanlabOrder reads only the Sticker Feed, never the cost sheet or the Order Log', () => {
  const g = load();
  const orig = g.SpreadsheetApp.openById;
  g.SpreadsheetApp.openById = id => { assert.equal(id, 'FEED1'); return orig(id); };
  assert.equal(g.vanlabOrder({ idToken: 'T', orderNum: '1213' }).ok, true);
});

// ---------- staleness + blank van ----------
const STALE_ERR = "The CRM copy is more than 2 hours old — check Entity Store's 15-minute run";
test('stale feed: A1 old, missing or unparseable refuses both actions, writes nothing', () => {
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000 - 60000).toISOString();
  for (const stamp of [old, '', 'not a date', null]) {
    for (const [name, extra] of [['vanlabOrder', {}], ['vanlabSetInvoice', { invoiceNumber: 9950 }]]) {
      const g = load({ grid: orderLogGrid([], undefined, stamp) });
      assert.deepEqual(plain(g[name]({ idToken: 'T', orderNum: '1213', ...extra })), { ok: false, error: STALE_ERR }, name + ' ' + stamp);
      assert.equal(g._writes.length, 0);
    }
  }
  const fresh = new Date(Date.now() - 60 * 60 * 1000);   // a Date object, 1 hour old, is fine
  assert.equal(load({ grid: orderLogGrid([], undefined, fresh) }).vanlabOrder({ idToken: 'T', orderNum: '1213' }).ok, true);
});

test('vanlabOrder: a blank van comes back with vanKey null, not an error', () => {
  const grid = orderLogGrid([['', '9901', 'Fake Person', '', '', '5000', 'Ship', 'No', '']]);
  const r = plain(load({ grid }).vanlabOrder({ idToken: 'T', orderNum: '9901' }));
  assert.equal(r.ok, true);
  assert.equal(r.order.vanKey, null);
  assert.equal(r.order.vanRaw, '');
});

// ---------- vanlabSetInvoice ----------
const sendInv = (g, order, n) => plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: order, invoiceNumber: n }));
const INV_HEAD = ['Time', 'Order', 'Invoice'];

test('vanlabSetInvoice appends one row to Invoiced, creating the tab, under the lock; no Order Log cell written', () => {
  const g = load();
  const r = sendInv(g, '1213', 3627);
  assert.deepEqual(r, { ok: true, written: true });
  assert.deepEqual(plain(g._created), ['Invoiced']);
  const grid = g._tabs.FEED1.Invoiced._grid;
  assert.deepEqual(plain(grid[0]), INV_HEAD);
  assert.equal(grid.length, 2);
  assert.ok(!isNaN(Date.parse(grid[1][0])));
  assert.strictEqual(grid[1][1], '1213');
  assert.strictEqual(grid[1][2], 3627);
  assert.ok(!g._writes.some(w => 'row' in w), 'no setValue anywhere');
  assert.deepEqual(plain(g._events), ['wait:30000', 'flush', 'release']);
});

test('vanlabSetInvoice: existing Invoiced tab is appended to, not recreated', () => {
  const g = load({ invoiced: [INV_HEAD, ['2026-11-01T00:00:00.000Z', '9900', 3500]] });
  assert.deepEqual(sendInv(g, '#1213', '3627'), { ok: true, written: true });
  assert.deepEqual(plain(g._created), []);
  const last = g._writes[g._writes.length - 1].append;
  assert.deepEqual([last[1], last[2]], ['1213', 3627]);
});

test('vanlabSetInvoice: same number already in U is written:false, nothing appended', () => {
  const g = load();
  assert.deepEqual(sendInv(g, '1220', 3601), { ok: true, written: false });
  assert.equal(g._writes.length, 0);
  assert.deepEqual(plain(g._created), []);
});

test('vanlabSetInvoice: same order + number already on Invoiced is written:false', () => {
  const g = load({ invoiced: [INV_HEAD, ['t', '1213', 3627]] });
  assert.deepEqual(sendInv(g, '1213', 3627), { ok: true, written: false });
  assert.equal(g._writes.length, 0);
});

test('vanlabSetInvoice: a different number in U is a conflict naming that number', () => {
  const g = load();
  assert.deepEqual(sendInv(g, '1220', 3700), { ok: false, error: 'The CRM already shows invoice 3601 for this order' });
  assert.equal(g._writes.length, 0);
  assert.deepEqual(plain(g._events), ['wait:30000', 'release']);
});

test('vanlabSetInvoice: a different number on Invoiced is a conflict naming that number', () => {
  const g = load({ invoiced: [INV_HEAD, ['t', '1213', 3500], ['t', '9900', 3627]] });
  assert.deepEqual(sendInv(g, '1213', 3627), { ok: false, error: 'The CRM already shows invoice 3500 for this order' });
  assert.equal(g._writes.length, 0);
});

test('vanlabSetInvoice: U holding a Date, false, 0 or an error string is a conflict, never appended', () => {
  for (const cell of [new Date(2026, 10, 1), false, 0, '#REF!']) {
    const grid = orderLogGrid(); grid[4][8] = cell;
    const g = load({ grid });
    const r = sendInv(g, '1213', 3627);
    assert.equal(r.ok, false);
    assert.match(r.error, /^The CRM already shows invoice /);
    assert.equal(g._writes.length, 0);
  }
});

test('vanlabSetInvoice: a digit string is accepted and appended as a number', () => {
  const g = load();
  assert.equal(g.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: '3627' }).written, true);
  assert.strictEqual(g._writes[g._writes.length - 1].append[2], 3627);
});

test('vanlabSetInvoice: not found, two rows, bad invoice numbers; lock released on refusal', () => {
  const g = load();
  assert.deepEqual(sendInv(g, '9999', 3627), { ok: false, error: 'Order 9999 not found in the CRM copy' });
  assert.deepEqual(plain(g._events), ['wait:30000', 'release']);
  const dup = orderLogGrid([['', '1213', 'Other Person', '', '30 x', '1', 'Ship', 'Yes', '']]);
  const d = load({ grid: dup });
  assert.match(d.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 3627 }).error, /on 2 rows/);
  assert.equal(d._writes.length, 0);
  for (const bad of [0, -1, 1000000, 3.5, '3.5', '12a', '', null, undefined, true, NaN, '1e3', ' ', '=IMPORTRANGE("x","y")', [3627], { n: 3627 }, '+3627', '-3627']) {
    const h = load();
    assert.deepEqual(sendInv(h, '1213', bad), { ok: false, error: 'bad invoiceNumber' }, String(bad));
    assert.equal(h._writes.length, 0);
  }
  assert.equal(load().vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 999999 }).ok, true);
  assert.equal(load().vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 1 }).ok, true);
});

test('vanlabSetInvoice: missing orderNum refused', () => {
  const g = load();
  assert.deepEqual(sendInv(g, undefined, 3627), { ok: false, error: 'missing orderNum' });
  assert.equal(g._writes.length, 0);
});

test('vanlabOrder and vanlabSetInvoice never open the Order Log spreadsheet or write the feed Order Log tab', () => {
  const g = load();
  const orig = g.SpreadsheetApp.openById;
  const opened = [];
  g.SpreadsheetApp.openById = id => { opened.push(id); return orig(id); };
  g.vanlabOrder({ idToken: 'T', orderNum: '1213' });
  g.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 3627 });
  assert.ok(opened.length >= 2);
  assert.ok(opened.every(id => id === 'FEED1'), opened.join());
  assert.ok(!rawSource.slice(rawSource.indexOf('function vlReadOrderRows_')).includes('ORDER_LOG_SPREADSHEET_ID'));
  assert.ok(!g._writes.some(w => 'row' in w));
});

// ---------- gate, all three actions ----------
const ACTIONS = [
  ['vanlabPrices', {}],
  ['vanlabOrder', { orderNum: '1213' }],
  ['vanlabSetInvoice', { orderNum: '1213', invoiceNumber: 3627 }],
];
for (const [name, extra] of ACTIONS) {
  test(name + ': no idToken', () => {
    const g = load();
    assert.deepEqual(plain(g[name](extra)), { ok: false, error: 'missing idToken' });
    assert.equal(g._writes.length, 0);
  });
  test(name + ': rejected token', () => {
    const g = load({ tokenOk: false });
    assert.deepEqual(plain(g[name]({ idToken: 'T', ...extra })), { ok: false, error: 'sign-in rejected' });
    assert.equal(g._writes.length, 0);
  });
  test(name + ': signed-in non-owner', () => {
    const g = load({ uid: 'collin-uid' });
    assert.deepEqual(plain(g[name]({ idToken: 'T', ...extra })), { ok: false, error: 'owner only' });
    assert.equal(g._writes.length, 0);
  });
  test(name + ': empty OWNER_UIDS means nobody', () => {
    const g = load({ owners: [] });
    assert.deepEqual(plain(g[name]({ idToken: 'T', ...extra })), { ok: false, error: 'owner only' });
    assert.equal(g._writes.length, 0);
  });
  if (name !== 'vanlabPrices') {
    test(name + ': feed placeholder is not configured', () => {
      const g = load({ keepPlaceholders: ['PASTE_FEED_SPREADSHEET_ID'] });
      assert.match(g[name]({ idToken: 'T', ...extra }).error, /^endpoint not configured/);
    });
  }
}

// ---------- doPost routing ----------
test('doPost routes the three new actions', () => {
  for (const a of ['vanlabPrices', 'vanlabOrder', 'vanlabSetInvoice']) {
    assert.ok(rawSource.includes("body.action === '" + a + "'"), a);
  }
});

// ---------- review fixes ----------
test('header guard: an inserted column (email in E) is refused and never returned', () => {
  // someone inserted an Email column: position E now holds the email, the van moved to F
  const grid = orderLogGrid();
  grid[3] = ['', ORDERNUM_H, 'Customer', '', 'Customer Email', VAN_H, ASSEMBLY_H, DELIVERY_H, CRATE_H, INVOICE_H];
  grid[4] = ['', '1213', 'Jane Sample', '', 'jane@example.test', '30 Sprinter', '3806', 'Ship', 'Yes', ''];
  for (const [name, extra] of [['vanlabOrder', {}], ['vanlabSetInvoice', { invoiceNumber: 3627 }]]) {
    const g = load({ grid });
    const r = plain(g[name]({ idToken: 'T', orderNum: '1213', ...extra }));
    assert.deepEqual(r, { ok: false, error: 'CRM copy column E is not "Van" — the columns have moved' });
    assert.ok(!JSON.stringify(r).includes('jane@example.test'));
    assert.ok(!JSON.stringify(r).includes('Customer Email'));
    assert.equal(g._writes.length, 0);
  }
});

test('header guard names the letter and expected header for B and F', () => {
  const b = orderLogGrid(); b[3][1] = 'Customer';
  assert.equal(load({ grid: b }).vanlabOrder({ idToken: 'T', orderNum: '1213' }).error, 'CRM copy column B is not "Order #" — the columns have moved');
  const f = orderLogGrid(); f[3][5] = 'Assembly';
  assert.equal(load({ grid: f }).vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 5 }).error, 'CRM copy column F is not "Kit" — the columns have moved');
});

// ---------- final review: the feed's REAL layout, exactly as Entity Store writes it ----------
// Row 4 of the live Sticker Feed says "Order #", "Customer", "Van", "Kit" (typed once at the feed's go-live);
// Entity Store adds K4 / O4 / U4 and writes every cell as text: digits, "30: <label>", collect, Yes, "3650".
function realFeedGrid() {
  const wide = cells => { const r = new Array(21).fill(''); Object.entries(cells).forEach(([i, v]) => { r[i] = v; }); return r; };
  return [
    wide({ 0: new Date().toISOString() }), wide({}), wide({}),
    wide({ 1: 'Order #', 2: 'Customer', 4: 'Van', 5: 'Kit', 10: DELIVERY_H, 14: CRATE_H, 20: INVOICE_H }),
    wide({ 1: '9901', 2: 'Jane Sample', 4: '30: Mercedes Sprinter 170', 5: '30-01', 10: 'collect', 14: 'Yes' }),
    wide({ 1: '9902', 2: 'Fake Name', 4: '13: Ford Transit 148', 5: '13J-01', 10: 'install', 14: 'No', 20: '3650' }),
  ];
}

test('the live feed header row (Order # / Van / Kit) is accepted: vanlabOrder reads K, O, U', () => {
  const g = load({ grid: realFeedGrid() });
  assert.deepEqual(plain(g.vanlabOrder({ idToken: 'T', orderNum: '9901' })), { ok: true, order: {
    orderNum: '9901', vanKey: '30', vanRaw: '30: Mercedes Sprinter 170', assembly: '30-01', delivery: 'pickup', crateRequired: true, gbInvoice: null,
  } });
  assert.deepEqual(plain(g.vanlabOrder({ idToken: 'T', orderNum: 'VL-09902' })).order, {
    orderNum: '9902', vanKey: '13', vanRaw: '13: Ford Transit 148', assembly: '13J-01', delivery: 'install', crateRequired: false, gbInvoice: '3650',
  });
});

test('the live feed header row is accepted: vanlabSetInvoice queues the row', () => {
  const g = load({ grid: realFeedGrid() });
  assert.deepEqual(plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: '9901', invoiceNumber: 3651 })), { ok: true, written: true });
  const rows = g._tabs.FEED1.Invoiced._grid;
  assert.deepEqual(plain(rows[0]), ['Time', 'Order', 'Invoice']);
  assert.deepEqual(plain(rows[1].slice(1)), ['9901', 3651]);
  // the order the CRM already shows on 3650: the same number is a no-op, another is refused
  assert.deepEqual(plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: '9902', invoiceNumber: 3650 })), { ok: true, written: false });
  assert.equal(g.vanlabSetInvoice({ idToken: 'T', orderNum: '9902', invoiceNumber: 3652 }).error, 'The CRM already shows invoice 3650 for this order');
});

test('header guard on the live feed layout: a moved column is still refused', () => {
  const grid = realFeedGrid();
  grid[3][4] = 'Customer'; grid[3][2] = 'Van';
  assert.equal(load({ grid }).vanlabOrder({ idToken: 'T', orderNum: '9901' }).error, 'CRM copy column E is not "Van" — the columns have moved');
});

test('header guard tolerates spacing and case in the headers', () => {
  const g = orderLogGrid(); g[3][4] = '  customer   VAN ';
  assert.equal(load({ grid: g }).vanlabOrder({ idToken: 'T', orderNum: '1213' }).ok, true);
});

test('gate refusals never open a spreadsheet', () => {
  for (const [name, extra] of ACTIONS) {
    for (const o of [{ tokenOk: false }, { uid: 'collin-uid' }, { owners: [] }]) {
      const g = load(o);
      g[name]({ idToken: 'T', ...extra });
      assert.equal(g._opens(), 0, name);
    }
    const g = load();
    g[name](extra);
    assert.equal(g._opens(), 0, name);
  }
});

test('invoice numbers that are formulas or arrays are refused', () => {
  for (const bad of ['=IMPORTRANGE("x","y")', [3627], { n: 3627 }, '+3627', '-3627']) {
    const g = load();
    assert.deepEqual(plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: bad })), { ok: false, error: 'bad invoiceNumber' });
    assert.equal(g._writes.length, 0);
  }
});

test('doPost routes each action to the gate, not to unknown action', () => {
  let src = rawSource.replace('const OWNER_UIDS = [];', 'const OWNER_UIDS = ["o"];');
  for (const [from, to] of [['PASTE_TOKEN', 'TOK'], ['PASTE_FIREBASE_API_KEY', 'APIKEY1'], ['PASTE_FEED_SPREADSHEET_ID', 'FEED1'], ['PASTE_COST_SHEET_SPREADSHEET_ID', 'COSTSHEET1']]) {
    src = src.replace("'" + from + "'", "'" + to + "'");
  }
  const sandbox = {
    ContentService: { createTextOutput: s => ({ text: s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 400, getContentText: () => '{}' }) },
    SpreadsheetApp: { openById() { throw new Error('must not open'); } },
  };
  vm.runInNewContext(src, sandbox);
  for (const a of ['vanlabPrices', 'vanlabOrder', 'vanlabSetInvoice']) {
    const out = sandbox.doPost({ postData: { contents: JSON.stringify({ token: 'TOK', action: a, idToken: 'bad', orderNum: '1', invoiceNumber: 5 }) } });
    assert.deepEqual(JSON.parse(out.text), { ok: false, error: 'sign-in rejected' }, a);
  }
});

// ---------- ticket 03 Fable review ----------
test('vlOrderDigits_: plain digits only, "#" / "VL-" / leading zeros dropped, anything else is empty', () => {
  const g = load();
  for (const v of ['9901', ' 9901 ', '#9901', '09901', 'VL-09901', 'vl-9901', '#VL-9901', 9901]) assert.equal(g.vlOrderDigits_(v), '9901', String(v));
  for (const v of ['', null, undefined, '0', '000', '9901.0', 9901.5, '99 01', '9901a', '=9901', '+9901', '-9901', '@9901', '1e3', {}, [], true, '12345678901']) {
    assert.equal(g.vlOrderDigits_(v), '', String(v));
  }
});

test('order numbers match by number: a zero-padded feed row is found and queued as plain digits', () => {
  const grid = orderLogGrid([['', '09901', 'Fake Person', '', '30 Sprinter', '5000', 'Ship', 'No', '']]);
  const g = load({ grid });
  assert.equal(plain(g.vanlabOrder({ idToken: 'T', orderNum: '9901' })).order.assembly, '5000');
  assert.deepEqual(sendInv(g, 'VL-9901', 9950), { ok: true, written: true });
  const row = g._tabs.FEED1.Invoiced._grid[1];
  assert.strictEqual(row[1], '9901');
  assert.strictEqual(row[2], 9950);
});

test('the same order number written two ways is two rows, refused by both actions', () => {
  const grid = orderLogGrid([
    ['', '9901', 'Fake Person', '', '30 Sprinter', '5000', 'Ship', 'No', ''],
    ['', '09901', 'Other Person', '', '13 Transit', '5001', 'Install', 'No', ''],
  ]);
  const g = load({ grid });
  assert.match(g.vanlabOrder({ idToken: 'T', orderNum: '9901' }).error, /on 2 rows/);
  assert.match(g.vanlabSetInvoice({ idToken: 'T', orderNum: '9901', invoiceNumber: 9950 }).error, /on 2 rows/);
  assert.equal(g._writes.length, 0);
});

test('an order number that is not plain digits never matches and never queues', () => {
  const grid = orderLogGrid([['', '=1+1', 'Fake Person', '', '30 Sprinter', '5000', 'Ship', 'No', ''], ['', '9901a', 'Fake Two', '', '30 Sprinter', '5000', 'Ship', 'No', '']]);
  for (const bad of ['=1+1', '9901a', '+9901', '@x', '99.5', {}, ['x']]) {
    const g = load({ grid });
    assert.deepEqual(plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: bad, invoiceNumber: 9950 })), { ok: false, error: 'bad orderNum' }, String(bad));
    assert.deepEqual(plain(g.vanlabOrder({ idToken: 'T', orderNum: bad })), { ok: true, notFound: true }, String(bad));
    assert.equal(g._writes.length, 0);
    assert.deepEqual(plain(g._events), []);
  }
});

test('Invoiced: any row for the order with a different number refuses, whichever comes first', () => {
  for (const rows of [[['t', '1213', 3627], ['t', '1213', 3500]], [['t', '1213', 3500], ['t', '1213', 3627]]]) {
    const g = load({ invoiced: [INV_HEAD, ...rows] });
    assert.deepEqual(sendInv(g, '1213', 3627), { ok: false, error: 'The CRM already shows invoice 3500 for this order' });
    assert.equal(g._writes.length, 0);
  }
});

test('Invoiced: the order cell is matched by number ("01213", "#1213", 1213)', () => {
  for (const cell of ['01213', '#1213', 1213, 'VL-1213']) {
    const g = load({ invoiced: [INV_HEAD, ['t', cell, 3500]] });
    assert.equal(sendInv(g, '1213', 3627).ok, false, String(cell));
    assert.equal(g._writes.length, 0);
    const same = load({ invoiced: [INV_HEAD, ['t', cell, 3627]] });
    assert.deepEqual(sendInv(same, '1213', 3627), { ok: true, written: false });
  }
});

test('Invoiced: a row for the order with no invoice number is refused, not appended past', () => {
  const g = load({ invoiced: [INV_HEAD, ['t', '1213', '']] });
  const r = sendInv(g, '1213', 3627);
  assert.equal(r.ok, false);
  assert.match(r.error, /Invoiced tab/);
  assert.equal(g._writes.length, 0);
});

test('Invoiced: a tab whose header is not Time | Order | Invoice is refused', () => {
  for (const head of [['Order', 'Time', 'Invoice'], ['Time', 'Order'], ['Time', 'Order', 'Invoice #']]) {
    const g = load({ invoiced: [head, ['t', '9900', 3500]] });
    const r = sendInv(g, '1213', 3627);
    assert.equal(r.ok, false);
    assert.match(r.error, /Invoiced tab/);
    assert.equal(g._writes.length, 0);
  }
});

test('Invoiced: an empty tab gets its header before the row (never a data row on line 1)', () => {
  for (const empty of [[], [['']]]) {
    const inv = empty.map(r => r.slice());
    const g = load({ invoiced: inv });
    assert.deepEqual(sendInv(g, '1213', 3627), { ok: true, written: true });
    const appended = g._writes.filter(w => w.append).map(w => plain(w.append));
    assert.deepEqual(appended[0], INV_HEAD);
    assert.deepEqual(appended[1].slice(1), ['1213', 3627]);
    assert.equal(appended.length, 2);
  }
});

test('a feed time in the future is not trusted (refused like a stale one); a small clock skew is fine', () => {
  const far = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  for (const [name, extra] of [['vanlabOrder', {}], ['vanlabSetInvoice', { invoiceNumber: 9950 }]]) {
    const g = load({ grid: orderLogGrid([], undefined, far) });
    assert.deepEqual(plain(g[name]({ idToken: 'T', orderNum: '1213', ...extra })), { ok: false, error: STALE_ERR });
    assert.equal(g._writes.length, 0);
  }
  const near = new Date(Date.now() + 60 * 1000);
  assert.equal(load({ grid: orderLogGrid([], undefined, near) }).vanlabOrder({ idToken: 'T', orderNum: '1213' }).ok, true);
  assert.equal(load({ grid: orderLogGrid([], undefined, 46000) }).vanlabOrder({ idToken: 'T', orderNum: '1213' }).ok, false);
});

test('every value appended to Invoiced is formula-proof: ISO time, digit-only order, a number', () => {
  const g = load();
  sendInv(g, '#01213', '3627');
  const data = g._writes.filter(w => w.append).map(w => w.append).pop();
  assert.match(data[0], /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.match(data[1], /^[1-9]\d*$/);
  assert.strictEqual(typeof data[2], 'number');
  assert.equal(data.length, 3);
});

test('the paste list names every helper and the doPost lines', () => {
  const head = rawSource.slice(rawSource.indexOf('VanLab billing actions'), rawSource.indexOf('const COST_SHEET_SPREADSHEET_ID'));
  for (const word of ['doPost', 'parseVanKey', 'feedTimeMs_', 'FEED_SPREADSHEET_ID', 'OWNER_UIDS', 'ALLOWED_UIDS']) assert.ok(head.includes(word), word);
});
