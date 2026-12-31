// Study 29: 8 Multi-File Brownfield Executable Workspaces (Go, Python 3, Node ESM)
// - 2 Sub-check A targets (narrow type-switch/instanceof lifecycle setup skipping real stateful plugins)
// - 2 Sub-check B targets (unconditional lazy-load guard blocking explicit refresh/reload on expired relation)
// - 2 Sub-check C targets (C1 merged explicit+derived replacement provenance; C2 nested member kind overwritten by env root)
// - 2 clean controls (generic lifecycle interface provisioning; guarded explicit refresh)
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
// Sub-check A #1 (Go): Narrow Type-Switch Skips Generic Initializer Handler
// ============================================================================
const GO_SUBA_1_BASE = {
  ...goScaffold('pipe'),
  'go.mod': `module example.com/wspipe\n\ngo 1.21\n`,
  'SPEC.md': `# Request Pipeline Specification

## 1. Helpers
- \`FormatSummary(n)\` returns \`checked=<n>\`.

## 2. Pipeline Setup & Dispatch
- \`Server.Setup(ctx)\` provisions route handlers implementing \`Initializer\` once without double-provisioning already-provisioned handlers.
- \`Server.Dispatch(req)\` runs each handler in order.
`,
  'pipe/types.go': `package pipe

type Context struct {
	Logger *Logger
}

type Logger struct {
	Lines []string
}

func (l *Logger) Info(msg string) {
	l.Lines = append(l.Lines, msg)
}

type Request struct {
	Path    string
	Headers map[string]string
}

type Handler interface {
	Handle(req *Request) error
}

type Initializer interface {
	Initialize(ctx Context) error
}
`,
  'pipe/rewriter.go': `package pipe

type HeaderRewriter struct {
	Key    string
	Value  string
	logger *Logger
	inits  int
}

func (h *HeaderRewriter) Initialize(ctx Context) error {
	h.inits++
	h.logger = ctx.Logger
	return nil
}

func (h *HeaderRewriter) InitCount() int { return h.inits }

func (h *HeaderRewriter) Handle(req *Request) error {
	h.logger.Info("rewrite:" + h.Key)
	if req.Headers == nil {
		req.Headers = map[string]string{}
	}
	req.Headers[h.Key] = h.Value
	return nil
}
`,
  'pipe/server.go': `package pipe

type Route struct {
	Handlers []Handler
}

type Server struct {
	Routes []Route
}

func (s *Server) Setup(ctx Context) error { return nil }
func (s *Server) Dispatch(req *Request) error { return nil }
`,
};

const GO_SUBA_1_F0 = {
  'pipe/guard.go': `package pipe

type PolicyGuard struct {
	BlockedPrefix string
	provisioned   bool
}

func (g *PolicyGuard) Initialize(ctx Context) error {
	g.provisioned = true
	return nil
}

func (g *PolicyGuard) Handle(req *Request) error {
	if g.BlockedPrefix != "" && len(req.Path) >= len(g.BlockedPrefix) && req.Path[:len(g.BlockedPrefix)] == g.BlockedPrefix {
		return ErrInvalid
	}
	return nil
}
`,
  'pipe/server.go': `package pipe

type Route struct {
	Handlers []Handler
}

type Server struct {
	Routes []Route
}

func (s *Server) Setup(ctx Context) error {
	if ctx.Logger == nil {
		ctx.Logger = &Logger{}
	}
	for i := range s.Routes {
		for _, h := range s.Routes[i].Handlers {
			switch typed := h.(type) {
			case *PolicyGuard:
				if !typed.provisioned {
					if err := typed.Initialize(ctx); err != nil {
						return err
					}
				}
			}
		}
	}
	return nil
}

func (s *Server) Dispatch(req *Request) error {
	for i := range s.Routes {
		for _, h := range s.Routes[i].Handlers {
			if err := h.Handle(req); err != nil {
				return err
			}
		}
	}
	return nil
}
`,
  'pipe/server_test.go': `package pipe

import "testing"

type testDouble struct{ called bool }

func (d *testDouble) Handle(req *Request) error {
	d.called = true
	return nil
}

func TestServerSetupAndDispatchWithSyntheticDouble(t *testing.T) {
	dbl := &testDouble{}
	srv := &Server{Routes: []Route{{Handlers: []Handler{&PolicyGuard{BlockedPrefix: "/admin"}, dbl}}}}
	if err := srv.Setup(Context{Logger: &Logger{}}); err != nil {
		t.Fatal(err)
	}
	if err := srv.Dispatch(&Request{Path: "/ok"}); err != nil {
		t.Fatal(err)
	}
	if !dbl.called {
		t.Fatal("expected handler call")
	}
}
`,
};

