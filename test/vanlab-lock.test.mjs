// Ticket 04: the VanLab lock (planLock kind 'vanlab'), import/cancel with no jobBilling docs,
// and the Order Log write-back after Imported OK. Fake names only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('../js/pricing.js');
const LogRows = require('../js/log-rows.js');
const OwnerStore = require('../js/storage-owner.js');
const InvoiceStore = require('../js/invoice-store.js');
const { makeDb } = require('./helpers/fake-firestore.cjs');

const BY = 'travis@example.com';
const cutA = '2026-11-02T16:12:00.000Z', cutB = '2026-11-03T17:00:00.000Z', cutC = '2026-11-03T18:00:00.000Z';
const cuts = { v1: cutA, v2: cutB, v3: cutC };
const mkSheet = k => ({ fileKey: k, sheetTitle: 'Sheet ' + k, jobName: '4417_Sample_Kit', totalTime: '00:18:00', toolpaths: [{ name: 'Profile' }], archiveUrl: '' });
const rowFor = k => LogRows.build(mkSheet(k), { completedAt: cuts[k], operator: 'Collin' }, 'VanLab Sample');
function vdraft(over = {}) {
  const sheetKeys = ['v1', 'v2', 'v3'];
  const perSheet = {}, fpS = {};
  sheetKeys.forEach(k => {
    perSheet[k] = { jobKey: 'proj_vl', cutAt: cuts[k], cutDate: cuts[k].slice(0, 10), operator: 'Collin', priced: { priceList: 'vanlab', role: k === 'v3' ? 'crate' : 'kit', rate: k === 'v3' ? null : 150 }, row: rowFor(k) };
    fpS[k] = { completedAt: cuts[k], cutDateOverride: null };
  });
  return {
    number: 3601, customerKey: 'cust_vl', customerName: 'VanLab Sample', throughDate: null, invoiceDate: '2026-11-05', dueDate: null, dueTerm: 'receipt', poNumber: '',
    sheetKeys, laborLineRefs: [], lines: [], breakdown: [], total: 5200, priceListName: 'vanlab', settingsSnapshot: null, perSheet,
    fingerprint: { sheets: fpS, jobs: {} }, csv: 'a,b', kind: 'vanlab',
    vanlab: { orderNum: '4417', vanKey: '39', vanName: 'Sample Van', delivery: 'ship', hex: false, kitSheetKeys: ['v1', 'v2'], crateSheetKeys: ['v3'], extras: [], prices: { rates: {} } },
    ...over,
  };
}
const sheetDoc = (x = {}) => ({ status: 'unbilled', invoiceNumber: null, poNumber: null, billedAt: null, cutAtBilled: null, priced: null, cutDateOverride: null, jobKey: null, customerKey: null, ...x });
const vcust = (x = {}) => ({ name: 'VanLab Sample', billedOutsideApp: false, priceList: 'vanlab', defaultMaterialByThickness: {}, notes: '', openInvoice: null, ...x });
const docsFor = (over = {}) => ({
  invoice: null, customer: vcust(),
  sheetBilling: { v1: sheetDoc(), v2: sheetDoc(), v3: sheetDoc() },
  completions: { v1: { completedAt: cutA }, v2: { completedAt: cutB }, v3: { completedAt: cutC } },
  jobBilling: {}, ...over,
});
const lock = (docs, draft) => InvoiceStore._plan.lock(docs, { draft, by: BY, now: 1000 });
const refusal = (fn, code, re) => assert.throws(fn, e => e.code === code && (!re || re.test(e.message)));

/* ── planner ── */
test('vanlab lock with no jobBilling docs: invoice (+kind, vanlab, no fingerprint), sheetBilling per sheet, customer.openInvoice, nothing in jobBilling', () => {
  const plan = lock(docsFor(), vdraft());
  const cols = plan.writes.map(x => x.col);
  assert.deepEqual(cols, ['invoices', 'sheetBilling', 'sheetBilling', 'sheetBilling', 'customerBilling']);
  assert.equal(plan.invoice.kind, 'vanlab'); assert.equal(plan.invoice.vanlab.orderNum, '4417');
  assert.equal('fingerprint' in plan.invoice, false);
  assert.equal(plan.invoice.status, 'in-progress');
  assert.equal(plan.writes[1].doc.invoiceNumber, 3601); assert.equal(plan.writes[1].doc.status, 'in-progress');
  assert.equal(plan.writes[4].doc.openInvoice, 3601);
});

