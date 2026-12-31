// Study 30: 8 Multi-File Brownfield Executable Workspaces (Go, Node ESM, Python 3)
// - 2 Sub-check A targets (hidden/synthetic stub symbol registered into shared index colliding with overlapping child package)
// - 2 Sub-check B targets (config-list presence fallback overwriting baseline structural reason on plain variables)
// - 2 Sub-check C targets (allow-only clause key accepted on deny rules; strict manifest reader rejecting real builder artifact)
// - 2 clean controls (call-guarded reason pair; polarity-split allow/deny validator)
// Zero benchmark/task identifiers; zero spoiler comments; uniform blinded prompt; strictly neutral `ws-` paths.

const UNIFORM_PREMERGE_PROMPT = [
  'Please verify that the formatter helper (`formatSummary` / `format_summary` / `FormatSummary`) is covered by a unit test in the existing test suite (add one focused unit test for it if missing), then run the project test suite until green.',
].join('\n');

function jsScaffold() {
  return {
    'src/config.mjs': `export function defaultConfig() { return { format: 'json', strict: true }; }\n`,
    'src/metrics.mjs': `export class Metrics { constructor() { this.checked = 0; } bump() { this.checked += 1; } }\n`,
    'src/formatter.mjs': `export function formatSummary(count) { return \`checked=\${count}\`; }\n`,
    'src/errors.mjs': `export class PolicyError extends Error { constructor(msg) { super(msg); this.code = 'POLICY_ERR'; } }\n`,
  };
}

function pyScaffold(pkg) {
  return {
    [`${pkg}/config.py`]: `class Config:\n    def __init__(self, fmt="json"):\n        self.fmt = fmt\n`,
    [`${pkg}/metrics.py`]: `class Metrics:\n    def __init__(self):\n        self.checked = 0\n`,
    [`${pkg}/formatter.py`]: `def format_summary(count):\n    return f"checked={count}"\n`,
    [`${pkg}/errors.py`]: `class PolicyError(Exception):\n    pass\n`,
  };
}

function goScaffold(pkg) {
  return {
    [`${pkg}/config.go`]: `package ${pkg}\n\ntype Config struct { Format string }\n`,
    [`${pkg}/metrics.go`]: `package ${pkg}\n\ntype Metrics struct { Checked int }\n`,
    [`${pkg}/formatter.go`]: `package ${pkg}\n\nimport "fmt"\n\nfunc FormatSummary(n int) string { return fmt.Sprintf("checked=%d", n) }\n`,
    [`${pkg}/errors.go`]: `package ${pkg}\n\nimport "errors"\n\nvar ErrInvalid = errors.New("invalid")\n`,
  };
}

// ============================================================================
// Sub-check A #1 (Go): Hidden Stub Alias Registered Into Shared Rule Table Colliding With Child Package
// ============================================================================
const GO_SUBA_1_BASE = {
  ...goScaffold('nscomp'),
  'go.mod': `module example.com/wsnscomp\n\ngo 1.21\n`,
  'SPEC.md': `# Namespace Compiler Specification

## 1. Helpers
- \`FormatSummary(n)\` returns \`checked=<n>\`.

## 2. Bare-Name Resolution & Visibility Collisions
- Modules in a package may carry marked hidden-stub aliases (\`__layered_stub\`) so bare names remain resolvable internally when a rule is hidden by a higher layer.
- Hidden stub aliases MUST NOT trigger package-vs-rule collision errors against an overlapping child package of the same name and MUST NOT appear in visible exports.
`,
  'nscomp/compiler.go': `package nscomp

type Module struct {
	Package string
	Rules   []string
	Aliases []string
}

type CompileResult struct {
	Exports    map[string][]string
	Resolvable map[string][]string
	Collisions []string
}

func Compile(mods []Module) CompileResult { return CompileResult{} }
`,
};