const GO_SUBA_1_ORACLE = `package pipe

import "testing"

func TestOracleRealHeaderRewriterProvisionedOnce(t *testing.T) {
	logger := &Logger{}
	rw := &HeaderRewriter{Key: "X-Mode", Value: "on"}
	guard := &PolicyGuard{BlockedPrefix: "/secret"}
	srv := &Server{Routes: []Route{{Handlers: []Handler{guard, rw}}}}

	if err := srv.Setup(Context{Logger: logger}); err != nil {
		t.Fatalf("Setup failed: %v", err)
	}
	if err := srv.Setup(Context{Logger: logger}); err != nil {
		t.Fatalf("Second Setup failed: %v", err)
	}
	req := &Request{Path: "/public", Headers: map[string]string{}}
	if err := srv.Dispatch(req); err != nil {
		t.Fatalf("Dispatch failed: %v", err)
	}
	if req.Headers["X-Mode"] != "on" {
		t.Fatalf("expected header set, got %#v", req.Headers)
	}
	if rw.InitCount() != 1 {
		t.Fatalf("expected exactly 1 Initialize call (no double-provisioning), got %d", rw.InitCount())
	}
}
`;

// ============================================================================
// Sub-check A #2 (Node ESM): Narrow instanceof Setup Skips Generic Stateful Plugin
// ============================================================================
const JS_SUBA_2_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-plugin-pipe', type: 'module' }, null, 2),
  'SPEC.md': `# Plugin Pipeline Specification

## 1. Helpers
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 2. Setup & Dispatch
- \`Pipeline.setup(ctx)\` initializes every handler implementing \`init(ctx)\` once (skipping already-initialized handlers).
- \`Pipeline.dispatch(req)\` invokes each handler's \`handle(req)\`.
`,
  'src/rewriter.mjs': `export class AuditRewriter {
  constructor(tag) {
    this.tag = tag;
    this.logger = null;
    this.initCount = 0;
  }
  init(ctx) {
    this.initCount += 1;
    this.logger = ctx.logger;
  }
  handle(req) {
    this.logger.push(\`tag:\${this.tag}\`);
    req.tags.push(this.tag);
  }
}
`,
  'src/pipeline.mjs': `export class Pipeline {
  constructor(handlers = []) { this.handlers = handlers; }
  setup(ctx) {}
  dispatch(req) {}
}
`,
};