test('vanlab lock refusals: bad draft shapes', () => {
  refusal(() => lock(docsFor(), vdraft({ vanlab: undefined })), 'bad-draft');
  refusal(() => lock(docsFor(), vdraft({ vanlab: { ...vdraft().vanlab, orderNum: '' } })), 'bad-draft');
  refusal(() => lock(docsFor(), vdraft({ laborLineRefs: [{ jobKey: 'proj_vl', lineId: 'll_1' }] })), 'bad-draft');
  refusal(() => lock(docsFor(), vdraft({ sheetKeys: ['v1', 'v2'] })), 'bad-draft');                       // crate missing from sheetKeys
  refusal(() => lock(docsFor(), vdraft({ sheetKeys: ['v1', 'v2', 'v3', 'v3'] })), 'bad-draft');           // duplicate
  refusal(() => lock(docsFor(), vdraft({ vanlab: { ...vdraft().vanlab, kitSheetKeys: [], crateSheetKeys: ['v1', 'v2', 'v3'] } })), 'bad-draft'); // kit empty
  refusal(() => lock(docsFor(), vdraft({ vanlab: { ...vdraft().vanlab, kitSheetKeys: ['v1', 'v2', 'v3'], crateSheetKeys: ['v3'] } })), 'bad-draft'); // kit/crate overlap
  refusal(() => lock(docsFor(), vdraft({ vanlab: { ...vdraft().vanlab, kitSheetKeys: ['v1'] } })), 'bad-draft'); // v2 in neither
});

