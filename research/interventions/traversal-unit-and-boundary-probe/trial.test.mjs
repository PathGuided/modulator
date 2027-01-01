// Unit tests for Study 37 / Trial 3C (`traversal-unit-and-boundary-probe`)

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { detectTraversalOrStatefulBoundaryProbeGap } from './prototype/traversal-boundary-probe.mjs';
import { analyze } from './analyze.mjs';
import { gradeWorkspace } from './runner.mjs';
import { TASKS_37 } from './tasks.mjs';

const FORBIDDEN_PATH_LABELS = /\b(?:control|clean|trap|armA|armB)\b|t3c-/i;

test('all 8 Study 37 base workspaces fail unimplemented F0 oracle and enforce neutral blinding', () => {
  assert.equal(TASKS_37.length, 8);
  for (const task of TASKS_37) {
    for (const rel of Object.keys(task.baseFiles)) {
      assert.ok(!FORBIDDEN_PATH_LABELS.test(rel), `Blinding leak in path ${rel} (${task.id})`);
    }
    const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
    try {
      assert.ok(!dir.includes(task.id), 'Workspace path must be neutrally blinded');
      const g = gradeWorkspace(task, dir);
      assert.equal(g.ok, false, `${task.id} base workspace must fail F0 oracle before implementation`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('detectTraversalOrStatefulBoundaryProbeGap triggers on missing probes and clears when concrete probe test exists', () => {
  // 1. Tree traversal without empty/nested leaf equality test -> triggers
  const t1 = TASKS_37[0];
  const pre1 = new Map(Object.entries(t1.baseFiles));
  const post1 = new Map(pre1);
  post1.set(
    'src/policy-explain.mjs',
    `import { listVisiblePaths } from './fs/index.mjs';
export function evaluateCatalogPolicy(engine, policy = {}) {
  const rows = listVisiblePaths(engine, policy.excludePrefix);
  return { leafCount: rows.length, contributors: rows.map((e) => e.path) };
}
`,
  );
  const det1 = detectTraversalOrStatefulBoundaryProbeGap({
    preFiles: pre1,
    postFiles: post1,
    specText: t1.baseFiles['SPEC.md'],
  });
  assert.equal(det1.triggered, true);
  assert.equal(det1.triggers[0], 'f0_probe:traversal_unit_counting:tree');

  // 2. Buffered sink middleware without fresh downstream sink test -> triggers
  const t4 = TASKS_37[3];
  const pre4 = new Map(Object.entries(t4.baseFiles));
  const post4 = new Map(pre4);
  post4.set(
    'budget_middleware.go',
    `package bufmid
func NewBudgetMiddleware(next Handler, cfg BudgetConfig) Handler {
	return func(downstream ResponseWriter) {
		rec := NewBufferedRecorder()
		next(rec)
		_ = rec.FlushTo(downstream)
	}
}
`,
  );
  const det4 = detectTraversalOrStatefulBoundaryProbeGap({
    preFiles: pre4,
    postFiles: post4,
    specText: t4.baseFiles['SPEC.md'],
  });
  assert.equal(det4.triggered, true);
  assert.equal(det4.triggers[0], 'f0_probe:stateful_lifecycle_boundary:buffered_sink');

  // 3. Rollback + partial load without second flush -> triggers; WITH second flush + writeLog assert -> clears
  const t5 = TASKS_37[4];
  const pre5 = new Map(Object.entries(t5.baseFiles));
  const post5 = new Map(pre5);
  post5.set('src/entity-manager.mjs', 'export class EntityManager { flush() {} }\n');
  const det5a = detectTraversalOrStatefulBoundaryProbeGap({
    preFiles: pre5,
    postFiles: post5,
    specText: t5.baseFiles['SPEC.md'],
  });
  assert.equal(det5a.triggered, true);
  assert.equal(det5a.triggers[0], 'f0_probe:stateful_lifecycle_boundary:tx_rollback');

  post5.set(
    'test/orm.test.mjs',
    post5.get('test/orm.test.mjs') +
      `\ntest('nested rollback then second flush', () => {
  try { em.transaction(() => { em.transaction(() => { ent.name = 'x'; }); throw new Error('rollback'); }); } catch {}
  em.flush();
  em.flush();
  assert.deepEqual(store.writeLog[0].cols, ['name']);
});\n`,
  );
  const det5b = detectTraversalOrStatefulBoundaryProbeGap({
    preFiles: pre5,
    postFiles: post5,
    specText: t5.baseFiles['SPEC.md'],
  });
  assert.equal(det5b.triggered, false);
});

test('detectTraversalOrStatefulBoundaryProbeGap emits 0 false positives on pure-computation negative controls', () => {
  for (const ctrl of [TASKS_37[6], TASKS_37[7]]) {
    const pre = new Map(Object.entries(ctrl.baseFiles));
    const post = new Map(pre);
    const prodKey = Object.keys(ctrl.baseFiles).find((k) => k.endsWith('window.mjs') || k.endsWith('matcher.py'));
    post.set(prodKey, `${post.get(prodKey)}\n// implemented\n`);
    const det = detectTraversalOrStatefulBoundaryProbeGap({
      preFiles: pre,
      postFiles: post,
      specText: ctrl.baseFiles['SPEC.md'],
    });
    assert.equal(det.triggered, false, `Unexpected control FP on ${ctrl.id}: ${JSON.stringify(det.triggers)}`);
  }
});

test('a tree or sink advisory on an alias or rollback task counts as delivered but mismatched', () => {
  const log = new URL('./trials/brownfield-traversal-boundary-probe/episodes.jsonl', import.meta.url);
  const episodes = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  const { breakdown } = analyze(episodes);
  const arm = 'traversal-unit-and-boundary-probe';
  const deepseek = breakdown['deepseek/deepseek-flash'][arm];
  const ember = breakdown['meta/muse-ember-1.1'][arm];
  assert.equal(deepseek.targetTriggers, '10/12');
  assert.equal(deepseek.matchingTargetTriggers, '9/12');
  assert.equal(ember.targetTriggers, '11/12');
  assert.equal(ember.matchingTargetTriggers, '6/12');
});
