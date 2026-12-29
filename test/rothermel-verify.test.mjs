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

  it('tracks explicit Python test files regardless of the discovery naming convention', () => {
    for (const command of [
      'pytest -q checks/parsertests.py::Parser::test_empty',
      'uv run python -m pytest ./checks/parsertests.py',
      'uv run --directory checks pytest parsertests.py',
      'uv run --project tools pytest checks/parsertests.py',
      'python -m unittest checks/parsertests.py',
    ]) {
      assert.deepEqual(classifyVerifiedTestsFromCommand(command), {
        isTestRun: true, isFullSuite: false, testPaths: ['checks/parsertests.py'],
      }, command);
    }
  });

  it('keeps Python selections scoped without treating option values as tests', () => {
    for (const command of [
      'pytest tests/unit',
      'pytest --ignore=tests/slow',
      'pytest --stepwise-skip',
      'pytest -lmfast',
      'PYTEST_ADDOPTS="-m=fast" pytest -q',
      'pytest -k parser.py',
      'python -m unittest discover -s checks -p parsertests.py',
      'python -m unittest discover checks parsertests.py',
    ]) {
      assert.deepEqual(classifyVerifiedTestsFromCommand(command), {
        isTestRun: true, isFullSuite: false, testPaths: [],
      }, command);
    }
    const full = 'pytest -q --import-mode importlib --log-level INFO --junitxml report.xml';
    assert.equal(classifyVerifiedTestsFromCommand(full).isFullSuite, true);
    for (const flag of ['--collect-only', '--co -q', '--markers', '--fixtures-per-test']) {
      assert.equal(classifyVerifiedTestsFromCommand('pytest ' + flag).isTestRun, false, flag);
    }
  });

  // node --test --test-name-pattern='Python runs after cd' test/rothermel-verify.test.mjs
  it('scopes Python runs after cd and credits only known checkout paths', () => {
    for (const [command, testPaths] of [
      ['cd tests/unit && pytest', []],
      ['cd checks && pytest parsertests.py', ['checks/parsertests.py']],
      ['cd app && uv run --directory checks pytest parser.py', ['app/checks/parser.py']],
      ['cd checks && python -m unittest discover -v', []],
      ['cd "$dir" && pytest parser.py', []],
      ['cd checks; pytest parser.py', []],
    ]) {
      assert.deepEqual(classifyVerifiedTestsFromCommand(command), {
        isTestRun: true, isFullSuite: false, testPaths,
      }, command);
    }
    assert.equal(classifyVerifiedTestsFromCommand('cd . && pytest').isFullSuite, true);
  });

  // node --test --test-name-pattern='logged Node checks' test/rothermel-verify.test.mjs
  it('keeps logged Node checks scoped and rejects ambiguous exits or edits', t => {
    if (!/^\/[\w./-]*$/.test(tmpdir()) || tmpdir().split('/').includes('..')) {
      return t.skip('The shell example needs a literal, unquoted absolute POSIX path');
    }
    const dir = mkdtempSync(join(tmpdir(), 'logged-checks-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const cwd = join(dir, 'repo');
    mkdirSync(cwd);
    const log = join(dir, 'check.log');
    const local = join(cwd, 'check.log');
    writeFileSync(log, 'ok\n');
    writeFileSync(local, 'ok\n');
    const run = `node --test sum.test.js > ${log} 2>&1`;
    const report = `code=$?; tail -n 5 ${log}; exit $code`;
    const command = `${run}; ${report}`;
    assert.deepEqual(classifyVerifiedTestsFromCommand(command, cwd), {
      isTestRun: true, isFullSuite: false, testPaths: ['sum.test.js'],
    });
    for (const other of [
      `true || ${command}`,
      `cd ${dir} && ${command}`,
      `${run} | cat; ${report}`,
      `${run}; echo done; ${report}`,
      command.replace('exit $code', 'echo $code'),
      command.replace('exit $code', 'exit $other'),
      command.replace('exit $code', 'code=0; exit $code'),
      command.replace('exit $code', 'touch lib.js; exit $code'),
      command.replaceAll(log, local),
    ]) assert.equal(classifyVerifiedTestsFromCommand(other, cwd).isTestRun, false, other);
  });

  // node --test --test-name-pattern="chained commands" test/rothermel-verify.test.mjs
  describe('chained commands', () => {
    it('recognizes a full suite after a syntax check of one test file', () => {
      const run = classifyVerifiedTestsFromCommand('node --check tax.test.mjs && node --test');
      assert.deepEqual(run, { isTestRun: true, isFullSuite: true, testPaths: [] });
    });

    it('credits only the test file selected by the runner', () => {
      const run = classifyVerifiedTestsFromCommand('node --check tax.test.mjs && node --test total.test.mjs');
      assert.deepEqual(run, { isTestRun: true, isFullSuite: false, testPaths: ['total.test.mjs'] });
    });

    it('applies name filters only when they belong to the runner', () => {
      const full = classifyVerifiedTestsFromCommand('git cat-file -t HEAD && node --test');
      const filtered = classifyVerifiedTestsFromCommand('git diff --check && node --test --test-name-pattern=tax');
      assert.equal(full.isFullSuite, true);
      assert.equal(filtered.isFullSuite, false);
    });

    it('combines successful runs and ignores a run whose exit status was lost', () => {
      const run = classifyVerifiedTestsFromCommand(
        'node --test discount.test.mjs; node --test tax.test.mjs && node --test "total.test.mjs"',
      );
      assert.deepEqual(run.testPaths, ['tax.test.mjs', 'total.test.mjs']);
    });

    it('keeps explicit Node targets scoped when another run selects a shard', () => {
      const run = classifyVerifiedTestsFromCommand('node --test test/total.mjs && node --test --test-shard=1/2');
      assert.deepEqual(run, { isTestRun: true, isFullSuite: false, testPaths: ['test/total.mjs'] });
    });

    it('separates Node option values from targets in full and focused runs', () => {
      const full = classifyVerifiedTestsFromCommand('node --check tax.test.mjs && node --test --test-timeout 5000');
      assert.equal(full.isFullSuite, true);
      const focused = classifyVerifiedTestsFromCommand(
        'node --test --test-concurrency 1 total.test.mjs && node --test --test-skip-pattern tax.test.mjs other.test.mjs',
      );
      assert.deepEqual(focused, { isTestRun: true, isFullSuite: false, testPaths: ['total.test.mjs', 'other.test.mjs'] });
    });

    it('keeps Vitest name and positional filters from granting full-suite credit', () => {
      for (const filter of ['--testNamePattern=total', '--testNamePattern total.test.ts', 'total']) {
        const run = classifyVerifiedTestsFromCommand(`vitest run tax.test.ts && pnpm vitest run ${filter}`);
        assert.deepEqual(run, { isTestRun: true, isFullSuite: false, testPaths: ['tax.test.ts'] }, filter);
      }
      assert.equal(classifyVerifiedTestsFromCommand('vitest run tax.test.ts && vitest run').isFullSuite, true);
    });

    it('recognizes focused package scripts and runner shortcuts after a syntax check', () => {
      for (const runner of ['pnpm vitest run', 'yarn jest', 'npm run test:unit --']) {
        const run = classifyVerifiedTestsFromCommand(`node --check tax.test.mjs && ${runner} total.test.mjs`);
        assert.deepEqual(run.testPaths, ['total.test.mjs'], runner);
      }
    });
  });

  it('checks each local import against its own module after package imports and exports', t => {
    const cwd = mkdtempSync(join(tmpdir(), 'modulator-imports-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    writeFileSync(join(cwd, 'queue.js'), 'export default function queue() {}\nexport const limit = 1;\n');
    writeFileSync(join(cwd, 'queue.d.ts'), [
      'export type Options = { size: number };',
      'export type Queue = Options[];',
      'export const limit: number;',
      'export default function queue(): Queue;',
    ].join('\n'));
    const check = name => {
      writeFileSync(join(cwd, 'client.ts'), [
        "import { readFile } from 'node:fs'",
        "import { expectType } from 'tsd';",
        "import 'setup';",
        'export function init() {}',
        "import type { Queue } from './queue.js';",
        'import queue, {',
        '  type Options,',
        `  ${name} as capacity,`,
        "} from './queue.js';",
      ].join('\n'));
      return evaluateRothermelVerifyGate({
        cwd, editedSinceCheck: new Set(['client.ts']), lastCheckedContent: new Map(),
        allEditedSources: new Set(['client.ts']), verifiedTestFiles: new Set(),
      });
    };
    assert.equal(check('limit'), null);
    assert.match(check('type'), /imports 'type' from 'queue\.js'/);
    const issue = check('missing');
    assert.match(issue, /imports 'missing' from 'queue\.js'/);
    assert.doesNotMatch(issue, /readFile|expectType|Options|Queue/);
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
