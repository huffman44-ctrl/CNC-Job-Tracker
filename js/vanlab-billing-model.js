/**
 * js/vanlab-billing-model.js — the PURE model behind the VanLab card on the Billing screen: one row per
 * VanLab ORDER (not per job), its state, its price, and the invoice draft that locks it. BillingModel.build()
 * skips every job whose customer's price list is 'vanlab'; this file owns them. No DOM, no Firestore, no
 * endpoint calls, no clock, and NO money arithmetic — every dollar comes from VanlabPricing.priceOrder().
 * All data arrives through build()'s accessors (the same ones BillingModel.build gets) plus the cost-sheet
 * `prices`, the CRM lookups (`orders`, read from the Sticker Feed — a CRM copy) and the screen's unsaved `choicesOf`. Local-date strings only.
 * Browser global `VanlabBillingModel`; module.exports for node --test.
 */
const VanlabBillingModel = (() => {
  const P = typeof Pricing !== 'undefined' ? Pricing : require('./pricing.js');
  const L = typeof LogRows !== 'undefined' ? LogRows : require('./log-rows.js');
  const VP = typeof VanlabPrint !== 'undefined' ? VanlabPrint : require('./vanlab-print.js');
  // assembly-levels.js is a plain browser global with no module.exports, so it is read at call time (node tests set globalThis.AssemblyLevels).
  const decodeAssembly = a => { if (typeof AssemblyLevels === 'undefined') throw new Error('AssemblyLevels is not loaded'); return AssemblyLevels.decode(a); };
  const VPR = typeof VanlabPricing !== 'undefined' ? VanlabPricing : require('./vanlab-pricing.js');
  const BM = typeof BillingModel !== 'undefined' ? BillingModel : require('./billing-model.js');
  const K = typeof Keys !== 'undefined' ? Keys : require('./keys.js');

  const DELIVERIES = ['ship', 'pickup', 'install'];
  const YMD = /^\d{4}-\d{2}-\d{2}$/;
  const nz = v => (v === undefined ? null : v);
  const clone = v => JSON.parse(JSON.stringify(v));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // The kit buyer's name for the kit line: text only, and blank when it holds an email or a phone number typed in by
  // mistake (the Sticker Feed's own rule: an '@', or 7+ digits anywhere), so neither can reach a QuickBooks invoice.
  const buyerNameOf = lookup => {
    const v = lookup && lookup.buyerName;
    if (typeof v !== 'string') return '';
    const s = v.trim();
    return !s || s.includes('@') || (s.match(/\d/g) || []).length >= 7 ? '' : s;
  };

  // A sheet is a crate sheet when its file name says "crate" (any case).
  const isCrateFile = fileName => /crate/i.test(String(fileName || ''));

  function build(input) {
    const { completionOf, sheetBillingOf, jobBillingOf, customerBillingOf, projectCustomerOf, jobKeyOf, compare } = input;
    const prices = input.prices === undefined ? null : input.prices;
    const orders = input.orders || {};
    const choicesOf = input.choicesOf || (() => undefined);
    const invoices = input.inProgressInvoices || [];
    const billingStart = input.billingStart && YMD.test(input.billingStart) ? input.billingStart : null;

    // Group by job, de-duplicated by fileKey.
    const groups = new Map();
    const seen = new Set();
    (input.sheets || []).forEach(s => {
      if (!s || seen.has(s.fileKey)) return;
      seen.add(s.fileKey);
      const name = K.jobOf(s);
      const jk = jobKeyOf(name);
      if (!groups.has(jk)) groups.set(jk, { jobKey: jk, jobName: name, sheets: [] });
      groups.get(jk).sheets.push(s);
    });

    const cards = new Map();   // customerKey -> { card, jobs: [] }
    const needsAttention = [];

    groups.forEach(g => {
      const jk = g.jobKey;
      const jb = jobBillingOf(jk) || null;
      const ck = BM.jobCustomerKey(jb, jk, input);
      const cb = (ck && customerBillingOf(ck)) || null;
      if (!(cb && cb.priceList === 'vanlab')) return;
      let entry = cards.get(ck);
      if (!entry) {
        const vanlabStart = cb.vanlabStart && YMD.test(cb.vanlabStart) ? cb.vanlabStart : null;
        const inv = invoices.find(i => i && i.customerKey === ck && (!i.status || i.status === 'in-progress'));
        entry = {
          card: {
            customerKey: ck,
            customerName: cb.name || (jb && jb.customerName) || projectCustomerOf(jk) || '',
            vanlabStart,
            busyInvoice: inv ? inv.number : (cb.openInvoice != null ? cb.openInvoice : null),
            pricesError: prices && prices.error ? String(prices.error) : null,
            startMissing: !vanlabStart,
            billedOutside: !!cb.billedOutsideApp,
            rows: [],
          },
          jobs: [], dropped: {}, conflicts: {},
        };
        cards.set(ck, entry);
      }
      if (entry.card.startMissing) return;   // orders billed by hand never appear

      g.sheets.sort(compare);
      const listed = [], dropped = [];
      g.sheets.forEach(s => {
        const fk = s.fileKey;
        const sb = sheetBillingOf(fk) || null;
        const status = (sb && sb.status) || 'unbilled';
        if (status === 'external') return;
        const comp = completionOf(fk) || null;
        const cutDate = P.effectiveCutDate(comp, sb);
        const e = { s, fk, sb, status, comp, cutDate };
        // Cut before the start date: billed the old way. Kept aside (not listed) so a mixed order can say so.
        if (cutDate && (cutDate < entry.card.vanlabStart || (billingStart && cutDate < billingStart))) dropped.push(e);
        else listed.push(e);
      });
      if (!listed.length && !dropped.length) return;

      const found = VP.extractOrderNumber(g.sheets.map(s => s.fileName));
      const noteDropped = n => {
        const d = entry.dropped[n] || (entry.dropped[n] = { count: 0, billed: false, invoices: [] });
        dropped.forEach(e => {
          d.count++;
          if (e.status !== 'unbilled') { d.billed = true; if (e.sb && e.sb.invoiceNumber != null) d.invoices.push(e.sb.invoiceNumber); }
        });
      };
      if (!listed.length) {   // wholly before the start: shows nothing, only remembered for a mixed order
        // Every order it names, including both of a two-order job, so a later sheet of either can't bill a second kit.
        (found.orderNum ? [found.orderNum] : (found.conflict || [])).forEach(noteDropped);
        return;
      }
      // Design/CAM hours on a VanLab job never bill (the studio model skips VanLab jobs): say so instead of dropping them.
      if (((jb && jb.laborLines) || []).some(l => l && (l.status || 'unbilled') === 'unbilled')) {
        needsAttention.push({ jobKey: jk, jobName: g.jobName, reason: 'This VanLab job has design/CAM hours entered — VanLab bills them with Re-CAM on its order. Delete the hours from the job card.' });
      }
      if (found.conflict) {
        needsAttention.push({ jobKey: jk, jobName: g.jobName, reason: `Sheet file names carry more than one order number: ${found.conflict.join(', ')}` });
        found.conflict.forEach(n => (entry.conflicts[n] || (entry.conflicts[n] = [])).push(g.jobName));
        return;
      }
      if (!found.orderNum) {
        needsAttention.push({ jobKey: jk, jobName: g.jobName, reason: 'No order number in the sheet file names' });
        return;
      }
      noteDropped(found.orderNum);
      entry.jobs.push({ jobKey: jk, jobName: g.jobName, orderNum: found.orderNum, listed, logCustomer: projectCustomerOf(jk) || null });
    });

    const out = [];
    cards.forEach(entry => {
      const byOrder = new Map();
      entry.jobs.sort((a, b) => compare(a.listed[0].s, b.listed[0].s));
      entry.jobs.forEach(j => {
        if (!byOrder.has(j.orderNum)) byOrder.set(j.orderNum, []);
        byOrder.get(j.orderNum).push(j);
      });
      // An order with nothing left to bill (every sheet billed or on an open invoice) is done: no row, like the
      // studio card dropping billed sheets. A mixed order (e.g. a recut cut after billing) still shows already-billed.
      byOrder.forEach((jobs, orderNum) => jobs.every(j => j.listed.every(e => e.status !== 'unbilled')) ? null : entry.card.rows.push(buildRow(orderNum, jobs, { prices, lookup: orders[orderNum], choices: choicesOf(orderNum) || {}, dropped: entry.dropped[orderNum] || null, conflictJobs: entry.conflicts[orderNum] || [] })));
      const c = entry.card;
      if (c.rows.length || c.startMissing || c.busyInvoice != null) out.push(c);
    });
    out.sort((a, b) => a.customerName.localeCompare(b.customerName));
    return { cards: out, needsAttention };
  }

  function buildRow(orderNum, jobs, ctx) {
    const { prices, lookup, choices, dropped, conflictJobs } = ctx;
    const sheets = [];
    const capSheets = {};
    const logCustomers = {};
    jobs.forEach(j => {
      logCustomers[j.jobKey] = j.logCustomer;
      j.listed.forEach(e => {
        const crateFromName = isCrateFile(e.s.fileName);
        const ov = choices.crate && choices.crate[e.fk];
        sheets.push({
          fileKey: e.fk, jobKey: j.jobKey, sheetLabel: e.s.sheetTitle || e.s.fileName || '', cutDate: e.cutDate, cut: !!e.cutDate,
          crate: typeof ov === 'boolean' ? ov : crateFromName, crateFromName,
        });
        capSheets[e.fk] = {
          sheet: { ...e.s, toolpaths: Array.isArray(e.s.toolpaths) ? e.s.toolpaths.map(t => ({ ...t })) : e.s.toolpaths },
          completion: e.comp ? { ...e.comp } : null, cutDateOverride: nz(e.sb && e.sb.cutDateOverride),
        };
      });
    });
    const kitSheetKeys = sheets.filter(s => !s.crate).map(s => s.fileKey);
    const crateSheetKeys = sheets.filter(s => s.crate).map(s => s.fileKey);
    const cutCount = sheets.filter(s => s.cut).length;

    const lookupOk = !!(lookup && !lookup.error && !lookup.notFound);
    const vanKey = lookupOk && lookup.vanKey != null && lookup.vanKey !== '' ? lookup.vanKey : null;
    const van = prices && !prices.error && vanKey != null && prices.vans ? prices.vans[vanKey] : null;
    const vanName = (van && van.vanName) || (lookupOk && lookup.vanRaw) || null;
    const crateRequired = lookupOk && typeof lookup.crateRequired === 'boolean' ? lookup.crateRequired : null;
    const deliveryFromLog = lookupOk && DELIVERIES.includes(lookup.delivery) ? lookup.delivery : null;
    const choiceOk = DELIVERIES.includes(choices.delivery);
    const delivery = choiceOk ? choices.delivery : deliveryFromLog;
    // A conflict only stands until the caller makes its own delivery choice.
    let deliveryConflict = null;
    if (!choiceOk) {
      if (delivery === 'install' && crateRequired === true) deliveryConflict = 'The CRM says install but also asks for a shipping crate — pick one.';
      else if ((delivery === 'ship' || delivery === 'pickup') && crateRequired === false) deliveryConflict = `The CRM says ${delivery} but no shipping crate — pick one.`;
    }
    const decoded = lookupOk ? decodeAssembly(lookup.assembly) : null;
    const hex = !!(decoded && decoded.some(([name, on]) => name === 'Hex Flooring' && on === true));
    const extras = Array.isArray(choices.extras) ? choices.extras : [];

    const row = {
      orderNum, jobKeys: jobs.map(j => j.jobKey), jobNames: jobs.map(j => j.jobName), state: null, reason: '',
      sheets, cutCount, sheetCount: sheets.length, kitSheetKeys, crateSheetKeys,
      vanKey, vanName, delivery, deliveryFromLog, deliveryConflict, crateRequired, hex, extras,
      lines: null, total: null, pricesSnapshot: null, logCustomers,
      captured: { sheets: capSheets },
    };
    const set = (state, reason) => { row.state = state; row.reason = reason; return row; };

    const entries = jobs.flatMap(j => j.listed);
    const billed = entries.filter(e => e.status !== 'unbilled');
    if (billed.length || (dropped && dropped.billed)) {
      const nums = [...new Set([...billed.map(e => e.sb && e.sb.invoiceNumber), ...(dropped ? dropped.invoices : [])].filter(v => v != null))];
      return set('already-billed', nums.length ? `Order ${orderNum} is already on invoice ${nums.join(' and ')}.` : `Order ${orderNum} is already on an invoice.`);
    }
    if (lookupOk && lookup.gbInvoice) return set('already-billed', `The CRM shows this order on invoice ${lookup.gbInvoice}.`);
    if (dropped && dropped.count) return set('before-start', `Part of order ${orderNum} was cut before VanLab billing started — bill it by hand.`);
    if (conflictJobs.length) return set('order-conflict', conflictJobs.length === 1 ? `Job ${conflictJobs[0]} also carries this order — fix its file names first.` : `Jobs ${conflictJobs.join(', ')} also carry this order — fix their file names first.`);
    if (cutCount < sheets.length) return set('partly-cut', `${cutCount} of ${plural(sheets.length, 'sheet', 'sheets')} cut.`);
    if (lookup === undefined || lookup === null) return set('checking', `Looking up order ${orderNum}…`);
    if (lookup.error) return set('lookup-failed', `Couldn't read the CRM copy: ${lookup.error}`);
    if (lookup.notFound) return set('not-in-order-log', `Order ${orderNum} isn't in the CRM yet. Add it there, wait for the 15-minute copy, then click Check again.`);
    if (!prices) return set('prices-missing', 'Loading prices…');
    if (prices.error) return set('prices-missing', `Couldn't read the cost sheet: ${prices.error}`);
    if (!delivery) return set('delivery-unknown', "The CRM doesn't say ship, pickup or install — pick one.");
    if (deliveryConflict) return set('delivery-unknown', deliveryConflict);
    if (!kitSheetKeys.length) return set('no-kit-sheets', 'Every sheet is ticked as a crate sheet — untick the kit sheets.');
    if (vanKey == null) return set('not-priced', "The CRM doesn't give a van for this order.");
    try {
      const priced = VPR.priceOrder({ prices, vanKey, orderNum, kitSheets: kitSheetKeys.length, delivery, hex, extras, buyerName: buyerNameOf(lookup) });
      row.lines = priced.lines; row.total = priced.total; row.pricesSnapshot = clone(prices);
      return set('ready', '');
    } catch (e) {
      return set('not-priced', e.message || String(e));
    }
  }

  // The invoice draft for one READY row. `lines` and `csv` come from the caller (the studio flow's finalize + CSV).
  // Everything comes from the values captured by build() — never a fresh read — so a later change trips planLock.
  function buildDraft(a) {
    const { card, row } = a;
    if (card && card.billedOutside) throw new Error('This customer is billed outside the app — VanLab orders are not billed here.');
    if (!row || row.state !== 'ready') throw new Error('Only a ready VanLab order can be billed.');
    const prices = row.pricesSnapshot;
    if (!prices || !prices.rates) throw new Error('The prices this order was priced with are missing — check the order again.');
    const sheetKeys = [...row.kitSheetKeys, ...row.crateSheetKeys];
    const jobOfSheet = {};
    row.sheets.forEach(s => { jobOfSheet[s.fileKey] = s.jobKey; });
    const perSheet = {}, fpSheets = {};
    sheetKeys.forEach(k => {
      const cap = row.captured.sheets[k];
      const comp = cap.completion;
      const jk = jobOfSheet[k];
      const isKit = row.kitSheetKeys.includes(k);
      // The name Collin's export routes the Master Job Log by — never the QuickBooks customer name.
      const logCustomer = row.logCustomers[jk] || card.customerName;
      perSheet[k] = {
        jobKey: jk, cutAt: nz(comp && comp.completedAt), cutDate: P.effectiveCutDate(comp, { cutDateOverride: cap.cutDateOverride }), operator: (comp && comp.operator) || '',
        priced: { priceList: 'vanlab', role: isKit ? 'kit' : 'crate', rate: isKit ? prices.rates.cutPerSheet : null },
        row: L.build(cap.sheet, comp, logCustomer),
      };
      fpSheets[k] = { completedAt: nz(comp && comp.completedAt), cutDateOverride: cap.cutDateOverride };
    });
    return {
      number: a.number, customerKey: card.customerKey, customerName: VPR.CUSTOMER_NAME, throughDate: null,
      invoiceDate: a.invoiceDate, dueDate: a.dueDate, dueTerm: a.dueTerm, poNumber: a.poNumber || '',
      sheetKeys, laborLineRefs: [], lines: a.lines, breakdown: [], total: row.total, priceListName: 'vanlab',
      settingsSnapshot: null, perSheet, fingerprint: { sheets: fpSheets, jobs: {} }, csv: a.csv,
      kind: 'vanlab',
      vanlab: {
        orderNum: row.orderNum, vanKey: row.vanKey, vanName: row.vanName, delivery: row.delivery, hex: row.hex,
        kitSheetKeys: [...row.kitSheetKeys], crateSheetKeys: [...row.crateSheetKeys], extras: clone(row.extras), prices: clone(prices),
      },
    };
  }

  return { build, buildDraft, isCrateFile };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = VanlabBillingModel;
