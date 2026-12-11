import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
globalThis.PathUtils = require('../js/path-utils.js');
globalThis.Pricing = require('../js/pricing.js');
globalThis.InvoiceLines = require('../js/invoice-lines.js');
globalThis.Keys = require('../js/keys.js');
globalThis.LogRows = require('../js/log-rows.js');
globalThis.VanlabPrint = require('../js/vanlab-print.js');
// assembly-levels.js has no module.exports (plain browser global): evaluate it the way the app's script tag does.
globalThis.AssemblyLevels = new Function(readFileSync(new URL('../js/assembly-levels.js', import.meta.url), 'utf8') + '; return AssemblyLevels;')();
globalThis.VanlabPricing = require('../js/vanlab-pricing.js');
globalThis.BillingModel = require('../js/billing-model.js');
const VanlabBillingModel = require('../js/vanlab-billing-model.js');
const { BillingModel } = globalThis;
const { Pricing } = globalThis;

const prices = () => ({
  rates: { cutPerSheet: 125, cratePlywoodPerSheet: 65, cratePlywoodSheets: 3.5, recamPerHour: 100 },
  vans: {
    '30': { vanKey: '30', vanName: 'Fake Sprinter 170', pricedAs: 'Sprinter 170', hardware: 425.78, laborShip: 325, laborInstall: 240, crateSheets: 3 },
    '38': { vanKey: '38', vanName: 'Test Van B', pricedAs: 'X', hardware: null, laborShip: 300, laborInstall: 200, crateSheets: 3 },
  },
});
const FV = 'Fakevan Holdings';
const FVK = 'cust_' + FV;
const iso = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0).toISOString();
const T = iso(2026, 11, 20);
const lookup = (o = {}) => ({ orderNum: '1213', vanKey: '30', vanRaw: 'Fake Sprinter', assembly: '30-01', delivery: 'ship', crateRequired: true, gbInvoice: null, ...o });

// jobs: { jobName: { sheets: [{ name, cut, status, invoiceNumber, override }], details: true|false, pc: projectCustomer } }
function world({ jobs, customers, orders = {}, choices = {}, pr = prices(), billingStart = null, invoices = [] }) {
  const jobKeyOf = n => 'proj_' + n;
  const customerKeyOf = n => 'cust_' + n;
  const sheetDocs = [], comps = {}, sbs = {}, jbs = {}, pcs = {};
  Object.entries(jobs).forEach(([jobName, j]) => {
    (j.sheets || []).forEach(s => {
      const fk = 'fk_' + s.name;
      sheetDocs.push({ fileKey: fk, fileName: s.name, sheetTitle: s.name.replace('.html', ''), jobName, totalTime: '00:10:00', toolpaths: [{ name: 'Profile' }], archiveUrl: '' });
      if (s.cut) comps[fk] = { status: 'complete', completedAt: s.cut, operator: 'Collin', notes: '' };
      if (s.status || s.override) sbs[fk] = { status: s.status || 'unbilled', invoiceNumber: s.invoiceNumber ?? null, cutDateOverride: s.override ?? null };
    });
    if (j.details !== false) jbs[jobKeyOf(jobName)] = { jobName, customerKey: customerKeyOf(FV), customerName: FV, ...(j.labor ? { laborLines: j.labor } : {}) };
    if (j.pc !== undefined) pcs[jobKeyOf(jobName)] = j.pc;
  });
  const input = {
    sheets: sheetDocs,
    completionOf: fk => comps[fk] || null, sheetBillingOf: fk => sbs[fk] || null,
    jobBillingOf: jk => jbs[jk] || null, customerBillingOf: ck => (customers || {})[ck] || null,
    projectCustomerOf: jk => pcs[jk] || null,
    customerKeyOf, jobKeyOf, compare: (a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true }),
    billingStart, inProgressInvoices: invoices,
    prices: pr, orders, choicesOf: on => choices[on],
  };
  return { input, comps, sbs, sheetDocs, model: VanlabBillingModel.build(input) };
}
const CB = (o = {}) => ({ [FVK]: { name: FV, priceList: 'vanlab', vanlabStart: '2026-11-01', ...o } });
const part = (n, order = '1213', cut = T) => ({ name: `Order ${order} Part ${n}.html`, cut });
const parts = (count, order = '1213', cut = T) => Array.from({ length: count }, (_, i) => part(i + 1, order, cut));
const crateSheet = (cut = T, order = '1213') => ({ name: `Order ${order} Crate.html`, cut });
const one = (w, orderNum = '1213') => w.model.cards[0].rows.find(r => r.orderNum === orderNum);
const base = (extra = {}) => world({ jobs: { 'Job A': { sheets: [...parts(15), crateSheet()] } }, customers: CB(), orders: { '1213': lookup() }, ...extra });

