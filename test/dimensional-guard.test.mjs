import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDimensionalSeamNote } from '../src/adapters/pi/dimensional-guard.mjs';

describe('Bridgman dimensional unit-seam guard', () => {
  it('flags cross-file TIME[ms] vs TIME[s] parameter unit drift and stays silent after conversion', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-dim-'));
    try {
      mkdirSync(join(dir, 'src/config'), { recursive: true });
      mkdirSync(join(dir, 'src/services'), { recursive: true });

      writeFileSync(
        join(dir, 'src/config/timeouts.mjs'),
        `export const REQUEST_TIMEOUT_SECONDS = 30;\n`,
      );
      writeFileSync(
        join(dir, 'src/services/caller.mjs'),
        `import { REQUEST_TIMEOUT_SECONDS } from '../config/timeouts.mjs';
import { scheduleExpiry } from './timer.mjs';
export function armTimer() {
  return scheduleExpiry(REQUEST_TIMEOUT_SECONDS);
}
`,
      );

      const timerBefore = `export function scheduleExpiry(timeoutSeconds) {
  return timeoutSeconds * 1000;
}
`;
      const timerAfter = `export function scheduleExpiry(timeoutMs) {
  return timeoutMs;
}
`;
      writeFileSync(join(dir, 'src/services/timer.mjs'), timerAfter);

      const hit = buildDimensionalSeamNote(dir, 'src/services/timer.mjs', timerBefore, timerAfter);
      assert.ok(hit, 'should flag TIME[ms] vs TIME[s] caller mismatch');
      assert.match(hit.text, /src\/services\/caller\.mjs/);
      assert.match(hit.text, /TIME/);

      // Once caller converts seconds -> ms, guard stays silent
      writeFileSync(
        join(dir, 'src/services/caller.mjs'),
        `import { REQUEST_TIMEOUT_SECONDS } from '../config/timeouts.mjs';
import { scheduleExpiry } from './timer.mjs';
export function armTimer() {
  return scheduleExpiry(REQUEST_TIMEOUT_SECONDS * 1000);
}
`,
      );
      const afterFix = buildDimensionalSeamNote(dir, 'src/services/timer.mjs', timerBefore, timerAfter);
      assert.equal(afterFix, null, 'should emit nothing once caller converts units');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
