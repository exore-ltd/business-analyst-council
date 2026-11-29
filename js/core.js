/*
 * Business Analyst Council - core logic.
 * No DOM here: the same file runs in the browser (index.html) and in Node (tools/council-cli.js).
 * The OpenRouter key is passed in by the caller. It is only ever put in the Authorization header
 * of requests to openrouter.ai. Never log it, never put it in a URL or in a result object.
 */
(function (root) {
  'use strict';
  var BAC = root.BAC = root.BAC || {};

  var API = 'https://openrouter.ai/api/v1';
  var LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
  var TRIES = 2;
  var MAX_INFLIGHT_WAITS = 40;
  var MAX_TOKENS = 16000; // an analysis is about 2,500 tokens; the rest is room for thinking
  var CALL_TIMEOUT_MS = 6 * 60 * 1000;

  /* ------------------------------------------------------------------ models */

  function companyOf(m) {
    var n = m.name || '';
    var i = n.indexOf(':');
    if (i > 0) return n.slice(0, i).trim();
    return (m.id || '').split('/')[0];
  }

  function shortName(m) {
    var n = m.name || m.id;
    var i = n.indexOf(':');
    return (i > 0 ? n.slice(i + 1) : n).trim();
  }

  function priceOf(m) {
    // OpenRouter gives dollars per token as strings. Returns dollars per 1M tokens, or null if unknown.
    if (!m || !m.pricing) return null;
    var p = parseFloat(m.pricing.prompt), c = parseFloat(m.pricing.completion);
    if (!isFinite(p) || !isFinite(c) || p < 0 || c < 0) return null;
    return { input: p * 1e6, output: c * 1e6 };
  }

  var HIDDEN_MODEL = /(embed|rerank|transcri|guard|content[- ]safety|tts|whisper|asr)/i;

  async function fetchModels(fetchImpl) {
    var f = fetchImpl || fetch;
    var r = await f(API + '/models');
    if (!r.ok) throw new Error('OpenRouter model list: HTTP ' + r.status);
    var data = (await r.json()).data || [];
    return data.filter(function (m) {
      var a = m.architecture || {};
      var out = a.output_modalities || ['text'];
      var inp = a.input_modalities || ['text'];
      return out.indexOf('text') >= 0 && inp.indexOf('text') >= 0 &&
        m.id.indexOf(':batch') < 0 && m.id.charAt(0) !== '~' &&
        !HIDDEN_MODEL.test(m.id + ' ' + m.name);
    }).map(function (m) {
      return { id: m.id, name: m.name, context: m.context_length, pricing: m.pricing };
    });
  }

  /* --------------------------------------------------------------- one call */

  function sleep(ms, signal) {
    return new Promise(function (res, rej) {
      var t = setTimeout(res, ms);
      if (signal) signal.addEventListener('abort', function () { clearTimeout(t); rej(abortError()); }, { once: true });
    });
  }

  function abortError() { var e = new Error('Stopped'); e.name = 'AbortError'; return e; }

  function withTimeout(signal, ms) {
    if (typeof AbortSignal !== 'undefined' && AbortSignal.any && AbortSignal.timeout) {
      return AbortSignal.any(signal ? [signal, AbortSignal.timeout(ms)] : [AbortSignal.timeout(ms)]);
    }
    return signal;
  }

  // One request. Throws an Error with .status and .fatal (true for a bad key or no credits).
  async function chatOnce(opts) {
    var f = opts.fetchImpl || fetch;
    var r;
    try {
      r = await f(API + '/chat/completions', {
        method: 'POST',
        signal: withTimeout(opts.signal, CALL_TIMEOUT_MS),
        headers: {
          'Authorization': 'Bearer ' + opts.apiKey,
          'Content-Type': 'application/json',
          'X-Title': 'Business Analyst Council'
        },
        body: JSON.stringify({
          model: opts.model,
          messages: [{ role: 'system', content: opts.system }, { role: 'user', content: opts.user }],
          // Without a limit OpenRouter holds credit for the model's longest possible answer
          // (128K tokens of Claude Opus is about $2.56), so a small balance fails with 402.
          max_tokens: MAX_TOKENS
        })
      });
    } catch (e) {
      if (opts.signal && opts.signal.aborted) throw abortError();
      var ne = new Error(e && e.name === 'TimeoutError' ? 'No answer in time' : 'Network error');
      throw ne;
    }
    var text = await r.text();
    var data = null;
    try { data = JSON.parse(text); } catch (e) { /* not JSON */ }
    if (!r.ok || (data && data.error)) {
      var msg = (data && data.error && data.error.message) || ('HTTP ' + r.status);
      var err = new Error(msg);
      err.status = r.status || (data && data.error && data.error.code);
      if (err.status === 401) { err.fatal = true; err.message = 'OpenRouter did not accept the key. Check it and try again.'; }
      // 402 "in-flight": the balance is fine, but other calls of this run still hold credit. Wait, then try again.
      if (err.status === 402 && /in-flight/i.test(msg)) { err.inflight = true; err.message = 'Waiting for other calls to finish (OpenRouter holds credit while they run)'; throw err; }
      if (err.status === 402) { err.fatal = true; err.message = 'Not enough credits on your OpenRouter account for these models. OpenRouter holds up to $0.35 per call until the answer arrives, so keep at least $1 on the account. OpenRouter says: ' + msg.slice(0, 300); }
      throw err;
    }
    var choice = data && data.choices && data.choices[0];
    var content = choice && choice.message && choice.message.content;
    if (Array.isArray(content)) content = content.map(function (p) { return p.text || ''; }).join('');
    if (!content || !String(content).trim()) throw new Error('Empty answer');
    return { text: String(content).trim(), usage: data.usage || null, model: data.model };
  }

  // Up to TRIES attempts. Returns {ok, text, usage, ms, error, tries}.
  async function chat(opts, onRetry) {
    var t0 = Date.now(), last = null, usage = emptyUsage(), waits = 0;
    for (var i = 1; i <= TRIES; i++) {
      try {
        var res = await chatOnce(opts);
        addUsage(usage, res.usage);
        return { ok: true, text: res.text, usage: usage, ms: Date.now() - t0, tries: i };
      } catch (e) {
        if (e.name === 'AbortError' || e.fatal) throw e;
        if (e.inflight && waits < MAX_INFLIGHT_WAITS) {
          // Does not use up a try. Up to 40 waits of 10-20 s, so about 10 minutes.
          waits++; i--;
          if (onRetry) onRetry(e);
          await sleep(10000 + Math.random() * 10000, opts.signal);
          continue;
        }
        if (e.inflight) { e.fatal = true; e.message = 'Not enough credits on your OpenRouter account to run these models together. Add credits or use fewer models.'; throw e; }
        last = e;
        if (i < TRIES) {
          if (onRetry) onRetry(e);
          await sleep(e.status === 429 ? 10000 : 3000, opts.signal);
        }
      }
    }
    return { ok: false, error: last ? last.message : 'No answer', usage: usage, ms: Date.now() - t0, tries: TRIES };
  }

  function emptyUsage() { return { prompt: 0, completion: 0, cost: 0, costKnown: true }; }
  function addUsage(total, u) {
    if (!u) { total.costKnown = false; return; }
    total.prompt += u.prompt_tokens || u.prompt || 0;
    total.completion += u.completion_tokens || u.completion || 0;
    if (typeof u.cost === 'number') total.cost += u.cost; else total.costKnown = false;
  }

  /* ----------------------------------------------------------- section parse */

  var ANALYST_SECTIONS = [
    { key: '0', title: 'Bottom line', re: /bottom\s*line/i },
    { key: 'A', title: 'What I understood', re: /what\s+i\s+understood/i },
    { key: 'B', title: 'Things that do not fit together', re: /(do\s*not|don.t)\s+fit/i },
    { key: 'C', title: 'What is missing', re: /what\s+is\s+missing|what.s\s+missing/i },
    { key: 'D', title: 'Cheapest path', re: /cheapest\s+path/i },
    { key: 'E', title: 'Keep / Later / Not sure', re: /keep\s*\/\s*later/i },
    { key: 'F', title: 'Questions for the owner', re: /questions\s+for/i }
  ];

  var CHAIRMAN_SECTIONS = [
    { key: '1', title: 'Where the council agrees', re: /council\s+agrees/i },
    { key: '2', title: 'Where the council does not agree', re: /(does\s+not|doesn.t)\s+agree|need\s+to\s+think/i },
    { key: '3', title: 'First version: Keep / Later / Not sure', re: /keep/i },
    { key: '4', title: 'Questions for you', re: /questions\s+for\s+you/i },
    { key: '5', title: 'What the council could not check', re: /could\s+not\s+check|couldn.t\s+check/i }
  ];

  // Finds the format headings in a model answer. Returns {preface, sections:{key:text}, found:n, ok:bool}.
  function parseSections(text, spec) {
    var lines = text.split('\n');
    var marked = /^[\s#>*_]*([0-9A-F])\s*[.):]\s*[*_]*\s*(.*)$/;
    var heading = /^\s*(#{1,6}\s+|\*\*|__)/;
    var current = null, out = {}, preface = [], found = 0, seen = {};
    lines.forEach(function (line) {
      var hit = null, m = line.match(marked);
      if (m) {
        spec.forEach(function (s) { if (!hit && s.key === m[1] && s.re.test(m[2])) hit = s; });
      }
      if (!hit && heading.test(line) && line.replace(/[#*_\s]/g, '').length < 60) {
        spec.forEach(function (s) { if (!hit && !seen[s.key] && s.re.test(line) && line.match(/^[\s#*_]*(\w)/)) hit = s; });
      }
      // A plain line with no number or markup ("Where the council agrees"): only the next sections in
      // order, and only when the line carries most of the section title, so a list line is never taken.
      if (!hit && /^\s*[A-Za-z]/.test(line) && line.trim().length < 80) {
        var words = function (t) { return t.toLowerCase().match(/[a-z]+/g) || []; };
        spec.forEach(function (s, i) {
          if (hit || seen[s.key] || !s.re.test(line)) return;
          if (current && spec.findIndex(function (x) { return x.key === current; }) >= i) return;
          var tw = words(s.title), lw = words(line);
          var share = tw.filter(function (w) { return lw.indexOf(w) >= 0; }).length / tw.length;
          if (share >= 0.6 && lw.length <= tw.length + 9) hit = s;
        });
      }
      if (hit && !seen[hit.key]) {
        seen[hit.key] = true; found++; current = hit.key; out[current] = [];
        // keep text that follows the heading on the same line, e.g. "0. Bottom line: ..."
        var mt = line.match(hit.re), tail = '';
        if (mt) {
          var after = line.slice(mt.index + mt[0].length);
          var colon = after.indexOf(':'), bold = after.search(/\*\*|__/);
          if (colon >= 0 && (bold < 0 || colon < bold + 3)) tail = after.slice(colon + 1);
          else if (bold >= 0) tail = after.slice(bold + 2);
        }
        tail = tail.replace(/^[\s*_]+/, '').trim();
        if (tail) out[current].push(tail);
        return;
      }
      if (current) out[current].push(line); else preface.push(line);
    });
    var sections = {};
    Object.keys(out).forEach(function (k) { sections[k] = out[k].join('\n').trim(); });
    return { preface: preface.join('\n').trim(), sections: sections, found: found, ok: found >= Math.ceil(spec.length * 0.6) };
  }

  /* ------------------------------------------------------------------ labels */

  function shuffled(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // order: list of analyst indexes in label order. Returns {letter: analystIndex}.
  function labelMap(order) {
    var m = {};
    order.forEach(function (idx, pos) { m[LETTERS[pos]] = idx; });
    return m;
  }

  // Replaces "Analysis B", "Analyses A and C" using map {letter: idx}.
  // render(idx) gives the new text for one letter; keepWord keeps "Analysis"/"Analyses".
  function replaceLabels(text, map, render, keepWord) {
    // Only 'and' / '&' / 'or' join labels. Commas are not used: 'Analysis A, E' means analysis A, section E.
    var re = /\b(Analys[ie]s)\s+([A-F](?:\s+(?:and|&|or)\s+[A-F])*)\b/g;
    var one = function (l) { return keepWord ? 'Analysis ' + render(map[l]) : render(map[l]); };
    return text.split('\n').map(function (line) {
      if (/FINAL RANKING/i.test(line)) {
        // ranking line may use bare letters: "FINAL RANKING: B, A, C". One pass, so nothing is replaced twice.
        var head = line.match(/^.*FINAL RANKING\s*:?/i)[0];
        return head + line.slice(head.length).replace(/\b(?:Analysis\s+)?([A-F])\b/g, function (all, l) { return l in map ? one(l) : all; });
      }
      return line.replace(re, function (all, word, group) {
        var letters = group.match(/[A-F]/g) || [];
        if (!letters.every(function (l) { return l in map; })) return all;
        var replaced = group.replace(/\b[A-F]\b/g, function (l) { return render(map[l]); });
        return keepWord ? word + ' ' + replaced : replaced;
      });
    }).join('\n');
  }

  function parseRanking(text, map) {
    var lines = text.split('\n'), idx = -1;
    for (var i = lines.length - 1; i >= 0; i--) if (/FINAL RANKING/i.test(lines[i])) { idx = i; break; }
    if (idx < 0) return [];
    var body = lines[idx].replace(/^.*FINAL RANKING\s*:?/i, '');
    if (!/[A-F]/.test(body.replace(/Analysis/gi, '')) && lines[idx + 1]) body = lines.slice(idx + 1, idx + 8).join(' ');
    var order = [], re = /\b(?:Analysis\s+)?([A-F])\b/g, m;
    while ((m = re.exec(body))) {
      if (m[1] in map && order.indexOf(map[m[1]]) < 0) order.push(map[m[1]]);
    }
    return order;
  }

  function countChecks(text) {
    var c = { agree: 0, disagree: 0, notSure: 0 };
    (text.match(/\b(DISAGREE|AGREE|NOT SURE)\b/g) || []).forEach(function (w) {
      if (w === 'AGREE') c.agree++; else if (w === 'DISAGREE') c.disagree++; else c.notSure++;
    });
    return c;
  }

  /* ------------------------------------------------------------------- votes */

  var STOP = { a: 1, an: 1, the: 1, for: 1, of: 1, to: 1, and: 1, on: 1, in: 1, with: 1, by: 1, from: 1, it: 1, its: 1, itself: 1, our: 1, your: 1, any: 1, new: 1, feature: 1, features: 1, tool: 1 };
  // Same meaning, different word: "phone app" and "mobile app" are one feature.
  var SAME = { mobile: 'phone', cell: 'phone', smartphone: 'phone', closeout: 'close', billing: 'invoice', bill: 'invoice' };
  function tokens(s) {
    return (s.toLowerCase().match(/[a-z0-9]+/g) || []).filter(function (w) { return !STOP[w]; })
      .map(function (w) { w = SAME[w] || w; return w.replace(/(ing|es|s|e)$/, '') || w; });
  }
  function similarity(a, b) {
    var ta = tokens(a), tb = tokens(b);
    if (!ta.length || !tb.length) return 0;
    var common = ta.filter(function (w) { return tb.indexOf(w) >= 0; }).length;
    // One shared word out of two is not enough ("technician phone closeout" is not "ratings for technicians").
    if (common === 1 && Math.min(ta.length, tb.length) > 1) return 0.3;
    return common / Math.min(ta.length, tb.length) + common / Math.max(ta.length, tb.length) / 10;
  }

  function wantedFeatures(description) {
    var m = description.match(/(?:wanted\s+)?features?\s*(?:wanted|we want|list)?\s*:\s*([^\n]+)/i);
    if (!m) return [];
    return m[1].replace(/\.\s*$/, '').split(/\s*[,;]\s*|\s+and\s+(?=[a-z])/i)
      .map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 1; });
  }

  var VERDICT = '(keep|later|not\\s+sure|not\\s+now|not\\s+needed|defer|cut|drop|skip|remove)';
  function normVerdict(v) {
    v = v.toLowerCase().replace(/\s+/g, ' ');
    if (v === 'keep') return 'Keep';
    if (v === 'not sure') return 'Not sure';
    if (/^(not needed|cut|drop|skip|remove)$/.test(v)) return 'Cut';
    return 'Later';
  }
  function cleanFeature(s) {
    return s.replace(/[*_`"|]/g, '').replace(/^[\s\-–—•\d.)]+/, '').replace(/[\s:–—\-]+$/, '').trim();
  }

  // Splits "customer list and job calendar (why); phone app, photos and invoice (why)" into feature names.
  // Only the first name of the line may become a row of its own when it matches no wanted feature
  // (extra: true); the rest count only if they match one, so reasons after a comma do not become features.
  function featureItems(text) {
    var out = [];
    text = text.replace(/\([^)]*\)/g, ' ').replace(/"([^"]*)"/g, '$1');
    text.split(/\s*;\s*/).forEach(function (seg, gi) {
      seg.split(/\.\s+(?=[A-Z`"*_])/).forEach(function (sentence, si) {
        var head = sentence.split(/\s+[—–]\s+|:\s|\s-\s/)[0];
        head.split(/\s*,\s*|\s+(?:and|&)\s+/i).forEach(function (p, pi) {
          p = cleanFeature(p.replace(/\.\s*$/, ''));
          // "rent as it is" means: do not build it, so it is not a vote for the feature.
          if (/\b(as it is|as they are|as is|as today|unchanged)\b/i.test(p)) return;
          if (p && p.length < 80) out.push({ feature: p, extra: gi === 0 && si === 0 && pi === 0 });
        });
      });
    });
    return out;
  }

  // Returns [{feature, verdict, extra}] from section E text.
  function parseVerdicts(eText) {
    var res = [], current = null;
    var startsWith = new RegExp('^[\\s\\-*•\\d.)|]*[*_]*\\s*' + VERDICT + '\\b[*_]*\\s*[:—–\\-|]?\\s*(.*)$', 'i');
    var after = new RegExp('^(.*?)\\s*(?:—|–|-|:|\\|)\\s*[*_]*\\s*' + VERDICT + '\\b', 'i');
    function add(text, v) { featureItems(text).forEach(function (it) { it.verdict = v; res.push(it); }); }
    eText.split('\n').forEach(function (raw) {
      var line = raw.trim();
      if (!line || /^\|?\s*:?-{3,}/.test(line)) return;
      if (/^\|?\s*feature\s*\|/i.test(line)) return;
      var m = line.match(startsWith);
      if (m) {
        var v = normVerdict(m[1]), rest = m[2].replace(/^[*_\s]+/, '');
        if (!rest) { current = v; return; }
        add(rest, v);
        return;
      }
      m = line.match(after);
      if (m && cleanFeature(m[1])) {
        var v2 = normVerdict(m[2]);
        featureItems(m[1]).forEach(function (it) { it.verdict = v2; it.extra = true; res.push(it); });
        return;
      }
      if (current && /^[\-*•\d]/.test(line)) {
        var f = cleanFeature(line.split(/\s+[—–]\s+|:\s|\(|;|\s-\s/)[0]);
        if (f && f.length < 80) res.push({ feature: f, verdict: current, extra: true });
      }
    });
    return res;
  }

  // analyses: [{ok, sections}] by analyst index. Returns {rows:[{feature, verdicts:{idx:v}, counts}], wanted}.
  function countVotes(description, analyses) {
    var wanted = wantedFeatures(description);
    var rows = wanted.map(function (w) { return { feature: w, fromDescription: true, verdicts: {} }; });
    analyses.forEach(function (a, idx) {
      if (!a.ok) return;
      var e = a.parsed && a.parsed.sections.E;
      if (!e) return;
      parseVerdicts(e).forEach(function (item) {
        var best = null, bestScore = 0;
        rows.forEach(function (r) {
          var s = similarity(item.feature, r.feature);
          if (s > bestScore) { bestScore = s; best = r; }
        });
        if (!best || bestScore < 0.5) {
          if (item.extra === false) return;
          best = { feature: item.feature, fromDescription: false, verdicts: {} };
          rows.push(best);
        }
        if (!(idx in best.verdicts)) best.verdicts[idx] = item.verdict;
      });
    });
    rows = rows.filter(function (r) { return r.fromDescription || Object.keys(r.verdicts).length; });
    rows.forEach(function (r) {
      r.counts = { Keep: 0, Later: 0, 'Not sure': 0, Cut: 0 };
      Object.keys(r.verdicts).forEach(function (k) { r.counts[r.verdicts[k]]++; });
    });
    return { rows: rows, wanted: wanted };
  }

  /* ---------------------------------------------------------------- messages */

  function fence(s) { return '"""\n' + s.trim() + '\n"""'; }

  function crossCheckMessage(description, analyses, order) {
    var parts = ['THE OWNER\'S DESCRIPTION', fence(description), '',
      'ANALYSES (labels are random; you do not know who wrote which)'];
    order.forEach(function (idx, pos) {
      parts.push('', 'Analysis ' + LETTERS[pos], fence(analyses[idx].text));
    });
    return parts.join('\n');
  }

  function voteTableText(votes, labelOf, okIdx) {
    var head = '| Feature | ' + okIdx.map(labelOf).join(' | ') + ' | Keep | Later | Not sure | Cut |';
    var sep = '|' + new Array(okIdx.length + 6).join('---|');
    var rows = votes.rows.map(function (r) {
      return '| ' + r.feature + (r.fromDescription ? '' : ' (not in the wanted list)') + ' | ' +
        okIdx.map(function (i) { return r.verdicts[i] || '-'; }).join(' | ') + ' | ' +
        r.counts.Keep + ' | ' + r.counts.Later + ' | ' + r.counts['Not sure'] + ' | ' + r.counts.Cut + ' |';
    });
    return [head, sep].concat(rows).join('\n');
  }

  function chairmanMessage(ctx) {
    var p = ['THE OWNER\'S DESCRIPTION', fence(ctx.description), '',
      'ANALYSES (' + ctx.okIdx.length + ' analysts answered; labels are random)'];
    ctx.order.forEach(function (idx, pos) {
      p.push('', 'Analysis ' + LETTERS[pos], fence(ctx.analyses[idx].text));
    });
    p.push('', 'CROSS-CHECKS (each analyst checked all analyses; labels are already changed to the ones above)');
    var n = 0;
    ctx.crossTexts.forEach(function (t) { n++; p.push('', 'Cross-check ' + n, fence(t)); });
    if (!ctx.crossTexts.length) p.push('(none arrived)');
    p.push('', 'VOTES FROM SECTION E, COUNTED BY CODE (use these numbers as they are)', voteTableText(ctx.votes, ctx.labelOf, ctx.okIdx));
    if (ctx.rankingText) p.push('', 'RANKING FROM CROSS-CHECKS (average place, 1 = most useful): ' + ctx.rankingText);
    var missing = [];
    if (ctx.missingAnalyses) missing.push(ctx.missingAnalyses + ' analysis(es) did not arrive: no answer after 2 tries.');
    if (ctx.missingChecks) missing.push(ctx.missingChecks + ' cross-check(s) did not arrive: no answer after 2 tries.');
    if (missing.length) p.push('', 'MISSING', missing.join('\n'));
    return p.join('\n');
  }

  /* ------------------------------------------------------------------- run */

  /*
   * opts: {description, analysts:[model], chairman:model, prompts:{analyst,crosscheck,chairman}
   *        (each {instructions, format}), apiKey, signal, fetchImpl, onEvent(ev), customPrompts}
   * Events: {type:'stage', stage}, {type:'call', stage, slot, status, ms, error}, {type:'usage', usage, calls, plannedCalls}
   */
  async function runCouncil(opts) {
    var emit = opts.onEvent || function () {};
    var N = opts.analysts.length;
    var usage = emptyUsage(), calls = 0, planned = 2 * N + 1;
    var started = Date.now();
    function sys(p) { return p.instructions.trim() + '\n\n' + p.format.trim(); }
    function track(res) {
      calls++;
      usage.prompt += res.usage.prompt; usage.completion += res.usage.completion; usage.cost += res.usage.cost;
      if (!res.usage.costKnown) usage.costKnown = false;
      emit({ type: 'usage', usage: usage, calls: calls, plannedCalls: planned });
    }
    async function call(stage, slot, model, system, user) {
      emit({ type: 'call', stage: stage, slot: slot, status: 'reading' });
      var res = await chat({ model: model.id, system: system, user: user, apiKey: opts.apiKey, signal: opts.signal, fetchImpl: opts.fetchImpl },
        function (e) { emit({ type: 'call', stage: stage, slot: slot, status: 'retry', error: e.message }); });
      track(res);
      emit({ type: 'call', stage: stage, slot: slot, status: res.ok ? 'done' : 'failed', ms: res.ms, error: res.error });
      return res;
    }

    var result = {
      version: 1, startedAt: new Date(started).toISOString(), description: opts.description,
      customPrompts: !!opts.customPrompts,
      analysts: opts.analysts.map(function (m) { return { model: m }; }),
      chairman: { model: opts.chairman }, crosschecks: []
    };

    // Stage 1
    emit({ type: 'stage', stage: 1 });
    var s1 = sys(opts.prompts.analyst);
    // opts.stage1 (tuning only): saved analyses to reuse, so a round changes only stages 2 and 3.
    await Promise.all(opts.analysts.map(function (m, i) {
      var saved = opts.stage1 && opts.stage1[i];
      var p = saved ? Promise.resolve({ ok: saved.ok, text: saved.text, ms: 0, usage: emptyUsage(), error: saved.error })
        : call(1, i, m, s1, opts.description);
      return p.then(function (r) {
        var a = result.analysts[i];
        a.ok = r.ok; a.ms = r.ms; a.usage = r.usage;
        if (r.ok) { a.text = r.text; a.parsed = parseSections(r.text, ANALYST_SECTIONS); } else a.error = r.error;
      });
    }));
    var okIdx = [];
    result.analysts.forEach(function (a, i) { if (a.ok) okIdx.push(i); });
    if (okIdx.length < 2) {
      var e = new Error('Only ' + okIdx.length + ' of ' + N + ' models answered. The council needs at least 2 analyses to check each other.');
      e.result = result; throw e;
    }
    planned = N + okIdx.length + 1;
    emit({ type: 'usage', usage: usage, calls: calls, plannedCalls: planned });

    // Stage 2: every model that answered checks all analyses, in its own random order.
    emit({ type: 'stage', stage: 2 });
    var s2 = sys(opts.prompts.crosscheck);
    // opts.stage2 (tuning only): saved cross-checks to reuse when only the chairman prompt changes.
    if (opts.stage2) {
      opts.stage2.forEach(function (c) { result.crosschecks.push(JSON.parse(JSON.stringify(c))); });
    } else await Promise.all(okIdx.map(function (i) {
      var order = shuffled(okIdx), map = labelMap(order);
      return call(2, i, opts.analysts[i], s2, crossCheckMessage(opts.description, result.analysts, order)).then(function (r) {
        var c = { reviewer: i, labels: map, ok: r.ok, ms: r.ms, usage: r.usage };
        if (r.ok) { c.rawText = r.text; c.ranking = parseRanking(r.text, map); c.counts = countChecks(r.text); } else c.error = r.error;
        result.crosschecks.push(c);
      });
    }));
    result.crosschecks.sort(function (a, b) { return a.reviewer - b.reviewer; });

    // Aggregate ranking: average place.
    var places = {};
    result.crosschecks.forEach(function (c) {
      (c.ranking || []).forEach(function (idx, pos) { (places[idx] = places[idx] || []).push(pos + 1); });
    });
    result.ranking = Object.keys(places).map(function (k) {
      var v = places[k]; return { idx: +k, avg: v.reduce(function (s, x) { return s + x; }, 0) / v.length, votes: v.length };
    }).sort(function (a, b) { return a.avg - b.avg; });

    // Votes from section E, counted by code.
    result.votes = countVotes(opts.description, result.analysts);

    // Stage 3: chairman sees new random labels, no model names.
    emit({ type: 'stage', stage: 3 });
    var cOrder = shuffled(okIdx), cMap = labelMap(cOrder), toLetter = {};
    Object.keys(cMap).forEach(function (l) { toLetter[cMap[l]] = l; });
    var labelOf = function (idx) { return 'Analysis ' + toLetter[idx]; };
    var crossTexts = result.crosschecks.filter(function (c) { return c.ok; }).map(function (c) {
      return replaceLabels(c.rawText, c.labels, function (idx) { return toLetter[idx]; }, true);
    });
    var rankingText = result.ranking.map(function (r) { return labelOf(r.idx) + ' ' + r.avg.toFixed(1); }).join(', ');
    var msg = chairmanMessage({
      description: opts.description, analyses: result.analysts, order: cOrder, okIdx: okIdx, crossTexts: crossTexts,
      votes: result.votes, labelOf: labelOf, rankingText: rankingText,
      missingAnalyses: N - okIdx.length, missingChecks: result.crosschecks.filter(function (c) { return !c.ok; }).length
    });
    var r3 = await call(3, 0, opts.chairman, sys(opts.prompts.chairman), msg);
    var ch = result.chairman;
    ch.ok = r3.ok; ch.ms = r3.ms; ch.labels = cMap; ch.usage = r3.usage;
    if (r3.ok) {
      ch.rawText = r3.text;
      ch.text = namesInText(r3.text, cMap, result.analysts);
      ch.parsed = parseSections(ch.text, CHAIRMAN_SECTIONS);
    } else ch.error = r3.error;

    result.crosschecks.forEach(function (c) { if (c.ok) c.text = namesInText(c.rawText, c.labels, result.analysts); });

    result.finishedAt = new Date().toISOString();
    result.ms = Date.now() - started;
    result.usage = usage; result.calls = calls;
    return result;
  }

  function namesInText(text, map, analysts) {
    return replaceLabels(text, map, function (idx) { return shortName(analysts[idx].model); }, false);
  }

  /* --------------------------------------------------------------- estimate */

  // Output includes the model's thinking. Measured on the Recommended set, test 4, 29.11.2026:
  // analyses 1,500-8,900 tokens, cross-checks 1,500-6,300, chairman 4,600.
  var EST_OUT = { analyst: 5000, crosscheck: 4000, chairman: 5000 };
  function tok(s) { return Math.ceil((s || '').length / 3.6); }

  // Returns dollars, 0 for all-free, or null when a price is unknown.
  function estimateCost(models, chairman, prompts, description) {
    var all = models.concat([chairman]), unknown = false;
    all.forEach(function (m) { if (!priceOf(m)) unknown = true; });
    if (unknown) return null;
    var N = models.length, d = tok(description), analysisTok = 1800, checkTok = 1000;
    var sys = function (p) { return tok(p.instructions) + tok(p.format); };
    var total = 0;
    models.forEach(function (m) {
      var p = priceOf(m);
      total += (sys(prompts.analyst) + d) * p.input / 1e6 + EST_OUT.analyst * p.output / 1e6;
      total += (sys(prompts.crosscheck) + d + N * analysisTok) * p.input / 1e6 + EST_OUT.crosscheck * p.output / 1e6;
    });
    var c = priceOf(chairman);
    total += (sys(prompts.chairman) + d + N * (analysisTok + checkTok) + 400) * c.input / 1e6 + EST_OUT.chairman * c.output / 1e6;
    return total;
  }

  /* ---------------------------------------------------------- safe markdown */

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function inline(s) {
    // s is already escaped. Only our own tags are added. Links stay plain text on purpose.
    return s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_]+)__/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\*)/g, '$1<em>$2</em>');
  }

  // Markdown subset -> HTML. Everything is escaped first, so model text can never add tags or scripts.
  function renderMarkdown(md) {
    var lines = esc(md || '').replace(/\r/g, '').split('\n');
    var html = [], i = 0;
    function isTable(l) { return /^\s*\|.*\|\s*$/.test(l); }
    while (i < lines.length) {
      var l = lines[i];
      if (!l.trim()) { i++; continue; }
      var h = l.match(/^\s*(#{1,6})\s+(.*)$/);
      if (h) { var lv = Math.min(6, h[1].length + 2); html.push('<h' + lv + '>' + inline(h[2].replace(/#+\s*$/, '')) + '</h' + lv + '>'); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { html.push('<hr>'); i++; continue; }
      if (isTable(l) && lines[i + 1] && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        var cells = function (row) { return row.trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return inline(c.trim()); }); };
        var t = '<div class="table-wrap"><table><thead><tr>' + cells(l).map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr></thead><tbody>';
        i += 2;
        while (i < lines.length && isTable(lines[i])) {
          t += '<tr>' + cells(lines[i]).map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; i++;
        }
        html.push(t + '</tbody></table></div>'); continue;
      }
      if (/^\s*&gt;/.test(l)) {
        var q = [];
        while (i < lines.length && /^\s*&gt;/.test(lines[i])) { q.push(lines[i].replace(/^\s*&gt;\s?/, '')); i++; }
        html.push('<blockquote>' + q.map(inline).join('<br>') + '</blockquote>'); continue;
      }
      var li = /^\s*([-*+•]|\d+[.)])\s+(.*)$/;
      if (li.test(l)) {
        var ordered = /^\s*\d/.test(l), items = [];
        while (i < lines.length && (li.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
          var mm = lines[i].match(li);
          if (mm) items.push(mm[2]);
          else items[items.length - 1] += '<br>' + lines[i].trim();
          i++;
        }
        var tag = ordered ? 'ol' : 'ul';
        html.push('<' + tag + '>' + items.map(function (x) { return '<li>' + inline(x) + '</li>'; }).join('') + '</' + tag + '>');
        continue;
      }
      var para = [];
      while (i < lines.length && lines[i].trim() && !li.test(lines[i]) && !/^\s*#{1,6}\s/.test(lines[i]) && !isTable(lines[i]) && !/^\s*&gt;/.test(lines[i])) {
        para.push(lines[i].trim()); i++;
      }
      html.push('<p>' + inline(para.join('<br>')) + '</p>');
    }
    return html.join('\n');
  }

  /* ------------------------------------------------------------- .md report */

  function money(x) { return x < 0.01 && x > 0 ? '$' + x.toFixed(4) : '$' + x.toFixed(2); }
  function mins(ms) { var s = Math.round(ms / 1000); return Math.floor(s / 60) + ' min ' + (s % 60) + ' s'; }

  function voteTableMarkdown(result) {
    var okIdx = [];
    result.analysts.forEach(function (a, i) { if (a.ok) okIdx.push(i); });
    return voteTableText(result.votes, function (i) { return shortName(result.analysts[i].model); }, okIdx);
  }

  function costText(result) {
    if (!result.usage) return 'unknown';
    if (result.usage.cost === 0 && result.usage.costKnown) return '$0';
    return money(result.usage.cost) + (result.usage.costKnown ? '' : ' (part unknown)');
  }

  function reportMarkdown(result) {
    var out = [];
    var names = result.analysts.map(function (a) { return shortName(a.model); });
    // Model text sits under "##"/"###" headings, so its own headings start at "####".
    function sub(t) { return t.replace(/^(#{1,3})(?=\s)/gm, '####'); }
    out.push('# Business Analyst Council - report', '');
    out.push(result.analysts.length + ' models: ' + names.join(', ') + '. Chairman: ' + shortName(result.chairman.model) + '.');
    out.push(result.calls + ' AI calls, ' + mins(result.ms) + ', cost ' + costText(result) + '. ' + result.startedAt.slice(0, 16).replace('T', ' ') + ' UTC.');
    if (result.customPrompts) out.push('', '_Custom prompt used._');
    var missing = missingNotes(result);
    if (missing.length) out.push('', missing.map(function (m) { return '> ' + m; }).join('\n'));
    out.push('', '## Chairman report', '');
    if (result.chairman.ok) out.push(sub(result.chairman.text)); else out.push('The chairman did not answer after 2 tries. The analyses and cross-checks are below.');
    out.push('', '### Votes counted by code (section E of each analysis)', '', voteTableMarkdown(result));
    result.analysts.forEach(function (a) {
      out.push('', '## Analysis: ' + a.model.name, '');
      out.push(a.ok ? sub(a.text) : 'No answer after 2 tries.');
    });
    out.push('', '## Cross-checks', '');
    if (result.ranking && result.ranking.length) {
      out.push('Average place from the cross-checks (1 = most useful): ' +
        result.ranking.map(function (r) { return names[r.idx] + ' ' + r.avg.toFixed(1); }).join(', ') + '.', '');
    }
    result.crosschecks.forEach(function (c) {
      out.push('### Cross-check by ' + result.analysts[c.reviewer].model.name, '');
      out.push(c.ok ? sub(c.text) : 'No answer after 2 tries.', '');
    });
    out.push('## Your description', '', result.description, '');
    out.push('---', 'The council asks the questions. The decision about what you really need is still yours.');
    out.push('', 'Made with Business Analyst Council. Idea from Andrej Karpathy\'s LLM Council. Code written from scratch.');
    return out.join('\n');
  }

  function missingNotes(result) {
    var notes = [];
    result.analysts.forEach(function (a) {
      if (a.ok === false) notes.push(a.model.name + ' did not answer (no answer after 2 tries). Its analysis is missing.');
    });
    (result.crosschecks || []).forEach(function (c) {
      if (!c.ok) notes.push(result.analysts[c.reviewer].model.name + ' did not send its cross-check.');
    });
    if (result.chairman && result.chairman.ok === false) notes.push('The chairman (' + result.chairman.model.name + ') did not answer. There is no chairman report.');
    return notes;
  }

  BAC.core = {
    LETTERS: LETTERS, ANALYST_SECTIONS: ANALYST_SECTIONS, CHAIRMAN_SECTIONS: CHAIRMAN_SECTIONS,
    companyOf: companyOf, shortName: shortName, priceOf: priceOf, fetchModels: fetchModels,
    runCouncil: runCouncil, parseSections: parseSections, parseVerdicts: parseVerdicts, countVotes: countVotes,
    wantedFeatures: wantedFeatures, replaceLabels: replaceLabels, parseRanking: parseRanking,
    estimateCost: estimateCost, renderMarkdown: renderMarkdown, esc: esc,
    reportMarkdown: reportMarkdown, voteTableMarkdown: voteTableMarkdown, missingNotes: missingNotes,
    costText: costText, money: money, mins: mins
  };
})(typeof window !== 'undefined' ? window : globalThis);
