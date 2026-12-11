import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.Pricing = require('../js/pricing.js');
globalThis.InvoiceLines = require('../js/invoice-lines.js');
globalThis.VanlabPricing = require('../js/vanlab-pricing.js');
const VanlabCard = require('../js/vanlab-card.js');
const VP = globalThis.VanlabPricing;

const prices = () => ({
  rates: { cutPerSheet: 125, cratePlywoodPerSheet: 65, cratePlywoodSheets: 3.5, recamPerHour: 100 },
  vans: { '30': { vanKey: '30', vanName: 'Fake Sprinter 170', pricedAs: 'Sprinter 170', hardware: 425.78, laborShip: 325, laborInstall: 240, crateSheets: 3 } },
});

// A hand-built row in the shape VanlabBillingModel.build() makes.
function readyRow(o = {}) {
  const delivery = o.delivery || 'ship';
  const extras = o.extras || [];
  const kit = Array.from({ length: 15 }, (_, i) => `fk_part${i + 1}`);
  const priced = VP.priceOrder({ prices: prices(), vanKey: '30', orderNum: '1213', kitSheets: 15, delivery, hex: false, extras });
  return {
    orderNum: '1213', jobKeys: ['proj_A'], jobNames: ['Job A'], state: 'ready', reason: '',
    sheets: [...kit.map(k => ({ fileKey: k, jobKey: 'proj_A', sheetLabel: k, crate: false })), { fileKey: 'fk_crate', jobKey: 'proj_A', sheetLabel: 'Order 1213 Crate', crate: true }],
    cutCount: 16, sheetCount: 16, kitSheetKeys: kit, crateSheetKeys: ['fk_crate'],
    vanKey: '30', vanName: 'Sprinter 170', delivery, deliveryFromLog: delivery, deliveryConflict: null, crateRequired: delivery !== 'install',
    hex: false, extras, lines: priced.lines, total: priced.total, ...o,
  };
}
const otherRow = (state, reason, o = {}) => ({
  orderNum: '1300', jobKeys: ['proj_B'], jobNames: ['Job B'], state, reason, sheets: [{ fileKey: 'fk_b1', jobKey: 'proj_B', sheetLabel: 'B1', crate: false }],
  cutCount: 1, sheetCount: 1, kitSheetKeys: ['fk_b1'], crateSheetKeys: [], vanKey: null, vanName: null, delivery: null, deliveryFromLog: null,
  deliveryConflict: null, crateRequired: null, hex: false, extras: [], lines: null, total: null, ...o,
});
const card = (rows, o = {}) => ({
  customerKey: 'cust_Fakevan Holdings', customerName: 'Fakevan Holdings', vanlabStart: '2026-11-01', busyInvoice: null,
  pricesError: null, startMissing: false, billedOutside: false, rows, ...o,
});
const UI = (o = {}) => ({ dataOk: true, openOrder: null, form: null, choices: {}, ...o });
const has = (html, s) => html.includes(s);
const billBtn = html => /data-act="vl-bill"/.test(html);
const billDisabled = html => /<button[^>]*data-act="vl-bill"[^>]*disabled/.test(html);

/* ── cardHtml: header, notes, rows ── */
test('header: customer name and "N orders · M ready"', () => {
  const html = VanlabCard.cardHtml(card([readyRow(), otherRow('partly-cut', '3 of 4 sheets cut.')]), UI());
  assert.ok(has(html, 'Fakevan Holdings'));
  assert.ok(has(html, '2 orders · 1 ready'));
  assert.ok(has(VanlabCard.cardHtml(card([readyRow()]), UI()), '1 order · 1 ready'));
});

test('ready row: summary words and Bill button carrying order + customer', () => {
  const html = VanlabCard.cardHtml(card([readyRow()]), UI());
  assert.ok(has(html, 'Order 1213'));
  assert.ok(has(html, 'Sprinter 170'));
  assert.ok(has(html, 'ship + crate'));
  assert.ok(has(html, '15 kit sheets'));
  assert.ok(has(html, '$3,228.28'));
  assert.match(html, /data-act="vl-bill"[^>]*data-order="1213"/);
  assert.ok(has(html, 'data-ck="cust_Fakevan Holdings"'));
  assert.ok(!billDisabled(html));
});

