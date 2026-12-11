import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.PathUtils = require('../js/path-utils.js');
globalThis.Pricing = require('../js/pricing.js');
globalThis.InvoiceLines = require('../js/invoice-lines.js');
const VanlabPricing = require('../js/vanlab-pricing.js');
const { InvoiceLines, Pricing } = globalThis;

const prices = () => ({
  rates: { cutPerSheet: 125, cratePlywoodPerSheet: 65, cratePlywoodSheets: 3.5, recamPerHour: 100 },
  vans: {
    '30': { vanKey: '30', vanName: 'Mercedes Sprinter 170 N/S', pricedAs: 'Sprinter 170', hardware: 425.78, laborShip: 325, laborInstall: 240, crateSheets: 3 },
    '15': { vanKey: '15', vanName: 'Transit Pass.', pricedAs: 'Transit Pass', hardware: 352.05, laborShip: 330, laborInstall: 240, crateSheets: 3 },
    '37': { vanKey: '37', vanName: 'Chevy 155', pricedAs: 'Chevy 155', hardware: 300, laborShip: null, laborInstall: null, crateSheets: 3 },
    '38': { vanKey: '38', vanName: 'Test Van B', pricedAs: 'X', hardware: null, laborShip: 300, laborInstall: 200, crateSheets: 3 },
    '39': { vanKey: '39', vanName: 'Test Van C', pricedAs: 'X', hardware: 300, laborShip: 300, laborInstall: 200, crateSheets: null },
  },
});
const order = (o = {}) => ({ prices: prices(), vanKey: '30', orderNum: '1213', kitSheets: 15, delivery: 'ship', hex: false, extras: [], ...o });
const refuses = (input, code, re) => assert.throws(() => VanlabPricing.priceOrder(input), e => {
  assert.equal(e.code, code);
  assert.match(e.message, re);
  return true;
});

test('check figure 1 (QB 3627): Sprinter 170, 15 sheets, ship = 3228.28', () => {
  const r = VanlabPricing.priceOrder(order());
  assert.deepEqual(r.lines.map(l => l.type), ['vanlabKit', 'vanlabCrate', 'vanlabPlywood', 'vanlabHardware', 'vanlabLabor']);
  assert.deepEqual(r.lines.map(l => l.quantity), [15, 3, 3.5, 1, 1]);
  assert.deepEqual(r.lines.map(l => l.rate), [125, 125, 65, 425.78, 325]);
  assert.deepEqual(r.lines.map(l => l.amount), [1875, 375, 227.5, 425.78, 325]);
  assert.equal(r.total, 3228.28);
  r.lines.forEach(l => { assert.equal(l.serviceDate, ''); assert.deepEqual(l.jobKeys, []); });
  assert.equal(r.lines[4].facts.install, false);
});

test('check figure 2: Transit Pass., 11 sheets, install, hex = 1967.05', () => {
  const r = VanlabPricing.priceOrder(order({ vanKey: '15', orderNum: '12014', kitSheets: 11, delivery: 'install', hex: true }));
  assert.deepEqual(r.lines.map(l => l.type), ['vanlabKit', 'vanlabHardware', 'vanlabLabor']);
  assert.deepEqual(r.lines.map(l => l.amount), [1375, 352.05, 240]);
  assert.equal(r.total, 1967.05);
  assert.equal(r.lines[2].facts.install, true);
  assert.equal(r.lines[0].facts.hex, true);
});

test('pickup prices the same as ship', () => {
  assert.deepEqual(VanlabPricing.priceOrder(order({ delivery: 'pickup' })).lines.map(l => l.amount), [1875, 375, 227.5, 425.78, 325]);
});

