import { execFileSync } from 'node:child_process';

// Materialize the actual immediate siblings without copying any file contents.
const revision = '3aadd232';
export function listing(parent) {
  const rows = execFileSync('git', ['ls-tree', revision + ':' + parent], {
    cwd: new URL('../../../', import.meta.url), encoding: 'utf8',
  }).trimEnd().split('\n');
  return rows.map(s => s.split('\t')[1] + (s.startsWith('040000') ? '/' : '')).sort();
}

export const calibration = {
  single: ['src/core', 'engnie.mjs', 'engine.mjs'],
  crowded: ['test', 'witness.test.js', 'witness.test.mjs'],
};

export const cases = {
  swapped: ['src/harness', 'sessoin.mjs', 'session.mjs'],
  suffix: ['src/transforms', 'compact-output.js', 'compact-output.mjs'],
  parent: ['src', 'harnes/session.mjs', 'harness/'],
  split: ['src', 'schema_validator.mjs', 'schema-validator.mjs'],
  near: ['test', 'ab.test.js', 'ab.test.mjs'],
  command: ['test', 'cli-initt.test.mjs', 'cli-init.test.mjs'],
  initial: ['test', 'xore-engine.test.mjs', 'core-engine.test.mjs'],
  punctuation: ['test', 'diagnostic_scenarios.test.mjs', 'diagnostic-scenarios.test.mjs'],
  middle: ['test', 'gti-guidance.test.mjs', 'git-guidance.test.mjs'],
  alternate: ['test', 'signals-mobile.test.mjs', 'mobile-signals.test.mjs'],
  plural: ['test', 'opinion.test.mjs', 'opinions.test.mjs'],
  integration: ['test', 'pi.integration.test.mjs', 'pi-integration.test.mjs'],
  stale: ['test', 'eval-replay.test.mjs', 'replay-eval.test.mjs'],
  truncated: ['test', 'priority.test.mjs', 'stack-priority.test.mjs'],
  nested: ['src/adapters', 'pyi/observations.mjs', 'pi/'],
  known: ['research/interventions', 'compaction-declaration/README.md', 'compaction-declarations/'],
  beyond: ['research/interventions', 'go-diagnostics-repair/README.md', 'go-diagnostic-repair/'],
  dotted: ['src/adapters', 'tooling.signals.mjs', 'tooling-signals.mjs'],
};
