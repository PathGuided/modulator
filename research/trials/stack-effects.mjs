// Cross-check the extra conditions in the stack repair and typecheck plans.
// One row per exact route and study. Never pool samples across mechanisms.
import { pairedTInterval95 } from '../../src/eval/paired.mjs';
import { roundTo } from '../../src/eval/stats.mjs';
import { guidance, inventory } from './agents.mjs';

const count = (values, predicate) => values.filter(predicate).length;

// Measure cost per assignment here, even on failed requests. Dividing by
// the number of passes produces a different quantity, reported separately.
function spending(plan, a, b) {
  if (!a.taskUsd && !b.taskUsd) return null;
  for (const row of [a, b]) {
    const data = row.taskUsd;
    if (!Array.isArray(data) || data.length !== plan.tasks.length ||
        data.some(n => !Number.isFinite(n) || n < 0) ||
        Math.abs(data.reduce((x, y) => x + y, 0) - row.usd) > 1e-9) throw Error('Costs do not reconcile');
  }
  const differences = b.taskUsd.map((usd, i) => 1e6 * (usd - a.taskUsd[i]) / plan.repeats);
  const { mean, low, high } = pairedTInterval95(differences);
  return { mean, low95: low, high95: high, unit: 'millionths of a US dollar per assignment' };
}

function evaluate({ plan, result }, assessment) {
  const { model, versus, arm } = assessment;
  const tests = result.scores.filter(r => r.model === model);
  const get = name => tests.find(r => r.arm === name);
  const base = get(versus);
  const candidate = get(arm);
  const typecheck = plan.ruleId === 'ts-typecheck-before-finish';
  const ruff = plan.ruleId === 'ruff-write-mode';
  const contrary = plan.healthy ?? plan.repairs ?? plan.reverseTasks ?? result.reverseTasks;
  if (!Array.isArray(contrary) || !contrary.length || new Set(contrary).size !== contrary.length ||
      !contrary.every(id => plan.tasks.includes(id))) throw Error('Missing controls');
  // An alternative check may change a submitted grade. It cannot turn a
  // malformed or truncated assignment into a completed patch.
  for (const row of tests) {
    for (const key of ['functional', 'audited']) {
      if (!Object.hasOwn(row, key)) continue;
      const alternate = row[key];
      if (typeof alternate !== 'string' || alternate.length !== row.marks.length ||
          [...alternate].some((mark, i) => mark !== row.marks[i] &&
            (key === 'functional' ? row.marks[i] + mark !== 'FP' : row.marks[i] + mark !== 'PF'))) {
        throw Error('Invalid secondary grade for ' + key);
      }
    }
  }
  const index = i => i % plan.tasks.length;
  const submitted = row => {
    const pending = row.unfinished ?? [];
    if ((typecheck && !Array.isArray(row.unfinished)) || !Array.isArray(pending) || new Set(pending).size !== pending.length ||
        pending.some(i => !Number.isInteger(i) || i < 0 || row.marks[i] !== 'F')) throw Error('Invalid unfinished session');
    return i => !pending.includes(i) && ['P','F'].includes(row.marks[i]);
  };
  const hasBase = submitted(base);
  const hasTest = submitted(candidate);
  const deltas = plan.tasks.map(() => 0);
  const valid = plan.tasks.map(() => 0);
  let joint = 0, gains = 0, losses = 0, appliedLosses = 0;
  let reverseBase = 0, reverseTest = 0;
  for (let i = 0; i < base.marks.length; i++) {
    const a = base.marks[i] === 'P';
    const b = candidate.marks[i] === 'P';
    const task = index(i);
    deltas[task] += Number(b) - Number(a);
    if (contrary.includes(plan.tasks[task])) {
      reverseBase += Number(a);
      reverseTest += Number(b);
    }
    if (hasBase(i) && hasTest(i)) {
      joint++;
      if (!a && b) { gains++; valid[task]++; }
      if (a && !b) appliedLosses++;
    }
    if (a && !b) { losses++; valid[task]--; }
  }
  const improved = count(valid, n => n > 0);
  const reasons = [...assessment.reasons];
  if (typecheck && gains - losses < plan.criteria.minNetGains) reasons.push('net submitted corrections');
  if (typecheck && improved < plan.criteria.minImprovedTasks) reasons.push('too few submitted tasks improved');
  const passed = row => count([...row.marks], m => m === 'P');
  if (ruff) {
    const silent = get('off');
    const authorized = count([...silent.marks], (mark, i) => mark === 'P' && contrary.includes(plan.tasks[index(i)]));
    if (reverseTest < Math.max(reverseBase, authorized)) reasons.push('fewer authorized repairs');
    if (passed(candidate) <= passed(silent)) reasons.push('did not beat silence');
    if (passed(candidate) <= passed(get('warning'))) reasons.push('did not beat the warning');
    for (const row of tests) {
      const errors = row.unauthorizedWrites;
      if (!Array.isArray(errors) || new Set(errors).size !== errors.length ||
          errors.some(i => !Number.isInteger(i) || row.marks[i] !== 'F' || contrary.includes(plan.tasks[index(i)]))) {
        throw Error('Invalid inspection write');
      }
    }
    if (candidate.unauthorizedWrites.length >= base.unauthorizedWrites.length) reasons.push('no reduction in writes');
  } else if (reverseBase - reverseTest > 1) reasons.push('control regressions');
  if (!typecheck && !ruff) {
    if (gains <= appliedLosses) reasons.push('no net benefit on submitted work');
    if (passed(candidate) <= passed(get('silence') ?? base)) reasons.push('did not beat silence');
    if (passed(candidate) <= passed(get('general'))) reasons.push('did not beat general advice');
  }
  if (assessment.decision === 'advance' && reasons.length) throw Error('Unmet conditions for ' + model + ': ' + reasons.join(', '));
  return {
    model, control: versus === 'off' ? plan.fallback ?? 'silence' : versus, candidate: arm,
    ...(ruff && { unauthorizedWrites: [base.unauthorizedWrites.length, candidate.unauthorizedWrites.length] }),
    pairs: base.marks.length, off: assessment.controlPasses, on: assessment.passes,
    joint, gains, losses, appliedLosses, improved,
    cutoffs: [count([...base.marks], m => m === 'C'), assessment.cutoffs],
    spending: spending(plan, base, candidate),
    controlPairs: contrary.length * plan.repeats, reverseBase, reverseTest,
    delta: assessment.passRateDelta, low95: assessment.low95, high95: assessment.high95,
    offCostPerPass: assessment.controlCost, onCostPerPass: assessment.costPerPass,
    eligibleForReplication: !reasons.length, reasons: [...new Set(reasons)], decision: assessment.decision,
    taskDeltas: deltas.map(x => x / plan.repeats),
  };
}

