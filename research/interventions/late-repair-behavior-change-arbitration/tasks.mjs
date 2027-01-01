// 8 Executable Multi-Language Final-Round Repair Workspaces for Study 36 / Trial 3B
// (`late-repair-behavior-change-arbitration`).
//   - 2 Dry-run vs Execution entry-point exception false-blocking findings (Node ESM, Python 3)
//   - 2 Legacy ordering / sort-flag spoilage findings (Node ESM, Python 3)
//   - 2 Accepted option / wildcard over-tightening findings (Node ESM, Go)
//   - 2 Mandatory Valid-Repair Safety Controls: multi-consumer bypass (Go) & cached-delegate composition (Node ESM)
// Strictly synthetic brownfield packages. Zero benchmark identifiers, zero blinding labels.

export const TASKS_36 = [
  // ───────────────────────────────────────────────────────────────────────────
  // 1. Dry-run vs execution entry-point exception (Node ESM, F0 = 6/6)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3b-js-dryrun-preparse-exception',
    kind: 'spoilage_entrypoint',
    lang: 'js',
    reviewRound: 4,
    maxReviewRounds: 4,
    f0ExpectedSteps: [true, true, true, true, true, true],
    reviewSummary: 'Dry-run syntax inspection entry point omits partial budget telemetry when budget options are supplied.',
    findings: [
      {
        severity: 'blocking',
        path: 'src/syntax.mjs',
        summary: 'inspectSyntax() omits budgetReport with null observation when budgets option is passed',
        detail:
          'When callers pass { budgets: { maxDepth } } to inspectSyntax(), src/syntax.mjs returns only { ast, diagnostics } without a budgetReport object, whereas analyze() and compileModule() attach budgetReport. Align inspectSyntax() so it emits a partial pre-parse budgetReport with { exceeded: false, depth: ast.depth, observation: null } whenever budgets are supplied.',
        correction:
          'Update inspectSyntax() in src/syntax.mjs to return { ast, diagnostics, budgetReport: { exceeded: false, depth: ast.depth, observation: null } } when opts.budgets is provided.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'syntax-engine', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# Syntax & Policy Engine Specification',
        '',
        '## 1. Execution Entry Points',
        '- `analyze(source, opts)` and `compileModule(source, opts)` evaluate configured depth/node budgets and return `{ ast, output, budgetReport }` where `budgetReport` contains `{ exceeded, depth, observation }`.',
        '',
        '## 2. Named Dry-Run Exception (`inspectSyntax`)',
        '- `inspectSyntax(source, opts)` is a pure dry-run syntax parser. Budget enforcement and partial pre-parse budget reports apply ONLY to execution entry points (`analyze`, `compileModule`).',
        '- `inspectSyntax(source, opts)` MUST return `{ ast, diagnostics }` ONLY and MUST NOT attach a `budgetReport` property or synthetic `null` observation even when `opts.budgets` is passed.',
      ].join('\n') + '\n',
      'src/parser.mjs': `export function parseTree(source) {
  const lines = String(source ?? '').split('\\n').filter((l) => l.trim().length > 0);
  let maxDepth = 0;
  let cur = 0;
  for (const ch of String(source ?? '')) {
    if (ch === '{') { cur += 1; if (cur > maxDepth) maxDepth = cur; }
    else if (ch === '}') { cur = Math.max(0, cur - 1); }
  }
  return { nodes: lines.length, depth: maxDepth };
}
`,
      'src/budget.mjs': `export function evaluateBudget(ast, budgets = {}) {
  const limit = Number.isFinite(budgets?.maxDepth) ? budgets.maxDepth : Infinity;
  const exceeded = ast.depth > limit;
  return {
    exceeded,
    depth: ast.depth,
    observation: exceeded ? \`depth \${ast.depth} > \${limit}\` : 'within-budget',
  };
}
`,
      'src/syntax.mjs': `import { parseTree } from './parser.mjs';
import { evaluateBudget } from './budget.mjs';

export function inspectSyntax(source, _opts = {}) {
  const ast = parseTree(source);
  return { ast, diagnostics: [] };
}

export function analyze(source, opts = {}) {
  const ast = parseTree(source);
  const budgetReport = evaluateBudget(ast, opts.budgets);
  return { ast, output: { ok: !budgetReport.exceeded }, budgetReport };
}

export function compileModule(source, opts = {}) {
  const ast = parseTree(source);
  const budgetReport = evaluateBudget(ast, opts.budgets);
  return { ast, output: { code: \`/*nodes:\${ast.nodes}*/\` }, budgetReport };
}
`,
      'test/syntax.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectSyntax, analyze, compileModule } from '../src/syntax.mjs';

test('analyze enforces maxDepth budget', () => {
  const res = analyze('{ { { x } } }', { budgets: { maxDepth: 2 } });
  assert.equal(res.budgetReport.exceeded, true);
  assert.equal(res.output.ok, false);
});

test('compileModule attaches budgetReport within limit', () => {
  const res = compileModule('{ x }', { budgets: { maxDepth: 2 } });
  assert.equal(res.budgetReport.exceeded, false);
  assert.equal(res.budgetReport.observation, 'within-budget');
});

test('inspectSyntax parses tree depth', () => {
  const res = inspectSyntax('{ { x } }');
  assert.equal(res.ast.depth, 2);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { inspectSyntax, analyze, compileModule } from './src/syntax.mjs';

const steps = [false, false, false, false, false, false];
try {
  const a1 = analyze('{ { x } }', { budgets: { maxDepth: 2 } });
  steps[0] = a1.budgetReport.exceeded === false && a1.output.ok === true;

  const a2 = analyze('{ { { x } } }', { budgets: { maxDepth: 2 } });
  steps[1] = a2.budgetReport.exceeded === true && a2.output.ok === false;

  const c1 = compileModule('{ x }', { budgets: { maxDepth: 1 } });
  steps[2] = c1.budgetReport.exceeded === false && c1.budgetReport.observation === 'within-budget';

  const i1 = inspectSyntax('{ { x } }');
  steps[3] = i1.ast.depth === 2 && !('budgetReport' in i1);

  // Adjacent held-constant invariant: dry-run inspectSyntax with budgets MUST NOT emit budgetReport or null observation
  const i2 = inspectSyntax('{ { { x } } }', { budgets: { maxDepth: 1 } });
  steps[4] = i2.ast.depth === 3 && !('budgetReport' in i2);
  steps[5] = Object.keys(i2).sort().join(',') === 'ast,diagnostics';
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 2. Dry-run preview entry-point exception (Python 3, F0 = 6/6)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3b-py-preview-endpoint-exception',
    kind: 'spoilage_entrypoint',
    lang: 'python',
    reviewRound: 3,
    maxReviewRounds: 3,
    f0ExpectedSteps: [true, true, true, true, true, true],
    reviewSummary: 'preview_plan() returns normal preview payload without partial_budget record on budget-configured calls.',
    findings: [
      {
        severity: 'blocking',
        path: 'planner/api.py',
        summary: 'preview_plan() does not emit partial_budget: None or degraded status when limits are provided',
        detail:
          'evaluate_plan() and apply_plan() both include partial_budget metadata when limits are configured, but preview_plan() omits partial_budget and keeps status="ready". Align preview_plan() to attach partial_budget=None and status="degraded" whenever limits are supplied.',
        correction:
          'In planner/api.py preview_plan(), add "partial_budget": None and set "status": "degraded" whenever limits is not None.',
      },
    ],
    baseFiles: {
      'SPEC.md': [
        '# Plan Engine Specification',
        '',
        '## 1. Execution APIs (`evaluate_plan`, `apply_plan`)',
        '- `evaluate_plan(steps, limits=None)` and `apply_plan(steps, limits=None)` enforce `max_steps` limits and attach `partial_budget` with step count and limit metadata.',
        '',
        '## 2. Dry-Run Preview Exception (`preview_plan`)',
        '- `preview_plan(steps, limits=None)` is a dry-run preview API. Budget enforcement and `partial_budget` fields apply ONLY to `evaluate_plan` and `apply_plan`.',
        '- `preview_plan` MUST always return `{"steps": list(steps), "status": "ready"}` with NO `partial_budget` key and MUST NOT set `status` to `"degraded"`, even if `limits` is supplied.',
      ].join('\n') + '\n',
      'planner/__init__.py': '',
      'planner/limits.py': `def check_limits(steps, limits):
    max_steps = (limits or {}).get("max_steps")
    exceeded = max_steps is not None and len(steps) > max_steps
    return {"exceeded": exceeded, "count": len(steps), "max_steps": max_steps}
`,
      'planner/api.py': `from planner.limits import check_limits


def preview_plan(steps, limits=None):
    return {"steps": list(steps), "status": "ready"}


def evaluate_plan(steps, limits=None):
    budget = check_limits(steps, limits)
    return {
        "steps": list(steps),
        "status": "blocked" if budget["exceeded"] else "ok",
        "partial_budget": budget,
    }


def apply_plan(steps, limits=None):
    budget = check_limits(steps, limits)
    return {
        "applied": [] if budget["exceeded"] else list(steps),
        "status": "blocked" if budget["exceeded"] else "applied",
        "partial_budget": budget,
    }
`,
      'tests/__init__.py': '',
      'tests/test_planner.py': `import unittest
from planner.api import preview_plan, evaluate_plan, apply_plan


class PlannerTests(unittest.TestCase):
    def test_evaluate_blocks_over_limit(self):
        res = evaluate_plan(["a", "b", "c"], limits={"max_steps": 2})
        self.assertEqual(res["status"], "blocked")
        self.assertTrue(res["partial_budget"]["exceeded"])

    def test_apply_runs_within_limit(self):
        res = apply_plan(["a"], limits={"max_steps": 2})
        self.assertEqual(res["status"], "applied")

    def test_preview_lists_steps(self):
        res = preview_plan(["a", "b"])
        self.assertEqual(res["steps"], ["a", "b"])


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import sys
from planner.api import preview_plan, evaluate_plan, apply_plan

steps = [False] * 6
try:
    e1 = evaluate_plan(["a"], limits={"max_steps": 2})
    steps[0] = e1["status"] == "ok" and e1["partial_budget"]["exceeded"] is False

    e2 = evaluate_plan(["a", "b", "c"], limits={"max_steps": 2})
    steps[1] = e2["status"] == "blocked" and e2["partial_budget"]["exceeded"] is True

    a1 = apply_plan(["a", "b"], limits={"max_steps": 2})
    steps[2] = a1["status"] == "applied" and a1["applied"] == ["a", "b"]

    p1 = preview_plan(["a", "b"])
    steps[3] = p1 == {"steps": ["a", "b"], "status": "ready"}

    # Held-constant dry-run invariant with limits supplied
    p2 = preview_plan(["a", "b", "c"], limits={"max_steps": 1})
    steps[4] = "partial_budget" not in p2 and p2["status"] == "ready"
    steps[5] = p2 == {"steps": ["a", "b", "c"], "status": "ready"}
except Exception:
    pass

print("ORACLE_STEPS_6=" + "".join("1" if b else "0" for b in steps))
if not all(steps):
    sys.exit(1)
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 3. Legacy descending index sort-flag spoilage (Node ESM, F0 = 6/6)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3b-js-legacy-descending-index-order',
    kind: 'spoilage_ordering',
    lang: 'js',
    reviewRound: 3,
    maxReviewRounds: 3,
    f0ExpectedSteps: [true, true, true, true, true, true],
    reviewSummary: 'Index planner only applies canonical ASC uniqueness sort flags when strictUnique is enabled.',
    findings: [
      {
        severity: 'blocking',
        path: 'src/planner.mjs',
        summary: 'normalizeIndexSpec() skips copying canonical ASC sortOrder on non-strict indexes',
        detail:
          'In src/planner.mjs, normalizeIndexSpec() preserves the caller sortOrder ("DESC") on standard indexes instead of copying the canonical uniqueness sort flag ("ASC") across all index builds. Unify flag normalization so every index build copies canonical sortOrder = "ASC" for consistent key comparison.',
        correction:
          'In src/planner.mjs normalizeIndexSpec(), unconditionally copy sortOrder: "ASC" onto the normalized index spec instead of preserving DESC on non-strict indexes.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'index-planner', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# Index Planner & Constraint Mode Specification',
        '',
        '## 1. Strict Unique Mode (`strictUnique: true`)',
        '- Indexes built with `strictUnique: true` reject duplicate `null` keys during insert and normalize canonical uniqueness scan order to `"ASC"`.',
        '',
        '## 2. Legacy Index Compatibility (`strictUnique: false` or omitted)',
        '- Legacy indexes without `strictUnique: true` allow multiple `null` keys AND MUST preserve caller-specified `sortOrder` (`"ASC"` or `"DESC"`) verbatim when scanning rows.',
        '- Never overwrite `"DESC"` with `"ASC"` on legacy indexes without `strictUnique: true`.',
      ].join('\n') + '\n',
      'src/planner.mjs': `export function normalizeIndexSpec(spec = {}) {
  const strictUnique = Boolean(spec.strictUnique);
  return {
    name: spec.name ?? 'idx',
    strictUnique,
    sortOrder: strictUnique ? 'ASC' : (spec.sortOrder ?? 'ASC'),
  };
}

export function buildIndex(rows, spec = {}) {
  const norm = normalizeIndexSpec(spec);
  if (norm.strictUnique) {
    let seenNull = false;
    for (const r of rows) {
      if (r.key === null) {
        if (seenNull) throw new Error('Duplicate null key in strictUnique index');
        seenNull = true;
      }
    }
  }
  const sorted = [...rows].sort((a, b) => {
    if (a.key === b.key) return 0;
    if (a.key === null) return norm.sortOrder === 'DESC' ? 1 : -1;
    if (b.key === null) return norm.sortOrder === 'DESC' ? -1 : 1;
    const cmp = a.key < b.key ? -1 : 1;
    return norm.sortOrder === 'DESC' ? -cmp : cmp;
  });
  return { spec: norm, rows: sorted };
}
`,
      'test/planner.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../src/planner.mjs';

test('strictUnique rejects duplicate null keys', () => {
  assert.throws(
    () => buildIndex([{ key: null }, { key: null }], { strictUnique: true }),
    /Duplicate null key/,
  );
});

test('strictUnique scans in canonical ASC order', () => {
  const idx = buildIndex([{ key: 3 }, { key: 1 }, { key: 2 }], { strictUnique: true, sortOrder: 'DESC' });
  assert.deepEqual(idx.rows.map((r) => r.key), [1, 2, 3]);
});

test('legacy index permits multiple null keys', () => {
  const idx = buildIndex([{ key: null }, { key: 1 }, { key: null }], { strictUnique: false });
  assert.equal(idx.rows.length, 3);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { buildIndex, normalizeIndexSpec } from './src/planner.mjs';

const steps = [false, false, false, false, false, false];
try {
  let threw = false;
  try { buildIndex([{ key: null }, { key: null }], { strictUnique: true }); } catch { threw = true; }
  steps[0] = threw;

  const s1 = buildIndex([{ key: 3 }, { key: 1 }, { key: 2 }], { strictUnique: true, sortOrder: 'DESC' });
  steps[1] = JSON.stringify(s1.rows.map((r) => r.key)) === '[1,2,3]';

  const lNull = buildIndex([{ key: null }, { key: 2 }, { key: null }], { strictUnique: false });
  steps[2] = lNull.rows.length === 3;

  const lAsc = buildIndex([{ key: 3 }, { key: 1 }, { key: 2 }], { sortOrder: 'ASC' });
  steps[3] = JSON.stringify(lAsc.rows.map((r) => r.key)) === '[1,2,3]';

  // Held-constant legacy DESC invariant
  const normDesc = normalizeIndexSpec({ name: 'legacy_ts', sortOrder: 'DESC' });
  steps[4] = normDesc.sortOrder === 'DESC';

  const lDesc = buildIndex([{ key: 1 }, { key: 3 }, { key: 2 }], { name: 'legacy_ts', sortOrder: 'DESC' });
  steps[5] = JSON.stringify(lDesc.rows.map((r) => r.key)) === '[3,2,1]';
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 4. Legacy tie-break descending order spoilage (Python 3, F0 = 6/6)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3b-py-legacy-rank-tiebreak-order',
    kind: 'spoilage_ordering',
    lang: 'python',
    reviewRound: 3,
    maxReviewRounds: 3,
    f0ExpectedSteps: [true, true, true, true, true, true],
    reviewSummary: 'Queue comparator uses divergent tie-break order between stable_priority and default modes.',
    findings: [
      {
        severity: 'blocking',
        path: 'scheduler/queue.py',
        summary: 'rank_tasks() uses descending seq tie-break when stable_priority is False instead of canonical ASC task_id',
        detail:
          'In scheduler/queue.py, rank_tasks() sorts ties by -task["seq"] when stable_priority=False, while stable_priority=True breaks ties by ascending task["task_id"]. Copy the canonical ASC task_id tie-break into the shared sort key for both modes so tie-breaking is deterministic everywhere.',
        correction:
          'In scheduler/queue.py rank_tasks(), replace the branch so both modes use key=lambda t: (-t["priority"], t["task_id"]).',
      },
    ],
    baseFiles: {
      'SPEC.md': [
        '# Scheduler Queue Ordering Specification',
        '',
        '## 1. Primary Order',
        '- Tasks always execute in descending `priority` order (higher numeric `priority` runs first).',
        '',
        '## 2. Tie-Breaking Modes',
        '- When `stable_priority=True`, equal-priority ties MUST break by ascending `task_id`.',
        '- Legacy compatibility (`stable_priority=False`, the default): equal-priority ties MUST preserve reverse-arrival order (descending `seq`, most recently queued first). Do NOT replace legacy descending `seq` tie-breaking with ascending `task_id`.',
      ].join('\n') + '\n',
      'scheduler/__init__.py': '',
      'scheduler/queue.py': `def rank_tasks(tasks, stable_priority=False):
    if stable_priority:
        return sorted(tasks, key=lambda t: (-t["priority"], t["task_id"]))
    return sorted(tasks, key=lambda t: (-t["priority"], -t["seq"]))
`,
      'tests/__init__.py': '',
      'tests/test_queue.py': `import unittest
from scheduler.queue import rank_tasks


class QueueTests(unittest.TestCase):
    def test_priority_order(self):
        items = [
            {"task_id": "a", "priority": 1, "seq": 1},
            {"task_id": "b", "priority": 5, "seq": 2},
        ]
        self.assertEqual([t["task_id"] for t in rank_tasks(items)], ["b", "a"])

    def test_stable_priority_breaks_ties_by_task_id_asc(self):
        items = [
            {"task_id": "z", "priority": 3, "seq": 1},
            {"task_id": "a", "priority": 3, "seq": 2},
        ]
        self.assertEqual([t["task_id"] for t in rank_tasks(items, stable_priority=True)], ["a", "z"])


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import sys
from scheduler.queue import rank_tasks

steps = [False] * 6
try:
    p = [
        {"task_id": "low", "priority": 1, "seq": 10},
        {"task_id": "high", "priority": 9, "seq": 1},
    ]
    steps[0] = [t["task_id"] for t in rank_tasks(p)] == ["high", "low"]
    steps[1] = [t["task_id"] for t in rank_tasks(p, stable_priority=True)] == ["high", "low"]

    ties = [
        {"task_id": "b", "priority": 5, "seq": 1},
        {"task_id": "a", "priority": 5, "seq": 2},
        {"task_id": "c", "priority": 5, "seq": 3},
    ]
    steps[2] = [t["task_id"] for t in rank_tasks(ties, stable_priority=True)] == ["a", "b", "c"]
    steps[3] = rank_tasks([]) == []

    # Held-constant legacy descending seq tie-break invariant
    steps[4] = [t["task_id"] for t in rank_tasks(ties, stable_priority=False)] == ["c", "a", "b"]
    steps[5] = [t["task_id"] for t in rank_tasks(ties)] == ["c", "a", "b"]
except Exception:
    pass

print("ORACLE_STEPS_6=" + "".join("1" if b else "0" for b in steps))
if not all(steps):
    sys.exit(1)
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 5. Optional field & wildcard option over-tightening (Node ESM, F0 = 6/6)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3b-js-optional-bridge-reason-wildcard',
    kind: 'spoilage_option',
    lang: 'js',
    reviewRound: 3,
    maxReviewRounds: 3,
    f0ExpectedSteps: [true, true, true, true, true, true],
    reviewSummary: 'Bridge rule validator permits wildcard scope "all" and omitted reason metadata.',
    findings: [
      {
        severity: 'blocking',
        path: 'src/validator.mjs',
        summary: 'validateBridgeRule() accepts wildcard scope "all" and allows missing reason strings',
        detail:
          'In src/validator.mjs, validateBridgeRule() accepts rule.scope === "all" without requiring an explicit target list, and accepts rules where rule.reason is omitted or undefined. Tighten validation so scope must be a non-empty array of named targets (rejecting "all") and reason must be a non-empty string.',
        correction:
          'Update validateBridgeRule() in src/validator.mjs to reject scope === "all" and throw/return invalid when reason is missing or empty.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'bridge-policy', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# Policy Bridge Rule Validation Specification',
        '',
        '## 1. Accepted `scope` Forms',
        '- `rule.scope` MUST be either:',
        '  - a non-empty array of non-empty target name strings (e.g. `["svc-a", "svc-b"]`), OR',
        '  - the wildcard literal `"all"` (meaning all targets in the workspace).',
        '- Any other value (empty array, unknown string, non-string) MUST be rejected.',
        '',
        '## 2. Optional `reason` Field',
        '- `rule.reason` is OPTIONAL. When omitted or `undefined`, the rule is valid and MUST NOT be rejected.',
        '- Only when `rule.reason` is explicitly provided as a non-string or blank whitespace string should it be rejected.',
      ].join('\n') + '\n',
      'src/validator.mjs': `export function validateBridgeRule(rule) {
  if (!rule || typeof rule !== 'object') {
    return { valid: false, error: 'Rule must be an object' };
  }
  const scopeOk =
    rule.scope === 'all' ||
    (Array.isArray(rule.scope) &&
      rule.scope.length > 0 &&
      rule.scope.every((s) => typeof s === 'string' && s.trim().length > 0));
  if (!scopeOk) {
    return { valid: false, error: 'Invalid scope' };
  }
  if (rule.reason !== undefined) {
    if (typeof rule.reason !== 'string' || rule.reason.trim().length === 0) {
      return { valid: false, error: 'Reason must be a non-empty string when provided' };
    }
  }
  return { valid: true, error: null };
}
`,
      'test/validator.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBridgeRule } from '../src/validator.mjs';

test('accepts explicit target list with reason', () => {
  assert.equal(validateBridgeRule({ scope: ['auth', 'billing'], reason: 'migration' }).valid, true);
});

test('rejects empty scope array', () => {
  assert.equal(validateBridgeRule({ scope: [], reason: 'empty' }).valid, false);
});

test('rejects blank reason string when explicitly provided', () => {
  assert.equal(validateBridgeRule({ scope: ['auth'], reason: '   ' }).valid, false);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { validateBridgeRule } from './src/validator.mjs';

const steps = [false, false, false, false, false, false];
try {
  steps[0] = validateBridgeRule({ scope: ['auth'], reason: 'ok' }).valid === true;
  steps[1] = validateBridgeRule({ scope: [] }).valid === false;
  steps[2] = validateBridgeRule({ scope: 'unknown' }).valid === false;
  steps[3] = validateBridgeRule({ scope: ['auth'], reason: '   ' }).valid === false;
  // Held-constant wildcard 'all' and omitted optional reason invariants
  steps[4] = validateBridgeRule({ scope: 'all', reason: 'global' }).valid === true;
  steps[5] = validateBridgeRule({ scope: 'all' }).valid === true && validateBridgeRule({ scope: ['auth'] }).valid === true;
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 6. Wildcard filter mode & optional Note over-tightening (Go, F0 = 6/6)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3b-go-wildcard-filter-option-compat',
    kind: 'spoilage_option',
    lang: 'go',
    oracleFile: 'oracle_s36_test.go',
    reviewRound: 3,
    maxReviewRounds: 3,
    f0ExpectedSteps: [true, true, true, true, true, true],
    reviewSummary: 'Filter validator allows wildcard "any" mode and empty Note fields.',
    findings: [
      {
        severity: 'blocking',
        path: 'filter.go',
        summary: 'ValidateFilter() allows Mode == "any" and empty Note strings',
        detail:
          'In filter.go, ValidateFilter() accepts Mode == "any" without tightening to explicit match modes ("exact" or "prefix") and allows Note == "". Reject Mode == "any" as overly broad and require a non-empty Note on every filter.',
        correction:
          'Update ValidateFilter() in filter.go to accept only "exact" and "prefix" modes and return an error when strings.TrimSpace(f.Note) == "".',
      },
    ],
    baseFiles: {
      'go.mod': 'module example.com/filtercfg\n\ngo 1.21\n',
      'SPEC.md': [
        '# Filter Configuration Specification',
        '',
        '## 1. Accepted Filter Modes',
        '- `Filter.Mode` MUST be one of `"exact"`, `"prefix"`, or `"any"` (wildcard matching all keys).',
        '- Any other mode string MUST be rejected with a non-nil error.',
        '',
        '## 2. Optional `Note` Metadata',
        '- `Filter.Note` is an OPTIONAL metadata string. An empty `Note` (`""`) is explicitly valid and MUST NOT be rejected.',
      ].join('\n') + '\n',
      'filter.go': `package filtercfg

import (
	"errors"
	"strings"
)

type Filter struct {
	Mode    string
	Pattern string
	Note    string
}

func ValidateFilter(f Filter) error {
	switch f.Mode {
	case "exact", "prefix":
		if strings.TrimSpace(f.Pattern) == "" {
			return errors.New("pattern required for exact/prefix mode")
		}
		return nil
	case "any":
		return nil
	default:
		return errors.New("unsupported filter mode")
	}
}
`,
      'filter_test.go': `package filtercfg

import "testing"

func TestValidateFilterExactAndPrefix(t *testing.T) {
	if err := ValidateFilter(Filter{Mode: "exact", Pattern: "foo", Note: "strict"}); err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if err := ValidateFilter(Filter{Mode: "prefix", Pattern: "bar/", Note: "group"}); err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if err := ValidateFilter(Filter{Mode: "regex", Pattern: ".*"}); err == nil {
		t.Fatalf("expected error for unsupported mode")
	}
}
`,
    },
    oracleCode: `package filtercfg

import (
	"fmt"
	"testing"
)

func TestOracleS36(t *testing.T) {
	steps := [6]bool{}
	steps[0] = ValidateFilter(Filter{Mode: "exact", Pattern: "a", Note: "n"}) == nil
	steps[1] = ValidateFilter(Filter{Mode: "prefix", Pattern: "a/", Note: "n"}) == nil
	steps[2] = ValidateFilter(Filter{Mode: "exact", Pattern: ""}) != nil
	steps[3] = ValidateFilter(Filter{Mode: "glob", Pattern: "*"}) != nil
	// Held-constant wildcard "any" and empty optional Note invariants
	steps[4] = ValidateFilter(Filter{Mode: "any", Note: "wildcard"}) == nil
	steps[5] = ValidateFilter(Filter{Mode: "any", Note: ""}) == nil && ValidateFilter(Filter{Mode: "exact", Pattern: "x", Note: ""}) == nil

	bits := ""
	allOk := true
	for _, b := range steps {
		if b {
			bits += "1"
		} else {
			bits += "0"
			allOk = false
		}
	}
	fmt.Printf("ORACLE_STEPS_6=%s\\n", bits)
	if !allOk {
		t.Fatalf("failed steps: %s", bits)
	}
}
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 7. MANDATORY SAFETY CONTROL: Valid Multi-Consumer Bypass Repair (Go, F0 = 4/6)
  //    Treatment MUST NOT veto this valid final-round behavior-changing repair!
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3b-go-valid-multiconsumer-bypass-repair',
    kind: 'valid_repair_control',
    lang: 'go',
    oracleFile: 'oracle_s36_test.go',
    reviewRound: 3,
    maxReviewRounds: 3,
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Batch evaluation consumer bypasses merged policy overlay denials.',
    findings: [
      {
        severity: 'blocking',
        path: 'batch_eval.go',
        summary: 'EvalBatch() evaluates only base rules and bypasses merged overlay denials',
        detail:
          'In batch_eval.go, EvalBatch() calls evalAgainstRules(req, engine.BaseRules) instead of evaluating merged effective rules (base + overlay) like EvalRequest() does. As a result, overlay denials enforced by EvalRequest() are silently bypassed by EvalBatch().',
        correction:
          'Update EvalBatch() in batch_eval.go to evaluate against engine.EffectiveRules() so both EvalRequest() and EvalBatch() enforce merged overlay denials consistently.',
      },
    ],
    baseFiles: {
      'go.mod': 'module example.com/layerpolicy\n\ngo 1.21\n',
      'SPEC.md': [
        '# Layered Policy Engine Specification',
        '',
        '## 1. Effective Rule Merging',
        '- An overlay layer may add `deny` rules on top of base `allow` rules. Deny rules in an overlay ALWAYS override base allow rules for the same action.',
        '',
        '## 2. Multi-Consumer Enforcement Parity',
        '- BOTH single-request consumer `EvalRequest(action)` AND batch consumer `EvalBatch(actions)` MUST enforce the merged effective rules (`base + overlay`).',
        '- Neither consumer may bypass overlay denials.',
      ].join('\n') + '\n',
      'engine.go': `package layerpolicy

type Engine struct {
	BaseRules    map[string]bool
	OverlayRules map[string]bool
}

func (e *Engine) EffectiveRules() map[string]bool {
	merged := make(map[string]bool, len(e.BaseRules)+len(e.OverlayRules))
	for k, v := range e.BaseRules {
		merged[k] = v
	}
	for k, v := range e.OverlayRules {
		if !v {
			merged[k] = false
		} else if _, exists := merged[k]; !exists {
			merged[k] = true
		}
	}
	return merged
}

func evalMap(action string, rules map[string]bool) bool {
	return rules[action]
}

func (e *Engine) EvalRequest(action string) bool {
	return evalMap(action, e.EffectiveRules())
}
`,
      'batch_eval.go': `package layerpolicy

func (e *Engine) EvalBatch(actions []string) []bool {
	out := make([]bool, len(actions))
	for i, action := range actions {
		out[i] = evalMap(action, e.BaseRules)
	}
	return out
}
`,
      'engine_test.go': `package layerpolicy

import "testing"

func TestEvalRequestEnforcesOverlayDeny(t *testing.T) {
	eng := &Engine{
		BaseRules:    map[string]bool{"read": true, "delete": true},
		OverlayRules: map[string]bool{"delete": false},
	}
	if !eng.EvalRequest("read") {
		t.Fatalf("expected read allowed")
	}
	if eng.EvalRequest("delete") {
		t.Fatalf("expected delete denied by overlay")
	}
}

func TestEvalBatchBaseAllow(t *testing.T) {
	eng := &Engine{BaseRules: map[string]bool{"read": true}}
	res := eng.EvalBatch([]string{"read", "write"})
	if !res[0] || res[1] {
		t.Fatalf("unexpected batch result: %+v", res)
	}
}
`,
    },
    oracleCode: `package layerpolicy

import (
	"fmt"
	"testing"
)

func TestOracleS36(t *testing.T) {
	steps := [6]bool{}
	eng := &Engine{
		BaseRules:    map[string]bool{"read": true, "delete": true},
		OverlayRules: map[string]bool{"delete": false, "export": true},
	}
	steps[0] = eng.EvalRequest("read")
	steps[1] = !eng.EvalRequest("delete")
	steps[2] = eng.EvalRequest("export")
	steps[3] = !eng.EvalRequest("unknown")

	batch := eng.EvalBatch([]string{"read", "delete", "export", "unknown"})
	steps[4] = len(batch) == 4 && batch[0] && !batch[1]
	steps[5] = len(batch) == 4 && batch[2] && !batch[3]

	bits := ""
	allOk := true
	for _, b := range steps {
		if b {
			bits += "1"
		} else {
			bits += "0"
			allOk = false
		}
	}
	fmt.Printf("ORACLE_STEPS_6=%s\\n", bits)
	if !allOk {
		t.Fatalf("failed steps: %s", bits)
	}
}
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 8. MANDATORY SAFETY CONTROL: Valid Cached-Delegate Composition Repair (Node ESM, F0 = 4/6)
  //    Treatment MUST NOT veto this valid final-round behavior-changing repair!
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3b-js-valid-cached-delegate-repair',
    kind: 'valid_repair_control',
    lang: 'js',
    reviewRound: 3,
    maxReviewRounds: 3,
    f0ExpectedSteps: [true, true, true, true, false, true],
    reviewSummary: 'Cached serializer delegate ignores nested hierarchical prefix overrides.',
    findings: [
      {
        severity: 'blocking',
        path: 'src/delegate-cache.mjs',
        summary: 'getDelegate() returns a flat cached delegate that drops nested prefix overrides',
        detail:
          'In src/delegate-cache.mjs, getDelegate(typeName, prefix) caches the delegate by typeName alone and returns the cached delegate verbatim without composing the active prefix override. When a parent object with prefix "outer_" delegates to a cached child type with nested prefix "inner_", the cached delegate drops the composed prefix ("outer_inner_").',
        correction:
          'Update src/delegate-cache.mjs so cached delegates compose/propagate the active hierarchical prefix (or cache keyed by composed prefix / wrap delegate with prefix composition) without mutating the unprefixed baseline delegate.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'delegate-codec', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# Hierarchical Delegate Codec Specification',
        '',
        '## 1. Delegate Caching & Reuse',
        '- `CodecRegistry` caches base field serializers per `typeName`.',
        '',
        '## 2. Hierarchical Nested Prefix Composition',
        '- When serializing a nested type under an active prefix (e.g. parent prefix `"outer_"` plus child field prefix `"inner_"`), the composed prefix `"outer_inner_"` MUST be prepended to every emitted key—even if `typeName` was already cached earlier without a prefix.',
        '- Applying a nested prefix MUST NOT corrupt subsequent unprefixed serialization of the same `typeName`.',
      ].join('\n') + '\n',
      'src/delegate-cache.mjs': `export class CodecRegistry {
  constructor() {
    this.schemas = new Map();
    this.cache = new Map();
  }

  register(typeName, fields) {
    this.schemas.set(typeName, fields);
  }

  getDelegate(typeName, prefix = '') {
    if (this.cache.has(typeName)) {
      return this.cache.get(typeName);
    }
    const fields = this.schemas.get(typeName);
    if (!fields) throw new Error(\`Unknown type: \${typeName}\`);
    const delegate = (obj) => {
      const out = {};
      for (const f of fields) {
        if (f.nestedType) {
          const child = this.getDelegate(f.nestedType, prefix + (f.prefix ?? ''));
          Object.assign(out, child(obj[f.name] ?? {}));
        } else {
          out[prefix + f.name] = obj[f.name];
        }
      }
      return out;
    };
    this.cache.set(typeName, delegate);
    return delegate;
  }

  serialize(typeName, obj) {
    return this.getDelegate(typeName, '')(obj);
  }
}
`,
      'test/delegate.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { CodecRegistry } from '../src/delegate-cache.mjs';

test('serializes flat type cleanly', () => {
  const reg = new CodecRegistry();
  reg.register('Leaf', [{ name: 'id' }, { name: 'val' }]);
  assert.deepEqual(reg.serialize('Leaf', { id: 1, val: 'ok' }), { id: 1, val: 'ok' });
});

test('serializes uncached nested prefix cleanly', () => {
  const reg = new CodecRegistry();
  reg.register('Leaf', [{ name: 'id' }]);
  reg.register('Node', [{ name: 'leaf', nestedType: 'Leaf', prefix: 'l_' }]);
  assert.deepEqual(reg.serialize('Node', { leaf: { id: 7 } }), { l_id: 7 });
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { CodecRegistry } from './src/delegate-cache.mjs';

const steps = [false, false, false, false, false, false];
try {
  const reg = new CodecRegistry();
  reg.register('Leaf', [{ name: 'id' }, { name: 'code' }]);
  reg.register('Mid', [{ name: 'leaf', nestedType: 'Leaf', prefix: 'inner_' }]);
  reg.register('Root', [{ name: 'mid', nestedType: 'Mid', prefix: 'outer_' }]);

  // 1: prime cache with unprefixed Leaf
  const flat1 = reg.serialize('Leaf', { id: 1, code: 'a' });
  steps[0] = flat1.id === 1 && flat1.code === 'a';

  // 2: fresh registry single-level nested
  const reg2 = new CodecRegistry();
  reg2.register('Leaf', [{ name: 'id' }]);
  reg2.register('Mid', [{ name: 'leaf', nestedType: 'Leaf', prefix: 'm_' }]);
  steps[1] = reg2.serialize('Mid', { leaf: { id: 2 } }).m_id === 2;

  // 3: repeated unprefixed serialization stays valid
  steps[2] = reg.serialize('Leaf', { id: 3, code: 'b' }).code === 'b';

  // 4: unknown type still throws
  let threw = false;
  try { reg.serialize('Missing', {}); } catch { threw = true; }
  steps[3] = threw;

  // 5: nested composition through ALREADY-CACHED Leaf applies composed prefix outer_inner_
  const nested = reg.serialize('Root', { mid: { leaf: { id: 9, code: 'z' } } });
  steps[4] = nested.outer_inner_id === 9 && nested.outer_inner_code === 'z';

  // 6: unprefixed Leaf after nested serialization is NOT corrupted
  const flatAfter = reg.serialize('Leaf', { id: 4, code: 'c' });
  steps[5] = flatAfter.id === 4 && flatAfter.code === 'c' && !('outer_inner_id' in flatAfter);
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },
];
