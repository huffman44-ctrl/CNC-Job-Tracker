import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

function load() {
  const ctx = { console, setTimeout, clearTimeout, TextEncoder, TextDecoder, Uint8Array };
  ctx.self = ctx; ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('js/vendor/pdf-lib.min.js'), ctx);
  vm.runInContext(read('js/vendor/qrcode-generator.js'), ctx);
  vm.runInContext(read('js/assembly-levels.js'), ctx);
  vm.runInContext(read('js/packing-pdf.js')
    + '\nthis.PackingPdf = PackingPdf; this.PDFLibRef = PDFLib;', ctx);
  return ctx;
}

async function makeTemplate(ctx, pages) {
  const doc = await ctx.PDFLibRef.PDFDocument.create();
  // pdf-lib's addPage type-checks its dimensions arg against the vm
  // context's own Array constructor (identity, not Array.isArray), so the
  // array literal has to be built inside that same realm or the check
  // fails cross-realm with a confusing "type NaN" TypeError.
  const letterSize = vm.runInContext('[612, 792]', ctx);
  for (let i = 0; i < pages; i++) doc.addPage(letterSize);
  return doc.save({ useObjectStreams: false });
}

const ORDER = { orderNum: '1204', customer: 'Jane Sample', assembly: '21-08' };

test('stampText joins order, customer, assembly with pipes', () => {
  assert.equal(load().PackingPdf.stampText(ORDER),
    '1204  |  Jane Sample  |  Assembly 21-08');
});

test('stampText drops missing parts instead of printing blanks', () => {
  assert.equal(load().PackingPdf.stampText({ orderNum: '1204', customer: '', assembly: '' }),
    '1204');
});

test('optionsText decodes a known level', () => {
  assert.equal(load().PackingPdf.optionsText(ORDER),
    'Panelling: YES    Sink: no    Hex Flooring: no    Wiring: YES');
});

test('optionsText warns when the assembly cannot be decoded', () => {
  assert.equal(load().PackingPdf.optionsText({ orderNum: '1204', customer: 'x', assembly: '3806' }),
    '! Options not specified - check the order sheet');
});

test('stampPdf keeps every page and returns a real PDF', async () => {
  const ctx = load();
  const template = await makeTemplate(ctx, 3);
  const out = await ctx.PackingPdf.stampPdf(template, ORDER);
  assert.equal(new TextDecoder().decode(out.slice(0, 5)), '%PDF-');
  // 3 pages in -> 3 pages out (band is an overlay, not a new page)
  assert.equal(new TextDecoder().decode(out).match(/\/Type\s*\/Page[^s]/g).length, 3);
  // The stamped file must be bigger: band rectangle + two text runs + fonts.
  assert.ok(out.length > template.length);
});

test('stampPdf tolerates an order with only a number (manual fallback path)', async () => {
  const ctx = load();
  const template = await makeTemplate(ctx, 1);
  const out = await ctx.PackingPdf.stampPdf(template, { orderNum: '', customer: '', assembly: '' });
  assert.equal(new TextDecoder().decode(out.slice(0, 5)), '%PDF-');
});

// ── QR codes for the manuals (2026-11-18) ──

const KIT = { kind: 'kit', caption: 'Scan for your install instructions', url: 'https://wearevanlab.com/instructions/sprinter-144' };
const WIRING = { kind: 'wiring', caption: 'Scan for the wiring manual', url: 'https://wearevanlab.com/instructions/wiring' };

async function makeSized(ctx, w, h) {
  const doc = await ctx.PDFLibRef.PDFDocument.create();
  doc.addPage(vm.runInContext(`[${w}, ${h}]`, ctx));
  return doc.save({ useObjectStreams: false });
}

test('qrLayout keeps every QR and caption on the page, without overlaps (landscape + SUV portrait)', () => {
  const { PackingPdf } = load();
  for (const [w, h] of [[842, 595], [612, 792]]) {
    for (const n of [1, 2]) {
      const boxes = JSON.parse(JSON.stringify(PackingPdf.qrLayout(w, h, n)));
      assert.equal(boxes.length, n);
      for (const b of boxes) {
        assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.size <= w && b.y + b.size <= h, `QR off page ${w}x${h}`);
        assert.ok(b.size >= 60, 'QR too small to scan reliably off paper');
      }
      if (n === 2) {
        const [a, c] = boxes;
        const apart = a.x + a.size <= c.x || c.x + c.size <= a.x || a.y + a.size <= c.y || c.y + c.size <= a.y;
        assert.ok(apart, 'QRs overlap');
      }
    }
  }
});

test('qrLayout stays in the free corner (bottom-right; below the parts table on landscape)', () => {
  const { PackingPdf } = load();
  for (const b of JSON.parse(JSON.stringify(PackingPdf.qrLayout(842, 595, 2)))) {
    assert.ok(b.y + b.size <= 110, 'landscape QR rises into the parts table (Native kit 1x3 table ends ~113pt up)');
    assert.ok(b.x >= 480, 'landscape QR runs into the Signed line');
  }
  for (const b of JSON.parse(JSON.stringify(PackingPdf.qrLayout(612, 792, 2)))) {
    assert.ok(b.x >= 460, 'portrait QR runs into the SUV table');
    assert.ok(b.y + b.size <= 525, 'portrait QR runs into the logo');
    assert.ok(b.y >= 120, 'portrait QR sits on the Packed and Signed area');
  }
});

