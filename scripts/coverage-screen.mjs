#!/usr/bin/env node
// Offline only. A live comparison requires an explicit, budgeted chooser.
import { parseArgs } from 'node:util';
import { coverageScenarios, runCoverageScreen } from '../src/eval/coverage-screen.mjs';
import { stackScenarios } from '../src/eval/stack-scenarios.mjs';

const suites = new Map([
  ['original', coverageScenarios],
  ['stack', stackScenarios],
  ['catalog', [...coverageScenarios, ...stackScenarios]],
]);

const { values } = parseArgs({
  options: {
    repeats: { type: 'string', default: '1' }, seed: { type: 'string', default: '42' },
    suite: { type: 'string', default: 'original' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  const options = [...suites.keys()].join('|');
  console.log(`node scripts/coverage-screen.mjs [--suite ${options}] [--seed N] [--repeats N]\nOffline rehearsal. See docs/coverage-screen.md.`);
} else if (!suites.has(values.suite)) {
  console.error('Select a suite from ' + [...suites.keys()].join(', '));
  process.exitCode = 1;
} else {
  const scenarios = suites.get(values.suite);
  const report = await runCoverageScreen({ scenarios, seed: Number(values.seed), repeats: Number(values.repeats) });
  console.log(JSON.stringify(report, null, 2));
  if (report.items.some(item => ['missed', 'unexpected'].includes(item.trigger))) process.exitCode = 1;
}
