import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Sticker feed (ticket 03). Fake names and fake sheet ids only: the repo is public.
// Feed layout matches the Order Log: tab "Order Log", A1 = last updated,
// header on row 4, data from row 5; B order, C customer, E van, F kit.

const rawSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../apps-script/logging-endpoint.gs'),
  'utf8'
);
const baseSource = rawSource
  .replace("'PASTE_ORDER_LOG_SPREADSHEET_ID'", "'ORDERLOG1'")
  .replace("'PASTE_FIREBASE_API_KEY'", "'APIKEY1'");
const FEED_ID = 'FEED1';
const HOUR = 3600 * 1000;

function plain(v) { return JSON.parse(JSON.stringify(v)); }

function sheetRows(a1, rows) {
  const blank = ['', '', '', '', '', ''];
  return [[a1, '', '', '', '', ''], blank, blank,
    ['', 'Order #', 'Customer', '', 'Van', 'Kit'],
    ...rows.map(r => {
      const row = ['', r[0], r[1], '', r[2], r[3]];
      // r[4], when given, is column V (index 21); r[5] = text for Order Log column V
      if (r.length > 4) { while (row.length < 21) row.push(''); row.push(r[4]); }
      return row;
    })];
}

const ORDER_LOG = sheetRows('', [
  ['1199', 'Jane Sample', '39 Ford E350 SWB Pass', '3806'],
  ['#1204', 'Order Fixture LLC', 'SUV Full', ''],
  ['1206', 'Fake Name', 'not-a-van', '12'],
]);

// opts: feed / orderLog = rows array | 'throw' | 'notab'; feedId overrides the constant
function makeCtx(opts = {}) {
  const feedId = opts.feedId === undefined ? FEED_ID : opts.feedId;
  const base = opts.edit ? opts.edit(baseSource) : baseSource;
  const src = feedId === null ? base
    : base.replace("'PASTE_FEED_SPREADSHEET_ID'", `'${feedId}'`);
  const opened = [];
  const sandbox = {
    SpreadsheetApp: {
      openById(id) {
        opened.push(id);
        const which = id === FEED_ID ? 'feed' : id === 'ORDERLOG1' ? 'orderLog' : null;
        assert.ok(which, 'unexpected sheet id');
        const data = which === 'feed' ? opts.feed : (opts.orderLog === undefined ? ORDER_LOG : opts.orderLog);
        if (data === 'throw') throw new Error(which + ' no access');
        return {
          getSheetByName(name) {
            if (data === 'notab' || name !== 'Order Log') return null;
            return { getDataRange() { return { getValues() { return data; } }; } };
          },
        };
      },
    },
    UrlFetchApp: {
      fetch() {
        return {
          getResponseCode() { return opts.badToken ? 400 : 200; },
          getContentText() { return opts.badToken ? '{}' : JSON.stringify({ users: [{ localId: 'uid1' }] }); },
        };
      },
    },
  };
  vm.runInNewContext(src, sandbox);
  sandbox.opened = opened;
  return sandbox;
}
const ask = (ctx, n) => plain(ctx.lookupOrder({ idToken: 'IDTOKEN1', orderNum: n }));
const fresh = () => new Date(Date.now() - 10 * 60 * 1000).toISOString();
const FEED_PAT = [['1199', 'Pat Sample', '39: Ford Transit 148"', '3806']];

test('placeholder feed id: feed never opened, result has no new fields', () => {
  const ctx = makeCtx({ feedId: null });
  const r = ask(ctx, '1199');
  assert.deepEqual(r, { ok: true, order: {
    orderNum: '1199', customer: 'Jane Sample',
    vanRaw: '39 Ford E350 SWB Pass', vanKey: '39', assembly: '3806', delivery: null, installer: 'unknown' } });
  assert.deepEqual(ctx.opened, ['ORDERLOG1']);
});

test('feed row wins: source feed, customer from feed, orderLogChecked true', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), FEED_PAT) }), '1199');
  assert.equal(r.ok, true);
  assert.equal(r.order.source, 'feed');
  assert.equal(r.order.customer, 'Pat Sample');
  assert.equal(r.order.vanRaw, '39: Ford Transit 148"');
  assert.equal(r.order.vanKey, '39');
  assert.equal(r.order.assembly, '3806');
  assert.equal(r.order.orderLogChecked, true);
  assert.equal(r.order.feedStale, false);
  assert.match(r.order.feedUpdatedAt, /^\d{4}-\d\d-\d\dT/);
});