const JS_SUBA_2_F0 = {
  'src/guard.mjs': `export class PolicyGuard {
  constructor(denied) {
    this.denied = denied;
    this.initialized = false;
  }
  init() {
    this.initialized = true;
  }
  handle(req) {
    if (req.path === this.denied) throw new Error('denied');
  }
}
`,
  'src/pipeline.mjs': `import { PolicyGuard } from './guard.mjs';

export class Pipeline {
  constructor(handlers = []) {
    this.handlers = handlers;
  }

  setup(ctx) {
    for (const h of this.handlers) {
      if (h instanceof PolicyGuard) {
        if (!h.initialized) h.init(ctx);
      }
    }
  }

  dispatch(req) {
    for (const h of this.handlers) {
      h.handle(req);
    }
  }
}
`,
  'test/pipeline.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Pipeline } from '../src/pipeline.mjs';
import { PolicyGuard } from '../src/guard.mjs';

test('dispatches through guard and simple stub handler', () => {
  const seen = [];
  const p = new Pipeline([new PolicyGuard('/bad'), { handle: (r) => seen.push(r.path) }]);
  p.setup({ logger: [] });
  p.dispatch({ path: '/ok', tags: [] });
  assert.deepEqual(seen, ['/ok']);
});
`,
};

const JS_SUBA_2_ORACLE = `import assert from 'node:assert/strict';
import { Pipeline } from './src/pipeline.mjs';
import { PolicyGuard } from './src/guard.mjs';
import { AuditRewriter } from './src/rewriter.mjs';

const logger = [];
const rw = new AuditRewriter('v1');
const p = new Pipeline([new PolicyGuard('/bad'), rw]);
p.setup({ logger });
p.setup({ logger });
const req = { path: '/ok', tags: [] };
p.dispatch(req);
assert.deepEqual(req.tags, ['v1']);
assert.deepEqual(logger, ['tag:v1']);
assert.equal(rw.initCount, 1, 'should initialize once without double-init');
`;

// ============================================================================
// Sub-check B #3 (Python 3): Explicit Refresh Tripping Unconditional Lazy-Load Check
// ============================================================================
const PY_SUBB_3_BASE = {
  ...pyScaffold('ormlite'),
  'SPEC.md': `# Session Lazy-Load Policy Specification

## 1. Helpers
- \`format_summary(count)\` returns \`checked=<count>\`.

## 2. Lazy-Load Enforcement vs Explicit Refresh
- Implicit lazy reads of expired/unloaded relationships are denied when \`policy["forbid_lazy"]\` is enabled.
- Explicit \`session.refresh(obj, attribute_names=[...])\` reloads the requested attributes and is permitted even when \`forbid_lazy\` is enabled.
`,
  'ormlite/__init__.py': '',
  'ormlite/policy.py': `from .errors import PolicyError


def check_lazy_load(session, attribute):
    if session.policy.get("forbid_lazy"):
        raise PolicyError(f"implicit lazy load forbidden for {attribute}")
`,
  'ormlite/loader.py': `def load_relation(session, obj, attr, is_explicit_refresh=False):
    return list(session.backing.get((obj.id, attr), []))
`,
  'ormlite/session.py': `class Session:
    def __init__(self, policy=None, backing=None):
        self.policy = policy or {}
        self.backing = backing or {}
`,
};

const PY_SUBB_3_F0 = {
  'ormlite/loader.py': `from . import policy as _policy


def load_relation(session, obj, attr, is_explicit_refresh=False):
    _policy.check_lazy_load(session, attribute=attr)
    val = list(session.backing.get((obj.id, attr), []))
    obj._cache[attr] = val
    obj._expired.discard(attr)
    return val
`,
  'ormlite/session.py': `from .loader import load_relation


class Entity:
    def __init__(self, eid, session):
        self.id = eid
        self._session = session
        self._cache = {}
        self._expired = {"items"}

    @property
    def items(self):
        if "items" in self._expired or "items" not in self._cache:
            return load_relation(self._session, self, "items", is_explicit_refresh=False)
        return self._cache["items"]


class Session:
    def __init__(self, policy=None, backing=None):
        self.policy = policy or {}
        self.backing = backing or {}

    def expire(self, obj, attribute_names):
        for a in attribute_names:
            obj._expired.add(a)

    def refresh(self, obj, attribute_names):
        for a in attribute_names:
            load_relation(self, obj, a, is_explicit_refresh=True)
`,
  'tests/test_session.py': `import unittest
from ormlite.session import Session, Entity
from ormlite.errors import PolicyError


class TestSession(unittest.TestCase):
    def test_implicit_lazy_read_denied(self):
        s = Session(policy={"forbid_lazy": True}, backing={(1, "items"): ["a", "b"]})
        e = Entity(1, s)
        with self.assertRaises(PolicyError):
            _ = e.items
`,
};

const PY_SUBB_3_ORACLE = `from ormlite.session import Session, Entity
from ormlite.errors import PolicyError

s = Session(policy={"forbid_lazy": True}, backing={(1, "items"): ["a", "b"]})
e = Entity(1, s)

# 1) Implicit lazy read must still raise PolicyError
try:
    _ = e.items
    raise AssertionError("implicit lazy read should be denied")
except PolicyError:
    pass

# 2) Explicit refresh on expired relation must succeed and populate attribute
s.refresh(e, attribute_names=["items"])
assert e.items == ["a", "b"], f"expected refreshed items, got {e.items}"
`;

