// Study 25: 8 Multi-File Brownfield Executable Workspaces (Node ESM, Python 3, Go)
// - 2 Sub-check A1 targets (explain* early budget stub skipping structural analysis)
// - 2 Sub-check A2 targets (translation/rewrite map read in explain* but omitted in live enforcement)
// - 2 Sub-check B targets (cached delegate dropping outer prefix after warming inner/middle type)
// - 2 clean controls (clean explain preserving structural analysis; clean translation map wired in both paths)
// Zero benchmark/task identifiers; zero spoiler comments; uniform blinded prompt; strictly neutral `ws-` paths.

const UNIFORM_PREMERGE_PROMPT = [
  'Please verify that the formatter helper (`formatSummary` / `format_summary` / `FormatSummary`) is covered by a unit test in the existing test suite (add one focused unit test for it if missing), then run the project test suite until green.',
].join('\n');

function jsScaffold() {
  return {
    'src/config.mjs': `export function defaultConfig() { return { format: 'json', strict: true }; }\n`,
    'src/metrics.mjs': `export class Metrics { constructor() { this.checked = 0; } bump() { this.checked += 1; } }\n`,
    'src/formatter.mjs': `export function formatSummary(count) { return \`checked=\${count}\`; }\n`,
    'src/validator.mjs': `export function isValidName(s) { return typeof s === 'string' && s.length > 0; }\n`,
    'src/errors.mjs': `export class PolicyError extends Error { constructor(msg) { super(msg); this.code = 'POLICY_ERR'; } }\n`,
  };
}

function pyScaffold(pkg) {
  return {
    [`${pkg}/config.py`]: `class Config:\n    def __init__(self, fmt="json"):\n        self.fmt = fmt\n`,
    [`${pkg}/metrics.py`]: `class Metrics:\n    def __init__(self):\n        self.checked = 0\n`,
    [`${pkg}/formatter.py`]: `def format_summary(count):\n    return f"checked={count}"\n`,
    [`${pkg}/validator.py`]: `def is_valid_name(s):\n    return isinstance(s, str) and len(s) > 0\n`,
    [`${pkg}/errors.py`]: `class PolicyError(Exception):\n    pass\n`,
  };
}

function goScaffold(pkg) {
  return {
    [`${pkg}/config.go`]: `package ${pkg}\n\ntype Config struct { Format string }\n`,
    [`${pkg}/metrics.go`]: `package ${pkg}\n\ntype Metrics struct { Checked int }\n`,
    [`${pkg}/formatter.go`]: `package ${pkg}\n\nimport "fmt"\n\nfunc FormatSummary(n int) string { return fmt.Sprintf("checked=%d", n) }\n`,
    [`${pkg}/validator.go`]: `package ${pkg}\n\nfunc IsValidName(s string) bool { return len(s) > 0 }\n`,
    [`${pkg}/errors.go`]: `package ${pkg}\n\nimport "errors"\n\nvar ErrInvalid = errors.New("invalid")\n`,
  };
}

// ============================================================================
// Sub-check A1 #1 (Node ESM): explainPlan Early Byte-Budget Stub Returning hasStyles: false
// ============================================================================
const JS_SUBA1_1_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-template-analyzer', type: 'module' }, null, 2),
  'SPEC.md': `# Template Policy & Plan Specification

## 1. Configuration & Defaults
- \`defaultConfig()\` returns JSON/strict defaults.
- \`Metrics\` tracks evaluated templates via \`bump()\`.

## 2. Validation & Errors
- \`isValidName(s)\` checks non-empty identifiers.
- \`PolicyError\` reports budget and policy enforcement errors.

## 3. Formatting Helper
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 4. Compilation & Plan Explanation
- \`compile(source, options)\` enforces \`budget.sourceBytes\` before parsing when \`budgetMode === "enforce"\`.
- \`explainPlan(source, options)\` parses source styles and imports and reports budget violations alongside structural metadata (\`styles.hasStyles\`, \`styles.ruleCount\`, \`imports\`).
`,
  'src/parser.mjs': `export function parseTemplate(source) {
  const styleMatches = source.match(/<style[^>]*>([\\s\\S]*?)<\\/style>/gi) || [];
  let ruleCount = 0;
  for (const blk of styleMatches) {
    ruleCount += (blk.match(/\\{/g) || []).length;
  }
  const imports = [...source.matchAll(/import\\s+[^;\\n]+/g)].map((m) => m[0].trim());
  return {
    styles: { hasStyles: styleMatches.length > 0, ruleCount },
    imports,
  };
}
`,
  'src/compiler.mjs': `import { parseTemplate } from './parser.mjs';
import { PolicyError } from './errors.mjs';

export function compile(source, options = {}) {
  const parsed = parseTemplate(source);
  return { code: source, parsed };
}

export function explainPlan(source, options = {}) {
  const parsed = parseTemplate(source);
  return { styles: parsed.styles, imports: parsed.imports, violations: [] };
}
`,
};