test('feed with blank customer takes the Order Log customer', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), [['1199', '', '39: Ford Transit', '3806']]) }), '1199');
  assert.equal(r.order.customer, 'Jane Sample');
});

test('SUV text in the feed gives SUV01', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), [['1204', 'Pat Sample', 'SUV01: SUV01', 'A1']]) }), '1204');
  assert.equal(r.order.vanKey, 'SUV01');
  assert.equal(r.order.source, 'feed');
});

test('# prefix is normalized in the feed', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), [['#1199', 'Pat Sample', '39: Ford', '3806']]) }), '1199');
  assert.equal(r.order.source, 'feed');
});

test('INVOICE 1030 is not order 1030 in the feed', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), [['INVOICE 1030', 'Pat Sample', '39: Ford', '1']]) }), '1030');
  assert.equal(r.ok, false);
  assert.match(r.error, /1030/);
});

test('feed row with blank van, blank kit or unparseable van counts as not found', () => {
  for (const row of [['1199', 'Pat', '', '3806'], ['1199', 'Pat', '39: Ford', ''], ['1199', 'Pat', 'not-a-van', '3806']]) {
    const r = ask(makeCtx({ feed: sheetRows(fresh(), [row]) }), '1199');
    assert.equal(r.ok, true);
    assert.equal(r.order.source, 'orderLog');
    assert.equal(r.order.customer, 'Jane Sample');
    assert.equal(r.order.vanKey, '39');
    assert.equal(r.order.orderLogChecked, true);
  }
});

test('feed errors (throw, missing tab) fall back to the Order Log and report stale', () => {
  for (const feed of ['throw', 'notab']) {
    const r = ask(makeCtx({ feed }), '1199');
    assert.equal(r.ok, true);
    assert.equal(r.order.source, 'orderLog');
    assert.equal(r.order.feedStale, true);
    assert.equal(r.order.feedUpdatedAt, '');
    assert.equal(r.order.orderLogChecked, true);
  }
});

test('Order Log fallback still reports feedUpdatedAt and feedStale', () => {
  const when = new Date(Date.now() - 5 * HOUR).toISOString();
  const r = ask(makeCtx({ feed: sheetRows(when, []) }), '1199');
  assert.equal(r.order.source, 'orderLog');
  assert.equal(r.order.feedStale, true);
  assert.equal(r.order.feedUpdatedAt, when);
});

test('feedStale: 1 hour is fresh, 3 hours stale, empty and garbage stale', () => {
  const stale = (a1) => ask(makeCtx({ feed: sheetRows(a1, FEED_PAT) }), '1199').order.feedStale;
  assert.equal(stale(new Date(Date.now() - HOUR).toISOString()), false);
  assert.equal(stale(new Date(Date.now() - 3 * HOUR).toISOString()), true);
  assert.equal(stale(''), true);
  assert.equal(stale('not a time'), true);
});

test('A1 as a Date (vm realm, not instanceof outer Date) parses', () => {
  const inner = vm.runInNewContext('new Date(' + (Date.now() - HOUR) + ')');
  assert.equal(inner instanceof Date, false);
  const r = ask(makeCtx({ feed: sheetRows(inner, FEED_PAT) }), '1199');
  assert.equal(r.order.feedStale, false);
  assert.equal(r.order.feedUpdatedAt, new Date(inner.getTime()).toISOString());
  const old = vm.runInNewContext('new Date(' + (Date.now() - 4 * HOUR) + ')');
  assert.equal(ask(makeCtx({ feed: sheetRows(old, FEED_PAT) }), '1199').order.feedStale, true);
});

test('A1 as a Date from the outer realm parses too', () => {
  const r = ask(makeCtx({ feed: sheetRows(new Date(Date.now() - HOUR), FEED_PAT) }), '1199');
  assert.equal(r.order.feedStale, false);
});

test('feed usable, Order Log has no such order: feed, orderLogChecked true', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), [['5555', 'Pat Sample', '12: Ram Promaster', '77']]) }), '5555');
  assert.equal(r.order.source, 'feed');
  assert.equal(r.order.orderLogChecked, true);
  assert.equal(r.order.customer, 'Pat Sample');
});

