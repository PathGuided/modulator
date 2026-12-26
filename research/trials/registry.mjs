import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { checkStudy, assessModels } from './decisions.mjs';
import { readAgentHistory } from './agent-history.mjs';
import { fixedInstructions } from './agent-instructions.mjs';

export const digest = plan => createHash('sha256').update(JSON.stringify(plan)).digest('hex');
const present = s => typeof s === 'string' && s.trim().length > 0;
const distinct = xs => Array.isArray(xs) && xs.length > 0 && xs.every(present) && new Set(xs).size === xs.length;
const valid = (ok, message) => { if (!ok) throw new Error(message); };
const money = n => Number.isFinite(n) && n >= 0;

export function checkDate(date) {
  const day = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Date.parse(date);
  valid(Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === date, 'Expected UTC start date');
}

// Carry forward the rounding error so thousands of small charges at the budget
// boundary do not add up to a spurious overrun.
export function sumUsd(rows) {
  let total = 0, correction = 0;
  for (const { usd } of rows) {
    const charge = usd - correction;
    const next = total + charge;
    correction = (next - total) - charge;
    total = next;
  }
  return total;
}

export function checkBudget(plan, rows) {
  valid(sumUsd(rows) <= plan.budgetUsd + 1e-10, 'Budget exceeded');
}

export function checkPlan(plan) {
  for (const field of ['id', 'field', 'mechanism', 'hypothesis', 'trigger', 'settings', 'source', 'outcome', 'decision', 'limits']) {
    valid(present(plan[field]), 'Missing ' + field);
  }
  valid(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(plan.id), 'Invalid trial id');
  valid(['prospective', 'retrospective'].includes(plan.design), 'Missing design');
  valid(['offline', 'decision', 'build', 'holdout'].includes(plan.stage), 'Unknown stage');
  valid(distinct(plan.tasks) && distinct(plan.models), 'Missing or duplicate tasks or models');
  valid(Number.isSafeInteger(plan.repeats) && plan.repeats > 0 && Number.isSafeInteger(plan.seed), 'Invalid repeats or seed');
  valid(money(plan.budgetUsd), 'Invalid budget');
  valid(plan.arms && typeof plan.arms === 'object' && !Array.isArray(plan.arms) && distinct(Object.keys(plan.arms)) &&
    Object.values(plan.arms).every(s => typeof s === 'string'), 'Invalid arms');
  valid(distinct(plan.primary) && plan.primary.length === 2 && plan.primary.every(a => Object.hasOwn(plan.arms, a)), 'Invalid comparison');
  if (plan.interruption !== undefined) {
    const i = plan.interruption;
    valid(plan.design === 'retrospective' && plan.stage === 'build' &&
      present(i?.planHash) && /^[a-f0-9]{64}$/.test(i.planHash) &&
      present(i.study) && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(i.study) &&
      i.study !== plan.id && Number.isSafeInteger(i?.omit) && i.omit > 0 && i.omit <= plan.repeats + 1,
      'Invalid interrupted repeat');
  }
  checkStudy(plan);
  fixedInstructions(plan);
}

// One character per assigned outcome, including invalid answers and cutoffs.
// Order is repeat first, then the task list in the plan.
export function summarize(plan, result) {
  checkPlan(plan);
  valid(result && typeof result === 'object' && !Array.isArray(result), 'Expected a trial result object');
  valid(result.planHash === digest(plan), 'Plan changed');
  checkDate(result.date);
  valid(present(result.finding) && present(result.next), 'Missing interpretation');
  if (result.byModel !== undefined) {
    valid(result.decision === undefined && result.byModel && !Array.isArray(result.byModel) &&
      Object.keys(result.byModel).length === plan.models.length && plan.models.every(model => {
        const row = result.byModel[model];
        return Object.hasOwn(result.byModel, model) && ['advance','hold','retire'].includes(row?.decision) &&
          present(row.finding) && present(row.next);
      }), 'Expected one decision, finding and next step per model');
  } else {
    valid(result.decision === 'incomplete' || (!plan.criteria && ['advance','hold','retire'].includes(result.decision)), 'Missing per-model decisions');
  }
  if (result.decision === 'incomplete') {
    valid(money(result.knownUsd) && !result.scores, 'Report partial costs without comparisons');
    return [];
  }
  const size = plan.tasks.length * plan.repeats;
  const scores = result.scores;
  valid(Array.isArray(scores) && scores.length === plan.models.length * Object.keys(plan.arms).length, 'Incomplete scorecard');
  fixedInstructions(plan, result);
  const timed = scores.some(row => Object.hasOwn(row, 'elapsedMs'));
  const comparisons = [];
  for (const model of plan.models) {
    const group = scores.filter(row => row.model === model);
    const base = group.find(row => row.arm === plan.primary[0]);
    for (const arm of Object.keys(plan.arms)) {
      const matches = group.filter(row => row.arm === arm);
      valid(matches.length === 1 && base, 'Missing or duplicate model/arm');
      const [{ marks, usd, elapsedMs }] = matches;
      if (timed) valid(money(elapsedMs), 'Missing elapsed time');
      valid(typeof marks === 'string' && marks.length === size && /^[PFIC]+$/.test(marks), 'Invalid or missing outcomes');
      valid(money(usd), 'Missing cost');
      let gains = 0, losses = 0;
      for (let i = 0; i < size; i++) {
        if (base.marks[i] !== 'P' && marks[i] === 'P') gains++;
        if (base.marks[i] === 'P' && marks[i] !== 'P') losses++;
      }
      comparisons.push({ model, arm, versus: base.arm, passes: marks.split('P').length - 1, size,
        gains, losses, ...(timed ? { meanMs: elapsedMs / size } : {}), invalid: marks.split('I').length - 1, cutoffs: marks.split('C').length - 1, usd });
    }
  }
  checkBudget(plan, comparisons);
  if (plan.criteria) {
    for (const row of assessModels(plan, result, comparisons)) {
      valid(row.decision !== 'advance' || row.status === 'promising', 'Cannot advance ' + row.model + ': ' + row.reasons.join(', '));
    }
  }
  return comparisons;
}