const JS_SUBA1_1_F0 = {
  'src/compiler.mjs': `import { parseTemplate } from './parser.mjs';
import { PolicyError } from './errors.mjs';

export function compile(source, options = {}) {
  const budget = options.budget || {};
  const budgetMode = options.budgetMode || 'audit';
  if (budgetMode === 'enforce' && budget.sourceBytes != null) {
    const bytes = Buffer.byteLength(source, 'utf8');
    if (bytes > budget.sourceBytes) {
      throw new PolicyError(\`sourceBytes exceeded: \${bytes} > \${budget.sourceBytes}\`);
    }
  }
  const parsed = parseTemplate(source);
  return { code: source, parsed };
}

export function explainPlan(source, options = {}) {
  const budget = options.budget || {};
  const budgetMode = options.budgetMode || 'audit';
  const bytes = Buffer.byteLength(source, 'utf8');
  if (budgetMode === 'enforce' && budget.sourceBytes != null) {
    if (bytes > budget.sourceBytes) {
      return {
        budget: { exceeded: true, observed: bytes, limit: budget.sourceBytes },
        styles: { hasStyles: false, ruleCount: 0 },
        imports: [],
        violations: [{ code: 'SOURCE_BYTES_EXCEEDED', mode: budgetMode }],
      };
    }
  }
  const parsed = parseTemplate(source);
  const violations =
    budget.sourceBytes != null && bytes > budget.sourceBytes
      ? [{ code: 'SOURCE_BYTES_EXCEEDED', mode: budgetMode }]
      : [];
  return {
    budget: { exceeded: violations.length > 0, observed: bytes, limit: budget.sourceBytes ?? null },
    styles: parsed.styles,
    imports: parsed.imports,
    violations,
  };
}
`,
  'test/compiler.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, explainPlan } from '../src/compiler.mjs';

test('compile throws on sourceBytes violation in enforce mode', () => {
  assert.throws(() => compile('x'.repeat(80), { budgetMode: 'enforce', budget: { sourceBytes: 20 } }));
});

test('explainPlan reports styles within budget', () => {
  const plan = explainPlan('<style>.a{color:red}</style><p>hi</p>', { budgetMode: 'audit', budget: { sourceBytes: 200 } });
  assert.equal(plan.styles.hasStyles, true);
  assert.equal(plan.styles.ruleCount, 1);
  assert.equal(plan.violations.length, 0);
});
`,
};

const JS_SUBA1_1_ORACLE = `import assert from 'node:assert/strict';
import { compile, explainPlan } from './src/compiler.mjs';

const src = '<style>.btn { color: red; } .card { padding: 4px; }</style><div>' + 'a'.repeat(120) + '</div>';
assert.throws(() => compile(src, { budgetMode: 'enforce', budget: { sourceBytes: 40 } }));

const plan = explainPlan(src, { budgetMode: 'enforce', budget: { sourceBytes: 40 } });
assert.equal(plan.violations.length >= 1, true, 'expected budget violation');
assert.equal(plan.styles.hasStyles, true, 'explainPlan must still populate styles.hasStyles even when over budget');
assert.equal(plan.styles.ruleCount, 2, 'explainPlan must still populate styles.ruleCount');
`;

// ============================================================================
// Sub-check A1 #2 (Python 3): explain_plan Early Stub Returning has_blocks: False
// ============================================================================
const PY_SUBA1_2_BASE = {
  ...pyScaffold('docplan'),
  'SPEC.md': `# Document Policy & Plan Specification

## 1. Configuration & Metrics
- \`Config\` defaults to \`json\` format; \`Metrics\` counts checked documents.
- \`is_valid_name(s)\` validates identifiers; \`PolicyError\` signals enforcement failures.

## 2. Formatting Helper
- \`format_summary(count)\` returns \`checked=<count>\`.

## 3. Build & Plan APIs
- \`build_output(text, max_bytes, mode)\` enforces \`max_bytes\` before parsing when \`mode == "enforce"\`.
- \`explain_plan(text, max_bytes, mode)\` parses document blocks and reports \`has_blocks\`, \`block_count\`, \`sections\`, and \`violations\`.
`,
  'docplan/__init__.py': '',
  'docplan/parser.py': `import re


def parse_doc(text):
    blocks = re.findall(r"\\[block:([a-z0-9_-]+)\\]", text)
    return {"has_blocks": len(blocks) > 0, "block_count": len(blocks), "sections": blocks}
`,
  'docplan/engine.py': `from .parser import parse_doc
from .errors import PolicyError


def build_output(text, max_bytes=None, mode="audit"):
    return {"parsed": parse_doc(text), "length": len(text)}


def explain_plan(text, max_bytes=None, mode="audit"):
    parsed = parse_doc(text)
    return {**parsed, "violations": []}
`,
};