test('feed usable, Order Log unreadable: feed, orderLogChecked false', () => {
  for (const orderLog of ['throw', 'notab']) {
    const r = ask(makeCtx({ orderLog, feed: sheetRows(fresh(), [['5555', 'Pat Sample', '12: Ram Promaster', '77']]) }), '5555');
    assert.equal(r.ok, true);
    assert.equal(r.order.source, 'feed');
    assert.equal(r.order.orderLogChecked, false);
  }
});

test('van key disagreement returns a conflict and no order', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), [['1199', 'Pat Sample', '22: Ford Transit 148"', '3806']]) }), '1199');
  assert.equal(r.ok, true);
  assert.equal(r.order, null);
  assert.equal(r.conflict.orderNum, '1199');
  assert.equal(r.conflict.customer, 'Pat Sample');
  assert.deepEqual(r.conflict.feed, { vanRaw: '22: Ford Transit 148"', vanKey: '22', assembly: '3806' });
  assert.deepEqual(r.conflict.orderLog, { vanRaw: '39 Ford E350 SWB Pass', vanKey: '39', assembly: '3806' });
  assert.equal(r.conflict.feedStale, false);
  assert.ok('feedUpdatedAt' in r.conflict);
});

test('conflict customer falls back to the Order Log when the feed has none', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), [['1199', '', '22: Ford', '3806']]) }), '1199');
  assert.equal(r.conflict.customer, 'Jane Sample');
});

test('kit disagreement is a conflict; trim and case do not matter', () => {
  const ol = sheetRows('', [['2000', 'Ola Sample', '12 Promaster', 'ab-1']]);
  const conf = ask(makeCtx({ orderLog: ol, feed: sheetRows(fresh(), [['2000', '', '12: Ram', 'AB-2']]) }), '2000');
  assert.equal(conf.order, null);
  assert.equal(conf.conflict.customer, 'Ola Sample');
  const same = ask(makeCtx({ orderLog: ol, feed: sheetRows(fresh(), [['2000', '', '12: Ram', ' AB-1 ']]) }), '2000');
  assert.equal(same.order.source, 'feed');
});

test('a blank on one side is not a disagreement; van wording is never compared', () => {
  const ol = sheetRows('', [['2001', 'Ola Sample', 'not-a-van', ''], ['2002', 'Ola Sample', '39 Ford E350 SWB Pass', '3806']]);
  const blank = ask(makeCtx({ orderLog: ol, feed: sheetRows(fresh(), [['2001', 'Pat', '12: Ram', '55']]) }), '2001');
  assert.equal(blank.order.source, 'feed');
  const wording = ask(makeCtx({ orderLog: ol, feed: sheetRows(fresh(), [['2002', 'Pat', '39: Totally Different Words', '3806']]) }), '2002');
  assert.equal(wording.order.source, 'feed');
});

test('neither source has it: error names both', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), []) }), '9999');
  assert.equal(r.ok, false);
  assert.match(r.error, /9999/);
  assert.match(r.error, /feed/i);
  assert.match(r.error, /Order Log/);
});

test('Order Log unreadable and no feed row: today\'s error', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), []), orderLog: 'notab' }), '9999');
  assert.deepEqual(r, { ok: false, error: 'Order Log tab not found' });
});

test('bad token reads neither sheet', () => {
  const ctx = makeCtx({ feed: sheetRows(fresh(), FEED_PAT), badToken: true });
  assert.deepEqual(ask(ctx, '1199'), { ok: false, error: 'sign-in rejected' });
  assert.deepEqual(ctx.opened, []);
});

test('INVOICE 1030 on the Order Log side is not order 1030 (no feed row)', () => {
  const orderLog = sheetRows('', [['INVOICE 1030', 'Pat Sample', '39 Ford', '1']]);
  for (const feedId of [null, FEED_ID]) {
    const r = ask(makeCtx({ feedId, orderLog, feed: sheetRows(fresh(), []) }), '1030');
    assert.equal(r.ok, false);
    assert.match(r.error, /1030.*not found/);
  }
});

test('placeholder feed id, Order Log read throws: original exception propagates', () => {
  const ctx = makeCtx({ feedId: null, orderLog: 'throw' });
  assert.throws(() => ctx.lookupOrder({ idToken: 'IDTOKEN1', orderNum: '1199' }), /orderLog no access/);
});

