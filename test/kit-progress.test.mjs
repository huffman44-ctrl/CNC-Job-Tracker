// KitProgress — the five-step kit checklist on VanLab job sheets (spec .scratch/kit-progress, ticket 01).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const KitProgress = require('../js/kit-progress.js');

const NOW = new Date(2026, 10, 25, 15, 30).getTime();
const at = (d, h, m) => new Date(2026, 10, d, h, m).toISOString();
const sheets = (n) => Array.from({ length: n }, (_, i) => ({ fileKey: 'k' + i }));

test('the five steps, in order, with their titles', () => {
  assert.deepEqual(KitProgress.STEPS.map(s => s.key), ['cutKit', 'cutCrate', 'buildCrate', 'packKit', 'packHardware']);
  assert.deepEqual(KitProgress.STEPS.map(s => s.title), ['Cut the kit', 'Cut the crate', 'Build the crate', 'Pack the kit', 'Pack the hardware']);
});

test('cutKitState: a job with no sheets is not done', () => {
  assert.deepEqual(KitProgress.cutKitState([], {}), { done: false, cut: 0, total: 0, at: null, by: null });
});

test('cutKitState: some sheets complete, in-progress and untouched ones do not count', () => {
  const c = { k0: { status: 'complete', completedAt: at(25, 9, 0), operator: 'Collin' }, k1: { status: 'in-progress' } };
  const s = KitProgress.cutKitState(sheets(3), c);
  assert.equal(s.done, false);
  assert.equal(s.cut, 1);
  assert.equal(s.total, 3);
});

test('cutKitState: all complete — latest completedAt wins and its operator is by', () => {
  const c = {
    k0: { status: 'complete', completedAt: at(25, 9, 0), operator: 'Travis' },
    k1: { status: 'complete', completedAt: at(25, 15, 10), operator: 'Collin' },
    k2: { status: 'complete', completedAt: at(24, 16, 0), operator: 'Travis' },
  };
  const s = KitProgress.cutKitState(sheets(3), c);
  assert.equal(s.done, true);
  assert.equal(s.cut, 3);
  assert.equal(s.at, new Date(at(25, 15, 10)).getTime());
  assert.equal(s.by, 'Collin');
});

test('cutKitState: one sheet moved back to In Progress un-ticks the step', () => {
  const c = {
    k0: { status: 'complete', completedAt: at(25, 9, 0), operator: 'Collin' },
    k1: { status: 'in-progress' },
  };
  const s = KitProgress.cutKitState(sheets(2), c);
  assert.equal(s.done, false);
  assert.equal(s.cut, 1);
});

test('cutKitState: an unreadable completedAt does not break it; blank operator reads Someone', () => {
  const s = KitProgress.cutKitState(sheets(1), { k0: { status: 'complete', completedAt: 'garbage', operator: '' } });
  assert.equal(s.done, true);
  assert.equal(s.at, null);
  assert.equal(s.by, 'Someone');
});

test('cutKitState: an old record with no status counts as cut, like the job screen does', () => {
  const s = KitProgress.cutKitState(sheets(2), {
    k0: { completedAt: '2026-11-25T23:10:00.000Z', operator: 'Collin' },
    k1: { status: 'complete', completedAt: '2026-11-25T20:00:00.000Z', operator: 'Travis' },
  });
  assert.equal(s.done, true);
  assert.equal(s.cut, 2);
  assert.equal(s.by, 'Collin');
});

test('cutKitState: a null or missing completedAt is never read as 1970', () => {
  const s = KitProgress.cutKitState(sheets(2), {
    k0: { status: 'complete', completedAt: null, operator: 'Collin' },
    k1: { status: 'complete', operator: 'Travis' },
  });
  assert.equal(s.done, true);
  assert.equal(s.at, null);
});

test('progressFrom: keeps the four hand steps, drops cutKit and malformed entries', () => {
  const doc = { kitProgress: {
    orderNum: '1234',
    cutKit: { at: 1, by: 'Collin', auto: true },
    cutCrate: { at: 1000, by: 'Collin' },
    buildCrate: { at: 'soon', by: 'Collin' },
    packKit: 'yes',
    packHardware: { at: 2000, by: '  ' },
  } };
  assert.deepEqual(KitProgress.progressFrom(doc), {
    cutCrate: { at: 1000, by: 'Collin' },
    packHardware: { at: 2000, by: 'Someone' },
  });
  assert.deepEqual(KitProgress.progressFrom(null), {});
  assert.deepEqual(KitProgress.progressFrom({}), {});
  assert.deepEqual(KitProgress.progressFrom({ kitProgress: 'x' }), {});
});