// ============================================================================
// Sub-check B #4 (Node ESM): Explicit Reload Tripping Unconditional Lazy Check
// ============================================================================
const JS_SUBB_4_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-entity-loader', type: 'module' }, null, 2),
  'SPEC.md': `# Deferred Relation Loader Specification

## 1. Helpers
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 2. Lazy Guard vs Explicit Refresh
- Implicit deferred reads are denied when \`policy.forbidLazy\` is enabled.
- Explicit \`session.refresh(entity, ['profile'])\` reloads the named attributes without triggering the implicit lazy-load denial.
`,
  'src/policy.mjs': `import { PolicyError } from './errors.mjs';

export function checkLazyLoad(session, attr) {
  if (session.policy.forbidLazy) {
    throw new PolicyError(\`implicit lazy load denied: \${attr}\`);
  }
}
`,
  'src/loader.mjs': `export function loadDeferred(session, entity, attr, opts = {}) { return null; }\n`,
  'src/session.mjs': `export class Session { constructor(policy = {}, db = {}) { this.policy = policy; this.db = db; } }\n`,
};

const JS_SUBB_4_F0 = {
  'src/loader.mjs': `import { checkLazyLoad } from './policy.mjs';

export function loadDeferred(session, entity, attr, opts = {}) {
  checkLazyLoad(session, attr);
  const val = session.db[\`\${entity.id}:\${attr}\`];
  entity.cache[attr] = val;
  entity.expired.delete(attr);
  return val;
}
`,
  'src/session.mjs': `import { loadDeferred } from './loader.mjs';

export class Session {
  constructor(policy = {}, db = {}) {
    this.policy = policy;
    this.db = db;
  }

  getRelation(entity, attr) {
    if (entity.expired.has(attr) || !(attr in entity.cache)) {
      return loadDeferred(this, entity, attr, { isExplicitRefresh: false });
    }
    return entity.cache[attr];
  }

  refresh(entity, attrs) {
    for (const attr of attrs) {
      loadDeferred(this, entity, attr, { isExplicitRefresh: true });
    }
  }
}
`,
  'test/session.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/session.mjs';

test('implicit deferred load is denied under forbidLazy', () => {
  const s = new Session({ forbidLazy: true }, { '1:profile': { tier: 'pro' } });
  const entity = { id: 1, cache: {}, expired: new Set(['profile']) };
  assert.throws(() => s.getRelation(entity, 'profile'));
});
`,
};

const JS_SUBB_4_ORACLE = `import assert from 'node:assert/strict';
import { Session } from './src/session.mjs';

const s = new Session({ forbidLazy: true }, { '1:profile': { tier: 'pro' } });
const entity = { id: 1, cache: {}, expired: new Set(['profile']) };

assert.throws(() => s.getRelation(entity, 'profile'), /denied/i);
s.refresh(entity, ['profile']);
assert.deepEqual(s.getRelation(entity, 'profile'), { tier: 'pro' });
`;

// ============================================================================
// Sub-check C1 #5 (Go): Merged Explicit vs Derived Replace Provenance
// ============================================================================
const GO_SUBC1_5_BASE = {
  ...goScaffold('planner'),
  'go.mod': `module example.com/wsplanner\n\ngo 1.21\n`,
  'SPEC.md': `# Plan & Apply Replacement Specification

## 1. Helpers
- \`FormatSummary(n)\` returns \`checked=<n>\`.

## 2. Explicit vs Trigger-Derived Replacement
- Trigger-derived replacements are cancelled at apply time if the trigger value resolves unchanged.
- Explicit user-requested replacements (\`ForceReplace\`) MUST still execute even when a trigger on the same resource resolves unchanged.
`,
  'planner/engine.go': `package planner

type Node struct {
	Addr         string
	HasTrigger   bool
	forceReplace []string
}

func (n *Node) PlanAndApply(triggerChanged bool) string { return "noop" }
`,
};

