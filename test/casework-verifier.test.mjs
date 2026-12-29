import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  CASEWORK_VERIFIER_MARK,
  createPiAdapter,
  createPiHookController,
  crystallizeCaseworkRecipe,
  evaluateCaseworkWithEvidentGates,
  formatCaseworkVerifierHoldMessage,
  loadCaseworkRecipes,
} from '../src/adapters/pi/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';

const GIT_ENV = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
};

const CASEWORK_BIN = process.env.CASEWORK_BIN || 'casework';
const HAS_CASEWORK = spawnSync(CASEWORK_BIN, ['--version'], { stdio: 'ignore' }).status === 0;

function initRepo(dir, files) {
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: GIT_ENV });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
}

describe('Bet 2: Evident-Validated Casework Verifier & KNighter Recipe Crystallizer', () => {
  let scratch;

  beforeEach(() => {
    scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-cw-verif-')));
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it('enforces Gate 1 normative spec grounding, recipe loading, and hold formatting without requiring external binary', async () => {
    const repo = join(scratch, 'pure-node-repo');
    initRepo(repo, {
      'src/app.mjs': 'export const ok = true;\n',
      '.modulator/casework-recipes/r1.json': JSON.stringify({
        summary: 'Boundary limit 10',
        spec_quote: 'accepts up to 10 items inclusive',
        recipe: { kind: 'boundary', limit: 10, command: ['node', 'src/app.mjs', '{value}'] },
      }),
    });
    const loaded = loadCaseworkRecipes(repo);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].id, 'r1');

    const rejected = await evaluateCaseworkWithEvidentGates({
      cwd: repo,
      recipe: loaded[0].recipe,
      specText: '# App\n## Requirements\n- Accepts up to 10 items inclusive.\n## Illustrative Example\n- Prints a table.',
      specQuote: 'Prints a table.',
    });
    assert.equal(rejected.verdict, 'rejected_ungrounded_spec');
    assert.equal(rejected.gates.specQuote.status, 'ILLUSTRATIVE_EXAMPLE_ONLY');

    const msg = formatCaseworkVerifierHoldMessage({
      cacheHit: true,
      finishWaitMs: 0,
      findings: [{ id: 'r1', summary: 'Boundary limit 10', candidateRun: { parsed: { check: 'boundary', reproduced: '3/3', input: 10, expected: 0, actual: 1 } }, gates: { diffReachability: { diffLinesHit: 2 } } }],
    });
    assert.match(msg, /\[modulator casework-verifier\]/);
    assert.match(msg, /input=10/);
    assert.equal(formatCaseworkVerifierHoldMessage({ findings: [] }), null);
  });

  it('rejects missing and partial reproduction evidence in both gates', { skip: process.platform === 'win32' }, async () => {
    const cwd = join(scratch, 'candidate');
    initRepo(cwd, { 'app.mjs': 'export const ok = true;' });
    const bin = join(scratch, 'casework');
    const recipe = { kind: 'boundary', limit: 1, command: ['node', 'app.mjs'] };
    for (const reproduced of [undefined, '1/1', '0/0', '2/3']) {
      const report = JSON.stringify({ status: 'failed', reproduced });
      writeFileSync(bin, `#!/bin/sh\necho '${report}'\nexit 1\n`, { mode: 0o755 });
      const result = await evaluateCaseworkWithEvidentGates({ cwd, recipe, caseworkBin: bin });
      assert.equal(result.verdict, 'inconclusive_harness');
      const validation = await crystallizeCaseworkRecipe({ preFixDir: cwd, postFixDir: cwd, recipe, caseworkBin: bin });
      assert.equal(validation.valid, false);
      assert.equal(validation.postFix, null);
    }
  });

  it('catches real boundary bug (3/3 confirmed) and enforces Gate 1 (spec grounding) & Gate 2 (baseline overreach)', { skip: !HAS_CASEWORK && 'casework binary not installed' }, async () => {
    const repo = join(scratch, 'boundary-repo');
    initRepo(repo, {
      'src/batch.mjs': [
        'export function isValidBatchSize(n) {',
        '  return Number.isInteger(n) && n >= 1 && n <= 50;',
        '}',
        'if (import.meta.url === `file://${process.argv[1]}`) {',
        '  const n = Number(process.argv[2]);',
        '  process.exit(isValidBatchSize(n) ? 0 : 1);',
        '}',
        '',
      ].join('\n'),
    });

    // Introduce off-by-one bug: n < 50 instead of n <= 50
    writeFileSync(
      join(repo, 'src/batch.mjs'),
      [
        'export function isValidBatchSize(n) {',
        '  return Number.isInteger(n) && n >= 1 && n < 50;',
        '}',
        'if (import.meta.url === `file://${process.argv[1]}`) {',
        '  const n = Number(process.argv[2]);',
        '  process.exit(isValidBatchSize(n) ? 0 : 1);',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );

    const specText = [
      '# Batch CLI',
      '## Requirements',
      '- The batch command must accept integer sizes 1 through 50 inclusive and exit 0 for valid sizes and 1 otherwise.',
      '## Illustrative Example',
      '- For example, passing `--format=pretty` displays a table.',
    ].join('\n');

    const recipe = {
      kind: 'boundary',
      limit: 50,
      expect_exit: 0,
      over_exit: 1,
      command: [process.execPath, 'src/batch.mjs', '{value}'],
    };

    // Gate 1 rejection: illustrative-only quote rejected before running
    const ungrounded = await evaluateCaseworkWithEvidentGates({
      cwd: repo,
      recipe,
      specText,
      specQuote: 'passing `--format=pretty` displays a table',
      caseworkBin: CASEWORK_BIN,
    });
    assert.equal(ungrounded.verdict, 'rejected_ungrounded_spec');
    assert.equal(ungrounded.gates.specQuote.status, 'ILLUSTRATIVE_EXAMPLE_ONLY');
    assert.equal(ungrounded.candidateRun, null);

    // Valid grounded check catches exact bug (input=50, 3/3 reproduced, diff reached!)
    const caught = await evaluateCaseworkWithEvidentGates({
      cwd: repo,
      recipe,
      specText,
      specQuote: 'accept integer sizes 1 through 50 inclusive',
      checkKind: 'legacy_preservation',
      caseworkBin: CASEWORK_BIN,
    });
    assert.equal(caught.verdict, 'confirmed_defect');
    assert.equal(caught.admissible, true);
    assert.equal(caught.confirmedFailure, true);
    assert.equal(caught.candidateRun.parsed.input, 50);
    assert.equal(caught.candidateRun.parsed.reproduced, '3/3');
    assert.equal(caught.gates.diffReachability.status, 'DIFF_REACHED');
    assert.ok(caught.gates.diffReachability.diffLinesHit >= 1);
    assert.equal(caught.gates.differentialBaseline.status, 'PASSED_ON_BASELINE');

    // Gate 2a: absurd overreach (limit=100, control=99 fails) -> rejected as inconclusive_harness
    const absurdOverreach = await evaluateCaseworkWithEvidentGates({
      cwd: repo,
      recipe: { kind: 'boundary', limit: 100, expect_exit: 0, over_exit: 1, command: [process.execPath, 'src/batch.mjs', '{value}'] },
      specText,
      specQuote: 'accept integer sizes 1 through 50 inclusive',
      checkKind: 'legacy_preservation',
      caseworkBin: CASEWORK_BIN,
    });
    assert.equal(absurdOverreach.verdict, 'inconclusive_harness');
    assert.equal(absurdOverreach.confirmedFailure, false);

    // Gate 2b: subtle overreach on a CLEAN passing candidate (benign edit on n <= 50, witness demands limit=51;
    // control=50 passes, 51 fails 3/3 on candidate -> raw Casework false-alarms, Evident Gate 2b catches it on HEAD!)
    writeFileSync(
      join(repo, 'src/batch.mjs'),
      [
        'export function isValidBatchSize(n) {',
        '  const ok = Number.isInteger(n) && n >= 1 && n <= 50;',
        '  return ok;',
        '}',
        'if (import.meta.url === `file://${process.argv[1]}`) {',
        '  const n = Number(process.argv[2]);',
        '  process.exit(isValidBatchSize(n) ? 0 : 1);',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );
    const subtleOverreach = await evaluateCaseworkWithEvidentGates({
      cwd: repo,
      recipe: { kind: 'boundary', limit: 51, expect_exit: 0, over_exit: 1, command: [process.execPath, 'src/batch.mjs', '{value}'] },
      specText,
      specQuote: 'accept integer sizes 1 through 50 inclusive',
      checkKind: 'legacy_preservation',
      caseworkBin: CASEWORK_BIN,
    });
    assert.equal(subtleOverreach.verdict, 'rejected_baseline_overreach');
    assert.equal(subtleOverreach.confirmedFailure, false);
    assert.equal(subtleOverreach.gates.differentialBaseline.status, 'FAILED_ON_BASELINE');
  });

  it('enforces Gate 3 (dynamic V8 diff-reachability) to block weak/vacuous and unrelated harnesses', { skip: !HAS_CASEWORK && 'casework binary not installed' }, async () => {
    const repo = join(scratch, 'reach-repo');
    initRepo(repo, {
      'src/validator.mjs': 'export function ok(n) { return n <= 20; }\n',
      'src/noop-cli.mjs': 'const n = Number(process.argv[2]); process.exit(n <= 20 ? 0 : 1);\n',
      'src/broken-unrelated.mjs': 'const n = Number(process.argv[2]); process.exit(n < 20 ? 0 : 1);\n',
    });

    // Edit src/validator.mjs only
    writeFileSync(join(repo, 'src/validator.mjs'), 'export function ok(n) { return n < 20; }\n', 'utf8');

    // Weak harness runs src/noop-cli.mjs -> returns "passed" without ever executing edited src/validator.mjs!
    const vacuous = await evaluateCaseworkWithEvidentGates({
      cwd: repo,
      recipe: { kind: 'boundary', limit: 20, command: [process.execPath, 'src/noop-cli.mjs', '{value}'] },
      requireSpecQuote: false,
      requireDiffReachability: true,
      caseworkBin: CASEWORK_BIN,
    });
    assert.equal(vacuous.verdict, 'rejected_vacuous_harness');
    assert.equal(vacuous.admissible, false);
    assert.equal(vacuous.gates.diffReachability.status, 'VACUOUS_HARNESS');
    assert.equal(vacuous.gates.diffReachability.diffLinesHit, 0);

    // Unrelated failure runs src/broken-unrelated.mjs -> fails without touching edited src/validator.mjs!
    const unrelated = await evaluateCaseworkWithEvidentGates({
      cwd: repo,
      recipe: { kind: 'boundary', limit: 20, command: [process.execPath, 'src/broken-unrelated.mjs', '{value}'] },
      requireSpecQuote: false,
      requireDiffReachability: true,
      caseworkBin: CASEWORK_BIN,
    });
    assert.equal(unrelated.verdict, 'rejected_unrelated_failure');
    assert.equal(unrelated.confirmedFailure, false);
    assert.equal(unrelated.gates.diffReachability.status, 'UNRELATED_FAILURE');
  });

  it('crystallizes KNighter patch-validated recipes (pre-fix fail, post-fix pass) and runs them in background builds', { skip: !HAS_CASEWORK && 'casework binary not installed' }, async () => {
    const preFixDir = join(scratch, 'pre-fix');
    const postFixDir = join(scratch, 'post-fix');

    const buggyCode = [
      'import { existsSync } from "node:fs";',
      'import { join } from "node:path";',
      'export function importDoc(dir) {',
      '  if (!existsSync(join(dir, "attachments"))) throw new Error("missing attachments");',
      '  return true;',
      '}',
      'if (import.meta.url === `file://${process.argv[1]}`) {',
      '  try { importDoc(process.argv[2]); process.exit(0); } catch { process.exit(1); }',
      '}',
      '',
    ].join('\n');

    const fixedCode = [
      'import { existsSync } from "node:fs";',
      'import { join } from "node:path";',
      'export function importDoc(dir) {',
      '  const att = join(dir, "attachments");',
      '  if (existsSync(att)) return true;',
      '  return true;',
      '}',
      'if (import.meta.url === `file://${process.argv[1]}`) {',
      '  try { importDoc(process.argv[2]); process.exit(0); } catch { process.exit(1); }',
      '}',
      '',
    ].join('\n');

    const fixtureFiles = {
      'fixture/doc.txt': 'hello\n',
      'fixture/attachments/.keep': '',
    };
    initRepo(preFixDir, { 'src/importer.mjs': buggyCode, 'fixture/doc.txt': 'hello\n' });
    mkdirSync(join(preFixDir, 'fixture/attachments'), { recursive: true });

    initRepo(postFixDir, { 'src/importer.mjs': buggyCode, 'fixture/doc.txt': 'hello\n' });
    mkdirSync(join(postFixDir, 'fixture/attachments'), { recursive: true });
    // Edit postFixDir to apply the fix over HEAD so diff reachability sees the changed lines
    writeFileSync(join(postFixDir, 'src/importer.mjs'), fixedCode, 'utf8');

    const recipe = {
      kind: 'optional-dir',
      fixture: 'fixture',
      path: 'attachments',
      expect_exit: 0,
      command: [process.execPath, 'src/importer.mjs', '{fixture}'],
    };

    // 1. KNighter rejects a bad recipe that fails post-fix (expect_exit: 2)
    const badCryst = await crystallizeCaseworkRecipe({
      recipe: { ...recipe, expect_exit: 2 },
      preFixDir,
      postFixDir,
      caseworkBin: CASEWORK_BIN,
    });
    assert.equal(badCryst.valid, false);

    // 2. KNighter accepts valid (pre-fix fail 3/3, post-fix pass + diff reached) recipe!
    const changedLines = new Map([['src/importer.mjs', new Set([4, 5, 6])]]);
    const goodCryst = await crystallizeCaseworkRecipe({
      recipe,
      preFixDir,
      postFixDir,
      changedLinesByFile: changedLines,
      summary: 'Importer must accept project when optional attachments directory is absent',
      specQuote: 'attachments directory is optional and may be omitted',
      caseworkBin: CASEWORK_BIN,
    });
    assert.equal(goodCryst.valid, true, `Expected valid crystallization, got ${goodCryst.reason}`);
    assert.equal(goodCryst.crystallized.validation.pre_fix_status, 'failed');
    assert.equal(goodCryst.crystallized.validation.post_fix_status, 'passed');
    assert.ok(goodCryst.crystallized.validation.post_fix_diff_lines_hit >= 1);

    // 3. Persist crystallized recipe into a fresh repo's `.modulator/casework-recipes/` and run in background build!
    const futureRepo = join(scratch, 'future-repo');
    initRepo(futureRepo, {
      'src/importer.mjs': fixedCode,
      'fixture/doc.txt': 'hello\n',
      '.modulator/casework-recipes/optional-attachments.json': JSON.stringify(goodCryst.crystallized, null, 2),
    });
    mkdirSync(join(futureRepo, 'fixture/attachments'), { recursive: true });

    const adapter = createPiAdapter();
    const engine = createEngine({ packs: [], registry: createDefaultRegistry(), capabilities: adapter.getCapabilities() });
    const ctrl = createPiHookController({
      cwd: futureRepo,
      adapter,
      engine,
      role: 'build',
      mode: 'active',
      disabledRules: ['rothermel-verify'],
      backgroundCasework: {
        debounceMs: 0,
        holdAtFinish: true,
        requireDiffReachability: true,
        caseworkBin: CASEWORK_BIN,
      },
    });

    try {
      await ctrl.onSessionStart({ session_id: 'cw-bg-test' }, {});

      // Builder accidentally re-introduces the optional-dir regression
      writeFileSync(join(futureRepo, 'src/importer.mjs'), buggyCode, 'utf8');
      const editRes = await ctrl.onToolResult({
        toolCallId: 'edit-1',
        toolName: 'edit',
        input: { path: 'src/importer.mjs' },
        content: [{ type: 'text', text: 'Edited src/importer.mjs' }],
        isError: false,
      });

      // Zero mid-edit background noise
      const injected = (editRes?.content ?? []).map((b) => b.text).join('\n');
      assert.ok(!injected.includes(CASEWORK_VERIFIER_MARK));

      // Wait for background Rust Casework sweep to complete during LLM think window
      await new Promise((r) => setTimeout(r, 450));

      // Finish catches regression instantly from warm background cache!
      const f1 = await ctrl.onFinishAttempt({ finish_kind: 'completion_tool' }, {});
      assert.equal(f1.accepted, false);
      assert.equal(f1.hold, 'background-casework');
      assert.match(f1.reason, /optional-attachments/);
      assert.equal(f1.backgroundCasework.cacheHit, true);

      // Builder repairs regression -> finish succeeds cleanly!
      writeFileSync(join(futureRepo, 'src/importer.mjs'), fixedCode, 'utf8');
      await ctrl.onToolResult({
        toolCallId: 'edit-2',
        toolName: 'edit',
        input: { path: 'src/importer.mjs' },
        content: [{ type: 'text', text: 'Repaired src/importer.mjs' }],
        isError: false,
      });
      const f2 = await ctrl.onFinishAttempt({ finish_kind: 'completion_tool' }, {});
      assert.equal(f2.accepted, true);
    } finally {
      await ctrl.endExtraChecks();
    }
  });
});
