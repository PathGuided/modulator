import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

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
}

// One character per assigned outcome, including invalid answers and cutoffs.
// Order is repeat first, then the task list in the plan.
export function summarize(plan, result) {
  checkPlan(plan);
  valid(result && typeof result === 'object' && !Array.isArray(result), 'Expected a trial result object');
  valid(result.planHash === digest(plan), 'Plan changed');
  checkDate(result.date);
  valid(present(result.finding) && present(result.next), 'Missing interpretation');
  valid(['advance', 'hold', 'retire', 'incomplete'].includes(result.decision), 'Missing decision');
  if (result.decision === 'incomplete') {
    valid(money(result.knownUsd) && !result.scores, 'Report partial costs without comparisons');
    return [];
  }
  const size = plan.tasks.length * plan.repeats;
  const scores = result.scores;
  valid(Array.isArray(scores) && scores.length === plan.models.length * Object.keys(plan.arms).length, 'Incomplete scorecard');
  const comparisons = [];
  for (const model of plan.models) {
    const group = scores.filter(row => row.model === model);
    const base = group.find(row => row.arm === plan.primary[0]);
    for (const arm of Object.keys(plan.arms)) {
      const matches = group.filter(row => row.arm === arm);
      valid(matches.length === 1 && base, 'Missing or duplicate model/arm');
      const [{ marks, usd }] = matches;
      valid(typeof marks === 'string' && marks.length === size && /^[PFIC]+$/.test(marks), 'Invalid or missing outcomes');
      valid(money(usd), 'Missing cost');
      let gains = 0, losses = 0;
      for (let i = 0; i < size; i++) {
        if (base.marks[i] !== 'P' && marks[i] === 'P') gains++;
        if (base.marks[i] === 'P' && marks[i] !== 'P') losses++;
      }
      comparisons.push({ model, arm, versus: base.arm, passes: marks.split('P').length - 1, size,
        gains, losses, invalid: marks.split('I').length - 1, cutoffs: marks.split('C').length - 1, usd });
    }
  }
  checkBudget(plan, comparisons);
  return comparisons;
}

function listTrials(trials) {
  for (const folder of readdirSync(trials, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const id = folder.name;
    const history = join(trials, id, 'history.md');
    if (existsSync(history)) {
      valid(!['plan.json', 'result.json'].some(name => existsSync(join(trials, id, name))), 'Keep historical notes separate from scored trials');
      console.log(id, 'retrospective note', id + '/history.md', readFileSync(history, 'utf8').split('\n')[0]);
      continue;
    }
    const plan = JSON.parse(readFileSync(join(trials, id, 'plan.json')));
    checkPlan(plan);
    valid(plan.id === id, 'Folder does not match trial id');
    const path = join(trials, id, 'result.json');
    const hasResult = existsSync(path);
    const result = hasResult ? JSON.parse(readFileSync(path)) : null;
    const rows = hasResult ? summarize(plan, result) : [];
    console.log(id, plan.design, plan.stage, result?.decision ?? 'planned', digest(plan));
    console.log(plan.field, plan.hypothesis);
    if (rows?.length) console.table(rows);
    if (result) console.log(result.finding, result.next);
  }
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../interventions/', import.meta.url));
  for (const folder of readdirSync(root, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const entry = join(root, folder.name);
    const title = readFileSync(join(entry, 'README.md'), 'utf8').split('\n')[0];
    console.log('\n' + folder.name, title);
    const trials = join(entry, 'trials');
    if (existsSync(trials)) listTrials(trials);
    else console.log('No trials recorded');
  }
}