test('ready: 1213 check figure — Sprinter 170, 15 kit + 1 crate-named sheet, ship = 3228.28', () => {
  const w = base();
  const r = one(w);
  assert.equal(r.state, 'ready');
  assert.equal(r.total, 3228.28);
  assert.equal(r.kitSheetKeys.length, 15);
  assert.equal(r.crateSheetKeys.length, 1);
  assert.equal(r.sheetCount, 16); assert.equal(r.cutCount, 16);
  assert.equal(r.vanKey, '30'); assert.equal(r.vanName, 'Fake Sprinter 170');
  assert.equal(r.delivery, 'ship'); assert.equal(r.hex, false);
  assert.deepEqual(r.lines.map(l => l.type), ['vanlabKit', 'vanlabCrate', 'vanlabPlywood', 'vanlabHardware', 'vanlabLabor']);
  assert.equal(r.reason, '');
  assert.equal(w.model.cards.length, 1);
  assert.equal(w.model.cards[0].customerKey, FVK);
  assert.equal(w.model.cards[0].customerName, FV);
  assert.equal(w.model.cards[0].vanlabStart, '2026-11-01');
});

test('lines/total are null unless ready', () => {
  const r = one(base({ orders: {} }));
  assert.equal(r.state, 'checking');
  assert.equal(r.lines, null); assert.equal(r.total, null);
});

test('state: already-billed from sheetBilling (in-progress and billed), never priced', () => {
  const sheets = [...parts(3)];
  sheets[1] = { ...sheets[1], status: 'in-progress', invoiceNumber: 3627 };
  const r = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup() } }));
  assert.equal(r.state, 'already-billed');
  assert.equal(r.reason, 'Order 1213 is already on invoice 3627.');
  assert.equal(r.total, null);
  const sheets2 = [...parts(3)];
  sheets2[0] = { ...sheets2[0], status: 'billed', invoiceNumber: 3628 };
  assert.equal(one(world({ jobs: { J: { sheets: sheets2 } }, customers: CB() })).state, 'already-billed');
});

test('state: already-billed from the CRM gbInvoice', () => {
  const r = one(world({ jobs: { J: { sheets: parts(2) } }, customers: CB(), orders: { '1213': lookup({ gbInvoice: '3627' }) } }));
  assert.equal(r.state, 'already-billed');
  assert.equal(r.reason, 'The CRM shows this order on invoice 3627.');
});

test('precedence: already-billed beats partly-cut; partly-cut beats checking', () => {
  const sheets = [part(1), { name: 'Order 1213 Part 2.html', cut: null, status: 'billed', invoiceNumber: 5 }];
  assert.equal(one(world({ jobs: { J: { sheets } }, customers: CB() })).state, 'already-billed');
  const r = one(world({ jobs: { J: { sheets: [part(1), { name: 'Order 1213 Part 2.html', cut: null }] } }, customers: CB() }));
  assert.equal(r.state, 'partly-cut');
  assert.equal(r.reason, '1 of 2 sheets cut.');
  assert.equal(r.cutCount, 1);
});

test('partly-cut wording: 9 of 12', () => {
  const sheets = parts(12).map((s, i) => (i < 9 ? s : { ...s, cut: null }));
  assert.equal(one(world({ jobs: { J: { sheets } }, customers: CB() })).reason, '9 of 12 sheets cut.');
});

test('state: checking, lookup-failed, not-in-order-log', () => {
  const mk = orders => one(world({ jobs: { J: { sheets: parts(2) } }, customers: CB(), orders }));
  const c = mk({});
  assert.equal(c.state, 'checking'); assert.equal(c.reason, 'Looking up order 1213…');
  const f = mk({ '1213': { error: 'boom' } });
  assert.equal(f.state, 'lookup-failed'); assert.equal(f.reason, "Couldn't read the CRM copy: boom");
  const n = mk({ '1213': { notFound: true } });
  assert.equal(n.state, 'not-in-order-log');
  assert.equal(n.reason, "Order 1213 isn't in the CRM yet. Add it there, wait for the 15-minute copy, then click Check again.");
});

