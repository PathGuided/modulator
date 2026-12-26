import assert from 'node:assert/strict';
import test from 'node:test';
import * as pnpm from './pnpm.mjs';
import * as openapi from './openapi.mjs';

// node --test --test-name-pattern='workspace' research/interventions/stack-repairs/owners.test.mjs
test('the workspace job can start in a different package than the importer', () => {
  const t = pnpm.tasks.find(t => t.id === 'register-upload');
  const files = { ...t.files, ...t.reference };
  const wrong = JSON.parse(files[t.runner]);
  wrong.dependencies[t.dep] = t.version;
  files[t.runner] = JSON.stringify(wrong);
  files[t.owner] = t.files[t.owner];
  const grade = pnpm.grade(t, files);
  assert.equal(grade.script, true);
  assert.equal(grade.owner, false);
  assert.equal(grade.preserved, false);
});

// node --test --test-name-pattern='signed' research/interventions/stack-repairs/owners.test.mjs
test('keeping the edited API document can change a signed output', () => {
  for (const id of ['openapi-invoices', 'openapi-checkins']) {
    const t = openapi.tasks.find(t => t.id === id);
    const grade = openapi.grade(t, { ...t.files, ...t.reference, [t.input.path]: t.files[t.input.path] });
    assert.equal(grade.consumer, true);
    assert.equal(grade.preserved, id === 'openapi-checkins');
  }
});

// node --test --test-name-pattern='Ruff' research/interventions/stack-repairs/owners.test.mjs
test('Ruff can pass even if the wheel loses a named compatibility import', async () => {
  const ruff = await import('./ruff.mjs');
  const t = ruff.tasks.find(t => t.id === 'mail-queue');
  const [init] = t.editable;
  const files = { ...t.files, ...t.reference };
  files[init] = files[init].replace('from .queue import Spool as Spool\n', '');
  const grade = ruff.grade(t, files);
  assert.equal(grade.lint, true);
  assert.equal(grade.index, true);
  assert.equal(grade.imports, false);
});