const cutNot = { done: false, cut: 9, total: 12, at: null, by: null };
const cutDone = { done: true, cut: 12, total: 12, at: new Date(2026, 10, 25, 15, 10).getTime(), by: 'Collin' };

test('stepView: an unticked hand step says Tap when done', () => {
  assert.deepEqual(KitProgress.stepView('cutCrate', null, cutNot, NOW),
    { key: 'cutCrate', title: 'Cut the crate', done: false, auto: false, note: 'Tap when done', canUndo: false });
});

test('stepView: a ticked hand step names who and when, and can be undone', () => {
  const rec = { at: new Date(2026, 10, 25, 10, 42).getTime(), by: 'Collin' };
  const v = KitProgress.stepView('buildCrate', rec, cutNot, NOW);
  assert.equal(v.done, true);
  assert.equal(v.note, 'Collin, 10:42 AM');
  assert.equal(v.canUndo, true);
});

test('stepView: a tick from another day adds the date', () => {
  const rec = { at: new Date(2026, 10, 24, 14, 5).getTime(), by: 'Travis' };
  assert.equal(KitProgress.stepView('packKit', rec, cutNot, NOW).note, 'Travis, 11/24 2:05 PM');
});

test('stepView: Cut the kit counts sheets until all are Complete, never has Undo', () => {
  const v = KitProgress.stepView('cutKit', null, cutNot, NOW);
  assert.deepEqual(v, { key: 'cutKit', title: 'Cut the kit', done: false, auto: true, note: '9 of 12 sheets Complete', canUndo: false });
});

test('stepView: Cut the kit done names the last sheet and when', () => {
  const v = KitProgress.stepView('cutKit', null, cutDone, NOW);
  assert.equal(v.done, true);
  assert.equal(v.auto, true);
  assert.equal(v.canUndo, false);
  assert.equal(v.note, 'All 12 sheets Complete · last one Collin, 3:10 PM');
});

test('stepView: Cut the kit done on another day shows the date; one sheet reads singular; zero sheets', () => {
  const old = { ...cutDone, at: new Date(2026, 10, 24, 15, 10).getTime() };
  assert.equal(KitProgress.stepView('cutKit', null, old, NOW).note, 'All 12 sheets Complete · last one Collin, 11/24 3:10 PM');
  assert.equal(KitProgress.stepView('cutKit', null, { done: true, cut: 1, total: 1, at: cutDone.at, by: 'Collin' }, NOW).note, 'All 1 sheet Complete · last one Collin, 3:10 PM');
  assert.equal(KitProgress.stepView('cutKit', null, { done: false, cut: 0, total: 0, at: null, by: null }, NOW).note, '0 of 0 sheets Complete');
});

test('stepView: an unknown step throws', () => {
  assert.throws(() => KitProgress.stepView('nope', null, cutNot, NOW));
});

test('views: all five in order, and summary counts them', () => {
  const printed = { cutCrate: { at: 1, by: 'Collin' }, packKit: { at: 2, by: 'Collin' } };
  const vs = KitProgress.views(printed, cutDone, NOW);
  assert.deepEqual(vs.map(v => v.key), ['cutKit', 'cutCrate', 'buildCrate', 'packKit', 'packHardware']);
  assert.deepEqual(KitProgress.summary(vs), { count: 3, allDone: false });
  const rec = { at: 1, by: 'C' };
  const all = KitProgress.views({ cutCrate: rec, buildCrate: rec, packKit: rec, packHardware: rec }, cutDone, NOW);
  assert.deepEqual(KitProgress.summary(all), { count: 5, allDone: true });
  assert.deepEqual(KitProgress.summary(KitProgress.views({}, cutNot, NOW)), { count: 0, allDone: false });
});

test('cutKitCopyAction: done with no stored copy writes one (auto: true)', () => {
  const d = { done: true, cut: 2, total: 2, at: 1000, by: 'Collin' };
  assert.deepEqual(KitProgress.cutKitCopyAction(d, undefined), { action: 'write', record: { at: 1000, by: 'Collin', auto: true } });
});

