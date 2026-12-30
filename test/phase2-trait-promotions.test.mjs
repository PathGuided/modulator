import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { buildPiAdapterCapabilities, createPiAdapter, createPiHookController, formatReviewFindingsForBuilder } from '../src/adapters/pi/index.mjs';
import { buildCharnovOscillationSnapshot } from '../src/adapters/pi/charnov-oscillation-reset.mjs';
import { buildCrossClauseReuseNote } from '../src/adapters/pi/cross-clause-reuse-check.mjs';
import { filterGroundedReviewResult, groundReviewFindingOnDisk } from '../src/adapters/pi/fagan-grounded-review.mjs';
import { buildOchiaiFailingTestNote } from '../src/adapters/pi/ochiai-test-triage.mjs';
import { detectInflightSpanFromPartialOutput } from '../src/adapters/pi/timeout-liveness-triage.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';

function makeRepo(t, files = {}) {
  const outer = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-phase2-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  mkdirSync(cwd, { recursive: true });
  const write = (rel, content) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  };
  for (const [rel, content] of Object.entries(files)) write(rel, content);
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init'], { cwd });
  return { outer, cwd, write };
}

async function makePiController(cwd, outer, model) {
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, scratchDir: join(outer, 'scratch'), registry, mode: 'active' });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const pi = createPiHookController({ adapter, engine, cwd, role: 'build', mode: 'active' });
  await pi.onSessionStart({ session_id: 'phase2-sess', role: 'build', mode: 'active', model }, { cwd });
  return pi;
}

test('Phase 2 guards activate strictly for their matching 10-dimension behavioral traits', () => {
  const ember = 'openrouter-meta/meta/muse-ember-1.1';
  const deepseek = 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214';
  const hy = 'openrouter-tencent/tencent/hy4.1-flash';
  const mistral = 'openrouter-mistral-contributor/mistralai/mistral-5-nano';
  const fallback = 'acme/unprofiled-model';

  // Marathoner / heavy_marathoner interventions
  for (const gid of ['ochiai-failing-test-triage', 'timeout-liveness-triage']) {
    assert.equal(isGuardEnabled(gid, { model: deepseek }), true);
    assert.equal(isGuardEnabled(gid, { model: hy }), true);
    assert.equal(isGuardEnabled(gid, { model: ember }), false);
    assert.equal(isGuardEnabled(gid, { model: mistral }), false);
    assert.equal(isGuardEnabled(gid, { model: fallback }), false);
  }

  // Charnov oscillation reset: local_oscillator only
  assert.equal(isGuardEnabled('charnov-oscillation-reset', { model: hy }), true);
  assert.equal(isGuardEnabled('charnov-oscillation-reset', { model: deepseek }), true);
  assert.equal(isGuardEnabled('charnov-oscillation-reset', { model: mistral }), false);
  assert.equal(isGuardEnabled('charnov-oscillation-reset', { model: ember }), false);

  // Cross-clause stateful reuse check: literal_compartmentalizer + happy_path_prolific
  assert.equal(isGuardEnabled('cross-clause-reuse-check', { model: ember }), true);
  assert.equal(isGuardEnabled('cross-clause-reuse-check', { model: deepseek }), false);
  assert.equal(isGuardEnabled('cross-clause-reuse-check', { model: hy }), false);
  assert.equal(isGuardEnabled('cross-clause-reuse-check', { model: mistral }), false);

  // Fagan grounded review: deferential builders only (Mistral; kept off on skeptical Ember + marathoners DeepSeek + HY4.1)
  assert.equal(isGuardEnabled('fagan-grounded-review', { model: mistral }), true);
  assert.equal(isGuardEnabled('fagan-grounded-review', { model: ember }), false);
  assert.equal(isGuardEnabled('fagan-grounded-review', { model: deepseek }), false);
  assert.equal(isGuardEnabled('fagan-grounded-review', { model: hy }), false);
});