test('extras follow the standard lines in the order given', () => {
  const r = VanlabPricing.priceOrder(order({ extras: [
    { kind: 'recam', hours: 1.5 },
    { kind: 'recut', sheets: 2 },
    { kind: 'custom', description: ' Cut Folded Steel ', qbItem: 'Labor', quantity: 1, rate: 40 },
  ] }));
  assert.deepEqual(r.lines.slice(5).map(l => l.type), ['vanlabRecam', 'vanlabRecut', 'vanlabCustom']);
  assert.deepEqual(r.lines.slice(5).map(l => l.amount), [150, 250, 40]);
  assert.equal(r.total, Pricing.round2(3228.28 + 150 + 250 + 40));
  const c = r.lines[7].facts;
  assert.equal(c.qbItem, 'Labor');
  assert.equal(c.description.trim(), 'Cut Folded Steel');
});

test('cents: round half up per line; total is the sum of rounded amounts', () => {
  const r = VanlabPricing.priceOrder(order({ extras: [
    { kind: 'custom', description: 'Odd', qbItem: 'Materials', quantity: 1.5, rate: 13.37 },
  ] }));
  assert.equal(r.lines[5].amount, Pricing.round2(1.5 * 13.37));
  assert.equal(r.lines[5].amount, 20.06);
  assert.equal(r.total, Pricing.round2(r.lines.reduce((a, l) => a + l.amount, 0)));
});

