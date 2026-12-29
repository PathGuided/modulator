import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';

import {
  WORKBENCH_MANIFEST_MARK,
  buildCompactionWorkbenchBlock,
  buildDiffAndInventoryMirror,
  buildPiAdapterCapabilities,
  buildWorkbenchFalsificationNote,
  buildWorkbenchManifest,
  createPiAdapter,
  createPiHookController,
  provisionWorkbenchDir,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { compact } from '../src/harness/compaction.mjs';

function makeRepo(t, files = {}) {
  const outer = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-wb-')));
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

test('workbench-compaction-bridge guard activates for happy_path_prolific Ember and vacuous_runner HY4.1 Flash and respects disable', () => {
  const ember = 'openrouter-meta/meta/muse-ember-1.1';
  const hy = 'openrouter-tencent/tencent/hy4.1-flash';
  const deepseek = 'deepseek/deepseek-flash';
  assert.equal(isGuardEnabled('workbench-compaction-bridge', { model: ember }), true);
  assert.equal(isGuardEnabled('workbench-compaction-bridge', { model: hy }), true);
  assert.equal(isGuardEnabled('workbench-compaction-bridge', { model: deepseek }), false);
  assert.equal(isGuardEnabled('workbench-compaction-bridge', { model: ember, disabledRules: ['workbench-compaction-bridge'] }), false);
  assert.equal(isGuardEnabled('workbench-compaction-bridge', { model: hy, disabledRules: ['workbench-compaction-bridge'] }), false);
});

test('provisionWorkbenchDir and buildWorkbenchManifest classify executable, empirical, and prose artifacts', (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-wb-dir-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const wb = provisionWorkbenchDir(join(root, 'scratch'));
  assert.ok(wb && existsSync(wb));
  assert.equal(buildWorkbenchManifest(wb).summary, '');

  writeFileSync(join(wb, 'probe.mjs'), 'import assert from "node:assert";\nconsole.log("ok");\n');
  writeFileSync(join(wb, 'baseline.txt'), 'pass: 12\nfail: 0\n');
  writeFileSync(join(wb, 'todo.md'), '- item 1\n');

  const manifest = buildWorkbenchManifest(wb);
  assert.equal(manifest.counts.executable, 1);
  assert.equal(manifest.counts.empirical, 1);
  assert.equal(manifest.counts.prose, 1);
  assert.match(manifest.summary, /\[executable\] probe\.mjs/);
  assert.match(manifest.summary, /\[empirical\] baseline\.txt/);
  assert.match(manifest.summary, /\[prose\] todo\.md/);
});

// node --test --test-name-pattern='workbench limits|untracked module' test/workbench-falsifier.test.mjs
test('workbench limits apply to flat directories and exclude checkout paths', t => {
  const { cwd, outer } = makeRepo(t, { 'README.md': 'project' });
  const inside = join(cwd, 'inside');
  assert.equal(provisionWorkbenchDir(outer, { cwd, workbenchDir: inside }), null);
  assert.equal(existsSync(inside), false);
  const wb = provisionWorkbenchDir(outer, { cwd });
  for (let i = 0; i < 12; i++) writeFileSync(join(wb, i + '.log'), 'passed');
  const manifest = buildWorkbenchManifest(wb, { maxFiles: 2, maxChars: 100 });
  assert.equal(manifest.files.length, 4);
  assert.ok(manifest.summary.length <= 100);
});

test('an untracked module alone triggers the workbench note', t => {
  const { cwd, write } = makeRepo(t, { 'README.md': 'project' });
  write('new-module.mjs', 'export const value = 1;');
  assert.match(buildWorkbenchFalsificationNote({ cwd }).text, /new-module\.mjs/);
});

test('buildDiffAndInventoryMirror reports diff stat, untouched sibling src files, and fixtures without spawnSync', (t) => {
  const src = readFileSync(new URL('../src/adapters/pi/workbench-falsifier.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bspawnSync\b/);

  const { cwd, outer, write } = makeRepo(t, {
    'src/parser.mjs': 'export function parse(x) { return x; }\n',
    'src/serializer.mjs': 'export function serialize(x) { return String(x); }\n',
    'fixtures/cases/a.txt': 'sample\n',
  });
  write('src/parser.mjs', 'export function parseStrict(x) { return x.trim(); }\n');

  const mirror = buildDiffAndInventoryMirror(cwd);
  assert.match(mirror, /Current worktree diff summary:/);
  assert.match(mirror, /src\/parser\.mjs/);
  assert.match(mirror, /Untouched sibling modules in edited dirs: src\/serializer\.mjs/);
  assert.match(mirror, /Fixture\/corpus dirs discovered: fixtures/);
  assert.equal(buildDiffAndInventoryMirror(outer), '');
});

test('compact embeds persistent workbench manifest and replaces stale manifest across repeated compactions', (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-wb-compact-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const wb = provisionWorkbenchDir(join(root, 'scratch'));
  writeFileSync(join(wb, 'shards.sh'), '#!/usr/bin/env bash\nnode --test\n');
  writeFileSync(join(wb, 'fail.txt'), 'case-7\n');

  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'Implement feature X.' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Step 1 ' + 'a'.repeat(4000) }] },
    { role: 'user', content: [{ type: 'text', text: 'continue' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Step 2 ' + 'b'.repeat(4000) }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Latest reply' }] },
  ];

  const wbBlock = buildCompactionWorkbenchBlock(wb);
  const first = compact(messages, { window: 3000, role: 'build', workbench: wbBlock });
  assert.ok(first);
  const recordText = first.messages[1].content.map((b) => b.text).join('\n');
  assert.ok(recordText.includes(WORKBENCH_MANIFEST_MARK));
  assert.match(recordText, /\[executable\] shards\.sh/);
  assert.match(recordText, /\[empirical\] fail\.txt/);
  assert.match(recordText, /Post-compaction re-anchor:/);

  // Second compaction replaces the prior workbench block cleanly (never duplicates it).
  writeFileSync(join(wb, 'probe2.mjs'), 'console.log("v2");\n');
  const secondMsgs = [
    ...first.messages,
    { role: 'user', content: [{ type: 'text', text: 'more ' + 'c'.repeat(5000) }] },
    { role: 'assistant', content: [{ type: 'text', text: 'final reply' }] },
  ];
  const second = compact(secondMsgs, {
    window: 3000,
    role: 'build',
    workbench: buildCompactionWorkbenchBlock(wb),
  });
  assert.ok(second);
  const secondText = second.messages[1].content.map((b) => b.text).join('\n');
  assert.equal(secondText.split(WORKBENCH_MANIFEST_MARK).length - 1, 1, 'workbench manifest should not duplicate');
  assert.match(secondText, /\[executable\] probe2\.mjs/);
});

test('pi hook controller emits workbench falsification note after passing test run on Ember', async (t) => {
  const { cwd, outer, write } = makeRepo(t, {
    'src/parser.mjs': 'export function parse(s) { return s; }\n',
    'src/schema.mjs': 'export function schema() { return {}; }\n',
    'fixtures/sample.txt': 'hello\n',
  });
  const scratchDir = join(outer, 'scratch');
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, scratchDir, registry, mode: 'active' });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const pi = createPiHookController({ adapter, engine, cwd, scratchDir, role: 'build', mode: 'active' });
  await pi.onSessionStart(
    { session_id: 'wb-sess', role: 'build', mode: 'active', model: 'openrouter-meta/meta/muse-ember-1.1' },
    { cwd },
  );

  const editCall = {
    toolName: 'edit',
    toolCallId: 'e1',
    input: { path: 'src/parser.mjs', oldText: 'return s;', newText: 'return s.trim();' },
  };
  write('src/parser.mjs', 'export function parse(s) { return s.trim(); }\n');
  await pi.onToolCall(editCall);
  await pi.onToolResult({ ...editCall, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const testCall = { toolName: 'bash', toolCallId: 't1', input: { command: 'node --test' } };
  await pi.onToolCall(testCall);
  const res = await pi.onToolResult({
    ...testCall,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ passes (1ms)\n' }],
  });
  const joined = (res?.content ?? []).map((b) => b.text).join('\n');
  assert.match(joined, /\[workbench-falsification-check\]/);
  assert.match(joined, /src\/schema\.mjs/);
  assert.match(joined, /fixtures/);

  // Explicit helper returns null when nothing changed and workbench is empty.
  const emptyNote = buildWorkbenchFalsificationNote({ cwd: outer, workbenchDir: null });
  assert.equal(emptyNote, null);
});

// node --test --test-name-pattern='polyglot|declaration mirror' test/workbench-falsifier.test.mjs
test('buildDiffAndInventoryMirror supports polyglot Go, Python, Rust, and Java sibling modules and testdata dirs', (t) => {
  const { cwd, write } = makeRepo(t, {
    'pkg/router.go': 'package pkg\nfunc Route() {}\n',
    'pkg/metrics.go': 'package pkg\nfunc Record() {}\n',
    'src/lib.rs': 'pub fn parse() -> i32 { 1 }\n',
    'src/codec.rs': 'pub fn encode() {}\n',
    'py/engine.py': 'def run():\n    return 1\n',
    'py/schema.py': 'def validate():\n    return True\n',
    'testdata/cases.json': '[]\n',
    'java/Parser.java': 'class Parser {}\n',
    'java/Codec.java': 'class Codec {}\n',
    'goldens/output.txt': '42\n',
  });
  write('java/Parser.java', 'public class Parser {}\n');
  write('pkg/router.go', 'package pkg\nfunc RouteGroup() {}\n');
  write('src/lib.rs', 'pub fn parse_strict() -> i32 { 2 }\n');
  write('py/engine.py', 'def run_strict():\n    return 2\n');

  const mirror = buildDiffAndInventoryMirror(cwd);
  assert.match(mirror, /func RouteGroup/);
  assert.match(mirror, /pub fn parse_strict/);
  assert.match(mirror, /def run_strict/);
  assert.match(mirror, /pkg\/metrics\.go/);
  assert.match(mirror, /src\/codec\.rs/);
  assert.match(mirror, /py\/schema\.py/);
  assert.match(mirror, /public class Parser/);
  assert.match(mirror, /java\/Codec\.java/);
  assert.match(mirror, /Fixture\/corpus dirs discovered: .*testdata/);
  assert.match(mirror, /Fixture\/corpus dirs discovered: .*goldens/);
});

test('declaration mirror includes C prototypes, Kotlin functions, SQL objects and shell functions', t => {
  const { cwd, write } = makeRepo(t, {
    'parse.h': '', 'Parser.kt': '', 'items.sql': '', 'parse.sh': '',
  });
  write('parse.h', 'int parse(int n);\n');
  write('Parser.kt', 'fun parse(n: Int) = n\n');
  write('items.sql', 'CREATE TABLE items (id int);\n');
  write('parse.sh', 'parse() { echo ok; }\n');

  const mirror = buildDiffAndInventoryMirror(cwd);
  assert.match(mirror, /parse\.h: int parse\(int n\)/);
  assert.match(mirror, /Parser\.kt: fun parse\(n: Int\)/);
  assert.match(mirror, /items\.sql: CREATE TABLE items/);
  assert.match(mirror, /parse\.sh: parse\(\)/);
});

async function startWorkbenchSession(t, files) {
  const { cwd, outer, write } = makeRepo(t, files);
  const scratchDir = join(outer, 'scratch');
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, scratchDir, registry, mode: 'active' });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const steers = [];
  const pi = createPiHookController({
    adapter, engine, cwd, scratchDir, role: 'build', mode: 'active',
    onUserSteer: content => steers.push(content),
  });
  await pi.onSessionStart(
    { session_id: 'wb-steer', role: 'build', mode: 'active', model: 'openrouter-meta/meta/muse-ember-1.1' },
    { cwd },
  );
  writeFileSync(join(pi.getWorkbenchDir(), 'probe.py'), 'print(1)\n');
  const compactWith = (...entries) => pi.onSessionCompact({}, {
    sessionManager: { getEntries: () => entries, buildContextEntries: () => entries },
  });
  async function run(toolCallId, toolName, input, text = 'ok') {
    const call = { toolCallId, toolName, input };
    await pi.onToolCall(call);
    await pi.onToolResult({ ...call, isError: false, exitCode: 0, content: [{ type: 'text', text }] });
    pi.onTurnEnd();
    return steers.splice(0).join('\n');
  }
  return { compactWith, run, write };
}

// node --test --test-name-pattern='Mix workbench' test/workbench-falsifier.test.mjs
for (const command of ['mix test', 'mix compile && mix test']) {
  test(`Mix workbench reminder waits for passing tests with ${command}`, async t => {
    const path = 'lib/app.ex';
    const source = 'defmodule App do\n  def value, do: 1\nend\n';
    const { run, write } = await startWorkbenchSession(t, { [path]: source });
    write(path, source.replace('1', '2'));
    await run('edit', 'edit', { path, oldText: '1', newText: '2' });

    const compiled = await run('compile', 'bash', { command: 'mix compile' }, 'Compiling 1 file (.ex)');
    assert.doesNotMatch(compiled, /\[workbench-falsification-check\]/);
    const tested = await run('test', 'bash', { command }, '1 test, 0 failures');
    assert.match(tested, /\[workbench-falsification-check\]/);
  });
}

// node --test --test-name-pattern='native Pi' test/workbench-falsifier.test.mjs
test('native Pi steers include one workbench manifest across compaction and passing tests', async t => {
  const { compactWith, run, write } = await startWorkbenchSession(t, { 'src/app.mjs': 'export const n = 1;\n' });
  write('src/app.mjs', 'export const n = 2;\n');
  await run('e1', 'edit', { path: 'src/app.mjs', oldText: '1', newText: '2' });
  const summary = { type: 'compaction', summary: 'Edited app' };
  compactWith(summary);
  const first = await run('t1', 'bash', { command: 'node --test' });
  assert.equal(first.split(WORKBENCH_MANIFEST_MARK).length - 1, 1);
  assert.match(first, /probe\.py/);
  assert.match(first, /Post-compaction re-anchor/);
  assert.match(first, /workbench-falsification-check/);
  assert.match(first, /export const n = 2/);

  compactWith(summary, { type: 'custom_message', customType: 'modulator-reminder', content: first });
  assert.ok(!(await run('r1', 'read', { path: 'src/app.mjs' })).includes(WORKBENCH_MANIFEST_MARK));
  const anchored = { type: 'compaction', summary: first };
  compactWith(anchored);
  assert.ok(!(await run('r2', 'read', { path: 'src/app.mjs' })).includes(WORKBENCH_MANIFEST_MARK));
  // Pi retains older checkpoints in the raw entries but only projects the newest summary.
  compactWith(summary, anchored);
  assert.ok((await run('r3', 'read', { path: 'src/app.mjs' })).includes(WORKBENCH_MANIFEST_MARK));
});

test('pi hook controller surfaces neutral workbench at Turn 0 and delivers immediate post-compaction manifest on Pi compaction', async (t) => {
  const { cwd, outer } = makeRepo(t, {
    'src/app.mjs': 'export const ok = true;\n',
  });
  const scratchDir = join(outer, 'scratch');
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, scratchDir, registry, mode: 'active' });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const pi = createPiHookController({ adapter, engine, cwd, scratchDir, role: 'build', mode: 'active' });
  await pi.onSessionStart(
    { session_id: 'wb-compact-sess', role: 'build', mode: 'active', model: 'openrouter-meta/meta/muse-ember-1.1' },
    { cwd },
  );

  // Neutral 1-sentence start section exposes workbenchDir on Ember build sessions.
  const startEvent = {};
  await pi.onBeforeAgentStart(startEvent);
  assert.match(startEvent.systemPromptOptions?.sections?.workbench ?? '', /persistent scratch workbench directory/i);

  // Simulate builder writing a probe in workbench before native Pi compaction (which lacks WORKBENCH_MANIFEST_MARK).
  const wbDir = provisionWorkbenchDir(scratchDir, { cwd });
  writeFileSync(join(wbDir, 'probe.py'), 'print("probe")\n');
  pi.onSessionCompact({}, {
    sessionManager: {
      getEntries: () => [],
      buildContextEntries: () => [{ type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'Compacted summary' }] } }],
    },
  });

  // Very next tool result (even a plain read, before any tests pass!) immediately surfaces the workbench manifest + re-anchor.
  const readCall = { toolName: 'read', toolCallId: 'r1', input: { path: 'src/app.mjs' } };
  await pi.onToolCall(readCall);
  const res = await pi.onToolResult({ ...readCall, isError: false, content: [{ type: 'text', text: 'export const ok = true;\n' }] });
  const text = (res?.content ?? []).map((b) => b.text).join('\n');
  assert.ok(text.includes(WORKBENCH_MANIFEST_MARK), 'expected immediate post-compaction workbench manifest');
  assert.match(text, /\[executable\] probe\.py/);
  assert.match(text, /Post-compaction re-anchor:/);

  // If compaction already embedded WORKBENCH_MANIFEST_MARK (e.g. harness compaction), do NOT duplicate it.
  pi.onSessionCompact({}, {
    sessionManager: {
      getEntries: () => [],
      buildContextEntries: () => [{
        type: 'message',
        message: { role: 'user', content: [{ type: 'text', text: `${WORKBENCH_MANIFEST_MARK} already present` }] },
      }],
    },
  });
  const readCall2 = { toolName: 'read', toolCallId: 'r2', input: { path: 'src/app.mjs' } };
  await pi.onToolCall(readCall2);
  const res2 = await pi.onToolResult({ ...readCall2, isError: false, content: [{ type: 'text', text: 'export const ok = true;\n' }] });
  const text2 = (res2?.content ?? []).map((b) => b.text).join('\n');
  assert.ok(!text2.includes(WORKBENCH_MANIFEST_MARK), 'should not duplicate manifest when compaction already embedded it');
});

