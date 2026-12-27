import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareGrader } from './grader.mjs';
import { workspace } from './workspace.mjs';
import { calibration, faults } from './faults.mjs';

const root = mkdtempSync(join(tmpdir(), 'negative-controls-'));
try {
  const grade = prepareGrader(root);
  assert(grade(workspace(root)).pass);
  for (const [id, changes] of Object.entries({ ...calibration, ...faults })) {
    const variants = changes.length > 1 ? [changes, ...changes.map(x => [x])] : [changes];
    for (const mutations of variants) {
      assert.deepEqual(grade(workspace(root, mutations)), { pass: false, reason: 'guest failure' }, id);
    }
    console.log(id, variants.length, 'negative controls rejected');
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
