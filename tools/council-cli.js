#!/usr/bin/env node
/*
 * Run the council from the command line, with the same code as the page.
 * For developers and for tuning the prompts. Needs Node 20+.
 *
 *   OPENROUTER_API_KEY=... node tools/council-cli.js --set free --test 4
 *   node tools/council-cli.js --set recommended --n 4 --file my-description.txt --out runs/my-run
 *   node tools/council-cli.js --models openai/gpt-6.2-sol,google/gemini-4-hydrogen,x-ai/grok-4.7 --chairman anthropic/claude-opus-5.5 --test 1
 *
 * The key is read from OPENROUTER_API_KEY or from a .env file in the project folder. It is never printed.
 * Writes result.json and report.md to --out (default runs/<date>-<set>-<test>).
 */
'use strict';
var fs = require('fs'), path = require('path');
var ROOT = path.join(__dirname, '..');

globalThis.window = globalThis;
require(path.join(ROOT, 'config.js'));
require(path.join(ROOT, 'prompts', 'prompts.js'));
require(path.join(ROOT, 'js', 'core.js'));
var CFG = globalThis.BAC_CONFIG, CORE = globalThis.BAC.core, PROMPTS = globalThis.BAC.PROMPTS;

function args() {
  var a = {}, v = process.argv.slice(2);
  for (var i = 0; i < v.length; i++) if (v[i].slice(0, 2) === '--') { a[v[i].slice(2)] = (v[i + 1] && v[i + 1].slice(0, 2) !== '--') ? v[++i] : true; }
  return a;
}

function readKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY.trim();
  var f = path.join(ROOT, '.env');
  if (fs.existsSync(f)) {
    var line = fs.readFileSync(f, 'utf8').split('\n').find(function (l) { return /^OPENROUTER_API_KEY=/.test(l); });
    if (line) return line.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

function promptsFrom(dir) {
  // Optional: --prompts <dir> with analyst.txt / crosscheck.txt / chairman.txt (instructions only) for tuning rounds.
  var out = {};
  ['analyst', 'crosscheck', 'chairman'].forEach(function (s) {
    var f = dir && path.join(dir, s + '.txt');
    out[s] = { instructions: f && fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : PROMPTS[s].instructions, format: PROMPTS[s].format };
  });
  return out;
}

(async function main() {
  var a = args();
  var key = readKey();
  if (!key) { console.error('No key: set OPENROUTER_API_KEY or put it in .env'); process.exit(1); }
  var setName = a.set || 'recommended', set = CFG.sets[setName];
  if (!set) { console.error('Unknown set: ' + setName); process.exit(1); }

  var description = a.file ? fs.readFileSync(a.file, 'utf8') : fs.readFileSync(path.join(ROOT, 'tests', 'test' + (a.test || 1) + '.txt'), 'utf8');
  var models = await CORE.fetchModels();
  var byId = {}; models.forEach(function (m) { byId[m.id] = m; });
  var pick = function (id) { if (!byId[id]) { console.error('Model not in the OpenRouter list: ' + id); process.exit(1); } return byId[id]; };

  // --stage1 runs/x/result.json: reuse its analyses (and its models and description); only stages 2 and 3 run.
  var stage1 = a.stage1 ? JSON.parse(fs.readFileSync(a.stage1, 'utf8')) : null;
  if (stage1) description = stage1.description;
  var ids = stage1 ? stage1.analysts.map(function (x) { return x.model.id; })
    : a.models ? a.models.split(',') : set.models.concat(set.extra || []).slice(0, +(a.n || set.defaultCount));
  var analysts = ids.map(pick), chairman = pick(a.chairman || set.chairman);
  var prompts = promptsFrom(a.prompts);

  var est = CORE.estimateCost(analysts, chairman, prompts, description);
  console.log('Analysts: ' + analysts.map(function (m) { return m.id; }).join(', '));
  console.log('Chairman: ' + chairman.id);
  console.log('Estimated cost: ' + (est === null ? 'unknown' : CORE.money(est)));
  // --max-cost 0.8: stop before any call if the estimate is unknown or above this many dollars.
  if (a['max-cost'] && (est === null || est > +a['max-cost'])) {
    console.error('Stopped: the estimate is above --max-cost $' + a['max-cost'] + '. No calls were made.');
    process.exit(2);
  }

  var t0 = Date.now();
  var result;
  try {
    result = await CORE.runCouncil({
      description: description.trim(), analysts: analysts, chairman: chairman, prompts: prompts, apiKey: key,
      customPrompts: !!a.prompts,
      stage1: stage1 ? stage1.analysts : null,
      // --stage2: also reuse the cross-checks of the --stage1 file (only stage 3 runs).
      stage2: stage1 && a.stage2 ? stage1.crosschecks : null,
      onEvent: function (ev) {
        var t = ((Date.now() - t0) / 1000).toFixed(0) + 's';
        if (ev.type === 'stage') console.log('[' + t + '] stage ' + ev.stage);
        if (ev.type === 'call' && ev.status !== 'reading') {
          var who = ev.stage === 3 ? chairman.id : analysts[ev.slot].id;
          console.log('[' + t + ']   ' + who + ': ' + ev.status + (ev.error ? ' (' + ev.error + ')' : '') + (ev.ms ? ' ' + Math.round(ev.ms / 1000) + 's' : ''));
        }
      }
    });
  } catch (e) {
    console.error('Run failed: ' + e.message);
    if (e.result) result = e.result; else process.exit(1);
  }

  var out = a.out || path.join(ROOT, 'runs', new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '-' + setName + '-' + (a.file ? 'file' : 'test' + (a.test || 1)));
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 1));
  if (result.finishedAt) fs.writeFileSync(path.join(out, 'report.md'), CORE.reportMarkdown(result));
  console.log('Calls: ' + result.calls + ', cost ' + (result.usage ? CORE.costText(result) : '?') + ', time ' + (result.ms ? CORE.mins(result.ms) : '?'));
  console.log('Saved: ' + out);
})();
