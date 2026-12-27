import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAcquireReleaseExitNote } from '../src/adapters/pi/acquire-release-guard.mjs';

describe('Dijkstra acquire-release exit-symmetry guard', () => {
  it('flags early return and unguarded await bypassing release outside finally', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-ar-'));
    try {
      mkdirSync(join(dir, 'src/infra'), { recursive: true });
      mkdirSync(join(dir, 'src/workers'), { recursive: true });

      writeFileSync(
        join(dir, 'src/infra/lease.mjs'),
        `export function acquireLease(key) {
  if (held.has(key)) throw new Error('lease already held');
  held.add(key);
}
export function releaseLease(key) { held.delete(key); }
`,
      );

      const leakySrc = `import { acquireLease, releaseLease } from '../infra/lease.mjs';
export async function processJob(job) {
  acquireLease(job.key);
  if (!job.valid) return { skipped: true };
  const result = await runStep(job);
  releaseLease(job.key);
  return result;
}
`;
      writeFileSync(join(dir, 'src/workers/job.mjs'), leakySrc);

      const hit = buildAcquireReleaseExitNote(dir, 'src/workers/job.mjs', leakySrc);
      assert.ok(hit, 'should flag early return bypassing releaseLease');
      assert.match(hit.text, /acquireLease/);
      assert.match(hit.text, /releaseLease/);
      assert.match(hit.text, /src\/infra\/lease\.mjs/);

      // Properly wrapped in try/finally stays silent
      const safeSrc = `import { acquireLease, releaseLease } from '../infra/lease.mjs';
export async function processJob(job) {
  acquireLease(job.key);
  try {
    if (!job.valid) return { skipped: true };
    const mapped = job.items.map((x) => { return x * 2; });
    return await runStep(mapped);
  } finally {
    releaseLease(job.key);
  }
}
`;
      const clean = buildAcquireReleaseExitNote(dir, 'src/workers/job.mjs', safeSrc);
      assert.equal(clean, null, 'should emit nothing when release is in finally');

      // Handle-returning factory (no release in same function) stays silent
      const factorySrc = `import { acquireLease } from '../infra/lease.mjs';
export function openSession(key) {
  acquireLease(key);
  return { key };
}
`;
      assert.equal(buildAcquireReleaseExitNote(dir, 'src/workers/job.mjs', factorySrc), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
