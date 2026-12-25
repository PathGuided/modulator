#!/usr/bin/env node
// Offline only. A live comparison requires an explicit, budgeted chooser.
import { parseArgs } from 'node:util';
import { runCoverageScreen } from '../src/eval/coverage-screen.mjs';

const { values } = parseArgs({
  options: {
    repeats: { type: 'string', default: '1' }, seed: { type: 'string', default: '42' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  console.log('node scripts/coverage-screen.mjs [--seed N] [--repeats N]\nOffline rehearsal. See docs/coverage-screen.md.');
} else {
  const report = await runCoverageScreen({ seed: Number(values.seed), repeats: Number(values.repeats) });
  console.log(JSON.stringify(report, null, 2));
  if (report.items.some(item => ['missed', 'unexpected'].includes(item.trigger))) process.exitCode = 1;
}