test('vanlab lock refuses a customer that is not on the VanLab price list (or missing)', () => {
  refusal(() => lock(docsFor({ customer: vcust({ priceList: 'standard' }) }), vdraft()), 'bad-draft', /isn't set to VanLab kits/);
  refusal(() => lock(docsFor({ customer: null }), vdraft()), 'bad-draft', /isn't set to VanLab kits/);
});

test('a studio draft for a VanLab customer is refused', () => {
  const sd = { number: 3602, customerKey: 'cust_vl', customerName: 'VanLab Sample', sheetKeys: [], laborLineRefs: [], perSheet: {}, fingerprint: { sheets: {}, jobs: {} } };
  refusal(() => lock(docsFor(), sd), 'bad-draft', /set to VanLab kits — bill it from the VanLab card/);
});

test('vanlab lock keeps the other checks: sheet-taken, changed completedAt, changed override, customer busy, billed outside, number used, missing row', () => {
  refusal(() => lock(docsFor({ sheetBilling: { v1: sheetDoc({ status: 'in-progress', invoiceNumber: 3500 }), v2: sheetDoc(), v3: sheetDoc() } }), vdraft()), 'sheet-taken');
  refusal(() => lock(docsFor({ completions: { v1: { completedAt: '2026-11-04T00:00:00.000Z' }, v2: { completedAt: cutB }, v3: { completedAt: cutC } } }), vdraft()), 'changed');
  refusal(() => lock(docsFor({ sheetBilling: { v1: sheetDoc({ cutDateOverride: '2026-11-01' }), v2: sheetDoc(), v3: sheetDoc() } }), vdraft()), 'changed');
  refusal(() => lock(docsFor({ customer: vcust({ openInvoice: 3500 }) }), vdraft()), 'customer-busy');
  refusal(() => lock(docsFor({ customer: vcust({ billedOutsideApp: true }) }), vdraft()), 'outside');
  refusal(() => lock(docsFor({ invoice: { number: 3601, status: 'imported', customerName: 'X' } }), vdraft()), 'number-used');
  refusal(() => lock(docsFor(), vdraft({ perSheet: { ...vdraft().perSheet, v3: { jobKey: 'proj_vl' } } })), 'bad-draft');
});

test('import and cancel of a vanlab invoice work with no jobBilling docs', () => {
  const locked = lock(docsFor(), vdraft());
  const sb = {}; locked.writes.filter(x => x.col === 'sheetBilling').forEach(x => { sb[x.id] = x.doc; });
  const stored = { invoice: locked.invoice, customer: locked.writes[4].doc, sheetBilling: sb, jobBilling: {} };
  const imp = InvoiceStore._plan.import(stored, { number: 3601, by: BY, now: 2000 });
  assert.equal(imp.invoice.status, 'imported');
  assert.deepEqual(imp.writes.map(x => x.col), ['invoices', 'sheetBilling', 'sheetBilling', 'sheetBilling', 'customerBilling']);
  assert.ok(imp.writes.filter(x => x.col === 'sheetBilling').every(x => x.doc.status === 'billed'));
  assert.equal(imp.invoice.kind, 'vanlab');
  const can = InvoiceStore._plan.cancel(stored, { number: 3601, by: BY, now: 2000 });
  assert.equal(can.invoice.status, 'cancelled');
  assert.ok(can.writes.filter(x => x.col === 'sheetBilling').every(x => x.doc.status === 'unbilled'));
  assert.equal(can.writes.find(x => x.col === 'customerBilling').doc.openInvoice, null);
  assert.equal(can.writes.some(x => x.col === 'jobBilling'), false);
});

/* ── executor + write-back ── */
const dataOf = (db, col, id) => db._data[col] && db._data[col][id] && db._data[col][id].data;
const completionOf = k => ({ v1: { completedAt: cutA }, v2: { completedAt: cutB }, v3: { completedAt: cutC } })[k] || null;
let upsertCalls, setCalls, upsertImpl, setImpl, hasDatabase;
function setup(dropDep) {
  OwnerStore._resetForTests(); InvoiceStore._resetForTests();
  upsertCalls = []; setCalls = []; upsertImpl = async () => ({ ok: true }); setImpl = async () => ({ ok: true, written: true }); hasDatabase = true;
  const db = makeDb();
  const order = [];
  const deps = {
    getIdToken: async () => 'tok',
    upsertLogRows: (rows, t) => { order.push('upsert'); upsertCalls.push({ rows, t }); return upsertImpl(rows, t); },
    vanlabSetInvoice: (o, n, t) => { order.push('set'); setCalls.push({ o, n, t }); return setImpl(o, n, t); },
    hasDatabase: () => hasDatabase,
    getCompletion: completionOf,
  };
  if (dropDep) delete deps[dropDep];
  InvoiceStore.init(db, deps);
  db._seed('customerBilling', 'cust_vl', vcust());
  ['v1', 'v2', 'v3'].forEach(k => { db._seed('sheetBilling', k, sheetDoc()); db._seed('completions', k, { status: 'complete', completedAt: cuts[k] }); });
  db._order = order;
  return db;
}

test('vanlab lock writes to the fake Firestore: no jobBilling doc anywhere', async () => {
  const db = setup();
  const inv = await InvoiceStore.lockAndCreate(vdraft(), BY);
  assert.equal(inv.kind, 'vanlab');
  assert.equal(dataOf(db, 'invoices', '3601').vanlab.orderNum, '4417');
  assert.equal(dataOf(db, 'sheetBilling', 'v3').invoiceNumber, 3601);
  assert.equal(dataOf(db, 'customerBilling', 'cust_vl').openInvoice, 3601);
  assert.equal(db._data.jobBilling, undefined);
});

test('Imported OK: Master log then Order Log once with (orderNum, number, token); both ok -> logWritten', async () => {
  const db = setup();
  await InvoiceStore.lockAndCreate(vdraft(), BY);
  const inv = await InvoiceStore.markImported(3601, BY);
  assert.equal(inv.status, 'imported'); assert.equal(inv.logWritten, true); assert.equal(inv.logError, null); assert.ok(inv.logWrittenAt);
  assert.deepEqual(db._order, ['upsert', 'set']);
  assert.deepEqual(setCalls, [{ o: '4417', n: 3601, t: 'tok' }]);
  assert.equal(upsertCalls[0].rows.length, 3);
  assert.equal(dataOf(db, 'sheetBilling', 'v1').status, 'billed');
  assert.equal(dataOf(db, 'invoices', '3601').logWritten, true);
});

test('Order Log refusal: logWritten false, prefixed error, invoice stays imported; Retry calls both again and clears', async () => {
  const db = setup();
  await InvoiceStore.lockAndCreate(vdraft(), BY);
  setImpl = async () => ({ ok: false, error: 'GB Invoice # already holds 3601' });
  const inv = await InvoiceStore.markImported(3601, BY);
  assert.equal(inv.status, 'imported'); assert.equal(inv.logWritten, false); assert.ok(!inv.logWrittenAt);
  assert.equal(inv.logError, 'Order Log: GB Invoice # already holds 3601');
  assert.equal(dataOf(db, 'invoices', '3601').logError, 'Order Log: GB Invoice # already holds 3601');
  setImpl = async () => ({ ok: true, written: true });
  const again = await InvoiceStore.writeBack(3601, BY);
  assert.equal(upsertCalls.length, 2); assert.equal(setCalls.length, 2);
  assert.equal(again.logWritten, true); assert.equal(again.logError, null); assert.ok(again.logWrittenAt);
});

test('Master fails + Order Log ok -> "Master Job Log: ..." and the Order Log write still ran', async () => {
  setup();
  await InvoiceStore.lockAndCreate(vdraft(), BY);
  upsertImpl = async () => { throw new Error('Apps Script timed out'); };
  const inv = await InvoiceStore.markImported(3601, BY);
  assert.equal(inv.logWritten, false); assert.equal(inv.logError, 'Master Job Log: Apps Script timed out');
  assert.equal(setCalls.length, 1);
});

test('both fail -> both parts joined with " · "; a thrown Order Log error uses its message', async () => {
  setup();
  await InvoiceStore.lockAndCreate(vdraft(), BY);
  upsertImpl = async () => ({ ok: false, error: 'row 2 has no key' });
  setImpl = async () => { throw new Error('order 4417 not found'); };
  const inv = await InvoiceStore.markImported(3601, BY);
  assert.equal(inv.logWritten, false);
  assert.equal(inv.logError, 'Master Job Log: row 2 has no key · Order Log: order 4417 not found');
});

test('missing deps.vanlabSetInvoice -> not-set-up message (Master ok)', async () => {
  const db = setup('vanlabSetInvoice');
  await InvoiceStore.lockAndCreate(vdraft(), BY);
  const inv = await InvoiceStore.markImported(3601, BY);
  assert.equal(inv.logWritten, false);
  assert.equal(inv.logError, "Order Log: The Order Log write isn't set up on this computer");
  assert.equal(dataOf(db, 'invoices', '3601').status, 'imported');
});

test('offline Order Log reply: failure with a database, success without one', async () => {
  setup();
  await InvoiceStore.lockAndCreate(vdraft(), BY);
  setImpl = async () => ({ ok: true, written: false, offline: true });
  const inv = await InvoiceStore.markImported(3601, BY);
  assert.equal(inv.logWritten, false); assert.match(inv.logError, /^Order Log: /); assert.match(inv.logError, /isn't set up on this computer/);
  hasDatabase = false;
  const again = await InvoiceStore.writeBack(3601, BY);
  assert.equal(again.logWritten, true); assert.equal(again.logError, null);
});

test('Cancel of a vanlab invoice never calls vanlabSetInvoice', async () => {
  const db = setup();
  await InvoiceStore.lockAndCreate(vdraft(), BY);
  const c = await InvoiceStore.cancel(3601, BY);
  assert.equal(c.status, 'cancelled'); assert.equal(setCalls.length, 0);
  assert.equal(dataOf(db, 'sheetBilling', 'v1').status, 'unbilled');
  assert.equal(dataOf(db, 'customerBilling', 'cust_vl').openInvoice, null);
});

test('Add PO on an imported vanlab invoice rewrites the log and the Order Log again', async () => {
  setup();
  await InvoiceStore.lockAndCreate(vdraft(), BY);
  await InvoiceStore.markImported(3601, BY);
  const inv = await InvoiceStore.addPo(3601, 'PO-9', BY);
  assert.equal(inv.poNumber, 'PO-9'); assert.equal(setCalls.length, 2); assert.equal(inv.logWritten, true);
});

/* ── review fix: a reused cancelled number never inherits kind/vanlab ── */
const cutS = '2026-10-01T16:12:00.000Z';
const studioDraft = (over = {}) => ({
  number: 3601, customerKey: 'cust_st', customerName: 'Northlight Studios', throughDate: '2026-10-04', invoiceDate: '2026-10-05', dueDate: null, dueTerm: 'receipt', poNumber: '',
  sheetKeys: ['s1'], laborLineRefs: [{ jobKey: 'proj_a', lineId: 'll_1' }], lines: [], breakdown: {}, total: 480, priceListName: 'Standard',
  settingsSnapshot: { priceList: {}, laborTypes: [], qbItems: [] },
  perSheet: { s1: { jobKey: 'proj_a', cutAt: cutS, cutDate: '2026-10-01', operator: 'Collin', priced: { handling: 10, timeCharge: 24, weekendPremium: 0, repeatOf: null, hourlyRate: 80, priceList: 'standard' }, row: LogRows.build({ ...mkSheet('s1'), jobName: 'NL_Bridge_Wall_Panels' }, { completedAt: cutS, operator: 'Collin' }, 'Northlight Studios') } },
  fingerprint: { sheets: { s1: { completedAt: cutS, cutDateOverride: null } }, jobs: { proj_a: { turnaround: 'standard', materialKind: 'ours', materialId: 'mat_bb', pricePerSheet: 95, priorLabor: {}, labor: { ll_1: { typeId: 'design', hours: 2 } } } } },
  csv: 'a,b', ...over,
});
const stJob = () => ({
  jobName: 'NL_Bridge_Wall_Panels', customerKey: 'cust_st', customerName: 'Northlight Studios',
  material: { kind: 'ours', materialId: 'mat_bb', name: '3/4 in Baltic birch', pricePerSheet: 95, taxable: false },
  turnaround: 'standard', laborLines: [{ id: 'll_1', typeId: 'design', typeName: 'Design', hours: 2, note: '', status: 'unbilled', invoiceNumber: null, billedAt: null, enteredAt: 1, enteredBy: BY }],
});
const stCust = () => ({ name: 'Northlight Studios', billedOutsideApp: false, priceList: 'standard', defaultMaterialByThickness: {}, notes: '', openInvoice: null });
const cancelledVanlab = () => ({ ...lock(docsFor(), vdraft()).invoice, status: 'cancelled', cancelledAt: 5, cancelledBy: BY });
const stDocs = prev => ({ invoice: prev, customer: stCust(), sheetBilling: { s1: sheetDoc() }, completions: { s1: { completedAt: cutS } }, jobBilling: { proj_a: stJob() } });

test('a studio draft reusing a cancelled VanLab number stores kind null and vanlab null; import works with labor lines', () => {
  const prev = cancelledVanlab();
  assert.equal(prev.kind, 'vanlab');
  const plan = lock(stDocs(prev), studioDraft());
  assert.equal(plan.invoice.kind, null); assert.equal(plan.invoice.vanlab, null);
  assert.equal(plan.invoice.createdAt, prev.createdAt);
  assert.ok(plan.writes.some(x => x.col === 'jobBilling'));
  const sb = { s1: plan.writes.find(x => x.col === 'sheetBilling').doc };
  const stored = { invoice: plan.invoice, customer: stCust(), sheetBilling: sb, jobBilling: { proj_a: plan.writes.find(x => x.col === 'jobBilling').doc } };
  const imp = InvoiceStore._plan.import(stored, { number: 3601, by: BY, now: 3000 });
  assert.equal(imp.writes.find(x => x.col === 'jobBilling').doc.laborLines[0].status, 'billed');
});

test('exec: studio draft over a cancelled VanLab number reads jobBilling, imports, never calls vanlabSetInvoice', async () => {
  const db = setup();
  db._seed('invoices', '3601', cancelledVanlab());
  db._seed('customerBilling', 'cust_st', stCust()); db._seed('sheetBilling', 's1', sheetDoc()); db._seed('jobBilling', 'proj_a', stJob());
  db._seed('completions', 's1', { status: 'complete', completedAt: cutS });
  InvoiceStore.init(db, { getIdToken: async () => 'tok', upsertLogRows: async rows => ({ ok: true }), vanlabSetInvoice: (o, n, t) => { setCalls.push({ o, n, t }); return { ok: true }; }, hasDatabase: () => true, getCompletion: k => (k === 's1' ? { completedAt: cutS } : null) });
  const inv = await InvoiceStore.lockAndCreate(studioDraft(), BY);
  assert.equal(inv.kind, null);
  assert.equal(dataOf(db, 'jobBilling', 'proj_a').laborLines[0].status, 'in-progress');
  const done = await InvoiceStore.markImported(3601, BY);
  assert.equal(done.status, 'imported'); assert.equal(done.logWritten, true);
  assert.equal(dataOf(db, 'jobBilling', 'proj_a').laborLines[0].status, 'billed');
  assert.equal(setCalls.length, 0);
});

test('a VanLab draft reusing a cancelled studio number is stored as vanlab; old studio fields do not affect the lock', () => {
  const prevStudio = { ...lock(stDocs(null), studioDraft()).invoice, status: 'cancelled', cancelledAt: 5, cancelledBy: BY };
  const plan = lock(docsFor({ invoice: prevStudio }), vdraft());
  assert.equal(plan.invoice.kind, 'vanlab'); assert.equal(plan.invoice.vanlab.orderNum, '4417');
  assert.deepEqual(plan.writes.map(x => x.col), ['invoices', 'sheetBilling', 'sheetBilling', 'sheetBilling', 'customerBilling']);
  assert.equal(plan.invoice.history.length, 1);
});

test('studio reuse of a cancelled studio number: unchanged (kind null, jobBilling written)', () => {
  const prev = { ...lock(stDocs(null), studioDraft()).invoice, status: 'cancelled', cancelledAt: 5, cancelledBy: BY };
  const plan = lock(stDocs(prev), studioDraft());
  assert.equal(plan.invoice.kind, null); assert.equal(plan.invoice.vanlab, null);
  assert.equal(plan.invoice.createdAt, prev.createdAt);
  assert.ok(plan.writes.some(x => x.col === 'jobBilling'));
});

test('jobKeysOf defence: a vanlab-kind invoice that carries labor lines still reads its jobBilling', async () => {
  const db = setup();
  db._seed('invoices', '3601', { ...cancelledVanlab(), status: 'in-progress', laborLineRefs: [{ jobKey: 'proj_a', lineId: 'll_1' }], sheetKeys: [] });
  db._seed('jobBilling', 'proj_a', stJob());
  // cancel reads via gatherStored: the labor line must be released, so jobBilling must have been read
  db._seed('jobBilling', 'proj_a', { ...stJob(), laborLines: [{ ...stJob().laborLines[0], status: 'in-progress', invoiceNumber: 3601 }] });
  await InvoiceStore.cancel(3601, BY);
  assert.equal(dataOf(db, 'jobBilling', 'proj_a').laborLines[0].status, 'unbilled');
});

test('vanlab invoice with no order number: Order Log part fails with its own message, no call', async () => {
  const db = setup();
  db._seed('invoices', '3601', { number: 3601, status: 'imported', kind: 'vanlab', vanlab: {}, customerName: 'X', sheetKeys: ['v1'], perSheet: { v1: { row: rowFor('v1') } } });
  const inv = await InvoiceStore.writeBack(3601, BY);
  assert.equal(setCalls.length, 0); assert.equal(inv.logWritten, false);
  assert.equal(inv.logError, 'Order Log: this invoice has no VanLab order number');
});

test('getIdToken throwing with no message: each part has its own neutral default; studio text unchanged', async () => {
  const db = setup();
  InvoiceStore.init(db, { getIdToken: async () => { throw new Error(''); }, upsertLogRows: async () => ({ ok: true }), vanlabSetInvoice: async () => ({ ok: true }), hasDatabase: () => true, getCompletion: completionOf });
  await InvoiceStore.lockAndCreate(vdraft(), BY);
  const inv = await InvoiceStore.markImported(3601, BY);
  assert.equal(inv.logError, 'Master Job Log: Master Job Log update failed · Order Log: Sign-in token unavailable');
});