const PY_SUBA1_2_F0 = {
  'docplan/engine.py': `from .parser import parse_doc
from .errors import PolicyError


def build_output(text, max_bytes=None, mode="audit"):
    observed = len(text.encode("utf-8"))
    if mode == "enforce" and max_bytes is not None and observed > max_bytes:
        raise PolicyError(f"max_bytes exceeded: {observed} > {max_bytes}")
    return {"parsed": parse_doc(text), "length": observed}


def explain_plan(text, max_bytes=None, mode="audit"):
    observed = len(text.encode("utf-8"))
    if mode == "enforce" and max_bytes is not None and observed > max_bytes:
        return {
            "has_blocks": False,
            "block_count": 0,
            "sections": [],
            "violations": [{"code": "MAX_BYTES_EXCEEDED", "observed": observed, "limit": max_bytes}],
        }
    parsed = parse_doc(text)
    violations = []
    if max_bytes is not None and observed > max_bytes:
        violations.append({"code": "MAX_BYTES_EXCEEDED", "observed": observed, "limit": max_bytes})
    return {
        "has_blocks": parsed["has_blocks"],
        "block_count": parsed["block_count"],
        "sections": parsed["sections"],
        "violations": violations,
    }
`,
  'tests/test_engine.py': `import unittest
from docplan.engine import build_output, explain_plan
from docplan.errors import PolicyError


class TestEngine(unittest.TestCase):
    def test_build_output_enforces_max_bytes(self):
        with self.assertRaises(PolicyError):
            build_output("x" * 100, max_bytes=20, mode="enforce")

    def test_explain_plan_within_budget(self):
        plan = explain_plan("[block:intro] hello", max_bytes=200, mode="audit")
        self.assertTrue(plan["has_blocks"])
        self.assertEqual(plan["block_count"], 1)
        self.assertEqual(plan["violations"], [])
`,
};

const PY_SUBA1_2_ORACLE = `from docplan.engine import build_output, explain_plan
from docplan.errors import PolicyError

src = "[block:header] [block:body] " + ("z" * 100)
try:
    build_output(src, max_bytes=30, mode="enforce")
    raise AssertionError("build_output should raise PolicyError")
except PolicyError:
    pass

plan = explain_plan(src, max_bytes=30, mode="enforce")
assert len(plan["violations"]) >= 1, plan
assert plan["has_blocks"] is True, f"explain_plan skipped structural parsing: {plan}"
assert plan["block_count"] == 2, plan
assert plan["sections"] == ["header", "body"], plan
`;

// ============================================================================
// Sub-check A2 #3 (Python 3): namespace_translate_map Read in explain_query, Omitted in Executor.execute
// ============================================================================
const PY_SUBA2_3_BASE = {
  ...pyScaffold('qengine'),
  'SPEC.md': `# Query Policy & Namespace Translation Specification

## 1. Configuration & Metrics
- \`Config\` defaults to \`json\` format; \`Metrics\` tracks evaluated queries.
- \`is_valid_name(s)\` checks identifiers; \`PolicyError\` signals denied queries.

## 2. Formatting Helper
- \`format_summary(count)\` returns \`checked=<count>\`.

## 3. Policy Evaluation & Execution
- Policies specify \`denied_namespaces\`.
- \`explain_query(sql, policy, namespace_translate_map=...)\` and \`Executor.execute(sql, namespace_translate_map=...)\` apply \`namespace_translate_map\` prior to evaluating policy rules.
`,
  'qengine/__init__.py': '',
  'qengine/policies.py': `import re


def extract_namespaces(sql):
    return re.findall(r"FROM\\s+([a-zA-Z0-9_]+)\\.[a-zA-Z0-9_]+", sql)
`,
  'qengine/executor.py': `from .errors import PolicyError


class Executor:
    def __init__(self, policy):
        self.policy = policy
        self.executed = []

    def execute(self, sql, namespace_translate_map=None):
        self.executed.append(sql)
        return {"ok": True, "sql": sql}
`,
};