test('delivery words: pickup + crate, install (no crate)', () => {
  assert.ok(has(VanlabCard.cardHtml(card([readyRow({ delivery: 'pickup' })]), UI()), 'pickup + crate'));
  assert.ok(has(VanlabCard.cardHtml(card([readyRow({ delivery: 'install' })]), UI()), 'install (no crate)'));
});

test('singular kit sheet', () => {
  const r = readyRow({ kitSheetKeys: ['fk_part1'] });
  assert.ok(has(VanlabCard.cardHtml(card([r]), UI()), '1 kit sheet ·'));
});

test('Bill only on ready rows; Check again only on lookup-failed / not-in-order-log', () => {
  const states = [
    ['partly-cut', '3 of 4 sheets cut.'], ['already-billed', 'Order 1300 is already on invoice 3640.'], ['before-start', 'Part of order 1300 was cut before VanLab billing started — bill it by hand.'],
    ['order-conflict', 'Job X also carries this order — fix its file names first.'], ['delivery-unknown', "The CRM doesn't say ship, pickup or install — pick one."],
    ['no-kit-sheets', 'Every sheet is ticked as a crate sheet — untick the kit sheets.'], ['not-priced', "The CRM doesn't give a van for this order."],
    ['prices-missing', 'Loading prices…'], ['checking', 'Looking up order 1300…'],
  ];
  states.forEach(([s, reason]) => {
    const html = VanlabCard.cardHtml(card([otherRow(s, reason)]), UI());
    assert.ok(!billBtn(html), `${s}: no Bill`);
    assert.ok(!has(html, 'vl-check'), `${s}: no Check again`);
    assert.ok(/order 1300/i.test(html), `${s}: names the order`);
  });
  ['lookup-failed', 'not-in-order-log'].forEach(s => {
    const html = VanlabCard.cardHtml(card([otherRow(s, 'Could not read')]), UI());
    assert.ok(!billBtn(html));
    assert.match(html, /data-act="vl-check"[^>]*data-order="1300"/);
    assert.ok(has(html, 'Check again'));
  });
});

test('non-ready row shows its reason; checking row says Looking up order N…', () => {
  const html = VanlabCard.cardHtml(card([otherRow('partly-cut', '3 of 4 sheets cut.')]), UI());
  assert.ok(has(html, 'Order 1300 · '));
  assert.ok(has(html, '3 of 4 sheets cut.'));
  const chk = VanlabCard.cardHtml(card([otherRow('checking', 'Looking up order 1300…')]), UI());
  assert.ok(has(chk, 'Looking up order 1300…'));
});

test('card notes: start missing', () => {
  const html = VanlabCard.cardHtml(card([], { startMissing: true, vanlabStart: null }), UI());
  assert.ok(has(html, 'Set the VanLab start date in Settings › Customers before billing VanLab here.'));
});

test('card notes: billed outside — rows listed, Bill disabled', () => {
  const html = VanlabCard.cardHtml(card([readyRow()], { billedOutside: true }), UI());
  assert.ok(has(html, 'VanLab Holdings is still set to Billed outside this app (Settings › Customers) — untick it to bill here.'));
  assert.ok(has(html, 'Order 1213'));
  assert.ok(billDisabled(html));
});

test('card notes: prices error — Bill disabled', () => {
  const html = VanlabCard.cardHtml(card([readyRow()], { pricesError: 'sheet not shared' }), UI());
  assert.ok(has(html, "Couldn't read the cost sheet — sheet not shared."));
  assert.ok(billDisabled(html));
});

test('card notes: busy invoice — Bill disabled', () => {
  const html = VanlabCard.cardHtml(card([readyRow()], { busyInvoice: 3640 }), UI());
  assert.ok(has(html, 'Finish invoice 3640 first — Imported OK or Cancel, at the top of this screen.'));
  assert.ok(billDisabled(html));
});

test('Bill disabled while owner data has not loaded', () => {
  assert.ok(billDisabled(VanlabCard.cardHtml(card([readyRow()]), UI({ dataOk: false }))));
});

