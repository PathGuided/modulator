import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  BACKGROUND_FACTS_MARK,
  buildPiAdapterCapabilities,
  buildWorkspaceProgramGraph,
  captureChangedLinesFromGit,
  computeAffectedTestCone,
  createBackgroundFactsWorker,
  createPiAdapter,
  createPiHookController,
  formatBackgroundFactsPacket,
  intersectWithTrajectory,
  runShadowAffectedTests,
} from '../src/adapters/pi/index.mjs';
import { createBackgroundJob } from '../src/adapters/pi/background-job.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';

const GIT_ENV = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
};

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

describe('Bet 1: Background Trajectory-Conditioned Program-Fact & Shadow Verification Engine', () => {
  let scratch;

  beforeEach(() => {
    scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-bg-facts-')));
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it('indexes polyglot graphs (JS/TS barrels, Python, Rust, Go, Elixir) and zero-import seams', () => {
    const graph = buildWorkspaceProgramGraph({
      // 3-hop JS barrel chain
      'src/core/calc.mjs': 'export function computeFee(amount) { return amount * 0.1; }\n',
      'src/core/index.mjs': 'export { computeFee } from "./calc.mjs";\n',
      'src/api/checkout.mjs': 'import { computeFee } from "../core/index.mjs";\nexport function checkout(a) { return computeFee(a); }\n',
      'test/checkout.test.mjs': 'import { checkout } from "../src/api/checkout.mjs";\ncheckout(10);\n',
      // Zero-import HTTP & pub/sub seams
      'src/server/routes.mjs': 'export const ROUTE = "/api/v1/orders";\nexport function publishOrder(bus, o) { bus.emit("order.created", o); }\n',
      'src/client/orders.mjs': 'export function fetchOrders() { return fetch("/api/v1/orders"); }\n',
      'src/workers/audit.mjs': 'export function wire(bus) { bus.on("order.created", () => {}); }\n',
      // Python module + caller + test
      'pkg/math_ops.py': 'def clamp_rate(x):\n    return max(0, min(x, 100))\n',
      'pkg/service.py': 'from pkg.math_ops import clamp_rate\ndef apply(v):\n    return clamp_rate(v)\n',
      'tests/test_service.py': 'from pkg.service import apply\ndef test_ok():\n    assert apply(50) == 50\n',
      // Rust module + caller
      'src/limits.rs': 'pub fn max_items() -> usize { 100 }\n',
      'src/handler.rs': 'use crate::limits::max_items;\npub fn check(n: usize) -> bool { n <= max_items() }\n',
    });

    const jsTraj = intersectWithTrajectory(graph, { editedFiles: ['src/core/calc.mjs'] });
    assert.ok(jsTraj.unreadCallers.some((c) => c.file === 'src/api/checkout.mjs' && c.symbol === 'computeFee' && c.hops === 2));
    assert.ok(jsTraj.unrunAffectedTests.some((t) => t.path === 'test/checkout.test.mjs' && t.hops === 3));

    const seamTraj = intersectWithTrajectory(graph, { editedFiles: ['src/server/routes.mjs'] });
    assert.ok(seamTraj.unreadCallers.some((c) => c.file === 'src/client/orders.mjs' && c.kind === 'seam_http_route'));
    assert.ok(seamTraj.unreadCallers.some((c) => c.file === 'src/workers/audit.mjs' && c.kind === 'seam_event_topic'));

    const pyTraj = intersectWithTrajectory(graph, { editedFiles: ['pkg/math_ops.py'] });
    assert.ok(pyTraj.unreadCallers.some((c) => c.file === 'pkg/service.py' && c.symbol === 'clamp_rate'));
    assert.ok(pyTraj.unrunAffectedTests.some((t) => t.path === 'tests/test_service.py'));

    const rsTraj = intersectWithTrajectory(graph, { editedFiles: ['src/limits.rs'] });
    assert.ok(rsTraj.unreadCallers.some((c) => c.file === 'src/handler.rs' && c.symbol === 'max_items'));
  });

  it('suppresses findings to 0 bytes when the agent already read callers and ran affected tests', () => {
    const graph = buildWorkspaceProgramGraph({
      'src/pricing.mjs': 'export function calcTax(x) { return x * 0.08; }\n',
      'src/invoice.mjs': 'import { calcTax } from "./pricing.mjs";\nexport function total(x) {\n  return x + calcTax(x);\n}\n',
      'test/invoice.test.mjs': 'import { total } from "../src/invoice.mjs";\ntotal(100);\n',
    });

    // Without reads or tests -> surfaces both unread caller and unrun test
    const cold = intersectWithTrajectory(graph, { editedFiles: ['src/pricing.mjs'] });
    assert.equal(cold.unreadCallers.length, 1);
    assert.equal(cold.unrunAffectedTests.length, 1);
    assert.equal(cold.suppressedReadCount, 0);

    // With agent having read src/invoice.mjs lines 1..10 and verified test/invoice.test.mjs -> 0 findings!
    const readDirectory = new Map([['src/invoice.mjs', { intervals: [[1, 10]] }]]);
    const verifiedTestFiles = new Set(['test/invoice.test.mjs']);
    const filtered = intersectWithTrajectory(graph, {
      editedFiles: ['src/pricing.mjs'],
      readDirectory,
      verifiedTestFiles,
    });
    assert.equal(filtered.unreadCallers.length, 0);
    assert.equal(filtered.unrunAffectedTests.length, 0);
    assert.equal(filtered.suppressedReadCount, 1);
    assert.equal(filtered.suppressedVerifiedTestsCount, 1);

    const packet = formatBackgroundFactsPacket({
      ...filtered,
      shadow: { status: 'passed', failedTests: [], unexecutedDiffLines: [] },
    });
    assert.equal(packet, null, 'Healthy inspected build must emit 0 bytes');
  });

  it('captures exact unexecuted edited lines via Node V8 coverage and clears when tests cover them', async () => {
    const repo = join(scratch, 'cov-repo');
    initRepo(repo, {
      'src/discount.mjs': [
        'export function applyDiscount(price, pct) {',
        '  return price * (1 - pct / 100);',
        '}',
        '',
      ].join('\n'),
      'test/discount.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyDiscount } from "../src/discount.mjs";',
        'test("basic discount", () => {',
        '  assert.equal(applyDiscount(100, 10), 90);',
        '});',
        '',
      ].join('\n'),
    });

    // Edit src/discount.mjs adding an untested boundary branch on lines 2-4
    writeFileSync(
      join(repo, 'src/discount.mjs'),
      [
        'export function applyDiscount(price, pct) {',
        '  if (pct < 0 || pct > 100) {',
        '    throw new RangeError("ERR_INVALID_DISCOUNT");',
        '  }',
        '  return price * (1 - pct / 100);',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );

    const changedLines = captureChangedLinesFromGit(repo);
    const graph = buildWorkspaceProgramGraph(repo);
    const affected = computeAffectedTestCone(graph, ['src/discount.mjs']);
    const shadow1 = await runShadowAffectedTests({
      cwd: repo,
      affectedTests: affected,
      changedLinesByFile: changedLines,
    });
    assert.equal(shadow1.status, 'passed');
    assert.equal(shadow1.unexecutedDiffLines.length, 1);
    assert.equal(shadow1.unexecutedDiffLines[0].file, 'src/discount.mjs');
    assert.ok(shadow1.unexecutedDiffLines[0].lines.includes(3), `Expected line 3 unexecuted, got ${shadow1.unexecutedDiffLines[0].lines}`);

    // Now add a test covering the error branch -> unexecutedDiffLines drops to 0!
    writeFileSync(
      join(repo, 'test/discount.test.mjs'),
      [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { applyDiscount } from "../src/discount.mjs";',
        'test("basic discount", () => {',
        '  assert.equal(applyDiscount(100, 10), 90);',
        '});',
        'test("rejects out of range discount", () => {',
        '  assert.throws(() => applyDiscount(100, 120), /ERR_INVALID_DISCOUNT/);',
        '});',
        '',
      ].join('\n'),
      'utf8',
    );

    const shadow2 = await runShadowAffectedTests({
      cwd: repo,
      affectedTests: affected,
      changedLinesByFile: changedLines,
    });
    assert.equal(shadow2.status, 'passed');
    assert.equal(shadow2.unexecutedDiffLines.length, 0);
  });

  it('isolates shadow writes and measures new files relative to the Pi session', async () => {
    initRepo(scratch, {
      '.gitignore': '.env\n',
      'app/test/new.test.mjs': [
        'import { existsSync, writeFileSync } from "node:fs";',
        'import { value } from "../new.mjs";',
        'writeFileSync("output.txt", String(value));',
        'if (existsSync(".env")) throw new Error("included ignored input");',
      ].join('\n'),
    });
    const cwd = join(scratch, 'app');
    writeFileSync(join(cwd, '.env'), 'IGNORED=true');
    writeFileSync(join(cwd, 'new.mjs'), 'export const value = 1;\nexport function unused() { return 2; }\n');
    const worker = createBackgroundFactsWorker({ cwd, debounceMs: 0 });
    try {
      const edit = { editedFiles: ['new.mjs'] };
      const first = await worker.scheduleForEdit(edit);
      assert.equal(first.shadow.status, 'passed');
      assert.deepEqual(first.shadow.unexecutedDiffLines[0].lines, [2]);
      assert.equal(existsSync(join(cwd, 'output.txt')), false);
      writeFileSync(join(cwd, 'new.mjs'), 'export const value = 2;\n');
      const second = await worker.consumeAtFinish(edit);
      assert.notEqual(second.diffSha, first.diffSha);
      assert.equal(second.shadow.executableDiffLines, 1);
      assert.deepEqual(second.shadow.unexecutedDiffLines, []);
    } finally {
      worker.dispose();
    }
  });

  it('credits a successful focused test when the Rothermel hold is disabled', async () => {
    initRepo(scratch, {
      'lib.mjs': 'export const value = 1;',
      'lib.test.mjs': 'import { value } from "./lib.mjs";',
    });
    const adapter = createPiAdapter();
    const engine = createEngine({ packs: [], registry: createDefaultRegistry(), capabilities: adapter.getCapabilities() });
    const ctrl = createPiHookController({
      cwd: scratch, adapter, engine, role: 'build', mode: 'active',
      disabledRules: ['rothermel-verify'], backgroundFacts: { shadowTests: false },
    });
    try {
      await ctrl.onSessionStart({ session_id: 'test-credit' }, {});
      writeFileSync(join(scratch, 'lib.mjs'), 'export const value = 2;');
      await ctrl.onToolResult({ toolName: 'edit', input: { path: 'lib.mjs' } });
      await ctrl.onToolResult({ toolName: 'bash', input: { command: 'node --test lib.test.mjs' }, exitCode: 0 });
      const result = await ctrl.onFinishAttempt({ finish_kind: 'completion_tool' }, {});
      assert.equal(result.accepted, true);
      assert.equal(ctrl.getState().backgroundFacts.latest.suppressedVerifiedTestsCount, 1);
    } finally {
      await ctrl.endExtraChecks();
    }
  });

  it('settles failed background jobs and cancels a timed-out check without running it twice', async () => {
    const stats = { errors: 0, aborted: 0 };
    const job = createBackgroundJob(stats);
    const failed = job.start('first', 1, async () => { throw new Error('copy failed'); });
    assert.equal(await failed, null);
    assert.equal(stats.errors, 1);
    let runs = 0;
    const pending = job.start('next', 0, signal => new Promise(resolve => {
      runs++;
      signal.addEventListener('abort', () => resolve(null), { once: true });
    }));
    assert.equal(await job.finish('next', 1, () => ++runs), null);
    assert.equal(await pending, null);
    assert.equal(stats.aborted, 1);
    assert.equal(runs, 1);
  });

  it('caches warm background work by diff_sha256, cancels stale edits, and hides latency at finish', async () => {
    const repo = join(scratch, 'cache-repo');
    const externalScratch = join(scratch, 'ext-cache');
    initRepo(repo, {
      'src/util.mjs': 'export function double(n) { return n * 2; }\n',
      'src/consumer.mjs': 'import { double } from "./util.mjs";\nexport function quad(n) { return double(double(n)); }\n',
      'test/consumer.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { quad } from "../src/consumer.mjs";\ntest("quad", () => { assert.equal(quad(3), 12); });\n',
    });

    const worker = createBackgroundFactsWorker({
      cwd: repo,
      scratchDir: externalScratch,
      debounceMs: 25,
      shadowTests: true,
    });
    try {
      // Edit 1 (immediately superseded by Edit 2 -> Edit 1 must be aborted!)
      writeFileSync(join(repo, 'src/util.mjs'), 'export function double(n) { return n * 3; }\n', 'utf8');
      const p1 = worker.scheduleForEdit({ editedFiles: ['src/util.mjs'] });

      writeFileSync(join(repo, 'src/util.mjs'), 'export function double(n) { return n + n; }\n', 'utf8');
      const p2 = worker.scheduleForEdit({ editedFiles: ['src/util.mjs'] });
      await Promise.all([p1, p2]);

      const statsAfterBg = worker.getStats();
      assert.ok(statsAfterBg.aborted >= 1, `Expected stale edit to abort, got ${JSON.stringify(statsAfterBg)}`);
      assert.equal(statsAfterBg.completed, 1);

      // Finish consumes warm cache instantly!
      const readDirectory = new Map([['src/consumer.mjs', { intervals: [[1, 10]] }]]);
      const verifiedTestFiles = new Set(['test/consumer.test.mjs']);
      const snap = await worker.consumeAtFinish({
        editedFiles: ['src/util.mjs'],
        readDirectory,
        verifiedTestFiles,
      });
      assert.equal(snap.cacheHit, true);
      assert.ok(snap.finishWaitMs < 20, `Expected instant finish cache hit (<20ms), got ${snap.finishWaitMs}ms`);
      assert.equal(snap.unreadCallers.length, 0);
      assert.equal(snap.unrunAffectedTests.length, 0);
      assert.equal(snap.shadow.status, 'passed');
      assert.equal(formatBackgroundFactsPacket(snap), null);
    } finally {
      worker.dispose();
    }
  });

  it('integrates end-to-end with createPiHookController with 0 mid-edit tokens and 1-shot finish hold', async () => {
    const repo = join(scratch, 'ctrl-repo');
    initRepo(repo, {
      'src/quota.mjs': 'export function allows(count, limit) { return count <= limit; }\n',
      'src/api.mjs': 'import { allows } from "./quota.mjs";\nexport function accept(c) { return allows(c, 10); }\n',
      'test/api.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { accept } from "../src/api.mjs";\ntest("accepts up to 10", () => { assert.equal(accept(10), true); });\n',
    });

    const adapter = createPiAdapter();
    const engine = createEngine({ packs: [], registry: createDefaultRegistry(), capabilities: adapter.getCapabilities() });
    const ctrl = createPiHookController({
      cwd: repo,
      adapter,
      engine,
      role: 'build',
      mode: 'active',
      disabledRules: ['rothermel-verify'],
      backgroundFacts: { shadowTests: true, debounceMs: 0, holdAtFinish: true },
    });

    try {
      await ctrl.onSessionStart({ session_id: 'bg-test' }, {});

      // Introduce a bug breaking test/api.test.mjs without ever reading src/api.mjs
      writeFileSync(join(repo, 'src/quota.mjs'), 'export function allows(count, limit) { return count < limit; }\n', 'utf8');
      const editRes = await ctrl.onToolResult({
        toolCallId: 'edit-1',
        toolName: 'edit',
        input: { path: 'src/quota.mjs', oldText: '<=', newText: '<' },
        content: [{ type: 'text', text: 'Edited src/quota.mjs' }],
        isError: false,
      });

      // Zero mid-edit background noise!
      const injectedText = (editRes?.content ?? []).map((b) => b.text).join('\n');
      assert.ok(!injectedText.includes(BACKGROUND_FACTS_MARK), 'Background facts must never interrupt mid-edit');

      // Give background worker time (simulating LLM think window)
      await new Promise((r) => setTimeout(r, 400));

      // Attempt finish -> instant warm cache hit catches shadow failure + unread caller src/api.mjs!
      const f1 = await ctrl.onFinishAttempt({ finish_kind: 'completion_tool' }, {});
      assert.equal(f1.accepted, false);
      assert.equal(f1.hold, 'background-facts');
      assert.match(f1.reason, /Shadow affected-test failures/);
      assert.match(f1.reason, /src\/api\.mjs/);
      assert.equal(f1.backgroundFacts.cacheHit, true);

      // Fix the bug, read src/api.mjs, and finish cleanly!
      writeFileSync(join(repo, 'src/quota.mjs'), 'export function allows(count, limit) { return count <= limit; }\n', 'utf8');
      await ctrl.onToolResult({
        toolCallId: 'edit-2',
        toolName: 'edit',
        input: { path: 'src/quota.mjs', oldText: '<', newText: '<=' },
        content: [{ type: 'text', text: 'Edited src/quota.mjs' }],
        isError: false,
      });
      await ctrl.onToolResult({
        toolCallId: 'read-1',
        toolName: 'read',
        input: { path: 'src/api.mjs', offset: 1, limit: 20 },
        content: [{ type: 'text', text: '1: import { allows } from "./quota.mjs";\n2: export function accept(c) { return allows(c, 10); }' }],
        isError: false,
      });
      const f2 = await ctrl.onFinishAttempt({ finish_kind: 'completion_tool' }, {});
      assert.equal(f2.accepted, true);
    } finally {
      await ctrl.endExtraChecks();
    }
  });

  it('suppresses unnecessary finish holds when shadow affected tests already pass cleanly with full diff coverage', () => {
    const snap = {
      cacheHit: true,
      finishWaitMs: 0,
      unreadCallers: [{ file: 'src/text/url.mjs', line: 3, kind: 'symbol_caller', symbol: 'slugify', hops: 1, editedFile: 'src/text/slug.mjs', excerpt: 'return `/articles/${slugify(title)}`;' }],
      unrunAffectedTests: [{ path: 'test/slug.test.mjs', reason: 'reverse-import', hops: 2, via: 'src/text/slug.mjs' }],
      shadow: { status: 'passed', ranTests: ['test/slug.test.mjs'], executableDiffLines: 1, failedTests: [], unexecutedDiffLines: [] },
    };
    assert.equal(formatBackgroundFactsPacket(snap), null, 'Shadow-verified clean build should emit 0 finish-hold bytes');
    const unmeasured = { ...snap, shadow: { ...snap.shadow, executableDiffLines: 0 } };
    assert.match(formatBackgroundFactsPacket(unmeasured), /src\/text\/url\.mjs/);
    // Still surfaces callers when explicitly requested for a review brief (`suppressCallersCoveredByShadowPass: false`)
    const reviewBrief = formatBackgroundFactsPacket(snap, { suppressCallersCoveredByShadowPass: false });
    assert.match(reviewBrief, /src\/text\/url\.mjs/);
  });
});