test('refusals: unknown van', () => {
  refuses(order({ vanKey: '99' }), 'van-unknown', /Van 99 isn't in the Tracker prices tab\./);
});

test('refusals: van not priced', () => {
  refuses(order({ vanKey: '37' }), 'not-priced', /Van 37 has no labor in your cost sheet\./);
  refuses(order({ vanKey: '37', delivery: 'install' }), 'not-priced', /Van 37 has no labor/);
  refuses(order({ vanKey: '38' }), 'not-priced', /Van 38.*hardware/);
  refuses(order({ vanKey: '39' }), 'not-priced', /Van 39.*crate/);
  // crate sheets are not needed for install
  assert.doesNotThrow(() => VanlabPricing.priceOrder(order({ vanKey: '39', delivery: 'install' })));
});

test('refusals: blank or invalid rate', () => {
  const p = prices(); p.rates.cutPerSheet = null;
  refuses(order({ prices: p }), 'not-priced', /Cutting, per sheet is blank in the Tracker prices tab\./);
  const q = prices(); q.rates.cratePlywoodPerSheet = null;
  refuses(order({ prices: q }), 'not-priced', /Crate plywood, per sheet is blank/);
  const s = prices(); s.rates.cratePlywoodSheets = null;
  refuses(order({ prices: s }), 'not-priced', /Crate plywood sheets per crate is blank/);
  const h = prices(); h.rates.recamPerHour = null;
  refuses(order({ prices: h, extras: [{ kind: 'recam', hours: 1 }] }), 'not-priced', /Re-CAM, per hour is blank/);
  // install does not need plywood rates
  assert.doesNotThrow(() => VanlabPricing.priceOrder(order({ prices: s, delivery: 'install' })));
});

test('refusals: bad input', () => {
  for (const k of [0, -1, 1.5, '3', NaN, undefined]) refuses(order({ kitSheets: k }), 'bad-input', /sheet/i);
  refuses(order({ delivery: 'drone' }), 'bad-input', /delivery/i);
  refuses(order({ extras: [{ kind: 'recam', hours: 0 }] }), 'bad-input', /hours/i);
  refuses(order({ extras: [{ kind: 'recam', hours: 'x' }] }), 'bad-input', /hours/i);
  refuses(order({ extras: [{ kind: 'recut', sheets: -2 }] }), 'bad-input', /sheets/i);
  refuses(order({ extras: [{ kind: 'custom', description: 'A', qbItem: 'Labor', quantity: 0, rate: 5 }] }), 'bad-input', /quantity/i);
  refuses(order({ extras: [{ kind: 'custom', description: '  ', qbItem: 'Labor', quantity: 1, rate: 5 }] }), 'bad-input', /description/i);
  refuses(order({ extras: [{ kind: 'custom', description: 'A', qbItem: 'Bogus', quantity: 1, rate: 5 }] }), 'bad-input', /item/i);
  refuses(order({ extras: [{ kind: 'custom', description: 'A', qbItem: 'Labor', quantity: 1, rate: Infinity }] }), 'bad-input', /rate/i);
  refuses(order({ extras: [{ kind: 'custom', description: 'A', qbItem: 'Labor', quantity: 1, rate: null }] }), 'bad-input', /rate/i);
  refuses(order({ extras: [{ kind: 'weird' }] }), 'bad-input', /extra/i);
});

test('QB_ITEMS and CUSTOMER_NAME', () => {
  assert.deepEqual([...VanlabPricing.QB_ITEMS], ['CNC Router Work', 'Materials', 'Labor', 'Digital Design']);
  assert.equal(VanlabPricing.CUSTOMER_NAME, 'VanLab Holdings');
});

test('words + CSV match QuickBooks 3627', () => {
  const priced = VanlabPricing.priceOrder(order());
  const lines = InvoiceLines.finalize(priced, {});
  assert.deepEqual(lines.map(l => [l.description, l.qbItem, l.taxable]), [
    ['Cut Mercedes Sprinter 170 N/S Kit - Order 1213', 'CNC Router Work', 'N'],
    ['Cut Mercedes Sprinter 170 N/S Crate', 'CNC Router Work', 'N'],
    ['Plywood For Crate', 'Materials', 'N'],
    ['Hardware = Screws, Hinges, Battens, Etc', 'Materials', 'N'],
    ['Sanding, Packaging, Crate build, Crate feet', 'Labor', 'N'],
  ]);
  const csv = InvoiceLines.buildQuickBooksCsv({ number: 3627, customerName: VanlabPricing.CUSTOMER_NAME, invoiceDate: '2026-11-28', dueDate: '2026-11-28', lines });
  const rows = csv.split('\r\n');
  assert.equal(rows.length, 6);
  assert.equal(rows[1], '3627,VanLab Holdings,11/28/2026,11/28/2026,CNC Router Work,Cut Mercedes Sprinter 170 N/S Kit - Order 1213,15,125,1875,N,,');
  assert.equal(rows[2], '3627,VanLab Holdings,11/28/2026,11/28/2026,CNC Router Work,Cut Mercedes Sprinter 170 N/S Crate,3,125,375,N,,');
  assert.equal(rows[3], '3627,VanLab Holdings,11/28/2026,11/28/2026,Materials,Plywood For Crate,3.5,65,227.5,N,,');
  assert.match(rows[4], /,Materials,"Hardware = Screws, Hinges, Battens, Etc",1,425\.78,425\.78,N,,$/);
  assert.match(rows[5], /,Labor,"Sanding, Packaging, Crate build, Crate feet",1,325,325,N,,$/);
});

test('words: hex kit, install labor, extras', () => {
  const priced = VanlabPricing.priceOrder(order({ vanKey: '15', orderNum: '12014', kitSheets: 11, delivery: 'install', hex: true, extras: [
    { kind: 'recam', hours: 1 }, { kind: 'recut', sheets: 1 },
    { kind: 'custom', description: ' Cut Folded Steel ', qbItem: 'Digital Design', quantity: 2, rate: 10 },
  ] }));
  const lines = InvoiceLines.finalize(priced, {});
  assert.deepEqual(lines.map(l => [l.description, l.qbItem, l.taxable]), [
    ['Cut Transit Pass. Kit (incl. hex floor) - Order 12014', 'CNC Router Work', 'N'],
    ['Hardware = Screws, Hinges, Battens, Etc', 'Materials', 'N'],
    ['Sanding, Packaging', 'Labor', 'N'],
    ['Re-CAM', 'Digital Design', 'N'],
    ['Recut', 'CNC Router Work', 'N'],
    ['Cut Folded Steel', 'Digital Design', 'N'],
  ]);
});

test('review fix 1: every needed price must be above 0', () => {
  for (const k of ['cutPerSheet', 'cratePlywoodPerSheet', 'cratePlywoodSheets']) {
    const p = prices(); p.rates[k] = 0;
    refuses(order({ prices: p }), 'not-priced', /is blank in the Tracker prices tab/);
  }
  const h = prices(); h.rates.recamPerHour = 0;
  refuses(order({ prices: h, extras: [{ kind: 'recam', hours: 1 }] }), 'not-priced', /Re-CAM, per hour is blank/);
  for (const [key, re, delivery] of [['hardware', /hardware/, 'ship'], ['laborShip', /labor/, 'ship'], ['laborInstall', /labor/, 'install'], ['crateSheets', /crate sheets/, 'ship']]) {
    const p = prices(); p.vans['30'][key] = 0;
    refuses(order({ prices: p, delivery }), 'not-priced', re);
  }
});

test('review fix 2: blank order number and van name', () => {
  for (const o of [undefined, null, '', '   ']) refuses(order({ orderNum: o }), 'bad-input', /^The order number is missing\.$/);
  const p = prices(); p.vans['30'].vanName = '  ';
  refuses(order({ prices: p }), 'not-priced', /Van 30 has no name in the Tracker prices tab./);
  const q = prices(); delete q.vans['30'].vanName;
  refuses(order({ prices: q }), 'not-priced', /Van 30 has no name/);
  assert.equal(VanlabPricing.priceOrder(order({ orderNum: ' 1213 ' })).lines[0].facts.orderNum, '1213');
});

test('review fix 3: hex must be a real boolean', () => {
  for (const h of [undefined, null, 'yes', 1, 0]) refuses(order({ hex: h }), 'bad-input', /hex/i);
  assert.doesNotThrow(() => VanlabPricing.priceOrder(order({ hex: true })));
});

test('review fix 4: a bill of 0 or less is refused', () => {
  const credit = { kind: 'custom', description: 'Credit', qbItem: 'Labor', quantity: 1, rate: -3228.28 };
  refuses(order({ extras: [credit] }), 'bad-input', /This bill comes to \$0 or less/);
  assert.doesNotThrow(() => VanlabPricing.priceOrder(order({ extras: [{ ...credit, rate: -10 }] })));
});

test('review fix 5: at most 2 decimal places on typed numbers', () => {
  const c = o => ({ kind: 'custom', description: 'A', qbItem: 'Labor', quantity: 1, rate: 5, ...o });
  refuses(order({ extras: [c({ rate: 13.335 })] }), 'bad-input', /rate/i);
  refuses(order({ extras: [c({ quantity: 1.005 })] }), 'bad-input', /quantity/i);
  refuses(order({ extras: [{ kind: 'recam', hours: 1.255 }] }), 'bad-input', /hours/i);
  assert.doesNotThrow(() => VanlabPricing.priceOrder(order({ extras: [c({ rate: 13.33, quantity: 1.25 }), { kind: 'recam', hours: 0.29 }] })));
});

test('review fix 6: recut sheets are a whole number of at least 1', () => {
  for (const s of [0.5, 1.5, 0, -1]) refuses(order({ extras: [{ kind: 'recut', sheets: s }] }), 'bad-input', /sheets/i);
  assert.doesNotThrow(() => VanlabPricing.priceOrder(order({ extras: [{ kind: 'recut', sheets: 2 }] })));
});

test('review fix 7: no control characters in a custom description', () => {
  for (const d of ['a\nb', 'a\rb', 'a\tb', 'a\x00b', 'a\x7fb']) {
    refuses(order({ extras: [{ kind: 'custom', description: d, qbItem: 'Labor', quantity: 1, rate: 5 }] }), 'bad-input', /line breaks or tabs/);
  }
});

test('cost-sheet prices with fractions of a cent are rounded to cents before the lines are built (rate = amount on the CSV)', () => {
  const p = prices();
  p.vans['30'].hardware = 425.7812345;
  p.vans['30'].laborShip = 325.004;
  p.rates.cutPerSheet = 125.0049;
  const r = VanlabPricing.priceOrder(order({ prices: p }));
  const hw = r.lines.find(l => l.type === 'vanlabHardware');
  assert.equal(hw.rate, 425.78); assert.equal(hw.amount, 425.78);
  assert.equal(r.lines.find(l => l.type === 'vanlabLabor').rate, 325);
  assert.equal(r.lines.find(l => l.type === 'vanlabKit').rate, 125);
  r.lines.forEach(l => assert.equal(Math.round(l.rate * 100) / 100, l.rate, l.type + ' rate has at most 2 decimals'));
});

/* ── Credit / $0 labels (2026-11-29): words only; the money and the refusals above are unchanged ── */
const customLine = (o = {}) => ({ kind: 'custom', description: 'Returned hinges', qbItem: 'Materials', quantity: 1, rate: -40, ...o });
const finalOf = extras => {
  const r = VanlabPricing.priceOrder(order({ extras }));
  return { r, lines: InvoiceLines.finalize(r, {}) };
};

test('credit label: a minus custom line reads "Credit - …" in the QuickBooks text; money unchanged', () => {
  const { r, lines } = finalOf([customLine()]);
  const l = lines[lines.length - 1];
  assert.equal(l.description, 'Credit - Returned hinges');
  assert.equal(l.amount, -40);
  assert.equal(l.rate, -40);
  assert.equal(r.total, Pricing.round2(3228.28 - 40));
  const csv = InvoiceLines.buildQuickBooksCsv({ number: 3700, customerName: VanlabPricing.CUSTOMER_NAME, invoiceDate: '2026-11-29', dueDate: '2026-11-29', lines });
  assert.match(csv, /Materials,Credit - Returned hinges,1,-40,-40,N/);
});

test('credit label: a description that already says credit is not doubled', () => {
  for (const d of ['Credit', 'credit for scratched panel', 'CREDIT - damage']) {
    const { lines } = finalOf([customLine({ description: d })]);
    assert.equal(lines[lines.length - 1].description, d);
  }
  // "Creditor" is not the word credit.
  const { lines } = finalOf([customLine({ description: 'Creditor fee' })]);
  assert.equal(lines[lines.length - 1].description, 'Credit - Creditor fee');
});

test('credit label: plus and $0 custom lines keep their words exactly', () => {
  const { lines } = finalOf([customLine({ rate: 40 }), customLine({ description: 'Free sample', rate: 0 })]);
  assert.equal(lines[lines.length - 2].description, 'Returned hinges');
  assert.equal(lines[lines.length - 1].description, 'Free sample');
});

test('lineFlag: credit for a minus custom line, zero for a $0 custom line, null otherwise', () => {
  const { r, lines } = finalOf([customLine(), customLine({ rate: 0 }), customLine({ rate: 5 }), { kind: 'recam', hours: 1 }]);
  const flags = lines.map(VanlabPricing.lineFlag);
  assert.deepEqual(flags.slice(-4), ['credit', 'zero', null, null]);
  assert.ok(flags.slice(0, -4).every(f => f === null));
  // works on priced lines too (same type + amount), and on junk
  assert.deepEqual(r.lines.map(VanlabPricing.lineFlag), flags);
  for (const junk of [null, undefined, {}, { type: 'cutSheets', amount: -5 }]) assert.equal(VanlabPricing.lineFlag(junk), null);
});

test('creditTotal: the credits on a bill as a plus number; 0 when none', () => {
  assert.equal(VanlabPricing.creditTotal(finalOf([]).lines), 0);
  assert.equal(VanlabPricing.creditTotal(finalOf([customLine({ rate: 0 })]).lines), 0);
  assert.equal(VanlabPricing.creditTotal(finalOf([customLine({ rate: -0.1 }), customLine({ rate: -0.2 }), customLine({ rate: 9 })]).lines), 0.3);
  assert.equal(VanlabPricing.creditTotal(finalOf([customLine({ quantity: 2, rate: -12.5 })]).lines), 25);
  assert.equal(VanlabPricing.creditTotal(null), 0);
});

test('review: "Credits …" is not doubled either', () => {
  const { lines } = finalOf([customLine({ description: 'Credits for damage' })]);
  assert.equal(lines[lines.length - 1].description, 'Credits for damage');
});

test('review: a tiny minus rate that prices to $0 reads "$0 line" everywhere, never Credit', () => {
  const x = customLine({ quantity: 0.25, rate: -0.01 });
  const { lines } = finalOf([x]);
  const l = lines[lines.length - 1];
  assert.equal(VanlabPricing.lineFlag(l), 'zero');
  assert.equal(l.description, 'Returned hinges');
  assert.equal(VanlabPricing.extraFlag(x), 'zero');
  assert.equal(VanlabPricing.extraFlag(customLine()), 'credit');
  assert.equal(VanlabPricing.extraFlag(customLine({ rate: 0 })), 'zero');
  assert.equal(VanlabPricing.extraFlag(customLine({ rate: 3 })), null);
  for (const junk of [null, { kind: 'recam', hours: 1 }, { kind: 'custom', quantity: 1 }]) assert.equal(VanlabPricing.extraFlag(junk), null);
});

// The kit buyer's name rides on the kit line only (Travis 2026-12-11). Fake names only — this repo is public.
test('buyer name: added to the end of the kit line only', () => {
  const lines = InvoiceLines.finalize(VanlabPricing.priceOrder(order({ buyerName: 'Jane Testperson' })), {});
  assert.equal(lines[0].description, 'Cut Mercedes Sprinter 170 N/S Kit - Order 1213 - Jane Testperson');
  const plain = InvoiceLines.finalize(VanlabPricing.priceOrder(order()), {});
  assert.deepEqual(lines.slice(1).map(l => l.description), plain.slice(1).map(l => l.description));
  assert.deepEqual(lines.map(l => l.amount), plain.map(l => l.amount));
});

test('buyer name: hex wording keeps its place before the order number', () => {
  const lines = InvoiceLines.finalize(VanlabPricing.priceOrder(order({ vanKey: '15', orderNum: '12014', kitSheets: 11, delivery: 'install', hex: true, buyerName: 'Sam Fakename' })), {});
  assert.equal(lines[0].description, 'Cut Transit Pass. Kit (incl. hex floor) - Order 12014 - Sam Fakename');
});

test('buyer name: blank, missing or not text leaves the kit line as before', () => {
  ['', '   ', null, undefined, 42, {}].forEach(buyerName => {
    const lines = InvoiceLines.finalize(VanlabPricing.priceOrder(order({ buyerName })), {});
    assert.equal(lines[0].description, 'Cut Mercedes Sprinter 170 N/S Kit - Order 1213');
  });
});

test('buyer name: line breaks and tabs become single spaces; a comma is quoted in the CSV', () => {
  const priced = VanlabPricing.priceOrder(order({ buyerName: '  Testperson,\tJane \r\n\u0085\u2028 Q  ' }));
  const lines = InvoiceLines.finalize(priced, {});
  assert.equal(lines[0].description, 'Cut Mercedes Sprinter 170 N/S Kit - Order 1213 - Testperson, Jane Q');
  const csv = InvoiceLines.buildQuickBooksCsv({ number: 3700, customerName: 'VanLab Holdings', invoiceDate: '2026-12-11', dueDate: '2026-12-18', lines });
  assert.equal(csv.split('\r\n')[1], '3700,VanLab Holdings,12/11/2026,12/18/2026,CNC Router Work,"Cut Mercedes Sprinter 170 N/S Kit - Order 1213 - Testperson, Jane Q",15,125,1875,N,,');
});