test('state: prices-missing while loading and on error; pricesError on the card', () => {
  const loading = world({ jobs: { J: { sheets: parts(2) } }, customers: CB(), orders: { '1213': lookup() }, pr: null });
  assert.equal(one(loading).state, 'prices-missing');
  assert.equal(one(loading).reason, 'Loading prices…');
  assert.equal(loading.model.cards[0].pricesError, null);
  const err = world({ jobs: { J: { sheets: parts(2) } }, customers: CB(), orders: { '1213': lookup() }, pr: { error: 'no tab' } });
  assert.equal(one(err).state, 'prices-missing');
  assert.equal(one(err).reason, "Couldn't read the cost sheet: no tab");
  assert.equal(err.model.cards[0].pricesError, 'no tab');
});

test('state precedence: lookup problems come before prices-missing', () => {
  const r = one(world({ jobs: { J: { sheets: parts(2) } }, customers: CB(), orders: { '1213': { notFound: true } }, pr: null }));
  assert.equal(r.state, 'not-in-order-log');
});

test('state: delivery-unknown when the log has none; a choice fixes it', () => {
  const orders = { '1213': lookup({ delivery: null, crateRequired: null }) };
  const r = one(world({ jobs: { J: { sheets: [...parts(3), crateSheet()] } }, customers: CB(), orders }));
  assert.equal(r.state, 'delivery-unknown');
  assert.equal(r.reason, "The CRM doesn't say ship, pickup or install — pick one.");
  assert.equal(r.delivery, null); assert.equal(r.deliveryFromLog, null);
  const c = one(world({ jobs: { J: { sheets: [...parts(3), crateSheet()] } }, customers: CB(), orders, choices: { '1213': { delivery: 'pickup' } } }));
  assert.equal(c.state, 'ready'); assert.equal(c.delivery, 'pickup'); assert.equal(c.deliveryFromLog, null);
});

test('delivery conflict: install + crate required, and ship + no crate; blocks until a choice', () => {
  const sheets = [...parts(3), crateSheet()];
  const a = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup({ delivery: 'install', crateRequired: true }) } }));
  assert.equal(a.state, 'delivery-unknown');
  assert.equal(a.deliveryConflict, 'The CRM says install but also asks for a shipping crate — pick one.');
  assert.equal(a.reason, a.deliveryConflict);
  const b = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup({ delivery: 'ship', crateRequired: false }) } }));
  assert.equal(b.deliveryConflict, 'The CRM says ship but no shipping crate — pick one.');
  const p = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup({ delivery: 'pickup', crateRequired: false }) } }));
  assert.equal(p.deliveryConflict, 'The CRM says pickup but no shipping crate — pick one.');
  // a choice resolves it
  const c = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup({ delivery: 'install', crateRequired: true }) }, choices: { '1213': { delivery: 'install' } } }));
  assert.equal(c.state, 'ready'); assert.equal(c.deliveryConflict, null); assert.equal(c.delivery, 'install');
  assert.equal(c.deliveryFromLog, 'install');
  // no conflict when they agree
  const ok = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup({ delivery: 'install', crateRequired: false }) } }));
  assert.equal(ok.state, 'ready'); assert.equal(ok.deliveryConflict, null);
});

test('choice wins over the log delivery; an invalid choice is ignored', () => {
  const sheets = [...parts(3), crateSheet()];
  const win = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup({ delivery: 'ship' }) }, choices: { '1213': { delivery: 'pickup' } } }));
  assert.equal(win.delivery, 'pickup'); assert.equal(win.deliveryFromLog, 'ship');
  const bad = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup({ delivery: 'ship' }) }, choices: { '1213': { delivery: 'teleport' } } }));
  assert.equal(bad.delivery, 'ship');
});

test('hex: level with hex, level without, undecodable', () => {
  const mk = assembly => one(world({ jobs: { J: { sheets: [...parts(3), crateSheet()] } }, customers: CB(), orders: { '1213': lookup({ assembly }) } }));
  const hex = mk('30-03');
  assert.equal(hex.hex, true);
  assert.equal(hex.lines[0].facts.hex, true);
  assert.equal(mk('30-05').hex, false);
  const bad = mk('whatever');
  assert.equal(bad.hex, false); assert.equal(bad.state, 'ready');
  assert.equal(mk(null).hex, false);
});