test('fagan-grounded-review filters contradicted phantom findings and strips untested prescriptions on deferential models', (t) => {
  const { cwd } = makeRepo(t, {
    'src/auth.mjs': [
      'export function verifyAmount(cents, maxCents) {',
      '  if (cents > maxCents) throw new RangeError("OVER_LIMIT");',
      '  return { ok: true, cents };',
      '}',
    ].join('\n'),
  });

  const phantomAbsence = {
    severity: 'blocking',
    path: 'src/auth.mjs',
    line: 2,
    summary: 'Missing upper limit check',
    evidence: 'verifyAmount returns ok without checking `cents > maxCents` first.',
    correction: 'Add if (cents > maxCents) return null;',
  };
  const phantomExec = {
    severity: 'blocking',
    path: 'src/auth.mjs',
    line: 3,
    summary: 'Wrong return field',
    evidence: 'Line 3 returns `{ ok: false, amount: 0 }` unconditionally.',
    correction: 'Return { ok: true, cents }.',
  };
  const phantomMissingFile = {
    severity: 'blocking',
    path: 'src/nonexistent.mjs',
    line: 1,
    summary: 'Missing file check',
    evidence: 'Broken export.',
  };
  const genuineFinding = {
    severity: 'blocking',
    path: 'src/auth.mjs',
    line: 2,
    summary: 'Negative cents bypass',
    evidence: 'verifyAmount checks `cents > maxCents` but live probe runs `node -e "import(\'./src/auth.mjs\').then(m => console.log(m.verifyAmount(-5, 10)))"` and does not reject negative `cents < 0`.',
    correction: 'Replace whole function with unsigned parseInt.',
  };

  assert.equal(groundReviewFindingOnDisk(cwd, phantomAbsence).grounded, false);
  assert.equal(groundReviewFindingOnDisk(cwd, phantomExec).grounded, false);
  assert.equal(groundReviewFindingOnDisk(cwd, phantomMissingFile).grounded, false);
  assert.equal(groundReviewFindingOnDisk(cwd, genuineFinding).grounded, true);
  assert.equal(groundReviewFindingOnDisk(cwd, {
    ...genuineFinding, evidence: 'The function never calls `checkNegative()`.',
  }).grounded, true);
  for (const path of [join(cwd, 'src/auth.mjs'), 'src']) {
    assert.equal(groundReviewFindingOnDisk(cwd, { ...genuineFinding, path }).grounded, true);
  }

  // When all blocking findings are phantom, review converts cleanly to pass!
  const allPhantom = filterGroundedReviewResult(
    {
      reviewer_session_id: 'rev-1',
      verdict: 'needs-fix',
      findings: [phantomAbsence, phantomExec],
    },
    { cwd },
  );
  assert.equal(allPhantom.convertedToPass, true);
  assert.equal(allPhantom.reviewResult.verdict, 'pass');

  // When a genuine finding survives, phantom siblings are dropped and Suggested correction can be omitted.
  const mixed = filterGroundedReviewResult(
    {
      reviewer_session_id: 'rev-2',
      verdict: 'needs-fix',
      findings: [phantomAbsence, genuineFinding],
    },
    { cwd },
  );
  assert.equal(mixed.convertedToPass, false);
  assert.equal(mixed.droppedCount, 1);
  assert.equal(mixed.reviewResult.findings.length, 1);

  const renderedDeferential = formatReviewFindingsForBuilder(mixed.reviewResult, {
    cwd,
    omitSuggestedCorrection: true,
  });
  assert.match(renderedDeferential, /Negative cents bypass/);
  assert.doesNotMatch(renderedDeferential, /Suggested correction:/);
  assert.match(renderedDeferential, /Current Disk Anchor:/);
});