// A smaller comparison can reuse observations only from a recorded stop.
// Freeze the task set, messages, arm order, scope and thresholds together.
export function checkRetained(plan, original, stopped) {
  checkPlan(plan);
  checkPlan(original);
  valid(plan.interruption && !original.interruption && original.id === plan.interruption.study &&
    digest(original) === plan.interruption.planHash && stopped?.decision === 'incomplete' &&
    plan.repeats + 1 === original.repeats, 'Expected the interrupted source trial');
  summarize(original, stopped);
  const expected = {
    ...original, id: plan.id, design: 'retrospective', repeats: plan.repeats,
    source: plan.source, interruption: plan.interruption,
    ruleId: original.ruleId ?? original.rule ?? original.id,
  };
  valid(isDeepStrictEqual(plan, expected) && isDeepStrictEqual(Object.keys(plan.arms), Object.keys(original.arms)),
    'Changed trial design after interruption');
}

const catalog = fileURLToPath(new URL('../interventions/', import.meta.url));

export function* studies(root = catalog) {
  for (const idea of readdirSync(root, { withFileTypes: true })) {
    if (!idea.isDirectory()) continue;
    const entry = join(root, idea.name);
    const title = readFileSync(join(entry, 'README.md'), 'utf8').split('\n')[0];
    const trials = join(entry, 'trials');
    const folders = existsSync(trials) ? readdirSync(trials, { withFileTypes: true }).filter(f => f.isDirectory()) : [];
    if (!folders.length) yield { key: idea.name, title, status: 'no trials' };
    for (const { name: id } of folders) {
      const key = idea.name + '/' + id;
      const dir = join(trials, id);
      const history = join(dir, 'history.md');
      const details = readAgentHistory(dir, key, checkDate);
      if (existsSync(history)) {
        valid(!['plan.json', 'result.json'].some(name => existsSync(join(dir, name))), 'Keep historical notes separate from scored trials');
        yield { key, title, status: 'retrospective note', note: readFileSync(history, 'utf8').split('\n')[0], ...details };
        continue;
      }
      const plan = JSON.parse(readFileSync(join(dir, 'plan.json')));
      checkPlan(plan);
      valid(plan.id === id, 'Folder does not match trial id');
      if (plan.interruption) {
        const { study } = plan.interruption;
        const parent = join(trials, study);
        const original = JSON.parse(readFileSync(join(parent, 'plan.json')));
        const stopped = JSON.parse(readFileSync(join(parent, 'result.json')));
        checkRetained(plan, original, stopped);
      }
      const path = join(dir, 'result.json');
      if (!existsSync(path)) {
        yield { key, title, plan, planHash: digest(plan), status: 'planned' };
        continue;
      }
      const result = JSON.parse(readFileSync(path));
      const rows = summarize(plan, result);
      yield { key, title, plan, result, rows, status: result.decision ?? 'per model', models: assessModels(plan, result, rows) };
    }
  }
}

if (import.meta.main) {
  const entries = [...studies()];
  if (process.argv.includes('--status')) {
    const { summarizeStatus, renderStatusMarkdown } = await import('./status.mjs');
    const summary = summarizeStatus(entries);
    if (process.argv.includes('--json')) console.log(JSON.stringify(summary, null, 2));
    else {
      const md = renderStatusMarkdown(summary);
      if (process.argv.includes('--write')) {
        const out = fileURLToPath(new URL('../STATUS.md', import.meta.url));
        writeFileSync(out, md, 'utf8');
        console.log('Wrote ' + out);
      } else {
        process.stdout.write(md);
      }
    }
  } else if (process.argv.includes('--agents')) {
    const { report } = await import('./agents.mjs');
    const { stackEffects } = await import('./stack-effects.mjs');
    await report(entries, stackEffects(entries), process.argv.slice(2));
  } else if (process.argv.includes('--json')) console.log(JSON.stringify(entries, null, 2));
  else for (const { key, title, note, plan, status, result, rows, models, agents } of entries) {
    console.log(key, title, status, note ?? '');
    for (const row of agents?.models ?? []) console.log(row.model, row.decision, row.finding, row.next);
    if (!plan) continue;
    console.log(plan.design, plan.stage, digest(plan), plan.field, plan.hypothesis);
    if (rows?.length) console.table(rows);
    if (models?.length) console.table(models);
    if (result) console.log(result.finding, result.next);
    for (const [model, verdict] of Object.entries(result?.byModel ?? {})) console.log(model, verdict.finding, verdict.next);
  }
}