test('escaping: a description with <b> and quotes never reaches the page raw', () => {
  const row = readyRow({ extras: [{ kind: 'custom', description: 'Trim <b>"extra"</b> & more', qbItem: 'Labor', quantity: 1, rate: 10 }] });
  const html = VanlabCard.cardHtml(card([row], { customerName: 'Fake <i>Co</i>' }), UI({ openOrder: '1213' }));
  assert.ok(!has(html, '<b>'));
  assert.ok(!has(html, '<i>Co'));
  assert.ok(has(html, '&lt;b&gt;'));
  assert.ok(has(html, '&quot;extra&quot;'));
  assert.ok(has(html, 'Fake &lt;i&gt;Co&lt;/i&gt;'));
  const bad = otherRow('lookup-failed', 'boom <script>alert(1)</script>');
  assert.ok(!has(VanlabCard.cardHtml(card([bad]), UI()), '<script>'));
});

/* ── cardHtml: the open row ── */
test('closed row: no controls; order text carries vl-open', () => {
  const html = VanlabCard.cardHtml(card([readyRow()]), UI());
  assert.match(html, /data-act="vl-open"[^>]*data-order="1213"/);
  assert.ok(!has(html, 'vl-delivery'));
  assert.ok(!has(html, 'vl-crate'));
});

test('open ready row: lines table with descriptions and total', () => {
  const html = VanlabCard.cardHtml(card([readyRow()]), UI({ openOrder: '1213' }));
  assert.ok(has(html, 'Cut Fake Sprinter 170 Kit - Order 1213'));
  assert.ok(has(html, 'Plywood For Crate'));
  assert.ok(has(html, '15 × $125'));
  assert.ok(has(html, '$3,228.28'));
});

test('open row: delivery buttons, current one marked', () => {
  const html = VanlabCard.cardHtml(card([readyRow({ delivery: 'pickup' })]), UI({ openOrder: '1213' }));
  ['ship', 'pickup', 'install'].forEach(d => assert.match(html, new RegExp(`data-act="vl-delivery"[^>]*data-delivery="${d}"`)));
  assert.match(html, /data-delivery="pickup"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-delivery="pickup"/);
  assert.ok(!/data-delivery="ship"[^>]*aria-pressed="true"/.test(html));
});

test('open row: deliveryConflict text shown above the delivery buttons', () => {
  const r = otherRow('delivery-unknown', 'x', { deliveryConflict: 'The CRM says install but also asks for a shipping crate — pick one.' });
  const html = VanlabCard.cardHtml(card([r]), UI({ openOrder: '1300' }));
  assert.ok(has(html, 'The CRM says install but also asks for a shipping crate — pick one.'));
  assert.ok(html.indexOf('shipping crate — pick one') < html.indexOf('vl-delivery'));
});

test('open row: a crate-sheet checkbox per sheet, checked = crate', () => {
  const html = VanlabCard.cardHtml(card([readyRow()]), UI({ openOrder: '1213' }));
  assert.equal((html.match(/data-act="vl-crate"/g) || []).length, 16);
  assert.match(html, /<input[^>]*data-act="vl-crate"[^>]*data-file="fk_crate"[^>]*checked/);
  assert.ok(!/<input[^>]*data-file="fk_part1"[^>]*checked/.test(html));
});

test('open row: extras list with × (vl-remove) and the three add buttons', () => {
  const row = readyRow({ extras: [{ kind: 'recam', hours: 2 }, { kind: 'recut', sheets: 1 }] });
  const html = VanlabCard.cardHtml(card([row]), UI({ openOrder: '1213' }));
  assert.match(html, /data-act="vl-remove"[^>]*data-index="0"/);
  assert.match(html, /data-act="vl-remove"[^>]*data-index="1"/);
  ['recam', 'recut', 'custom'].forEach(k => assert.match(html, new RegExp(`data-act="vl-form"[^>]*data-kind="${k}"`)));
  assert.ok(has(html, 'Re-CAM'));
  assert.ok(has(html, 'Recut'));
  assert.ok(has(html, 'Add a line'));
});

