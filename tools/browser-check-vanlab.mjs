// tools/browser-check-vanlab.mjs — VanLab kit billing screen checks (Settings switch + start date, the VanLab card on
// Billing, the invoice lock / Imported OK / Cancel path, Collin sees nothing), against a PASTE-mode copy (Firebase AND
// endpoint disabled), never the real config. Run from the repo root:
//   node tools/browser-check-vanlab.mjs
// The three VanLab endpoint calls (cost-sheet prices, CRM lookup (Sticker Feed copy), CRM write-back) are STUBBED IN THE PAGE:
// nothing here reaches Apps Script, a Google sheet or Firestore. Expected money is computed in node with the real
// js/vanlab-pricing.js. Prints PASS:/FAIL: lines and SUITE: PASS|FAIL; exits 1 on any FAIL or thrown error.
// Fake names only (Northwind Van Kits, Cedar Hollow Signs, Test Van 170, Test Van Pass).
import { createRequire } from 'node:module';
import { mkdtempSync, cpSync, writeFileSync, rmSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const require = createRequire('C:/Users/Golden Boys/Documents/Agemtic Workflows/HQ/package.json');
const { chromium } = require('playwright');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VPR = createRequire(join(ROOT, 'package.json'))('./js/vanlab-pricing.js');   // the real engine, for the expected figures
let BASE = '';   // set once the in-process server is listening on an ephemeral port
let failed = false;
const pageErrors = [];
const assert = (c, m) => { console.log((c ? 'PASS: ' : 'FAIL: ') + m); if (!c) failed = true; };

const dst = mkdtempSync(join(tmpdir(), 'cnc-vl-'));
for (const f of ['index.html', 'css', 'js', 'assets', 'package.json']) cpSync(join(ROOT, f), join(dst, f), { recursive: true });
const sample = readdirSync(ROOT).find(f => /^260520_.*\.html$/.test(f));
cpSync(join(ROOT, sample), join(dst, sample));
const sampleHtml = readFileSync(join(ROOT, sample), 'utf8');
// A fake sheet file for order `n`: the tracked sample re-labelled (order number everywhere; file-name tail `tail`).
const sheetFile = (n, tail) => {
  const name = sample.replace('Order_1195_Summary_Sheet 9.html', `Order_${n}_${tail}.html`);
  writeFileSync(join(dst, name), sampleHtml.split('Order_1195').join('Order_' + n));
  return join(dst, name);
};
const FILES_9901 = [1, 2, 3].map(i => sheetFile(9901, `Summary_Sheet ${i}`)).concat(sheetFile(9901, 'Crate'));
const FILES_9902 = [1, 2].map(i => sheetFile(9902, `Summary_Sheet ${i}`));
const FILE_9903 = sheetFile(9903, 'Summary_Sheet 1');
const FILE_9904 = sheetFile(9904, 'Summary_Sheet 1');
const STALE_FEED = "The CRM copy is more than 2 hours old — check Entity Store's 15-minute run";
const FILE_STUDIO = sheetFile(1301, 'Summary_Sheet 1');
// PASTE mode: BOTH configs are overwritten in the COPY, fully written before the server listens.
writeFileSync(join(dst, 'js/firebase-config.js'), "const FIREBASE_CONFIG = { apiKey: 'x', authDomain: 'x', projectId: 'PASTE_DISABLED', appId: 'x' };\n");
writeFileSync(join(dst, 'js/endpoint-config.js'), "const ENDPOINT_CONFIG = { url: 'PASTE_URL', token: 'x' };\n");

// In-process static server: serves ONLY the temp copy, port 0 = ephemeral (no child process to orphan).
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };
const dstRoot = resolve(dst);
const server = http.createServer((req, res) => {
  try {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = resolve(dstRoot, '.' + sep + rel.replace(/^[/\\]+/, ''));
    if (file !== dstRoot && !file.startsWith(dstRoot + sep)) { res.writeHead(404); res.end('not found'); return; }
    if (!statSync(file).isFile()) throw new Error('not a file');
    res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(readFileSync(file));
  } catch { res.writeHead(404); res.end('not found'); }
});

// Minimal RFC 4180 reader (quoted fields, "" escapes, CRLF rows).
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\r' || c === '\n') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