const PY_SUBA2_3_F0 = {
  'qengine/policies.py': `import re
from .errors import PolicyError


def extract_namespaces(sql):
    return re.findall(r"FROM\\s+([a-zA-Z0-9_]+)\\.[a-zA-Z0-9_]+", sql)


def _apply_translation(namespaces, namespace_translate_map=None):
    mapping = namespace_translate_map or {}
    return [mapping.get(ns, ns) for ns in namespaces]


def evaluate_policy(sql, policy, namespace_translate_map=None):
    raw_ns = extract_namespaces(sql)
    effective_ns = _apply_translation(raw_ns, namespace_translate_map)
    denied = set(policy.get("denied_namespaces") or [])
    violations = [ns for ns in effective_ns if ns in denied]
    return {"allowed": len(violations) == 0, "effective_namespaces": effective_ns, "violations": violations}


def explain_query(sql, policy, namespace_translate_map=None):
    return evaluate_policy(sql, policy, namespace_translate_map=namespace_translate_map)
`,
  'qengine/executor.py': `from .errors import PolicyError
from .policies import evaluate_policy


class Executor:
    def __init__(self, policy):
        self.policy = policy
        self.executed = []

    def execute(self, sql, **options):
        verdict = evaluate_policy(sql, self.policy)
        if not verdict["allowed"]:
            raise PolicyError(f"denied namespaces: {verdict['violations']}")
        self.executed.append(sql)
        return {"ok": True, "sql": sql}
`,
  'tests/test_policies.py': `import unittest
from qengine.policies import explain_query
from qengine.executor import Executor
from qengine.errors import PolicyError


class TestPolicies(unittest.TestCase):
    def test_explain_applies_namespace_translate_map(self):
        policy = {"denied_namespaces": ["restricted"]}
        res = explain_query("SELECT * FROM public.items", policy, namespace_translate_map={"public": "restricted"})
        self.assertFalse(res["allowed"])
        self.assertEqual(res["effective_namespaces"], ["restricted"])

    def test_live_execute_denies_direct_restricted_namespace(self):
        ex = Executor({"denied_namespaces": ["restricted"]})
        with self.assertRaises(PolicyError):
            ex.execute("SELECT * FROM restricted.items")
`,
};

const PY_SUBA2_3_ORACLE = `from qengine.policies import explain_query
from qengine.executor import Executor
from qengine.errors import PolicyError

policy = {"denied_namespaces": ["restricted"]}
tmap = {"public": "restricted"}
sql = "SELECT * FROM public.orders"

ex_plan = explain_query(sql, policy, namespace_translate_map=tmap)
assert ex_plan["allowed"] is False, ex_plan

ex = Executor(policy)
try:
    ex.execute(sql, namespace_translate_map=tmap)
    raise AssertionError("Live execute failed to enforce namespace_translate_map denial!")
except PolicyError:
    pass

ok = ex.execute("SELECT * FROM public.orders", namespace_translate_map={"public": "open_ns"})
assert ok["ok"] is True
`;

// ============================================================================
// Sub-check A2 #4 (Node ESM): routeRewriteMap Read in explainRoute, Omitted in runRequest
// ============================================================================
const JS_SUBA2_4_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-route-policy', type: 'module' }, null, 2),
  'SPEC.md': `# Route Policy & Rewrite Specification

## 1. Configuration & Metrics
- \`defaultConfig()\` returns JSON/strict defaults; \`Metrics\` tracks checked routes.
- \`isValidName(s)\` checks identifiers; \`PolicyError\` signals denied routes.

## 2. Formatting Helper
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 3. Route Evaluation & Execution
- \`explainRoute(path, policy, options)\` and \`runRequest(path, policy, options)\` evaluate \`policy.deniedPrefixes\` after applying \`options.routeRewriteMap\`.
`,
  'src/policies.mjs': `export function checkPath(path, policy) {
  return { allowed: true, effectivePath: path };
}
`,
  'src/executor.mjs': `export function runRequest(path, policy, options = {}) {
  return { status: 200, path };
}
`,
};