test('open form: fields, Add and Cancel; item select lists every QB item; typed text restored', () => {
  const form = { order: '1213', kind: 'custom', text: { description: 'Extra "trim"', qbItem: 'Labor', quantity: '2', rate: '15' } };
  const html = VanlabCard.cardHtml(card([readyRow()]), UI({ openOrder: '1213', form }));
  assert.match(html, /data-act="vl-add"/);
  assert.match(html, /data-act="vl-form-cancel"/);
  VP.QB_ITEMS.forEach(i => assert.ok(has(html, `<option value="${i}"`)));
  assert.ok(has(html, 'Extra &quot;trim&quot;'));
  assert.match(html, /<option value="Labor" selected/);
  const recam = VanlabCard.cardHtml(card([readyRow()]), UI({ openOrder: '1213', form: { order: '1213', kind: 'recam', text: { hours: '1.5' } } }));
  assert.match(recam, /data-field="hours"[^>]*value="1.5"|value="1.5"[^>]*data-field="hours"/);
  const recut = VanlabCard.cardHtml(card([readyRow()]), UI({ openOrder: '1213', form: { order: '1213', kind: 'recut', text: {} } }));
  assert.match(recut, /data-field="sheets"/);
});

test('open row appears only for states with sheets and not billed/before-start/conflict/checking', () => {
  ['already-billed', 'before-start', 'order-conflict', 'checking'].forEach(s => {
    const html = VanlabCard.cardHtml(card([otherRow(s, 'r')]), UI({ openOrder: '1300' }));
    assert.ok(!has(html, 'vl-delivery'), s);
    assert.ok(!has(html, 'data-act="vl-open"'), `${s}: not clickable`);
  });
  ['partly-cut', 'delivery-unknown', 'not-priced', 'lookup-failed', 'no-kit-sheets'].forEach(s => {
    const html = VanlabCard.cardHtml(card([otherRow(s, 'r')]), UI({ openOrder: '1300' }));
    assert.ok(has(html, 'vl-delivery'), s);
  });
});

test('status message from the controller is shown', () => {
  const html = VanlabCard.cardHtml(card([readyRow()]), UI({ message: 'Type how many hours.' }));
  assert.ok(has(html, 'Type how many hours.'));
});

/* ── controller ── */
function makeCard(ep = {}) {
  const calls = { prices: 0, orders: [] };
  const endpoint = {
    vanlabPrices: async tok => { calls.prices++; calls.tok = tok; return ep.prices === undefined ? prices() : (typeof ep.prices === 'function' ? ep.prices() : ep.prices); },
    vanlabOrder: async (n, tok) => { calls.orders.push(n); return typeof ep.order === 'function' ? ep.order(n) : (ep.order === undefined ? { orderNum: n, vanKey: '30' } : ep.order); },
  };
  if (ep.lookup !== undefined) endpoint.lookupOrder = async (n, tok) => { calls.names = (calls.names || []).concat(n); calls.nameTok = tok; return typeof ep.lookup === 'function' ? ep.lookup(n) : ep.lookup; };
  let changes = 0;
  const c = VanlabCard.create();
  c.init({ getIdToken: async () => 'tok', endpoint, onChange: () => { changes++; } });
  return { c, calls, changes: () => changes };
}
const tick = () => new Promise(r => setTimeout(r, 0));

test('loadPrices: ok, null (not set up), throw', async () => {
  let t = makeCard();
  assert.equal(t.c.prices, null);
  await t.c.loadPrices();
  assert.deepEqual(t.c.prices, prices());
  assert.equal(t.calls.tok, 'tok');
  assert.ok(t.changes() >= 1);
  t = makeCard({ prices: null });
  await t.c.loadPrices();
  assert.deepEqual(t.c.prices, { error: "The Apps Script connection isn't set up on this computer" });
  t = makeCard({ prices: () => { throw new Error('quota'); } });
  await t.c.loadPrices();
  assert.deepEqual(t.c.prices, { error: 'quota' });
});

test('reset clears everything then loads prices', async () => {
  const t = makeCard();
  t.c.setDelivery('1213', 'ship');
  await t.c.ensureLookups(['1213']);
  t.c.toggleOpen('1213');
  await t.c.reset();
  assert.equal(t.c.choicesOf('1213'), undefined);
  assert.equal(t.c.openOrder, null);
  assert.deepEqual(t.c.orders, {});
  assert.deepEqual(t.c.prices, prices());
});

test('ensureLookups: one request per order, cached, in-flight de-duped', async () => {
  const t = makeCard();
  const a = t.c.ensureLookups(['1213', '1300']);
  t.c.ensureLookups(['1213']);   // in flight: no second request
  await a;
  await t.c.ensureLookups(['1213', '1300']);   // cached
  assert.deepEqual(t.calls.orders.sort(), ['1213', '1300']);
  assert.equal(t.c.orders['1213'].vanKey, '30');
});

