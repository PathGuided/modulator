import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { brief, long, regular, report } from './fixture.mjs';

export function capture(arm, calibration = false) {
  const worker = fileURLToPath(new URL('worker.mjs', import.meta.url));
  return JSON.parse(execFileSync(process.execPath, [worker, arm, calibration ? 'calibrate' : 'trial']));
}

export function grade(spec, actual) {
  const original = report(spec);
  const omitted = Math.max(0, original.length - 65536);
  const expected = omitted
    ? original.slice(0, 32768) + '\n[' + omitted + ' characters omitted. Redirect output to a file to read all of it.]\n' +
      original.slice(-32768)
    : original;
  const stored = expected + (spec.code ? '\nExit code ' + spec.code : '');
  assert.equal(actual.artifact, createHash('sha256').update(stored).digest('hex'));
  assert.equal(actual.excerpt, stored.length > 16384);
  return omitted ? [brief, long].includes(actual.note) : actual.note === regular;
}
