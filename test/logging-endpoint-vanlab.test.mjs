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
function orderLogGrid(extraRows = [], header) {
  const blank = ['', '', '', '', '', '', '', '', ''];
  return [
    blank, blank, blank,
    header || ['', ORDERNUM_H, 'Customer', '', VAN_H, ASSEMBLY_H, DELIVERY_H, CRATE_H, INVOICE_H],
    ['', '1213', 'Jane Sample', '', '30 Mercedes Sprinter 170', '3806', 'Ship', 'Yes', ''],
    ['', '#1220', 'Fake Name', '', '13 Ford Transit', '4001', 'Collect', 'No', 3601],
    ...extraRows,
  ];
}

function fakeSheet(grid, log, hooks = {}) {
  return {
    getDataRange() { return { getValues: () => grid.map(r => r.slice()) }; },
    getRange(row, col, numRows, numCols) {
      return {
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
// opts: grid, pricesTab (grid | null), orderTab (null = missing), uid, owners, tokenOk, keepPlaceholders
function load(opts = {}) {
  const { owners = [OWNER], uid = OWNER, tokenOk = true, keepPlaceholders = [] } = opts;
  let src = rawSource.replace('const OWNER_UIDS = [];', 'const OWNER_UIDS = ' + JSON.stringify(owners) + ';');
  const subs = [
    ['PASTE_FIREBASE_API_KEY', 'APIKEY1'],
    ['PASTE_ORDER_LOG_SPREADSHEET_ID', 'ORDERLOG1'],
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
  const tabs = {
    ORDERLOG1: { 'Order Log': opts.orderTab === null ? null : fakeSheet(grid, writes, hooks) },
    COSTSHEET1: { 'Tracker prices': opts.pricesTab === null ? null : fakeSheet(opts.pricesTab || pricesGrid(), writes) },
  };
  const sandbox = {
    SpreadsheetApp: {
      openById(id) {
        opens++;
        assert.ok(tabs[id], 'unexpected spreadsheet ' + id);
        return { getSheetByName: name => tabs[id][name] || null };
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
  sandbox._writes = writes; sandbox._events = events; sandbox._opens = () => opens; sandbox._hooks = hooks;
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
  assert.deepEqual(plain(load({ grid: dup }).vanlabOrder({ idToken: 'T', orderNum: '1213' })), { ok: false, error: 'Order 1213 is on 2 rows of the Order Log' });
  assert.deepEqual(plain(load().vanlabOrder({ idToken: 'T' })), { ok: false, error: 'missing orderNum' });
  const hdr = ['', ORDERNUM_H, 'Customer', '', VAN_H, ASSEMBLY_H, DELIVERY_H, CRATE_H, 'Something else'];
  const r = plain(load({ grid: orderLogGrid([], hdr) }).vanlabOrder({ idToken: 'T', orderNum: '1213' }));
  assert.equal(r.ok, false);
  assert.match(r.error, /GB Invoice #/);
  const t = plain(load({ orderTab: null }).vanlabOrder({ idToken: 'T', orderNum: '1213' }));
  assert.equal(t.ok, false);
  assert.match(t.error, /Order Log tab not found/);
});

test('vanlabOrder reads only the Order Log, never the cost sheet', () => {
  const g = load();
  const orig = g.SpreadsheetApp.openById;
  g.SpreadsheetApp.openById = id => { assert.equal(id, 'ORDERLOG1'); return orig(id); };
  assert.equal(g.vanlabOrder({ idToken: 'T', orderNum: '1213' }).ok, true);
});

// ---------- vanlabSetInvoice ----------
test('vanlabSetInvoice writes exactly one cell on the right row and column, under the lock', () => {
  const g = load();
  const r = plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 3627 }));
  assert.deepEqual(r, { ok: true, written: true });
  // order 1213 is grid index 4 => sheet row 5 (header on row 4); GB Invoice # is index 8 => column 9.
  assert.deepEqual(plain(g._writes), [{ row: 5, col: 9, value: 3627 }]);
  assert.deepEqual(plain(g._events), ['wait:30000', 'flush', 'release']);
  assert.equal(g._hooks.rereads, 1);
});

test('vanlabSetInvoice: a digit string is accepted and written as a number', () => {
  const g = load();
  assert.equal(g.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: '3627' }).written, true);
  assert.strictEqual(g._writes[0].value, 3627);
});

test('vanlabSetInvoice: same number writes nothing; other number is a conflict', () => {
  const g = load();
  assert.deepEqual(plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: '1220', invoiceNumber: 3601 })), { ok: true, written: false });
  assert.equal(g._writes.length, 0);
  assert.deepEqual(plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: '1220', invoiceNumber: 3700 })), { ok: false, error: 'GB Invoice # already holds 3601' });
  assert.equal(g._writes.length, 0);
  assert.deepEqual(plain(g._events), ['wait:30000', 'release', 'wait:30000', 'release']);
});

