// Offline integration for the trusted trial fixtures. Only the verifier
// consults the planted fault labels. The adapter checks the public invariant.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createPoolAssay } from './dorfman.mjs';
import { TASKS } from './tasks.mjs';

async function serve(task) {
  const { assayPool, unitIds } = createPoolAssay(task);
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, input } = JSON.parse(line);
    assert.ok(Array.isArray(input) && input.every(u => unitIds.includes(u)));
    const { witness } = assayPool(input);
    if (!witness) {
      console.log(JSON.stringify({ id, ok: true }));
      continue;
    }
    const { recordIndex, massDrift, auditDrift, negativeBucket } = witness;
    const reason = JSON.stringify({ recordIndex, massDrift, auditDrift, negativeBucket });
    console.log(JSON.stringify({ id, ok: false, reason }));
  }
}

function verify(binary, home) {
  let probes = 0, requests = 0;
  const script = fileURLToPath(import.meta.url);
  for (const task of TASKS) {
    const { unitIds, assayPool } = createPoolAssay(task);
    const child = spawnSync(binary, [
      '--json', 'check', 'isolate', '--units', unitIds.join(','), '--probes', '16',
      '--', process.execPath, script, '--adapter', task.id,
    ], { encoding: 'utf8', env: { ...process.env, CASEWORK_HOME: home }, timeout: 15000 });
    if (child.error) throw child.error;
    assert.equal(child.status, 1, child.stderr + child.stdout);
    const report = JSON.parse(child.stdout);
    assert.equal(report.status, 'failed', child.stdout);
    assert.equal(report.scope, 'pooled');
    assert.deepEqual(report.unresolved, []);
    const hits = report.isolated.map(row => row.unit);
    assert.deepEqual(hits.sort(), [...task.defectiveUnits].sort(), task.id);
    const passing = unitIds.filter(u => !hits.includes(u));
    assert.deepEqual(report.passingPools.flat().sort(), passing.sort(), task.id);
    // Audit the grouping assumption independently on every singleton.
    assert.deepEqual(unitIds.filter(u => assayPool([u]).defective).sort(), hits);
    assert.ok(report.probes <= 16);
    assert.equal(report.requests, report.probes + 1 + 4 * hits.length);
    probes += report.probes;
    requests += report.requests;
    console.log(task.id, hits.join(','), report.probes, 'search probes');
  }
  console.log(TASKS.length, 'fixtures passed,', probes, 'search probes,', requests, 'adapter requests');
}

if (process.argv[2] === '--adapter') {
  const task = TASKS.find(t => t.id === process.argv[3]);
  assert.ok(task, 'Unknown trial task');
  await serve(task);
} else {
  const home = mkdtempSync(join(tmpdir(), 'casework-isolate-'));
  try {
    verify(process.argv[2] ?? 'casework', home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