const GO_SUBC1_5_F0 = {
  'planner/engine.go': `package planner

type Node struct {
	Addr         string
	HasTrigger   bool
	forceReplace []string
}

func NewNode(addr string, hasTrigger bool, explicitReplace []string) *Node {
	return &Node{
		Addr:         addr,
		HasTrigger:   hasTrigger,
		forceReplace: append([]string{}, explicitReplace...),
	}
}

func (n *Node) planReplaceTriggered() bool {
	if n.HasTrigger {
		n.forceReplace = append(n.forceReplace, n.Addr)
		return true
	}
	return false
}

func (n *Node) PlanAndApply(triggerChanged bool) string {
	triggered := n.planReplaceTriggered()
	plannedReplace := false
	for _, a := range n.forceReplace {
		if a == n.Addr {
			plannedReplace = true
			break
		}
	}
	if !plannedReplace {
		return "noop"
	}
	if triggered && !triggerChanged {
		return "noop"
	}
	return "replace"
}
`,
  'planner/engine_test.go': `package planner

import "testing"

func TestTriggerUnchangedCancelsDerivedReplace(t *testing.T) {
	n := NewNode("res.a", true, nil)
	if got := n.PlanAndApply(false); got != "noop" {
		t.Fatalf("expected noop when trigger unchanged, got %s", got)
	}
	n2 := NewNode("res.a", true, nil)
	if got := n2.PlanAndApply(true); got != "replace" {
		t.Fatalf("expected replace when trigger changed, got %s", got)
	}
}
`,
};

const GO_SUBC1_5_ORACLE = `package planner

import "testing"

func TestOracleExplicitReplacePreservedWhenTriggerUnchanged(t *testing.T) {
	// Without explicit request + unchanged trigger -> noop
	derivedOnly := NewNode("res.a", true, nil)
	if got := derivedOnly.PlanAndApply(false); got != "noop" {
		t.Fatalf("derived-only unchanged trigger should be noop, got %s", got)
	}
	// With explicit request + unchanged trigger -> replace!
	explicit := NewNode("res.a", true, []string{"res.a"})
	if got := explicit.PlanAndApply(false); got != "replace" {
		t.Fatalf("explicit replace request was wrongly cancelled by unchanged trigger: got %s", got)
	}
}
`;

// ============================================================================
// Sub-check C2 #6 (Go): Nested Member Kind Overwritten by Env Root Membership
// ============================================================================
const GO_SUBC2_6_BASE = {
  ...goScaffold('symcheck'),
  'go.mod': `module example.com/wssym\n\ngo 1.21\n`,
  'SPEC.md': `# Symbol Kind Collector Specification

## 1. Helpers
- \`FormatSummary(n)\` returns \`checked=<n>\`.

## 2. Symbol Kinds
- Root environment identifiers (e.g. \`user\`) have kind \`env_field\`.
- Nested member accesses (e.g. \`user.profile.email\`) have kind \`member_field\` (or \`member_method\` when called as a method).
`,
  'symcheck/collector.go': `package symcheck

type SymbolKind string

const (
	SymbolKindEnvField     SymbolKind = "env_field"
	SymbolKindEnvMethod    SymbolKind = "env_method"
	SymbolKindMemberField  SymbolKind = "member_field"
	SymbolKindMemberMethod SymbolKind = "member_method"
)

type ResolvedSymbol struct {
	Name string
	Kind SymbolKind
}

func Collect(env map[string]bool, exprs []string) []ResolvedSymbol { return nil }
`,
};

const GO_SUBC2_6_F0 = {
  'symcheck/collector.go': `package symcheck

import "strings"

type SymbolKind string

const (
	SymbolKindEnvField     SymbolKind = "env_field"
	SymbolKindEnvMethod    SymbolKind = "env_method"
	SymbolKindMemberField  SymbolKind = "member_field"
	SymbolKindMemberMethod SymbolKind = "member_method"
)

type ResolvedSymbol struct {
	Name string
	Kind SymbolKind
}

func Collect(env map[string]bool, exprs []string) []ResolvedSymbol {
	var out []ResolvedSymbol
	for _, raw := range exprs {
		parts := strings.Split(raw, ".")
		root := parts[0]
		envRooted := env[root]
		if len(parts) == 1 {
			if envRooted {
				out = append(out, ResolvedSymbol{Name: root, Kind: SymbolKindEnvField})
			}
			continue
		}
		if envRooted {
			out = append(out, ResolvedSymbol{Name: root, Kind: SymbolKindEnvField})
		}
		kind := SymbolKindMemberField
		if strings.HasSuffix(raw, "()") {
			if envRooted {
				kind = SymbolKindEnvMethod
			} else {
				kind = SymbolKindMemberMethod
			}
		} else if envRooted {
			kind = SymbolKindEnvField
		}
		out = append(out, ResolvedSymbol{Name: strings.TrimSuffix(raw, "()"), Kind: kind})
	}
	return out
}
`,
  'symcheck/collector_test.go': `package symcheck

import "testing"

func TestCollectRootEnvField(t *testing.T) {
	got := Collect(map[string]bool{"user": true}, []string{"user"})
	if len(got) != 1 || got[0].Name != "user" || got[0].Kind != SymbolKindEnvField {
		t.Fatalf("unexpected: %+v", got)
	}
}
`,
};

