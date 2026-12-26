import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as equal } from 'node:util';
import { score } from './paired.mjs';
import { sumUsd, summarize } from './registry.mjs';

const read = name => JSON.parse(readFileSync(name));
export function report(plan, run) {
  if (plan.repeats !== 1 || Object.keys(plan.arms).length !== 2) throw new Error('Expected a single paired block');
  const result = score(plan, run);
  const rows = run.outcomes;
  for (const row of rows) {
    const provider = row.model === 'meta/muse-ember-1.1' ? 'Meta' : 'Tencent';
    if (!row.calls.length || row.calls.length !== row.events.length + Number(row.mark === 'C') ||
        row.calls.some(c => c.model !== row.model || c.provider !== provider || !(c.usd > 0) ||
          !Number.isInteger(c.input) || !Number.isInteger(c.output)) ||
        Math.abs(row.usd - sumUsd(row.calls)) > 1e-10) throw new Error('Unreconciled calls');
  }
  const comparisons = plan.models.map(model => {
    const arm = name => plan.tasks.map(task => rows.find(r => r.model === model && r.arm === name && r.task === task));
    const [base, tool] = plan.primary.map(arm);
    const passed = row => row.mark === 'P';
    const losses = base.filter((b, i) => passed(b) && !passed(tool[i])).length;
    const cheaper = base.filter((b, i) => passed(b) && passed(tool[i]) && tool[i].usd < b.usd).length;
    const unit = entries => sumUsd(entries) / entries.filter(passed).length;
    const savings = 1 - unit(tool) / unit(base);
    // Exploratory sensitivity only. The registered rule uses all assignments.
    const minSavings = Math.min(...plan.tasks.map(id =>
      1 - unit(tool.filter(r => r.task !== id)) / unit(base.filter(r => r.task !== id))));
    const count = (arm, action) => arm.filter(r => r.events.includes(action)).length;
    return { model, passes: [base, tool].map(a => a.filter(passed).length), losses, cheaper,
      references: [base, tool].map(a => count(a, 'from')),
      selectors: [base, tool].map(a => count(a, 'select')), reads: [base, tool].map(a => count(a, 'read')),
      savedPct: +(100 * savings).toFixed(1), minSavedPct: +(100 * minSavings).toFixed(1),
      efficient: !losses && tool.filter(passed).length >= plan.tasks.length - 1 &&
        cheaper >= plan.tasks.length - 2 && savings >= 0.25 };
  });
  return { result, comparisons, calls: rows.flatMap(r => r.calls).length, usd: sumUsd(rows) };
}

if (import.meta.main) {
  const id = process.argv[2];
  if (!['build-columns', 'build-preview', 'build-copy', 'build-transfer'].includes(id)) throw new Error('Expected build-preview, build-columns build-copy or build-transfer');
  const idea = id === 'build-copy' || id === 'build-transfer' ? 'reference-edits' : 'batch-edits';
  const dir = new URL('../interventions/' + idea + '/trials/' + id + '/', import.meta.url);
  const plan = read(new URL('plan.json', dir));
  const saved = read(new URL('result.json', dir));
  const data = report(plan, read(new URL('charges.json', dir)));
  summarize(plan, saved);
  if (!equal(saved.scores, data.result.scores) || saved.date !== data.result.date) throw new Error('Score mismatch');
  console.log(JSON.stringify(data, null, 2));
}
