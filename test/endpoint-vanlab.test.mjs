import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../js/endpoint.js'), 'utf8');
function loadEndpoint({ config, fetchImpl }) {
  const calls = [];
  const sandbox = { ENDPOINT_CONFIG: config, fetch: async (url, opts) => { calls.push({ url, opts }); return fetchImpl(); }, AbortSignal };
  return { Endpoint: vm.runInNewContext(source + ';Endpoint', sandbox), calls };
}
const LIVE = { url: 'https://example.test/exec', token: 'JUNKTOKEN' };
const PASTE = { url: 'PASTE_URL', token: 'x' };
const replying = body => async () => ({ json: async () => body });
const plain = v => JSON.parse(JSON.stringify(v));

test('PASTE mode: vanlabPrices / vanlabOrder return null, vanlabSetInvoice the offline reply, nothing fetched', async () => {
  const { Endpoint, calls } = loadEndpoint({ config: PASTE, fetchImpl: replying({ ok: true }) });
  assert.equal(await Endpoint.vanlabPrices('T'), null);
  assert.equal(await Endpoint.vanlabOrder('4417', 'T'), null);
  assert.deepEqual(plain(await Endpoint.vanlabSetInvoice('4417', 3601, 'T')), { ok: true, written: false, offline: true });
  assert.equal(calls.length, 0);
});

test('vanlabPrices posts the action and idToken, returns data.prices', async () => {
  const prices = { rates: { cutPerSheet: 150 } };
  const { Endpoint, calls } = loadEndpoint({ config: LIVE, fetchImpl: replying({ ok: true, prices }) });
  assert.deepEqual(plain(await Endpoint.vanlabPrices('ID1')), prices);
  const sent = JSON.parse(calls[0].opts.body);
  assert.equal(sent.action, 'vanlabPrices'); assert.equal(sent.idToken, 'ID1'); assert.equal(sent.token, 'JUNKTOKEN');
  assert.equal(calls[0].opts.headers['Content-Type'], 'text/plain;charset=utf-8');
});

test('vanlabOrder returns the order, or { notFound: true }', async () => {
  const order = { orderNum: '4417', customer: 'Pat Sample' };
  let r = loadEndpoint({ config: LIVE, fetchImpl: replying({ ok: true, order }) });
  assert.deepEqual(plain(await r.Endpoint.vanlabOrder('4417', 'ID2')), order);
  const sent = JSON.parse(r.calls[0].opts.body);
  assert.equal(sent.action, 'vanlabOrder'); assert.equal(sent.orderNum, '4417'); assert.equal(sent.idToken, 'ID2');
  r = loadEndpoint({ config: LIVE, fetchImpl: replying({ ok: true, notFound: true }) });
  assert.deepEqual(plain(await r.Endpoint.vanlabOrder('9999', 'ID2')), { notFound: true });
});

test('vanlabSetInvoice posts orderNum, invoiceNumber, idToken and returns the reply', async () => {
  const reply = { ok: true, written: true };
  const { Endpoint, calls } = loadEndpoint({ config: LIVE, fetchImpl: replying(reply) });
  assert.deepEqual(plain(await Endpoint.vanlabSetInvoice('4417', 3601, 'ID3')), reply);
  const sent = JSON.parse(calls[0].opts.body);
  assert.equal(sent.action, 'vanlabSetInvoice'); assert.equal(sent.orderNum, '4417'); assert.equal(sent.invoiceNumber, 3601); assert.equal(sent.idToken, 'ID3');
});

test('server errors throw with the script text on all three', async () => {
  const { Endpoint } = loadEndpoint({ config: LIVE, fetchImpl: replying({ ok: false, error: 'GB Invoice # already holds 3601' }) });
  for (const fn of [() => Endpoint.vanlabPrices('T'), () => Endpoint.vanlabOrder('1', 'T'), () => Endpoint.vanlabSetInvoice('1', 2, 'T')]) {
    await assert.rejects(fn, e => e.endpointError === true && e.message === 'GB Invoice # already holds 3601');
  }
});