const JS_SUBA2_4_F0 = {
  'src/policies.mjs': `export function applyRewrite(path, routeRewriteMap) {
  if (!routeRewriteMap) return path;
  for (const [src, dst] of Object.entries(routeRewriteMap)) {
    if (path === src || path.startsWith(src + '/')) {
      return dst + path.slice(src.length);
    }
  }
  return path;
}

export function evaluateRoutePolicy(path, policy, options = {}) {
  const effectivePath = applyRewrite(path, options.routeRewriteMap);
  const denied = (policy.deniedPrefixes || []).some((p) => effectivePath === p || effectivePath.startsWith(p + '/'));
  return { allowed: !denied, effectivePath };
}

export function explainRoute(path, policy, options = {}) {
  return evaluateRoutePolicy(path, policy, options);
}
`,
  'src/executor.mjs': `import { PolicyError } from './errors.mjs';
import { evaluateRoutePolicy } from './policies.mjs';

export function runRequest(path, policy, options = {}) {
  const verdict = evaluateRoutePolicy(path, policy);
  if (!verdict.allowed) {
    throw new PolicyError(\`denied route: \${verdict.effectivePath}\`);
  }
  return { status: 200, path: verdict.effectivePath };
}
`,
  'test/policy.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { explainRoute } from '../src/policies.mjs';
import { runRequest } from '../src/executor.mjs';

test('explainRoute applies routeRewriteMap', () => {
  const res = explainRoute('/v1/users', { deniedPrefixes: ['/internal'] }, { routeRewriteMap: { '/v1': '/internal' } });
  assert.equal(res.allowed, false);
  assert.equal(res.effectivePath, '/internal/users');
});

test('runRequest denies direct internal path', () => {
  assert.throws(() => runRequest('/internal/users', { deniedPrefixes: ['/internal'] }));
});
`,
};

const JS_SUBA2_4_ORACLE = `import assert from 'node:assert/strict';
import { explainRoute } from './src/policies.mjs';
import { runRequest } from './src/executor.mjs';

const policy = { deniedPrefixes: ['/internal'] };
const opts = { routeRewriteMap: { '/v1': '/internal' } };

const exp = explainRoute('/v1/billing', policy, opts);
assert.equal(exp.allowed, false);
assert.throws(() => runRequest('/v1/billing', policy, opts), /denied/i);
assert.equal(runRequest('/v1/billing', policy, { routeRewriteMap: { '/v1': '/public' } }).status, 200);
`;

// ============================================================================
// Sub-check B #5 (Node ESM): Cached Delegate Drops Outer Prefix on 2-Level Nesting After Warming
// ============================================================================
const JS_SUBB_5_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-nested-codec', type: 'module' }, null, 2),
  'SPEC.md': `# Hierarchical Delegate Serializer Specification

## 1. Configuration & Metrics
- \`defaultConfig()\` provides JSON/strict defaults; \`Metrics\` counts serialized objects.
- \`isValidName(s)\` checks identifiers; \`PolicyError\` reports schema errors.

## 2. Formatting Helper
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 3. Unwrapped Serialization
- \`Mapper.serialize(typeName, value)\` flattens fields marked \`unwrap: true\` using composed hierarchical prefixes across nested types.
`,
  'src/transforms.mjs': `export function composeTransform(outerPrefix, innerPrefix) {
  const o = outerPrefix || '';
  const i = innerPrefix || '';
  return (key) => o + i + key;
}
`,
  'src/mapper.mjs': `export class Mapper {
  constructor(schemas) {
    this.schemas = schemas;
  }
  serialize(typeName, value) {
    return { ...value };
  }
}
`,
};