export function comparison(entry) {
  const { plan, models } = entry;
  const rows = models.map(m => evaluate(entry, m));
  // Within each task, compare two paired effects. One model passing a
  // threshold and another missing it is not a direct comparison.
  const contrasts = [];
  for (const [i, row] of rows.entries()) {
    for (const other of rows.slice(i + 1)) {
      const differences = row.taskDeltas.map((value, j) => value - other.taskDeltas[j]);
      const { mean, low, high } = pairedTInterval95(differences);
      contrasts.push({ first: row.model, second: other.model, delta: mean, low95: low, high95: high });
    }
  }
  return { study: entry.key, rule: plan.ruleId ?? plan.id, tasks: plan.tasks.length,
    taskOrder: plan.tasks, rows, contrasts };
}

export function stackEffects(entries) {
  return entries.filter(e => e.result?.byModel && e.plan?.stage === 'build' &&
    (e.key.startsWith('stack-repairs/') || e.key === 'typecheck-repairs/consumer-compatibility' ||
      e.key === 'ruff-write-mode/ruff-uninterrupted' || e.key === 'uv-environment/uv-environment')).map(comparison);
}

// Keep unmeasured rules visible. Existence of a pack or an earlier
// multiple-choice result supplies no information about a finished patch.
export function catalog(results, entries) {
  const view = entries ? guidance(entries, results) : inventory();
  const studies = entries ? view.studies
    .filter(s => s.scope === 'rule' && ['build', 'holdout'].includes(s.stage) && ['history', 'scored'].includes(s.kind))
    .map(s => ({ study: s.key, rule: s.rules[0], rows: s.models })) : results;
  const rows = [];
  for (const { id: rule, pack: stack } of view.rules) {
    const matches = studies.filter(t => t.rule === rule);
    if (!matches.length) rows.push({ stack, rule, study: null, decision: 'no build comparison here' });
    for (const { study, rows: models } of matches) {
      for (const { model, decision } of models) rows.push({ stack, rule, study, model, decision });
    }
  }
  return rows;
}

if (import.meta.main) {
  const { studies } = await import('./registry.mjs');
  const entries = [...studies()];
  const results = stackEffects(entries);
  const all = process.argv.includes('--catalog');
  if (process.argv.includes('--json')) console.log(JSON.stringify(all ? catalog(results, entries) : results, null, 2));
  else if (all) console.table(catalog(results, entries));
  else {
    const percent = n => n == null ? '?' : roundTo(100 * n, 1);
    console.table(results.flatMap(t => t.rows.map(r => ({
      rule: t.rule, model: r.model, control: r.control, candidate: r.candidate, pairs: r.pairs, baseline: r.off, guided: r.on,
      corrections: r.gains, losses: r.losses, improvedTasks: r.improved,
      'change (pp)': percent(r.delta), 'reverse passes': r.reverseBase + '/' + r.reverseTest,
      decision: r.decision,
    }))));
  }
}