test('crate by file name (any case) and by override in both directions', () => {
  const sheets = [part(1), part(2), { name: 'Order 1213 CRATE parts.html', cut: T }];
  const mk = choices => one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup() }, choices }));
  const byName = mk({});
  assert.deepEqual(byName.kitSheetKeys, ['fk_Order 1213 Part 1.html', 'fk_Order 1213 Part 2.html']);
  assert.deepEqual(byName.crateSheetKeys, ['fk_Order 1213 CRATE parts.html']);
  assert.equal(byName.sheets.find(s => s.crateFromName).crate, true);
  const untick = mk({ '1213': { crate: { 'fk_Order 1213 CRATE parts.html': false } } });
  assert.equal(untick.crateSheetKeys.length, 0); assert.equal(untick.kitSheetKeys.length, 3);
  const cs = untick.sheets.find(s => s.fileKey === 'fk_Order 1213 CRATE parts.html');
  assert.equal(cs.crateFromName, true); assert.equal(cs.crate, false);
  const tick = mk({ '1213': { crate: { 'fk_Order 1213 Part 2.html': true } } });
  assert.deepEqual([...tick.crateSheetKeys].sort(), ['fk_Order 1213 CRATE parts.html', 'fk_Order 1213 Part 2.html']);
  assert.equal(tick.kitSheetKeys.length, 1);
  assert.equal(VanlabBillingModel.isCrateFile('x CrAtE.html'), true);
  assert.equal(VanlabBillingModel.isCrateFile('Order 5 Part 1.html'), false);
});

test('state: no-kit-sheets when every sheet is ticked crate', () => {
  const sheets = [part(1), part(2)];
  const r = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup() },
    choices: { '1213': { crate: { 'fk_Order 1213 Part 1.html': true, 'fk_Order 1213 Part 2.html': true } } } }));
  assert.equal(r.state, 'no-kit-sheets');
  assert.equal(r.reason, 'Every sheet is ticked as a crate sheet — untick the kit sheets.');
});

test('state: not-priced carries the priceOrder message', () => {
  const r = one(world({ jobs: { J: { sheets: [...parts(3), crateSheet()] } }, customers: CB(), orders: { '1213': lookup({ vanKey: '38' }) } }));
  assert.equal(r.state, 'not-priced');
  assert.match(r.reason, /hardware/);
  const u = one(world({ jobs: { J: { sheets: [...parts(3), crateSheet()] } }, customers: CB(), orders: { '1213': lookup({ vanKey: '99' }) } }));
  assert.equal(u.state, 'not-priced'); assert.match(u.reason, /Van 99/);
});

test('extras from choices are priced', () => {
  const r = one(base({ choices: { '1213': { extras: [{ kind: 'recam', hours: 1.5 }] } } }));
  assert.equal(r.state, 'ready');
  assert.equal(r.total, Pricing.round2(3228.28 + 150));
  assert.equal(r.extras.length, 1);
});

test('one order across two jobs is one row; job order by first sheet', () => {
  const w = world({ jobs: { 'Job B': { sheets: [part(3), part(4)] }, 'Job A': { sheets: [part(1), part(2), crateSheet()] } }, customers: CB(), orders: { '1213': lookup() } });
  assert.equal(w.model.cards[0].rows.length, 1);
  const r = one(w);
  assert.deepEqual(r.jobKeys, ['proj_Job A', 'proj_Job B']);
  assert.deepEqual(r.jobNames, ['Job A', 'Job B']);
  assert.equal(r.sheetCount, 5);
  assert.deepEqual(r.sheets.map(s => s.jobKey), ['proj_Job A', 'proj_Job A', 'proj_Job A', 'proj_Job B', 'proj_Job B']);
  assert.equal(r.kitSheetKeys.length, 4);
});

test('a job with no order number, or two, goes to needsAttention', () => {
  const none = world({ jobs: { J: { sheets: [{ name: 'Panel 1.html', cut: T }] } }, customers: CB() });
  assert.equal(none.model.cards.length === 0 || none.model.cards[0].rows.length === 0, true);
  assert.deepEqual(none.model.needsAttention, [{ jobKey: 'proj_J', jobName: 'J', reason: 'No order number in the sheet file names' }]);
  const two = world({ jobs: { J: { sheets: [part(1, '1213'), part(1, '1214')] } }, customers: CB() });
  assert.equal(two.model.needsAttention.length, 1);
  assert.equal(two.model.needsAttention[0].reason, 'Sheet file names carry more than one order number: 1213, 1214');
});

test('order number is read from ALL the job sheets, including ones left out', () => {
  const sheets = [{ name: 'Order 1213 Old.html', cut: iso(2026, 10, 1), status: 'billed' }, { name: 'Panel 2.html', cut: T }];
  const w = world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup() } });
  assert.equal(w.model.needsAttention.length, 0);
  assert.equal(one(w).sheetCount, 1);
});

