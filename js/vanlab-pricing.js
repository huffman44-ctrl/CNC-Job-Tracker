/**
 * js/vanlab-pricing.js — VanLab's money math lives here (the VanLab kit bill: qty x rate per
 * line, cents via Pricing.round2; no $5 rounding, no minimum, no weekend or rush). Studio money
 * stays in Pricing.priceInvoice(), which this file never calls. Also registers the VanLab line
 * types with InvoiceLines (words, QuickBooks item, Taxable N). Prices come from the cost sheet's
 * "Tracker prices" tab (shape in priceOrder below); a missing price is null and refuses the bill.
 * Pure: no DOM, no Firestore. Browser global `VanlabPricing`; module.exports for node --test.
 */
const VanlabPricing = (() => {
  const P = typeof Pricing !== 'undefined' ? Pricing : require('./pricing.js');
  const IL = typeof InvoiceLines !== 'undefined' ? InvoiceLines : require('./invoice-lines.js');

  // QuickBooks item and customer names (QuickBooks names, not Settings values).
  const CUSTOMER_NAME = 'VanLab Holdings';
  const ITEM_CNC = 'CNC Router Work';
  const ITEM_MATERIALS = 'Materials';
  const ITEM_LABOR = 'Labor';
  const ITEM_DESIGN = 'Digital Design';
  const QB_ITEMS = Object.freeze([ITEM_CNC, ITEM_MATERIALS, ITEM_LABOR, ITEM_DESIGN]);
  const DELIVERIES = ['ship', 'pickup', 'install'];

  function fail(code, message) { const e = new Error(message); e.code = code; return e; }
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const isPrice = v => isNum(v) && v > 0;   // a needed price must be above 0 (a blank cell can arrive as 0)
  const maxTwoDecimals = v => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9;

  function rate(rates, key, label) {
    const v = rates && rates[key];
    // A cost-sheet formula can carry fractions of a cent: round to cents so the CSV rate always equals its amount.
    const c = isPrice(v) ? P.round2(v) : v;
    if (!isPrice(c)) throw fail('not-priced', `${label} is blank in the Tracker prices tab.`);
    return c;
  }

  function priceOrder(input) {
    const { prices, vanKey, orderNum, kitSheets, delivery, hex } = input || {};
    const extras = (input && input.extras) || [];
    const rates = (prices && prices.rates) || {};
    const van = prices && prices.vans && prices.vans[vanKey];
    if (!van) throw fail('van-unknown', `Van ${vanKey} isn't in the Tracker prices tab.`);
    if (!DELIVERIES.includes(delivery)) throw fail('bad-input', `Delivery must be ship, pickup or install (got "${delivery}").`);
    if (!Number.isInteger(kitSheets) || kitSheets < 1) throw fail('bad-input', 'Kit sheets must be a whole number of at least 1.');
    if (hex !== true && hex !== false) throw fail('bad-input', 'Hex floor must be true or false.');
    const orderText = orderNum == null ? '' : String(orderNum).trim();
    if (!orderText) throw fail('bad-input', 'The order number is missing.');
    if (!Array.isArray(extras)) throw fail('bad-input', 'Extras must be a list.');

    const install = delivery === 'install';
    const vanLabel = `Van ${vanKey}`;
    const need = (v, what) => { const c = isPrice(v) ? P.round2(v) : v; if (!isPrice(c)) throw fail('not-priced', `${vanLabel} has no ${what} in your cost sheet.`); return c; };

    if (typeof van.vanName !== 'string' || !van.vanName.trim()) throw fail('not-priced', `${vanLabel} has no name in the Tracker prices tab.`);
    const cut = rate(rates, 'cutPerSheet', 'Cutting, per sheet');
    const hardware = need(van.hardware, 'hardware');
    const labor = need(install ? van.laborInstall : van.laborShip, 'labor');
    const crateSheets = install ? null : need(van.crateSheets, 'crate sheets');
    const plyRate = install ? null : rate(rates, 'cratePlywoodPerSheet', 'Crate plywood, per sheet');
    const plySheets = install ? null : rate(rates, 'cratePlywoodSheets', 'Crate plywood sheets per crate');

    const base = { vanName: van.vanName, orderNum: orderText, hex, install };
    const lines = [];
    const add = (type, quantity, r, facts) => lines.push({
      type, quantity, rate: r, amount: P.round2(quantity * r), serviceDate: '', jobKeys: [], facts: { ...base, ...facts },
    });

    // The kit buyer's name (from the sticker lookup: Sticker Feed, else Order Log) rides on the kit line only;
    // blank or not text = the line as before. Control characters and Unicode line breaks become one space.
    const bn = input && input.buyerName;
    const buyerName = typeof bn === 'string' ? bn.replace(/[\x00-\x1F\x7F-\x9F\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
    add('vanlabKit', kitSheets, cut, buyerName ? { buyerName } : {});
    if (!install) {
      add('vanlabCrate', crateSheets, cut, {});
      add('vanlabPlywood', plySheets, plyRate, {});
    }
    add('vanlabHardware', 1, hardware, {});
    add('vanlabLabor', 1, labor, {});

    extras.forEach(x => {
      const kind = x && x.kind;
      if (kind === 'recam') {
        if (!isNum(x.hours) || x.hours <= 0 || !maxTwoDecimals(x.hours)) throw fail('bad-input', 'Re-CAM hours must be a number above 0 with at most 2 decimal places.');
        add('vanlabRecam', x.hours, rate(rates, 'recamPerHour', 'Re-CAM, per hour'), {});
      } else if (kind === 'recut') {
        if (!Number.isInteger(x.sheets) || x.sheets < 1) throw fail('bad-input', 'Recut sheets must be a whole number of at least 1.');
        add('vanlabRecut', x.sheets, cut, {});
      } else if (kind === 'custom') {
        const description = typeof x.description === 'string' ? x.description.trim() : '';
        if (!description) throw fail('bad-input', 'A custom line needs a description.');
        if (/[\x00-\x1F\x7F]/.test(description)) throw fail('bad-input', "The description can't contain line breaks or tabs.");
        if (!QB_ITEMS.includes(x.qbItem)) throw fail('bad-input', `A custom line's QuickBooks item must be one of: ${QB_ITEMS.join(', ')}.`);
        if (!isNum(x.quantity) || x.quantity <= 0 || !maxTwoDecimals(x.quantity)) throw fail('bad-input', 'A custom line quantity must be a number above 0 with at most 2 decimal places.');
        if (!isNum(x.rate) || !maxTwoDecimals(x.rate)) throw fail('bad-input', 'A custom line rate must be a number with at most 2 decimal places.');
        add('vanlabCustom', x.quantity, x.rate, { description, qbItem: x.qbItem });
      } else {
        throw fail('bad-input', `Unknown extra line kind "${kind}".`);
      }
    });

    const total = P.round2(lines.reduce((a, l) => a + l.amount, 0));
    if (!(total > 0)) throw fail('bad-input', 'This bill comes to $0 or less — check the lines.');
    return { lines, total };
  }

  // ---- line types: words exactly as QuickBooks invoices 3627 / 3628; all Taxable N ----
  const reg = (type, describe, qbItem) => IL.register(type, { describe, qbItem: () => qbItem, taxable: () => 'N' });
  const f = line => line.facts || {};

  reg('vanlabKit', l => `Cut ${f(l).vanName} Kit${f(l).hex ? ' (incl. hex floor)' : ''} - Order ${f(l).orderNum}${f(l).buyerName ? ` - ${f(l).buyerName}` : ''}`, ITEM_CNC);
  reg('vanlabCrate', l => `Cut ${f(l).vanName} Crate`, ITEM_CNC);
  reg('vanlabPlywood', () => 'Plywood For Crate', ITEM_MATERIALS);
  reg('vanlabHardware', () => 'Hardware = Screws, Hinges, Battens, Etc', ITEM_MATERIALS);
  reg('vanlabLabor', l => (f(l).install ? 'Sanding, Packaging' : 'Sanding, Packaging, Crate build, Crate feet'), ITEM_LABOR);
  reg('vanlabRecam', () => 'Re-CAM', ITEM_DESIGN);
  reg('vanlabRecut', () => 'Recut', ITEM_CNC);
  // A minus custom line is a credit to VanLab: its QuickBooks text says so, so a typed minus can't hide (2026-11-29).
  const sayCredit = (text, amount) => (amount < 0 && !/^credits?\b/i.test(text) ? `Credit - ${text}` : text);
  IL.register('vanlabCustom', {
    describe: l => sayCredit(String(f(l).description || '').trim(), l.amount),
    qbItem: l => f(l).qbItem,
    taxable: () => 'N',
  });

  // Display flags for a priced or finalized line: 'credit' (a minus custom line), 'zero' (a $0 custom line), else null.
  // Never refuses anything — priceOrder above decides what is allowed.
  function lineFlag(line) {
    if (!line || line.type !== 'vanlabCustom' || !isNum(line.amount)) return null;
    return line.amount < 0 ? 'credit' : line.amount === 0 ? 'zero' : null;
  }
  // The credits on a bill, as a plus number (0 when none) — for the "check it's meant" line.
  function creditTotal(lines) {
    const minus = (Array.isArray(lines) ? lines : []).filter(l => lineFlag(l) === 'credit').reduce((a, l) => a + l.amount, 0);
    return minus < 0 ? P.round2(-minus) : 0;
  }

  // The same flag for an unpriced extra (the add-a-line list), by the amount it will price at — so a tiny minus
  // rate that rounds to $0 reads "$0 line" here too, like its priced line.
  function extraFlag(x) {
    if (!x || x.kind !== 'custom' || !isNum(x.quantity) || !isNum(x.rate)) return null;
    return lineFlag({ type: 'vanlabCustom', amount: P.round2(x.quantity * x.rate) || 0 });
  }

  return { priceOrder, lineFlag, extraFlag, creditTotal, CUSTOMER_NAME, QB_ITEMS };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = VanlabPricing;
