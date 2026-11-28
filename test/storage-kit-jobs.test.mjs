// Storage: the "Kits to pack" reads (spec .scratch/kit-progress, ticket 03).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { makeDb } = require('./helpers/fake-firestore.cjs');
globalThis.firebase = { firestore: { FieldValue: { delete: () => ({ __delete: true }) } } };
const Storage = require('../js/storage.js');

// Wrap the fake so every where()/orderBy() on a collection is recorded.
function spied() {
  const db = makeDb();
  const calls = [];
  const realCol = db.collection;
  db.collection = (name) => {
    let q = realCol(name);
    const wrap = (qq) => new Proxy(qq, { get(t, p) {
      if (p === 'where') return (...a) => { calls.push({ col: name, op: 'where', args: a }); return wrap(t.where(...a)); };
      if (p === 'orderBy') return (...a) => { calls.push({ col: name, op: 'orderBy', args: a }); return wrap(t.orderBy(...a)); };
      return t[p];
    } });
    return wrap(q);
  };
  return { db, calls };
}

test('onKitJobsChange: one single-field query on kitProgress.orderNum > "", no orderBy; hands back { id, ...data }', () => {
  const { db, calls } = spied();
  db._seed('jobs', 'proj_a', { jobName: 'A', kitProgress: { orderNum: '1210' } });
  db._seed('jobs', 'proj_b', { jobName: 'B' });
  Storage.init(db);
  const seen = [];
  const off = Storage.onKitJobsChange(list => seen.push(list));
  assert.deepEqual(calls, [{ col: 'jobs', op: 'where', args: ['kitProgress.orderNum', '>', ''] }]);
  assert.deepEqual(seen.at(-1), [{ id: 'proj_a', jobName: 'A', kitProgress: { orderNum: '1210' } }]);
  db._seed('jobs', 'proj_c', { jobName: 'C', kitProgress: { orderNum: '5' } });
  db.collection('jobs').doc('proj_c').set({ jobName: 'C', kitProgress: { orderNum: '5' } });
  assert.equal(seen.at(-1).length, 2, 'live: a new kit job reaches the listener');
  off();
  const n = seen.length;
  db.collection('jobs').doc('proj_d').set({ jobName: 'D', kitProgress: { orderNum: '6' } });
  assert.equal(seen.length, n, 'unsubscribed');
});

test('loadJobSheets: one where jobName == name read on sheets (finished included, no orderBy)', async () => {
  const { db, calls } = spied();
  db._seed('sheets', 'k1', { fileKey: 'k1', jobName: 'Order 1210 Job', finished: true });
  db._seed('sheets', 'k2', { fileKey: 'k2', jobName: 'Order 1210 Job', finished: false });
  db._seed('sheets', 'k3', { fileKey: 'k3', jobName: 'Other', finished: true });
  Storage.init(db);
  const list = await Storage.loadJobSheets('Order 1210 Job');
  assert.deepEqual(calls, [{ col: 'sheets', op: 'where', args: ['jobName', '==', 'Order 1210 Job'] }]);
  assert.deepEqual(list.map(s => s.fileKey).sort(), ['k1', 'k2']);
});

test('loadJobSheets: a sheet with no job name is its own job, found by file name (Keys.jobOf)', async () => {
  const { db, calls } = spied();
  db._seed('sheets', 'k1', { fileKey: 'k1', jobName: '', fileName: 'Order_1.html', finished: true });
  Storage.init(db);
  assert.deepEqual((await Storage.loadJobSheets('Order_1.html')).map(s => s.fileKey), ['k1']);
  assert.deepEqual(calls.map(c => c.args[0]), ['jobName', 'fileName']);
});

test('no database: a finished sheet is reachable by job name (or file name) until it is put back', async () => {
  Storage.init(null);
  await Storage.finishSheets([{ fileKey: 'a1', jobName: 'Order 7 Job', fileName: 'a.html' }, { fileKey: 'b1', jobName: '', fileName: 'b.html' }], 'x');
  assert.deepEqual((await Storage.loadJobSheets('Order 7 Job')).map(s => s.fileKey), ['a1']);
  assert.deepEqual((await Storage.loadJobSheets('b.html')).map(s => s.fileKey), ['b1']);
  await Storage.unfinishSheets(['a1']);
  assert.deepEqual(await Storage.loadJobSheets('Order 7 Job'), []);
});

test('loadJobSheets: a failed read returns [] and warns, never throws', async () => {
  const db = { collection: () => ({ where: () => ({ get: async () => { throw new Error('denied'); } }) }) };
  Storage.init(db);
  const warn = console.warn; console.warn = () => {};
  try { assert.deepEqual(await Storage.loadJobSheets('X'), []); } finally { console.warn = warn; }
});

test('no database: onKitJobsChange follows the local job docs and fires when they change; loadJobSheets is []', async () => {
  Storage.init(null);
  const seen = [];
  const off = Storage.onKitJobsChange(list => seen.push(list.map(d => d.id)));
  await Storage.setKitStep('proj_kit_a', 'Order 1 A', '1', 'cutCrate', { at: 1, by: 'Someone' });
  await Storage.setKitStep('proj_kit_b', 'Order 2 B', '2', 'cutCrate', { at: 1, by: 'Someone' });
  assert.deepEqual(seen.at(-1), ['proj_kit_a', 'proj_kit_b']);
  await Storage.clearKitStep('proj_kit_a', 'cutCrate');   // orderNum stays, so it is still a kit job
  assert.deepEqual(seen.at(-1), ['proj_kit_a', 'proj_kit_b']);
  off();
  const n = seen.length;
  await Storage.setKitStep('proj_kit_c', 'Order 3 C', '3', 'cutCrate', { at: 1, by: 'Someone' });
  assert.equal(seen.length, n, 'unsubscribed');
  assert.deepEqual(await Storage.loadJobSheets('Order 1 A'), []);
});