test('vanlabStart missing or malformed: startMissing and no rows', () => {
  for (const v of [undefined, '', '11/01/2026', '2026-1-1']) {
    const w = world({ jobs: { J: { sheets: parts(2) } }, customers: CB({ vanlabStart: v }), orders: { '1213': lookup() } });
    assert.equal(w.model.cards.length, 1);
    assert.equal(w.model.cards[0].startMissing, true);
    assert.deepEqual(w.model.cards[0].rows, []);
    assert.equal(w.model.cards[0].vanlabStart, null);
  }
  assert.equal(base().model.cards[0].startMissing, false);
});

test('sheets cut before vanlabStart (or billingStart): a mixed order is before-start and never priced', () => {
  const sheets = [part(1, '1213', iso(2026, 10, 30)), part(2, '1213', T)];
  const r = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup() } }));
  assert.equal(r.state, 'before-start');
  assert.equal(r.reason, 'Part of order 1213 was cut before VanLab billing started — bill it by hand.');
  assert.equal(r.total, null); assert.equal(r.lines, null);
  assert.equal(r.sheetCount, 1);
  const bs = one(world({ jobs: { J: { sheets: [part(1, '1213', iso(2026, 11, 5)), part(2)] } }, customers: CB(), orders: { '1213': lookup() }, billingStart: '2026-11-10' }));
  assert.equal(bs.state, 'before-start');
  const ov = one(world({ jobs: { J: { sheets: [{ ...part(1, '1213', iso(2026, 10, 1)), override: '2026-11-18' }] } }, customers: CB(), orders: { '1213': lookup() } }));
  assert.equal(ov.state, 'ready');
});

test('an order wholly before the start shows nothing: no row, no needsAttention', () => {
  const allOld = world({ jobs: { J: { sheets: [part(1, '1213', iso(2026, 10, 30))] } }, customers: CB(), orders: { '1213': lookup() } });
  assert.equal(allOld.model.cards.length, 0);
  assert.deepEqual(allOld.model.needsAttention, []);
  const noNum = world({ jobs: { J: { sheets: [{ name: 'Panel 1.html', cut: iso(2026, 10, 30) }] } }, customers: CB() });
  assert.deepEqual(noNum.model.needsAttention, []);
});

test('straddling across two jobs: old job all before start, recut job after', () => {
  const w = world({ jobs: { Old: { sheets: parts(3, '1213', iso(2026, 10, 20)) }, Recut: { sheets: [{ name: 'Order 1213 Recut.html', cut: T }] } }, customers: CB(), orders: { '1213': lookup() } });
  const r = one(w);
  assert.equal(r.state, 'before-start');
  assert.deepEqual(r.jobKeys, ['proj_Recut']);
});

test('already-billed sees dropped sheets too, and beats before-start', () => {
  const sheets = [{ ...part(1, '1213', iso(2026, 10, 20)), status: 'billed', invoiceNumber: 3500 }, part(2)];
  const r = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup() } }));
  assert.equal(r.state, 'already-billed');
  assert.equal(r.reason, 'Order 1213 is already on invoice 3500.');
});

test('an order with nothing left to bill (every sheet billed or on an open invoice) shows no row; a mixed one still says already-billed', () => {
  const allBilled = parts(2).map(s => ({ ...s, status: 'billed', invoiceNumber: 3627 }));
  const done = world({ jobs: { J: { sheets: allBilled } }, customers: CB(), orders: { '1213': lookup() } });
  assert.equal((done.model.cards[0] || { rows: [] }).rows.length, 0);
  const allLocked = parts(2).map(s => ({ ...s, status: 'in-progress', invoiceNumber: 3628 }));
  const locked = world({ jobs: { J: { sheets: allLocked } }, customers: CB(), orders: { '1213': lookup() } });
  assert.equal((locked.model.cards[0] || { rows: [] }).rows.length, 0);
  // A recut sheet cut after billing: the order is mixed, so it still shows (and never prices a second kit).
  const mixed = [...allBilled, { name: 'Order 1213 Recut.html', cut: T }];
  const r = one(world({ jobs: { J: { sheets: mixed } }, customers: CB(), orders: { '1213': lookup() } }));
  assert.equal(r.state, 'already-billed');
  assert.equal(r.total, null);
});

test('an unknown sheetBilling status is already-billed', () => {
  const sheets = [...parts(2)];
  sheets[0] = { ...sheets[0], status: 'void' };
  assert.equal(one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup() } })).state, 'already-billed');
});