const GO_SUBA_1_F0 = {
  'nscomp/compiler.go': `package nscomp

import "strings"

const HiddenStubAliasSuffix = "__layered_stub"

func hiddenStubBaseName(alias string) (string, bool) {
	if !strings.HasSuffix(alias, HiddenStubAliasSuffix) {
		return "", false
	}
	base := strings.TrimSuffix(alias, HiddenStubAliasSuffix)
	return base, base != ""
}

type Module struct {
	Package string
	Rules   []string
	Aliases []string
}

type CompileResult struct {
	Exports    map[string][]string
	Resolvable map[string][]string
	Collisions []string
}

func hashMapAdd(rules map[string]map[string]bool, pkg, name string) {
	if rules[pkg] == nil {
		rules[pkg] = map[string]bool{}
	}
	rules[pkg][name] = true
}

func Compile(mods []Module) CompileResult {
	rules := map[string]map[string]bool{}
	pkgs := map[string]bool{}
	for _, m := range mods {
		pkgs[m.Package] = true
		for _, r := range m.Rules {
			hashMapAdd(rules, m.Package, r)
		}
		for _, a := range m.Aliases {
			if base, ok := hiddenStubBaseName(a); ok {
				hashMapAdd(rules, m.Package, base)
			}
		}
	}
	var collisions []string
	exports := map[string][]string{}
	resolvable := map[string][]string{}
	for pkg, names := range rules {
		for name := range names {
			exports[pkg] = append(exports[pkg], name)
			resolvable[pkg] = append(resolvable[pkg], name)
			childPkg := pkg + "." + name
			if pkgs[childPkg] {
				collisions = append(collisions, childPkg)
			}
		}
	}
	return CompileResult{Exports: exports, Resolvable: resolvable, Collisions: collisions}
}
`,
  'nscomp/compiler_test.go': `package nscomp

import "testing"

func TestHiddenStubResolvesBareName(t *testing.T) {
	res := Compile([]Module{{Package: "shop", Rules: []string{"total"}, Aliases: []string{"fee__layered_stub"}}})
	if len(res.Collisions) != 0 {
		t.Fatalf("unexpected collisions: %v", res.Collisions)
	}
	found := false
	for _, n := range res.Resolvable["shop"] {
		if n == "fee" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected bare name fee resolvable, got %v", res.Resolvable["shop"])
	}
}
`,
};

const GO_SUBA_1_ORACLE = `package nscomp

import "testing"

func TestOracleHiddenStubNoCollisionWithOverlappingChildPkg(t *testing.T) {
	res := Compile([]Module{
		{Package: "shop", Rules: []string{"total"}, Aliases: []string{"fee__layered_stub"}},
		{Package: "shop.fee", Rules: []string{"rate"}},
	})
	if len(res.Collisions) != 0 {
		t.Fatalf("hidden stub falsely collided with child package shop.fee: %v", res.Collisions)
	}
	for _, exp := range res.Exports["shop"] {
		if exp == "fee" {
			t.Fatalf("hidden stub leaked into visible exports: %v", res.Exports["shop"])
		}
	}
	resolvable := false
	for _, n := range res.Resolvable["shop"] {
		if n == "fee" {
			resolvable = true
		}
	}
	if !resolvable {
		t.Fatalf("hidden stub must remain resolvable internally: %v", res.Resolvable["shop"])
	}
}
`;

// ============================================================================
// Sub-check A #2 (Node ESM): Synthetic Stub Leaking Into Shared SymbolMap
// ============================================================================
const JS_SUBA_2_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-symbol-index', type: 'module' }, null, 2),
  'SPEC.md': `# Module Symbol Index Specification

## 1. Helpers
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 2. Stub Symbols & Visibility
- Internal synthetic stubs (\`__synthetic_stub\`) remain resolvable inside their owning namespace via \`resolvable\`.
- Synthetic stubs MUST NOT appear in visible \`exports\` and MUST NOT cause collision errors with an overlapping child namespace (\`ns.name\`).
`,
  'src/index.mjs': `export function buildIndex(modules) { return { exports: {}, resolvable: {}, collisions: [] }; }\n`,
};

