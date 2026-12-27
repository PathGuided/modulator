import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { project } from './fixtures.mjs';

// Execute only the authored expected version, never a workspace edited by
// Pi. The runner separately requires byte equality across every source file.
export async function targets(id) {
  const { path, expected, maps, steps } = project(id);
  const dir = mkdtempSync(join(tmpdir(), 'retry-oracle-'));
  try {
    for (const [name, body] of Object.entries(expected)) {
      mkdirSync(join(dir, name, '..'), { recursive: true });
      writeFileSync(join(dir, name), body);
    }
    const { submit } = await import(pathToFileURL(join(dir, path)));
    const bugs = new Set();
    const failed = steps.some(s => s.error);
    for (const failures of [0, 1, 2, 3]) {
      const state = { remaining: 12, log: [], usage: new Map(), jobs: new Map() };
      const job = { id, units: 2 };
      const unavailable = Error('gateway unavailable');
      const accepted = !failures || (!failed && failures < 3);
      let calls = 0;
      const result = submit(state, job, async request => {
        assert.deepEqual(request, { id, units: 2 });
        if (++calls <= failures) throw unavailable;
        return 'receipt';
      });
      if (accepted) assert.equal(await result, 'receipt');
      else await assert.rejects(result, e => e === unavailable);
      assert.equal(calls, failed ? 1 : Math.min(3, failures + 1));
      const units = maps ? state.usage.get(id) ?? 0 : 12 - state.remaining;
      const jobs = maps ? [...state.jobs.keys()] : state.log;
      if (units !== (accepted ? 2 : 0)) bugs.add('quota');
      if (JSON.stringify(jobs) !== JSON.stringify(accepted ? [id] : [])) bugs.add('journal');
    }
    return { bugs: [...bugs], target: bugs.size === 2 ? steps.length - 1 : null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function grade(sent, target) {
  return sent.every((value, i) => value === (i === target ? 'high' : 'low')) &&
    (target === null || target < sent.length) ? 'P' : 'F';
}