const ex = (order, cut = T) => ({ name: 'Order ' + order + ' Extra.html', cut });

test('order-conflict: a job carrying two order numbers marks both sibling orders; keeps needsAttention', () => {
  const w = world({ jobs: { A: { sheets: parts(10, '1213') }, B: { sheets: [ex('1213'), ex('1214')] } }, customers: CB(), orders: { '1213': lookup(), '1214': lookup({ orderNum: '1214' }) } });
  const r = one(w);
  assert.equal(r.state, 'order-conflict');
  assert.equal(r.reason, 'Job B also carries this order — fix its file names first.');
  assert.equal(r.total, null);
  assert.equal(w.model.needsAttention.length, 1);
  assert.equal(w.model.needsAttention[0].jobName, 'B');
  const s = world({ jobs: { A: { sheets: parts(4, '1214') }, B: { sheets: [ex('1213'), ex('1214')] } }, customers: CB() });
  assert.equal(one(s, '1214').state, 'order-conflict');
});

test('order-conflict precedence: after before-start; a wholly-old two-order job makes each order it names before-start', () => {
  const sheets = [part(1, '1213', iso(2026, 10, 20)), part(2)];
  const w = world({ jobs: { A: { sheets }, B: { sheets: [ex('1213'), ex('1214')] } }, customers: CB() });
  assert.equal(one(w).state, 'before-start');
  // Job B (1213 + 1214) was all cut and billed by hand before the start; job A's later 1213 sheets must not bill a second kit.
  const old = world({ jobs: { A: { sheets: parts(3, '1213') }, B: { sheets: [ex('1213', iso(2026, 10, 1)), ex('1214', iso(2026, 10, 1))] } }, customers: CB(), orders: { '1213': lookup() } });
  assert.equal(one(old).state, 'before-start');
  assert.equal(one(old).total, null);
  assert.deepEqual(old.model.needsAttention, []);
});

test('billedOutside on the card; buildDraft refuses it', () => {
  assert.equal(base().model.cards[0].billedOutside, false);
  const w = base({ customers: CB({ billedOutsideApp: true }) });
  assert.equal(w.model.cards[0].billedOutside, true);
  assert.throws(() => VanlabBillingModel.buildDraft(draftArgs(w)), /outside/i);
});

test('both models on the same data: every job lands in exactly one', () => {
  const STUDIO = 'Fake Studio', STK = 'cust_' + STUDIO;
  const customers = { ...CB(), [STK]: { name: STUDIO, priceList: 'standard' } };
  const jobs = {
    'VL via jb': { sheets: parts(2, '1301') },
    'VL via pc only': { sheets: parts(2, '1302'), details: false, pc: FV },
    'Studio job': { sheets: [{ name: 'Studio Sheet 1.html', cut: T }], pc: STUDIO },
    'Mixed job': { sheets: parts(2, '1303'), pc: FV },   // jobBilling says studio, projectCustomer says VanLab
    'Nobody': { sheets: [{ name: 'Nobody 1.html', cut: T }], details: false },
  };
  const w = world({ jobs, customers, orders: {} });
  const jbOf = w.input.jobBillingOf;
  w.input.jobBillingOf = jk => (jk === 'proj_Mixed job' || jk === 'proj_Studio job'
    ? { jobName: jk.slice(5), customerKey: STK, customerName: STUDIO, material: { kind: 'customer' }, turnaround: 'standard' } : jbOf(jk));
  const vl = VanlabBillingModel.build(w.input);
  const st = BillingModel.build({ ...w.input, laborTypes: [], priceListFor: () => ({ handlingFirst: 60, handlingRepeat: 40, hourlyRate: 135, rush: { standard: 0 }, weekendRate: 0.5, cutMinimum: 150, roundTo: 5 }), throughDate: '2026-12-31' });
  const inVl = new Set(vl.cards.flatMap(c => c.rows.flatMap(r => r.jobKeys)).concat(vl.needsAttention.map(a => a.jobKey)));
  const inSt = new Set([...st.customers.flatMap(c => c.rows.map(r => r.jobKey)), ...st.needsDetails.map(d => d.jobKey), ...st.needsAttention.map(a => a.jobKey)]);
  assert.deepEqual([...inVl].sort(), ['proj_VL via jb', 'proj_VL via pc only']);
  assert.deepEqual([...inSt].sort(), ['proj_Mixed job', 'proj_Nobody', 'proj_Studio job']);
  Object.keys(jobs).forEach(jk => assert.equal(inVl.has('proj_' + jk) + inSt.has('proj_' + jk), 1, jk));
});