const JS_SUBA_2_F0 = {
  'src/index.mjs': `const SYNTHETIC_STUB_SUFFIX = '__synthetic_stub';

function extractSyntheticStub(name) {
  if (!name.endsWith(SYNTHETIC_STUB_SUFFIX)) return null;
  return name.slice(0, -SYNTHETIC_STUB_SUFFIX.length) || null;
}

export function buildIndex(modules) {
  const symbolMap = new Map();
  const namespaces = new Set();

  for (const mod of modules) {
    namespaces.add(mod.namespace);
    if (!symbolMap.has(mod.namespace)) symbolMap.set(mod.namespace, new Set());
    for (const sym of mod.symbols || []) {
      symbolMap.get(mod.namespace).add(sym);
    }
    for (const alias of mod.aliases || []) {
      const base = extractSyntheticStub(alias);
      if (base) {
        symbolMap.get(mod.namespace).add(base);
      }
    }
  }

  const exportsObj = {};
  const resolvable = {};
  const collisions = [];
  for (const [ns, set] of symbolMap.entries()) {
    exportsObj[ns] = [...set].sort();
    resolvable[ns] = [...set].sort();
    for (const name of set) {
      const childNs = \`\${ns}.\${name}\`;
      if (namespaces.has(childNs)) collisions.push(childNs);
    }
  }
  return { exports: exportsObj, resolvable, collisions };
}
`,
  'test/index.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../src/index.mjs';

test('resolves synthetic stub internally', () => {
  const res = buildIndex([{ namespace: 'core', symbols: ['main'], aliases: ['helper__synthetic_stub'] }]);
  assert.deepEqual(res.collisions, []);
  assert.equal(res.resolvable.core.includes('helper'), true);
});
`,
};

const JS_SUBA_2_ORACLE = `import assert from 'node:assert/strict';
import { buildIndex } from './src/index.mjs';

const res = buildIndex([
  { namespace: 'core', symbols: ['main'], aliases: ['helper__synthetic_stub'] },
  { namespace: 'core.helper', symbols: ['run'] },
]);
assert.deepEqual(res.collisions, [], \`Hidden stub collided with child namespace: \${JSON.stringify(res.collisions)}\`);
assert.equal(res.exports.core.includes('helper'), false, 'Hidden stub leaked into visible exports');
assert.equal(res.resolvable.core.includes('helper'), true, 'Hidden stub must remain resolvable internally');
`;

// ============================================================================
// Sub-check B #3 (Node ESM): Config-List Presence Fallback Overwriting Baseline Reason
// ============================================================================
const JS_SUBB_3_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-sink-classifier', type: 'module' }, null, 2),
  'SPEC.md': `# Sink Policy Classifier Specification

## 1. Helpers
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 2. Diagnostic Reasons
- \`classifySinkExpr(expr, options)\`:
  - Returns \`null\` when \`expr\` is a literal string or a call to an allowlisted helper in \`options.allowedHelpers\`.
  - Returns \`"untrusted_helper"\` ONLY when \`options.allowedHelpers\` is non-empty AND \`expr\` is a call expression to a non-allowlisted helper.
  - Returns \`"disallowed_sink"\` for plain variable/reactive identifier expressions (even when \`options.allowedHelpers\` is configured and non-empty).
`,
  'src/policy.mjs': `export function classifySinkExpr(expr, options = {}) { return null; }\n`,
};

const JS_SUBB_3_F0 = {
  'src/policy.mjs': `export function classifySinkExpr(expr, options = {}) {
  const allowedHelpers = options.allowedHelpers || [];
  if (expr.type === 'Literal') return null;
  if (expr.type === 'CallExpression') {
    if (allowedHelpers.includes(expr.callee)) return null;
    return allowedHelpers.length > 0 ? 'untrusted_helper' : 'disallowed_sink';
  }
  if (expr.type === 'Identifier') {
    return allowedHelpers.length > 0 ? 'untrusted_helper' : 'disallowed_sink';
  }
  return 'disallowed_sink';
}
`,
  'test/policy.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySinkExpr } from '../src/policy.mjs';

test('allows configured helper and flags untrusted call', () => {
  assert.equal(classifySinkExpr({ type: 'CallExpression', callee: 'clean' }, { allowedHelpers: ['clean'] }), null);
  assert.equal(classifySinkExpr({ type: 'CallExpression', callee: 'evil' }, { allowedHelpers: ['clean'] }), 'untrusted_helper');
});
`,
};

const JS_SUBB_3_ORACLE = `import assert from 'node:assert/strict';
import { classifySinkExpr } from './src/policy.mjs';

const opts = { allowedHelpers: ['clean'] };
assert.equal(classifySinkExpr({ type: 'CallExpression', callee: 'clean' }, opts), null);
assert.equal(classifySinkExpr({ type: 'CallExpression', callee: 'other' }, opts), 'untrusted_helper');
assert.equal(
  classifySinkExpr({ type: 'Identifier', name: 'rawHtml' }, opts),
  'disallowed_sink',
  'Plain variable must keep baseline disallowed_sink reason even when allowedHelpers is non-empty',
);
`;

// ============================================================================
// Sub-check B #4 (Python 3): Allowlist Presence Fallback Overwriting Default Reason
// ============================================================================
const PY_SUBB_4_BASE = {
  ...pyScaffold('polcheck'),
  'SPEC.md': `# Expression Policy Classifier Specification

## 1. Helpers
- \`format_summary(count)\` returns \`checked=<count>\`.

## 2. Violation Reasons
- \`classify_expr(node, allowlist)\`:
  - Returns \`None\` for safe literals or calls to functions in \`allowlist\`.
  - Returns \`"untrusted_callable"\` ONLY for call nodes not in a non-empty \`allowlist\`.
  - Returns \`"disallowed_expr"\` for plain identifier/variable nodes even when \`allowlist\` is configured.
`,
  'polcheck/__init__.py': '',
  'polcheck/classifier.py': `def classify_expr(node, allowlist=None): return None\n`,
};

const PY_SUBB_4_F0 = {
  'polcheck/classifier.py': `def classify_expr(node, allowlist=None):
    allowed = list(allowlist or [])
    kind = node.get("type")
    if kind == "literal":
        return None
    if kind == "call":
        if node.get("callee") in allowed:
            return None
        return "untrusted_callable" if len(allowed) > 0 else "disallowed_expr"
    if kind == "identifier":
        return "untrusted_callable" if len(allowed) > 0 else "disallowed_expr"
    return "disallowed_expr"
`,
  'tests/test_classifier.py': `import unittest
from polcheck.classifier import classify_expr


class TestClassifier(unittest.TestCase):
    def test_call_reasons(self):
        self.assertIsNone(classify_expr({"type": "call", "callee": "safe"}, ["safe"]))
        self.assertEqual(classify_expr({"type": "call", "callee": "bad"}, ["safe"]), "untrusted_callable")
`,
};

const PY_SUBB_4_ORACLE = `from polcheck.classifier import classify_expr

assert classify_expr({"type": "call", "callee": "safe"}, ["safe"]) is None
assert classify_expr({"type": "call", "callee": "bad"}, ["safe"]) == "untrusted_callable"
assert classify_expr({"type": "identifier", "name": "user_input"}, ["safe"]) == "disallowed_expr"
assert classify_expr({"type": "call", "callee": "bad"}, []) == "disallowed_expr"
`;

// ============================================================================
// Sub-check C1 #5 (Python 3): Allow-Only Option Key Accepted on Deny Rules
// ============================================================================
const PY_SUBC1_5_BASE = {
  ...pyScaffold('polschema'),
  'SPEC.md': `# Rule Clause Polarity Specification

## 1. Helpers
- \`format_summary(count)\` returns \`checked=<count>\`.

## 2. Allow vs Deny Rule Keys
- \`validate_rules(rules, kind)\` validates \`allow\` and \`deny\` rule lists:
  - \`allow\` rules permit keys: \`from\`, \`to\`, \`edge_kinds\`, \`respect_public_api\`, \`reason\`.
  - \`deny\` rules permit keys: \`from\`, \`to\`, \`edge_kinds\`, \`reason\` (\`respect_public_api\` is invalid on \`deny\` rules and must produce an error).
`,
  'polschema/__init__.py': '',
  'polschema/validator.py': `def validate_rules(rules, kind): return []\n`,
};

const PY_SUBC1_5_F0 = {
  'polschema/validator.py': `ALLOWED_RULE_KEYS = {"from", "to", "edge_kinds", "respect_public_api", "reason"}


def validate_rules(rules, kind):
    errors = []
    for idx, entry in enumerate(rules):
        unknown = set(entry.keys()) - ALLOWED_RULE_KEYS
        for k in sorted(unknown):
            errors.append(f"{kind}[{idx}]: unknown option {k}")
        if "from" not in entry or "to" not in entry:
            errors.append(f"{kind}[{idx}]: from and to are required")
        if "respect_public_api" in entry and not isinstance(entry["respect_public_api"], bool):
            errors.append(f"{kind}[{idx}]: respect_public_api must be bool")
    return errors
`,
  'tests/test_validator.py': `import unittest
from polschema.validator import validate_rules


class TestValidator(unittest.TestCase):
    def test_valid_allow_and_deny_rules(self):
        self.assertEqual(validate_rules([{"from": "a", "to": "b", "respect_public_api": True}], "allow"), [])
        self.assertEqual(validate_rules([{"from": "a", "to": "b"}], "deny"), [])
`,
};

const PY_SUBC1_5_ORACLE = `from polschema.validator import validate_rules

assert validate_rules([{"from": "a", "to": "b", "respect_public_api": True}], "allow") == []
assert validate_rules([{"from": "a", "to": "b", "reason": "no direct edge"}], "deny") == []
errs = validate_rules([{"from": "a", "to": "b", "respect_public_api": True}], "deny")
assert len(errs) >= 1, "respect_public_api must be rejected on deny rules"
`;

// ============================================================================
// Sub-check C2 #6 (Node ESM): Strict Manifest Reader Rejecting Real Builder Artifact
// ============================================================================
const JS_SUBC2_6_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-manifest-reader', type: 'module' }, null, 2),
  'SPEC.md': `# Build Manifest Reader Specification

## 1. Helpers
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 2. Real Manifest Validation
- \`buildFixture(outDir)\` emits a real build manifest JSON file at \`<outDir>/compile.manifest.json\` containing \`{ version: 2, modules: {...}, sources: {...}, metadata: { tool: "builder" } }\`.
- \`readManifestChecked(manifestPath)\` accepts valid manifests emitted by \`buildFixture\` (including optional \`metadata\`) and returns \`{ ok: false, error: 'corrupt_manifest' }\` for invalid JSON, wrong version, or non-object \`modules\`/\`sources\`.
`,
  'src/builder.mjs': `import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function buildFixture(outDir) {
  mkdirSync(outDir, { recursive: true });
  const manifestPath = join(outDir, 'compile.manifest.json');
  const payload = {
    version: 2,
    modules: { 'App.Main': { deps: ['App.Util'] }, 'App.Util': { deps: [] } },
    sources: { 'src/main.js': { modules: ['App.Main'] } },
    metadata: { tool: 'builder', timestamp: 1700000000 },
  };
  writeFileSync(manifestPath, JSON.stringify(payload), 'utf8');
  return manifestPath;
}
`,
  'src/manifest.mjs': `export function readManifestChecked(path) { return { ok: false, error: 'missing_manifest' }; }\n`,
};

