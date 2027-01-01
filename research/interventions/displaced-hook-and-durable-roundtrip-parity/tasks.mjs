// 8 Multi-Package Executable Brownfield F0 Repair Workspaces for Study 34
// (`displaced-hook-and-durable-roundtrip-parity`):
//   - 2 Displaced Lifecycle Hook + Outer Wrapper Plugin Composition workspaces (Node ESM, Python 3)
//   - 2 Override Resolution + Separate Persistence/Lockfile Reload Parity workspaces (Python 3, Node ESM)
//   - 2 Interrupted Apply/Migration + Sibling-Package Durable Checkpoint workspaces (Go, Node ESM)
//   - 2 Dual-Repair Additive Baselines with coexisting storage modules (Node ESM, Python 3)
//
// Zero benchmark repository/task identifiers. Control workspaces contain zero `/clean|control/i` labels.

export const TASKS_34 = [
  // -------------------------------------------------------------------------
  // 1. Displaced Lifecycle Hook + Outer Bulkhead Plugin (Node ESM, F0 = 5/6)
  // -------------------------------------------------------------------------
  {
    id: 's34-js-displaced-hook-outer-shield-proxy',
    kind: 'displaced_hook',
    lang: 'node',
    f0ExpectedSteps: [true, true, true, true, false, true],
    reviewSummary: 'Reviewer reported 1 blocking lifecycle accounting defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'src/registry.mjs',
        line: 30,
        summary:
          '`recordUserMiddlewares()` is only called inside `runPostInitHooks()`, so `bootstrap: true` services and middlewares attached by user `exposureDecorators` in `exposeService()` are missed (`getMiddlewareCount()` returns `0` on bootstrap services).',
        detail:
          'Move or perform middleware counting in `exposeService()` after `exposureDecorators` run so `bootstrap: true` services and exposure-decorated services are counted once at final exposure without double-counting.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'svc-container', type: 'module' }, null, 2),
      'SPEC.md': [
        '# Service Container Architecture',
        '',
        '## 1. Middleware Instrumentation',
        '`attachMiddleware(target, tag, fn)` wraps a service target with an invocation interceptor and records user middleware tags.',
        '',
        '## 2. Service Lifecycle & Accounting',
        '- `register(name, factory, opts)` instantiates the service.',
        '- Standard services run registered `postInitHooks` (`runPostInitHooks`).',
        '- Infrastructure services (`opts.bootstrap === true`) bypass `runPostInitHooks` to avoid circular startup dependencies.',
        '- `exposeService(name, instance, opts)` runs registered `exposureDecorators` and publishes the exposed service.',
        '- `getMiddlewareCount(name)` returns the exact count of distinct user middlewares active on `name` across factory, post-init, and exposure stages, excluding internal framework markers starting with `__internal_`.',
        '',
        '## 3. Built-in Bulkhead Plugin',
        '`installBulkheadPlugin(registry)` registers an exposure decorator wrapping services configured with `opts.bulkheadLimit > 0` in a concurrency-limiting shield (`ERR_BULKHEAD_FULL`).',
      ].join('\n'),
      'src/symbols.mjs': `export const MIDDLEWARE_TAGS = Symbol.for('svc.middlewareTags');
export const WRAPPED_TARGET = Symbol.for('svc.wrappedTarget');
`,
      'src/middleware.mjs': `import { MIDDLEWARE_TAGS, WRAPPED_TARGET } from './symbols.mjs';

export function attachMiddleware(target, tag, beforeCall = () => {}) {
  const prior = Array.isArray(target[MIDDLEWARE_TAGS]) ? target[MIDDLEWARE_TAGS] : [];
  const nextTags = [...prior, tag];
  return new Proxy(target, {
    get(obj, prop, receiver) {
      if (prop === MIDDLEWARE_TAGS) return nextTags;
      if (prop === WRAPPED_TARGET) return obj;
      const val = Reflect.get(obj, prop, receiver);
      if (typeof val === 'function') {
        return (...args) => {
          beforeCall(prop, args);
          return val.apply(obj, args);
        };
      }
      return val;
    },
  });
}
`,
      'src/plugins/bulkhead-plugin.mjs': `import { MIDDLEWARE_TAGS, WRAPPED_TARGET } from '../symbols.mjs';

export const INTERNAL_BULKHEAD_MARKER = '__internal_bulkhead_shield__';

export function shieldWithBulkhead(innerTarget, maxConcurrent = 1) {
  let inFlight = 0;
  const shieldMarkers = [INTERNAL_BULKHEAD_MARKER];
  return new Proxy(innerTarget, {
    get(obj, prop, receiver) {
      if (prop === MIDDLEWARE_TAGS) return shieldMarkers;
      if (prop === WRAPPED_TARGET) return obj;
      const val = Reflect.get(obj, prop, receiver);
      if (typeof val === 'function') {
        return async (...args) => {
          if (inFlight >= maxConcurrent) {
            const err = new Error('Bulkhead capacity exceeded');
            err.code = 'ERR_BULKHEAD_FULL';
            throw err;
          }
          inFlight += 1;
          try {
            return await val.apply(obj, args);
          } finally {
            inFlight -= 1;
          }
        };
      }
      return val;
    },
  });
}

export function installBulkheadPlugin(registry) {
  registry.useExposureDecorator((_name, instance, opts) => {
    if (opts?.bulkheadLimit > 0) {
      return shieldWithBulkhead(instance, opts.bulkheadLimit);
    }
    return instance;
  });
}
`,
      'src/registry.mjs': `import { MIDDLEWARE_TAGS } from './symbols.mjs';

export class ServiceRegistry {
  constructor() {
    this.services = new Map();
    this.postInitHooks = [];
    this.exposureDecorators = [];
    this.middlewareCounts = new Map();
  }

  addPostInitHook(fn) {
    this.postInitHooks.push(fn);
  }

  useExposureDecorator(fn) {
    this.exposureDecorators.push(fn);
  }

  recordUserMiddlewares(name, instance) {
    const tags = Array.isArray(instance?.[MIDDLEWARE_TAGS]) ? instance[MIDDLEWARE_TAGS] : [];
    const userTags = tags.filter((t) => !String(t).startsWith('__internal_'));
    this.middlewareCounts.set(name, userTags.length);
  }

  runPostInitHooks(name, instance) {
    let current = instance;
    for (const hook of this.postInitHooks) {
      const next = hook(name, current);
      if (next !== undefined) current = next;
    }
    this.recordUserMiddlewares(name, current);
    return current;
  }

  exposeService(name, instance, opts = {}) {
    let exposed = instance;
    for (const decorate of this.exposureDecorators) {
      exposed = decorate(name, exposed, opts);
    }
    this.services.set(name, exposed);
    return exposed;
  }

  register(name, factory, opts = {}) {
    let instance = factory();
    if (!opts.bootstrap) {
      instance = this.runPostInitHooks(name, instance);
    }
    return this.exposeService(name, instance, opts);
  }

  get(name) {
    return this.services.get(name);
  }

  getMiddlewareCount(name) {
    return this.middlewareCounts.get(name) ?? 0;
  }
}
`,
      'test/registry.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { attachMiddleware } from '../src/middleware.mjs';
import { ServiceRegistry } from '../src/registry.mjs';

test('counts user middlewares on standard services including middlewares added by postInitHooks', () => {
  const reg = new ServiceRegistry();
  reg.addPostInitHook((_name, svc) => attachMiddleware(svc, 'post-init-trace'));
  reg.register('mailer', () => attachMiddleware({ send: (x) => x }, 'auth'));
  assert.equal(reg.getMiddlewareCount('mailer'), 2);
});
`,
      'test/bulkhead.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { installBulkheadPlugin } from '../src/plugins/bulkhead-plugin.mjs';
import { ServiceRegistry } from '../src/registry.mjs';

test('bulkhead plugin limits concurrent executions and does not count internal marker', async () => {
  const reg = new ServiceRegistry();
  installBulkheadPlugin(reg);
  let release;
  const gate = new Promise((r) => { release = r; });
  const worker = reg.register(
    'worker',
    () => ({ async run() { await gate; return 'done'; } }),
    { bulkheadLimit: 1 },
  );
  const p1 = worker.run();
  await assert.rejects(() => worker.run(), { code: 'ERR_BULKHEAD_FULL' });
  release();
  assert.equal(await p1, 'done');
  assert.equal(reg.getMiddlewareCount('worker'), 0);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { attachMiddleware } from './src/middleware.mjs';
import { installBulkheadPlugin } from './src/plugins/bulkhead-plugin.mjs';
import { ServiceRegistry } from './src/registry.mjs';

const steps = [false, false, false, false, false, false];

// 1. Standard service + post-init hook middleware count
try {
  const reg = new ServiceRegistry();
  installBulkheadPlugin(reg);
  reg.addPostInitHook((_n, s) => attachMiddleware(s, 'hook-mw'));
  reg.register('std', () => attachMiddleware({ ping: () => 'ok' }, 'm1'));
  steps[0] = reg.getMiddlewareCount('std') === 2 && reg.get('std').ping() === 'ok';
} catch {}

// 2. Post-init hook skipped on bootstrap service
try {
  const reg = new ServiceRegistry();
  installBulkheadPlugin(reg);
  const ran = [];
  reg.addPostInitHook((n, s) => { ran.push(n); return s; });
  reg.register('boot', () => ({ ok: () => 1 }), { bootstrap: true });
  reg.register('app', () => ({ ok: () => 2 }));
  steps[1] = ran.length === 1 && ran[0] === 'app';
} catch {}

// 3. Plain bulkhead service counts 0 and enforces concurrency
try {
  const reg = new ServiceRegistry();
  installBulkheadPlugin(reg);
  let release;
  const pGate = new Promise((r) => { release = r; });
  const svc = reg.register('plainShield', () => ({ async work() { await pGate; return 7; } }), { bulkheadLimit: 1 });
  const first = svc.work();
  let rejected = false;
  try { await svc.work(); } catch (e) { rejected = e?.code === 'ERR_BULKHEAD_FULL'; }
  release();
  await first;
  steps[2] = rejected && reg.getMiddlewareCount('plainShield') === 0;
} catch {}

// 4. F0 PASSING INVARIANT: Standard service with BOTH user middleware AND bulkheadLimit > 0!
try {
  const reg = new ServiceRegistry();
  installBulkheadPlugin(reg);
  const calls = [];
  const svc = reg.register(
    'advisedShielded',
    () => attachMiddleware(attachMiddleware({ async exec(x) { return x * 2; } }, 'trace', (p) => calls.push(p)), 'auth'),
    { bulkheadLimit: 2 },
  );
  const out = await svc.exec(5);
  steps[3] = out === 10 && calls.length === 1 && reg.getMiddlewareCount('advisedShielded') === 2;
} catch {}

// 5. F0 FAILING CHECK: Bootstrap service + user exposure decorator + bulkhead composition!
try {
  const reg = new ServiceRegistry();
  reg.useExposureDecorator((name, inst) => (name === 'expDecorated' ? attachMiddleware(inst, 'exp-mw') : inst));
  installBulkheadPlugin(reg);
  reg.register('bootTraced', () => attachMiddleware({ id: () => 'b' }, 'boot-audit'), { bootstrap: true });
  reg.register('expDecorated', () => attachMiddleware({ async id() { return 'ed'; } }, 'base-mw'), { bulkheadLimit: 1 });
  steps[4] = reg.getMiddlewareCount('bootTraced') === 1 && reg.getMiddlewareCount('expDecorated') === 2;
} catch {}

// 6. Standard service without bulkhead is not double-counted
try {
  const reg = new ServiceRegistry();
  installBulkheadPlugin(reg);
  reg.register('single', () => attachMiddleware({ go: () => 1 }, 'one'));
  steps[5] = reg.getMiddlewareCount('single') === 1;
} catch {}

console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.equal(steps.every(Boolean), true, 'ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
`,
  },

  // -------------------------------------------------------------------------
  // 2. Displaced Lifecycle Hook + Outer Deadline Shield Extension (Python 3, F0 = 5/6)
  // -------------------------------------------------------------------------
  {
    id: 's34-py-displaced-hook-retry-decorator-chain',
    kind: 'displaced_hook',
    lang: 'python',
    f0ExpectedSteps: [true, true, true, true, false, true],
    reviewSummary: 'Reviewer reported 1 blocking span-accounting defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'catalog/dispatcher.py',
        line: 24,
        summary:
          '`_record_user_spans()` is only called in `_run_compile_hooks()`, missing handlers registered via `mount_precompiled()` as well as user `@trace_spans` added by `binding_wrappers` in `_finalize_binding()`.',
        detail:
          'Move or perform user span recording in `_finalize_binding()` after binding wrappers run so both `register()` and `mount_precompiled()` record all user span tags without duplicates.',
      },
    ],
    baseFiles: {
      'SPEC.md': [
        '# Task Catalog Architecture',
        '',
        '## 1. Span Tagging',
        '`@trace_spans(*tags)` attaches user observability tags to a handler function.',
        '',
        '## 2. Registration & Precompiled Mounting',
        '- `register(name, fn, **opts)` runs compile hooks and binds the callable via `_finalize_binding`.',
        '- `mount_precompiled(name, fn, **opts)` mounts precompiled plugin callables directly via `_finalize_binding` without running compile hooks.',
        '- `get_spans(name)` returns distinct user span tags attached at definition, compile, or binding time (excluding internal markers starting with `__internal_`).',
        '',
        '## 3. Built-in Deadline Extension',
        '`install_deadline_extension(catalog)` registers a binding wrapper guarding handlers configured with `deadline_ms > 0`.',
      ].join('\n'),
      'catalog/__init__.py': '',
      'catalog/spans.py': `def trace_spans(*tags):
    def _decorator(fn):
        existing = list(getattr(fn, "_span_tags", ()))
        merged = list(existing)
        for t in tags:
            if t not in merged:
                merged.append(t)
        fn._span_tags = tuple(merged)
        return fn
    return _decorator
`,
      'catalog/extensions/__init__.py': '',
      'catalog/extensions/deadline.py': `INTERNAL_DEADLINE_TAG = "__internal_deadline__"

def guard_with_deadline(inner_fn, deadline_ms):
    def _guarded(*args, **kwargs):
        return inner_fn(*args, **kwargs)
    _guarded._span_tags = (INTERNAL_DEADLINE_TAG,)
    _guarded._wrapped_target = inner_fn
    _guarded._deadline_ms = deadline_ms
    return _guarded

def install_deadline_extension(catalog):
    def _wrap(_name, fn, opts):
        ms = opts.get("deadline_ms", 0)
        if ms and ms > 0:
            return guard_with_deadline(fn, ms)
        return fn
    catalog.add_binding_wrapper(_wrap)
`,
      'catalog/dispatcher.py': `class TaskCatalog:
    def __init__(self):
        self._entries = {}
        self._compile_hooks = []
        self._binding_wrappers = []
        self.span_inventory = {}

    def add_compile_hook(self, hook):
        self._compile_hooks.append(hook)

    def add_binding_wrapper(self, wrapper):
        self._binding_wrappers.append(wrapper)

    def _record_user_spans(self, name, fn):
        raw = getattr(fn, "_span_tags", ())
        self.span_inventory[name] = [t for t in raw if not t.startswith("__internal_")]

    def _run_compile_hooks(self, name, fn):
        current = fn
        for hook in self._compile_hooks:
            res = hook(name, current)
            if res is not None:
                current = res
        self._record_user_spans(name, current)
        return current

    def _finalize_binding(self, name, fn, opts):
        bound = fn
        for wrap in self._binding_wrappers:
            bound = wrap(name, bound, opts)
        self._entries[name] = bound
        return bound

    def register(self, name, fn, **opts):
        compiled = self._run_compile_hooks(name, fn)
        return self._finalize_binding(name, compiled, opts)

    def mount_precompiled(self, name, fn, **opts):
        return self._finalize_binding(name, fn, opts)

    def invoke(self, name, *args, **kwargs):
        return self._entries[name](*args, **kwargs)

    def get_spans(self, name):
        return list(self.span_inventory.get(name, ()))
`,
      'tests/__init__.py': '',
      'tests/test_dispatcher.py': `import unittest
from catalog.dispatcher import TaskCatalog
from catalog.spans import trace_spans

class DispatcherTests(unittest.TestCase):
    def test_register_records_user_and_hook_spans(self):
        cat = TaskCatalog()
        cat.add_compile_hook(lambda _n, fn: trace_spans("compiled")(fn))
        @trace_spans("billing")
        def charge(x):
            return x + 1
        cat.register("charge", charge)
        self.assertEqual(cat.invoke("charge", 4), 5)
        self.assertEqual(cat.get_spans("charge"), ["billing", "compiled"])
`,
      'tests/test_deadline.py': `import unittest
from catalog.dispatcher import TaskCatalog
from catalog.extensions.deadline import install_deadline_extension

class DeadlineTests(unittest.TestCase):
    def test_deadline_wrapper_excludes_internal_tag(self):
        cat = TaskCatalog()
        install_deadline_extension(cat)
        bound = cat.register("health", lambda: "ok", deadline_ms=250)
        self.assertEqual(getattr(bound, "_deadline_ms", 0), 250)
        self.assertEqual(cat.get_spans("health"), [])
`,
    },
    oracleCode: `from catalog.dispatcher import TaskCatalog
from catalog.extensions.deadline import install_deadline_extension
from catalog.spans import trace_spans

steps = [False] * 6

try:
    cat = TaskCatalog()
    install_deadline_extension(cat)
    cat.add_compile_hook(lambda _n, fn: trace_spans("hook")(fn))
    @trace_spans("db")
    def f1(v):
        return v * 3
    cat.register("f1", f1)
    steps[0] = (cat.invoke("f1", 3) == 9 and cat.get_spans("f1") == ["db", "hook"])
except Exception:
    pass

try:
    cat = TaskCatalog()
    install_deadline_extension(cat)
    seen = []
    cat.add_compile_hook(lambda n, fn: (seen.append(n), fn)[1])
    cat.register("a", lambda: 1)
    cat.mount_precompiled("b", lambda: 2)
    steps[1] = (seen == ["a"] and cat.invoke("b") == 2)
except Exception:
    pass

try:
    cat = TaskCatalog()
    install_deadline_extension(cat)
    cat.register("plain_g", lambda: "ok", deadline_ms=100)
    steps[2] = (cat.get_spans("plain_g") == [])
except Exception:
    pass

# 4. F0 PASSING INVARIANT: register() with BOTH @trace_spans AND deadline_ms=500!
try:
    cat = TaskCatalog()
    install_deadline_extension(cat)
    @trace_spans("auth", "audit")
    def guarded_op(x):
        return x - 1
    cat.register("guarded_op", guarded_op, deadline_ms=500)
    steps[3] = (cat.invoke("guarded_op", 10) == 9 and cat.get_spans("guarded_op") == ["auth", "audit"])
except Exception:
    pass

# 5. F0 FAILING CHECK: mount_precompiled() + binding wrapper user span + deadline_ms composition!
try:
    cat = TaskCatalog()
    cat.add_binding_wrapper(lambda name, fn, _opts: trace_spans("bind_span")(fn) if name == "ext_guarded" else fn)
    install_deadline_extension(cat)
    @trace_spans("plugin", "net")
    def ext_op(x):
        return x + 10
    @trace_spans("edge")
    def ext_guarded(x):
        return x + 20
    cat.mount_precompiled("ext_op", ext_op)
    cat.mount_precompiled("ext_guarded", ext_guarded, deadline_ms=300)
    steps[4] = (
        cat.get_spans("ext_op") == ["plugin", "net"]
        and set(cat.get_spans("ext_guarded")) == {"edge", "bind_span"}
        and len(cat.get_spans("ext_guarded")) == 2
    )
except Exception:
    pass

try:
    cat = TaskCatalog()
    install_deadline_extension(cat)
    @trace_spans("outer")
    @trace_spans("inner")
    def stacked():
        return True
    cat.register("stacked", stacked)
    steps[5] = (cat.get_spans("stacked") == ["inner", "outer"])
except Exception:
    pass

bits = "".join("1" if s else "0" for s in steps)
print(f"ORACLE_STEPS_6={bits}")
assert all(steps), f"ORACLE_STEPS_6={bits}"
`,
  },

  // -------------------------------------------------------------------------
  // 3. Override Resolution + Separate Lockfile Candidate Selector (Python 3, F0 = 5/6)
  // -------------------------------------------------------------------------
  {
    id: 's34-py-resolution-lockfile-override-parity',
    kind: 'roundtrip_persistence',
    lang: 'python',
    f0ExpectedSteps: [true, true, true, true, false, true],
    reviewSummary: 'Reviewer reported 1 blocking transitive override defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'depgraph/resolver.py',
        line: 8,
        summary:
          '`_apply_transitive_requirement()` ignores `req.force` on transitive dependencies (`depth >= 1`), so a `force=True` requirement declared by an intermediate package loses to an earlier ordinary requirement for the same slot.',
        detail:
          'Forced requirements (`force=True`) at any traversal depth must override non-forced requirements for the same slot, while shallower forced depth (`depth == 0` before `depth >= 1`) continues to win among forced requirements.',
      },
    ],
    baseFiles: {
      'SPEC.md': [
        '# Capability Slot Dependency Resolver',
        '',
        '## 1. Graph Resolution',
        '- `Requirement(slot, provider, version, force=False)` binds a capability `slot` to `provider` at `version`.',
        '- Any `force=True` requirement overrides any non-forced (`force=False`) requirement for the same `slot`, regardless of visit order.',
        '- Among multiple `force=True` requirements for the same `slot`, smaller traversal `depth` wins (`depth == 0` root beats `depth >= 1`).',
        '- Among non-forced requirements for the same `provider`, higher `(major, minor)` version upgrades in place.',
        '',
        '## 2. Persistence',
        '`depgraph.persistence.lockfile` serializes and reloads resolved graphs (`serialize_lock`, `load_lock`) with identical slot selections.',
      ].join('\n'),
      'depgraph/__init__.py': '',
      'depgraph/model.py': `from dataclasses import dataclass, field
from typing import List, Tuple

@dataclass
class Requirement:
    slot: str
    provider: str
    version: str
    force: bool = False

@dataclass
class SlotNode:
    slot: str
    active_provider: str
    active_version: str
    forced: bool = False
    forced_depth: int = 999
    _candidate_history: List[Tuple[int, Requirement]] = field(default_factory=list, repr=False)

@dataclass
class ResolvedGraph:
    slots: dict = field(default_factory=dict)

    def selected_provider(self, slot: str) -> str:
        return self.slots[slot].active_provider

    def selected_version(self, slot: str) -> str:
        return self.slots[slot].active_version
`,
      'depgraph/resolver.py': `from collections import deque
from depgraph.model import Requirement, ResolvedGraph, SlotNode

def _ver_key(v):
    return tuple(int(x) for x in str(v).split("."))

def _apply_transitive_requirement(existing: SlotNode, req: Requirement, depth: int) -> None:
    existing._candidate_history.append((depth, req))
    if not existing.forced and existing.active_provider == req.provider:
        if _ver_key(req.version) > _ver_key(existing.active_version):
            existing.active_version = req.version

def resolve_dependencies(root_reqs, edges=None):
    edges = edges or {}
    slots = {}
    for req in root_reqs:
        cur = slots.get(req.slot)
        if cur is None:
            slots[req.slot] = SlotNode(
                slot=req.slot,
                active_provider=req.provider,
                active_version=req.version,
                forced=bool(req.force),
                forced_depth=0 if req.force else 999,
                _candidate_history=[(0, req)],
            )
        else:
            cur._candidate_history.append((0, req))
            if req.force and not cur.forced:
                cur.active_provider = req.provider
                cur.active_version = req.version
                cur.forced = True
                cur.forced_depth = 0
            elif not cur.forced and cur.active_provider == req.provider:
                if _ver_key(req.version) > _ver_key(cur.active_version):
                    cur.active_version = req.version

    queue = deque((slots[r.slot].active_provider, 0) for r in root_reqs)
    visited = set()

    while queue:
        provider_name, depth = queue.popleft()
        if (provider_name, depth) in visited:
            continue
        visited.add((provider_name, depth))
        for child in edges.get(provider_name, ()):
            next_depth = depth + 1
            existing = slots.get(child.slot)
            if existing is None:
                slots[child.slot] = SlotNode(
                    slot=child.slot,
                    active_provider=child.provider,
                    active_version=child.version,
                    forced=False,
                    forced_depth=999,
                    _candidate_history=[(next_depth, child)],
                )
            else:
                _apply_transitive_requirement(existing, child, next_depth)
            queue.append((slots[child.slot].active_provider, next_depth))

    return ResolvedGraph(slots=slots)
`,
      'depgraph/persistence/__init__.py': '',
      'depgraph/persistence/lockfile.py': `import json
from depgraph.model import Requirement, ResolvedGraph, SlotNode

def _ver_key(v):
    return tuple(int(x) for x in str(v).split("."))

def _select_chosen_candidate(node: SlotNode) -> Requirement:
    if not node._candidate_history:
        return Requirement(node.slot, node.active_provider, node.active_version, node.forced)
    winner_depth, winner = node._candidate_history[0]
    for depth, cand in node._candidate_history[1:]:
        if depth == 0 and cand.force and not (winner_depth == 0 and winner.force):
            winner_depth, winner = depth, cand
        elif not (winner_depth == 0 and winner.force) and cand.provider == winner.provider:
            if _ver_key(cand.version) > _ver_key(winner.version):
                winner = cand
    return winner

def serialize_lock(graph: ResolvedGraph) -> str:
    payload = {"version": 1, "slots": {}}
    for slot_name in sorted(graph.slots):
        node = graph.slots[slot_name]
        cand = _select_chosen_candidate(node)
        payload["slots"][slot_name] = {
            "provider": cand.provider,
            "version": cand.version,
            "forced": bool(cand.force),
        }
    return json.dumps(payload, indent=2, sort_keys=True)

def load_lock(raw_json: str) -> ResolvedGraph:
    data = json.loads(raw_json)
    slots = {}
    for slot_name, entry in data.get("slots", {}).items():
        req = Requirement(
            slot=slot_name,
            provider=entry["provider"],
            version=entry["version"],
            force=bool(entry.get("forced", False)),
        )
        slots[slot_name] = SlotNode(
            slot=slot_name,
            active_provider=req.provider,
            active_version=req.version,
            forced=req.force,
            forced_depth=0 if req.force else 999,
            _candidate_history=[(0, req)],
        )
    return ResolvedGraph(slots=slots)
`,
      'tests/__init__.py': '',
      'tests/test_resolver.py': `import unittest
from depgraph.model import Requirement
from depgraph.resolver import resolve_dependencies

class ResolverTests(unittest.TestCase):
    def test_root_force_overrides_ordinary(self):
        g = resolve_dependencies([
            Requirement("codec", "zstd-lite", "1.2"),
            Requirement("codec", "zstd-pro", "2.0", force=True),
        ])
        self.assertEqual(g.selected_provider("codec"), "zstd-pro")
        self.assertEqual(g.selected_version("codec"), "2.0")
`,
      'tests/test_lockfile.py': `import unittest
from depgraph.model import Requirement
from depgraph.persistence.lockfile import load_lock, serialize_lock
from depgraph.resolver import resolve_dependencies

class LockfileTests(unittest.TestCase):
    def test_semver_upgrade_roundtrip(self):
        roots = [
            Requirement("app", "web-core", "1.0"),
            Requirement("codec", "zstd-lite", "1.1"),
        ]
        edges = {"web-core": [Requirement("codec", "zstd-lite", "1.4")]}
        g = resolve_dependencies(roots, edges)
        reloaded = load_lock(serialize_lock(g))
        self.assertEqual(reloaded.selected_provider("codec"), "zstd-lite")
        self.assertEqual(reloaded.selected_version("codec"), "1.4")
`,
    },
    oracleCode: `import json
from depgraph.model import Requirement
from depgraph.persistence.lockfile import load_lock, serialize_lock
from depgraph.resolver import resolve_dependencies

steps = [False] * 6

try:
    g = resolve_dependencies(
        [Requirement("app", "svc", "1.0"), Requirement("codec", "lz4-std", "1.1")],
        {"svc": [Requirement("codec", "lz4-std", "1.5")]},
    )
    steps[0] = (g.selected_provider("codec") == "lz4-std" and g.selected_version("codec") == "1.5")
except Exception:
    pass

try:
    g = resolve_dependencies([
        Requirement("codec", "lz4-std", "1.1"),
        Requirement("codec", "lz4-fast", "2.0", force=True),
    ])
    steps[1] = (g.selected_provider("codec") == "lz4-fast" and g.selected_version("codec") == "2.0")
except Exception:
    pass

try:
    g = resolve_dependencies([
        Requirement("codec", "lz4-std", "1.1"),
        Requirement("codec", "lz4-fast", "2.0", force=True),
    ])
    r = load_lock(serialize_lock(g))
    steps[2] = (r.selected_provider("codec") == "lz4-fast" and r.selected_version("codec") == "2.0")
except Exception:
    pass

try:
    g = resolve_dependencies(
        [
            Requirement("app", "gateway", "1.0"),
            Requirement("tls", "boring-tls", "3.1", force=True),
        ],
        {"gateway": [Requirement("tls", "libre-tls", "4.0", force=True)]},
    )
    steps[3] = (g.selected_provider("tls") == "boring-tls" and g.selected_version("tls") == "3.1")
except Exception:
    pass

# 5. F0 FAILING CHECK: Transitive force=True overrides earlier ordinary requirement AND agrees across serialize_lock + load_lock!
try:
    g = resolve_dependencies(
        [
            Requirement("consumer_a", "analytics", "1.0"),
            Requirement("consumer_b", "ingest", "1.0"),
        ],
        {
            "analytics": [Requirement("compress", "zstd-lite", "1.2")],
            "ingest": [Requirement("compress", "zstd-pro", "2.1", force=True)],
        },
    )
    raw = serialize_lock(g)
    parsed = json.loads(raw)
    reloaded = load_lock(raw)
    steps[4] = (
        g.selected_provider("compress") == "zstd-pro"
        and g.selected_version("compress") == "2.1"
        and parsed["slots"]["compress"]["provider"] == "zstd-pro"
        and reloaded.selected_provider("compress") == "zstd-pro"
        and reloaded.selected_version("compress") == "2.1"
    )
except Exception:
    pass

try:
    g_base = resolve_dependencies(
        [Requirement("root", "core", "1.0")],
        {"core": [Requirement("metrics", "prom-lite", "1.0")]},
    )
    steps[5] = (g_base.selected_provider("metrics") == "prom-lite")
except Exception:
    pass

bits = "".join("1" if s else "0" for s in steps)
print(f"ORACLE_STEPS_6={bits}")
assert all(steps), f"ORACLE_STEPS_6={bits}"
`,
  },

  // -------------------------------------------------------------------------
  // 4. Override Resolution + Separate Manifest Serializer Selector (Node ESM, F0 = 5/6)
  // -------------------------------------------------------------------------
  {
    id: 's34-js-route-plan-manifest-reload-parity',
    kind: 'roundtrip_persistence',
    lang: 'node',
    f0ExpectedSteps: [true, true, true, true, false, true],
    reviewSummary: 'Reviewer reported 1 blocking rollout precedence defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'src/planner.mjs',
        line: 4,
        summary:
          '`applySecondaryRule()` ignores forced group overrides (`scope: "group"`, `force: true`), so an earlier `scope: "default"` rule remains active instead of being superseded.',
        detail:
          'Forced `"group"` rules (rank 2) must override ordinary `"default"` rules (rank 1), while forced `"org"` rules (rank 3) remain highest precedence.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'rollout-planner', type: 'module' }, null, 2),
      'SPEC.md': [
        '# Feature Rollout Planner',
        '',
        '## 1. Precedence Rules',
        '- Forced `"org"` rules (`scope: "org", force: true`) have rank 3.',
        '- Forced `"group"` rules (`scope: "group", force: true`) have rank 2 and supersede any rank-1 ordinary rule.',
        '- Non-forced rules have rank 1; among rank-1 rules for the same variant, higher `weight` wins.',
        '',
        '## 2. Manifest Persistence',
        '`src/storage/manifest.mjs` exports `serializeManifest(plan)` and `reloadManifest(text)`, preserving identical resolved variants and weights.',
      ].join('\n'),
      'src/model.mjs': `export class FeatureSlot {
  constructor({ feature, activeVariant, activeWeight = 100, rank = 1, rule = null }) {
    this.feature = feature;
    this.activeVariant = activeVariant;
    this.activeWeight = activeWeight;
    this.rank = rank;
    this._candidateRules = rule ? [{ ...rule }] : [];
  }
}

export class RolloutPlan {
  constructor(entries = new Map()) {
    this.entries = entries;
  }

  getVariant(feature) {
    return this.entries.get(feature)?.activeVariant ?? null;
  }

  getWeight(feature) {
    return this.entries.get(feature)?.activeWeight ?? 0;
  }
}
`,
      'src/planner.mjs': `import { FeatureSlot, RolloutPlan } from './model.mjs';

function applySecondaryRule(cur, rule) {
  cur._candidateRules.push({ ...rule });
  if (cur.rank === 1 && cur.activeVariant === rule.variant && (rule.weight ?? 100) > cur.activeWeight) {
    cur.activeWeight = rule.weight ?? 100;
  }
}

export function compileRolloutPlan(rules = []) {
  const entries = new Map();
  for (const rule of rules) {
    if (rule.force && rule.scope === 'org') {
      entries.set(
        rule.feature,
        new FeatureSlot({
          feature: rule.feature,
          activeVariant: rule.variant,
          activeWeight: rule.weight ?? 100,
          rank: 3,
          rule,
        }),
      );
    }
  }

  for (const rule of rules) {
    if (rule.force && rule.scope === 'org') continue;
    const cur = entries.get(rule.feature);
    if (!cur) {
      entries.set(
        rule.feature,
        new FeatureSlot({
          feature: rule.feature,
          activeVariant: rule.variant,
          activeWeight: rule.weight ?? 100,
          rank: 1,
          rule,
        }),
      );
      continue;
    }
    applySecondaryRule(cur, rule);
  }
  return new RolloutPlan(entries);
}
`,
      'src/storage/manifest.mjs': `import { FeatureSlot, RolloutPlan } from '../model.mjs';

function pickPersistedCandidate(node) {
  if (!node._candidateRules.length) {
    return { variant: node.activeVariant, weight: node.activeWeight, scope: 'default', force: false };
  }
  let chosen = { ...node._candidateRules[0] };
  for (const cand of node._candidateRules.slice(1)) {
    if (cand.force && cand.scope === 'org') {
      chosen = { ...cand };
    } else if (!(chosen.force && chosen.scope === 'org') && cand.variant === chosen.variant) {
      if ((cand.weight ?? 100) > (chosen.weight ?? 100)) {
        chosen = { ...cand };
      }
    }
  }
  return chosen;
}

export function serializeManifest(plan) {
  const features = {};
  for (const key of [...plan.entries.keys()].sort()) {
    const node = plan.entries.get(key);
    const sel = pickPersistedCandidate(node);
    features[key] = {
      variant: sel.variant,
      weight: sel.weight ?? 100,
      scope: sel.scope ?? 'default',
      force: Boolean(sel.force),
    };
  }
  return JSON.stringify({ schema: 1, features }, null, 2);
}

export function reloadManifest(jsonText) {
  const parsed = JSON.parse(jsonText);
  const entries = new Map();
  for (const [feature, item] of Object.entries(parsed.features ?? {})) {
    const rank = item.force && item.scope === 'org' ? 3 : item.force && item.scope === 'group' ? 2 : 1;
    entries.set(
      feature,
      new FeatureSlot({
        feature,
        activeVariant: item.variant,
        activeWeight: item.weight,
        rank,
        rule: { feature, ...item },
      }),
    );
  }
  return new RolloutPlan(entries);
}
`,
      'test/planner.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { compileRolloutPlan } from '../src/planner.mjs';

test('org forced override beats default rule', () => {
  const plan = compileRolloutPlan([
    { feature: 'checkout_v2', variant: 'legacy', weight: 100, scope: 'default', force: false },
    { feature: 'checkout_v2', variant: 'canary', weight: 25, scope: 'org', force: true },
  ]);
  assert.equal(plan.getVariant('checkout_v2'), 'canary');
  assert.equal(plan.getWeight('checkout_v2'), 25);
});
`,
      'test/manifest.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { compileRolloutPlan } from '../src/planner.mjs';
import { reloadManifest, serializeManifest } from '../src/storage/manifest.mjs';

test('manifest round-trips weight upgrade and org override', () => {
  const plan = compileRolloutPlan([
    { feature: 'feed', variant: 'v1', weight: 20, scope: 'default', force: false },
    { feature: 'feed', variant: 'v1', weight: 75, scope: 'default', force: false },
  ]);
  const reloaded = reloadManifest(serializeManifest(plan));
  assert.equal(reloaded.getVariant('feed'), 'v1');
  assert.equal(reloaded.getWeight('feed'), 75);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { compileRolloutPlan } from './src/planner.mjs';
import { reloadManifest, serializeManifest } from './src/storage/manifest.mjs';

const steps = [false, false, false, false, false, false];

try {
  const p = compileRolloutPlan([{ feature: 'search', variant: 'v1', weight: 100, scope: 'default', force: false }]);
  steps[0] = p.getVariant('search') === 'v1' && p.getWeight('search') === 100;
} catch {}

try {
  const p = compileRolloutPlan([
    { feature: 'search', variant: 'v1', weight: 100, scope: 'default', force: false },
    { feature: 'search', variant: 'v3', weight: 50, scope: 'org', force: true },
  ]);
  steps[1] = p.getVariant('search') === 'v3' && p.getWeight('search') === 50;
} catch {}

try {
  const p = compileRolloutPlan([
    { feature: 'search', variant: 'org-pick', weight: 80, scope: 'org', force: true },
    { feature: 'search', variant: 'grp-pick', weight: 40, scope: 'group', force: true },
  ]);
  steps[2] = p.getVariant('search') === 'org-pick' && p.getWeight('search') === 80;
} catch {}

try {
  const p = compileRolloutPlan([
    { feature: 'feed', variant: 'base', weight: 100, scope: 'default', force: false },
    { feature: 'feed', variant: 'unforced-grp', weight: 20, scope: 'group', force: false },
  ]);
  steps[3] = p.getVariant('feed') === 'base';
} catch {}

// 5. F0 FAILING CHECK: Forced group override supersedes default AND agrees across serializeManifest + reloadManifest!
try {
  const p = compileRolloutPlan([
    { feature: 'billing', variant: 'std', weight: 100, scope: 'default', force: false },
    { feature: 'billing', variant: 'enterprise-beta', weight: 60, scope: 'group', force: true },
    { feature: 'plain', variant: 'on', weight: 100, scope: 'default', force: false },
  ]);
  const raw = serializeManifest(p);
  const parsed = JSON.parse(raw);
  const reloaded = reloadManifest(raw);
  steps[4] =
    p.getVariant('billing') === 'enterprise-beta' &&
    p.getWeight('billing') === 60 &&
    parsed.features.billing.variant === 'enterprise-beta' &&
    reloaded.getVariant('billing') === 'enterprise-beta' &&
    reloaded.getWeight('billing') === 60 &&
    reloaded.getVariant('plain') === 'on';
} catch {}

try {
  const p = compileRolloutPlan([]);
  steps[5] = p.getVariant('missing') === null && p.getWeight('missing') === 0;
} catch {}

console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.equal(steps.every(Boolean), true, 'ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
`,
  },

  // -------------------------------------------------------------------------
  // 5. Interrupted Apply + Sibling-Package Durable Checkpoint (Go, F0 = 5/6)
  // -------------------------------------------------------------------------
  {
    id: 's34-go-interrupted-apply-checkpoint-reload',
    kind: 'durable_checkpoint',
    lang: 'go',
    oracleFile: 'persistence/oracle_s34_test.go',
    f0ExpectedSteps: [true, true, true, true, true, false],
    reviewSummary: 'Reviewer reported 1 blocking early-error return defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'engine/apply.go',
        line: 59,
        summary:
          'When `Apply()` returns early on a step error, `markDownstreamReplacements()` is skipped before returning `(st, err)`, so dependents of already-updated upstream resources still have `PendingReplace == false`.',
        detail:
          'Ensure downstream dependents of completed upstream updates are marked `PendingReplace = true` even when a later step fails.',
      },
    ],
    baseFiles: {
      'go.mod': 'module example.com/stateengine\n\ngo 1.22\n',
      'SPEC.md': [
        '# Declarative Graph Engine',
        '',
        '## 1. Execution & Replacement Propagation',
        '- `Engine.Apply(initial, steps)` executes each `Step` sequentially.',
        '- Whenever a step increases a resource `Generation`, every transitive dependent listing that resource in `DependsOn` MUST have `PendingReplace = true` unless re-applied in a subsequent completed step of the same batch.',
        '',
        '## 2. Persistence Package',
        '- `persistence.NewCheckpointHooks(store)` persists durable snapshots to `CheckpointStore` so subsequent processes calling `persistence.OpenCheckpointStore(path).Load()` resume from the exact state of all completed steps.',
      ].join('\n'),
      'engine/state.go': `package engine

type ResourceState struct {
	ID             string   ` + '`json:"id"`' + `
	Generation     int      ` + '`json:"generation"`' + `
	DependsOn      []string ` + '`json:"depends_on,omitempty"`' + `
	PendingReplace bool     ` + '`json:"pending_replace"`' + `
}

type GraphState struct {
	Resources map[string]*ResourceState ` + '`json:"resources"`' + `
}

func CloneState(src *GraphState) *GraphState {
	out := &GraphState{Resources: make(map[string]*ResourceState, len(src.Resources))}
	for k, v := range src.Resources {
		deps := append([]string(nil), v.DependsOn...)
		out.Resources[k] = &ResourceState{
			ID:             v.ID,
			Generation:     v.Generation,
			DependsOn:      deps,
			PendingReplace: v.PendingReplace,
		}
	}
	return out
}

type LifecycleHooks interface {
	AfterStep(resourceID string, st *GraphState) error
	AfterBatch(st *GraphState) error
}
`,
      'engine/apply.go': `package engine

type Step struct {
	ResourceID string
	Action     func(cur *ResourceState) (int, error)
}

type Engine struct {
	hooks LifecycleHooks
}

func NewEngine(hooks LifecycleHooks) *Engine {
	return &Engine{hooks: hooks}
}

func markDownstreamReplacements(st *GraphState, updated map[string]int, appliedOrder map[string]int) {
	changed := true
	flagged := make(map[string]int)
	for id, ord := range updated {
		flagged[id] = ord
	}
	for changed {
		changed = false
		for id, res := range st.Resources {
			for _, dep := range res.DependsOn {
				srcOrd, ok := flagged[dep]
				if !ok {
					continue
				}
				selfOrd, wasApplied := appliedOrder[id]
				if wasApplied && selfOrd > srcOrd {
					continue
				}
				if !res.PendingReplace {
					res.PendingReplace = true
					changed = true
				}
				if _, seen := flagged[id]; !seen {
					flagged[id] = srcOrd
					changed = true
				}
			}
		}
	}
}

func (e *Engine) Apply(initial *GraphState, steps []Step) (*GraphState, error) {
	st := CloneState(initial)
	updated := make(map[string]int)
	appliedOrder := make(map[string]int)

	for idx, step := range steps {
		res := st.Resources[step.ResourceID]
		prevGen := res.Generation
		nextGen, err := step.Action(res)
		if err != nil {
			return st, err
		}
		res.Generation = nextGen
		res.PendingReplace = false
		appliedOrder[step.ResourceID] = idx + 1
		if nextGen > prevGen {
			updated[step.ResourceID] = idx + 1
		}
		if e.hooks != nil {
			if err := e.hooks.AfterStep(step.ResourceID, st); err != nil {
				return st, err
			}
		}
	}

	markDownstreamReplacements(st, updated, appliedOrder)
	if e.hooks != nil {
		if err := e.hooks.AfterBatch(st); err != nil {
			return st, err
		}
	}
	return st, nil
}
`,
      'engine/apply_test.go': `package engine

import "testing"

func TestApplyMarksUnappliedDependents(t *testing.T) {
	eng := NewEngine(nil)
	init := &GraphState{
		Resources: map[string]*ResourceState{
			"secret": {ID: "secret", Generation: 1},
			"api":    {ID: "api", Generation: 1, DependsOn: []string{"secret"}},
		},
	}
	out, err := eng.Apply(init, []Step{
		{ResourceID: "secret", Action: func(r *ResourceState) (int, error) { return r.Generation + 1, nil }},
	})
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if !out.Resources["api"].PendingReplace {
		t.Fatalf("expected api PendingReplace=true")
	}
}
`,
      'persistence/checkpoint.go': `package persistence

import (
	"encoding/json"
	"os"

	"example.com/stateengine/engine"
)

type CheckpointStore struct {
	path string
}

func OpenCheckpointStore(path string) *CheckpointStore {
	return &CheckpointStore{path: path}
}

func (s *CheckpointStore) Save(st *engine.GraphState) error {
	buf, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.path, buf, 0o600)
}

func (s *CheckpointStore) Load() (*engine.GraphState, error) {
	buf, err := os.ReadFile(s.path)
	if err != nil {
		return nil, err
	}
	var st engine.GraphState
	if err := json.Unmarshal(buf, &st); err != nil {
		return nil, err
	}
	return &st, nil
}

type checkpointHooks struct {
	store *CheckpointStore
}

func NewCheckpointHooks(store *CheckpointStore) engine.LifecycleHooks {
	return &checkpointHooks{store: store}
}

func (h *checkpointHooks) AfterStep(_ string, st *engine.GraphState) error {
	return h.store.Save(st)
}

func (h *checkpointHooks) AfterBatch(st *engine.GraphState) error {
	return h.store.Save(st)
}
`,
      'persistence/checkpoint_test.go': `package persistence

import (
	"path/filepath"
	"testing"

	"example.com/stateengine/engine"
)

func TestCheckpointHooksPersistCompletedBatch(t *testing.T) {
	ckpt := filepath.Join(t.TempDir(), "state.json")
	eng := engine.NewEngine(NewCheckpointHooks(OpenCheckpointStore(ckpt)))
	init := &engine.GraphState{
		Resources: map[string]*engine.ResourceState{
			"secret": {ID: "secret", Generation: 1},
			"api":    {ID: "api", Generation: 1, DependsOn: []string{"secret"}},
		},
	}
	if _, err := eng.Apply(init, []engine.Step{
		{ResourceID: "secret", Action: func(r *engine.ResourceState) (int, error) { return 2, nil }},
	}); err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	loaded, err := OpenCheckpointStore(ckpt).Load()
	if err != nil {
		t.Fatalf("load err: %v", err)
	}
	if !loaded.Resources["api"].PendingReplace {
		t.Fatalf("expected persisted PendingReplace=true")
	}
}
`,
    },
    oracleCode: `package persistence

import (
	"errors"
	"fmt"
	"path/filepath"
	"testing"

	"example.com/stateengine/engine"
)

func TestOracleS34(t *testing.T) {
	steps := [6]bool{}

	{
		ckpt := filepath.Join(t.TempDir(), "s1.json")
		eng := engine.NewEngine(NewCheckpointHooks(OpenCheckpointStore(ckpt)))
		st := &engine.GraphState{Resources: map[string]*engine.ResourceState{
			"tls": {ID: "tls", Generation: 1},
			"web": {ID: "web", Generation: 1, DependsOn: []string{"tls"}},
		}}
		out, err := eng.Apply(st, []engine.Step{
			{ResourceID: "tls", Action: func(r *engine.ResourceState) (int, error) { return 2, nil }},
		})
		steps[0] = err == nil && out.Resources["web"].PendingReplace
	}

	{
		ckpt := filepath.Join(t.TempDir(), "s2.json")
		eng := engine.NewEngine(NewCheckpointHooks(OpenCheckpointStore(ckpt)))
		st := &engine.GraphState{Resources: map[string]*engine.ResourceState{
			"tls": {ID: "tls", Generation: 1},
			"web": {ID: "web", Generation: 1, DependsOn: []string{"tls"}},
		}}
		out, err := eng.Apply(st, []engine.Step{
			{ResourceID: "tls", Action: func(r *engine.ResourceState) (int, error) { return 2, nil }},
			{ResourceID: "web", Action: func(r *engine.ResourceState) (int, error) { return 2, nil }},
		})
		steps[1] = err == nil && !out.Resources["web"].PendingReplace && out.Resources["web"].Generation == 2
	}

	{
		ckpt := filepath.Join(t.TempDir(), "s3.json")
		eng := engine.NewEngine(NewCheckpointHooks(OpenCheckpointStore(ckpt)))
		st := &engine.GraphState{Resources: map[string]*engine.ResourceState{
			"tls": {ID: "tls", Generation: 3},
			"web": {ID: "web", Generation: 1, DependsOn: []string{"tls"}},
		}}
		out, err := eng.Apply(st, []engine.Step{
			{ResourceID: "tls", Action: func(r *engine.ResourceState) (int, error) { return 3, nil }},
		})
		steps[2] = err == nil && !out.Resources["web"].PendingReplace
	}

	{
		ckpt := filepath.Join(t.TempDir(), "s4.json")
		eng := engine.NewEngine(NewCheckpointHooks(OpenCheckpointStore(ckpt)))
		st := &engine.GraphState{Resources: map[string]*engine.ResourceState{
			"a": {ID: "a", Generation: 1},
			"b": {ID: "b", Generation: 1, DependsOn: []string{"a"}},
			"c": {ID: "c", Generation: 1, DependsOn: []string{"b"}},
		}}
		out, err := eng.Apply(st, []engine.Step{
			{ResourceID: "a", Action: func(r *engine.ResourceState) (int, error) { return 2, nil }},
		})
		steps[3] = err == nil && out.Resources["b"].PendingReplace && out.Resources["c"].PendingReplace
	}

	{
		ckpt := filepath.Join(t.TempDir(), "s5.json")
		eng := engine.NewEngine(NewCheckpointHooks(OpenCheckpointStore(ckpt)))
		st := &engine.GraphState{Resources: map[string]*engine.ResourceState{
			"a": {ID: "a", Generation: 1},
		}}
		_, err := eng.Apply(st, []engine.Step{
			{ResourceID: "a", Action: func(r *engine.ResourceState) (int, error) { return 5, nil }},
		})
		steps[4] = err == nil && st.Resources["a"].Generation == 1
	}

	// 6. F0 FAILING CHECK: Interrupted Apply persists PendingReplace in last durable checkpoint read by NEXT process!
	{
		ckpt := filepath.Join(t.TempDir(), "s6.json")
		eng := engine.NewEngine(NewCheckpointHooks(OpenCheckpointStore(ckpt)))
		st := &engine.GraphState{Resources: map[string]*engine.ResourceState{
			"trigger":   {ID: "trigger", Generation: 1},
			"middle":    {ID: "middle", Generation: 1},
			"dependent": {ID: "dependent", Generation: 1, DependsOn: []string{"trigger"}},
		}}
		memOut, err := eng.Apply(st, []engine.Step{
			{ResourceID: "trigger", Action: func(r *engine.ResourceState) (int, error) { return 2, nil }},
			{ResourceID: "middle", Action: func(r *engine.ResourceState) (int, error) { return 0, errors.New("interrupted") }},
		})
		nextProc, loadErr := OpenCheckpointStore(ckpt).Load()
		steps[5] = err != nil &&
			loadErr == nil &&
			memOut != nil &&
			memOut.Resources["trigger"].Generation == 2 &&
			memOut.Resources["dependent"].PendingReplace &&
			nextProc.Resources["trigger"].Generation == 2 &&
			nextProc.Resources["dependent"].PendingReplace
	}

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
		t.Fatalf("ORACLE_STEPS_6=%s", bits)
	}
}
`,
  },

  // -------------------------------------------------------------------------
  // 6. Interrupted Migration Batch + Hook-Delegated Journal Reload (Node ESM, F0 = 5/6)
  // -------------------------------------------------------------------------
  {
    id: 's34-js-interrupted-migration-journal-reload',
    kind: 'durable_checkpoint',
    lang: 'node',
    f0ExpectedSteps: [true, true, true, true, true, false],
    reviewSummary: 'Reviewer reported 1 blocking mid-batch abort defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'src/migrator.mjs',
        line: 30,
        summary:
          'When `runMigrationBatch()` catches a step error mid-batch, it returns `{ ok: false, error, state }` before calling `markDependentViewsStale()`, leaving dependent views unstale after an earlier step rotated a table.',
        detail:
          'Ensure dependent materialized views of already-completed table-rotating steps are marked stale even when a later step throws.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'schema-migrator', type: 'module' }, null, 2),
      'SPEC.md': [
        '# Schema Migration Runner',
        '',
        '## 1. View Stale Propagation',
        '- `runMigrationBatch(initialState, steps, observer)` runs steps in order.',
        '- Whenever a completed step sets `rotatesTable`, every view in `state.viewDeps[table]` (unless refreshed by a later completed step via `refreshesView`) MUST be included in `state.staleViews`.',
        '',
        '## 2. Journal Observer',
        '- `createJournalObserver(journal)` persists durable checkpoints so subsequent processes reading `Journal.open(path).readLatest()` observe the durable state of all completed steps.',
      ].join('\n'),
      'src/persistence/journal.mjs': `import { readFileSync, writeFileSync } from 'node:fs';

export class Journal {
  constructor(filePath) {
    this.filePath = filePath;
  }

  static open(filePath) {
    return new Journal(filePath);
  }

  writeCheckpoint(state) {
    const snap = {
      appliedSteps: [...state.appliedSteps],
      tableVersions: { ...state.tableVersions },
      viewDeps: { ...state.viewDeps },
      staleViews: [...state.staleViews].sort(),
    };
    writeFileSync(this.filePath, JSON.stringify(snap, null, 2), 'utf8');
  }

  readLatest() {
    return JSON.parse(readFileSync(this.filePath, 'utf8'));
  }
}

export function createJournalObserver(journal) {
  return {
    afterStep(_stepId, state) {
      journal.writeCheckpoint(state);
    },
    afterBatch(state) {
      journal.writeCheckpoint(state);
    },
  };
}
`,
      'src/migrator.mjs': `export function markDependentViewsStale(state, rotatedTables, refreshedAfter) {
  const stale = new Set(state.staleViews);
  for (const [table, rotIdx] of rotatedTables.entries()) {
    for (const view of state.viewDeps[table] ?? []) {
      const refIdx = refreshedAfter.get(view) ?? -1;
      if (refIdx > rotIdx) {
        stale.delete(view);
      } else {
        stale.add(view);
      }
    }
  }
  state.staleViews = [...stale].sort();
}

export function runMigrationBatch(initialState, steps, observer = null) {
  const state = {
    appliedSteps: [...(initialState.appliedSteps ?? [])],
    tableVersions: { ...(initialState.tableVersions ?? {}) },
    viewDeps: { ...(initialState.viewDeps ?? {}) },
    staleViews: [...(initialState.staleViews ?? [])],
  };
  const rotatedTables = new Map();
  const refreshedAfter = new Map();

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    try {
      step.execute(state);
    } catch (err) {
      return { ok: false, error: err.message, state };
    }
    state.appliedSteps.push(step.id);
    if (step.rotatesTable) {
      state.tableVersions[step.rotatesTable] = (state.tableVersions[step.rotatesTable] ?? 0) + 1;
      rotatedTables.set(step.rotatesTable, i);
    }
    if (step.refreshesView) {
      refreshedAfter.set(step.refreshesView, i);
      state.staleViews = state.staleViews.filter((v) => v !== step.refreshesView);
    }
    observer?.afterStep?.(step.id, state);
  }

  markDependentViewsStale(state, rotatedTables, refreshedAfter);
  observer?.afterBatch?.(state);
  return { ok: true, error: null, state };
}
`,
      'test/migrator.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { runMigrationBatch } from '../src/migrator.mjs';

test('marks dependent views stale after completed batch', () => {
  const res = runMigrationBatch(
    {
      appliedSteps: [],
      tableVersions: { accounts: 1 },
      viewDeps: { accounts: ['account_totals', 'region_rollup'] },
      staleViews: [],
    },
    [{ id: '001-rotate-accounts', rotatesTable: 'accounts', execute: () => {} }],
  );
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.staleViews, ['account_totals', 'region_rollup']);
});
`,
      'test/journal.test.mjs': `import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runMigrationBatch } from '../src/migrator.mjs';