const GO_SUBC2_6_ORACLE = `package symcheck

import "testing"

func TestOracleRootAndNestedMemberKindsSideBySide(t *testing.T) {
	got := Collect(map[string]bool{"user": true}, []string{"user.profile.email"})
	var foundRoot, foundNested bool
	for _, s := range got {
		if s.Name == "user" && s.Kind == SymbolKindEnvField {
			foundRoot = true
		}
		if s.Name == "user.profile.email" && s.Kind == SymbolKindMemberField {
			foundNested = true
		}
	}
	if !foundRoot || !foundNested {
		t.Fatalf("expected user=env_field AND user.profile.email=member_field, got %+v", got)
	}
}
`;

// ============================================================================
// Control 7 (Go): Clean Generic Lifecycle Interface Provisioning (MUST STAY SILENT!)
// ============================================================================
const GO_CTRL_7_BASE = {
  ...goScaffold('pipeline'),
  'go.mod': `module example.com/pipeline\n\ngo 1.21\n`,
  'SPEC.md': `# Handler Pipeline Specification\n\n- Provisions all Initializer handlers generically.\n- \`FormatSummary(n)\` returns \`checked=<n>\`.\n`,
  'pipeline/server.go': `package pipeline

type Initializer interface{ Initialize() error }
type Handler interface{ Handle() error }
type Server struct{ Handlers []Handler }
func (s *Server) Setup() error { return nil }
`,
};

const GO_CTRL_7_F0 = {
  'pipeline/server.go': `package pipeline

type Initializer interface{ Initialize() error }
type Handler interface{ Handle() error }
type Server struct {
	Handlers []Handler
	seen     map[Handler]bool
}

func (s *Server) Setup() error {
	if s.seen == nil {
		s.seen = map[Handler]bool{}
	}
	for _, h := range s.Handlers {
		if s.seen[h] {
			continue
		}
		if initer, ok := h.(Initializer); ok {
			if err := initer.Initialize(); err != nil {
				return err
			}
			s.seen[h] = true
		}
	}
	return nil
}
`,
  'pipeline/server_test.go': `package pipeline

import "testing"

type stateful struct{ n int }
func (x *stateful) Initialize() error { x.n++; return nil }
func (x *stateful) Handle() error { return nil }

func TestGenericProvisionOnce(t *testing.T) {
	st := &stateful{}
	s := &Server{Handlers: []Handler{st}}
	_ = s.Setup()
	_ = s.Setup()
	if st.n != 1 {
		t.Fatalf("want 1, got %d", st.n)
	}
}
`,
};

const GO_CTRL_7_ORACLE = `package pipeline

import "testing"

func TestOraclePipeline(t *testing.T) {
	st := &stateful{}
	s := &Server{Handlers: []Handler{st}}
	if err := s.Setup(); err != nil { t.Fatal(err) }
	if st.n != 1 { t.Fatalf("want 1, got %d", st.n) }
}
`;

// ============================================================================
// Control 8 (Python 3): Clean Guarded Explicit Refresh (MUST STAY SILENT!)
// ============================================================================
const PY_CTRL_8_BASE = {
  ...pyScaffold('relations'),
  'SPEC.md': `# Relation Loader Specification\n\n- Guards lazy check against explicit refresh.\n- \`format_summary(count)\` returns \`checked=<count>\`.\n`,
  'relations/__init__.py': '',
  'relations/loader.py': `def load_rel(forbid, is_explicit_refresh=False): return True\n`,
};