// ── The fake cost sheet and Order Log (ticket 01 shapes) and the expected totals, from the real engine ──
const PRICES = {
  rates: { cutPerSheet: 125, cratePlywoodPerSheet: 65, cratePlywoodSheets: 3.5, recamPerHour: 100 },
  vans: {
    '30': { vanName: 'Test Van 170', hardware: 425.78, laborShip: 325, laborInstall: 240, crateSheets: 3 },
    '15': { vanName: 'Test Van Pass', hardware: 352.05, laborShip: 325, laborInstall: 240, crateSheets: 3 },
  },
};
const ORDERS = {
  '9901': { orderNum: '9901', vanKey: '30', vanRaw: '30 Test', assembly: '30-01', delivery: 'ship', crateRequired: true, gbInvoice: null },
  '9902': { orderNum: '9902', vanKey: '15', vanRaw: '15 Test', assembly: '15-03', delivery: 'install', crateRequired: false, gbInvoice: null },
};
const ORDER_9903 = { orderNum: '9903', vanKey: '30', vanRaw: '30 Test', assembly: '30-01', delivery: 'ship', crateRequired: true, gbInvoice: null };
const price = (vanKey, orderNum, kitSheets, delivery, hex, extras = []) => VPR.priceOrder({ prices: PRICES, vanKey, orderNum, kitSheets, delivery, hex, extras });
const T = {
  s3: price('30', '9901', 3, 'ship', false).total,
  s4: price('30', '9901', 4, 'ship', false).total,
  pickup3: price('30', '9901', 3, 'pickup', false).total,
  install3: price('30', '9901', 3, 'install', false).total,
  recam: price('30', '9901', 3, 'ship', false, [{ kind: 'recam', hours: 1.5 }]).total,
  recamCustom: price('30', '9901', 3, 'ship', false, [{ kind: 'recam', hours: 1.5 }, { kind: 'custom', description: 'Extra handles', qbItem: 'Materials', quantity: 2, rate: 12.5 }]).total,
  o9902: price('15', '9902', 2, 'install', true).total,
};
const r2 = n => Math.round(n * 100) / 100;

let browser;
let dialogs = [];