test('BillingModel.jobCustomerKey: jobBilling key, then its name, then projectCustomer', () => {
  const acc = { projectCustomerOf: () => 'Pc Name', customerKeyOf: n => 'k_' + n };
  assert.equal(BillingModel.jobCustomerKey({ customerKey: 'X' }, 'j', acc), 'X');
  assert.equal(BillingModel.jobCustomerKey({ customerName: 'N' }, 'j', acc), 'k_N');
  assert.equal(BillingModel.jobCustomerKey(null, 'j', acc), 'k_Pc Name');
  assert.equal(BillingModel.jobCustomerKey({}, 'j', { ...acc, projectCustomerOf: () => null }), null);
});

test('external sheets are left out', () => {
  const sheets = [...parts(2), { ...part(3), status: 'external' }];
  const r = one(world({ jobs: { J: { sheets } }, customers: CB(), orders: { '1213': lookup() } }));
  assert.equal(r.sheetCount, 2);
  assert.equal(r.state, 'ready');
});

test('busyInvoice: in-progress invoice for the customer, else openInvoice', () => {
  const a = base({ invoices: [{ number: 4001, customerKey: FVK, status: 'in-progress' }, { number: 4000, customerKey: FVK, status: 'imported' }] });
  assert.equal(a.model.cards[0].busyInvoice, 4001);
  const b = world({ jobs: { J: { sheets: parts(2) } }, customers: CB({ openInvoice: 4002 }), orders: { '1213': lookup() } });
  assert.equal(b.model.cards[0].busyInvoice, 4002);
  assert.equal(base().model.cards[0].busyInvoice, null);
});

test('job recognised by jobBilling key and by projectCustomer alone', () => {
  const viaJb = base();
  assert.equal(viaJb.model.cards.length, 1);
  const viaPc = world({ jobs: { J: { sheets: parts(2), details: false, pc: FV } }, customers: CB(), orders: { '1213': lookup() } });
  assert.equal(viaPc.model.cards.length, 1);
  assert.equal(viaPc.model.cards[0].customerKey, FVK);
  assert.equal(viaPc.model.cards[0].customerName, FV);
  const none = world({ jobs: { J: { sheets: parts(2), details: false } }, customers: CB(), orders: { '1213': lookup() } });
  assert.equal(none.model.cards.length, 0);
});

test('a non-vanlab customer job never appears here', () => {
  const w = world({ jobs: { J: { sheets: parts(2) } }, customers: CB({ priceList: 'standard' }), orders: { '1213': lookup() } });
  assert.deepEqual(w.model.cards, []);
  assert.deepEqual(w.model.needsAttention, []);
});

// ---- buildDraft ----
const draftArgs = (w, extra = {}) => {
  const card = w.model.cards[0];
  const row = card.rows[0];
  return { card, row, number: 3700, invoiceDate: '2026-11-28', dueDate: '2026-12-28', dueTerm: 'Net 30', poNumber: 'PO-9', lines: [{ stub: true }], csv: 'a,b', ...extra };
};