test('vanlabSetInvoice: not found, two rows, bad invoice numbers; lock released on refusal', () => {
  const g = load();
  assert.deepEqual(plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: '9999', invoiceNumber: 3627 })), { ok: false, error: 'Order 9999 not found in the Order Log' });
  assert.deepEqual(plain(g._events), ['wait:30000', 'release']);
  const dup = orderLogGrid([['', '1213', 'Other Person', '', '30 x', '1', 'Ship', 'Yes', '']]);
  const d = load({ grid: dup });
  assert.match(d.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 3627 }).error, /on 2 rows/);
  assert.equal(d._writes.length, 0);
  for (const bad of [0, -1, 1000000, 3.5, '3.5', '12a', '', null, undefined, true, NaN, '1e3', ' ']) {
    const h = load();
    assert.deepEqual(plain(h.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: bad })), { ok: false, error: 'bad invoiceNumber' }, String(bad));
    assert.equal(h._writes.length, 0);
  }
  assert.equal(load().vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 999999 }).ok, true);
  assert.equal(load().vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 1 }).ok, true);
});

test('vanlabSetInvoice: missing orderNum refused', () => {
  const g = load();
  assert.deepEqual(plain(g.vanlabSetInvoice({ idToken: 'T', invoiceNumber: 3627 })), { ok: false, error: 'missing orderNum' });
  assert.equal(g._writes.length, 0);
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
    test(name + ': order-log placeholder is not configured', () => {
      const g = load({ keepPlaceholders: ['PASTE_ORDER_LOG_SPREADSHEET_ID'] });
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
    assert.deepEqual(r, { ok: false, error: 'Order Log column E is not "Customer Van" — the columns have moved' });
    assert.ok(!JSON.stringify(r).includes('jane@example.test'));
    assert.ok(!JSON.stringify(r).includes('Customer Email'));
    assert.equal(g._writes.length, 0);
  }
});

test('header guard names the letter and expected header for B and F', () => {
  const b = orderLogGrid(); b[3][1] = 'Order #';
  assert.equal(load({ grid: b }).vanlabOrder({ idToken: 'T', orderNum: '1213' }).error, 'Order Log column B is not "VanLab Order Number" — the columns have moved');
  const f = orderLogGrid(); f[3][5] = 'Assembly';
  assert.equal(load({ grid: f }).vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 5 }).error, 'Order Log column F is not "Kit Level/Assembly Number (Link)" — the columns have moved');
});

test('header guard tolerates spacing and case in the headers', () => {
  const g = orderLogGrid(); g[3][4] = '  customer   VAN ';
  assert.equal(load({ grid: g }).vanlabOrder({ idToken: 'T', orderNum: '1213' }).ok, true);
});

test('re-read: order moved since the first read means no write', () => {
  const g = load({ beforeReread: grid => { grid[4][1] = '1999'; } });
  assert.deepEqual(plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 3627 })), { ok: false, error: 'The Order Log changed while writing — try again' });
  assert.equal(g._writes.length, 0);
  assert.deepEqual(plain(g._events), ['wait:30000', 'release']);
});

test('re-read: cell now holds the same number is written:false; another number is a conflict', () => {
  const same = load({ beforeReread: grid => { grid[4][8] = 3627; } });
  assert.deepEqual(plain(same.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 3627 })), { ok: true, written: false });
  assert.equal(same._writes.length, 0);
  const other = load({ beforeReread: grid => { grid[4][8] = 3700; } });
  assert.deepEqual(plain(other.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 3627 })), { ok: false, error: 'GB Invoice # already holds 3700' });
  assert.equal(other._writes.length, 0);
});

test('re-read: the row is gone (empty) means no write', () => {
  const g = load({ beforeReread: grid => { grid[4] = []; } });
  assert.equal(g.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 3627 }).error, 'The Order Log changed while writing — try again');
  assert.equal(g._writes.length, 0);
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

test('a GB Invoice # cell holding a Date, false, 0 or an error string is a conflict, never overwritten', () => {
  for (const cell of [new Date(2026, 10, 1), false, 0, '#REF!']) {
    const grid = orderLogGrid(); grid[4][8] = cell;
    const g = load({ grid });
    const r = plain(g.vanlabSetInvoice({ idToken: 'T', orderNum: '1213', invoiceNumber: 3627 }));
    assert.equal(r.ok, false);
    assert.match(r.error, /^GB Invoice # already holds /);
    assert.equal(g._writes.length, 0);
  }
});

test('doPost routes each action to the gate, not to unknown action', () => {
  let src = rawSource.replace('const OWNER_UIDS = [];', 'const OWNER_UIDS = ["o"];');
  for (const [from, to] of [['PASTE_TOKEN', 'TOK'], ['PASTE_FIREBASE_API_KEY', 'APIKEY1'], ['PASTE_ORDER_LOG_SPREADSHEET_ID', 'ORDERLOG1'], ['PASTE_COST_SHEET_SPREADSHEET_ID', 'COSTSHEET1']]) {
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