test('ensureLookups: null -> not set up; throw -> error; notFound kept', async () => {
  let t = makeCard({ order: null });
  await t.c.ensureLookups(['1']);
  assert.deepEqual(t.c.orders['1'], { error: "The Apps Script connection isn't set up on this computer" });
  t = makeCard({ order: () => { throw new Error('timeout'); } });
  await t.c.ensureLookups(['1']);
  assert.deepEqual(t.c.orders['1'], { error: 'timeout' });
  t = makeCard({ order: { notFound: true } });
  await t.c.ensureLookups(['1']);
  assert.deepEqual(t.c.orders['1'], { notFound: true });
});

test('a failed lookup is not retried on its own, but checkAgain re-fetches', async () => {
  let n = 0;
  const t = makeCard({ order: () => { n++; if (n === 1) throw new Error('boom'); return { orderNum: '1', vanKey: '30' }; } });
  await t.c.ensureLookups(['1']);
  await t.c.ensureLookups(['1']);
  assert.equal(n, 1);
  await t.c.checkAgain('1');
  assert.equal(n, 2);
  assert.equal(t.c.orders['1'].vanKey, '30');
});

test('a lookup that finishes after reset is ignored', async () => {
  const t = makeCard();
  const p = t.c.ensureLookups(['1213']);
  await t.c.reset();
  await p;
  assert.deepEqual(t.c.orders, {});
});

test('choices: setDelivery / setCrate / addExtra / removeExtra feed choicesOf', () => {
  const t = makeCard();
  assert.equal(t.c.choicesOf('1213'), undefined);
  t.c.setDelivery('1213', 'pickup');
  t.c.setDelivery('1213', 'courier');   // ignored
  t.c.setCrate('1213', 'fk_a', true);
  t.c.setCrate('1213', 'fk_b', false);
  assert.equal(t.c.addExtra('1213', { kind: 'recam', hours: 2 }), true);
  assert.equal(t.c.addExtra('1213', { kind: 'recut', sheets: 1 }), true);
  let ch = t.c.choicesOf('1213');
  assert.equal(ch.delivery, 'pickup');
  assert.deepEqual(ch.crate, { fk_a: true, fk_b: false });
  assert.deepEqual(ch.extras, [{ kind: 'recam', hours: 2 }, { kind: 'recut', sheets: 1 }]);
  t.c.removeExtra('1213', 0);
  ch = t.c.choicesOf('1213');
  assert.deepEqual(ch.extras, [{ kind: 'recut', sheets: 1 }]);
  assert.ok(t.changes() >= 6);
});

test('addExtra refuses blank / NaN with a status message and stores nothing', () => {
  const t = makeCard();
  assert.equal(t.c.addExtra('1213', { kind: 'recam', hours: NaN }), false);
  assert.ok(t.c.message);
  assert.equal(t.c.addExtra('1213', { kind: 'recut', sheets: NaN }), false);
  assert.equal(t.c.addExtra('1213', { kind: 'custom', description: '  ', qbItem: 'Labor', quantity: 1, rate: 5 }), false);
  assert.equal(t.c.addExtra('1213', { kind: 'custom', description: 'x', qbItem: '', quantity: 1, rate: 5 }), false);
  assert.equal(t.c.addExtra('1213', { kind: 'custom', description: 'x', qbItem: 'Labor', quantity: NaN, rate: 5 }), false);
  assert.equal(t.c.addExtra('1213', { kind: 'custom', description: 'x', qbItem: 'Labor', quantity: 1, rate: NaN }), false);
  assert.equal(t.c.addExtra('1213', { kind: 'bogus' }), false);
  assert.equal(t.c.choicesOf('1213'), undefined);
});

test('addExtra passes odd-but-numeric values on (priceOrder refuses them)', () => {
  const t = makeCard();
  assert.equal(t.c.addExtra('1213', { kind: 'recam', hours: -1 }), true);
  assert.equal(t.c.choicesOf('1213').extras.length, 1);
});