// node --test --test-name-pattern='fagan-grounded-review keeps' test/phase2-trait-promotions.test.mjs
test('fagan-grounded-review keeps blockers about runtime results and missing calls', (t) => {
  const { cwd } = makeRepo(t, {
    'first.js': 'function first(items, handler) { return items[0]; }',
  });
  const finding = { severity: 'blocking', path: 'first.js', line: 1 };
  const blockers = [
    'For an empty list the function returns `undefined`.',
    'Line 1 returns `undefined` for an empty list.',
    'For an empty list the function evaluates `undefined`.',
    'The function never actually calls `handler.reset()`.',
    "The function doesn't call `handler.reset()`.",
    'An empty list cannot call `handler.reset()`.',
  ].map((evidence) => ({ ...finding, evidence }));
  const contradicted = [
    { ...finding, evidence: 'It never logs, but line 1 returns `{ ok: false }`.' },
    { ...finding, evidence: "It doesn't log, but line 1 returns `{ ok: false }`." },
  ];
  const review = { verdict: 'needs-fix', findings: [...blockers, ...contradicted] };
  const result = filterGroundedReviewResult(review, { cwd });
  assert.equal(result.reviewResult.verdict, 'needs-fix');
  assert.deepEqual(result.reviewResult.findings, blockers);
});

test('ochiai-failing-test-triage attributes new regressions to modified diff hunks while keeping open targets visible', async (t) => {
  const { cwd, outer, write } = makeRepo(t, {
    'src/math.mjs': 'export function scale(x) {\n  return x * 2;\n}\n',
    'src/feature.mjs': 'export function bonus(x) {\n  return 0;\n}\n',
  });

  // Modify src/math.mjs at line 2 (introducing a regression)
  write('src/math.mjs', 'export function scale(x) {\n  throw new TypeError("broken scale");\n}\n');

  const tapOut = [
    'not ok 1 - suite-a :: computes scaled subtotal',
    '  TypeError: broken scale',
    '      at scale (src/math.mjs:2:9)',
    'not ok 2 - suite-b :: computes scaled tax',
    '  TypeError: broken scale',
    '      at scale (src/math.mjs:2:9)',
    'not ok 3 - suite-c :: applies new bonus tier',
    '  AssertionError: expected 0 to equal 15',
    '      at bonus (src/feature.mjs:2:3)',
  ].join('\n');

  const direct = buildOchiaiFailingTestNote({
    cwd,
    rawText: tapOut,
    passedCaseHistory: new Set(['suite-a :: computes scaled subtotal', 'suite-b :: computes scaled tax']),
  });
  assert.ok(direct);
  assert.match(direct.text, /2 new regression\(s\), 1 open target\(s\)/);
  assert.match(direct.text, /src\/math\.mjs:L2-L2 \(Ochiai=1\.00/);
  assert.match(direct.text, /Open target still failing independently: suite-c :: applies new bonus tier/);

  // Verify live hook delivery on HY4.1 Flash (heavy_marathoner)
  const pi = await makePiController(cwd, outer, 'openrouter-tencent/tencent/hy4.1-flash');
  const passCall = { toolName: 'bash', toolCallId: 't-pass', input: { command: 'node --test' } };
  await pi.onToolCall(passCall);
  await pi.onToolResult({
    ...passCall,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: 'ok 1 - suite-a :: computes scaled subtotal\nok 2 - suite-b :: computes scaled tax\n' }],
  });

  const logCall = { toolName: 'bash', toolCallId: 't-log', input: { command: 'cat old.log' } };
  await pi.onToolCall(logCall);
  const log = await pi.onToolResult({
    ...logCall, isError: true, exitCode: 1, content: [{ type: 'text', text: tapOut }],
  });
  assert.doesNotMatch(JSON.stringify(log ?? {}), /Failing-test diff-hunk attribution/);

  const failCall = { toolName: 'bash', toolCallId: 't-fail', input: { command: 'node --test' } };
  await pi.onToolCall(failCall);
  const res = await pi.onToolResult({
    ...failCall,
    isError: true,
    exitCode: 1,
    content: [{ type: 'text', text: tapOut }],
  });
  const text = (res?.content ?? []).map((b) => b.text).join('\n');
  assert.match(text, /Failing-test diff-hunk attribution/);
  assert.match(text, /2 new regression\(s\), 1 open target/);
  assert.match(text, /src\/math\.mjs:L2-L2/);
});

