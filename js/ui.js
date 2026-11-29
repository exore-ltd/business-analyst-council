/*
 * Business Analyst Council - page logic.
 * Model text is only put on the page through BAC.core.renderMarkdown (escapes everything first)
 * or textContent. The key lives only in page memory (the input field): never stored, never logged.
 */
(function () {
  'use strict';
  var CFG = window.BAC_CONFIG, CORE = window.BAC.core, DEFAULTS = window.BAC.PROMPTS;
  var KEY_STORE = 'bac_key'; // only used to clear a key stored by an earlier version
  var PROMPT_STORE = 'bac_prompt_';
  var STAGES = ['analyst', 'crosscheck', 'chairman'];

  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k]; // only ever given output of renderMarkdown or our own strings
      else if (k === 'class') e.className = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }

  var state = {
    mode: 'recommended', count: 4, slots: [], chairman: null,
    models: [], byId: {}, modelsLoaded: false,
    controller: null, result: null, lastScreen: 'setup', promptTab: 'analyst'
  };

  /* ------------------------------------------------------------ screens */

  function show(name) {
    ['setup', 'progress', 'report', 'prompts'].forEach(function (s) { $('screen-' + s).hidden = s !== name; });
    if (name !== 'prompts') state.lastScreen = name;
    window.scrollTo(0, 0);
  }

  /* ------------------------------------------------------------ prompts */

  function storedPrompt(stage) {
    try { return localStorage.getItem(PROMPT_STORE + stage); } catch (e) { return null; }
  }
  function effectivePrompts() {
    var out = {};
    STAGES.forEach(function (s) {
      var custom = storedPrompt(s);
      out[s] = { instructions: custom != null ? custom : DEFAULTS[s].instructions, format: DEFAULTS[s].format };
    });
    return out;
  }
  function anyCustom() {
    return STAGES.some(function (s) { var c = storedPrompt(s); return c != null && c !== DEFAULTS[s].instructions; });
  }

  function renderPromptTabs() {
    var tabs = $('prompt-tabs'); tabs.textContent = '';
    STAGES.forEach(function (s) {
      tabs.appendChild(el('button', { type: 'button', role: 'tab', class: s === state.promptTab ? 'on' : '', text: DEFAULTS[s].title,
        onclick: function () { state.promptTab = s; renderPromptTabs(); } }));
    });
    var s = state.promptTab, d = DEFAULTS[s], custom = storedPrompt(s);
    var isCustom = custom != null && custom !== d.instructions;
    $('prompt-title').textContent = d.title;
    $('prompt-badge').textContent = isCustom ? 'Custom' : 'Default';
    $('prompt-badge').className = 'badge' + (isCustom ? ' custom' : '');
    $('prompt-text').value = custom != null ? custom : d.instructions;
    $('prompt-format').textContent = d.format;
    $('prompt-saved').textContent = '';
    fillList($('prompt-safe'), d.safe); fillList($('prompt-keep'), d.keep);
  }
  function fillList(ul, items) { ul.textContent = ''; (items || []).forEach(function (t) { ul.appendChild(el('li', { text: t })); }); }

  /* ------------------------------------------------------------- models */

  function fmtCtx(n) {
    if (!n) return '?';
    if (n >= 1e6) return (Math.round(n / 1e5) / 10) + 'M';
    return Math.round(n / 1000) + 'K';
  }
  function fmtPrice(x) { return x === 0 ? '0' : (x < 1 ? x.toFixed(2) : (Math.round(x * 100) / 100).toString()); }
  function modelOf(id) { return state.byId[id] || { id: id, name: id, context: null, pricing: null }; }
  function setOf() { return CFG.sets[state.mode]; }
  function setIds() { var s = setOf(); return s.models.concat(s.extra || []); }

  function infoFor(id) {
    var m = modelOf(id), p = CORE.priceOf(m), box = el('div', { class: 'model-info' });
    var parts = [CORE.companyOf(m), 'context ' + fmtCtx(m.context)];
    if (!state.byId[id]) parts = ['not in the OpenRouter list right now'];
    else if (p && p.input === 0 && p.output === 0) parts.push('free');
    else if (p) parts.push('$' + fmtPrice(p.input) + ' / $' + fmtPrice(p.output) + ' per 1M tokens in / out');
    else parts.push('price unknown');
    box.appendChild(document.createTextNode(parts.join(' · ')));
    var train = CFG.trainsOnText[id];
    if (train) box.appendChild(el('span', { class: 'train', text: train }));
    else if (/:free$/.test(id)) box.appendChild(el('span', { class: 'train', text: 'Free version: the provider may keep or use your text.' }));
    return box;
  }

  function buildSelect(selected) {
    var sel = el('select');
    var rec = el('optgroup', { label: 'Recommended (' + setOf().label + ')' });
    var seen = {};
    setIds().concat([setOf().chairman]).forEach(function (id) {
      if (seen[id]) return; seen[id] = true;
      rec.appendChild(optionFor(modelOf(id)));
    });
    sel.appendChild(rec);
    var groups = {};
    state.models.forEach(function (m) {
      if (seen[m.id]) return;
      var c = CORE.companyOf(m); (groups[c] = groups[c] || []).push(m);
    });
    Object.keys(groups).sort(function (a, b) { return a.localeCompare(b); }).forEach(function (c) {
      var g = el('optgroup', { label: c });
      groups[c].sort(function (a, b) { return a.name.localeCompare(b.name); }).forEach(function (m) { g.appendChild(optionFor(m)); });
      sel.appendChild(g);
    });
    if (!seen[selected] && !state.byId[selected]) sel.appendChild(optionFor(modelOf(selected)));
    sel.value = selected;
    return sel;
  }
  function optionFor(m) {
    var p = CORE.priceOf(m), suffix = '';
    if (p && (p.input > 0 || p.output > 0)) suffix = '  ·  $' + fmtPrice(p.input) + ' / $' + fmtPrice(p.output);
    return el('option', { value: m.id, text: m.name + suffix });
  }

  function resetSlots() {
    var ids = setIds();
    state.count = setOf().defaultCount;
    state.slots = ids.slice(0, state.count);
    state.chairman = setOf().chairman;
  }

  function nextModelForSlot() {
    var used = state.slots;
    var cand = setIds().filter(function (id) { return used.indexOf(id) < 0; });
    if (cand.length) return cand[0];
    var any = state.models.filter(function (m) { return used.indexOf(m.id) < 0; });
    return any.length ? any[0].id : setIds()[0];
  }

  function renderCouncil() {
    $('mode').querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === state.mode); });
    $('count').textContent = state.count;
    $('count-minus').disabled = state.count <= CFG.minModels;
    $('count-plus').disabled = state.count >= CFG.maxModels;
    $('free-note').hidden = state.mode !== 'free';

    var slots = $('slots'); slots.textContent = '';
    state.slots.forEach(function (id, i) {
      var sel = buildSelect(id);
      sel.id = 'slot-' + i;
      sel.addEventListener('change', function () { state.slots[i] = sel.value; renderCouncil(); });
      slots.appendChild(el('div', { class: 'slot' }, [el('label', { for: sel.id, text: 'Model ' + (i + 1) }), sel, infoFor(id)]));
    });

    // company check
    var byCompany = {};
    state.slots.forEach(function (id) { var c = CORE.companyOf(modelOf(id)); byCompany[c] = (byCompany[c] || 0) + 1; });
    var note = $('company-note'); note.textContent = '';
    var dupe = Object.keys(byCompany).filter(function (c) { return byCompany[c] > 1; });
    var sameModel = state.slots.some(function (id, i) { return state.slots.indexOf(id) !== i; });
    if (sameModel) note.appendChild(el('div', { class: 'warn', text: 'The same model is picked twice. Pick a different model for each place.' }));
    else if (dupe.length) {
      dupe.forEach(function (c) {
        var n = byCompany[c], word = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'][n] || n;
        // Free: the user cannot pick another company, because few free models answer reliably (tested 29.11.2026).
        var text = state.mode === 'free'
          ? 'Free set: right now only a few companies offer free models that answer reliably, so ' + String(word).toLowerCase() + ' of these models come from ' + c + '. They may make the same mistakes. For a stronger check, use Recommended.'
          : word + ' models from ' + c + '. Models from one company often make the same mistakes, so they catch fewer of each other\'s errors. Pick another company if you can.';
        note.appendChild(el('div', { class: 'warn', text: text }));
      });
    } else {
      note.appendChild(el('div', { class: 'info', text: Object.keys(byCompany).length + ' different companies. Their models make different mistakes, so they check each other better.' }));
    }

    var chair = $('chairman'), fresh = buildSelect(state.chairman);
    chair.textContent = '';
    Array.prototype.slice.call(fresh.childNodes).forEach(function (n) { chair.appendChild(n); });
    chair.value = state.chairman;
    var ci = $('chairman-info'); ci.textContent = ''; ci.appendChild(infoFor(state.chairman));

    renderCost();
    var n = state.count;
    $('run-note').textContent = 'With ' + n + ' models: ' + (2 * n + 1) + ' AI calls (' + n + ' analyses, ' + n + ' cross-checks, 1 chairman). Usually 2 to 6 minutes.';
  }

  function renderCost() {
    var box = $('cost'); box.textContent = '';
    var models = state.slots.map(modelOf), chair = modelOf(state.chairman);
    var est = CORE.estimateCost(models, chair, effectivePrompts(), $('description').value || ' '.repeat(1500));
    var line;
    if (est === null) line = 'Estimated cost of this run: unknown (a price is missing in the OpenRouter list).';
    else if (est === 0) line = 'Estimated cost of this run: $0 (free models). Free models have daily limits on OpenRouter.';
    else {
      var lo = est * 0.5, hi = est * 1.5;
      line = 'Estimated cost of this run: about ' + CORE.money(lo) + ' to ' + CORE.money(hi) + '. Rough: it depends on how long the models think. The real cost from OpenRouter is shown during the run.';
    }
    box.appendChild(document.createTextNode(line));
  }

  async function loadModels() {
    $('models-error').hidden = true;
    try {
      state.models = await CORE.fetchModels();
      state.byId = {};
      state.models.forEach(function (m) { state.byId[m.id] = m; });
      state.modelsLoaded = true;
      var missing = setIds().concat([setOf().chairman]).filter(function (id) { return !state.byId[id]; });
      if (missing.length) {
        $('models-error').hidden = false;
        $('models-error').textContent = 'Not in the OpenRouter list right now: ' + missing.join(', ') + '. Pick another model for that place.';
      }
    } catch (e) {
      $('models-error').hidden = false;
      $('models-error').textContent = 'Could not load the model list from OpenRouter. Check your internet connection. Prices are unknown until it loads. ';
      $('models-error').appendChild(el('button', { type: 'button', class: 'link', text: 'Try again', onclick: function () { loadModels(); } }));
    }
    renderCouncil();
  }

  /* --------------------------------------------------------------- setup */

  function updateCounter() {
    var n = $('description').value.length;
    $('counter').textContent = n.toLocaleString('en-US').replace(/,/g, ' ') + ' / ' + CFG.maxChars.toLocaleString('en-US').replace(/,/g, ' ');
    $('counter').classList.toggle('over', n >= CFG.maxChars);
  }

  function setupError(msg) {
    var box = $('setup-error');
    box.hidden = !msg; box.textContent = msg || '';
    if (msg) window.scrollTo(0, 0);
  }

  function validate() {
    var d = $('description').value.trim();
    if (d.length < 80) return 'Please describe the project first: how the work goes now, what should change, and the features you want.';
    if (!$('apikey').value.trim()) return 'Please paste your OpenRouter key in step 2.';
    if (state.slots.some(function (id, i) { return state.slots.indexOf(id) !== i; })) return 'The same model is picked twice. Pick a different model for each place.';
    return null;
  }

  /* ------------------------------------------------------------ progress */

  var prog = null, timer = null;

  function startProgress() {
    prog = { stage: 1, rows: { 1: {}, 2: {}, 3: {} }, t0: Date.now(), usage: null, calls: 0, planned: 2 * state.count + 1 };
    renderProgress();
    timer = setInterval(renderStats, 1000);
  }

  function rowName(stage, slot) {
    return stage === 3 ? 'Chairman: ' + modelOf(state.chairman).name : modelOf(state.slots[slot]).name;
  }

  function onEvent(ev) {
    if (ev.type === 'stage') {
      prog.stage = ev.stage;
      var slots = ev.stage === 3 ? [0] : state.slots.map(function (_, i) { return i; });
      if (ev.stage === 2) slots = slots.filter(function (i) { return prog.rows[1][i] && prog.rows[1][i].status === 'done'; });
      slots.forEach(function (i) { prog.rows[ev.stage][i] = prog.rows[ev.stage][i] || { status: 'waiting' }; });
    } else if (ev.type === 'call') {
      prog.rows[ev.stage][ev.slot] = { status: ev.status, ms: ev.ms };
    } else if (ev.type === 'usage') {
      prog.usage = ev.usage; prog.calls = ev.calls; prog.planned = ev.plannedCalls;
    }
    renderProgress();
  }

  function renderProgress() {
    document.querySelectorAll('#stages .stage').forEach(function (s) {
      var n = +s.dataset.stage;
      s.classList.toggle('active', n === prog.stage);
      s.classList.toggle('done', n < prog.stage);
    });
    var ul = $('calls'); ul.textContent = '';
    var rows = prog.rows[prog.stage];
    Object.keys(rows).forEach(function (slot) {
      var r = rows[slot], st;
      if (r.status === 'done') st = 'Done · ' + Math.round(r.ms / 1000) + ' s';
      else if (r.status === 'failed') st = 'No answer after 2 tries. The council goes on without it.';
      else if (r.status === 'retry') st = 'No answer yet, trying again...';
      else if (r.status === 'reading') st = 'Reading...';
      else st = 'Waiting';
      ul.appendChild(el('li', null, [el('span', { text: rowName(prog.stage, +slot) }), el('span', { class: 'st ' + r.status, text: st })]));
    });
    renderStats();
  }

  function renderStats() {
    if (!prog) return;
    var u = prog.usage, box = $('stats'); box.textContent = '';
    var cost = !u ? '$0' : (u.cost === 0 && u.costKnown ? '$0' : CORE.money(u.cost) + (u.costKnown ? '' : '+'));
    [['Calls', prog.calls + ' of ' + prog.planned],
     ['Tokens', u ? (u.prompt + u.completion).toLocaleString('en-US') : '0'],
     ['Cost', cost],
     ['Time', clock(Date.now() - prog.t0)]].forEach(function (p) {
      box.appendChild(el('span', null, [p[0] + ': ', el('b', { text: p[1] })]));
    });
  }
  function clock(ms) { var s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  function stopTimer() { if (timer) clearInterval(timer); timer = null; }

  async function run() {
    var err = validate();
    if (err) { setupError(err); return; }
    setupError(null);
    var analysts = state.slots.map(modelOf), chairman = modelOf(state.chairman);
    state.controller = new AbortController();
    show('progress');
    startProgress();
    try {
      var result = await CORE.runCouncil({
        description: $('description').value.trim(), analysts: analysts, chairman: chairman,
        prompts: effectivePrompts(), customPrompts: anyCustom(),
        apiKey: $('apikey').value.trim(), signal: state.controller.signal, onEvent: onEvent
      });
      stopTimer();
      state.result = result;
      renderReport(result);
      show('report');
    } catch (e) {
      stopTimer();
      state.controller.abort(); // a fatal error (bad key, no credits) stops the calls still running
      show('setup');
      if (e.name !== 'AbortError') setupError(e.message || 'Something went wrong.');
    } finally {
      state.controller = null;
    }
  }

  /* -------------------------------------------------------------- report */

  var reportTab = 'chairman';

  function md(text) { return el('div', { class: 'md', html: CORE.renderMarkdown(text) }); }

  function renderReport(r) {
    var names = r.analysts.map(function (a) { return CORE.shortName(a.model); });
    $('report-meta').textContent = r.analysts.length + ' models + chairman ' + CORE.shortName(r.chairman.model) +
      ' · ' + r.calls + ' AI calls · ' + CORE.mins(r.ms) + ' · cost ' + CORE.costText(r);
    $('report-desc').textContent = r.description; $('report-desc').hidden = true;
    var badges = $('report-badges'); badges.textContent = '';
    if (r.customPrompts) badges.appendChild(el('span', { class: 'badge custom', text: 'Custom prompt used' }));
    var miss = $('report-missing'); miss.textContent = '';
    CORE.missingNotes(r).forEach(function (n) { miss.appendChild(el('div', { class: 'warn', text: n })); });
    reportTab = 'chairman';
    renderReportTabs(r, names);
  }

  function renderReportTabs(r, names) {
    var tabs = $('report-tabs'); tabs.textContent = '';
    var list = [['chairman', 'Chairman report']];
    r.analysts.forEach(function (a, i) { list.push(['a' + i, a.model.name]); });
    list.push(['checks', 'Cross-checks']);
    list.forEach(function (t) {
      tabs.appendChild(el('button', { type: 'button', role: 'tab', class: t[0] === reportTab ? 'on' : '', text: t[1],
        onclick: function () { reportTab = t[0]; renderReportTabs(r, names); } }));
    });
    var panel = $('report-panel'); panel.textContent = '';
    if (reportTab === 'chairman') panel.appendChild(chairmanPanel(r, names));
    else if (reportTab === 'checks') panel.appendChild(checksPanel(r, names));
    else panel.appendChild(analystPanel(r.analysts[+reportTab.slice(1)]));
  }

  function voteTable(r, names) {
    var okIdx = [];
    r.analysts.forEach(function (a, i) { if (a.ok) okIdx.push(i); });
    var head = el('tr', null, [el('th', { text: 'Feature' })].concat(okIdx.map(function (i) { return el('th', { text: names[i] }); }))
      .concat([el('th', { text: 'Votes' })]));
    var body = el('tbody');
    r.votes.rows.forEach(function (row) {
      var cells = [el('td', { text: row.feature + (row.fromDescription ? '' : ' (not in your list)') })];
      okIdx.forEach(function (i) {
        var v = row.verdicts[i] || '-';
        cells.push(el('td', { class: v === 'Keep' ? 'v-keep' : (v === 'Later' || v === 'Cut') ? 'v-later' : v === 'Not sure' ? 'v-notsure' : '', text: v }));
      });
      var c = row.counts, total = okIdx.length, parts = [];
      ['Keep', 'Later', 'Not sure', 'Cut'].forEach(function (k) { if (c[k]) parts.push(k + ' ' + c[k] + ' of ' + total); });
      cells.push(el('td', { class: 'votes', text: parts.join(', ') || '-' }));
      body.appendChild(el('tr', null, cells));
    });
    return el('div', { class: 'table-wrap' }, [el('table', null, [el('thead', null, [head]), body])]);
  }

  function chairmanPanel(r, names) {
    var box = el('div');
    var ch = r.chairman;
    if (!ch.ok) {
      box.appendChild(el('div', { class: 'warn big', text: 'The chairman did not answer after 2 tries. The vote table, the analyses and the cross-checks are still here.' }));
      box.appendChild(el('div', { class: 'section-card' }, [el('h3', { text: 'First version: Keep / Later / Not sure' }), voteTable(r, names)]));
      return box;
    }
    var p = ch.parsed;
    if (!p.ok) {
      box.appendChild(el('div', { class: 'section-card' }, [md(ch.text)]));
      box.appendChild(el('div', { class: 'section-card' }, [el('h3', { text: 'Votes counted by code' }), voteTable(r, names)]));
      return box;
    }
    if (p.preface) box.appendChild(el('div', { class: 'section-card' }, [md(p.preface)]));
    CORE.CHAIRMAN_SECTIONS.forEach(function (s) {
      var text = p.sections[s.key] || '';
      var card = el('div', { class: 'section-card' + (s.key === '2' ? ' think' : '') });
      card.appendChild(el('h3', null, [el('span', { class: 'snum', text: s.key }), s.title]));
      if (s.key === '2') card.appendChild(el('div', { class: 'think-title', text: 'This is where you need to think' }));
      if (s.key === '3') {
        card.appendChild(voteTable(r, names));
        if (text) card.appendChild(el('div', { class: 'chair-note' }, [md(text)]));
      } else card.appendChild(text ? md(text) : el('p', { class: 'muted', text: 'The chairman wrote nothing here.' }));
      box.appendChild(card);
    });
    return box;
  }

  function analystPanel(a) {
    var box = el('div');
    if (!a.ok) { box.appendChild(el('div', { class: 'warn big', text: a.model.name + ': no answer after 2 tries. ' + (a.error || '') })); return box; }
    var p = a.parsed;
    if (!p.ok) { box.appendChild(el('div', { class: 'section-card' }, [md(a.text)])); return box; }
    if (p.preface) box.appendChild(el('div', { class: 'info' }, [md(p.preface)]));
    CORE.ANALYST_SECTIONS.forEach(function (s) {
      if (!(s.key in p.sections)) return;
      box.appendChild(el('div', { class: 'section-card' }, [el('h3', null, [el('span', { class: 'snum', text: s.key }), s.title]), md(p.sections[s.key])]));
    });
    return box;
  }

  function checksPanel(r, names) {
    var box = el('div');
    if (r.ranking && r.ranking.length) {
      var ol = el('ol');
      r.ranking.forEach(function (x) { ol.appendChild(el('li', { text: names[x.idx] + ' - average place ' + x.avg.toFixed(1) + ' (' + x.votes + ' rankings)' })); });
      box.appendChild(el('div', { class: 'section-card' }, [el('h3', { text: 'Most useful analysis, by the cross-checks' }), ol,
        el('p', { class: 'muted small', text: 'Each model ranked all analyses without knowing who wrote which, its own included. Labels were changed to model names by the code, not by a model.' })]));
    }
    r.crosschecks.forEach(function (c) {
      var card = el('div', { class: 'section-card' });
      card.appendChild(el('h3', { text: 'Cross-check by ' + r.analysts[c.reviewer].model.name }));
      if (!c.ok) { card.appendChild(el('p', { class: 'muted', text: 'No answer after 2 tries.' })); box.appendChild(card); return; }
      card.appendChild(el('div', { class: 'counts' }, [
        el('span', { text: 'Agree ' + c.counts.agree }), el('span', { text: 'Disagree ' + c.counts.disagree }), el('span', { text: 'Not sure ' + c.counts.notSure })]));
      if (c.ranking && c.ranking.length) card.appendChild(el('p', null, [el('strong', { text: 'FINAL RANKING: ' }), c.ranking.map(function (i) { return names[i]; }).join(' > ')]));
      var det = el('details'); det.appendChild(el('summary', { text: 'Full cross-check' })); det.appendChild(md(c.text));
      card.appendChild(det);
      box.appendChild(card);
    });
    return box;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    var ta = el('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } finally { ta.remove(); }
    return Promise.resolve();
  }
  function flash(btn, text) { var old = btn.textContent; btn.textContent = text; setTimeout(function () { btn.textContent = old; }, 1600); }

  /* ---------------------------------------------------------------- init */

  function setLink(a, url) { if (url) a.href = url; else a.hidden = true; }

  function init() {
    setLink($('link-guide'), CFG.links.guide);
    setLink($('link-github'), CFG.links.github);
    setLink($('link-key'), CFG.links.keyHelp);
    setLink($('link-prompts-gh'), CFG.links.prompts || (CFG.links.github ? CFG.links.github.replace(/\/$/, '') + '/tree/main/prompts' : ''));

    var ex = $('examples');
    CFG.examples.forEach(function (x) {
      ex.appendChild(el('button', { type: 'button', class: 'chip', text: x.label, onclick: function () { $('description').value = x.text; updateCounter(); renderCost(); } }));
    });
    $('description').addEventListener('input', function () { updateCounter(); renderCost(); });
    updateCounter();

    // The key lives only in the input field (page memory). It is never stored, so a reload or a
    // closed tab removes it, and no other page from the same origin can read it later.
    // Remove a key that an earlier version kept in sessionStorage.
    try { sessionStorage.removeItem(KEY_STORE); } catch (e) { /* storage off */ }
    $('apikey').value = '';

    $('mode').addEventListener('click', function (e) {
      var m = e.target.dataset && e.target.dataset.mode;
      if (!m || m === state.mode) return;
      state.mode = m; resetSlots(); renderCouncil();
    });
    $('count-minus').addEventListener('click', function () { if (state.count > CFG.minModels) { state.count--; state.slots.pop(); renderCouncil(); } });
    $('count-plus').addEventListener('click', function () { if (state.count < CFG.maxModels) { state.slots.push(nextModelForSlot()); state.count++; renderCouncil(); } });
    $('chairman').addEventListener('change', function () { state.chairman = $('chairman').value; renderCouncil(); });

    $('run').addEventListener('click', run);
    $('stop').addEventListener('click', function () { if (state.controller) state.controller.abort(); });

    $('copy').addEventListener('click', function () { copyText(CORE.reportMarkdown(state.result)).then(function () { flash($('copy'), 'Copied'); }); });
    $('download').addEventListener('click', function () {
      var blob = new Blob([CORE.reportMarkdown(state.result)], { type: 'text/markdown' });
      var a = el('a', { href: URL.createObjectURL(blob), download: 'council-report-' + state.result.startedAt.slice(0, 10) + '.md' });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    });
    $('new-run').addEventListener('click', function () { show('setup'); });
    $('toggle-desc').addEventListener('click', function () { $('report-desc').hidden = !$('report-desc').hidden; });

    $('brand').addEventListener('click', function (e) { e.preventDefault(); if (!state.controller) show('setup'); });
    $('link-prompts').addEventListener('click', function (e) { e.preventDefault(); if (state.controller) return; renderPromptTabs(); show('prompts'); });
    $('prompts-back').addEventListener('click', function () { show(state.lastScreen === 'progress' ? 'setup' : state.lastScreen); renderCost(); });
    $('prompt-save').addEventListener('click', function () {
      var s = state.promptTab, v = $('prompt-text').value;
      try {
        if (v.trim() === DEFAULTS[s].instructions.trim()) localStorage.removeItem(PROMPT_STORE + s);
        else localStorage.setItem(PROMPT_STORE + s, v);
        renderPromptTabs(); $('prompt-saved').textContent = 'Saved in this browser.';
      } catch (e) { $('prompt-saved').textContent = 'This browser does not allow saving here.'; }
    });
    $('prompt-reset').addEventListener('click', function () {
      try { localStorage.removeItem(PROMPT_STORE + state.promptTab); } catch (e) { /* ignore */ }
      renderPromptTabs(); $('prompt-saved').textContent = 'Back to the default.';
    });

    resetSlots();
    renderCouncil();
    loadModels();
  }

  // For checking the report page without spending money: window.BAC.ui.showResult(savedResultJson)
  window.BAC.ui = { showResult: function (r) { state.result = r; renderReport(r); show('report'); } };

  init();
})();