async function main() {
  await new Promise((ok, bad) => { server.once('error', bad); server.listen(0, '127.0.0.1', ok); });
  BASE = `http://127.0.0.1:${server.address().port}/`;
  console.log('serving the temp copy at ' + BASE);
  console.log('expected (node, real engine): ' + JSON.stringify(T));

  browser = await chromium.launch();
  async function fresh() {
    const page = await browser.newPage({ acceptDownloads: true });
    page.on('dialog', d => { dialogs.push(d.type() + ':' + d.message()); d.accept(); });
    page.on('pageerror', e => { pageErrors.push(e.message); console.log('FAIL: uncaught page error: ' + e.message); failed = true; });
    await page.addInitScript(() => { window.print = () => {}; });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#upload-screen:not([hidden])', { timeout: 10000 });
    return page;
  }
  const ownerInit = (page, extra = {}) => page.evaluate(async (extra) => {
    Features._setForTests({ ...Features.defaults('t@x'), jobCard: { on: true, users: ['t@x'] }, billing: { on: true, users: ['t@x'] }, ...extra }, 't@x');
    await OwnerStore.loadAll(); OwnerStore.onChange(rerenderCurrent);
    InvoiceStore.init(null, { getIdToken: async () => 't', upsertLogRows: (rows, token) => Endpoint.upsertLogRows(rows, token), vanlabSetInvoice: (o, n, token) => Endpoint.vanlabSetInvoice(o, n, token), hasDatabase: () => false });
    await InvoiceStore.loadAll(); InvoiceStore.onChange(rerenderCurrent);
    applyFeatureNav(); rerenderCurrent();
  }, extra);
  // The page-side stubs: PASTE mode answers null to every VanLab call, so these replace the three Endpoint functions
  // (and the sign-in token) with recorders that return the fake cost sheet / CRM copy. Nothing leaves the page.
  const stubEndpoint = (page) => page.evaluate(({ prices, orders, stale }) => {
    window.__vl = { prices: 0, orders: {}, setInvoice: [], found9903: null };
    Auth.getIdToken = async () => 't';
    Endpoint.vanlabPrices = async () => { window.__vl.prices++; return JSON.parse(JSON.stringify(prices)); };
    Endpoint.vanlabOrder = async n => {
      n = String(n);
      window.__vl.orders[n] = (window.__vl.orders[n] || 0) + 1;
      // The script answers { ok: false, error } for a stale feed; the real Endpoint.post THROWS on that reply.
      if (n === '9904') throw Object.assign(new Error(stale), { endpointError: true });
      if (orders[n]) return JSON.parse(JSON.stringify(orders[n]));
      if (n === '9903' && window.__vl.found9903) return JSON.parse(JSON.stringify(window.__vl.found9903));
      return { notFound: true };
    };
    Endpoint.vanlabSetInvoice = async (o, n) => { window.__vl.setInvoice.push([String(o), Number(n)]); return { ok: true, written: true }; };
  }, { prices: PRICES, orders: ORDERS, stale: STALE_FEED });

  const toProjects = page => page.evaluate(() => showProjectsScreen());
  const openCard = async (page, orderNo) => {
    await toProjects(page);
    await page.locator('.project-card', { hasText: 'Order_' + orderNo }).locator('.project-card-name').click();
    await page.waitForSelector('#content-screen:not([hidden])');
    await page.waitForSelector('#owner-panel:not([hidden])');
  };
  const uploadJob = async (page, files, customer) => {
    await toProjects(page);
    await page.setInputFiles('#file-input', files);
    await page.waitForSelector('#job-details-overlay:not(.hidden)', { timeout: 10000 });
    await page.selectOption('#job-details-customer', '__other__');
    await page.fill('#job-details-customer-other', customer);
    await page.click('#job-details-confirm');
    await page.waitForSelector('#job-details-overlay', { state: 'hidden' });
    await page.waitForSelector('#projects-screen:not([hidden])');
    await page.waitForTimeout(300);
  };
  const cutAll = async (page, sheetCount) => {
    for (let i = 0; i < sheetCount; i++) {
      await page.locator('.sheet-nav-row').first().click();   // completed sheets move below the active ones
      await page.click('.sheet-complete-footer button:has-text("Mark In Progress")');
      await page.click('.sheet-complete-footer button:has-text("Mark Complete")');
      await page.waitForSelector('#modal-overlay:not(.hidden)');
      await page.click('#modal-confirm');
      await page.waitForSelector('#modal-overlay', { state: 'hidden' });
      await page.waitForTimeout(150);
    }
  };
  const openBilling = async (page) => {
    await toProjects(page);
    await page.click('#billing-btn');
    await page.waitForSelector('#billing-screen:not([hidden])');
    await page.waitForFunction(() => !/Loading/.test(document.getElementById('billing-customers').textContent));
  };
  const vlCard = page => page.locator('section[data-vanlab="1"]');
  const vlRow = (page, n) => vlCard(page).locator(`.billing-row[data-order="${n}"]`);
  const rowMoney = async (page, n) => {   // the last $ amount on the row's line
    const t = await vlRow(page, n).locator('.billing-row-main').first().textContent();
    const all = [...t.matchAll(/\$([\d,]+(?:\.\d+)?)/g)];
    return all.length ? parseFloat(all[all.length - 1][1].replace(/,/g, '')) : null;
  };
  const rowReady = (page, n) => vlRow(page, n).locator('button[data-act="vl-bill"]').count().then(c => c === 1);
  const waitReady = (page, n) => page.waitForSelector(`section[data-vanlab="1"] .billing-row[data-order="${n}"] button[data-act="vl-bill"]`, { timeout: 8000 });
  const downloadCsv = async (page) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#invoice-download-btn')]);
    return dl;
  };
  const openInvoiceFor = async (page, n, numberText) => {
    await vlRow(page, n).locator('button[data-act="vl-bill"]').click();
    await page.waitForSelector('#invoice-screen:not([hidden])');
    await page.waitForFunction(() => /Suggested/.test(document.getElementById('invoice-number-caption').textContent));
    if (numberText) await page.fill('#invoice-number', numberText);
    await page.waitForFunction(() => document.getElementById('invoice-number-check').classList.contains('invoice-check--ok'), null, { timeout: 5000 });
  };

  // ── Setup: three kit orders for the VanLab customer + one studio job, everything cut today ──
  let page = await fresh();
  await ownerInit(page);
  await stubEndpoint(page);
  await uploadJob(page, FILES_9901, 'Northwind Van Kits');
  await openCard(page, 9901); await cutAll(page, 4);
  await uploadJob(page, FILES_9902, 'Northwind Van Kits');
  await openCard(page, 9902); await cutAll(page, 2);
  await uploadJob(page, FILE_9903, 'Northwind Van Kits');
  await openCard(page, 9903); await cutAll(page, 1);
  await uploadJob(page, FILE_9904, 'Northwind Van Kits');
  await openCard(page, 9904); await cutAll(page, 1);
  await uploadJob(page, FILE_STUDIO, 'Cedar Hollow Signs');
  await openCard(page, 1301); await cutAll(page, 1);
  assert(await page.evaluate(() => sheets.filter(s => (Storage.get(s.fileKey, 'sheet') || {}).status === 'complete').length === 9), 'setup: all 9 sheets cut through the UI');

  // ── 1. Settings › Customers: price list VanLab kits, start date box + Save ──
  const vlKey = await page.evaluate(() => Keys.customer('Northwind Van Kits'));
  await toProjects(page);
  await page.click('#settings-btn');
  await page.waitForSelector('#settings-screen:not([hidden])');
  await page.locator(`select[data-pricelist="${vlKey}"]`).selectOption('vanlab');
  await page.waitForFunction(() => /Northwind Van Kits: price list VanLab kits/.test(document.getElementById('settings-status').textContent));
  const startBox = page.locator(`input[data-vanlabstart="${vlKey}"]`);
  assert(await startBox.count() === 1 && await page.locator(`button[data-vanlabstart-save="${vlKey}"]`).count() === 1, '1 price list VanLab kits: the start date box and Save button appear');
  assert(await page.locator(`select[data-cadence="${vlKey}"]`).count() === 0, '1 the Weekly / Everything to date select is hidden for VanLab');
  const startOf = () => page.evaluate(k => { const cb = OwnerStore.getCustomerBilling(k); return cb ? (cb.vanlabStart === undefined ? null : cb.vanlabStart) : null; }, vlKey);
  await startBox.fill('2026-01-01');
  await page.waitForTimeout(300);
  assert(await startOf() === null, '1 typing a date into the box alone writes nothing');
  await startBox.fill('0002-11-01');
  await page.click(`button[data-vanlabstart-save="${vlKey}"]`);
  await page.waitForFunction(() => /VanLab start date must be a real date in 2026 or later/.test(document.getElementById('settings-status').textContent));
  assert(await startOf() === null, '1 Save with 0002-11-01 is refused ("must be a real date in 2026 or later"), nothing written');
  await startBox.fill('2026-01-01');
  await page.click(`button[data-vanlabstart-save="${vlKey}"]`);
  await page.waitForFunction(() => /Northwind Van Kits: VanLab bills start on 2026-01-01/.test(document.getElementById('settings-status').textContent));
  assert(await startOf() === '2026-01-01', '1 Save with 2026-01-01 writes vanlabStart');
  const outside = page.locator(`input[data-customer="${vlKey}"]`);
  if (await outside.isChecked()) {
    await outside.click();
    await page.waitForFunction(() => /billed here/.test(document.getElementById('settings-status').textContent));
  }
  assert(!(await page.evaluate(k => { const cb = OwnerStore.getCustomerBilling(k); return !!(cb && cb.billedOutsideApp); }, vlKey)), '1 "Billed outside this app" is not set for Northwind Van Kits');

  // ── 2. Billing: the VanLab card ──
  await openBilling(page);
  await waitReady(page, 9901);
  assert(await vlCard(page).count() === 1 && /Northwind Van Kits/.test(await vlCard(page).textContent()), '2 Billing shows one VanLab card named Northwind Van Kits');
  const line9901 = (await vlRow(page, 9901).locator('.billing-row-main').first().textContent()).trim();
  assert(/^Order 9901 · Test Van 170 · ship \+ crate · 3 kit sheets · \$/.test(line9901) && await rowMoney(page, 9901) === T.s3, `2 Order 9901 ready: 3 kit sheets, ship, total ${T.s3} (got "${line9901}")`);
  assert(await rowReady(page, 9901), '2 Order 9901 has a Bill button');
  await waitReady(page, 9902);
  const line9902 = (await vlRow(page, 9902).locator('.billing-row-main').first().textContent()).trim();
  assert(/^Order 9902 · Test Van Pass · install \(no crate\) · 2 kit sheets · \$/.test(line9902) && await rowMoney(page, 9902) === T.o9902, `2 Order 9902 ready: 2 kit sheets, install, total ${T.o9902} (got "${line9902}")`);
  const r9903 = vlRow(page, 9903);
  assert(await r9903.count() === 1 && /Order 9903 isn't in the CRM yet\. Add it there, wait for the 15-minute copy, then click Check again\./.test(await r9903.textContent()) && await r9903.locator('button[data-act="vl-check"]').count() === 1 && !(await rowReady(page, 9903)), '2 Order 9903 says it isn\'t in the CRM yet, has Check again and no Bill button');
  const r9904 = vlRow(page, 9904);
  await page.waitForFunction(() => /Couldn't read the CRM copy/.test((document.querySelector('.billing-row[data-order="9904"]') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => {});
  assert(await r9904.count() === 1 && (await r9904.textContent()).includes("Couldn't read the CRM copy: " + STALE_FEED) && !(await rowReady(page, 9904)), '2 Order 9904 (stale CRM copy) shows the stale-feed message and no Bill button');
  assert(await page.locator('.billing-card', { hasText: 'Cedar Hollow Signs' }).count() === 1, '2 the studio customer (Cedar Hollow Signs) still has its card next to VanLab');
  const vlCalls = await page.evaluate(() => window.__vl);
  assert(vlCalls.prices === 1 && vlCalls.orders['9901'] === 1 && vlCalls.orders['9902'] === 1 && vlCalls.orders['9903'] === 1 && vlCalls.orders['9904'] === 1, `2 each order looked up once, prices read once (${JSON.stringify(vlCalls)})`);

  // ── 3. Order 9903 gets added to the CRM → Check again ──
  await page.evaluate(o => { window.__vl.found9903 = o; }, ORDER_9903);
  await r9903.locator('button[data-act="vl-check"]').click();
  await waitReady(page, 9903);
  assert(await rowReady(page, 9903) && await rowMoney(page, 9903) === price('30', '9903', 1, 'ship', false).total, '3 Order 9903 became ready after Check again, at the node figure for 1 kit sheet');

  // ── 4. Open 9901: crate tick, delivery, extra lines ──
  await vlRow(page, 9901).locator('button.billing-job-link').click();
  await page.waitForSelector('.billing-row[data-order="9901"] .vl-detail');
  const boxes = vlRow(page, 9901).locator('input[data-act="vl-crate"]');
  assert(await boxes.count() === 4 && await boxes.evaluateAll(els => els.filter(e => e.checked).length) === 1, '4 9901 lists 4 sheets with exactly one ticked as a crate sheet (the Crate-named one)');
  const crateIdx = await boxes.evaluateAll(els => els.findIndex(e => e.checked));
  await boxes.nth(crateIdx).click();
  assert(await rowMoney(page, 9901) === T.s4 && /4 kit sheets/.test(await vlRow(page, 9901).locator('.billing-row-main').first().textContent()), `4 unticking the crate sheet: 4 kit sheets, total ${T.s4}`);
  await vlRow(page, 9901).locator('input[data-act="vl-crate"]').nth(crateIdx).click();
  assert(await rowMoney(page, 9901) === T.s3, `4 ticking it back: total ${T.s3} again`);
  const deliveryBtn = d => vlRow(page, 9901).locator(`button[data-act="vl-delivery"][data-delivery="${d}"]`);
  await deliveryBtn('pickup').click();
  assert(T.pickup3 === T.s3 && await rowMoney(page, 9901) === T.s3 && /pickup \+ crate/.test(await vlRow(page, 9901).locator('.billing-row-main').first().textContent()), `4 Pickup: both go out with a crate, total unchanged ${T.s3}`);
  await deliveryBtn('install').click();
  assert(await rowMoney(page, 9901) === T.install3 && T.install3 < T.s3, `4 Install: total drops to ${T.install3}`);
  await deliveryBtn('ship').click();
  assert(await rowMoney(page, 9901) === T.s3, `4 back to Ship: total ${T.s3}`);
  await vlRow(page, 9901).locator('button[data-act="vl-form"][data-kind="recam"]').click();
  await vlRow(page, 9901).locator('[data-vlform] [data-field="hours"]').fill('1.5');
  await vlRow(page, 9901).locator('button[data-act="vl-add"]').click();
  assert(await rowMoney(page, 9901) === T.recam && r2(T.recam - T.s3) === 150, `4 Re-CAM 1.5 h: total ${T.recam} (+150)`);
  await vlRow(page, 9901).locator('button[data-act="vl-form"][data-kind="custom"]').click();
  const form = vlRow(page, 9901).locator('[data-vlform]');
  await form.locator('[data-field="description"]').fill('Extra handles');
  await form.locator('[data-field="qbItem"]').selectOption('Materials');
  await form.locator('[data-field="quantity"]').fill('2');
  await form.locator('[data-field="rate"]').fill('12.50');
  await vlRow(page, 9901).locator('button[data-act="vl-add"]').click();
  assert(await rowMoney(page, 9901) === T.recamCustom && r2(T.recamCustom - T.recam) === 25, `4 custom line "Extra handles" 2 × 12.50: total ${T.recamCustom} (+25)`);
  await vlRow(page, 9901).locator('.vl-extras li', { hasText: 'Extra handles' }).locator('button[data-act="vl-remove"]').click();
  assert(await rowMoney(page, 9901) === T.recam, `4 removing the custom line: total ${T.recam} again`);
  // 9902's own lines (hex wording) — a separate row, opened on its own
  await vlRow(page, 9902).locator('button.billing-job-link').click();
  await page.waitForSelector('.billing-row[data-order="9902"] .vl-detail');
  const t9902 = await vlRow(page, 9902).locator('.vl-table').textContent();
  assert(/incl\. hex floor/.test(t9902) && /Sanding, Packaging(?!,)/.test(t9902) && !/Crate/.test(t9902), '4 Order 9902 (assembly 15-03) opened: kit line says "incl. hex floor", install labor, no crate lines');
  await vlRow(page, 9901).locator('button.billing-job-link').click();   // reopen 9901 (opening 9902 closed it)
  await page.waitForSelector('.billing-row[data-order="9901"] .vl-detail');

  // ── 5. Bill 9901: invoice screen, Back keeps the choices, lock, CSV, Imported OK ──
  await openInvoiceFor(page, 9901);
  const previewLines = await page.$$eval('.invoice-preview-line', els => els.map(e => e.firstElementChild.textContent));
  assert(previewLines.includes('Cut Test Van 170 Kit - Order 9901') && previewLines.includes('Re-CAM') && previewLines.includes('Cut Test Van 170 Crate'), `5 invoice screen shows the VanLab lines (${JSON.stringify(previewLines)})`);
  assert(parseFloat((await page.textContent('#invoice-total')).replace(/[^0-9.]/g, '')) === T.recam, `5 invoice screen total = ${T.recam}`);
  await page.click('#invoice-back-btn');
  await page.waitForSelector('#billing-screen:not([hidden])');
  await waitReady(page, 9901);
  const afterBack = (await vlRow(page, 9901).locator('.billing-row-main').first().textContent());
  assert(/ship \+ crate/.test(afterBack) && await rowMoney(page, 9901) === T.recam, `5 Back to Billing: 9901 still Ship with the Re-CAM extra (total ${T.recam})`);
  assert(/Re-CAM · 1\.5 h/.test(await vlRow(page, 9901).locator('.vl-extras').textContent().catch(() => '')), '5 the Re-CAM extra line is still listed under 9901');
  const n1 = '3704';
  await openInvoiceFor(page, 9901, n1);
  const dl = await downloadCsv(page);
  const csvRows = parseCsv(readFileSync(await dl.path()).toString('utf8').replace(/^\ufeff/, '')).filter(r => r.length > 1 || r[0] !== '').slice(1);
  assert(csvRows.length > 0 && csvRows.every(r => r[0] === n1 && r[1] === 'VanLab Holdings'), `5 every CSV row (${csvRows.length}) is "${n1},VanLab Holdings,…"`);
  assert(csvRows.some(r => r[5] === 'Cut Test Van 170 Kit - Order 9901') && csvRows.some(r => r[5] === 'Re-CAM'), '5 the CSV has "Cut Test Van 170 Kit - Order 9901" and "Re-CAM"');
  assert(r2(csvRows.reduce((s, r) => s + parseFloat(r[8]), 0)) === T.recam, `5 the CSV amounts sum to ${T.recam}`);
  const inv = await page.evaluate(n => { const i = InvoiceStore.get(n); return i && { kind: i.kind, orderNum: i.vanlab && i.vanlab.orderNum, status: i.status, total: i.total }; }, Number(n1));
  assert(inv && inv.kind === 'vanlab' && inv.orderNum === '9901' && inv.status === 'in-progress' && inv.total === T.recam, `5 the invoice locked: kind vanlab, order 9901, in-progress, total ${T.recam} (${JSON.stringify(inv)})`);
  await page.waitForSelector('#invoice-imported-btn:not([disabled])');
  await page.click('#invoice-imported-btn');
  await page.waitForSelector('#billing-done-screen:not([hidden]) .done-headline');
  const after = await page.evaluate(n => { const i = InvoiceStore.get(n); return { status: i.status, logWritten: i.logWritten, calls: window.__vl.setInvoice }; }, Number(n1));
  assert(after.status === 'imported' && after.logWritten === true, `5 Imported OK: the invoice is imported and logWritten is true (${JSON.stringify(after)})`);
  assert(after.calls.length === 1 && after.calls[0][0] === '9901' && after.calls[0][1] === Number(n1), `5 vanlabSetInvoice called exactly once with ("9901", ${n1}) (${JSON.stringify(after.calls)})`);
  await page.waitForFunction(() => /sent to the CRM/.test(document.getElementById('billing-done-screen').textContent), null, { timeout: 10000 }).catch(() => {});
  const doneText = await page.locator('#billing-done-screen').textContent();
  assert(doneText.includes('Invoice number sent to the CRM (shows there within 15 minutes).') && !/Order Log/.test(doneText), '5 the Done screen says the invoice number was sent to the CRM (and never mentions the Order Log)');
  await page.click('#billing-done-screen [data-act="next"]');
  await page.waitForSelector('#billing-screen:not([hidden])');
  await page.waitForFunction(() => !/Loading/.test(document.getElementById('billing-customers').textContent));
  await waitReady(page, 9902);
  const t9901 = vlRow(page, 9901);
  assert(!(await rowReady(page, 9901)) && (await t9901.count() === 0 || (/already on invoice 3704/.test(await t9901.textContent()) && await t9901.locator('button.billing-job-link').count() === 0)), `5 Order 9901 can no longer be billed (${await t9901.count() ? 'row reads: ' + (await t9901.textContent()).trim().replace(/\s+/g, ' ') : 'row gone'})`);

  // ── 6. Cancel path with 9902 ──
  const callsBefore = await page.evaluate(() => window.__vl.setInvoice.length);
  await openInvoiceFor(page, 9902, '3705');
  await downloadCsv(page);
  await page.waitForSelector('#invoice-cancel-btn:not([disabled])');
  dialogs = [];
  await page.click('#invoice-cancel-btn');
  await page.waitForSelector('#billing-screen:not([hidden])');
  await waitReady(page, 9902);
  const c6 = await page.evaluate(() => ({ n: window.__vl.setInvoice.length, s: InvoiceStore.get(3705) && InvoiceStore.get(3705).status }));
  assert(dialogs.some(d => /^confirm:Cancel invoice 3705/.test(d)) && c6.s === 'cancelled', `6 Cancel: invoice 3705 is cancelled (${c6.s})`);
  assert(c6.n === callsBefore, '6 Cancel: vanlabSetInvoice was NOT called again');
  assert(await rowReady(page, 9902) && await rowMoney(page, 9902) === T.o9902, `6 Order 9902 shows as ready again at ${T.o9902}`);
  await page.close();

  // ── 7. Collin: nothing VanLab-shaped ──
  page = await fresh();
  await page.setInputFiles('#file-input', FILE_9903);
  await page.waitForSelector('#projects-screen:not([hidden])'); await page.waitForTimeout(300);
  assert(await page.isHidden('#billing-btn') && await page.isHidden('#settings-btn') && await page.isHidden('#billing-screen'), '7 Collin: no Billing button, no Settings button, no Billing screen');
  assert(await page.locator('section[data-vanlab]').count() === 0, '7 Collin: no VanLab card anywhere in the page');
  await page.close();

  // ── 8. No uncaught page errors anywhere ──
  assert(pageErrors.length === 0, '8 no uncaught page errors (' + pageErrors.length + ')');
}

try {
  await main();
} catch (e) {
  console.log('FAIL: script error: ' + ((e && e.stack) || e));
  failed = true;
} finally {
  try { if (browser) await browser.close(); } catch (e) { console.log('WARN: browser close: ' + e.message); }
  try { server.closeAllConnections?.(); if (server.listening) await new Promise(r => server.close(r)); } catch (e) { console.log('WARN: server close: ' + e.message); }
  try { rmSync(dst, { recursive: true, force: true }); } catch (e) { console.log('WARN: could not remove temp dir ' + dst + ': ' + e.message); }
  console.log(failed ? 'SUITE: FAIL' : 'SUITE: PASS');
  process.exit(failed ? 1 : 0);
}
