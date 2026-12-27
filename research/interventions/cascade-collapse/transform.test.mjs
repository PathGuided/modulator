import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { collapseCascade } from './transform.mjs';

const rootDir = fileURLToPath(new URL('./fixture/', import.meta.url));

test('named imports and different receivers lead back to the shared username type', () => {
  // tsc 5.9.3 --noEmit --pretty false, run from fixture/
  const text = `src/index.ts(18,27): error TS18048: 'updated.username' is possibly 'undefined'.
src/profile-service.ts(8,7): error TS18048: 'user.username' is possibly 'undefined'.
src/profile-service.ts(14,10): error TS18048: 'user.username' is possibly 'undefined'.
src/report-service.ts(7,34): error TS18048: 'user.username' is possibly 'undefined'.
src/types.ts(27,10): error TS18048: 'user.username' is possibly 'undefined'.
src/user-service.ts(12,10): error TS18048: 'user.username' is possibly 'undefined'.`;
  const windowsText = text.replaceAll('src/', 'src\\').replaceAll('\n', '\r\n');
  for (const diagnostics of [text, windowsText]) {
    const result = collapseCascade({ text: diagnostics }, { rootDir });
    assert.deepEqual(result.rootFiles, ['src/types.ts']);
    assert.equal(result.rootCauses, 1);
    assert.equal(result.collapsedCount, 5);
    assert.match(result.text, /ROOT CAUSE \[TS18048\] src\/types\.ts:27/);
  }
});