test('submitForm parses typed text, closes the form on success, keeps it on a blank', () => {
  const t = makeCard();
  t.c.openForm('1213', 'recam');
  assert.equal(t.c.submitForm('1213', 'recam', { hours: '' }), false);
  assert.ok(t.c.form);
  assert.equal(t.c.submitForm('1213', 'recam', { hours: '1.5' }), true);
  assert.equal(t.c.form, null);
  assert.deepEqual(t.c.choicesOf('1213').extras, [{ kind: 'recam', hours: 1.5 }]);
  assert.equal(t.c.submitForm('1213', 'custom', { description: 'Trim', qbItem: 'Labor', quantity: '2', rate: '15.50' }), true);
  assert.deepEqual(t.c.choicesOf('1213').extras[1], { kind: 'custom', description: 'Trim', qbItem: 'Labor', quantity: 2, rate: 15.5 });
  assert.equal(t.c.submitForm('1213', 'recut', { sheets: 'two' }), false);
});

test('form state: openForm / setFormField / closeForm; one open row at a time', () => {
  const t = makeCard();
  t.c.openForm('1213', 'custom');
  t.c.setFormField('description', 'Trim');
  assert.deepEqual(t.c.form, { order: '1213', kind: 'custom', text: { description: 'Trim' } });
  t.c.closeForm();
  assert.equal(t.c.form, null);
  t.c.toggleOpen('1213');
  assert.equal(t.c.openOrder, '1213');
  t.c.toggleOpen('1300');
  assert.equal(t.c.openOrder, '1300');
  t.c.toggleOpen('1300');
  assert.equal(t.c.openOrder, null);
});

test('clearOrder drops choices, open row, form and the cached lookup', async () => {
  const t = makeCard();
  await t.c.ensureLookups(['1213']);
  t.c.setDelivery('1213', 'ship');
  t.c.toggleOpen('1213');
  t.c.openForm('1213', 'recut');
  t.c.clearOrder('1213');
  assert.equal(t.c.choicesOf('1213'), undefined);
  assert.equal(t.c.openOrder, null);
  assert.equal(t.c.form, null);
  assert.equal(t.c.orders['1213'], undefined);
});

test('the default singleton exposes the same controller surface', () => {
  ['init', 'reset', 'loadPrices', 'ensureLookups', 'checkAgain', 'choicesOf', 'toggleOpen', 'setDelivery', 'setCrate', 'addExtra', 'removeExtra', 'clearOrder', 'cardHtml', 'ui'].forEach(k =>
    assert.equal(typeof VanlabCard[k], 'function', k));
  assert.equal(VanlabCard.prices, null);
  assert.deepEqual(VanlabCard.orders, {});
});

test('a slow old lookup never overwrites a newer one (checkAgain mid-flight)', async () => {
  const gates = [];
  const endpoint = {
    vanlabPrices: async () => prices(),
    vanlabOrder: n => new Promise(res => gates.push(v => res({ orderNum: n, tag: v }))),
  };
  const c = VanlabCard.create();
  c.init({ getIdToken: async () => 't', endpoint, onChange() {} });
  const first = c.ensureLookups(['1']);
  await tick();
  const second = c.checkAgain('1');
  await tick();
  assert.equal(gates.length, 2);
  gates[1]('new'); await second;
  gates[0]('old'); await first;
  assert.equal(c.orders['1'].tag, 'new');
});

/* ── Credit / $0 labels (2026-11-29) ── */
const credit = (o = {}) => ({ kind: 'custom', description: 'Returned hinges', qbItem: 'Materials', quantity: 1, rate: -40, ...o });

test('credit: the open order shows the credit line in red with a note above Total', () => {
  const html = VanlabCard.cardHtml(card([readyRow({ extras: [credit()] })]), UI({ openOrder: '1213' }));
  assert.match(html, /<tr class="vl-credit"><td>Credit - Returned hinges<\/td>/);
  assert.ok(has(html, '−$40'));
  const note = html.indexOf('This bill has a credit of $40 — check it\'s meant.');
  assert.ok(note > 0, 'credit note shown');
  assert.ok(note < html.indexOf('>Total<'), 'note sits above the total');
});

test('credit: the extra-lines list tags the minus line Credit', () => {
  const html = VanlabCard.cardHtml(card([readyRow({ extras: [credit()] })]), UI({ openOrder: '1213' }));
  assert.match(html, /<li class="vl-credit"><span class="vl-flag vl-flag--credit">Credit<\/span>/);
});