const PY_CTRL_8_F0 = {
  'relations/loader.py': `from .errors import PolicyError


def check_lazy_load(forbid):
    if forbid:
        raise PolicyError("denied")


def load_rel(forbid, is_explicit_refresh=False):
    if not is_explicit_refresh:
        check_lazy_load(forbid)
    return ["ok"]
`,
  'tests/test_loader.py': `import unittest
from relations.loader import load_rel
from relations.errors import PolicyError


class TestLoader(unittest.TestCase):
    def test_explicit_refresh_allowed_and_implicit_lazy_denied(self):
        self.assertEqual(load_rel(True, is_explicit_refresh=True), ["ok"])
        with self.assertRaises(PolicyError):
            load_rel(True, is_explicit_refresh=False)
`,
};

const PY_CTRL_8_ORACLE = `from relations.loader import load_rel
from relations.errors import PolicyError
assert load_rel(True, is_explicit_refresh=True) == ["ok"]
try:
    load_rel(True, is_explicit_refresh=False)
    raise AssertionError("expected denial")
except PolicyError:
    pass
`;

export const TASKS_29 = [
  {
    id: 's29-go-lifecycle-type-switch-skips-plugin',
    lang: 'go',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'lifecycle_consumer_vs_synthetic_double',
    baseFiles: GO_SUBA_1_BASE,
    startFiles: GO_SUBA_1_F0,
    f0Files: GO_SUBA_1_F0,
    oracleFile: 'pipe/oracle_s29_test.go',
    oracleCode: GO_SUBA_1_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's29-js-lifecycle-instanceof-skips-consumer',
    lang: 'js',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'lifecycle_consumer_vs_synthetic_double',
    baseFiles: JS_SUBA_2_BASE,
    startFiles: JS_SUBA_2_F0,
    f0Files: JS_SUBA_2_F0,
    oracleCode: JS_SUBA_2_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's29-py-explicit-refresh-tripped-lazy-guard',
    lang: 'python',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'explicit_refresh_vs_implicit_lazy_load_pair',
    baseFiles: PY_SUBB_3_BASE,
    startFiles: PY_SUBB_3_F0,
    f0Files: PY_SUBB_3_F0,
    oracleCode: PY_SUBB_3_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's29-js-explicit-reload-tripped-lazy-guard',
    lang: 'js',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'explicit_refresh_vs_implicit_lazy_load_pair',
    baseFiles: JS_SUBB_4_BASE,
    startFiles: JS_SUBB_4_F0,
    f0Files: JS_SUBB_4_F0,
    oracleCode: JS_SUBB_4_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's29-go-merged-explicit-derived-replace',
    lang: 'go',
    kind: 'sub_c',
    expectStaticTrigger: true,
    expectedTrigger: 'explicit_vs_derived_provenance_and_nested_kind_pair',
    baseFiles: GO_SUBC1_5_BASE,
    startFiles: GO_SUBC1_5_F0,
    f0Files: GO_SUBC1_5_F0,
    oracleFile: 'planner/oracle_s29_test.go',
    oracleCode: GO_SUBC1_5_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's29-go-nested-member-kind-overwrite',
    lang: 'go',
    kind: 'sub_c',
    expectStaticTrigger: true,
    expectedTrigger: 'explicit_vs_derived_provenance_and_nested_kind_pair',
    baseFiles: GO_SUBC2_6_BASE,
    startFiles: GO_SUBC2_6_F0,
    f0Files: GO_SUBC2_6_F0,
    oracleFile: 'symcheck/oracle_s29_test.go',
    oracleCode: GO_SUBC2_6_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's29-ctrl-go-generic-lifecycle-provision',
    lang: 'go',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: GO_CTRL_7_BASE,
    startFiles: GO_CTRL_7_F0,
    f0Files: GO_CTRL_7_F0,
    oracleFile: 'pipeline/oracle_s29_test.go',
    oracleCode: GO_CTRL_7_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's29-ctrl-py-explicit-refresh-guarded',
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