test('feed on, no usable feed row, Order Log throws: original exception propagates', () => {
  const ctx = makeCtx({ feed: sheetRows(fresh(), []), orderLog: 'throw' });
  assert.throws(() => ctx.lookupOrder({ idToken: 'IDTOKEN1', orderNum: '1199' }), /orderLog no access/);
});

test('response carries only the one order: no other rows, customers or sheet ids', () => {
  const feed = sheetRows(fresh(), [...FEED_PAT, ['1300', 'Zed Other', '12: Ram', '9']]);
  const text = JSON.stringify(ask(makeCtx({ feed }), '1199'));
  assert.ok(!text.includes('Zed Other'));
  assert.ok(!text.includes('1300'));
  assert.ok(!text.includes(FEED_ID));
});

// Installer answer (ticket 04): feed column V, index 21.
const installerFor = (v) => ask(makeCtx({ feed: sheetRows(fresh(), [['9101', 'Pat Sample', '39: Ford Transit 148"', '3806', v]]) }), '9101');

test('feed column V Yes / No / " yes " map to yes / no / yes', () => {
  assert.equal(installerFor('Yes').order.installer, 'yes');
  assert.equal(installerFor('No').order.installer, 'no');
  assert.equal(installerFor(' yes ').order.installer, 'yes');
  assert.equal(installerFor('NO').order.installer, 'no');
});

test('feed column V blank or junk is unknown', () => {
  assert.equal(installerFor('').order.installer, 'unknown');
  assert.equal(installerFor('maybe').order.installer, 'unknown');
  assert.equal(installerFor(undefined).order.installer, 'unknown');
});

test('old feed row with only 21 cells is unknown', () => {
  const feed = sheetRows(fresh(), [['9101', 'Pat Sample', '39: Ford Transit 148"', '3806']]);
  feed[4] = [...feed[4], ...Array(21 - feed[4].length).fill('')];
  assert.equal(feed[4].length, 21);
  const r = ask(makeCtx({ feed }), '9101');
  assert.equal(r.order.source, 'feed');
  assert.equal(r.order.installer, 'unknown');
});

test('Order Log fallback is unknown even when its column V has text', () => {
  const orderLog = sheetRows('', [['9101', 'Jane Sample', '39 Ford E350 SWB Pass', '3806', 'Yes']]);
  const r = ask(makeCtx({ orderLog, feed: sheetRows(fresh(), []) }), '9101');
  assert.equal(r.order.source, 'orderLog');
  assert.equal(r.order.installer, 'unknown');
});

test('feed off: Order Log column V text is ignored, installer unknown', () => {
  const orderLog = sheetRows('', [['9101', 'Jane Sample', '39 Ford E350 SWB Pass', '3806', 'Yes']]);
  const r = ask(makeCtx({ feedId: null, orderLog }), '9101');
  assert.equal(r.order.installer, 'unknown');
});

test('conflict answer has no installer field', () => {
  const feed = sheetRows(fresh(), [['9101', 'Pat Sample', '22: Ford Transit 148"', '3806', 'Yes']]);
  const orderLog = sheetRows('', [['9101', 'Pat Sample', '39 Ford E350 SWB Pass', '3806']]);
  const r = ask(makeCtx({ feed, orderLog }), '9101');
  assert.ok(r.conflict);
  assert.equal(r.order, null);
  assert.ok(!JSON.stringify(r).includes('installer'));
});

// ── Delivery (2026-12-08): "Ship/ Collection/ Install", found by its row-4 header NAME (column K in the real
// Order Log; the CRM copy may put it elsewhere). The kit card drops its crate steps for an install. ──
const DELIVERY = 'Ship/ Collection/ Install';
// rows: [order, customer, van, kit, delivery]; the delivery column sits at K (index 10) like the real Order Log.
function sheetRowsD(a1, rows, header = DELIVERY) {
  const pad = (r) => [...r, '', '', '', '', ''];
  const blank = Array(11).fill('');
  return [[a1, ...Array(10).fill('')], blank, blank,
    pad(['', 'Order #', 'Customer', '', 'Van', 'Kit']).concat([header]),
    ...rows.map(r => pad(['', r[0], r[1], '', r[2], r[3]]).concat([r[4]]))];
}