test('$0 line: gently flagged, not blocked', () => {
  const html = VanlabCard.cardHtml(card([readyRow({ extras: [credit({ description: 'Free sample', rate: 0 })] })]), UI({ openOrder: '1213' }));
  assert.ok(has(html, '<span class="vl-flag vl-flag--zero">$0 line</span>'));
  assert.ok(!has(html, 'has a credit'));
  assert.ok(billBtn(html) && !billDisabled(html));
});

test('no credit, no zero: no flags, no note', () => {
  const html = VanlabCard.cardHtml(card([readyRow({ extras: [credit({ rate: 40 })] })]), UI({ openOrder: '1213' }));
  assert.ok(!has(html, 'vl-flag'));
  assert.ok(!has(html, 'vl-credit'));
  assert.ok(!has(html, 'has a credit'));
});

/* ── the kit buyer's name, from the sticker lookup (2026-12-11; fake names only — public repo) ── */
test('lookup: the buyer name from the sticker lookup joins the order', async () => {
  const t = makeCard({ lookup: { orderNum: '1213', customer: 'Jane Testperson' } });
  await t.c.ensureLookups(['1213']);
  assert.deepEqual(t.c.orders['1213'], { orderNum: '1213', vanKey: '30', buyerName: 'Jane Testperson' });
  assert.deepEqual(t.calls.names, ['1213']);
  assert.equal(t.calls.nameTok, 'tok');
});

test('lookup: a feed/Order Log conflict still gives the name', async () => {
  const t = makeCard({ lookup: { conflict: { orderNum: '1213', customer: 'Sam Fakename' } } });
  await t.c.ensureLookups(['1213']);
  assert.equal(t.c.orders['1213'].buyerName, 'Sam Fakename');
});

test('lookup: no name, a failed name lookup, or no lookupOrder leaves the order as before', async () => {
  for (const lookup of [{ orderNum: '1213', customer: '' }, null, () => { throw new Error('not found'); }]) {
    const t = makeCard({ lookup });
    await t.c.ensureLookups(['1213']);
    assert.deepEqual(t.c.orders['1213'], { orderNum: '1213', vanKey: '30' });
  }
  const t = makeCard();
  await t.c.ensureLookups(['1213']);
  assert.deepEqual(t.c.orders['1213'], { orderNum: '1213', vanKey: '30' });
});

test('lookup: a failed or not-found order never gets a name', async () => {
  let t = makeCard({ order: () => { throw new Error('quota'); }, lookup: { customer: 'Jane Testperson' } });
  await t.c.ensureLookups(['1213']);
  assert.deepEqual(t.c.orders['1213'], { error: 'quota' });
  t = makeCard({ order: { notFound: true }, lookup: { customer: 'Jane Testperson' } });
  await t.c.ensureLookups(['1213']);
  assert.deepEqual(t.c.orders['1213'], { notFound: true });
});

test('lookup: a slow name lookup never holds the order up', async () => {
  const endpoint = {
    vanlabPrices: async () => prices(),
    vanlabOrder: async n => ({ orderNum: n, vanKey: '30' }),
    lookupOrder: () => new Promise(() => {}),   // never answers
  };
  const c = VanlabCard.create();
  c.init({ getIdToken: async () => 't', endpoint, onChange() {}, nameWaitMs: 20 });
  await c.ensureLookups(['1213']);
  assert.deepEqual(c.orders['1213'], { orderNum: '1213', vanKey: '30' });
});

test('lookup: a name arriving after reset or checkAgain is dropped with its order', async () => {
  const gates = [];
  const endpoint = {
    vanlabPrices: async () => prices(),
    vanlabOrder: async n => ({ orderNum: n, vanKey: '30' }),
    lookupOrder: () => new Promise(res => gates.push(res)),
  };
  const c = VanlabCard.create();
  c.init({ getIdToken: async () => 't', endpoint, onChange() {} });
  const first = c.ensureLookups(['1213']);
  await tick();
  const second = c.checkAgain('1213');
  await tick();
  gates[1]({ customer: 'Sam Fakename' }); await second;
  gates[0]({ customer: 'Jane Testperson' }); await first;
  assert.equal(c.orders['1213'].buyerName, 'Sam Fakename');
  const third = c.checkAgain('1213');
  await tick();
  const reset = c.reset();
  gates[2]({ customer: 'Jane Testperson' }); await third; await reset;
  assert.deepEqual(c.orders, {});
});