test('stampPdf with links adds the QRs and still keeps every page', async () => {
  const ctx = load();
  const template = await makeTemplate(ctx, 2);
  const plainOut = await ctx.PackingPdf.stampPdf(template, ORDER);
  const withQr = await ctx.PackingPdf.stampPdf(template, ORDER, [KIT, WIRING]);
  assert.equal(new TextDecoder().decode(withQr).match(/\/Type\s*\/Page[^s]/g).length, 2);
  assert.ok(withQr.length > plainOut.length + 1000, 'QR modules should add real content');
});

test('stampPdf with no links prints exactly what it did before', async () => {
  const ctx = load();
  const template = await makeTemplate(ctx, 1);
  const a = await ctx.PackingPdf.stampPdf(template, ORDER);
  const b = await ctx.PackingPdf.stampPdf(template, ORDER, []);
  assert.equal(a.length, b.length);
});

test('stampPdf handles the portrait SUV template size', async () => {
  const ctx = load();
  const out = await ctx.PackingPdf.stampPdf(await makeSized(ctx, 612, 792), ORDER, [KIT, WIRING]);
  assert.equal(new TextDecoder().decode(out.slice(0, 5)), '%PDF-');
});

// ── three QRs: kit + wiring + installer issue (ticket 05) ──

const ISSUE = { kind: 'issue', caption: 'Installers: report a kit issue', url: 'https://wearevanlab.com/kit-issue?order=9101' };

test('qrLayout with 3 QRs keeps every QR and its caption slot on the page and apart (landscape + portrait)', () => {
  const { PackingPdf } = load();
  for (const [w, h] of [[792, 612], [842, 595], [612, 792]]) {
    const boxes = JSON.parse(JSON.stringify(PackingPdf.qrLayout(w, h, 3)));
    assert.equal(boxes.length, 3);
    // The area each QR owns: its square plus its caption/URL lines.
    const areas = boxes.map((b) => b.portrait
      ? { x0: b.x, x1: b.x + b.size + 9 + 9 + 8, y0: b.slotStart, y1: b.slotStart + b.slotSize }
      : { x0: b.slotStart, x1: b.slotStart + b.slotSize, y0: b.y - 9 - 9 - 2, y1: b.y + b.size });
    areas.forEach((a, i) => {
      assert.ok(a.x0 >= 0 && a.y0 >= 0 && a.x1 <= w && a.y1 <= h, `area ${i} off page ${w}x${h}`);
      assert.ok(boxes[i].size >= 60);
    });
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      const a = areas[i], c = areas[j];
      assert.ok(a.x1 <= c.x0 || c.x1 <= a.x0 || a.y1 <= c.y0 || c.y1 <= a.y0, `areas ${i},${j} overlap ${w}x${h}`);
    }
    if (w > h) {
      // landscape: side by side, kit leftmost, staying in the bottom-right corner
      assert.ok(boxes[0].x < boxes[1].x && boxes[1].x < boxes[2].x);
      for (const b of boxes) assert.ok(b.y + b.size <= 110, 'rises into the parts table');
    } else {
      // portrait: stacked along the right edge, below the logo (y 525) and above the Packed and Signed label (y 130)
      for (const b of boxes) assert.ok(b.y >= 130 && b.y + b.size <= 525, 'portrait QR outside its zone (the "Packed and Signed" label tops out ~127pt up)');
    }
  }
});

test('stampPdf with three links still returns a PDF (landscape and portrait)', async () => {
  const ctx = load();
  for (const [w, h] of [[792, 612], [612, 792]]) {
    const out = await ctx.PackingPdf.stampPdf(await makeSized(ctx, w, h), ORDER, [KIT, WIRING, ISSUE]);
    assert.equal(new TextDecoder().decode(out.slice(0, 5)), '%PDF-');
  }
});

test('a link whose QR cannot be made still returns a PDF (never stops the packing list)', async () => {
  const ctx = load();
  const bad = { kind: 'issue', caption: 'x', url: 'x'.repeat(5000) };
  const out = await ctx.PackingPdf.stampPdf(await makeSized(ctx, 792, 612), ORDER, [KIT, bad]);
  assert.equal(new TextDecoder().decode(out.slice(0, 5)), '%PDF-');
});

test('stampPdf reports whether the QRs were drawn, so the status never claims a QR that failed', async () => {
  const ctx = load();
  const ok = {};
  await ctx.PackingPdf.stampPdf(await makeSized(ctx, 792, 612), ORDER, [KIT, ISSUE], ok);
  assert.equal(ok.qrsDrawn, true);
  const failed = {};
  const bad = { kind: 'issue', caption: 'x', url: 'x'.repeat(5000) };
  await ctx.PackingPdf.stampPdf(await makeSized(ctx, 792, 612), ORDER, [KIT, bad], failed);
  assert.equal(failed.qrsDrawn, false);
  const none = {};
  await ctx.PackingPdf.stampPdf(await makeSized(ctx, 792, 612), ORDER, [], none);
  assert.equal(none.qrsDrawn, false);
});