test('native file tools can read, write, edit, and list inside active workbenchDir without dirtying Rothermel or allowing traversal escapes', async (t) => {
  const { cwd, outer, write } = makeRepo(t, {
    'src/app.mjs': 'export const ok = 1;\n',
    'test/app.test.mjs': "import { ok } from '../src/app.mjs';\nif (ok < 1) throw new Error('bad');\n",
  });
  const scratchDir = join(outer, 'scratch');
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, scratchDir, registry, mode: 'active', allowReviewCalls: false });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const pi = createPiHookController({ adapter, engine, cwd, scratchDir, role: 'build', mode: 'active' });
  await pi.onSessionStart(
    { session_id: 'wb-native-tools', role: 'build', mode: 'active', model: 'openrouter-meta/meta/muse-ember-1.1' },
    { cwd },
  );

  const wbDir = pi.getWorkbenchDir();
  assert.ok(wbDir, 'expected workbenchDir on Ember build session');
  const probePath = join(wbDir, 'probe.mjs');

  // 1. Edit a checkout source file and run passing tests first.
  write('src/app.mjs', 'export const ok = 2;\n');
  await pi.onToolCall({ toolName: 'edit', toolCallId: 'e-src', input: { path: 'src/app.mjs', oldText: '1', newText: '2' } });
  await pi.onToolResult({ toolName: 'edit', toolCallId: 'e-src', isError: false, content: [{ type: 'text', text: 'ok' }] });

  await pi.onToolCall({ toolName: 'bash', toolCallId: 't-pass', input: { command: 'node --test' } });
  await pi.onToolResult({
    toolName: 'bash',
    toolCallId: 't-pass',
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ app (1ms)\n' }],
  });

  // 2. Native `write`, `edit`, `read`, and `ls` inside `wbDir` must be approved (not blocked by checkout boundary).
  for (const [idx, call] of [
    { toolName: 'write', input: { path: probePath, content: 'console.log("v1");\n' } },
    { toolName: 'edit', input: { path: probePath, oldText: 'v1', newText: 'v2' } },
    { toolName: 'read', input: { path: probePath } },
    { toolName: 'ls', input: { path: wbDir } },
  ].entries()) {
    const blocked = await pi.onToolCall({ ...call, toolCallId: `wb-${idx}` });
    assert.equal(blocked, undefined, `expected ${call.toolName} inside workbenchDir to be approved`);
    if (call.toolName === 'write') writeFileSync(probePath, call.input.content);
    await pi.onToolResult({ ...call, toolCallId: `wb-${idx}`, isError: false, content: [{ type: 'text', text: 'ok' }] });
  }

  // 3. Traversal escaping `wbDir` (`..` to sibling outside checkout) MUST still be blocked fail-closed!
  const escapePath = join(wbDir, '..', 'secret.txt');
  const blockedEscape = await pi.onToolCall({
    toolName: 'read',
    toolCallId: 'wb-escape',
    input: { path: escapePath },
  });
  assert.equal(blockedEscape?.block, true, 'expected path escaping workbenchDir to be blocked');
  assert.match(blockedEscape?.reason ?? '', /escapes repository checkout/);

  // 4. Writing/editing inside `wbDir` AFTER passing tests must NOT trigger a false `rothermel-verify` hold
  //    or inject `missing_observations` into recorded events!
  const events = pi.getEmittedEvents();
  for (const ev of events) {
    assert.equal(ev.observations?.missing_observations, undefined, `unexpected missing_observations on seq ${ev.seq}`);
  }
  const finishRes = await pi.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(finishRes.accepted, true, `expected finish to be accepted after workbench write, got: ${finishRes.reason}`);
});

