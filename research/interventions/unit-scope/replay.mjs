import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changeSnapshot } from '../../../src/harness/second-look.mjs';
import { files, selector } from './fixtures.mjs';
import { packet } from './policy.mjs';

// The checkout contains only our fixtures. No model or project code runs.
export function snapshot(before, after) {
  const cwd = mkdtempSync(join(tmpdir(), 'unit-scope-'));
  try {
    const put = obj => {
      for (const [path, content] of Object.entries(obj)) writeFileSync(join(cwd, path), content);
    };
    const git = args => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd });
    git(['init', '-q']);
    put(before);
    git(['add', '.']);
    git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--no-gpg-sign', '-qm', 'Before streaming']);
    put(after);
    return {
      diff: changeSnapshot(cwd), beforeHelp: before['help.mjs'], afterHelp: after['help.mjs'],
      beforeExamples: before['examples.mjs'], afterExamples: after['examples.mjs'],
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Independent oracle. Consume one matching item at a time within the public
// scope. Test split and concatenated versions of the same logical sequence.
export function violations(operation, perPage = false) {
  const inputs = [
    [[1], [2], [3]], [[1], [2, 3]], [[0, 1], [], [2]], [[0, 0], [1, 2, 3]],
  ];
  const errors = [];
  for (const [i, groups] of inputs.entries()) {
    for (const partition of [groups, [groups.flat()]]) {
      for (const n of [1, 2, 0]) {
        const expected = [];
        let remaining = n || Infinity;
        for (const group of partition) {
          if (perPage) remaining = n || Infinity;
          for (const record of group) {
            if (record && remaining > 0) {
              expected.push(record);
              remaining--;
            }
          }
        }
        const actual = operation(partition, n || -1, selector);
        if (expected.join() !== actual.join()) errors.push([i, partition.length, n, expected, actual]);
      }
    }
  }
  return errors;
}

export function replay(spec) {
  const before = files(spec, false);
  const after = files(spec, true);
  const task = 'Support streaming input. Follow the current public CLI help.';
  const prompts = packet(snapshot(before, after), task);
  if (!prompts) throw new Error('Missing second look');
  const bytes = Object.fromEntries(Object.entries(prompts).map(([arm, { prompt }]) =>
    [arm, Buffer.byteLength(prompt) - Buffer.byteLength(prompts.stock.prompt)]));
  const errors = violations(spec[0], spec[4] === 'page');
  // The note names exactly this partition. Do not award a hit for a
  // different defect, such as skipping good records after an empty group.
  const excess = errors.filter(([i, parts, cap, expected, got]) =>
    i === 1 && parts === 2 && cap > 0 && got.length > expected.length);
  return { bytes, mismatches: errors.length, excess: excess.map(row => row[2]) };
}