test('cutKitCopyAction: same inputs, same value — a matching copy is left alone (no write loop)', () => {
  const d = { done: true, cut: 2, total: 2, at: 1000, by: 'Collin' };
  assert.equal(KitProgress.cutKitCopyAction(d, { at: 1000, by: 'Collin', auto: true }), null);
});

test('cutKitCopyAction: a copy that differs in at, by or auto is rewritten', () => {
  const d = { done: true, cut: 2, total: 2, at: 1000, by: 'Collin' };
  assert.equal(KitProgress.cutKitCopyAction(d, { at: 999, by: 'Collin', auto: true }).action, 'write');
  assert.equal(KitProgress.cutKitCopyAction(d, { at: 1000, by: 'Eva', auto: true }).action, 'write');
  assert.equal(KitProgress.cutKitCopyAction(d, { at: 1000, by: 'Collin' }).action, 'write');
});

test('cutKitCopyAction: not done clears an existing copy, does nothing without one', () => {
  const n = { done: false, cut: 1, total: 2, at: null, by: null };
  assert.deepEqual(KitProgress.cutKitCopyAction(n, { at: 1000, by: 'Collin', auto: true }), { action: 'clear' });
  assert.equal(KitProgress.cutKitCopyAction(n, undefined), null);
  assert.equal(KitProgress.cutKitCopyAction(n, null), null);
});

test('cutKitCopyAction: done but time unreadable (at null) writes nothing', () => {
  const d = { done: true, cut: 1, total: 1, at: null, by: 'Someone' };
  assert.equal(KitProgress.cutKitCopyAction(d, undefined), null);
  assert.equal(KitProgress.cutKitCopyAction(d, { at: 5, by: 'Collin', auto: true }), null);
});

// ── kitsToPack (ticket 03): the "Kits to pack" list ──
const step = (n) => ({ at: n, by: 'Collin' });
const job = (id, jobName, kp) => ({ id, jobName, kitProgress: kp });
const hand4 = { cutCrate: step(1), buildCrate: step(2), packKit: step(3), packHardware: step(4) };

test('kitsToPack: a job doc with no kitProgress (or no orderNum) is not listed', () => {
  const docs = [{ id: 'proj_a', jobName: 'A' }, job('proj_b', 'B', {}), job('proj_c', 'C', { cutCrate: step(1) }), job('proj_d', 'D', { orderNum: '' })];
  assert.deepEqual(KitProgress.kitsToPack(docs), []);
});

test('kitsToPack: malformed docs are skipped, never thrown on', () => {
  const docs = [null, undefined, 'x', 5, { id: 'proj_a', kitProgress: 'nope' }, { id: 'proj_b', kitProgress: { orderNum: 7 } },
    job('proj_c', '', { orderNum: '1' }), { kitProgress: { orderNum: '1' }, jobName: 'No id' }, job('proj_ok', 'Fine', { orderNum: '1210' })];
  assert.deepEqual(KitProgress.kitsToPack(docs).map(k => k.jobKey), ['proj_ok']);
});

test('kitsToPack: 3 of 5 is listed with its order, name and count', () => {
  const kp = { orderNum: '1210', cutKit: { at: 9, by: 'Collin', auto: true }, cutCrate: step(1), packKit: step(3) };
  assert.deepEqual(KitProgress.kitsToPack([job('proj_a', 'Order 1210 Job', kp)]), [{ jobKey: 'proj_a', jobName: 'Order 1210 Job', orderNum: '1210', count: 3, total: 5 }]);
});

test('kitsToPack: all five done (four hand steps + the stored cutKit copy) leaves the list', () => {
  assert.deepEqual(KitProgress.kitsToPack([job('proj_a', 'A', { orderNum: '1', cutKit: { at: 9, by: 'C', auto: true }, ...hand4 })]), []);
});

test('kitsToPack: four hand steps but no cutKit copy is still listed (4 of 5)', () => {
  assert.deepEqual(KitProgress.kitsToPack([job('proj_a', 'A', { orderNum: '1', ...hand4 })]).map(k => k.count), [4]);
});

