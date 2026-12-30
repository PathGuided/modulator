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
    assert.deepEqual(full, { isTestRun: true, isFullSuite: true, fullSuites: ['node'], testPaths: [] });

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
      'pytest tests/unit -k parser',
      'pytest -mfast tests/unit',
      'pytest tests/unit --lf',
      'pytest tests/unit --ignore-glob="*parser*"',
      'pytest tests/unit --deselect=tests/unit/test_parser.py',
      'PYTEST_ADDOPTS="-k parser" pytest tests/unit',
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
      assert.deepEqual(run, { isTestRun: true, isFullSuite: true, fullSuites: ['node'], testPaths: [] });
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

  // node --test --test-name-pattern='fixture imports' test/rothermel-verify.test.mjs
  it('follows fixture imports without asking to run the fixture itself', t => {
    const cwd = mkdtempSync(join(tmpdir(), 'modulator-imports-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    mkdirSync(join(cwd, 'test/fixtures'), { recursive: true });
    writeFileSync(join(cwd, 'scale.mjs'), 'export const double = x => x * 2;');
    writeFileSync(join(cwd, 'test/fixtures/sample.mjs'), [
      "import { double } from '../../scale.mjs';",
      'export const sample = double(4);',
    ].join('\n'));
    writeFileSync(join(cwd, 'test/fixtures/sample.test.mjs'), [
      "import { sample } from './sample.mjs';",
      "import assert from 'node:assert/strict';",
      'assert.equal(sample, 8);',
    ].join('\n'));
    writeFileSync(join(cwd, 'test/zero.mjs'), [
      "import { double } from '../scale.mjs';",
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "test('zero', () => assert.equal(double(0), 0));",
    ].join('\n'));

    const check = (...verified) => evaluateRothermelVerifyGate({
      cwd, editedSinceCheck: new Set(), lastCheckedContent: new Map(),
      allEditedSources: new Set(['scale.mjs']), verifiedTestFiles: new Set(verified),
    });
    const reason = check();
    assert.match(reason, /test\/fixtures\/sample\.test\.mjs/);
    assert.match(reason, /test\/zero\.mjs/);
    assert.equal(check('test/fixtures/sample.test.mjs', 'test/zero.mjs'), null);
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

  // node --test --test-name-pattern='pytest exclusions' test/rothermel-verify.test.mjs
  it('keeps pytest exclusions local to one directory run and credits a later rerun', t => {
    const cwd = mkdtempSync(join(tmpdir(), 'pytest-exclusions-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    mkdirSync(join(cwd, 'tests/unit'), { recursive: true });
    writeFileSync(join(cwd, 'tests/unit/test_parser.py'), 'def test_parser(): pass\n');
    writeFileSync(join(cwd, 'tests/unit/test_lexer.py'), 'def test_lexer(): pass\n');
    const check = (...commands) => evaluateRothermelVerifyGate({
      cwd, editedSinceCheck: new Set(), lastCheckedContent: new Map(),
      allEditedSources: new Set(['parser.py', 'lexer.py']),
      verifiedTestFiles: new Set(commands.flatMap(cmd => classifyVerifiedTestsFromCommand(cmd, cwd).testPaths)),
    });

    assert.deepEqual(classifyVerifiedTestsFromCommand('pytest tests/unit'), {
      isTestRun: true, isFullSuite: false, testPaths: [{ directory: 'tests/unit', ignored: [] }],
    });
    const partial = 'cd tests && pytest unit --ignore unit/test_parser.py';
    const pending = check(partial);
    assert.match(pending, /test_parser\.py/);
    assert.doesNotMatch(pending, /test_lexer\.py/);
    assert.match(check('pytest tests/unit -k lexer'), /test_parser\.py/);
    assert.equal(check(partial, 'pytest tests/unit'), null);
    assert.equal(check(partial + ' && pytest unit'), null);
    assert.equal(check('pytest .'), null);
  });

  it('keeps scoped pytest file, *tests.py, and directory targets out of full-suite credit and catches unrun Python unit tests', () => {
    // 1. Meson-style unittests/*tests.py and directory targets must NOT claim isFullSuite: true
    assert.deepEqual(
      classifyVerifiedTestsFromCommand('.venv/bin/python -m pytest unittests/optiontests.py unittests/test_subproject_options.py -q'),
      {
        isTestRun: true,
        isFullSuite: false,
        testPaths: ['unittests/optiontests.py', 'unittests/test_subproject_options.py'],
      },
    );
    assert.deepEqual(
      classifyVerifiedTestsFromCommand('pytest test/unittests/ -q --ignore=test/unittests/client'),
      {
        isTestRun: true,
        isFullSuite: false,
        testPaths: [{ directory: 'test/unittests', ignored: ['test/unittests/client'] }],
      },
    );
    assert.deepEqual(
      classifyVerifiedTestsFromCommand('pytest -q --maxfail=1'),
      { isTestRun: true, isFullSuite: true, fullSuites: ['pytest'], testPaths: [] },
    );

    // 2. Python reverse-import + stem/subpackage affected-test cone (Meson, Mypy, Conan patterns)
    const dir = mkdtempSync(join(tmpdir(), 'modulator-py-rothermel-'));
    try {
      mkdirSync(join(dir, 'mesonbuild'), { recursive: true });
      mkdirSync(join(dir, 'unittests'), { recursive: true });
      mkdirSync(join(dir, 'conan/internal/model'), { recursive: true });
      mkdirSync(join(dir, 'conan/tools/cmake/cmakedeps'), { recursive: true });
      mkdirSync(join(dir, 'test/unittests/tools/cmake'), { recursive: true });
      mkdirSync(join(dir, 'test/integration/graph'), { recursive: true });

      writeFileSync(join(dir, 'mesonbuild/options.py'), 'def parse_opt():\n    return 1\n');
      writeFileSync(join(dir, 'mesonbuild/machinefile.py'), 'from mesonbuild.options import parse_opt\ndef load_machine():\n    return parse_opt()\n');
      writeFileSync(join(dir, 'unittests/optiontests.py'), 'from mesonbuild import options\n');
      writeFileSync(join(dir, 'unittests/machinefiletests.py'), 'from mesonbuild import machinefile\n');

      writeFileSync(join(dir, 'conan/internal/model/options.py'), 'class Options:\n    pass\n');
      writeFileSync(join(dir, 'conan/tools/cmake/cmakedeps/target_data.py'), 'from conan.internal.model.options import Options\n');
      writeFileSync(join(dir, 'test/unittests/tools/cmake/test_cmaketoolchain.py'), 'from conan.internal.model.options import Options\n');
      writeFileSync(join(dir, 'test/integration/graph/test_known_as.py'), 'def test_new():\n    assert True\n');

      // Only optiontests.py ran after editing options.py + machinefile.py -> machinefiletests.py must be flagged!
      const mesonHold = evaluateRothermelVerifyGate({
        cwd: dir,
        editedSinceCheck: new Set(),
        lastCheckedContent: new Map([
          ['mesonbuild/options.py', 'def parse_opt():\n    return 1\n'],
          ['mesonbuild/machinefile.py', 'from mesonbuild.options import parse_opt\ndef load_machine():\n    return parse_opt()\n'],
        ]),
        allEditedSources: new Set(['mesonbuild/options.py', 'mesonbuild/machinefile.py']),
        verifiedTestFiles: new Set(['unittests/optiontests.py']),
      });
      assert.ok(mesonHold);
      assert.match(mesonHold, /using pytest.*unittests\/machinefiletests\.py/);

      // Running unittests/ directory clears unittests/machinefiletests.py
      const mesonCleared = evaluateRothermelVerifyGate({
        cwd: dir,
        editedSinceCheck: new Set(),
        lastCheckedContent: new Map([
          ['mesonbuild/options.py', 'def parse_opt():\n    return 1\n'],
          ['mesonbuild/machinefile.py', 'from mesonbuild.options import parse_opt\ndef load_machine():\n    return parse_opt()\n'],
        ]),
        allEditedSources: new Set(['mesonbuild/options.py', 'mesonbuild/machinefile.py']),
        verifiedTestFiles: new Set(classifyVerifiedTestsFromCommand('pytest unittests').testPaths),
      });
      assert.equal(mesonCleared, null);

      // Conan pattern: editing conan/internal/model/options.py + conan/tools/cmake/cmakedeps/target_data.py
      // while only running test/integration/graph/test_known_as.py flags test/unittests/tools/cmake/test_cmaketoolchain.py!
      const conanHold = evaluateRothermelVerifyGate({
        cwd: dir,
        editedSinceCheck: new Set(),
        lastCheckedContent: new Map(),
        allEditedSources: new Set(['conan/internal/model/options.py', 'conan/tools/cmake/cmakedeps/target_data.py']),
        verifiedTestFiles: new Set(['test/integration/graph/test_known_as.py']),
      });
      assert.ok(conanHold);
      assert.match(conanHold, /test\/unittests\/tools\/cmake\/test_cmaketoolchain\.py/);

      // Directory run with --ignore does NOT falsely clear an ignored directory
      const ignoredHold = evaluateRothermelVerifyGate({
        cwd: dir,
        editedSinceCheck: new Set(),
        lastCheckedContent: new Map(),
        allEditedSources: new Set(['conan/internal/model/options.py', 'conan/tools/cmake/cmakedeps/target_data.py']),
        verifiedTestFiles: new Set(classifyVerifiedTestsFromCommand('pytest test/unittests --ignore=test/unittests/tools').testPaths),
      });
      assert.ok(ignoredHold);
      assert.match(ignoredHold, /test\/unittests\/tools\/cmake\/test_cmaketoolchain\.py/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