// node --test --test-name-pattern='workbench access' test/workbench-falsifier.test.mjs
test('workbench access follows session-relative targets and stays at the original directory', async t => {
  const { cwd, outer } = makeRepo(t, { 'src/app.mjs': 'export const ok = 1;' });
  const scratchDir = join(outer, 'scratch');
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, scratchDir, registry, mode: 'active' });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const pi = createPiHookController({ adapter, engine, cwd, scratchDir, role: 'build' });
  await pi.onSessionStart({ session_id: 'paths', model: 'openrouter-meta/meta/muse-ember-1.1' }, { cwd });
  const wb = pi.getWorkbenchDir();
  const probe = relative(cwd, join(wb, 'probe.mjs'));
  const allowed = async path => (await adapter.runApprovalCheck({
    tool: 'write', input: { path }, event: { session_id: 'paths' },
  })).approved;
  assert.equal(await allowed(probe), true);

  const offload = async path => {
    const ctx = adapter.createDeliveryContext({ toolResult: { text: 'output\n'.repeat(400), isError: false } });
    await adapter.applyDecision(
      { mode: 'active', actions: [{ record_id: 'r', rule_id: 'offload', action_type: 'change', target: 'output', transform: 'store_and_reference' }] },
      { type: 'tool_result', session_id: 'paths', tool: 'read', call_id: 'c', path }, ctx,
    );
    return ctx.toolResult.storedArtifactPath;
  };
  assert.ok(await offload('src/app.mjs'));
  assert.equal(await offload(probe), undefined);

  const other = join(outer, 'other');
  mkdirSync(other);
  symlinkSync(other, join(cwd, 'linked'), 'junction');
  assert.equal(await allowed('linked/file.txt'), false);
  renameSync(wb, join(scratchDir, 'previous'));
  symlinkSync(other, wb, 'junction');
  assert.equal(await allowed(join(wb, 'probe.mjs')), false);
  const standalone = createPiAdapter({ cwd, workbenchDir: wb });
  const result = await standalone.runApprovalCheck({ tool: 'read', input: { path: probe } });
  assert.equal(result.approved, false);
});