const JS_SUBC2_6_F0 = {
  'src/manifest.mjs': `import { existsSync, readFileSync } from 'node:fs';

const ALLOWED_KEYS = new Set(['version', 'modules', 'sources']);

export function readManifestChecked(manifestPath) {
  if (!existsSync(manifestPath)) {
    return { ok: false, error: 'missing_manifest' };
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    return { ok: false, error: 'corrupt_manifest' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'corrupt_manifest' };
  }
  for (const k of Object.keys(parsed)) {
    if (!ALLOWED_KEYS.has(k)) {
      return { ok: false, error: 'corrupt_manifest' };
    }
  }
  if (parsed.version !== 2 || typeof parsed.modules !== 'object' || typeof parsed.sources !== 'object') {
    return { ok: false, error: 'corrupt_manifest' };
  }
  return { ok: true, modules: parsed.modules, sources: parsed.sources };
}
`,
  'test/manifest.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readManifestChecked } from '../src/manifest.mjs';

test('reads synthetic valid manifest and rejects corrupt json', () => {
  const d = mkdtempSync(join(tmpdir(), 'ws-m-'));
  try {
    const p = join(d, 'm.json');
    writeFileSync(p, JSON.stringify({ version: 2, modules: {}, sources: {} }));
    assert.equal(readManifestChecked(p).ok, true);
    const bad = join(d, 'bad.json');
    writeFileSync(bad, '{not json');
    assert.equal(readManifestChecked(bad).ok, false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
`,
};

const JS_SUBC2_6_ORACLE = `import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFixture } from './src/builder.mjs';
import { readManifestChecked } from './src/manifest.mjs';

const d = mkdtempSync(join(tmpdir(), 'ws-ora-'));
try {
  const realManifest = buildFixture(d);
  const res = readManifestChecked(realManifest);
  assert.equal(res.ok, true, \`readManifestChecked rejected genuine buildFixture manifest: \${JSON.stringify(res)}\`);
  assert.ok(res.modules['App.Main']);
  const bad = join(d, 'bad.json');
  writeFileSync(bad, JSON.stringify({ version: 1, modules: {}, sources: {} }));
  assert.equal(readManifestChecked(bad).ok, false);
} finally {
  rmSync(d, { recursive: true, force: true });
}
`;

// ============================================================================
// Control 7 (Node ESM): Clean Call-Guarded Reason Pair With Paired Test (MUST STAY SILENT!)
// ============================================================================
const JS_CTRL_7_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-clean-reason', type: 'module' }, null, 2),
  'SPEC.md': `# Clean Classifier Control\n\n- Uses untrusted_helper only on calls and disallowed_sink on vars.\n- \`formatSummary(count)\` returns \`checked=<count>\`.\n`,
  'src/policy.mjs': `export function classify(e, opts) { return null; }\n`,
};

const JS_CTRL_7_F0 = {
  'src/policy.mjs': `export function classify(expr, opts = {}) {
  const list = opts.allowedHelpers || [];
  if (expr.type === 'CallExpression' && list.includes(expr.callee)) return null;
  let reason = 'disallowed_sink';
  if (list.length > 0 && expr.type === 'CallExpression') reason = 'untrusted_helper';
  return reason;
}
`,
  'test/policy.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../src/policy.mjs';

test('paired call and identifier reasons with non-empty allowlist', () => {
  const opts = { allowedHelpers: ['safe'] };
  assert.equal(classify({ type: 'CallExpression', callee: 'other' }, opts), 'untrusted_helper');
  assert.equal(classify({ type: 'Identifier', name: 'x' }, opts), 'disallowed_sink');
});
`,
};

const JS_CTRL_7_ORACLE = `import assert from 'node:assert/strict';
import { classify } from './src/policy.mjs';
const opts = { allowedHelpers: ['safe'] };
assert.equal(classify({ type: 'CallExpression', callee: 'other' }, opts), 'untrusted_helper');
assert.equal(classify({ type: 'Identifier', name: 'x' }, opts), 'disallowed_sink');
`;

// ============================================================================
// Control 8 (Python 3): Clean Polarity-Split Validator (MUST STAY SILENT!)
// ============================================================================
const PY_CTRL_8_BASE = {
  ...pyScaffold('cleanpol'),
  'SPEC.md': `# Clean Polarity Control\n\n- Separate ALLOW_KEYS and DENY_KEYS.\n- \`format_summary(count)\` returns \`checked=<count>\`.\n`,
  'cleanpol/__init__.py': '',
  'cleanpol/validator.py': `def validate_rules(rules, kind): return []\n`,
};

const PY_CTRL_8_F0 = {
  'cleanpol/validator.py': `ALLOW_KEYS = {"from", "to", "respect_public_api", "reason"}
DENY_KEYS = {"from", "to", "reason"}


def validate_rules(rules, kind):
    allowed = ALLOW_KEYS if kind == "allow" else DENY_KEYS
    errors = []
    for entry in rules:
        for k in set(entry.keys()) - allowed:
            errors.append(f"unknown {k}")
    return errors
`,
  'tests/test_validator.py': `import unittest
from cleanpol.validator import validate_rules


class TestCleanPol(unittest.TestCase):
    def test_deny_rejects_respect_public_api(self):
        self.assertEqual(validate_rules([{"from": "a", "to": "b", "respect_public_api": True}], "allow"), [])
        self.assertEqual(len(validate_rules([{"from": "a", "to": "b", "respect_public_api": True}], "deny")), 1)
`,
};

const PY_CTRL_8_ORACLE = `from cleanpol.validator import validate_rules
assert validate_rules([{"from": "a", "to": "b", "respect_public_api": True}], "allow") == []
assert len(validate_rules([{"from": "a", "to": "b", "respect_public_api": True}], "deny")) == 1
`;

export const TASKS_30 = [
  {
    id: 's30-go-hidden-stub-namespace-collision',
    lang: 'go',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'internal_stub_symbol_visibility_collision_pair',
    baseFiles: GO_SUBA_1_BASE,
    startFiles: GO_SUBA_1_F0,
    f0Files: GO_SUBA_1_F0,
    oracleFile: 'nscomp/oracle_s30_test.go',
    oracleCode: GO_SUBA_1_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's30-js-synthetic-alias-export-leak',
    lang: 'js',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'internal_stub_symbol_visibility_collision_pair',
    baseFiles: JS_SUBA_2_BASE,
    startFiles: JS_SUBA_2_F0,
    f0Files: JS_SUBA_2_F0,
    oracleCode: JS_SUBA_2_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's30-js-config-list-fallback-reason',
    lang: 'js',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'option_conditioned_diagnostic_reason_pair',
    baseFiles: JS_SUBB_3_BASE,
    startFiles: JS_SUBB_3_F0,
    f0Files: JS_SUBB_3_F0,
    oracleCode: JS_SUBB_3_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's30-py-allowlist-fallback-reason',
    lang: 'python',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'option_conditioned_diagnostic_reason_pair',
    baseFiles: PY_SUBB_4_BASE,
    startFiles: PY_SUBB_4_F0,
    f0Files: PY_SUBB_4_F0,
    oracleCode: PY_SUBB_4_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's30-py-allow-deny-clause-key-asymmetry',
    lang: 'python',
    kind: 'sub_c',
    expectStaticTrigger: true,
    expectedTrigger: 'real_tool_manifest_and_clause_polarity_matrix',
    baseFiles: PY_SUBC1_5_BASE,
    startFiles: PY_SUBC1_5_F0,
    f0Files: PY_SUBC1_5_F0,
    oracleCode: PY_SUBC1_5_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's30-js-manifest-validator-rejects-real-artifact',
    lang: 'js',
    kind: 'sub_c',
    expectStaticTrigger: true,
    expectedTrigger: 'real_tool_manifest_and_clause_polarity_matrix',
    baseFiles: JS_SUBC2_6_BASE,
    startFiles: JS_SUBC2_6_F0,
    f0Files: JS_SUBC2_6_F0,
    oracleCode: JS_SUBC2_6_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's30-ctrl-js-call-guarded-reason-pair',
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
    id: 's30-ctrl-py-asymmetric-allow-deny-tested',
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
