// Offline adapter for the fixed relative ESM imports and TAP dialect of the triage fixtures.
import { posix } from 'node:path';
import { executeVerboseTestSuites, parseTapOutput } from '../failing-test-hunk-attribution/tasks.mjs';

function dependencies(files, entry, seen = new Set()) {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  for (const [, path] of files[entry].matchAll(/from ['"](\.\.?\/[^'"]+)['"]/g)) {
    dependencies(files, posix.join(posix.dirname(entry), path), seen);
  }
  return seen;
}

export function observe(files, suites) {
  const run = executeVerboseTestSuites(files, suites);
  const { failures } = parseTapOutput(run.text);
  const names = [...run.passedSet, ...failures.map(f => f.id)].sort();
  if (new Set(names).size !== run.total || failures.some(f => f.id.endsWith(' :: compile'))) return null;
  return { names, failures, passed: run.passedSet };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The caller supplies only observations and the two snapshots. No task labels.
export function diagnose(before, current, suites, policy, run = observe) {
  const result = { file: null, extraRuns: 0 };
  const paths = Object.keys(before);
  if (paths.length !== Object.keys(current).length || paths.some(p => !Object.hasOwn(current, p))) return result;
  const edits = paths.filter(p => before[p] !== current[p]);
  if (edits.some(p => !p.startsWith('src/')) || edits.length < 2 || edits.length > 4) return result;
  const past = run(before, suites);
  const now = run(current, suites);
  if (!past || !now || !same(past.names, now.names)) return result;
  const broken = now.failures.filter(f => past.passed.has(f.id));
  if (!broken.length) return result;

  const imports = new Map(suites.map(s => [s, dependencies(current, s)]));
  const candidates = edits.filter(p => broken.every(f => imports.get(f.suite).has(p)));
  if (!candidates.length) return result;

  // Rank files in every failing suite by the number of previously green cases
  // that import them. Fewer unaffected cases means stronger association.
  const exposure = p => [...past.passed].filter(id => imports.get(id.split(' :: ')[0]).has(p)).length;
  // In a focused test all files on a single import chain can tie. Prefer
  // the first module visited from the first failing suite in that case.
  const order = [...imports.get(broken[0].suite)];
  const ranked = candidates.sort((a, b) => exposure(a) - exposure(b) || order.indexOf(a) - order.indexOf(b));
  if (policy === 'imports') {
    result.file = ranked[0];
    return result;
  }

  if (ranked.length < 2) return result;

  const replay = files => {
    result.extraRuns++;
    return run(files, suites);
  };
  const winners = [];
  for (const p of ranked) {
    const variant = replay({ ...current, [p]: before[p] });
    if (!variant || !same(variant.names, now.names)) return result;
    if (past.names.every(id => !past.passed.has(id) || variant.passed.has(id))) winners.push(p);
  }
  if (winners.length !== 1) return result;
  const restored = replay({ ...current });
  if (restored && same(restored.names, now.names) && same(restored.failures, now.failures)) {
    result.file = winners[0];
  }
  return result;
}
