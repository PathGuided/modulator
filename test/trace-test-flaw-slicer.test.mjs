import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildMyersTraceTestFlawPrompt,
  buildTraceTestFlawSliceNote,
  formatProductionCallChainSlices,
} from '../src/adapters/pi/trace-test-flaw-slicer.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { loadBundledPacks } from '../src/packs/index.mjs';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';

function makeTempProject() {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-trace-test-flaw-'));
  mkdirSync(join(dir, 'src', 'services'), { recursive: true });
  mkdirSync(join(dir, 'src', 'policies'), { recursive: true });
  mkdirSync(join(dir, 'tests'), { recursive: true });

  writeFileSync(
    join(dir, 'src', 'index.mjs'),
    "export { evaluateQuota } from './services/quota.mjs';\n",
  );
  writeFileSync(
    join(dir, 'src', 'services', 'quota.mjs'),
    [
      "import { clampLimit } from '../policies/limits.mjs';",
      '',
      'export function evaluateQuota(used, requestedLimit) {',
      '  const cap = clampLimit(requestedLimit);',
      '  return { allowed: used <= cap, cap };',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'src', 'policies', 'limits.mjs'),
    [
      'export function clampLimit(limit) {',
      '  if (limit < 0) return 0;',
      '  return limit > 100 ? 99 : limit;',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(dir, 'tests', 'quota.test.mjs'),
    [
      "import assert from 'node:assert/strict';",
      "import { evaluateQuota } from '../src/index.mjs';",
      '',
      'export function runQuotaCheck() {',
      '  const out = evaluateQuota(10, 50);',
      '  assert.ok(out);',
      '}',
      '',
    ].join('\n'),
  );
  return dir;
}

test('buildTraceTestFlawSliceNote follows 2-hop barrel re-exports into covered production code', () => {
  const dir = makeTempProject();
  try {
    const spec = [
      '1. clampLimit must cap limits above 100 at exactly 100.',
      '2. evaluateQuota returns allowed=true when used <= cap.',
    ].join('\n');

    const note = buildTraceTestFlawSliceNote(
      dir,
      {
        verdict: 'needs-fix',
        findings: [
          {
            file: 'tests/quota.test.mjs',
            line: 6,
            severity: 'blocking',
            summary: 'Assertion assert.ok(out) is vacuous and does not check cap boundary.',
          },
        ],
      },
      spec,
    );

    assert.ok(note, 'expected a resolved call-chain slice note');
    assert.equal(note.slices.length, 2);
    assert.equal(note.slices[0].hop, 1);
    assert.equal(note.slices[0].path, 'src/services/quota.mjs');
    assert.equal(note.slices[0].symbol, 'evaluateQuota');
    assert.equal(note.slices[1].hop, 2);
    assert.equal(note.slices[1].path, 'src/policies/limits.mjs');
    assert.equal(note.slices[1].symbol, 'clampLimit');
    assert.match(note.text, /\[Hop 1\] src\/services\/quota\.mjs/);
    assert.match(note.text, /\[Hop 2\] src\/policies\/limits\.mjs/);
    assert.match(note.text, /cap limits above 100 at exactly 100/);

    const builderSlice = formatProductionCallChainSlices(note.slices);
    assert.match(builderSlice, /\[Hop 2\] src\/policies\/limits\.mjs/);
    assert.doesNotMatch(builderSlice, /submit_verdict/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildTraceTestFlawSliceNote returns null when cited test has no resolvable local production imports', () => {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-trace-test-flaw-empty-'));
  try {
    mkdirSync(join(dir, 'tests'), { recursive: true });
    writeFileSync(
      join(dir, 'tests', 'standalone.test.mjs'),
      "import assert from 'node:assert/strict';\nassert.equal(1 + 1, 2);\n",
    );
    const note = buildTraceTestFlawSliceNote(dir, {
      verdict: 'needs-fix',
      findings: [{ file: 'tests/standalone.test.mjs', line: 2, severity: 'blocking', summary: 'Weak test' }],
    });
    assert.equal(note, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildMyersTraceTestFlawPrompt resolves TypeScript ESM .js imports to .ts modules', () => {
  const files = {
    'tests/calc.test.ts': "import { computeFee } from '../src/calc.js';\ncomputeFee(10);\n",
    'src/calc.ts': 'export function computeFee(amount: number) {\n  return amount * 0.1;\n}\n',
  };
  const out = buildMyersTraceTestFlawPrompt(files, '', {
    verdict: 'needs-fix',
    findings: [{ file: 'tests/calc.test.ts', line: 2, severity: 'blocking', summary: 'No assertion' }],
  });
  assert.equal(out.slices.length, 1);
  assert.equal(out.slices[0].path, 'src/calc.ts');
  assert.equal(out.slices[0].symbol, 'computeFee');
});

test('Pi review finish hook appends covered production call-chain slice on trace-test-flaw refusal', async () => {
  const dir = makeTempProject();
  const scratchDir = mkdtempSync(join(tmpdir(), 'modulator-trace-test-flaw-scratch-'));
  const prevEnv = process.env.PI_MODULATOR_TRACE_TEST_FLAW_SLICER;
  try {
    const packs = loadBundledPacks().packs.map((entry) => entry.pack);
    const makeController = () => {
      const registry = createDefaultRegistry();
      const adapter = createPiAdapter({
        cwd: dir,
        scratchDir,
        registry,
        mode: 'active',
        reviewRunner: async () => ({ verdict: 'pass', findings: [], summary: 'ok' }),
      });
      const engine = createEngine({
        packs,
        registry,
        capabilities: adapter.getCapabilities(),
        mode: 'active',
      });
      return createPiHookController({
        adapter,
        engine,
        cwd: dir,
        role: 'review',
        mode: 'active',
        reviewBrief: () => '1. clampLimit must cap limits above 100 at exactly 100.',
      });
    };

    delete process.env.PI_MODULATOR_TRACE_TEST_FLAW_SLICER;
    const controller = makeController();
    const ctx = { cwd: dir };
    await controller.onSessionStart({ sessionId: 'sess-slice-1', cwd: dir, role: 'review', mode: 'active' }, ctx);

    const refusal = await controller.onFinishAttempt(
      {
        finish_kind: 'review_verdict',
        verdict: 'needs-fix',
        review_result: {
          reviewer_session_id: 'rev-slice-1',
          verdict: 'needs-fix',
          findings: [
            {
              path: 'tests/quota.test.mjs',
              line: 6,
              severity: 'blocking',
              summary: 'Vacuous assertion in test.',
            },
          ],
        },
      },
      ctx,
    );

    assert.equal(refusal.refused, true);
    assert.ok(Array.isArray(refusal.ruleIds) && refusal.ruleIds.includes('trace-test-flaw'));
    assert.match(refusal.reason, /\[trace-test-flaw: Covered Production Call-Chain Slice\]/);
    assert.match(refusal.reason, /src\/services\/quota\.mjs/);
    assert.match(refusal.reason, /src\/policies\/limits\.mjs/);
    assert.match(refusal.reason, /clampLimit/);

    // Opt-out via env var restores the bare refusal without the slice.
    process.env.PI_MODULATOR_TRACE_TEST_FLAW_SLICER = '0';
    const controller2 = makeController();
    await controller2.onSessionStart({ sessionId: 'sess-slice-2', cwd: dir, role: 'review', mode: 'active' }, ctx);
    const bareRefusal = await controller2.onFinishAttempt(
      {
        finish_kind: 'review_verdict',
        verdict: 'needs-fix',
        review_result: {
          reviewer_session_id: 'rev-slice-1',
          verdict: 'needs-fix',
          findings: [
            {
              path: 'tests/quota.test.mjs',
              line: 6,
              severity: 'blocking',
              summary: 'Vacuous assertion in test.',
            },
          ],
        },
      },
      ctx,
    );
    assert.equal(bareRefusal.refused, true);
    assert.doesNotMatch(bareRefusal.reason, /Covered Production Call-Chain Slice/);
  } finally {
    if (prevEnv === undefined) delete process.env.PI_MODULATOR_TRACE_TEST_FLAW_SLICER;
    else process.env.PI_MODULATOR_TRACE_TEST_FLAW_SLICER = prevEnv;
    rmSync(dir, { recursive: true, force: true });
    rmSync(scratchDir, { recursive: true, force: true });
  }
});