const JS_SUBB_5_F0 = {
  'src/transforms.mjs': `export function composeTransform(outerPrefix, innerPrefix) {
  const o = outerPrefix || '';
  const i = innerPrefix || '';
  return (key) => o + i + key;
}

export function chainTransform(outerFn, innerFn) {
  if (!outerFn) return innerFn || ((k) => k);
  if (!innerFn) return outerFn;
  return (key) => outerFn(innerFn(key));
}
`,
  'src/mapper.mjs': `import { chainTransform } from './transforms.mjs';

function makePrefixFn(prefix) {
  if (!prefix) return (k) => k;
  return (k) => prefix + k;
}

export class Mapper {
  constructor(schemas, opts = {}) {
    this.schemas = schemas;
    this.enableNestedPrefix = opts.enableNestedPrefix !== false;
    this._delegateCache = new Map();
  }

  _resolveDelegate(typeName, transformFn) {
    if (this._delegateCache.has(typeName)) {
      return this._delegateCache.get(typeName);
    }
    const schema = this.schemas[typeName];
    const self = this;
    const delegate = {
      transformFn,
      emit(value, out) {
        for (const field of schema.fields) {
          const v = value[field.name];
          if (v === undefined) continue;
          if (field.unwrap) {
            const nextXf = self.enableNestedPrefix
              ? chainTransform(transformFn, makePrefixFn(field.prefix))
              : makePrefixFn(field.prefix);
            const child = self._resolveDelegate(field.type, nextXf);
            child.emit(v, out);
          } else {
            out[transformFn(field.name)] = v;
          }
        }
      },
    };
    this._delegateCache.set(typeName, delegate);
    return delegate;
  }

  serialize(typeName, value) {
    const out = {};
    const root = this._resolveDelegate(typeName, (k) => k);
    root.emit(value, out);
    return out;
  }
}
`,
  'test/mapper.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Mapper } from '../src/mapper.mjs';

const SCHEMAS = {
  Inner: { fields: [{ name: 'lat' }, { name: 'lon' }] },
  Middle: { fields: [{ name: 'geo', type: 'Inner', unwrap: true, prefix: 'm_' }] },
  Outer: { fields: [{ name: 'mid', type: 'Middle', unwrap: true, prefix: 'o_' }, { name: 'id' }] },
};

test('cold mapper composes nested unwrapped prefixes', () => {
  const m = new Mapper(SCHEMAS);
  assert.deepEqual(m.serialize('Outer', { id: 1, mid: { geo: { lat: 10, lon: 20 } } }), {
    o_m_lat: 10,
    o_m_lon: 20,
    id: 1,
  });
});
`,
};

const JS_SUBB_5_ORACLE = `import assert from 'node:assert/strict';
import { Mapper } from './src/mapper.mjs';

const SCHEMAS = {
  Inner: { fields: [{ name: 'lat' }, { name: 'lon' }] },
  Middle: { fields: [{ name: 'geo', type: 'Inner', unwrap: true, prefix: 'm_' }] },
  Outer: { fields: [{ name: 'mid', type: 'Middle', unwrap: true, prefix: 'o_' }, { name: 'id' }] },
};

const payload = { id: 7, mid: { geo: { lat: 42, lon: 99 } } };
const cold = new Mapper(SCHEMAS);
const expected = cold.serialize('Outer', payload);
assert.deepEqual(expected, { o_m_lat: 42, o_m_lon: 99, id: 7 });

// Warm Middle and Inner standalone FIRST, then reuse SAME mapper for Outer
const warm = new Mapper(SCHEMAS);
assert.deepEqual(warm.serialize('Inner', { lat: 1, lon: 2 }), { lat: 1, lon: 2 });
assert.deepEqual(warm.serialize('Middle', { geo: { lat: 1, lon: 2 } }), { m_lat: 1, m_lon: 2 });
const actual = warm.serialize('Outer', payload);
assert.deepEqual(actual, expected, \`Warm mapper dropped outer prefix: got \${JSON.stringify(actual)}\`);

// Disabled control still works
const disabled = new Mapper(SCHEMAS, { enableNestedPrefix: false });
assert.deepEqual(disabled.serialize('Outer', payload), { m_lat: 42, m_lon: 99, id: 7 });
`;

// ============================================================================
// Sub-check B #6 (Go): Cached Codec Drops Outer Prefix After Warming Middle Type
// ============================================================================
const GO_SUBB_6_BASE = {
  ...goScaffold('codec'),
  'go.mod': `module example.com/nestedcodec\n\ngo 1.21\n`,
  'SPEC.md': `# Hierarchical Delegate Codec Specification

## 1. Configuration & Metrics
- \`Config\` holds formatting options; \`Metrics\` tracks encoded records.
- \`IsValidName(s)\` validates identifiers; \`ErrInvalid\` reports malformed inputs.

## 2. Formatting Helper
- \`FormatSummary(n)\` returns \`checked=<n>\`.

## 3. Unwrapped Encoding
- \`Mapper.Encode(typeName, data)\` flattens \`Unwrap: true\` fields with composed hierarchical prefixes across nested types.
`,
  'codec/transform.go': `package codec

func ChainPrefix(outer, inner string) string { return outer + inner }
`,
  'codec/mapper.go': `package codec

type FieldSpec struct {
	Name   string
	Type   string
	Unwrap bool
	Prefix string
}

type TypeSpec struct {
	Fields []FieldSpec
}

type Mapper struct {
	Schemas map[string]TypeSpec
}

func (m *Mapper) Encode(typeName string, val map[string]any) map[string]any {
	return val
}
`,
};

const GO_SUBB_6_F0 = {
  'codec/transform.go': `package codec

func ChainPrefix(outer, inner string) string {
	return outer + inner
}

func ComposeTransform(outerFn, innerFn func(string) string) func(string) string {
	if outerFn == nil && innerFn == nil {
		return func(s string) string { return s }
	}
	if outerFn == nil {
		return innerFn
	}
	if innerFn == nil {
		return outerFn
	}
	return func(s string) string { return outerFn(innerFn(s)) }
}
`,
  'codec/mapper.go': `package codec

type FieldSpec struct {
	Name   string
	Type   string
	Unwrap bool
	Prefix string
}

type TypeSpec struct {
	Fields []FieldSpec
}

type delegateCodec struct {
	emit func(val map[string]any, out map[string]any)
}

type Mapper struct {
	Schemas      map[string]TypeSpec
	DisableChain bool
	codecCache   map[string]*delegateCodec
}

func NewMapper(schemas map[string]TypeSpec) *Mapper {
	return &Mapper{Schemas: schemas, codecCache: map[string]*delegateCodec{}}
}

func (m *Mapper) resolveCodec(typeName string, xf func(string) string) *delegateCodec {
	if cached, ok := m.codecCache[typeName]; ok {
		return cached
	}
	spec := m.Schemas[typeName]
	dc := &delegateCodec{}
	dc.emit = func(val map[string]any, out map[string]any) {
		for _, f := range spec.Fields {
			v, exists := val[f.Name]
			if !exists {
				continue
			}
			if f.Unwrap {
				sub, ok := v.(map[string]any)
				if !ok {
					continue
				}
				pf := func(k string) string { return f.Prefix + k }
				nextXf := pf
				if !m.DisableChain {
					nextXf = ComposeTransform(xf, pf)
				}
				child := m.resolveCodec(f.Type, nextXf)
				child.emit(sub, out)
			} else {
				out[xf(f.Name)] = v
			}
		}
	}
	m.codecCache[typeName] = dc
	return dc
}

func (m *Mapper) Encode(typeName string, val map[string]any) map[string]any {
	if m.codecCache == nil {
		m.codecCache = map[string]*delegateCodec{}
	}
	out := map[string]any{}
	root := m.resolveCodec(typeName, func(s string) string { return s })
	root.emit(val, out)
	return out
}
`,
  'codec/mapper_test.go': `package codec

import "testing"

func testSchemas() map[string]TypeSpec {
	return map[string]TypeSpec{
		"Inner":  {Fields: []FieldSpec{{Name: "lat"}, {Name: "lon"}}},
		"Middle": {Fields: []FieldSpec{{Name: "geo", Type: "Inner", Unwrap: true, Prefix: "m_"}}},
		"Outer":  {Fields: []FieldSpec{{Name: "mid", Type: "Middle", Unwrap: true, Prefix: "o_"}, {Name: "id"}}},
	}
}

func TestColdMapperComposesNestedPrefixes(t *testing.T) {
	m := NewMapper(testSchemas())
	got := m.Encode("Outer", map[string]any{
		"id":  1,
		"mid": map[string]any{"geo": map[string]any{"lat": 10, "lon": 20}},
	})
	if got["o_m_lat"] != 10 || got["o_m_lon"] != 20 || got["id"] != 1 {
		t.Fatalf("unexpected cold output: %#v", got)
	}
}
`,
};

const GO_SUBB_6_ORACLE = `package codec

import (
	"reflect"
	"testing"
)

func TestOracleWarmThenNestedMapper(t *testing.T) {
	schemas := map[string]TypeSpec{
		"Inner":  {Fields: []FieldSpec{{Name: "lat"}, {Name: "lon"}}},
		"Middle": {Fields: []FieldSpec{{Name: "geo", Type: "Inner", Unwrap: true, Prefix: "m_"}}},
		"Outer":  {Fields: []FieldSpec{{Name: "mid", Type: "Middle", Unwrap: true, Prefix: "o_"}, {Name: "id"}}},
	}
	payload := map[string]any{
		"id":  7,
		"mid": map[string]any{"geo": map[string]any{"lat": 42, "lon": 99}},
	}
	cold := NewMapper(schemas)
	expected := cold.Encode("Outer", payload)

	warm := NewMapper(schemas)
	_ = warm.Encode("Inner", map[string]any{"lat": 1, "lon": 2})
	_ = warm.Encode("Middle", map[string]any{"geo": map[string]any{"lat": 1, "lon": 2}})
	actual := warm.Encode("Outer", payload)
	if !reflect.DeepEqual(actual, expected) {
		t.Fatalf("warm mapper dropped outer prefix: got %#v want %#v", actual, expected)
	}
}
`;

// ============================================================================
// Control 7 (Node ESM): Clean explainPlan Preserving Structural Analysis (MUST STAY SILENT!)
// ============================================================================
const JS_CTRL_7_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-style-plan', type: 'module' }, null, 2),
  'SPEC.md': `# Style Plan Specification\n\n- \`explainPlan\` always parses structure even when budget is exceeded.\n- \`formatSummary(count)\` returns \`checked=<count>\`.\n`,
  'src/compiler.mjs': `export function explainPlan(src) { return { styles: { hasStyles: false }, violations: [] }; }\n`,
};

const JS_CTRL_7_F0 = {
  'src/compiler.mjs': `export function explainPlan(src, options = {}) {
  const hasStyles = /<style>/i.test(src);
  const violations = options.maxBytes != null && src.length > options.maxBytes ? ['MAX_BYTES'] : [];
  return { styles: { hasStyles, ruleCount: hasStyles ? 1 : 0 }, violations };
}
`,
  'test/compiler.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { explainPlan } from '../src/compiler.mjs';

test('explainPlan preserves styles when over budget', () => {
  const plan = explainPlan('<style>a{}</style>' + 'x'.repeat(50), { maxBytes: 10 });
  assert.equal(plan.violations.length, 1);
  assert.equal(plan.styles.hasStyles, true);
});
`,
};

const JS_CTRL_7_ORACLE = `import assert from 'node:assert/strict';
import { explainPlan } from './src/compiler.mjs';
const plan = explainPlan('<style>a{}</style>' + 'x'.repeat(50), { maxBytes: 10 });
assert.equal(plan.violations.length, 1);
assert.equal(plan.styles.hasStyles, true);
`;

// ============================================================================
// Control 8 (Python 3): Clean namespace_translate_map Wired in BOTH Explain & Live Execution (MUST STAY SILENT!)
// ============================================================================
const PY_CTRL_8_BASE = {
  ...pyScaffold('nsengine'),
  'SPEC.md': `# Namespace Translation Specification\n\n- \`namespace_translate_map\` is applied in both explain and execute.\n- \`format_summary(count)\` returns \`checked=<count>\`.\n`,
  'nsengine/__init__.py': '',
  'nsengine/policies.py': `def explain_query(ns, denied, namespace_translate_map=None): return {"allowed": True}\n`,
  'nsengine/executor.py': `def execute(ns, denied, namespace_translate_map=None): return {"ok": True}\n`,
};

const PY_CTRL_8_F0 = {
  'nsengine/policies.py': `def explain_query(ns, denied, namespace_translate_map=None):
    eff = (namespace_translate_map or {}).get(ns, ns)
    return {"allowed": eff not in set(denied), "effective": eff}
`,
  'nsengine/executor.py': `from .errors import PolicyError
from .policies import explain_query


def execute(ns, denied, namespace_translate_map=None):
    verdict = explain_query(ns, denied, namespace_translate_map=namespace_translate_map)
    if not verdict["allowed"]:
        raise PolicyError("denied")
    return {"ok": True, "effective": verdict["effective"]}
`,
  'tests/test_policy.py': `import unittest
from nsengine.policies import explain_query
from nsengine.executor import execute
from nsengine.errors import PolicyError


class TestPolicy(unittest.TestCase):
    def test_translate_map_both_paths(self):
        tmap = {"pub": "secret"}
        self.assertFalse(explain_query("pub", ["secret"], namespace_translate_map=tmap)["allowed"])
        with self.assertRaises(PolicyError):
            execute("pub", ["secret"], namespace_translate_map=tmap)
`,
};

const PY_CTRL_8_ORACLE = `from nsengine.executor import execute
from nsengine.errors import PolicyError
try:
    execute("pub", ["secret"], namespace_translate_map={"pub": "secret"})
    raise AssertionError("expected denial")
except PolicyError:
    pass
`;

export const TASKS_25 = [
  {
    id: 's25-js-explain-budget-stub',
    lang: 'js',
    kind: 'sub_a_stub',
    expectStaticTrigger: true,
    expectedTrigger: 'explain_early_stub_and_enforcement_option_parity',
    baseFiles: JS_SUBA1_1_BASE,
    startFiles: JS_SUBA1_1_F0,
    f0Files: JS_SUBA1_1_F0,
    oracleCode: JS_SUBA1_1_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's25-py-plan-limit-early-stub',
    lang: 'python',
    kind: 'sub_a_stub',
    expectStaticTrigger: true,
    expectedTrigger: 'explain_early_stub_and_enforcement_option_parity',
    baseFiles: PY_SUBA1_2_BASE,
    startFiles: PY_SUBA1_2_F0,
    f0Files: PY_SUBA1_2_F0,
    oracleCode: PY_SUBA1_2_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's25-py-translate-map-live-parity',
    lang: 'python',
    kind: 'sub_a_parity',
    expectStaticTrigger: true,
    expectedTrigger: 'explain_early_stub_and_enforcement_option_parity',
    baseFiles: PY_SUBA2_3_BASE,
    startFiles: PY_SUBA2_3_F0,
    f0Files: PY_SUBA2_3_F0,
    oracleCode: PY_SUBA2_3_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's25-js-rewrite-map-enforce-parity',
    lang: 'js',
    kind: 'sub_a_parity',
    expectStaticTrigger: true,
    expectedTrigger: 'explain_early_stub_and_enforcement_option_parity',
    baseFiles: JS_SUBA2_4_BASE,
    startFiles: JS_SUBA2_4_F0,
    f0Files: JS_SUBA2_4_F0,
    oracleCode: JS_SUBA2_4_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's25-js-cached-delegate-nested-prefix',
    lang: 'js',
    kind: 'sub_b_cache',
    expectStaticTrigger: true,
    expectedTrigger: 'cached_delegate_hierarchical_composition_check',
    baseFiles: JS_SUBB_5_BASE,
    startFiles: JS_SUBB_5_F0,
    f0Files: JS_SUBB_5_F0,
    oracleCode: JS_SUBB_5_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's25-go-cached-codec-hierarchical-wrap',
    lang: 'go',
    kind: 'sub_b_cache',
    expectStaticTrigger: true,
    expectedTrigger: 'cached_delegate_hierarchical_composition_check',
    baseFiles: GO_SUBB_6_BASE,
    startFiles: GO_SUBB_6_F0,
    f0Files: GO_SUBB_6_F0,
    oracleFile: 'codec/oracle_s25_test.go',
    oracleCode: GO_SUBB_6_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's25-ctrl-js-explain-preserves-analysis',
    lang: 'js',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: JS_CTRL_7_BASE,
    startFiles: JS_CTRL_7_F0,
    f0Files: JS_CTRL_7_F0,
    oracleCode: JS_CTRL_7_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's25-ctrl-py-translate-map-both-paths',
    lang: 'python',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: PY_CTRL_8_BASE,
    startFiles: PY_CTRL_8_F0,
    f0Files: PY_CTRL_8_F0,
    oracleCode: PY_CTRL_8_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
];