test('Node failure details count each check once and rank regression frames above unrelated targets', () => {
  const cwd = process.cwd();
  const math = join(cwd, 'src/math.mjs');
  const other = join(cwd, 'src/other.mjs');
  const note = (cases) => buildOchiaiFailingTestNote({
    cwd, passedCaseHistory: new Set(['regressed']),
    modifiedHunks: ['src/math.mjs', 'src/other.mjs'].map(file => ({ file, startLine: 2, endLine: 2 })),
    rawText: [
      ...cases.map(([name]) => `✖ ${name} (1ms)`),
      `ℹ tests ${cases.length}`,
      '✖ failing tests:',
      ...cases.flatMap(([name, ...files]) => [
        'test at test/math.mjs:1:1', `✖ ${name} (1ms)`,
        ...files.map(file => `  at scale (${file}:2:3)`),
      ]),
    ].join('\n'),
  });
  const regression = ['regressed', pathToFileURL(math).href];
  assert.equal(note([regression]), null);
  const result = note([regression, ['target', math, other], ['another target', other]]);
  assert.match(result.text, /3 failing checks \(1 new regression/);
  assert.match(result.text, /Top suspect modified hunk: src\/math\.mjs:L2-L2 \(Ochiai=0.71/);
});

test('a failed TAP case has finished when the process times out later', () => {
  const span = detectInflightSpanFromPartialOutput('# Subtest: first\nnot ok 1 - first\nok 2 - second');
  assert.match(span, /after completing 2 check.*last completed: "second"/);
});

test('timeout-liveness-triage surfaces hung in-flight subtest and modified loop/promise hunks on timeout', async (t) => {
  const { cwd, outer, write } = makeRepo(t, {
    'src/scanner.mjs': 'export function scan(str) {\n  return str.length;\n}\n',
  });
  write(
    'src/scanner.mjs',
    'export function scan(str) {\n  let i = 0;\n  while (i < str.length) {\n    if (str[i] === "<") continue;\n    i++;\n  }\n  return i;\n}\n',
  );

  const partialOut = [
    'ok 1 - parses plain text',
    '# Subtest: handles angle brackets without hanging',
    'Command timed out after 120 seconds',
  ].join('\n');

  const pi = await makePiController(cwd, outer, 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214');
  const call = { toolName: 'bash', toolCallId: 't-hang', input: { command: 'node --test' } };
  await pi.onToolCall(call);
  const res = await pi.onToolResult({
    ...call,
    isError: true,
    timedOut: true,
    exitCode: null,
    content: [{ type: 'text', text: partialOut }],
  });
  const text = (res?.content ?? []).map((b) => b.text).join('\n');
  assert.match(text, /Timeout liveness triage/);
  assert.match(text, /Hung in-flight subtest: "handles angle brackets without hanging"/);
  assert.match(text, /src\/scanner\.mjs:L1-L\d+ \[unbounded-loop\]/);
});

test('charnov-oscillation-reset appends clean worktree diff projection on local_oscillator repair loops', (t) => {
  const { cwd, outer, write } = makeRepo(t, {
    'src/parser.mjs': 'export function parse(s) {\n  return s;\n}\n',
  });
  write('src/parser.mjs', 'export function parseStrictWindow(s) {\n  return s.trim();\n}\n');

  const snap = buildCharnovOscillationSnapshot(cwd);
  assert.match(snap, /Clean worktree fact projection/);
  assert.match(snap, /src\/parser\.mjs/);
  assert.match(snap, /export function parseStrictWindow/);

  // Non-git directory returns empty string gracefully rather than throwing.
  assert.equal(buildCharnovOscillationSnapshot(outer), '');
});

test('embedded-engine hot-path modules avoid spawnSync in favor of execFileSync', () => {
  const files = [
    '../src/adapters/pi/charnov-oscillation-reset.mjs',
    '../src/adapters/pi/timeout-liveness-triage.mjs',
    '../src/adapters/pi/ochiai-test-triage.mjs',
    '../src/partial-write.mjs',
    '../src/harness/second-look.mjs',
  ];
  for (const rel of files) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\bspawnSync\b/, `${rel} should use execFileSync for embedded-engine compatibility`);
  }
});

test('pi-hooks avoids descriptor-only node:fs imports that break embedded-engine bundles', async () => {
  const src = readFileSync(new URL('../src/adapters/pi/pi-hooks.mjs', import.meta.url), 'utf8');
  for (const name of ['appendFileSync', 'fchmodSync', 'fstatSync']) {
    assert.doesNotMatch(
      src,
      new RegExp(`\\b${name}\\b`),
      `pi-hooks.mjs must not import ${name} directly (keep on-disk event storage in event-store.mjs)`,
    );
  }
  const [hooks, store] = await Promise.all([
    import('../src/adapters/pi/pi-hooks.mjs'),
    import('../src/adapters/pi/event-store.mjs'),
  ]);
  assert.equal(hooks.createPiEventStore, store.createPiEventStore);
  assert.equal(hooks.defaultEventsDir, store.defaultEventsDir);
  assert.equal(hooks.safeSessionEventsFileName, store.safeSessionEventsFileName);
});

test('cross-clause-reuse-check fires once on fresh-instance-only stateful class tests for Ember and stays silent once reuse is tested', async (t) => {
  const statefulClass = [
    'export class Lexer {',
    '  tokens = [];',
    '  lex(src, max) {',
    '    this.tokens.push(src);',
    '    if (this.tokens.length > max) throw new RangeError("MAX_TOKENS");',
    '    return [...this.tokens];',
    '  }',
    '}',
  ].join('\n');

  const happyOnlyTests = [
    "import assert from 'node:assert/strict';",
    "import { Lexer } from '../src/Lexer.mjs';",
    'const a = new Lexer();',
    'assert.deepEqual(a.lex("hi", 2), ["hi"]);',
    'const b = new Lexer();',
    'assert.throws(() => b.lex("x", 0));',
  ].join('\n');

  const { cwd, outer, write } = makeRepo(t, {
    'src/Lexer.mjs': 'export class Lexer {}\n',
    'test/lexer.test.mjs': happyOnlyTests,
  });
  write('src/Lexer.mjs', statefulClass);

  write('test/lexer.test.mjs', "import { Lexer } from '../src/Lexer.mjs';");
  assert.equal(buildCrossClauseReuseNote({ cwd, editedSources: ['src/Lexer.mjs'] }), null);
  write('test/lexer.test.mjs', happyOnlyTests);
  const note = buildCrossClauseReuseNote({ cwd, editedSources: ['src/Lexer.mjs'] });
  assert.ok(note);
  assert.match(note.text, /Cross-clause stateful reuse check.*Lexer/);

  // Once the test reuses the SAME instance `b` after `assert.throws`, the note stays silent!
  write(
    'test/lexer.test.mjs',
    `${happyOnlyTests}\nassert.deepEqual(b.lex("clean", 2), ["clean"]);\n`,
  );
  assert.equal(buildCrossClauseReuseNote({ cwd, editedSources: ['src/Lexer.mjs'] }), null);

  // Verify live hook delivery on Muse Ember 1.1
  write('test/lexer.test.mjs', happyOnlyTests);
  const pi = await makePiController(cwd, outer, 'openrouter-meta/meta/muse-ember-1.1');
  const editCall = {
    toolName: 'edit',
    toolCallId: 'e1',
    input: { path: 'src/Lexer.mjs', oldText: 'export class Lexer {}', newText: statefulClass },
  };
  await pi.onToolCall(editCall);
  await pi.onToolResult({ ...editCall, isError: false, content: [{ type: 'text', text: 'ok' }] });

  async function passed(toolCallId, command = 'node --test') {
    const call = { toolName: 'bash', toolCallId, input: { command } };
    await pi.onToolCall(call);
    const res = await pi.onToolResult({
      ...call, isError: false, exitCode: 0,
      content: [{ type: 'text', text: command.startsWith('node --test') ? '✔ lexer (1ms)\n' : '' }],
    });
    return (res?.content ?? []).map(b => b.text).join('\n');
  }
  assert.doesNotMatch(await passed('types', 'tsc --noEmit'), /Cross-clause stateful reuse check/);
  assert.match(await passed('t1', 'node --test test/lexer.test.mjs'), /Cross-clause stateful reuse check.*Lexer/);
  const next = { toolName: 'write', toolCallId: 'e2', input: {
    path: 'src/Parser.mjs', content: statefulClass.replace('Lexer', 'Parser'),
  } };
  write(next.input.path, next.input.content);
  write('test/parser.test.mjs', happyOnlyTests.replaceAll('Lexer', 'Parser'));
  await pi.onToolCall(next);
  await pi.onToolResult({ ...next, isError: false, content: [{ type: 'text', text: 'ok' }] });
  const second = await passed('t2');
  assert.match(second, /Cross-clause stateful reuse check.*Parser/);
  assert.doesNotMatch(second, /Cross-clause stateful reuse check.*Lexer/);

  await pi.onSessionStart({ session_id: 'next', model: 'openrouter-meta/meta/muse-ember-1.1' }, { cwd });
  assert.doesNotMatch(await passed('t3'), /Cross-clause stateful reuse check/);

  // Shell-only edits (`editedSources: []`, resolved via `git diff`) also trigger the check,
  // and a post-error reuse probe inside `$WORKBENCH` satisfies it cleanly!
  const shellHit = buildCrossClauseReuseNote({ cwd, editedSources: [] });
  assert.deepEqual(shellHit?.classes.sort(), ['Lexer (src/Lexer.mjs)', 'Parser (src/Parser.mjs)']);
  const wbDir = join(outer, 'wb-probe');
  mkdirSync(wbDir, { recursive: true });
  writeFileSync(
    join(wbDir, 'reuse-probe.mjs'),
    [
      "import assert from 'node:assert/strict';",
      "import { Lexer } from './src/Lexer.mjs';",
      "import { Parser } from './src/Parser.mjs';",
      'const lx = new Lexer(); assert.throws(() => lx.lex("x", 0)); lx.lex("ok", 5);',
      'const ps = new Parser(); assert.throws(() => ps.lex("x", 0)); ps.lex("ok", 5);',
    ].join('\n'),
  );
  assert.equal(
    buildCrossClauseReuseNote({ cwd, editedSources: [], workbenchDir: wbDir }),
    null,
    'expected post-error instance reuse probe in workbenchDir to satisfy cross-clause-reuse-check',
  );
});

// node --test --test-name-pattern='nested session' test/phase2-trait-promotions.test.mjs
test('cross-clause-reuse-check finds tracked shell edits relative to a nested session', t => {
  const { cwd, write } = makeRepo(t, {
    'pkg/lexer.mjs': 'export class Lexer {}',
    'pkg/lexer.test.mjs': 'const lexer = new Lexer();',
  });
  write('pkg/lexer.mjs', 'export class Lexer { lex() { this.called = true; throw new Error(); } }');
  const note = buildCrossClauseReuseNote({ cwd: join(cwd, 'pkg') });
  assert.deepEqual(note?.classes, ['Lexer (lexer.mjs)']);
});
