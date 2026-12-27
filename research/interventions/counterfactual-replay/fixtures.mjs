import assert from 'node:assert/strict';
import { TASKS } from '../failing-test-hunk-attribution/tasks.mjs';

// One wrong return at a caller or a dependency. Retain the other edits,
// including the unrelated unfinished requirement, in both arms.
const changes = [
  ['freight', 'helper', 'Math.ceil(raw * 2) / 2', 'Math.ceil(raw * 2)'],
  ['quota', 'caller', "':' + bucket", "':' + (bucket + 1)"],
  ['sku', 'helper', 'code: Number(m[2])', 'code: Number(m[2].slice(1))'],
  ['billing', 'caller', 'priceDiffCents * frac', 'priceDiffCents * (1 - frac)'],
  ['log', 'helper', "opts?.maskChar ?? '*'", "opts?.maskChar ?? '#'"],
  ['search', 'caller', 'new Set(terms).size', 'terms.length'],
  ['webhook', 'helper', 'attempt - 1', 'attempt'],
  ['metric', 'caller', "m + '{env=' + e", "metric + '{env=' + e"],
  ['geo', 'helper', 'DEFAULT_COORD_DECIMALS;', '2;'],
  ['flag', 'caller', "b < 50 ? 'A' : 'B'", "b <= 50 ? 'A' : 'B'"],
];

export function fixture([id, location, old, replacement]) {
  const task = TASKS.find(t => t.id.startsWith(id + '-'));
  const caller = Object.keys(task.workingFiles).find(p =>
    p !== task.targetPath && p !== task.helperPath && task.workingFiles[p] !== task.headFiles[p]);
  const changed = location === 'helper' ? task.helperPath : caller;
  const good = { ...task.workingFiles, [task.helperPath]: task.referencePatch[task.helperPath] };
  assert.equal(good[changed].split(old).length, 2, id);
  const current = { ...good, [changed]: good[changed].replace(old, replacement) };
  return { id, before: task.headFiles, current, focus: [task.suitePaths[3]], all: task.suitePaths, changed, good };
}

export const calibration = changes.slice(0, 2).map(fixture);
export const cases = changes.slice(2).map(fixture);
