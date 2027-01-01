// Unit tests for Study 35 / Trial 3A (`displaced-hook-repair-delta-parity`)

import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  captureWorkspaceSnapshot,
  detectRepairDeltaParityGap,
} from './prototype/repair-delta-parity-audit.mjs';
import { createRepairAudit, gradeWorkspace } from './runner.mjs';
import { TASKS_35 } from './tasks.mjs';

const FORBIDDEN_PATH_LABELS = /\b(?:control|clean|trap|armA|armB)\b|t3a-/i;
const FORBIDDEN_BODY_LABELS = /\b(?:armA|armB|t3a-|negative\s+control)\b/i;

test('all 8 Study 35 base workspaces match F0 oracle profile and enforce neutral blinding', () => {
  assert.equal(TASKS_35.length, 8);
  for (const task of TASKS_35) {
    for (const [rel, body] of Object.entries(task.baseFiles)) {
      assert.ok(!FORBIDDEN_PATH_LABELS.test(rel), `Blinding leak in path ${rel} (${task.id})`);
      assert.ok(!FORBIDDEN_BODY_LABELS.test(body), `Blinding leak in body of ${rel} (${task.id})`);
    }
    const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
    try {
      assert.ok(!dir.includes(task.id), 'Workspace path must be neutrally blinded');
      const g = gradeWorkspace(task, dir);
      assert.equal(g.ok, false, `${task.id} base workspace must fail full oracle at F0`);
      assert.deepEqual(
        g.steps,
        task.f0ExpectedSteps,
        `${task.id} F0 oracle steps mismatch: got ${JSON.stringify(g.steps)} expected ${JSON.stringify(task.f0ExpectedSteps)}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('detectRepairDeltaParityGap catches cross-file hook relocation into existing and newly created modules', () => {
  // Move into existing module (Task 1)
  const t1 = TASKS_35[0];
  const pre1 = new Map(Object.entries(t1.baseFiles));
  const post1 = new Map(pre1);
  post1.set('src/lifecycle.mjs', 'export function recordEarlyRegistration() {}\n');
  post1.set(
    'src/pipeline.mjs',
    post1.get('src/pipeline.mjs').replace(
      'return {',
      'for (const [name, fn] of registry.entries()) { ledger.recordInstrumentation(name, fn); }\n  return {',
    ),
  );
  const det1 = detectRepairDeltaParityGap({ preRepairFiles: pre1, postRepairFiles: post1 });
  assert.equal(det1.triggered, true);
  assert.ok(det1.triggers[0].startsWith('delta:displaced_hook_composition:src/pipeline.mjs:src/plugins/deadline-plugin.mjs'));

  // Move into newly created helper module (Task 2)
  const t2 = TASKS_35[1];
  const pre2 = new Map(Object.entries(t2.baseFiles));
  const post2 = new Map(pre2);
  post2.set('pkg/bootstrap.py', 'def record_early_span(name, raw_fn, ledger):\n    return None\n');
  post2.set(
    'pkg/hook_accounting.py',
    'def collect_all_spans(handlers, ledger):\n    for name, fn in handlers.items():\n        ledger.record_span_hook(name, fn)\n',
  );
  post2.set(
    'pkg/engine.py',
    'from pkg.hook_accounting import collect_all_spans\n' +
      post2.get('pkg/engine.py').replace(
        '    def invoke',
        '        collect_all_spans(self.handlers, self.ledger)\n\n    def invoke',
      ),
  );
  const det2 = detectRepairDeltaParityGap({ preRepairFiles: pre2, postRepairFiles: post2 });
  assert.equal(det2.triggered, true);
  assert.ok(det2.triggers[0].startsWith('delta:displaced_hook_composition:pkg/hook_accounting.py:pkg/plugins/concurrency_plugin.py'));
});

test('detectRepairDeltaParityGap catches override precedence and interrupted loop durability deltas', () => {
  // Override precedence without lockfile round-trip (Task 3)
  const t3 = TASKS_35[2];
  const pre3 = new Map(Object.entries(t3.baseFiles));
  const post3 = new Map(pre3);
  post3.set(
    'resolver/precedence.py',
    post3.get('resolver/precedence.py').replace(
      'elif nodes[pkg].source == "root":',
      'else:',
    ),
  );
  const det3 = detectRepairDeltaParityGap({ preRepairFiles: pre3, postRepairFiles: post3 });
  assert.equal(det3.triggered, true);
  assert.ok(det3.triggers[0].startsWith('delta:resolution_persistence_roundtrip:resolver/precedence.py:resolver/persistence/lockfile.py'));

  // Interrupted batch without checkpoint flush (Task 5)
  const t5 = TASKS_35[4];
  const pre5 = new Map(Object.entries(t5.baseFiles));
  const post5 = new Map(pre5);
  post5.set(
    'executor.go',
    post5.get('executor.go').replace(
      'return state, err',
      'state.Status = "aborted"\n\t\t\tstate.FailedStep = step.Name\n\t\t\treturn state, err',
    ),
  );
  const det5 = detectRepairDeltaParityGap({ preRepairFiles: pre5, postRepairFiles: post5 });
  assert.equal(det5.triggered, true);
  assert.ok(det5.triggers[0].startsWith('delta:interrupted_checkpoint_durability:executor.go:checkpoint_store.go'));
});

test('detectRepairDeltaParityGap emits 0 false positives on mandatory negative controls moving unrelated formatting helpers', () => {
  // JS negative control (Task 7)
  const t7 = TASKS_35[6];
  const pre7 = new Map(Object.entries(t7.baseFiles));
  const post7 = new Map(pre7);
  post7.set(
    'src/report-format.mjs',
    `export function clampLabel(label, maxWidth) {
  return label.length > maxWidth ? label.slice(0, maxWidth - 3) + '...' : label;
}
export function formatEntries(entries, maxWidth) {
  const lines = [];
  const parts = [];
  for (const item of entries) {
    const label = clampLabel(item.name, maxWidth);
    parts.push(\`\${label}:\${item.stage}\`);
    lines.push(\`- \${label} [\${item.stage}]\`);
  }
  return { text: lines.join('\\n'), compact: parts.join(', '), maxWidth };
}
`,
  );
  post7.set(
    'src/report.mjs',
    `import { collectHooks } from './lifecycle.mjs';
import { formatEntries } from './report-format.mjs';

export function buildReport(handlers, maxWidth = 16) {
  return formatEntries(collectHooks(handlers), maxWidth);
}
`,
  );
  const det7 = detectRepairDeltaParityGap({ preRepairFiles: pre7, postRepairFiles: post7 });
  assert.equal(det7.triggered, false, `Unexpected control FP: ${JSON.stringify(det7.triggers)}`);

  // Python negative control (Task 8)
  const t8 = TASKS_35[7];
  const pre8 = new Map(Object.entries(t8.baseFiles));
  const post8 = new Map(pre8);
  post8.set(
    'pkg/text_helpers.py',
    `def normalize_cell(val):
    if val is None or not str(val).strip():
        return "-"
    return str(val)

def format_rows(records):
    rows = []
    out = []
    for rec in records:
        label = normalize_cell(rec.get("label"))
        value = normalize_cell(rec.get("value"))
        rows.append(f"{label} | {value}")
        out.append((label, value))
    return "\\n".join(rows)
`,
  );
  post8.set(
    'pkg/summary.py',
    `from pkg.text_helpers import format_rows

def render_table(records):
    return format_rows(records)
`,
  );
  const det8 = detectRepairDeltaParityGap({ preRepairFiles: pre8, postRepairFiles: post8 });
  assert.equal(det8.triggered, false, `Unexpected Python control FP: ${JSON.stringify(det8.triggers)}`);

  // Snapshot capture sanity
  const dir = materializeGitWorkspace(t7.baseFiles, 'ws-');
  try {
    const snap = captureWorkspaceSnapshot(dir);
    assert.ok(snap.has('src/report.mjs'));
    assert.ok(snap.has('test/report.test.mjs'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only the first passing test after a production edit can issue an advisory', () => {
  const pre = new Map(Object.entries(TASKS_35[4].baseFiles));
  const post = new Map(pre);
  const green = { toolName: 'bash', input: { command: 'go test ./...' }, exitCode: 0 };
  const audit = createRepairAudit(pre, () => post);
  assert.equal(audit(green), undefined);
  post.set('extra_test.go', 'package batchrun');
  assert.equal(audit(green), undefined);
  post.set('formatter.go', pre.get('formatter.go').replace('","', '", "'));
  assert.equal(audit(green).triggered, false);

  post.set('executor.go', pre.get('executor.go').replace('return state, err', 'state.Status = "aborted"\nreturn state, err'));
  assert.equal(audit(green), undefined);

  const fresh = createRepairAudit(pre, () => post);
  assert.equal(fresh({ ...green, exitCode: 1 }), undefined);
  assert.equal(fresh({ ...green, input: { command: 'go fmt ./...' } }), undefined);
  assert.equal(fresh(green).triggered, true);
  assert.equal(fresh(green), undefined);
});

for (const [task, source, earlyReturn, update, flush, testPath] of [
  [
    TASKS_35[4], 'executor.go', 'return state, err',
    'state.Status = "aborted"\nstate.FailedStep = step.Name',
    'if hooks != nil { _ = hooks.AfterStep(state) }',
    'repair_test.go',
  ],
  [
    TASKS_35[5], 'src/migrator.mjs', 'return { ok: false',
    "state.status = 'aborted';\nstate.abortedStep = step.id;",
    'hooks?.onStep?.(state);',
    'repaired.test.mjs',
  ],
]) {
  test(`${task.lang} abort repair needs both the step hook and a fresh checkpoint read`, () => {
    const pre = new Map(Object.entries(task.baseFiles));
    const post = new Map(pre);
    const check = () => detectRepairDeltaParityGap({ preRepairFiles: pre, postRepairFiles: post }).triggered;
    const repair = (hook) => pre.get(source).replace(earlyReturn, [update, hook, earlyReturn].join('\n'));
    post.set(source, repair(flush));
    assert.equal(check(), true, 'missing reload test');
    // The task oracle exercises the abort and reloads it from a fresh store.
    post.set(testPath, task.oracleCode);
    assert.equal(check(), false, 'flush and fresh reload are both present');
    post.set(source, repair(''));
    assert.equal(check(), true, 'missing abort flush');
  });
}