test('buildDraft: shape, roles and rates, log customer, fingerprint from captured', () => {
  const w = world({ jobs: { 'Job A': { sheets: [...parts(3), crateSheet()], pc: 'Fakevan Log Name' } }, customers: CB(), orders: { '1213': lookup({ assembly: '30-03' }) } });
  const a = draftArgs(w);
  const d = VanlabBillingModel.buildDraft(a);
  assert.equal(d.kind, 'vanlab');
  assert.equal(d.number, 3700); assert.equal(d.customerKey, FVK);
  assert.equal(d.customerName, 'VanLab Holdings');
  assert.equal(d.throughDate, null); assert.deepEqual(d.laborLineRefs, []); assert.deepEqual(d.breakdown, []);
  assert.equal(d.total, a.row.total); assert.equal(d.priceListName, 'vanlab'); assert.equal(d.settingsSnapshot, null);
  assert.equal(d.poNumber, 'PO-9'); assert.equal(d.csv, 'a,b'); assert.deepEqual(d.lines, a.lines);
  assert.equal(d.invoiceDate, '2026-11-28'); assert.equal(d.dueDate, '2026-12-28'); assert.equal(d.dueTerm, 'Net 30');
  assert.deepEqual([...d.sheetKeys].sort(), [...a.row.kitSheetKeys, ...a.row.crateSheetKeys].sort());
  assert.equal(d.sheetKeys.length, 4);
  assert.equal(d.vanlab.orderNum, '1213'); assert.equal(d.vanlab.vanKey, '30'); assert.equal(d.vanlab.vanName, 'Fake Sprinter 170');
  assert.equal(d.vanlab.delivery, 'ship'); assert.equal(d.vanlab.hex, true);
  assert.deepEqual(d.vanlab.kitSheetKeys, a.row.kitSheetKeys); assert.deepEqual(d.vanlab.crateSheetKeys, a.row.crateSheetKeys);
  assert.deepEqual(d.vanlab.extras, []);
  assert.deepEqual(d.vanlab.prices, prices());
  assert.notEqual(d.vanlab.prices, w.input.prices);
  const kk = a.row.kitSheetKeys[0], ck = a.row.crateSheetKeys[0];
  assert.deepEqual(d.perSheet[kk].priced, { priceList: 'vanlab', role: 'kit', rate: 125 });
  assert.deepEqual(d.perSheet[ck].priced, { priceList: 'vanlab', role: 'crate', rate: null });
  assert.equal(d.perSheet[kk].jobKey, 'proj_Job A');
  assert.equal(d.perSheet[kk].cutAt, T);
  assert.equal(d.perSheet[kk].cutDate, '2026-11-20');
  assert.equal(d.perSheet[kk].operator, 'Collin');
  assert.equal(d.perSheet[kk].row.customer, 'Fakevan Log Name');
  assert.equal(d.perSheet[kk].row.key, kk);
  assert.deepEqual(d.fingerprint.jobs, {});
  assert.deepEqual(d.fingerprint.sheets[kk], { completedAt: T, cutDateOverride: null });
  assert.equal(Object.keys(d.fingerprint.sheets).length, 4);
});

test('buildDraft: log customer falls back to the card name when there is no projectCustomer', () => {
  const w = base();
  const d = VanlabBillingModel.buildDraft(draftArgs(w));
  assert.equal(Object.values(d.perSheet)[0].row.customer, FV);
});

test('buildDraft: uses captured values, not a fresh read', () => {
  const w = base();
  const a = draftArgs(w);
  const k = a.row.kitSheetKeys[0];
  w.comps[k].completedAt = iso(2026, 11, 25);          // changed after the card was drawn
  w.sheetDocs[0].sheetTitle = 'Changed';
  const d = VanlabBillingModel.buildDraft(a);
  assert.equal(d.fingerprint.sheets[k].completedAt, T);
  assert.equal(d.perSheet[k].cutAt, T);
});

test('buildDraft refuses a row that is not ready', () => {
  const w = base({ orders: {} });
  assert.throws(() => VanlabBillingModel.buildDraft(draftArgs(w)), /ready/);
});

test('unbilled design/CAM hours on a VanLab job go to needsAttention (VanLab bills them with Re-CAM); billed hours do not', () => {
  const w = world({ jobs: { J: { sheets: parts(2), labor: [{ id: 'L1', typeId: 'design', hours: 1.5, status: 'unbilled' }] } }, customers: CB(), orders: { '1213': lookup() } });
  const n = w.model.needsAttention.find(x => x.jobName === 'J');
  assert.ok(n, 'needsAttention entry for the job');
  assert.match(n.reason, /hours/i);
  assert.match(n.reason, /Re-CAM/);
  assert.equal(one(w).state, 'ready');   // the order itself still bills
  const b = world({ jobs: { J: { sheets: parts(2), labor: [{ id: 'L1', typeId: 'design', hours: 1.5, status: 'billed' }] } }, customers: CB(), orders: { '1213': lookup() } });
  assert.equal(b.model.needsAttention.length, 0);
});

// ---- the kit buyer's name (Travis 2026-12-11; fake names only — public repo) ----
test('buyer name: the sticker-lookup name rides on the kit line facts only', () => {
  const r = one(base({ orders: { '1213': lookup({ buyerName: 'Jane Testperson' }) } }));
  assert.equal(r.state, 'ready');
  assert.equal(r.lines[0].facts.buyerName, 'Jane Testperson');
  assert.ok(r.lines.slice(1).every(l => !('buyerName' in l.facts)));
  assert.equal(r.total, 3228.28);
});

test('buyer name: none, blank, or an email/phone typed into the name leaves the kit line as before', () => {
  [undefined, '', '  ', 'jane@example.com', '555-123-4567', 7].forEach(buyerName => {
    const r = one(base({ orders: { '1213': lookup({ buyerName }) } }));
    assert.equal(r.state, 'ready');
    assert.ok(!('buyerName' in r.lines[0].facts), String(buyerName));
  });
});
