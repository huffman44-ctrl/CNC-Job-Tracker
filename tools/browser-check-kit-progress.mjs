// tools/browser-check-kit-progress.mjs — Kit progress card (spec .scratch/kit-progress, tickets 01-03; install orders 2026-12-08),
// against a PASTE-mode copy (Firebase AND endpoint disabled), never the real config. Run from the repo root:
//   node tools/browser-check-kit-progress.mjs [screenshotDir]
// Prints PASS:/FAIL: lines and SUITE: PASS|FAIL; exits 1 on any FAIL or thrown error.
import { createRequire } from 'node:module';
import { mkdtempSync, cpSync, writeFileSync, rmSync, readdirSync, readFileSync, statSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const require = createRequire('C:/Users/Golden Boys/Documents/Agemtic Workflows/HQ/package.json');
const { chromium } = require('playwright');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.argv[2] || '';
let BASE = '';
let failed = false;
const assert = (c, m) => { console.log((c ? 'PASS: ' : 'FAIL: ') + m); if (!c) failed = true; };

const dst = mkdtempSync(join(tmpdir(), 'cnc-kit-'));
for (const f of ['index.html', 'css', 'js', 'assets', 'package.json']) cpSync(join(ROOT, f), join(dst, f), { recursive: true });
const sample = readdirSync(ROOT).find(f => /^260520_.*\.html$/.test(f));   // its file name carries "Order_1195" -> a VanLab job
cpSync(join(ROOT, sample), join(dst, sample));
const sample2 = sample.replace(/Sheet 9\.html$/, 'Sheet 10.html');         // a second sheet of the same job
cpSync(join(ROOT, sample), join(dst, sample2));
const sampleB = 'Fake_Van_Order_1196_Sheet 1.html';                        // a second VanLab job (order 1196), for the job-switch check
writeFileSync(join(dst, sampleB), readFileSync(join(ROOT, sample), 'utf8').replace(/(<div id="jobtitle">)[^<]*(<\/div>)/, '$1Fake_Van_Order_1196$2'));
const sampleOther = 'Other_Job_Sheet 1.html';                              // no order number -> a plain job
writeFileSync(join(dst, sampleOther), readFileSync(join(ROOT, sample), 'utf8').replace(/(<div id="jobtitle">)[^<]*(<\/div>)/, '$1Fake_Other_Job_0001$2'));
// PASTE mode: BOTH configs are overwritten in the COPY, fully written before the server listens.
writeFileSync(join(dst, 'js/firebase-config.js'), "const FIREBASE_CONFIG = { apiKey: 'x', authDomain: 'x', projectId: 'PASTE_DISABLED', appId: 'x' };\n");
writeFileSync(join(dst, 'js/endpoint-config.js'), "const ENDPOINT_CONFIG = { url: 'PASTE_URL', token: 'x' };\n");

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

let browser;
async function main() {
  await new Promise((ok, bad) => { server.once('error', bad); server.listen(0, '127.0.0.1', ok); });
  BASE = `http://127.0.0.1:${server.address().port}/`;
  console.log('serving the temp copy at ' + BASE);
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });

  browser = await chromium.launch();
  async function fresh(files) {
    const page = await browser.newPage();
    page.on('dialog', d => d.accept());
    page.on('pageerror', e => { console.log('FAIL: uncaught page error: ' + e.message); failed = true; });
    await page.addInitScript(() => { window.print = () => {}; });
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#upload-screen:not([hidden])', { timeout: 10000 });
    await page.setInputFiles('#file-input', files.map(f => join(dst, f)));
    await page.waitForSelector('#projects-screen:not([hidden])');
    await page.waitForTimeout(300);
    await page.click('.project-card');
    await page.waitForSelector('#content-screen:not([hidden])');
    return page;
  }
  const rows = (page) => page.$$eval('#kit-card-list .kit-row', rs => rs.map(r => ({
    key: r.dataset.step, title: r.querySelector('.kit-step-title').textContent, note: r.querySelector('.kit-step-note').textContent,
    done: r.classList.contains('kit-row--done'), isButton: !!r.querySelector('.kit-row-btn'), hasUndo: !!r.querySelector('.kit-undo'),
  })));
  const rowOf = async (page, key) => (await rows(page)).find(r => r.key === key);

  // The job doc as the no-database store holds it (read through the real listener path).
  const jobDoc = (page) => page.evaluate(() => { let d; const off = Storage.onJobDocChange(Keys.job(currentProject), x => { d = x; }); off(); return d; });

  // ── A plain job: no card ──
  let page = await fresh([sampleOther]);
  assert(await page.isHidden('#kit-card'), 'plain job (no order number): no Kit progress card');
  await page.close();

  // ── A VanLab job with two sheets ──
  page = await fresh([sample, sample2]);
  assert(await page.isVisible('#vanlab-panel'), 'VanLab job: the print bar shows by itself');
  assert(await page.isVisible('#kit-card'), 'VanLab job: the Kit progress card shows');
  assert(await page.evaluate(() => document.getElementById('vanlab-panel').nextElementSibling.id === 'kit-card'), 'card sits directly under the print bar');
  assert((await page.textContent('.kit-card-title')).trim() === 'Kit progress', 'card header says Kit progress');
  assert((await page.textContent('#kit-card-count')).trim() === '0 of 5 done', 'header counts 0 of 5 done');
  assert((await page.textContent('.kit-card-foot')).trim() === 'Shows in the CRM order within 15 minutes.', 'footer line present');
  const r0 = await rows(page);
  assert(JSON.stringify(r0.map(r => r.title)) === JSON.stringify(['Cut the kit', 'Cut the crate', 'Build the crate', 'Pack the kit', 'Pack the hardware']), 'five rows in order');
  assert(r0[0].note === '0 of 2 sheets Complete' && !r0[0].isButton && !r0[0].done, 'Cut the kit: not a button, "0 of 2 sheets Complete"');
  assert(await page.$eval('.kit-row--auto .kit-box', b => getComputedStyle(b).borderStyle === 'dashed'), 'Cut the kit: dashed box');
  assert(r0.slice(1).every(r => r.isButton && r.note === 'Tap when done' && !r.hasUndo), 'hand steps: one button each, "Tap when done", no Undo');
  assert(await page.$$eval('.kit-row-btn', bs => bs.every(b => b.getBoundingClientRect().height >= 64)), 'each hand row is at least 64px tall');
  assert(await page.$eval('.kit-row-btn .kit-box', b => Math.round(b.getBoundingClientRect().width) === 48 && Math.round(b.getBoundingClientRect().height) === 48), 'box is 48px');

  // tick
  await page.click('.kit-row-btn[data-step="buildCrate"]');
  const t = await rowOf(page, 'buildCrate');
  assert(t.done && /^Someone, \d{1,2}:\d{2} (AM|PM)$/.test(t.note) && t.hasUndo, 'tick: "<who>, h:mm AM/PM" and an Undo button: ' + t.note);
  assert((await page.textContent('#kit-card-count')).trim() === '1 of 5 done', 'header counts 1 of 5 done');
  const saved = await jobDoc(page);
  assert(saved && saved.kitProgress && saved.kitProgress.orderNum === '1195' && saved.kitProgress.buildCrate && Number.isFinite(saved.kitProgress.buildCrate.at) && saved.kitProgress.buildCrate.by === 'Someone', 'tick saved through Storage on the job doc with orderNum, at, by: ' + JSON.stringify(saved && saved.kitProgress));
  assert(!('cutKit' in saved.kitProgress), 'no cutKit copy while sheets are not all Complete');
  await page.click('.kit-row-btn[data-step="cutCrate"]');
  await page.click('.kit-undo[data-step="cutCrate"]');
  assert(!('cutCrate' in (await jobDoc(page)).kitProgress) && 'buildCrate' in (await jobDoc(page)).kitProgress, 'Undo removes only that step from the job doc');
  await page.evaluate(() => rerenderCurrent && rerenderCurrent());
  assert((await rowOf(page, 'buildCrate')).done, 'tick survives a re-render');
  assert(await page.$eval('.kit-undo', b => b.getBoundingClientRect().height >= 48), 'Undo is at least 48px tall');
  const before = t.note;
  await page.click('.kit-row-btn[data-step="buildCrate"]');
  assert((await rowOf(page, 'buildCrate')).note === before && (await rowOf(page, 'buildCrate')).hasUndo, 'tapping a ticked row does nothing');
  assert((await rowOf(page, 'cutCrate')).note === 'Tap when done', 'other rows untouched');
  // undo
  await page.click('.kit-undo[data-step="buildCrate"]');
  const u = await rowOf(page, 'buildCrate');
  assert(!u.done && u.note === 'Tap when done' && !u.hasUndo, 'Undo clears the tick');
  assert((await page.textContent('#kit-card-count')).trim() === '0 of 5 done', 'header back to 0 of 5');
  assert(!('buildCrate' in (await jobDoc(page)).kitProgress), 'Undo cleared it from the job doc');
  // a refused save shows a short error and no tick
  await page.evaluate(() => { window.__realSet = Storage.setKitStep; Storage.setKitStep = () => Promise.reject(new Error('permission denied')); });
  await page.click('.kit-row-btn[data-step="packKit"]');
  await page.waitForTimeout(100);
  assert(!(await rowOf(page, 'packKit')).done, 'failed save: the row is not ticked');
  assert(await page.isVisible('#kit-card-error') && /permission denied/.test(await page.textContent('#kit-card-error')), 'failed save: short error shown');
  await page.evaluate(() => { Storage.setKitStep = window.__realSet; });
  await page.click('.kit-row-btn[data-step="packKit"]');
  assert(await page.isHidden('#kit-card-error') && (await rowOf(page, 'packKit')).done, 'next tap clears the error and saves');
  await page.click('.kit-undo[data-step="packKit"]');

  // Cut the kit ticks itself: complete both sheets through the real buttons
  async function markFirstSheetComplete() {
    // select a sheet that is not Complete yet (the nav marks finished rows is-complete)
    await page.click('.sheet-nav-row:not(.is-complete)');
    // "Mark In Progress" then "Mark Complete" then the modal's confirm
    await page.click('#sheet-detail >> text=Mark In Progress');
    await page.click('#sheet-detail >> text=Mark Complete');
    await page.click('#modal-confirm');
    await page.waitForTimeout(150);
  }
  await markFirstSheetComplete();
  assert((await rowOf(page, 'cutKit')).note === '1 of 2 sheets Complete' && !(await rowOf(page, 'cutKit')).done, 'one sheet Complete: "1 of 2 sheets Complete", not ticked yet');
  await markFirstSheetComplete();
  const ck = await rowOf(page, 'cutKit');
  assert(ck.done && /^All 2 sheets Complete · last one .+, \d{1,2}:\d{2} (AM|PM)$/.test(ck.note) && !ck.isButton && !ck.hasUndo, 'last sheet Complete ticks "Cut the kit" live: ' + ck.note);
  assert((await page.textContent('#kit-card-count')).trim() === '1 of 5 done', 'header counts the derived step');
  const copy = (await jobDoc(page)).kitProgress.cutKit;
  assert(copy && copy.auto === true && Number.isFinite(copy.at) && typeof copy.by === 'string' && copy.by.length > 0, 'cutKit copy written to the job doc when the last sheet is Complete: ' + JSON.stringify(copy));
  assert(JSON.stringify((await rowOf(page, 'cutKit')).note).includes(copy.by), 'card still shows the derived state');

  // all five -> green line
  assert(await page.isHidden('#kit-card-ready'), 'no ready line until all five are done');
  for (const k of ['cutCrate', 'buildCrate', 'packKit', 'packHardware']) await page.click(`.kit-row-btn[data-step="${k}"]`);
  assert((await page.textContent('#kit-card-count')).trim() === '5 of 5 done', 'header counts 5 of 5 done');
  assert(await page.isVisible('#kit-card-ready') && (await page.textContent('#kit-card-ready')).trim() === 'Kit is packed and ready to go.', 'all five: green "Kit is packed and ready to go."');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'kit-card-all-done.png') });
  await page.click('.kit-undo[data-step="packHardware"]');
  await page.click('.kit-undo[data-step="packKit"]');

  // moving a sheet back off Complete un-ticks the derived step
  await page.click('.sheet-nav-row.selected');
  await page.click('#sheet-detail >> text=Clear Record');
  await page.click('#clear-confirm');
  await page.waitForTimeout(150);
  const back = await rowOf(page, 'cutKit');
  assert(!back.done && back.note === '1 of 2 sheets Complete', 'clearing a sheet un-ticks "Cut the kit": ' + back.note);
  assert(!('cutKit' in (await jobDoc(page)).kitProgress), 'cutKit copy removed from the job doc when a sheet moves back');

  // desktop screenshot (with a couple of ticks so both looks show)
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.waitForTimeout(150);
  if (SHOTS) await page.locator('#kit-card').screenshot({ path: join(SHOTS, 'kit-card-desktop.png') });
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'kit-card-desktop-full.png') });

  // dark mode renders
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  assert(await page.evaluate(() => { const c = getComputedStyle(document.querySelector('.kit-row-btn')); return c.backgroundColor !== 'rgb(255, 255, 255)'; }), 'dark mode: rows are not white');
  if (SHOTS) await page.locator('#kit-card').screenshot({ path: join(SHOTS, 'kit-card-dark.png') });
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));

  // phone width
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= 390), '390px wide: no sideways scroll');
  assert(await page.evaluate(() => [...document.querySelectorAll('#kit-card button')].every(e => e.getBoundingClientRect().right <= 390)), '390px wide: every card control fits on screen');
  if (SHOTS) await page.locator('#kit-card').screenshot({ path: join(SHOTS, 'kit-card-phone.png') });
  await page.setViewportSize({ width: 1100, height: 900 });

  // hidden when the job is closed, back when it reopens
  await page.click('#back-to-projects-btn');
  await page.waitForSelector('#projects-screen:not([hidden])');
  assert(await page.isHidden('#kit-card'), 'card hidden after leaving the job');
  await page.click('.project-card');
  await page.waitForSelector('#content-screen:not([hidden])');
  assert(await page.isVisible('#kit-card'), 'card back when the VanLab job opens again');
  assert((await rowOf(page, 'cutCrate')).done && (await rowOf(page, 'buildCrate')).done && !(await rowOf(page, 'packKit')).done && (await page.textContent('#kit-card-count')).trim() === '2 of 5 done', 'reopened job: saved ticks come back from the job doc (2 of 5)');
  await page.close();

  // ── Kits to pack (ticket 03): reach a kit after its job is exported. No Features stub = an operator (Collin) ──
  page = await fresh([sample, sample2]);
  assert(await page.evaluate(() => !Features.on('jobCard')), 'kits: signed-in as an operator (the owners-only switch is off)');
  await page.click('#back-to-projects-btn');
  await page.waitForSelector('#projects-screen:not([hidden])');
  assert(await page.isHidden('#kits-btn'), 'kits: no kit ticks yet, so no "Kits to pack" button');
  await page.click('.project-card');
  await page.waitForSelector('#content-screen:not([hidden])');
  for (const k of ['cutCrate', 'buildCrate', 'packKit']) await page.click(`.kit-row-btn[data-step="${k}"]`);
  await page.click('#back-to-projects-btn');
  await page.waitForSelector('#projects-screen:not([hidden])');
  assert(await page.isVisible('#kits-btn') && (await page.textContent('#kits-btn')).trim() === 'Kits to pack (1)', 'kits: 3 of 5 on the board shows "Kits to pack (1)"');
  // export the job: it leaves the board but stays on the list
  await page.click('.project-card');
  await page.waitForSelector('#content-screen:not([hidden])');
  const dl = page.waitForEvent('download');
  await page.click('#export-btn');
  await page.waitForSelector('#customer-picker-overlay:not(.hidden)');
  await page.selectOption('#customer-picker-select', '__other__');
  await page.fill('#customer-picker-other', 'Fake Kit Customer');
  await page.click('#customer-picker-confirm');
  await dl;
  await page.waitForSelector('#projects-screen:not([hidden])');
  assert(await page.evaluate(() => sheets.length === 0), 'kits: the exported job left the board');
  assert(await page.isVisible('#kits-btn') && (await page.textContent('#kits-btn')).trim() === 'Kits to pack (1)', 'kits: the exported job is still listed');
  await page.click('#kits-btn');
  const kitRows = await page.$$eval('#kits-list .kits-row', rs => rs.map(r => r.textContent.trim()));
  assert(kitRows.length === 1 && /^Order 1195 · .+3 of 5$/.test(kitRows[0]), 'kits: one row, "Order 1195 · <job> 3 of 5": ' + kitRows[0]);
  assert(await page.$eval('.kits-row', r => r.getBoundingClientRect().height >= 56), 'kits: row is a big tap target');
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= 390 && [...document.querySelectorAll('.kits-row')].every(e => e.getBoundingClientRect().right <= 390)), 'kits: 390px wide, the list fits');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'kits-to-pack-phone.png') });
  await page.setViewportSize({ width: 1100, height: 900 });
  // open it as an operator
  await page.click('.kits-row');
  await page.waitForSelector('#content-screen:not([hidden])');
  assert(await page.isVisible('#kit-card') && await page.isVisible('#vanlab-panel'), 'kits: opened from the list, the print bar and Kit progress card show');
  assert((await page.textContent('#kit-card-count')).trim() === '3 of 5 done', 'kits: the three saved ticks come back (3 of 5)');
  assert(await page.evaluate(() => viewingFinished && viewingKit && getDisplaySheets().length === 2), 'kits: read-only kit view with the job\'s two sheets');
  assert(await page.isHidden('#export-btn'), 'kits: Export is hidden in the kit view (finished sheets stay read-only)');
  await page.evaluate(() => applyFeatureNav());
  assert(await page.isVisible('#content-screen') && await page.evaluate(() => viewingKit), 'kits: the owners-only gate does not throw an operator out of a kit');
  await page.click('.kit-row-btn[data-step="packHardware"]');
  assert((await rowOf(page, 'packHardware')).done, 'kits: a tick in the kit view saves');
  assert(!('cutKit' in (await jobDoc(page)).kitProgress), 'kits: no cutKit copy while the kit\'s sheets are not all Complete');
  await page.click('#back-to-projects-btn');
  await page.waitForSelector('#projects-screen:not([hidden])');
  assert(await page.evaluate(() => !viewingKit && !viewingFinished), 'kits: Back clears the kit view');
  assert((await page.textContent('#kits-btn')).trim() === 'Kits to pack (1)', 'kits: four hand steps but no cutKit copy yet, still listed');
  // The sheets were cut but the copy never got written before export (old cached app, failed write):
  // reopening the kit writes the missing copy, so the kit can leave the list.
  await page.evaluate(async () => {
    const list = await Storage.loadJobSheets(kitJobDocs[0].jobName);
    for (const s of list) await Storage.set(s.fileKey, 'sheet', { status: 'complete', completedAt: new Date().toISOString(), operator: 'Collin', notes: '' });
  });
  await page.click('#kits-btn');
  await page.click('.kits-row');
  await page.waitForSelector('#content-screen:not([hidden])');
  await page.waitForTimeout(100);
  const viewCopy = (await jobDoc(page)).kitProgress.cutKit;
  assert(viewCopy && viewCopy.auto === true && viewCopy.by === 'Collin', 'kits: the kit view writes a missing cutKit copy once every sheet is Complete');
  assert((await page.textContent('#kit-card-count')).trim() === '5 of 5 done', 'kits: the card reads 5 of 5');
  await page.click('#back-to-projects-btn');
  await page.waitForSelector('#projects-screen:not([hidden])');
  await page.waitForTimeout(100);
  assert(await page.isHidden('#kits-btn') && await page.isHidden('#kits-panel'), 'kits: at 5 of 5 the job leaves the list and the button hides');
  await page.close();

  // ── Install orders (2026-12-08): the order lookup says install -> no crate steps; ship keeps all five ──
  // The lookup is stubbed in the page (PASTE copy: the real one answers null); fake order data only.
  async function freshWithOrder(files, delivery) {
    const p = await browser.newPage();
    p.on('dialog', d => d.accept());
    p.on('pageerror', e => { console.log('FAIL: uncaught page error: ' + e.message); failed = true; });
    await p.goto(BASE, { waitUntil: 'domcontentloaded' });
    await p.waitForSelector('#upload-screen:not([hidden])', { timeout: 10000 });
    await p.evaluate((dl) => {
      window.__delivery = dl;
      Auth.getIdToken = async () => 't';
      Endpoint.lookupOrder = async (orderNum) => {
        if (window.__slowLookup) await new Promise(r => setTimeout(r, 400));
        const o = { orderNum, customer: 'Fake Kit Customer', vanRaw: '39: Ford Transit 148"', vanKey: '39', assembly: '3806' };
        const dl = (window.__deliveryBy && orderNum in window.__deliveryBy) ? window.__deliveryBy[orderNum] : window.__delivery;
        if (dl !== 'omit') o.delivery = dl;   // 'omit' = an Apps Script from before this change
        return o;
      };
    }, delivery);
    await p.setInputFiles('#file-input', files.map(f => join(dst, f)));
    await p.waitForSelector('#projects-screen:not([hidden])');
    await p.waitForTimeout(300);
    await p.click('.project-card');
    await p.waitForSelector('#content-screen:not([hidden])');
    await p.waitForTimeout(150);
    return p;
  }
  const reopen = async (p) => {
    if (await p.isVisible('#back-to-projects-btn')) await p.click('#back-to-projects-btn');
    await p.waitForSelector('#projects-screen:not([hidden])');
    await p.click('.project-card');
    await p.waitForSelector('#content-screen:not([hidden])');
    await p.waitForTimeout(150);
  };

  page = await freshWithOrder([sample, sample2], 'install');
  const ir = await rows(page);
  assert(JSON.stringify(ir.map(r => r.key)) === JSON.stringify(['cutKit', 'packKit', 'packHardware']), 'install: three rows, no crate steps: ' + ir.map(r => r.key).join(','));
  assert((await page.textContent('#kit-card-count')).trim() === '0 of 3 done · install, no crate', 'install: header "0 of 3 done · install, no crate"');
  const ikp = (await jobDoc(page)).kitProgress;
  assert(ikp && ikp.noCrate === true && !('orderNum' in ikp), 'install: noCrate mark saved on the job doc, without orderNum: ' + JSON.stringify(ikp));
  await page.click('#back-to-projects-btn');
  await page.waitForSelector('#projects-screen:not([hidden])');
  assert(await page.isHidden('#kits-btn'), 'install: the mark alone does not put the job on Kits to pack');
  await page.click('.project-card');
  await page.waitForSelector('#content-screen:not([hidden])');
  await page.click('.kit-row-btn[data-step="packKit"]');
  await page.click('#back-to-projects-btn');
  await page.waitForSelector('#projects-screen:not([hidden])');
  await page.click('#kits-btn');
  const ik = await page.$$eval('#kits-list .kits-row', rs => rs.map(r => r.textContent.trim()));
  assert(ik.length === 1 && /1 of 3$/.test(ik[0]), 'install: Kits to pack counts to 3: ' + ik[0]);
  await page.click('.kits-row');
  await page.waitForSelector('#content-screen:not([hidden])');
  await page.click('#back-to-projects-btn');
  await page.waitForSelector('#projects-screen:not([hidden])');
  await page.click('.project-card');
  await page.waitForSelector('#content-screen:not([hidden])');
  await page.evaluate(async () => { for (const s of getDisplaySheets()) await Storage.set(s.fileKey, 'sheet', { status: 'complete', completedAt: new Date().toISOString(), operator: 'Collin', notes: '' }); rerenderCurrent(); });
  await page.click('.kit-row-btn[data-step="packHardware"]');
  await page.waitForTimeout(100);
  assert((await page.textContent('#kit-card-count')).trim() === '3 of 3 done · install, no crate' && await page.isVisible('#kit-card-ready'), 'install: 3 of 3 shows "Kit is packed and ready to go."');
  if (SHOTS) await page.locator('#kit-card').screenshot({ path: join(SHOTS, 'kit-card-install.png') });
  await page.click('#back-to-projects-btn');
  await page.waitForSelector('#projects-screen:not([hidden])');
  await page.waitForTimeout(100);
  assert(await page.isHidden('#kits-btn'), 'install: at 3 of 3 the kit leaves Kits to pack');
  // an older Apps Script (no delivery field): the stored mark still decides
  await page.evaluate(() => { window.__delivery = 'omit'; });
  await reopen(page);
  assert((await rows(page)).length === 3 && (await jobDoc(page)).kitProgress.noCrate === true, 'install, lookup without delivery: stored mark keeps 3 rows and is not cleared');
  // the order changes to ship: the mark is cleared and all five come back
  await page.evaluate(() => { window.__delivery = 'ship'; });
  await reopen(page);
  assert((await rows(page)).length === 5 && !('noCrate' in (await jobDoc(page)).kitProgress), 'install changed to ship: mark cleared, five rows again');
  await page.close();

  // switching from an install job to a ship job: the install's lookup never reaches the ship job (slow lookup)
  page = await freshWithOrder([sample, sample2, sampleB], 'install');
  await page.evaluate(() => { window.__deliveryBy = { '1195': 'install', '1196': 'ship' }; window.__slowLookup = true; });
  const openJob = async (re) => {
    if (await page.isVisible('#back-to-projects-btn')) await page.click('#back-to-projects-btn');
    await page.waitForSelector('#projects-screen:not([hidden])');
    await page.locator('.project-card', { hasText: re }).first().click();
    await page.waitForSelector('#content-screen:not([hidden])');
  };
  await openJob('1195');
  await page.waitForTimeout(600);
  assert((await rows(page)).length === 3, 'switch: install job 1195 shows three rows');
  await openJob('1196');
  await page.waitForTimeout(50);
  const midRows = (await rows(page)).length;
  const bDoc = await jobDoc(page);
  const mid = await page.evaluate(() => currentProject);
  assert(/1196/.test(mid) && midRows === 5 && !(bDoc && bDoc.kitProgress && bDoc.kitProgress.noCrate), 'switch: before its own lookup answers, ship job 1196 shows five rows and gets no mark: ' + mid + ' ' + midRows + ' ' + JSON.stringify(bDoc));
  await page.waitForTimeout(600);
  assert((await rows(page)).length === 5, 'switch: after its lookup, ship job 1196 still shows five rows');
  await page.close();

  for (const dl of ['ship', 'pickup', null]) {
    page = await freshWithOrder([sample, sample2], dl);
    const n = (await rows(page)).length;
    const kp = (await jobDoc(page) || {}).kitProgress || {};
    assert(n === 5 && (await page.textContent('#kit-card-count')).trim() === '0 of 5 done' && !('noCrate' in kp), `${dl === null ? 'blank' : dl} order: all five rows, no mark`);
    if (SHOTS && dl === 'ship') await page.locator('#kit-card').screenshot({ path: join(SHOTS, 'kit-card-ship.png') });
    await page.close();
  }

  await browser.close();
}

let crashed = false;
try { await main(); } catch (e) { crashed = true; console.log('FAIL: threw: ' + (e && e.stack || e)); }
finally {
  try { await browser?.close(); } catch {}
  server.close();
  try { rmSync(dst, { recursive: true, force: true }); } catch {}
}
console.log('SUITE: ' + (failed || crashed ? 'FAIL' : 'PASS'));
process.exit(failed || crashed ? 1 : 0);
