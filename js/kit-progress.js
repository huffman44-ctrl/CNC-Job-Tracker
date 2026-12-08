/**
 * KitProgress — pure logic for the Kit progress card on VanLab job screens (spec .scratch/kit-progress).
 *   STEPS                                  [{ key, title }] — the five steps in display order
 *   stepsFor(noCrate)                      the steps a kit has: an install (noCrate true) drops cutCrate + buildCrate — it reuses a shop crate
 *   noCrateFrom(jobDoc)                    true only when jobDoc.kitProgress.noCrate === true (the stored install mark)
 *   noCrateAction(delivery, stored)        'set' | 'clear' | null — keeps the stored mark in step with the order's delivery
 *                                          ('install' sets; 'ship' / 'pickup' / null clear; undefined = the lookup didn't say, leave it)
 *   cutKitState(sheets, completions)       { done, cut, total, at, by } — sheets = [{ fileKey }], completions = { fileKey: record }
 *                                          done = >=1 sheet and every sheet cut (any record not in-progress); at = latest completedAt as epoch ms
 *                                          (null if unreadable), by = that sheet's operator ('Someone' if blank)
 *   progressFrom(jobDoc)                   the four hand-ticked { at, by } records from jobDoc.kitProgress; malformed ones dropped
 *   cutKitCopyAction(derived, stored)      the CRM copy of "Cut the kit": { action:'write', record:{at,by,auto:true} } | { action:'clear' } | null
 *                                          (null = leave it; also null when done but at is unreadable — nothing honest to store)
 *   stepView(key, rec, cutState, now)      { key, title, done, auto, note, canUndo } for one row
 *   views(progress, cutState, now, noCrate) the stepViews of stepsFor(noCrate), in order
 *   summary(views)                         { count, allDone } — allDone = every row shown is done
 *   kitsToPack(jobDocs)                    [{ jobKey, jobName, orderNum, count, total }] — job docs ({ id, ...data }) with kitProgress.orderNum whose steps are not all done;
 *                                          done here = the hand steps AND the stored cutKit copy (the only cut signal without loading sheets); total = 3 with the
 *                                          noCrate mark, else 5 (crate ticks on a no-crate kit don't count); sorted by orderNum (numeric), then jobName
 * No DOM, no Firestore, no clock. Browser global `KitProgress`; module.exports for node --test.
 */
