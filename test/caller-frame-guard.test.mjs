import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  buildCallerFrameMutationNote,
  buildPiAdapterCapabilities,
  buildUnverifiedCallerReferenceTestNote,
  createPiAdapter,
  createPiHookController,
  detectCallerFrameMutationHazards,
  hasRetainedCallerReferenceTest,
  provisionWorkbenchDir,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';

function makeRepo(t, files = {}) {
  const outer = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-caller-frame-')));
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

test('caller-frame-mutation-guard activates across Ember (sprinter), DeepSeek (marathoner), and HY4.1 (heavy_marathoner) while honoring disabledRules', () => {
  const ember = 'openrouter-meta/meta/muse-ember-1.1';
  const deepseek = 'deepseek/deepseek-flash';
  const hy = 'openrouter-tencent/tencent/hy4.1-flash';

  assert.equal(isGuardEnabled('caller-frame-mutation-guard', { model: ember }), true);
  assert.equal(isGuardEnabled('caller-frame-mutation-guard', { model: deepseek }), true);
  assert.equal(isGuardEnabled('caller-frame-mutation-guard', { model: hy }), true);
  assert.equal(
    isGuardEnabled('caller-frame-mutation-guard', {
      model: ember,
      disabledRules: ['caller-frame-mutation-guard'],
    }),
    false,
  );
});

test('detectCallerFrameMutationHazards flags uncloned external ingress + in-place mutation + pointer-rebind restore, and stays silent when detached or out-param', (t) => {
  const buggy = [
    'const DEFAULT_TAGS = ["base"];',
    'export class OptionScope {',
    '  constructor(opts = {}) {',
    '    this.tags = opts.tags ?? [...DEFAULT_TAGS];',
    '    this.saved = null;',
    '  }',
    '  checkpoint() {',
    '    this.saved = [...this.tags];',
    '  }',
    '  addTag(tag) {',
    '    this.tags.push(tag);',
    '  }',
    '  restore() {',
    '    this.tags = this.saved;',
    '  }',
    '}',
  ].join('\n');

  const hazards = detectCallerFrameMutationHazards('lib/option-scope.mjs', buggy);
  assert.equal(hazards.length, 1);
  assert.equal(hazards[0].extExpr, 'opts.tags');
  assert.equal(hazards[0].mutationOp, '.push()');
  assert.equal(hazards[0].rebindLine, 14);

  const fixed = buggy.replace(
    'this.tags = opts.tags ?? [...DEFAULT_TAGS];',
    'this.tags = opts.tags ? [...opts.tags] : [...DEFAULT_TAGS];',
  );
  assert.deepEqual(detectCallerFrameMutationHazards('lib/option-scope.mjs', fixed), []);

  const outParam = [
    'export function writeInto(dest, items) {',
    '  for (const x of items) dest.push(x);',
    '}',
  ].join('\n');
  assert.deepEqual(detectCallerFrameMutationHazards('src/sink.mjs', outParam), []);

  const { cwd, write } = makeRepo(t, { 'lib/option-scope.mjs': 'export class OptionScope {}\n' });
  write('lib/option-scope.mjs', buggy);
  const note = buildCallerFrameMutationNote(cwd, 'lib/option-scope.mjs', 'export class OptionScope {}\n', buggy);
  assert.ok(note);
  assert.match(note.text, /\[Caller-frame ownership\]/);
  assert.match(note.text, /opts\.tags/);
  assert.match(note.text, /rebinds `this\.tags` on restore\/reset/);

  // Unrelated comment edit on pre-existing hazard emits null (no duplicate spam).
  assert.equal(buildCallerFrameMutationNote(cwd, 'lib/option-scope.mjs', buggy, `${buggy}\n// comment\n`), null);
});

test('pi hook controller surfaces post-edit and post-green caller-reference checks and recognizes $WORKBENCH probes (including shell-only edits)', async (t) => {
  const initialSrc = [
    'export class DraftStack {',
    '  constructor(items) { this.items = items ? [...items] : []; }',
    '}',
  ].join('\n');
  const buggySrc = [
    'export class DraftStack {',
    '  constructor(items) {',
    '    this.items = items || [];',
    '    this.snap = [...this.items];',
    '  }',
    '  pushItem(x) { this.items.push(x); }',
    '  rollback() { this.items = [...this.snap]; }',
    '  list() { return this.items; }',
    '}',
  ].join('\n');
  const weakTest = [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import { DraftStack } from "../src/stack.mjs";',
    'test("internal list restores", () => {',
    '  const s = new DraftStack(["a"]);',
    '  s.pushItem("b");',
    '  s.rollback();',
    '  assert.deepEqual(s.list(), ["a"]);',
    '});',
  ].join('\n');

  const { cwd, outer, write } = makeRepo(t, {
    'src/stack.mjs': initialSrc,
    'test/stack.test.mjs': weakTest,
  });
  const scratchDir = join(outer, 'scratch');
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ cwd, scratchDir, registry, mode: 'active' });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const pi = createPiHookController({ adapter, engine, cwd, scratchDir, role: 'build', mode: 'active' });
  await pi.onSessionStart(
    { session_id: 'cf-sess', role: 'build', mode: 'active', model: 'openrouter-meta/meta/muse-ember-1.1' },
    { cwd },
  );

  // Shell-only rewrite (verifies git-diff fallback when `edit`/`write` tools were not called).
  const rewriteCmd = 'node -e "process.exit(0)" && cat <<\'EOF\' > src/stack.mjs\n...\nEOF';
  write('src/stack.mjs', buggySrc);
  const shEdit = { toolName: 'bash', toolCallId: 'sh1', input: { command: rewriteCmd } };
  await pi.onToolCall(shEdit);
  await pi.onToolResult({ ...shEdit, isError: false, exitCode: 0, content: [{ type: 'text', text: '' }] });

  const testCall = { toolName: 'bash', toolCallId: 't1', input: { command: 'node --test' } };
  await pi.onToolCall(testCall);
  const res = await pi.onToolResult({
    ...testCall,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ internal list restores (1ms)\n' }],
  });
  const joined = (res?.content ?? []).map((b) => b.text).join('\n');
  assert.match(joined, /\[Caller-frame reference check\]/);
  assert.match(joined, /\[workbench-falsification-check\]/);

  // Once a retained-reference probe is written inside `$WORKBENCH` (outside git!), the check is satisfied.
  const wb = provisionWorkbenchDir(scratchDir, { cwd });
  writeFileSync(
    join(wb, 'probe-caller.mjs'),
    [
      'import assert from "node:assert/strict";',
      'import { DraftStack } from "../repo/src/stack.mjs";',
      'const callerArr = ["a"];',
      'const s = new DraftStack(callerArr);',
      's.pushItem("b"); s.rollback();',
      'assert.deepStrictEqual(callerArr, ["a"]);',
    ].join('\n'),
    'utf8',
  );
  assert.equal(hasRetainedCallerReferenceTest([readProbeText(join(wb, 'probe-caller.mjs'))]), true);
  assert.equal(
    buildUnverifiedCallerReferenceTestNote({ cwd, editedSources: ['src/stack.mjs'], workbenchDir: wb }),
    null,
  );
});

function readProbeText(p) {
  return execFileSync('node', ['-e', `process.stdout.write(require("fs").readFileSync(${JSON.stringify(p)}, "utf8"))`], {
    encoding: 'utf8',
  });
}