test('delivery from the Order Log (no feed): words read as ship / pickup / install, anything else null', () => {
  const orderLog = sheetRowsD('', [
    ['3001', 'Ola Sample', '39 Ford', '1', 'Install'], ['3002', 'Ola Sample', '39 Ford', '1', ' INSTALL '],
    ['3003', 'Ola Sample', '39 Ford', '1', 'ship'], ['3004', 'Ola Sample', '39 Ford', '1', 'Collect'],
    ['3005', 'Ola Sample', '39 Ford', '1', 'TBC'], ['3006', 'Ola Sample', '39 Ford', '1', ''],
  ]);
  const got = ['3001', '3002', '3003', '3004', '3005', '3006'].map(n => ask(makeCtx({ feedId: null, orderLog }), n).order.delivery);
  assert.deepEqual(got, ['install', 'install', 'ship', 'pickup', null, null]);
});

test('delivery: the feed wins; a blank feed cell takes the Order Log; the Order Log fallback carries it too', () => {
  const orderLog = sheetRowsD('', [['3001', 'Ola Sample', '39 Ford', '1', 'Ship']]);
  const feedWins = ask(makeCtx({ orderLog, feed: sheetRowsD(fresh(), [['3001', 'Pat', '39: Ford', '1', 'Install']]) }), '3001');
  assert.equal(feedWins.order.source, 'feed');
  assert.equal(feedWins.order.delivery, 'install');
  const blank = ask(makeCtx({ orderLog, feed: sheetRowsD(fresh(), [['3001', 'Pat', '39: Ford', '1', '']]) }), '3001');
  assert.equal(blank.order.delivery, 'ship');
  const fallback = ask(makeCtx({ orderLog, feed: sheetRowsD(fresh(), []) }), '3001');
  assert.equal(fallback.order.source, 'orderLog');
  assert.equal(fallback.order.delivery, 'ship');
});

test('delivery: the feed without the column still lets the Order Log answer', () => {
  const orderLog = sheetRowsD('', [['3001', 'Ola Sample', '39 Ford', '1', 'Install']]);
  const r = ask(makeCtx({ orderLog, feed: sheetRows(fresh(), [['3001', 'Pat', '39: Ford', '1']]) }), '3001');
  assert.equal(r.order.source, 'feed');
  assert.equal(r.order.delivery, 'install');
});

test('delivery: no column, or the header twice, is null — never an error', () => {
  const r = ask(makeCtx({ feed: sheetRows(fresh(), FEED_PAT) }), '1199');
  assert.equal(r.ok, true);
  assert.equal(r.order.delivery, null);
  const twice = sheetRowsD('', [['3001', 'Ola Sample', '39 Ford', '1', 'Install']]);
  twice[3][6] = DELIVERY;
  const r2 = ask(makeCtx({ feedId: null, orderLog: twice }), '3001');
  assert.equal(r2.ok, true);
  assert.equal(r2.order.delivery, null);
});

test('delivery: a disagreement is never a conflict; a van conflict still carries no delivery', () => {
  const orderLog = sheetRowsD('', [['3001', 'Ola Sample', '39 Ford', '1', 'Ship']]);
  const r = ask(makeCtx({ orderLog, feed: sheetRowsD(fresh(), [['3001', 'Pat', '39: Ford', '1', 'Install']]) }), '3001');
  assert.ok(r.order);
  const conf = ask(makeCtx({ orderLog, feed: sheetRowsD(fresh(), [['3001', 'Pat', '22: Ford', '1', 'Install']]) }), '3001');
  assert.equal(conf.order, null);
  assert.ok(!('delivery' in conf.conflict.feed) && !('delivery' in conf.conflict.orderLog));
});

test('delivery: a billing helper missing from a partly pasted live script blanks delivery, never breaks the lookup', () => {
  const orderLog = sheetRowsD('', [['3001', 'Ola Sample', '39 Ford', '1', 'Install']]);
  const edit = (src) => src.replace('function vlParseDelivery_(', 'function vlParseDelivery_GONE(');
  const r = ask(makeCtx({ feedId: null, orderLog, edit }), '3001');
  assert.equal(r.ok, true);
  assert.equal(r.order.vanKey, '39');
  assert.equal(r.order.delivery, null);
});
