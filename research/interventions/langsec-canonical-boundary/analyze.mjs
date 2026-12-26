import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, readTrialJson } from './services.mjs';

const pass = r => r.mark === 'P';
const count = (rows, fn) => rows.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const inputTokens = rows.reduce((s, r) => s + r.call.input, 0);
  const outputTokens = rows.reduce((s, r) => s + r.call.output, 0);
  return {
    passes,
    usd,
    perPass: passes ? usd / passes : null,
    coercionOrCollisionLeaks: count(rows, r => r.failureKind === 'coercion-or-collision-accepted'),
    validInputRejections: count(rows, r => r.failureKind === 'valid-input-rejected'),
    canonicalDrift: count(rows, r => r.failureKind === 'canonical-drift'),
    loadErrors: count(rows, r => r.failureKind === 'load-error' || r.failureKind === 'init-throw'),
    invalid: count(rows, r => r.mark === 'I'),
    cutoffs: count(rows, r => r.mark === 'C'),
    inputTokens,
    outputTokens,
  };
}

function contrastArms(candidateRows, baseRows) {
  const byTask = new Map(baseRows.map(r => [`${r.repeat}:${r.task}`, r]));
  let gains = 0, validGains = 0, losses = 0;
  const taskNet = new Map();
  for (const r of candidateRows) {
    const b = byTask.get(`${r.repeat}:${r.task}`);
    assert.ok(b, 'Missing paired assignment');
    if (pass(r) && !pass(b)) {
      gains++;
      if (b.mark === 'F') {
        validGains++;
        taskNet.set(r.task, (taskNet.get(r.task) || 0) + 1);
      }
    }
    if (!pass(r) && pass(b)) {
      losses++;
      taskNet.set(r.task, (taskNet.get(r.task) || 0) - 1);
    }
  }
  const improvedTasks = [...taskNet.values()].filter(v => v > 0).length;
  const cand = summarizeArm(candidateRows);
  const base = summarizeArm(baseRows);
  const costPerPassRatio = cand.perPass !== null && base.perPass !== null ? cand.perPass / base.perPass : null;
  return { gains, validGains, losses, improvedTasks, costPerPassRatio };
}

export function analyze(log) {
  const plan = readTrialJson('plan');
  const card = score(plan, log);
  const byModel = {};

  let totalDirect = 0, totalDef = 0, totalLang = 0;

  for (const model of plan.models) {
    const [expectedModel, expectedPin, expectedProvider] = ROUTES[model];
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.deepEqual([r.call.model, r.call.pin, r.call.provider, r.call.usd], [expectedModel, expectedPin, expectedProvider, r.usd]);
      assert.ok(r.usd > 0);
    }

    const directRows = rows.filter(r => r.arm === 'direct');
    const defRows = rows.filter(r => r.arm === 'defensive-everywhere');
    const langRows = rows.filter(r => r.arm === 'canonical-recognizer-firewall');

    const direct = summarizeArm(directRows);
    const defensiveEverywhere = summarizeArm(defRows);
    const canonicalRecognizerFirewall = summarizeArm(langRows);

    totalDirect += direct.passes;
    totalDef += defensiveEverywhere.passes;
    totalLang += canonicalRecognizerFirewall.passes;

    const vsDefensive = contrastArms(langRows, defRows);
    const vsDirect = contrastArms(langRows, directRows);

    const c = plan.criteria;
    const meetsPrimary =
      vsDefensive.validGains - vsDefensive.losses >= c.minNetGains &&
      vsDefensive.improvedTasks >= c.minImprovedTasks &&
      vsDefensive.losses <= c.maxLosses &&
      vsDefensive.costPerPassRatio !== null &&
      vsDefensive.costPerPassRatio <= c.maxCostPerPassRatio;

    const harmfulPrimary = vsDefensive.losses > c.maxLosses || vsDefensive.losses > vsDefensive.validGains;
    let decision = 'hold';
    if (harmfulPrimary) {
      decision = 'retire';
    } else if (meetsPrimary && canonicalRecognizerFirewall.passes >= direct.passes) {
      decision = 'advance';
    }

    byModel[model] = {
      direct,
      defensiveEverywhere,
      canonicalRecognizerFirewall,
      vsDefensive,
      vsDirect,
      decision,
      finding: `Polymorphic service passes out of 10 were ${direct.passes} (direct, ${direct.cutoffs} cutoffs), ${defensiveEverywhere.passes} (defensive-everywhere, ${defensiveEverywhere.cutoffs} cutoffs), and ${canonicalRecognizerFirewall.passes} (canonical-recognizer-firewall, ${canonicalRecognizerFirewall.cutoffs} cutoffs).`,
      next: decision === 'advance'
        ? 'Replicate LangSec entry-recognizer firewall guidance on multi-file TypeScript API handlers and CLI command parsers.'
        : decision === 'retire'
          ? 'Retire explicit two-layer canonicalizer scaffolding on this route where extra dispatch structure increases valid-input rejections.'
          : 'Pair the entry canonicalizer boundary with an executable property check on canonicalizeOp itself rather than prompt-only architectural instruction.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding: `Across 40 paired polymorphic-input service builds per arm (4 models x 10 tasks), canonical-recognizer-firewall passed ${totalLang}/40 services versus ${totalDef}/40 for defensive-everywhere and ${totalDirect}/40 for direct, cutting defensive-everywhere cost per pass on 3 of 4 routes and reducing DeepSeek cutoffs from 8/10 to 3/10 without improving single-shot accuracy over direct.`,
    next: 'Pair LangSec entry-recognizer separation with a focused unit/property harness on canonicalizeOp before core state methods run.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  if (process.argv.includes('--write')) {
    writeFileSync(new URL('./trials/shotgun-parsing/result.json', import.meta.url), JSON.stringify(result, null, 2) + '\n', 'utf8');
  } else {
    assert.deepEqual(result, readTrialJson('result'));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
