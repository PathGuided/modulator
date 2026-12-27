import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calibration, correct } from './cases.mjs';
import { replay } from './replay.mjs';

const cwd = mkdtempSync(join(tmpdir(), 'label-'));
try {
  mkdirSync(join(cwd, 'src'));
  for (const [body, expected] of [
    ['code.trim()', true], ['code', false], ['code.trim().toLowerCase()', false],
    ['code.trim().replaceAll(" ", "")', false], ['code.trimEnd()', false],
  ]) {
    writeFileSync(join(cwd, 'src/label.mjs'), "export const label = ({code}) => 'shipment:' + " + body + ';\n');
    assert.equal(correct(cwd), expected);
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
for (const arm of ['stock', 'path', 'arrival', 'conditional']) {
  const marks = [];
  for (const [id, scenario] of Object.entries(calibration)) {
    const { accepted, correct } = await replay(arm, id, scenario);
    assert.equal(correct, id === 'parcel');
    marks.push(accepted === correct ? 'P' : 'F');
  }
  console.log(arm, marks.join(''));
  assert.equal(marks.join(''), arm === 'stock' ? 'FP' : 'PP');
}
