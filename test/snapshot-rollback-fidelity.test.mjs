import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSnapshotRollbackFidelity } from '../src/adapters/pi/snapshot-rollback-fidelity.mjs';

function missingChecks(name) {
  const diffText = [
    '+++ b/src/journal.ts',
    `+function ${name}(value, key) {`,
    '+  const item = Object.getOwnPropertyDescriptor(value, key)?.value;',
    '+  return isPlainObject(item) ? { ...item } : item;',
    '+}',
    '+function restoreProperty(value, key, saved) { value[key] = saved; }',
  ].join('\n');
  return analyzeSnapshotRollbackFidelity({ diffText }).missingChecks;
}

test('rollback checks follow the captured property in either snapshot naming order', () => {
  for (const name of ['captureSnapshotProperty', 'capturePropertySnapshot']) {
    assert.deepEqual(missingChecks(name), [
      'accessor_property_delete_restore',
      'embedded_class_instance_isolation',
    ], name);
  }
});

test('an unrelated capture helper beside a restore function does not imply a snapshot', () => {
  assert.deepEqual(missingChecks('capturePropertyMetadata'), []);
});