const KitProgress = (() => {
  const VB = (typeof VanlabBar !== 'undefined') ? VanlabBar : require('./vanlab-bar.js');
  const STEPS = [
    { key: 'cutKit', title: 'Cut the kit' },
    { key: 'cutCrate', title: 'Cut the crate' },
    { key: 'buildCrate', title: 'Build the crate' },
    { key: 'packKit', title: 'Pack the kit' },
    { key: 'packHardware', title: 'Pack the hardware' },
  ];
  const HAND = STEPS.slice(1).map(s => s.key);
  const CRATE = ['cutCrate', 'buildCrate'];

  function stepsFor(noCrate) {
    return noCrate === true ? STEPS.filter(s => !CRATE.includes(s.key)) : STEPS.slice();
  }

  function noCrateFrom(jobDoc) {
    return !!(jobDoc && jobDoc.kitProgress && typeof jobDoc.kitProgress === 'object' && jobDoc.kitProgress.noCrate === true);
  }

  function noCrateAction(delivery, stored) {
    if (delivery === undefined) return null;
    const want = delivery === 'install';
    if (want === (stored === true)) return null;
    return want ? 'set' : 'clear';
  }

  function cutKitState(sheets, completions) {
    const list = sheets || [];
    const comps = completions || {};
    let cut = 0, lastAt = null, lastBy = null;
    for (const s of list) {
      const rec = comps[s.fileKey];
      // Same rule as app.js isCompleted(): any record that isn't in-progress is cut
      // (old records from before the 3-state workflow have no status at all).
      if (!rec || typeof rec !== 'object' || rec.status === 'in-progress') continue;
      cut++;
      const t = rec.completedAt ? new Date(rec.completedAt).getTime() : NaN;
      if (Number.isFinite(t) && (lastAt === null || t >= lastAt)) {
        lastAt = t;
        lastBy = String(rec.operator || '').trim() || 'Someone';
      }
    }
    const done = list.length > 0 && cut === list.length;
    return { done, cut, total: list.length, at: done ? lastAt : null, by: done ? (lastBy || 'Someone') : null };
  }

  function progressFrom(jobDoc) {
    const raw = (jobDoc && jobDoc.kitProgress && typeof jobDoc.kitProgress === 'object') ? jobDoc.kitProgress : {};
    const out = {};
    for (const key of HAND) {
      const r = raw[key];
      if (r && typeof r === 'object' && Number.isFinite(r.at)) out[key] = VB.record(r.by, r.at);
    }
    return out;
  }

  function cutKitCopyAction(derived, stored) {
    const d = derived || {};
    const has = !!(stored && typeof stored === 'object');
    if (d.done) {
      if (!Number.isFinite(d.at)) return null;
      if (has && stored.at === d.at && stored.by === d.by && stored.auto === true) return null;
      return { action: 'write', record: { at: d.at, by: d.by, auto: true } };
    }
    return has ? { action: 'clear' } : null;
  }

  function stepView(key, rec, cutState, now) {
    const step = STEPS.find(s => s.key === key);
    if (!step) throw new Error('unknown kit step: ' + key);
    if (key === 'cutKit') {
      const c = cutState || { done: false, cut: 0, total: 0 };
      let note;
      if (c.done) {
        const sheets = 'All ' + c.total + ' sheet' + (c.total === 1 ? '' : 's') + ' Complete';
        note = c.at === null ? sheets : sheets + ' · last one ' + c.by + ', ' + VB.when(c.at, now);
      } else {
        note = c.cut + ' of ' + c.total + ' sheets Complete';
      }
      return { key, title: step.title, done: !!c.done, auto: true, note, canUndo: false };
    }
    if (!rec) return { key, title: step.title, done: false, auto: false, note: 'Tap when done', canUndo: false };
    return { key, title: step.title, done: true, auto: false, note: rec.by + ', ' + VB.when(rec.at, now), canUndo: true };
  }

  function views(progress, cutState, now, noCrate) {
    return stepsFor(noCrate).map(s => stepView(s.key, (progress || {})[s.key] || null, cutState, now));
  }

  function summary(vs) {
    const count = vs.filter(v => v.done).length;
    return { count, allDone: vs.length > 0 && count === vs.length };
  }

  function kitsToPack(jobDocs) {
    const out = [];
    for (const d of Array.isArray(jobDocs) ? jobDocs : []) {
      if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id) continue;
      const kp = d.kitProgress;
      if (!kp || typeof kp !== 'object' || typeof kp.orderNum !== 'string' || !kp.orderNum) continue;
      if (typeof d.jobName !== 'string' || !d.jobName) continue;   // nothing to open it by
      const cut = (kp.cutKit && typeof kp.cutKit === 'object' && Number.isFinite(kp.cutKit.at)) ? 1 : 0;
      const steps = stepsFor(noCrateFrom(d)).map(s => s.key);
      const count = Object.keys(progressFrom(d)).filter(k => steps.includes(k)).length + cut;
      if (count >= steps.length) continue;
      out.push({ jobKey: d.id, jobName: d.jobName, orderNum: kp.orderNum, count, total: steps.length });
    }
    return out.sort((a, b) => (Number(a.orderNum) - Number(b.orderNum)) || a.orderNum.localeCompare(b.orderNum) || a.jobName.localeCompare(b.jobName));
  }

  return { STEPS, stepsFor, noCrateFrom, noCrateAction, cutKitState, progressFrom, cutKitCopyAction, stepView, views, summary, kitsToPack };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = KitProgress;
