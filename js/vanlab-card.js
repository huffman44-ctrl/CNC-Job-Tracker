/**
 * js/vanlab-card.js — the VanLab card on the Billing screen: its per-visit screen state (cost-sheet prices, CRM
 * lookups, the owner's unsaved choices, the open row and its add-a-line form) and the HTML it draws. DISPLAY AND
 * WIRING ONLY: every figure comes from VanlabBillingModel / VanlabPricing (rows arrive already priced); the lock and
 * import path is InvoiceScreen's. billing.js keeps only small hooks and calls cardHtml() / the controller here.
 * `cardHtml(card, ui)` is pure (unit-tested in node); `create()` makes a controller, and the browser global
 * `VanlabCard` is one controller (billing.js uses it) with `cardHtml` and `create` on it.
 * Globals at runtime: escHtml (app.js), InvoiceLines, VanlabPricing. Browser global `VanlabCard`; module.exports for node --test.
 */
const VanlabCard = (() => {
  const IL = typeof InvoiceLines !== 'undefined' ? InvoiceLines : require('./invoice-lines.js');
  const VPR = typeof VanlabPricing !== 'undefined' ? VanlabPricing : require('./vanlab-pricing.js');

  const NOT_SET_UP = "The Apps Script connection isn't set up on this computer";
  const DELIVERIES = ['ship', 'pickup', 'install'];
  const DELIVERY_WORDS = { ship: 'ship + crate', pickup: 'pickup + crate', install: 'install (no crate)' };
  const DELIVERY_BUTTONS = [['ship', 'Ship'], ['pickup', 'Pickup'], ['install', 'Install']];
  // States whose row can't be edited: nothing to fix by changing lines (or nothing known yet).
  const NOT_OPENABLE = ['already-billed', 'before-start', 'order-conflict', 'checking'];
  const CHECKABLE = ['lookup-failed', 'not-in-order-log'];

  const esc = s => (typeof escHtml === 'function' ? escHtml(s == null ? '' : s) : String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  // Display formatting only: 3228.28 -> $3,228.28, 125 -> $125.
  function fmtMoney(n) {
    const v = Number(n);
    const [whole, frac] = Math.abs(v).toFixed(2).split('.');
    return (v < 0 ? '−' : '') + '$' + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac === '00' ? '' : '.' + frac);
  }

  /* ── Pure HTML ── */
  const FORM_TITLES = { recam: 'Re-CAM', recut: 'Recut', custom: 'Add a line' };

  function formHtml(row, form) {
    const t = (form && form.text) || {};
    const field = (name, label, attrs) => `<label class="vl-field">${esc(label)} <input class="form-input" data-field="${name}" value="${esc(t[name] == null ? '' : t[name])}" ${attrs || ''} autocomplete="off"></label>`;
    let inputs;
    if (form.kind === 'recam') inputs = field('hours', 'Hours', 'inputmode="decimal" size="6"');
    else if (form.kind === 'recut') inputs = field('sheets', 'Sheets', 'inputmode="numeric" size="6"');
    else {
      const sel = `<label class="vl-field">Item <select class="form-input" data-field="qbItem">${['', ...VPR.QB_ITEMS].map(i => `<option value="${esc(i)}"${(t.qbItem || '') === i ? ' selected' : ''}>${esc(i || 'Pick one')}</option>`).join('')}</select></label>`;
      inputs = `${field('description', 'Description', 'size="28"')}${sel}${field('quantity', 'Qty', 'inputmode="decimal" size="5"')}${field('rate', 'Rate', 'inputmode="decimal" size="7"')}`;
    }
    return `<div class="vl-form" data-vlform="1">${inputs}
      <button type="button" class="btn btn-primary btn-sm" data-act="vl-add" data-order="${esc(row.orderNum)}" data-kind="${esc(form.kind)}">Add</button>
      <button type="button" class="btn btn-outline btn-sm" data-act="vl-form-cancel">Cancel</button></div>`;
  }

  // Credit / $0 flags (display only; VanlabPricing.priceOrder decides what is allowed). A credit is a minus custom
  // line — allowed, since credits to VanLab happen — so it is labelled loudly in case the minus was a typo.
  const CREDIT_TAG = '<span class="vl-flag vl-flag--credit">Credit</span>';
  const ZERO_TAG = '<span class="vl-flag vl-flag--zero">$0 line</span>';
  const extraFlag = x => VPR.extraFlag(x);
  // "This bill has a credit of $X — check it's meant." as a table row ('tr') or a div; '' when the bill has no credit.
  function creditNoteHtml(lines, as) {
    const c = VPR.creditTotal(lines);
    if (!(c > 0)) return '';
    const text = esc(`This bill has a credit of ${fmtMoney(c)} — check it's meant.`);
    return as === 'tr' ? `<tr class="vl-credit-note"><td colspan="3">${text}</td></tr>` : `<p class="vl-credit-note">${text}</p>`;
  }

  function extraText(x) {
    if (!x) return '';
    if (x.kind === 'recam') return `Re-CAM · ${x.hours} h`;
    if (x.kind === 'recut') return `Recut · ${plural(x.sheets, 'sheet', 'sheets')}`;
    if (x.kind === 'custom') return `${x.description} · ${x.qbItem} · ${x.quantity} × ${fmtMoney(x.rate)}`;
    return String(x.kind || '');
  }

  function detailHtml(row, ui) {
    const order = esc(row.orderNum);
    let table = '';
    if (row.lines) {
      let lines = null;
      try { lines = IL.finalize(row, {}); } catch (e) { table = `<p class="billing-row-error">${esc(e.message || String(e))}</p>`; }
      if (lines) {
        const note = creditNoteHtml(lines, 'tr');
        table = `<table class="vl-table"><tbody>${lines.map(l => { const fl = VPR.lineFlag(l); return `<tr${fl === 'credit' ? ' class="vl-credit"' : ''}><td>${esc(l.description)}${fl === 'zero' ? ` ${ZERO_TAG}` : ''}</td><td class="vl-num">${esc(`${l.quantity} × ${fmtMoney(l.rate)}`)}</td><td class="vl-num">${esc(fmtMoney(l.amount))}</td></tr>`; }).join('')}
          ${note}<tr class="vl-total"><td>Total</td><td></td><td class="vl-num">${esc(fmtMoney(row.total))}</td></tr></tbody></table>`;
      }
    }
    const conflict = row.deliveryConflict ? `<p class="billing-row-error">${esc(row.deliveryConflict)}</p>` : '';
    const delivery = `<div class="vl-delivery">${DELIVERY_BUTTONS.map(([d, label]) =>
      `<button type="button" class="btn btn-sm ${row.delivery === d ? 'btn-primary' : 'btn-outline'}" data-act="vl-delivery" data-order="${order}" data-delivery="${d}" aria-pressed="${row.delivery === d ? 'true' : 'false'}">${label}</button>`).join(' ')}</div>`;
    const sheets = `<div class="vl-sheets">${(row.sheets || []).map(s =>
      `<label class="vl-sheet"><input type="checkbox" data-act="vl-crate" data-order="${order}" data-file="${esc(s.fileKey)}"${s.crate ? ' checked' : ''}> ${esc(s.sheetLabel || s.fileKey)} <span class="vl-sheet-tag">crate sheet</span></label>`).join('')}</div>`;
    const extras = (row.extras || []).length
      ? `<ul class="vl-extras">${row.extras.map((x, i) => `<li${extraFlag(x) === 'credit' ? ' class="vl-credit"' : ''}>${extraFlag(x) === 'credit' ? `${CREDIT_TAG} ` : ''}${esc(extraText(x))}${extraFlag(x) === 'zero' ? ` ${ZERO_TAG}` : ''} <button type="button" class="btn btn-outline btn-sm" data-act="vl-remove" data-order="${order}" data-index="${i}" aria-label="Remove this line">×</button></li>`).join('')}</ul>` : '';
    const adders = ['recam', 'recut', 'custom'].map(k =>
      `<button type="button" class="btn btn-outline btn-sm" data-act="vl-form" data-order="${order}" data-kind="${k}">${FORM_TITLES[k]}</button>`).join(' ');
    const form = ui.form && String(ui.form.order) === String(row.orderNum) ? formHtml(row, ui.form) : '';
    return `<div class="vl-detail">${table}${conflict}
      <div class="vl-label">How it goes out</div>${delivery}
      <div class="vl-label">Tick the crate sheets</div>${sheets}
      <div class="vl-label">Extra lines</div>${extras}<div class="vl-adders">${adders}</div>${form}</div>`;
  }

  function rowHtml(card, row, ui, billOk) {
    const order = esc(row.orderNum);
    const ready = row.state === 'ready';
    const openable = !NOT_OPENABLE.includes(row.state) && (row.sheets || []).length > 0;
    let line;
    if (row.state === 'checking') line = row.reason;
    else if (ready) {
      const k = (row.kitSheetKeys || []).length;
      line = [`Order ${row.orderNum}`, row.vanName, DELIVERY_WORDS[row.delivery] || row.delivery, plural(k, 'kit sheet', 'kit sheets'), fmtMoney(row.total)].filter(Boolean).join(' · ');
    } else line = `Order ${row.orderNum} · ${row.reason}`;
    const head = openable
      ? `<button type="button" class="billing-job-link" data-act="vl-open" data-order="${order}">${esc(line)}</button>`
      : `<span${ready ? '' : ' class="billing-row-state"'}>${esc(line)}</span>`;
    const open = ui.openOrder != null && String(ui.openOrder) === String(row.orderNum) && openable;
    const bill = ready
      ? `<button type="button" class="btn btn-primary btn-sm" data-act="vl-bill" data-order="${order}" data-ck="${esc(card.customerKey)}"${billOk ? '' : ' disabled'}>Bill</button>` : '';
    const check = CHECKABLE.includes(row.state)
      ? `<button type="button" class="btn btn-outline btn-sm" data-act="vl-check" data-order="${order}">Check again</button>` : '';
    return `<div class="billing-row billing-row--${esc(row.state)}" data-order="${order}">
      <div class="billing-row-main"><div>${head}</div></div>
      ${check}${bill}
      ${open ? `<div class="vl-detail-wrap">${detailHtml(row, ui)}</div>` : ''}
    </div>`;
  }

  // card: one card of VanlabBillingModel.build().cards. ui: { dataOk, openOrder, form, choices, message }.
  function cardHtml(card, ui) {
    ui = ui || {};
    const rows = card.rows || [];
    const ready = rows.filter(r => r.state === 'ready').length;
    const summary = card.startMissing ? 'VanLab start date not set' : `${plural(rows.length, 'order', 'orders')} · ${ready} ready`;
    const notes = [];
    if (card.startMissing) notes.push('Set the VanLab start date in Settings › Customers before billing VanLab here.');
    if (card.billedOutside) notes.push(`${VPR.CUSTOMER_NAME} is still set to Billed outside this app (Settings › Customers) — untick it to bill here.`);
    if (card.pricesError) notes.push(`Couldn't read the cost sheet — ${card.pricesError}.`);
    if (card.busyInvoice != null) notes.push(`Finish invoice ${card.busyInvoice} first — Imported OK or Cancel, at the top of this screen.`);
    const billOk = !!ui.dataOk && !card.startMissing && !card.billedOutside && !card.pricesError && card.busyInvoice == null;
    const noteHtml = notes.map(n => `<p class="billing-card-note vl-note">${esc(n)}</p>`).join('');
    const msg = ui.message ? `<p class="billing-row-error vl-message">${esc(ui.message)}</p>` : '';
    return `<section class="settings-card billing-card${rows.length ? '' : ' billing-card--empty'}" data-vanlab="1" data-ck="${esc(card.customerKey)}">
      <div class="billing-card-head"><div><h2 class="settings-card-title">${esc(card.customerName)}</h2><p class="settings-card-hint billing-card-summary">${esc(summary)}</p></div></div>
      ${noteHtml}${msg}${rows.map(r => rowHtml(card, r, ui, billOk)).join('')}</section>`;
  }

  /* ── The controller (per Billing visit) ── */
  function create() {
    let getIdToken = async () => '';
    let endpoint = null;
    let onChange = () => {};
    let gen = 0;               // bumped by reset(): a reply from an earlier visit is dropped
    let prices = null;         // null = loading | { error } | the prices
    let orders = {};           // orderNum -> the lookup result
    let inFlight = new Set();
    let seq = {};              // orderNum -> the latest request number; an older reply is ignored
    let choices = {};          // orderNum -> { delivery?, crate: { fileKey: bool }, extras: [] }
    let openOrder = null;
    let form = null;           // { order, kind, text }
    let message = '';

    const changed = () => { try { onChange(); } catch (e) { /* the screen's problem, not the controller's */ } };
    const entry = n => (choices[n] = choices[n] || { crate: {}, extras: [] });
    const failText = e => (e && e.message) || String(e || 'unknown error');

    function init(o) {
      o = o || {};
      if (o.getIdToken) getIdToken = o.getIdToken;
      if (o.endpoint) endpoint = o.endpoint;
      if (o.onChange) onChange = o.onChange;
      if (typeof o.nameWaitMs === 'number') nameWaitMs = o.nameWaitMs;
    }

    async function loadPrices() {
      const mine = gen;
      let result;
      try {
        const r = await endpoint.vanlabPrices(await getIdToken());
        result = r === null || r === undefined ? { error: NOT_SET_UP } : r;
      } catch (e) { result = { error: failText(e) }; }
      if (mine !== gen) return;
      prices = result;
      changed();
    }

    function reset() {
      gen++;
      prices = null; orders = {}; inFlight = new Set(); seq = {}; choices = {}; openOrder = null; form = null; message = '';
      return loadPrices();
    }

    // The kit buyer's name for the kit line, from the sticker lookup (the billing lookup doesn't carry it).
    // Never fails or holds up the order: no name, a conflict without one, any error, or no answer within
    // nameWaitMs is just '' (the kit line then reads as before).
    let nameWaitMs = 8000;
    function buyerNameWithin(n) {
      let timer;
      const late = new Promise(res => { timer = setTimeout(() => res(''), nameWaitMs); });
      return Promise.race([buyerNameOf(n), late]).finally(() => clearTimeout(timer));
    }
    async function buyerNameOf(n) {
      if (!endpoint || typeof endpoint.lookupOrder !== 'function') return '';
      try {
        const r = await endpoint.lookupOrder(n, await getIdToken());
        const c = r && (r.customer !== undefined ? r.customer : r.conflict && r.conflict.customer);
        return typeof c === 'string' ? c.trim() : '';
      } catch (e) { return ''; }
    }

    async function lookup(n) {
      const mine = gen;
      const req = seq[n] = (seq[n] || 0) + 1;
      inFlight.add(n);
      const name = buyerNameWithin(n);
      let result;
      try {
        const r = await endpoint.vanlabOrder(n, await getIdToken());
        result = r === null || r === undefined ? { error: NOT_SET_UP } : r;
      } catch (e) { result = { error: failText(e) }; }
      const buyerName = await name;
      if (buyerName && !result.error && !result.notFound) result = { ...result, buyerName };
      if (mine !== gen || seq[n] !== req) return;
      inFlight.delete(n);
      orders[n] = result;
      changed();
    }

    function ensureLookups(list) {
      const todo = [...new Set((list || []).map(String))].filter(n => !(n in orders) && !inFlight.has(n));
      return Promise.all(todo.map(lookup));
    }

    function checkAgain(n) {
      n = String(n);
      delete orders[n];
      inFlight.delete(n);
      return lookup(n);
    }

    const choicesOf = n => choices[String(n)];

    function toggleOpen(n) { n = String(n); openOrder = openOrder === n ? null : n; if (form && form.order !== n) form = null; message = ''; changed(); }
    function setDelivery(n, d) { if (!DELIVERIES.includes(d)) return; entry(String(n)).delivery = d; message = ''; changed(); }
    function setCrate(n, fileKey, on) { const e = entry(String(n)); e.crate = { ...e.crate, [fileKey]: !!on }; changed(); }

    const finite = v => typeof v === 'number' && Number.isFinite(v);
    function addExtra(n, x) {
      const refuse = text => { message = text; changed(); return false; };
      if (!x) return refuse('Nothing to add.');
      if (x.kind === 'recam') { if (!finite(x.hours)) return refuse('Type how many Re-CAM hours.'); }
      else if (x.kind === 'recut') { if (!finite(x.sheets)) return refuse('Type how many sheets were recut.'); }
      else if (x.kind === 'custom') {
        if (!String(x.description || '').trim()) return refuse('Type a description for the line.');
        if (!String(x.qbItem || '').trim()) return refuse('Pick the QuickBooks item for the line.');
        if (!finite(x.quantity)) return refuse('Type a quantity for the line.');
        if (!finite(x.rate)) return refuse('Type a rate for the line.');
      } else return refuse('Unknown kind of line.');
      const e = entry(String(n));
      e.extras = [...e.extras, { ...x }];
      message = '';
      changed();
      return true;
    }

    function removeExtra(n, index) {
      const e = choices[String(n)];
      if (!e) return;
      e.extras = e.extras.filter((_, i) => i !== index);
      changed();
    }

    function openForm(n, kind) { form = { order: String(n), kind, text: {} }; message = ''; changed(); }
    function setFormField(name, value) { if (form) form.text[name] = value; }   // no repaint: it would take the focus off the box
    function closeForm() { form = null; message = ''; changed(); }

    // Typed text (strings) -> numbers -> addExtra. A blank box is NaN, never 0.
    function submitForm(n, kind, fields) {
      const f = fields || {};
      const num = s => { const t = String(s == null ? '' : s).trim(); return t === '' ? NaN : Number(t); };
      let x;
      if (kind === 'recam') x = { kind, hours: num(f.hours) };
      else if (kind === 'recut') x = { kind, sheets: num(f.sheets) };
      else x = { kind: 'custom', description: String(f.description || ''), qbItem: String(f.qbItem || ''), quantity: num(f.quantity), rate: num(f.rate) };
      if (!addExtra(n, x)) return false;
      form = null;
      changed();
      return true;
    }

    // After a successful lock: the order's sheets are on an invoice now, so forget what was typed and looked up.
    function clearOrder(n) {
      n = String(n);
      delete choices[n]; delete orders[n]; inFlight.delete(n); seq[n] = (seq[n] || 0) + 1;
      if (openOrder === n) openOrder = null;
      if (form && form.order === n) form = null;
      message = '';
      changed();
    }

    const ui = dataOk => ({ dataOk: !!dataOk, openOrder, form, choices, message });

    return {
      init, reset, loadPrices, ensureLookups, checkAgain, choicesOf, toggleOpen, setDelivery, setCrate, addExtra, removeExtra,
      openForm, setFormField, closeForm, submitForm, clearOrder, ui, cardHtml,
      get prices() { return prices; }, get orders() { return orders; }, get openOrder() { return openOrder; },
      get form() { return form; }, get message() { return message; },
    };
  }

  const controller = create();
  controller.create = create;
  return controller;
})();

if (typeof module !== 'undefined' && module.exports) module.exports = VanlabCard;