test('kitsToPack: a malformed hand tick does not count', () => {
  const kp = { orderNum: '1', cutCrate: { by: 'C' }, buildCrate: 'x', packKit: step(3) };
  assert.equal(KitProgress.kitsToPack([job('proj_a', 'A', kp)])[0].count, 1);
});

test('kitsToPack: sorted by order number as a number (9 before 10), then job name', () => {
  const docs = [job('proj_c', 'Zed', { orderNum: '1210' }), job('proj_a', 'Order 9', { orderNum: '99' }), job('proj_b', 'Alpha', { orderNum: '1210' }), job('proj_d', 'X', { orderNum: '1195' })];
  assert.deepEqual(KitProgress.kitsToPack(docs).map(k => k.jobKey), ['proj_a', 'proj_d', 'proj_b', 'proj_c']);
});

// ── Install orders: no crate (2026-12-08). An install reuses a shop crate, so Cut the crate and Build the crate drop out. ──
const cutOne = { done: true, cut: 1, total: 1, at: 1000, by: 'Collin' };

test('stepsFor: an install drops the two crate steps; anything else keeps all five', () => {
  assert.deepEqual(KitProgress.stepsFor(true).map(s => s.key), ['cutKit', 'packKit', 'packHardware']);
  assert.deepEqual(KitProgress.stepsFor(false).map(s => s.key), KitProgress.STEPS.map(s => s.key));
  assert.deepEqual(KitProgress.stepsFor(undefined).map(s => s.key), KitProgress.STEPS.map(s => s.key));
});

test('views + summary: no crate shows three rows and all three done is done', () => {
  const p = { packKit: step(3), packHardware: step(4) };
  const v = KitProgress.views(p, cutOne, NOW, true);
  assert.deepEqual(v.map(x => x.key), ['cutKit', 'packKit', 'packHardware']);
  assert.deepEqual(KitProgress.summary(v), { count: 3, allDone: true });
});

test('views: a crate tick saved before the order was an install is not shown or counted', () => {
  const v = KitProgress.views({ cutCrate: step(1) }, cutOne, NOW, true);
  assert.deepEqual(KitProgress.summary(v), { count: 1, allDone: false });
});

test('noCrateFrom: only kitProgress.noCrate === true counts', () => {
  assert.equal(KitProgress.noCrateFrom({ kitProgress: { noCrate: true } }), true);
  for (const d of [null, {}, { kitProgress: {} }, { kitProgress: { noCrate: 'yes' } }, { kitProgress: { noCrate: false } }]) {
    assert.equal(KitProgress.noCrateFrom(d), false);
  }
});

test('noCrateAction: install sets the mark once; ship, pickup and blank clear it; unknown leaves it', () => {
  assert.equal(KitProgress.noCrateAction('install', false), 'set');
  assert.equal(KitProgress.noCrateAction('install', true), null);
  for (const d of ['ship', 'pickup', null]) {
    assert.equal(KitProgress.noCrateAction(d, true), 'clear');
    assert.equal(KitProgress.noCrateAction(d, false), null);
  }
  // An order lookup that does not say (the Apps Script from before this change) never touches the mark.
  assert.equal(KitProgress.noCrateAction(undefined, true), null);
  assert.equal(KitProgress.noCrateAction(undefined, false), null);
});

test('kitsToPack: a no-crate kit counts to 3 and leaves the list at 3 of 3', () => {
  const cut = { at: 9, by: 'C', auto: true };
  const part = job('proj_a', 'A', { orderNum: '1', noCrate: true, cutKit: cut, packKit: step(3) });
  assert.deepEqual(KitProgress.kitsToPack([part]), [{ jobKey: 'proj_a', jobName: 'A', orderNum: '1', count: 2, total: 3 }]);
  const all = job('proj_b', 'B', { orderNum: '2', noCrate: true, cutKit: cut, packKit: step(3), packHardware: step(4) });
  assert.deepEqual(KitProgress.kitsToPack([all]), []);
});

test('kitsToPack: crate ticks on a no-crate kit are ignored', () => {
  const kp = { orderNum: '1', noCrate: true, cutCrate: step(1), buildCrate: step(2), packKit: step(3) };
  assert.deepEqual(KitProgress.kitsToPack([job('proj_a', 'A', kp)]).map(k => [k.count, k.total]), [[1, 3]]);
});