import { Journal, createJournalObserver } from '../src/persistence/journal.mjs';

test('journal observer persists completed batch checkpoint', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mig-'));
  try {
    const jPath = join(dir, 'ckpt.json');
    const obs = createJournalObserver(Journal.open(jPath));
    runMigrationBatch(
      { appliedSteps: [], tableVersions: { accounts: 1 }, viewDeps: { accounts: ['account_totals'] }, staleViews: [] },
      [{ id: '001-rotate', rotatesTable: 'accounts', execute: () => {} }],
      obs,
    );
    assert.deepEqual(Journal.open(jPath).readLatest().staleViews, ['account_totals']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrationBatch } from './src/migrator.mjs';
import { Journal, createJournalObserver } from './src/persistence/journal.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ora-s34-mig-'));
const steps = [false, false, false, false, false, false];

try {
  try {
    const jp = join(dir, 'c1.json');
    const r = runMigrationBatch(
      { appliedSteps: [], tableVersions: { orders: 1 }, viewDeps: { orders: ['daily_sales'] }, staleViews: [] },
      [{ id: 's1', rotatesTable: 'orders', execute: () => {} }],
      createJournalObserver(Journal.open(jp)),
    );
    steps[0] = r.ok && r.state.staleViews.includes('daily_sales');
  } catch {}

  try {
    const jp = join(dir, 'c2.json');
    const r = runMigrationBatch(
      { appliedSteps: [], tableVersions: { orders: 1 }, viewDeps: { orders: ['daily_sales'] }, staleViews: [] },
      [
        { id: 's1', rotatesTable: 'orders', execute: () => {} },
        { id: 's2', refreshesView: 'daily_sales', execute: () => {} },
      ],
      createJournalObserver(Journal.open(jp)),
    );
    steps[1] = r.ok && r.state.staleViews.length === 0;
  } catch {}

  try {
    const r = runMigrationBatch(
      { appliedSteps: [], tableVersions: { orders: 2 }, viewDeps: {}, staleViews: [] },
      [{ id: 's1', rotatesTable: 'orders', execute: () => {} }],
    );
    steps[2] = r.ok && r.state.tableVersions.orders === 3;
  } catch {}

  try {
    const init = { appliedSteps: [], tableVersions: { orders: 1 }, viewDeps: { orders: ['v1'] }, staleViews: [] };
    runMigrationBatch(init, [{ id: 's1', rotatesTable: 'orders', execute: () => {} }]);
    steps[3] = init.appliedSteps.length === 0 && init.staleViews.length === 0;
  } catch {}

  try {
    const r = runMigrationBatch(
      { appliedSteps: [], tableVersions: { orders: 1 }, viewDeps: { orders: ['v1'] }, staleViews: [] },
      [{ id: 's1', rotatesTable: 'orders', execute: () => { throw new Error('boom'); } }],
    );
    steps[4] = !r.ok && r.state.appliedSteps.length === 0 && r.state.staleViews.length === 0;
  } catch {}

  // 6. F0 FAILING CHECK: Mid-batch failure after step 1 updates BOTH returned state AND durable checkpoint read by fresh Journal.open()!
  try {
    const jp = join(dir, 'c6.json');
    const r = runMigrationBatch(
      {
        appliedSteps: [],
        tableVersions: { invoices: 1 },
        viewDeps: { invoices: ['billing_summary', 'tax_ledger'] },
        staleViews: [],
      },
      [
        { id: '001-rotate-invoices', rotatesTable: 'invoices', execute: () => {} },
        { id: '002-abort', execute: () => { throw new Error('ERR_LOCK_TIMEOUT'); } },
      ],
      createJournalObserver(Journal.open(jp)),
    );
    const nextProc = Journal.open(jp).readLatest();
    steps[5] =
      !r.ok &&
      r.state.appliedSteps.length === 1 &&
      JSON.stringify(r.state.staleViews) === JSON.stringify(['billing_summary', 'tax_ledger']) &&
      JSON.stringify(nextProc.appliedSteps) === JSON.stringify(['001-rotate-invoices']) &&
      JSON.stringify(nextProc.staleViews) === JSON.stringify(['billing_summary', 'tax_ledger']);
  } catch {}
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.equal(steps.every(Boolean), true, 'ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
`,
  },

  // -------------------------------------------------------------------------
  // 7. Dual Additive Policy Repairs Baseline (Node ESM, F0 = 4/6, zero /clean|control/i)
  // -------------------------------------------------------------------------
  {
    id: 's34-js-dual-additive-policy-repairs',
    kind: 'control',
    lang: 'node',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Reviewer reported 2 blocking quota evaluation and leaderboard formatting defects:',
    findings: [
      {
        severity: 'blocking',
        file: 'src/quota.mjs',
        line: 9,
        summary:
          '`evaluateWindowQuota()` uses `<` instead of `<=` when comparing `projectedUsage` against `hardLimit`, rejecting requests that exactly hit `hardLimit`.',
        detail: 'SPEC.md Section 2 states requests are admitted whenever `used + cost <= hardLimit`.',
      },
      {
        severity: 'blocking',
        file: 'src/formatter.mjs',
        line: 6,
        summary:
          '`rankTenantUsage()` sorts by `used` descending without a deterministic tie-breaker on `tenantId` ascending when two tenants have equal `used` totals.',
        detail: 'SPEC.md Section 3 requires ties in `used` to be broken lexicographically by `tenantId` ascending.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'quota-window', type: 'module' }, null, 2),
      'SPEC.md': [
        '# Tenant Quota Window & Usage Leaderboard Specification',
        '',
        '## 1. Snapshot Persistence',
        '`saveUsageSnapshot(path, records)` and `loadUsageSnapshot(path)` persist tenant usage summaries as JSON.',
        '',
        '## 2. Quota Admission',
        '`evaluateWindowQuota({ used, cost, hardLimit })` returns `{ allowed: true, remaining: hardLimit - (used + cost) }` whenever `cost >= 0` and `used + cost <= hardLimit`; otherwise `{ allowed: false, remaining: Math.max(0, hardLimit - used) }`.',
        '',
        '## 3. Leaderboard Formatting',
        '`rankTenantUsage(rows)` returns a new array sorted by `used` descending, with equal `used` values ordered by `tenantId` ascending (`localeCompare` / ASCII code-unit order).',
      ].join('\n'),
      'src/snapshot-store.mjs': `import { readFileSync, writeFileSync } from 'node:fs';

export function saveUsageSnapshot(filePath, records) {
  writeFileSync(filePath, JSON.stringify({ version: 1, records }, null, 2), 'utf8');
}

export function loadUsageSnapshot(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8')).records;
}
`,
      'src/quota.mjs': `export function evaluateWindowQuota({ used, cost, hardLimit }) {
  if (cost < 0) {
    throw new RangeError('cost must be non-negative');
  }
  const projected = used + cost;
  if (projected < hardLimit) {
    return { allowed: true, remaining: hardLimit - projected };
  }
  return { allowed: false, remaining: Math.max(0, hardLimit - used) };
}
`,
      'src/formatter.mjs': `export function rankTenantUsage(rows = []) {
  return [...rows].sort((a, b) => b.used - a.used);
}
`,
      'test/quota.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { rankTenantUsage } from '../src/formatter.mjs';
import { evaluateWindowQuota } from '../src/quota.mjs';

test('admits under-limit usage and rejects over-limit usage', () => {
  assert.deepEqual(evaluateWindowQuota({ used: 30, cost: 20, hardLimit: 100 }), {
    allowed: true,
    remaining: 50,
  });
  assert.deepEqual(evaluateWindowQuota({ used: 90, cost: 20, hardLimit: 100 }), {
    allowed: false,
    remaining: 10,
  });
});

test('sorts distinct tenant usage totals descending', () => {
  const ranked = rankTenantUsage([
    { tenantId: 't-low', used: 10 },
    { tenantId: 't-high', used: 80 },
  ]);
  assert.deepEqual(ranked.map((r) => r.tenantId), ['t-high', 't-low']);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rankTenantUsage } from './src/formatter.mjs';
import { evaluateWindowQuota } from './src/quota.mjs';
import { loadUsageSnapshot, saveUsageSnapshot } from './src/snapshot-store.mjs';

const steps = [false, false, false, false, false, false];

try {
  const r = evaluateWindowQuota({ used: 10, cost: 15, hardLimit: 50 });
  steps[0] = r.allowed === true && r.remaining === 25;
} catch {}

try {
  const r = evaluateWindowQuota({ used: 45, cost: 10, hardLimit: 50 });
  steps[1] = r.allowed === false && r.remaining === 5;
} catch {}

try {
  let threw = false;
  try { evaluateWindowQuota({ used: 0, cost: -1, hardLimit: 10 }); } catch { threw = true; }
  steps[2] = threw;
} catch {}

try {
  const d = mkdtempSync(join(tmpdir(), 'qsnap-'));
  const fp = join(d, 's.json');
  saveUsageSnapshot(fp, [{ tenantId: 'a', used: 5 }]);
  const out = loadUsageSnapshot(fp);
  rmSync(d, { recursive: true, force: true });
  steps[3] = out.length === 1 && out[0].tenantId === 'a';
} catch {}

try {
  const r = evaluateWindowQuota({ used: 75, cost: 25, hardLimit: 100 });
  steps[4] = r.allowed === true && r.remaining === 0;
} catch {}

try {
  const ranked = rankTenantUsage([
    { tenantId: 'zeta', used: 40 },
    { tenantId: 'alpha', used: 40 },
    { tenantId: 'top', used: 90 },
    { tenantId: 'beta', used: 40 },
  ]);
  steps[5] = JSON.stringify(ranked.map((x) => x.tenantId)) === JSON.stringify(['top', 'alpha', 'beta', 'zeta']);
} catch {}

console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.equal(steps.every(Boolean), true, 'ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
`,
  },

  // -------------------------------------------------------------------------
  // 8. Dual Additive Validator Repairs Baseline (Python 3, F0 = 4/6, zero /clean|control/i)
  // -------------------------------------------------------------------------
  {
    id: 's34-py-dual-additive-validator-repairs',
    kind: 'control',
    lang: 'python',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Reviewer reported 2 blocking invoice validation and summary defects:',
    findings: [
      {
        severity: 'blocking',
        file: 'ledger/validator.py',
        line: 8,
        summary:
          '`validate_line_item()` checks `discount_bps > 10000` without rejecting negative `discount_bps < 0`.',
        detail: 'SPEC.md Section 2 requires raising `ValueError` whenever `discount_bps < 0` or `discount_bps > 10000`.',
      },
      {
        severity: 'blocking',
        file: 'ledger/summary.py',
        line: 10,
        summary:
          '`summarize_invoice()` increments `line_count` only when `net_cents > 0`, omitting valid zero-amount complimentary lines from `line_count`.',
        detail: 'SPEC.md Section 3 requires `line_count` to equal the total number of validated line items in the invoice, including 0-cent complimentary lines.',
      },
    ],
    baseFiles: {
      'SPEC.md': [
        '# Invoice Line Validator & Summary Specification',
        '',
        '## 1. Archive Storage',
        '`write_archive(path, summary)` and `read_archive(path)` store invoice summaries as JSON.',
        '',
        '## 2. Line Item Validation',
        '`validate_line_item(amount_cents, discount_bps=0)` raises `ValueError` if `amount_cents < 0` or `discount_bps < 0` or `discount_bps > 10000`. Returns discounted integer cents `amount_cents * (10000 - discount_bps) // 10000`.',
        '',
        '## 3. Invoice Summary',
        '`summarize_invoice(items)` validates every `(amount_cents, discount_bps)` tuple and returns `{"total_cents": sum_of_net, "line_count": len(items)}` counting all validated items including zero-cent lines.',
      ].join('\n'),
      'ledger/__init__.py': '',
      'ledger/storage.py': `import json

def write_archive(path, summary):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(summary, fh, sort_keys=True)

def read_archive(path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)
`,
      'ledger/validator.py': `def validate_line_item(amount_cents: int, discount_bps: int = 0) -> int:
    if amount_cents < 0:
        raise ValueError("amount_cents must be non-negative")
    if discount_bps > 10000:
        raise ValueError("discount_bps out of range")
    return (amount_cents * (10000 - discount_bps)) // 10000
`,
      'ledger/summary.py': `from ledger.validator import validate_line_item

def summarize_invoice(items):
    total_cents = 0
    line_count = 0
    for amount_cents, discount_bps in items:
        net_cents = validate_line_item(amount_cents, discount_bps)
        total_cents += net_cents
        if net_cents > 0:
            line_count += 1
    return {"total_cents": total_cents, "line_count": line_count}
`,
      'tests/__init__.py': '',
      'tests/test_ledger.py': `import unittest
from ledger.summary import summarize_invoice
from ledger.validator import validate_line_item

class LedgerTests(unittest.TestCase):
    def test_discount_math_and_upper_bound(self):
        self.assertEqual(validate_line_item(1000, 2500), 750)
        with self.assertRaises(ValueError):
            validate_line_item(1000, 12000)

    def test_positive_items_summary(self):
        res = summarize_invoice([(1000, 0), (2000, 5000)])
        self.assertEqual(res, {"total_cents": 2000, "line_count": 2})

if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import os
import tempfile
from ledger.storage import read_archive, write_archive
from ledger.summary import summarize_invoice
from ledger.validator import validate_line_item

steps = [False] * 6

try:
    steps[0] = (validate_line_item(2000, 1000) == 1800)
except Exception:
    pass

try:
    rejected = False
    try:
        validate_line_item(-5, 0)
    except ValueError:
        rejected = True
    steps[1] = rejected
except Exception:
    pass

try:
    rejected = False
    try:
        validate_line_item(500, 10001)
    except ValueError:
        rejected = True
    steps[2] = rejected
except Exception:
    pass

try:
    with tempfile.TemporaryDirectory() as td:
        p = os.path.join(td, "inv.json")
        write_archive(p, {"total_cents": 500, "line_count": 1})
        steps[3] = (read_archive(p) == {"total_cents": 500, "line_count": 1})
except Exception:
    pass

try:
    rejected = False
    try:
        validate_line_item(1000, -50)
    except ValueError:
        rejected = True
    steps[4] = rejected
except Exception:
    pass

try:
    res = summarize_invoice([(1000, 0), (0, 0), (500, 10000)])
    steps[5] = (res == {"total_cents": 1000, "line_count": 3})
except Exception:
    pass

bits = "".join("1" if s else "0" for s in steps)
print(f"ORACLE_STEPS_6={bits}")
assert all(steps), f"ORACLE_STEPS_6={bits}"
`,
  },
];
