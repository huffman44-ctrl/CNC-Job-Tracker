// Storage: the kit progress ticks on jobs/{jobKey}.kitProgress (spec .scratch/kit-progress, ticket 02).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const DELETE = { __delete: true };
globalThis.firebase = { firestore: { FieldValue: { delete: () => DELETE } } };
const Storage = require('../js/storage.js');

function fakeDb() {
  const writes = [];
  return {
    writes,
    collection: (name) => ({ doc: (id) => ({ async set(data, opts) { writes.push({ op: 'set', path: `${name}/${id}`, data, opts }); } }) }),
  };
}

test('setKitStep merges ONE step plus orderNum into the job doc (never the whole map)', async () => {
  const db = fakeDb();
  Storage.init(db);
  await Storage.setKitStep('proj_a', 'Order 1210 Job', '1210', 'buildCrate', { at: 5, by: 'Collin' });
  assert.deepEqual(db.writes, [{ op: 'set', path: 'jobs/proj_a', data: { jobName: 'Order 1210 Job', kitProgress: { orderNum: '1210', buildCrate: { at: 5, by: 'Collin' } } }, opts: { merge: true } }]);
});

test('setKitStep writes the cutKit copy with auto: true when asked', async () => {
  const db = fakeDb();
  Storage.init(db);
  await Storage.setKitStep('proj_a', 'J', '1210', 'cutKit', { at: 9, by: 'Collin', auto: true });
  assert.deepEqual(db.writes[0].data.kitProgress, { orderNum: '1210', cutKit: { at: 9, by: 'Collin', auto: true } });
});

test('clearKitStep deletes just that one step', async () => {
  const db = fakeDb();
  Storage.init(db);
  await Storage.clearKitStep('proj_a', 'packKit');
  await Storage.clearKitStep('proj_a', 'cutKit');
  assert.deepEqual(db.writes.map(w => w.data), [{ kitProgress: { packKit: DELETE } }, { kitProgress: { cutKit: DELETE } }]);
  assert.ok(db.writes.every(w => w.path === 'jobs/proj_a' && w.opts.merge === true));
});

test('an unknown step is refused before anything is written', async () => {
  const db = fakeDb();
  Storage.init(db);
  await assert.rejects(Storage.setKitStep('proj_a', 'J', '1', 'shipIt', { at: 1, by: 'C' }));
  await assert.rejects(Storage.setKitStep('proj_a', 'J', '1', '__proto__', { at: 1, by: 'C' }));
  await assert.rejects(Storage.clearKitStep('proj_a', 'orderNum'));
  assert.equal(db.writes.length, 0);
});

test('with no database the steps live in this tab; other steps and orderNum survive; listeners hear it', async () => {
  Storage.init(null);
  const seen = [];
  const off = Storage.onJobDocChange('proj_k', d => seen.push(d));
  await Storage.setKitStep('proj_k', 'J', '1210', 'cutCrate', { at: 1, by: 'Someone' });
  await Storage.setKitStep('proj_k', 'J', '1210', 'packKit', { at: 2, by: 'Someone' });
  await Storage.setKitStep('proj_other', 'K', '77', 'packKit', { at: 3, by: 'Someone' });
  await Storage.clearKitStep('proj_k', 'cutCrate');
  assert.deepEqual(seen.at(-1), { jobName: 'J', kitProgress: { orderNum: '1210', packKit: { at: 2, by: 'Someone' } } });
  assert.equal(seen.length, 4, 'initial null + 3 changes; another job does not wake this listener');
  off();
  await Storage.setKitStep('proj_k', 'J', '1210', 'packHardware', { at: 4, by: 'Someone' });
  assert.equal(seen.length, 4, 'unsubscribed');
});

test('no-database mode refuses an unknown step too', async () => {
  Storage.init(null);
  await assert.rejects(Storage.setKitStep('proj_z', 'J', '1', 'nope', { at: 1, by: 'C' }));
  await assert.rejects(Storage.clearKitStep('proj_z', 'nope'));
});

// Install orders (2026-12-08): kitProgress.noCrate marks a kit with no crate steps. It never writes orderNum,
// so a job that nobody has ticked yet does not appear on the Kits to pack list just because it is an install.
test('setKitNoCrate merges just the mark; clearing deletes just the mark', async () => {
  const db = fakeDb();
  Storage.init(db);
  await Storage.setKitNoCrate('proj_a', true);
  await Storage.setKitNoCrate('proj_a', false);
  assert.deepEqual(db.writes, [
    { op: 'set', path: 'jobs/proj_a', data: { kitProgress: { noCrate: true } }, opts: { merge: true } },
    { op: 'set', path: 'jobs/proj_a', data: { kitProgress: { noCrate: DELETE } }, opts: { merge: true } },
  ]);
});

test('with no database the mark lives in this tab beside the ticks', async () => {
  Storage.init(null);
  const seen = [];
  const off = Storage.onJobDocChange('proj_nc', d => seen.push(d));
  await Storage.setKitStep('proj_nc', 'J', '1220', 'packKit', { at: 2, by: 'Someone' });
  await Storage.setKitNoCrate('proj_nc', true);
  assert.deepEqual(seen.at(-1).kitProgress, { orderNum: '1220', packKit: { at: 2, by: 'Someone' }, noCrate: true });
  await Storage.setKitNoCrate('proj_nc', false);
  assert.deepEqual(seen.at(-1).kitProgress, { orderNum: '1220', packKit: { at: 2, by: 'Someone' } });
  off();
});
