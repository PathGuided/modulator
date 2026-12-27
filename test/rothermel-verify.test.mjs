import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkInProcessEsmSyntax,
  classifyVerifiedTestsFromCommand,
  evaluateRothermelVerifyGate,
  normalizeExecutableJs,
} from '../src/adapters/pi/rothermel-verify.mjs';

describe('Rothermel scoped post-edit verification & RDEPS test cone gate', () => {
  it('confirms vm.Script syntax positives with node --check so valid ESM (import.meta / template export) has zero false alarms', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-rothermel-syn-'));
    try {
      const validFile = join(dir, 'valid.mjs');
      const validSrc = `export const here = import.meta.url;\nexport const snippet = \`\nexport const x = 1;\n\`;\n`;
      writeFileSync(validFile, validSrc);
      assert.equal(checkInProcessEsmSyntax('valid.mjs', validSrc, validFile), null);

      const brokenFile = join(dir, 'broken.mjs');
      const brokenSrc = `export function oops( {\n  return 1;\n}\n`;
      writeFileSync(brokenFile, brokenSrc);
      const err = checkInProcessEsmSyntax('broken.mjs', brokenSrc, brokenFile);
      assert.ok(err && /SyntaxError in broken\.mjs:/i.test(err));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('treats comment-only and whitespace edits as semantically identical', () => {
    const a = `export function add(x, y) {\n  return x + y;\n}\n`;
    const b = `// Added documentation comment\nexport function add(x, y) {\n  /* inline note */\n  return x + y;\n}\n`;
    assert.equal(normalizeExecutableJs(a), normalizeExecutableJs(b));
  });

  it('recognizes node --import ... --test and explicit tsx test file paths', () => {
    const full = classifyVerifiedTestsFromCommand('node --import ./scripts/ts-test-loader.mjs --test');
    assert.deepEqual(full, { isTestRun: true, isFullSuite: true, testPaths: [] });

    const scoped = classifyVerifiedTestsFromCommand(
      'node --import ./scripts/ts-test-loader.mjs --test src/a.test.tsx src/b.test.ts',
    );
    assert.equal(scoped.isTestRun, true);
    assert.equal(scoped.isFullSuite, false);
    assert.deepEqual(scoped.testPaths, ['src/a.test.tsx', 'src/b.test.ts']);
  });

  it('flags broken ESM named imports and unrun downstream RDEPS tests, and stays silent on comment-only edits', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-rothermel-'));
    try {
      mkdirSync(join(dir, 'src'), { recursive: true });
      mkdirSync(join(dir, 'test'), { recursive: true });

      const mathV1 = `export function computeTax(x) { return x * 0.1; }\n`;
      const mathV1Comment = `// tax helper\nexport function computeTax(x) { return x * 0.1; }\n`;
      const mathV2 = `export function computeVat(x) { return x * 0.2; }\n`;

      writeFileSync(join(dir, 'src/math.mjs'), mathV1Comment);
      writeFileSync(
        join(dir, 'src/invoice.mjs'),
        `import { computeTax } from './math.mjs';\nexport function total(x) { return x + computeTax(x); }\n`,
      );
      writeFileSync(
        join(dir, 'test/invoice.test.mjs'),
        `import { total } from '../src/invoice.mjs';\nconsole.log(total(10));\n`,
      );

      // 1. Comment-only edit after full check stays silent
      const lastChecked = new Map([['src/math.mjs', mathV1]]);
      const commentOnly = evaluateRothermelVerifyGate({
        cwd: dir,
        editedSinceCheck: new Set(['src/math.mjs']),
        lastCheckedContent: lastChecked,
        allEditedSources: new Set(['src/math.mjs']),
        verifiedTestFiles: new Set(['__FULL__']),
      });
      assert.equal(commentOnly, null, 'comment-only edit should not trigger refusal');

      // 2. Semantic rename breaks src/invoice.mjs import and requires test/invoice.test.mjs
      writeFileSync(join(dir, 'src/math.mjs'), mathV2);
      const broken = evaluateRothermelVerifyGate({
        cwd: dir,
        editedSinceCheck: new Set(['src/math.mjs']),
        lastCheckedContent: lastChecked,
        allEditedSources: new Set(['src/math.mjs']),
        verifiedTestFiles: new Set(),
      });
      assert.ok(broken, 'should catch broken named import and unrun downstream test');
      assert.match(broken, /ImportError: src\/invoice\.mjs imports 'computeTax'/);
      assert.match(broken, /node --test test\/invoice\.test\.mjs/);

      // 3. Repo with no affected tests and valid syntax stays silent
      rmSync(join(dir, 'test/invoice.test.mjs'));
      writeFileSync(join(dir, 'src/math.mjs'), mathV1);
      const noTests = evaluateRothermelVerifyGate({
        cwd: dir,
        editedSinceCheck: new Set(['src/math.mjs']),
        lastCheckedContent: new Map(),
        allEditedSources: new Set(['src/math.mjs']),
        verifiedTestFiles: new Set(),
      });
      assert.equal(noTests, null, 'should not emit generic refusal when no static error or affected test exists');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
