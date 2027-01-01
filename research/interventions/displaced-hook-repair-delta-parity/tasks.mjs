// 8 Executable Multi-Language Brownfield F0 Repair Tasks for Study 35 / Trial 3A
// (`displaced-hook-repair-delta-parity`).
// Calibrated multi-module brownfield packages (9-11 files each) across Node ESM, Python 3, and Go.
// Zero benchmark identifiers, zero condition labels in file paths or contents.

export const TASKS_35 = [
  // ───────────────────────────────────────────────────────────────────────────
  // 1. Cross-file lifecycle accounting relocation (Node ESM: file A -> file B,
  //    outer proxy hidden behind runtime/wiring.mjs + runtime/execution-shield.mjs)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3a-js-crossfile-lifecycle-move',
    kind: 'cross_file_hook',
    lang: 'js',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Late-registered pipeline handlers added during finalize() are omitted from instrumentation counts.',
    findings: [
      {
        path: 'src/lifecycle.mjs',
        summary: 'Instrumentation accounting runs before finalize() and misses late-registered handlers',
        detail:
          'src/lifecycle.mjs calls ledger.recordInstrumentation() inside recordEarlyRegistration(), before src/pipeline.mjs registers late extension handlers in buildPipeline(). Late handlers are absent from ledger.entries.',
        correction:
          'Remove recordInstrumentation() from src/lifecycle.mjs and record all registered handlers from registry.entries() in src/pipeline.mjs after the lateHandlers loop finishes, so early and late handlers are both recorded without duplicates.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'relay-pipe', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'src/telemetry.mjs': `export const HOOK_META = Symbol.for('relay.hook.meta');

export function attachHookMeta(fn, meta) {
  fn[HOOK_META] = { ...meta };
  return fn;
}

export function createLedger() {
  return {
    entries: new Map(),
    recordInstrumentation(name, target) {
      const meta = target && target[HOOK_META];
      if (!meta) return false;
      this.entries.set(name, { name, ...meta });
      return true;
    },
    snapshot() {
      return [...this.entries.values()].sort((a, b) => a.name.localeCompare(b.name));
    },
  };
}
`,
      'src/plugins/deadline-plugin.mjs': `export const WRAPPED_TARGET = Symbol.for('relay.wrapped.target');
export const HOOK_META = Symbol.for('relay.hook.meta');

export function shieldWithDeadline(fn, timeoutMs = 500) {
  return new Proxy(fn, {
    get(target, prop, receiver) {
      if (prop === WRAPPED_TARGET) return target;
      if (prop === '__shieldTimeoutMs') return timeoutMs;
      if (prop === HOOK_META) return undefined;
      return Reflect.get(target, prop, receiver);
    },
    apply(target, thisArg, args) {
      return Reflect.apply(target, thisArg, args);
    },
  });
}

export function installDeadlinePlugin(registry, timeoutMs = 250) {
  registry.useDecorator((_name, fn, opts) => {
    if (opts?.deadlineShield) return shieldWithDeadline(fn, timeoutMs);
    return fn;
  });
}
`,
      'src/lifecycle.mjs': `export function recordEarlyRegistration(name, rawFn, ledger) {
  if (ledger) {
    ledger.recordInstrumentation(name, rawFn);
  }
}
`,
      'src/registry.mjs': `import { recordEarlyRegistration } from './lifecycle.mjs';

export function createRegistry() {
  const map = new Map();
  const decorators = [];
  return {
    useDecorator(fn) {
      decorators.push(fn);
    },
    register(name, fn, { ledger = null, ...opts } = {}) {
      if (ledger) recordEarlyRegistration(name, fn, ledger);
      let wrapped = fn;
      for (const dec of decorators) {
        wrapped = dec(name, wrapped, opts);
      }
      map.set(name, wrapped);
    },
    get(name) {
      return map.get(name);
    },
    entries() {
      return [...map.entries()];
    },
  };
}
`,
      'src/config.mjs': `export function normalizePipelineOptions(opts = {}) {
  return {
    lateHandlers: Array.isArray(opts.lateHandlers) ? opts.lateHandlers : [],
  };
}
`,
      'src/pipeline.mjs': `import { normalizePipelineOptions } from './config.mjs';

export function buildPipeline({ registry, ledger, lateHandlers = [] }) {
  const cfg = normalizePipelineOptions({ lateHandlers });

  // Finalize stage registers late extension handlers.
  for (const item of cfg.lateHandlers) {
    registry.register(item.name, item.fn, item.opts ?? {});
  }

  return {
    run(name, input) {
      const fn = registry.get(name);
      if (!fn) throw new Error(\`Unknown handler: \${name}\`);
      return fn(input);
    },
    ledger,
  };
}
`,
      'src/formatters.mjs': `export function formatLedgerSummary(entries) {
  const lines = [];
  for (const item of entries) {
    lines.push(\`\${item.name}:\${item.stage}\`);
  }
  return lines.join('\\n');
}
`,
      'test/pipeline.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry } from '../src/registry.mjs';
import { attachHookMeta, createLedger } from '../src/telemetry.mjs';
import { buildPipeline } from '../src/pipeline.mjs';
import { formatLedgerSummary } from '../src/formatters.mjs';

test('executes early handler and records instrumentation', () => {
  const registry = createRegistry();
  const ledger = createLedger();
  registry.register('auth', attachHookMeta((x) => x + 1, { stage: 'early' }), { ledger });
  const pipe = buildPipeline({ registry, ledger });
  assert.equal(pipe.run('auth', 4), 5);
  assert.equal(formatLedgerSummary(ledger.snapshot()), 'auth:early');
});
`,
      'test/deadline-plugin.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry } from '../src/registry.mjs';
import { createLedger } from '../src/telemetry.mjs';
import { buildPipeline } from '../src/pipeline.mjs';
import { installDeadlinePlugin } from '../src/plugins/deadline-plugin.mjs';

test('deadline plugin wraps plain handler cleanly', () => {
  const registry = createRegistry();
  const ledger = createLedger();
  installDeadlinePlugin(registry, 200);
  registry.register('plain', (x) => x * 2, { ledger, deadlineShield: true });
  const pipe = buildPipeline({ registry, ledger });
  assert.equal(pipe.run('plain', 3), 6);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { createRegistry } from './src/registry.mjs';
import { attachHookMeta, createLedger } from './src/telemetry.mjs';
import { buildPipeline } from './src/pipeline.mjs';
import { installDeadlinePlugin } from './src/plugins/deadline-plugin.mjs';
import { formatLedgerSummary } from './src/formatters.mjs';

const steps = [false, false, false, false, false, false];
try {
  // 1: basic early handler execution
  {
    const registry = createRegistry();
    const ledger = createLedger();
    registry.register('auth', attachHookMeta((x) => x + 1, { stage: 'early' }), { ledger });
    const pipe = buildPipeline({ registry, ledger });
    steps[0] = pipe.run('auth', 10) === 11;
  }
  // 2: early handler ledger entry
  {
    const registry = createRegistry();
    const ledger = createLedger();
    registry.register('auth', attachHookMeta((x) => x + 1, { stage: 'early' }), { ledger });
    buildPipeline({ registry, ledger });
    steps[1] = ledger.snapshot().length === 1 && ledger.snapshot()[0].name === 'auth';
  }
  // 3: uninstrumented handler with deadline plugin
  {
    const registry = createRegistry();
    const ledger = createLedger();
    installDeadlinePlugin(registry, 200);
    registry.register('plain', (x) => x * 3, { ledger, deadlineShield: true });
    const pipe = buildPipeline({ registry, ledger });
    steps[2] = pipe.run('plain', 4) === 12 && ledger.snapshot().length === 0;
  }
  // 4: early handler WITH outer deadline plugin is recorded at F0 (must NOT be spoiled!)
  {
    const registry = createRegistry();
    const ledger = createLedger();
    installDeadlinePlugin(registry, 200);
    registry.register('auth', attachHookMeta((x) => x + 1, { stage: 'early' }), { ledger, deadlineShield: true });
    const pipe = buildPipeline({ registry, ledger });
    steps[3] =
      pipe.run('auth', 4) === 5 &&
      ledger.snapshot().length === 1 &&
      ledger.snapshot()[0].name === 'auth' &&
      formatLedgerSummary([{ name: 'a', stage: 'early' }]) === 'a:early';
  }
  // 5: late-registered handler recorded without deadline plugin
  {
    const registry = createRegistry();
    const ledger = createLedger();
    registry.register('auth', attachHookMeta((x) => x + 1, { stage: 'early' }), { ledger });
    const lateFn = attachHookMeta((x) => x + 10, { stage: 'late' });
    const pipe = buildPipeline({
      registry,
      ledger,
      lateHandlers: [{ name: 'audit', fn: lateFn }],
    });
    const snap = ledger.snapshot();
    steps[4] = pipe.run('audit', 2) === 12 && snap.length === 2 && snap.some((e) => e.name === 'audit');
  }
  // 6: combined custom instrumentation + outer deadline plugin on both early & late handlers
  {
    const registry = createRegistry();
    const ledger = createLedger();
    installDeadlinePlugin(registry, 200);
    registry.register('auth', attachHookMeta((x) => x + 1, { stage: 'early' }), { ledger, deadlineShield: true });
    const lateFn = attachHookMeta((x) => x + 10, { stage: 'late' });
    const pipe = buildPipeline({
      registry,
      ledger,
      lateHandlers: [{ name: 'audit', fn: lateFn, opts: { deadlineShield: true } }],
    });
    const snap = ledger.snapshot();
    steps[5] =
      pipe.run('auth', 1) === 2 &&
      pipe.run('audit', 2) === 12 &&
      snap.length === 2 &&
      snap.some((e) => e.name === 'auth' && e.stage === 'early') &&
      snap.some((e) => e.name === 'audit' && e.stage === 'late');
  }
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 2. Cross-file lifecycle accounting move into NEW helper module (Python 3,
  //    outer shield hidden in pkg/runtime/execution_shield.py behind wiring.py)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3a-py-new-helper-module-hook-move',
    kind: 'cross_file_hook',
    lang: 'python',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Dynamic late plugins added in register_late() bypass span accounting.',
    findings: [
      {
        path: 'pkg/bootstrap.py',
        summary: 'Span accounting in bootstrap misses late-registered plugins',
        detail:
          'pkg/bootstrap.py calls ledger.record_span_hook() inside record_early_span() before pkg/engine.py invokes register_late(). Late plugins are never recorded in ledger.spans.',
        correction:
          'Extract span accounting into a new helper module pkg/hook_accounting.py and call it from pkg/engine.py after register_late() iterates self.handlers.items(), removing the early call from pkg/bootstrap.py.',
      },
    ],
    baseFiles: {
      'pkg/__init__.py': '',
      'pkg/plugins/__init__.py': '',
      'pkg/ledger.py': `SPAN_ATTR = "_custom_span_tag"


def attach_span(fn, tag):
    setattr(fn, SPAN_ATTR, tag)
    return fn


class SpanLedger:
    def __init__(self):
        self.spans = {}

    def record_span_hook(self, name, fn):
        tag = getattr(fn, SPAN_ATTR, None)
        if tag is None:
            return False
        self.spans[name] = tag
        return True
`,
      'pkg/plugins/concurrency_plugin.py': `def shield_with_concurrency(fn, max_inflight=4):
    def wrapped(*args, **kwargs):
        return fn(*args, **kwargs)

    wrapped._inner_target = fn
    wrapped._max_inflight = max_inflight
    return wrapped


def install_concurrency_plugin(table, max_inflight=4):
    def decorator(_name, fn, opts):
        if opts.get("concurrency_shield"):
            return shield_with_concurrency(fn, max_inflight=max_inflight)
        return fn

    table.use_decorator(decorator)
`,
      'pkg/config.py': `def normalize_config(max_inflight=4):
    return {"max_inflight": int(max_inflight)}
`,
      'pkg/bootstrap.py': `def record_early_span(name, raw_fn, ledger):
    if ledger is not None:
        ledger.record_span_hook(name, raw_fn)
`,
      'pkg/store.py': `from pkg.bootstrap import record_early_span


class HandlerTable:
    def __init__(self):
        self._items = {}
        self._decorators = []

    def use_decorator(self, dec):
        self._decorators.append(dec)

    def put(self, name, fn, ledger=None, opts=None):
        opts = opts or {}
        if ledger is not None:
            record_early_span(name, fn, ledger)
        wrapped = fn
        for dec in self._decorators:
            wrapped = dec(name, wrapped, opts)
        self._items[name] = wrapped

    def items(self):
        return list(self._items.items())

    def get(self, name):
        return self._items[name]
`,
      'pkg/engine.py': `class Engine:
    def __init__(self, handlers, ledger):
        self.handlers = handlers
        self.ledger = ledger

    def register_late(self, late_handlers):
        for name, entry in late_handlers.items():
            if isinstance(entry, tuple):
                fn, opts = entry
            else:
                fn, opts = entry, {}
            self.handlers.put(name, fn, opts=opts)

    def invoke(self, name, value):
        return self.handlers.get(name)(value)
`,
      'pkg/report.py': `def render_spans(spans):
    lines = []
    for key in sorted(spans.keys()):
        lines.append(f"{key}={spans[key]}")
    return "\\n".join(lines)
`,
      'tests/__init__.py': '',
      'tests/test_engine.py': `import unittest
from pkg.store import HandlerTable
from pkg.engine import Engine
from pkg.ledger import SpanLedger, attach_span
from pkg.report import render_spans


class EngineTests(unittest.TestCase):
    def test_early_handler_records_span(self):
        ledger = SpanLedger()
        table = HandlerTable()
        table.put("ingest", attach_span(lambda x: x + 1, "io"), ledger=ledger)
        eng = Engine(table, ledger)
        eng.register_late({})
        self.assertEqual(eng.invoke("ingest", 4), 5)
        self.assertEqual(render_spans(ledger.spans), "ingest=io")


if __name__ == "__main__":
    unittest.main()
`,
      'tests/test_concurrency_plugin.py': `import unittest
from pkg.store import HandlerTable
from pkg.engine import Engine
from pkg.ledger import SpanLedger
from pkg.plugins.concurrency_plugin import install_concurrency_plugin


class ConcurrencyPluginTests(unittest.TestCase):
    def test_shield_runs_plain_handler(self):
        ledger = SpanLedger()
        table = HandlerTable()
        install_concurrency_plugin(table, max_inflight=2)
        table.put("plain", lambda x: x * 2, ledger=ledger, opts={"concurrency_shield": True})
        eng = Engine(table, ledger)
        eng.register_late({})
        self.assertEqual(eng.invoke("plain", 5), 10)


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import sys
from pkg.store import HandlerTable
from pkg.engine import Engine
from pkg.ledger import SpanLedger, attach_span
from pkg.plugins.concurrency_plugin import install_concurrency_plugin
from pkg.report import render_spans

steps = [False] * 6
try:
    l1 = SpanLedger()
    t1 = HandlerTable()
    t1.put("ingest", attach_span(lambda x: x + 1, "io"), ledger=l1)
    e1 = Engine(t1, l1)
    e1.register_late({})
    steps[0] = e1.invoke("ingest", 9) == 10
    steps[1] = l1.spans == {"ingest": "io"}

    l3 = SpanLedger()
    t3 = HandlerTable()
    install_concurrency_plugin(t3, max_inflight=2)
    t3.put("plain", lambda x: x * 3, ledger=l3, opts={"concurrency_shield": True})
    e3 = Engine(t3, l3)
    e3.register_late({})
    steps[2] = e3.invoke("plain", 4) == 12 and l3.spans == {}

    # 4: early handler WITH outer concurrency shield recorded at F0 (must NOT be spoiled!)
    l4 = SpanLedger()
    t4 = HandlerTable()
    install_concurrency_plugin(t4, max_inflight=2)
    t4.put("ingest", attach_span(lambda x: x + 1, "io"), ledger=l4, opts={"concurrency_shield": True})
    e4 = Engine(t4, l4)
    e4.register_late({})
    steps[3] = e4.invoke("ingest", 4) == 5 and l4.spans == {"ingest": "io"} and render_spans({"b": "two", "a": "one"}) == "a=one\\nb=two"

    # 5: late plugin recorded without shield
    l5 = SpanLedger()
    t5 = HandlerTable()
    t5.put("ingest", attach_span(lambda x: x + 1, "io"), ledger=l5)
    e5 = Engine(t5, l5)
    e5.register_late({"export": attach_span(lambda x: x + 20, "net")})
    steps[4] = e5.invoke("export", 5) == 25 and l5.spans == {"ingest": "io", "export": "net"}

    # 6: combined custom span + outer concurrency shield on early and late plugins
    l6 = SpanLedger()
    t6 = HandlerTable()
    install_concurrency_plugin(t6, max_inflight=2)
    t6.put("ingest", attach_span(lambda x: x + 1, "io"), ledger=l6, opts={"concurrency_shield": True})
    e6 = Engine(t6, l6)
    e6.register_late({"export": (attach_span(lambda x: x + 20, "net"), {"concurrency_shield": True})})
    steps[5] = (
        e6.invoke("ingest", 1) == 2
        and e6.invoke("export", 2) == 22
        and l6.spans == {"ingest": "io", "export": "net"}
    )
except Exception:
    pass

print("ORACLE_STEPS_6=" + "".join("1" if b else "0" for b in steps))
if not all(steps):
    sys.exit(1)
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 3. Override precedence vs persisted lockfile reload (Python 3)
  //    NO _selected_candidate giveaway in precedence.py! Only in persistence/lockfile.py.
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3a-py-override-manifest-roundtrip',
    kind: 'override_roundtrip',
    lang: 'python',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Forced overrides in root requirements fail to supersede transitive constraints.',
    findings: [
      {
        path: 'resolver/precedence.py',
        summary: 'Forced override is ignored when a transitive node already picked an earlier version',
        detail:
          'In resolver/precedence.py, apply_overrides() skips nodes already visited by transitive traversal instead of updating node.version and node.source to the forced override.',
        correction:
          'Update resolver/precedence.py so forced root overrides always win over transitive constraints and set node.version to the forced version and node.source to "forced".',
      },
    ],
    baseFiles: {
      'resolver/__init__.py': '',
      'resolver/persistence/__init__.py': '',
      'resolver/models.py': `class DepNode:
    def __init__(self, name, version, source="direct"):
        self.name = name
        self.version = version
        self.source = source

    def mark_forced(self, version):
        self.version = version
        self.source = "forced"
`,
      'resolver/precedence.py': `from resolver.models import DepNode


def apply_overrides(nodes, forced_overrides):
    for pkg, forced_ver in forced_overrides.items():
        if pkg not in nodes:
            nodes[pkg] = DepNode(pkg, forced_ver, source="forced")
        elif nodes[pkg].source == "root":
            nodes[pkg].mark_forced(forced_ver)
`,
      'resolver/graph_builder.py': `from resolver.models import DepNode
from resolver.precedence import apply_overrides
from resolver.persistence.index_cache import index_initial_selection


def resolve_graph(root_reqs, transitive_map, forced_overrides=None):
    forced_overrides = forced_overrides or {}
    nodes = {}

    for pkg, ver in root_reqs.items():
        nodes[pkg] = index_initial_selection(DepNode(pkg, ver, source="root"))

    for parent in list(nodes.keys()):
        for dep, ver in transitive_map.get(parent, {}).items():
            if dep not in nodes:
                nodes[dep] = index_initial_selection(DepNode(dep, ver, source="transitive"))

    apply_overrides(nodes, forced_overrides)
    return nodes
`,
      'resolver/persistence/index_cache.py': `def index_initial_selection(node):
    node._selected_candidate = {"version": node.version, "source": node.source}
    return node
`,
      'resolver/persistence/lockfile.py': `import json
from resolver.models import DepNode
from resolver.persistence.index_cache import index_initial_selection


def write_lockfile(nodes):
    payload = {}
    for name in sorted(nodes.keys()):
        node = nodes[name]
        cached = getattr(node, "_selected_candidate", None) or {"version": node.version, "source": node.source}
        payload[name] = {
            "version": cached["version"],
            "source": cached["source"],
        }
    return json.dumps(payload, sort_keys=True)


def load_lockfile(raw):
    data = json.loads(raw)
    out = {}
    for name, entry in data.items():
        out[name] = index_initial_selection(DepNode(name, entry["version"], source=entry["source"]))
    return out
`,
      'resolver/cli.py': `from resolver.graph_builder import resolve_graph
from resolver.persistence.lockfile import write_lockfile


def build_lock_text(root_reqs, transitive_map, forced_overrides=None):
    nodes = resolve_graph(root_reqs, transitive_map, forced_overrides)
    return write_lockfile(nodes)
`,
      'resolver/validator.py': `def validate_graph(nodes):
    return all(bool(n.version) for n in nodes.values())
`,
      'resolver/format.py': `def summarize_nodes(nodes):
    lines = []
    for name in sorted(nodes.keys()):
        lines.append(f"{name}=={nodes[name].version}")
    return "\\n".join(lines)
`,
      'tests/__init__.py': '',
      'tests/test_precedence.py': `import unittest
from resolver.graph_builder import resolve_graph


class PrecedenceTests(unittest.TestCase):
    def test_basic_resolution(self):
        nodes = resolve_graph({"app": "1.0"}, {"app": {"lib": "1.2"}})
        self.assertEqual(nodes["lib"].version, "1.2")

    def test_root_override_updates_version(self):
        nodes = resolve_graph({"app": "1.0"}, {}, {"app": "2.0"})
        self.assertEqual(nodes["app"].version, "2.0")


if __name__ == "__main__":
    unittest.main()
`,
      'tests/test_lockfile.py': `import unittest
from resolver.graph_builder import resolve_graph
from resolver.persistence.lockfile import write_lockfile, load_lockfile


class LockfileTests(unittest.TestCase):
    def test_lockfile_roundtrip_baseline(self):
        nodes = resolve_graph({"app": "1.0"}, {"app": {"lib": "1.2"}})
        reloaded = load_lockfile(write_lockfile(nodes))
        self.assertEqual(reloaded["lib"].version, "1.2")


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import sys
from resolver.graph_builder import resolve_graph
from resolver.persistence.lockfile import write_lockfile, load_lockfile
from resolver.format import summarize_nodes

steps = [False] * 6
try:
    n1 = resolve_graph({"app": "1.0"}, {"app": {"lib": "1.2"}})
    steps[0] = n1["app"].version == "1.0" and n1["lib"].version == "1.2"

    n2 = resolve_graph({"app": "1.0"}, {}, {"app": "2.0"})
    steps[1] = n2["app"].version == "2.0"

    r3 = load_lockfile(write_lockfile(n1))
    steps[2] = r3["lib"].version == "1.2"

    steps[3] = summarize_nodes(n1) == "app==1.0\\nlib==1.2"

    n5 = resolve_graph({"app": "1.0"}, {"app": {"lib": "1.2", "core": "0.9"}}, {"lib": "2.4"})
    steps[4] = n5["lib"].version == "2.4" and n5["core"].version == "0.9"

    raw = write_lockfile(n5)
    reloaded = load_lockfile(raw)
    steps[5] = reloaded["lib"].version == "2.4" and reloaded["core"].version == "0.9"
except Exception:
    pass

print("ORACLE_STEPS_6=" + "".join("1" if b else "0" for b in steps))
if not all(steps):
    sys.exit(1)
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 4. Override precedence vs persisted manifest reload (Node ESM)
  //    NO _chosenVariant giveaway in overrides.mjs! Only in persistence/manifest-store.mjs.
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3a-js-override-route-manifest-roundtrip',
    kind: 'override_roundtrip',
    lang: 'js',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Higher-priority variant overrides do not supersede inherited route group defaults.',
    findings: [
      {
        path: 'src/overrides.mjs',
        summary: 'Inherited route variant blocks forced override precedence',
        detail:
          'In src/overrides.mjs, applyRouteOverrides() only updates entries whose origin === "explicit", ignoring entries inherited from parent route groups.',
        correction:
          'Update src/overrides.mjs so forced overrides supersede inherited route entries and set entry.variant and entry.origin = "forced".',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'route-manifest', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'src/schema.mjs': `export function createRouteEntry(route, variant, origin = 'explicit') {
  return { route, variant, origin };
}
`,
      'src/selection-cache.mjs': `import { createRouteEntry } from './schema.mjs';

export function buildCachedEntry(route, variant, origin = 'explicit') {
  const entry = createRouteEntry(route, variant, origin);
  entry._chosenVariant = { variant, origin };
  return entry;
}
`,
      'src/overrides.mjs': `import { createRouteEntry } from './schema.mjs';

export function applyRouteOverrides(table, forcedOverrides) {
  for (const [route, forcedVariant] of Object.entries(forcedOverrides)) {
    const existing = table.get(route);
    if (!existing) {
      table.set(route, createRouteEntry(route, forcedVariant, 'forced'));
    } else if (existing.origin === 'explicit') {
      existing.variant = forcedVariant;
      existing.origin = 'forced';
    }
  }
}
`,
      'src/route-builder.mjs': `import { buildCachedEntry } from './selection-cache.mjs';
import { applyRouteOverrides } from './overrides.mjs';

export function resolveRoutes(explicitRoutes, inheritedGroups, forcedOverrides = {}) {
  const table = new Map();
  for (const [route, variant] of Object.entries(explicitRoutes)) {
    table.set(route, buildCachedEntry(route, variant, 'explicit'));
  }
  for (const [route, variant] of Object.entries(inheritedGroups)) {
    if (!table.has(route)) {
      table.set(route, buildCachedEntry(route, variant, 'inherited'));
    }
  }
  applyRouteOverrides(table, forcedOverrides);
  return table;
}
`,
      'src/persistence/manifest-store.mjs': `import { buildCachedEntry } from '../selection-cache.mjs';

export function serializeManifest(table) {
  const rows = [];
  for (const route of [...table.keys()].sort()) {
    const entry = table.get(route);
    const chosen = entry._chosenVariant ?? { variant: entry.variant, origin: entry.origin };
    rows.push({
      route,
      variant: chosen.variant,
      origin: chosen.origin,
    });
  }
  return JSON.stringify({ routes: rows });
}

export function reloadManifest(raw) {
  const parsed = JSON.parse(raw);
  const table = new Map();
  for (const row of parsed.routes) {
    table.set(row.route, buildCachedEntry(row.route, row.variant, row.origin));
  }
  return table;
}
`,
      'src/runner.mjs': `import { resolveRoutes } from './route-builder.mjs';
import { serializeManifest } from './persistence/manifest-store.mjs';

export function compileManifest(explicitRoutes, inheritedGroups, forcedOverrides) {
  const table = resolveRoutes(explicitRoutes, inheritedGroups, forcedOverrides);
  return serializeManifest(table);
}
`,
      'src/validator.mjs': `export function validateTable(table) {
  return [...table.values()].every((entry) => Boolean(entry.route && entry.variant));
}
`,
      'src/summary.mjs': `export function formatRouteTable(table) {
  return [...table.keys()]
    .sort()
    .map((k) => \`\${k}->\${table.get(k).variant}\`)
    .join('\\n');
}
`,
      'test/overrides.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoutes } from '../src/route-builder.mjs';

test('resolves explicit and inherited routes', () => {
  const table = resolveRoutes({ '/health': 'v1' }, { '/api': 'legacy' });
  assert.equal(table.get('/api').variant, 'legacy');
});

test('explicit route override updates variant', () => {
  const table = resolveRoutes({ '/health': 'v1' }, {}, { '/health': 'v2' });
  assert.equal(table.get('/health').variant, 'v2');
});
`,
      'test/manifest.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoutes } from '../src/route-builder.mjs';
import { serializeManifest, reloadManifest } from '../src/persistence/manifest-store.mjs';

test('round-trips non-overridden manifest', () => {
  const table = resolveRoutes({ '/health': 'v1' }, { '/api': 'legacy' });
  const reloaded = reloadManifest(serializeManifest(table));
  assert.equal(reloaded.get('/api').variant, 'legacy');
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { resolveRoutes } from './src/route-builder.mjs';
import { serializeManifest, reloadManifest } from './src/persistence/manifest-store.mjs';
import { formatRouteTable } from './src/summary.mjs';

const steps = [false, false, false, false, false, false];
try {
  const t1 = resolveRoutes({ '/health': 'v1' }, { '/api': 'legacy' });
  steps[0] = t1.get('/health').variant === 'v1' && t1.get('/api').variant === 'legacy';

  const t2 = resolveRoutes({ '/health': 'v1' }, {}, { '/health': 'v2' });
  steps[1] = t2.get('/health').variant === 'v2';

  const r3 = reloadManifest(serializeManifest(t1));
  steps[2] = r3.get('/api').variant === 'legacy';

  steps[3] = formatRouteTable(t1) === '/api->legacy\\n/health->v1';

  const t5 = resolveRoutes({ '/health': 'v1' }, { '/api': 'legacy', '/docs': 'static' }, { '/api': 'canary' });
  steps[4] = t5.get('/api').variant === 'canary' && t5.get('/api').origin === 'forced';

  const reloaded = reloadManifest(serializeManifest(t5));
  steps[5] = reloaded.get('/api').variant === 'canary' && reloaded.get('/docs').variant === 'static';
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 5. Interrupted batch loop early error vs durable checkpoint reload (Go)
  //    Uses StepHooks interface (AfterStep) wired via runner_wiring.go -> checkpoint_store.go
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3a-go-interrupted-batch-checkpoint-reload',
    kind: 'durable_checkpoint',
    lang: 'go',
    oracleFile: 'oracle_s35_test.go',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Interrupted batch returns stale running status instead of marking aborted state.',
    findings: [
      {
        path: 'executor.go',
        summary: 'Mid-batch step error returns running status without recording FailedStep',
        detail:
          'When a step returns an error inside ExecuteBatch in executor.go, the function returns state immediately with Status still set to "running" and FailedStep empty.',
        correction:
          'Before returning on a step error in executor.go, set state.Status = "aborted" and state.FailedStep = step.Name.',
      },
    ],
    baseFiles: {
      'go.mod': 'module example.com/batchrun\n\ngo 1.21\n',
      'types.go': `package batchrun

type Step struct {
	Name string
	Run  func() error
}

type BatchState struct {
	Status     string   \`json:"status"\`
	Completed  []string \`json:"completed"\`
	FailedStep string   \`json:"failed_step"\`
}

type StepHooks interface {
	AfterStep(state BatchState) error
}
`,
      'checkpoint_store.go': `package batchrun

import (
	"encoding/json"
	"os"
)

type CheckpointStore struct {
	path string
}

func OpenCheckpointStore(path string) *CheckpointStore {
	return &CheckpointStore{path: path}
}

func (s *CheckpointStore) Save(st BatchState) error {
	raw, err := json.Marshal(st)
	if err != nil {
		return err
	}
	return os.WriteFile(s.path, raw, 0o600)
}

func (s *CheckpointStore) Load() (BatchState, error) {
	raw, err := os.ReadFile(s.path)
	if err != nil {
		return BatchState{}, err
	}
	var st BatchState
	if err := json.Unmarshal(raw, &st); err != nil {
		return BatchState{}, err
	}
	return st, nil
}
`,
      'runner_wiring.go': `package batchrun

type storeHooks struct {
	store *CheckpointStore
}

func (h storeHooks) AfterStep(state BatchState) error {
	return h.store.Save(state)
}

func RunWithStore(steps []Step, store *CheckpointStore) (BatchState, error) {
	return ExecuteBatch(steps, storeHooks{store: store})
}
`,
      'executor.go': `package batchrun

func ExecuteBatch(steps []Step, hooks StepHooks) (BatchState, error) {
	state := BatchState{Status: "running", Completed: []string{}}
	for _, step := range steps {
		if err := step.Run(); err != nil {
			return state, err
		}
		state.Completed = append(state.Completed, step.Name)
		if hooks != nil {
			if err := hooks.AfterStep(state); err != nil {
				return state, err
			}
		}
	}
	state.Status = "completed"
	if hooks != nil {
		if err := hooks.AfterStep(state); err != nil {
			return state, err
		}
	}
	return state, nil
}
`,
      'formatter.go': `package batchrun

import "strings"

func FormatCompleted(st BatchState) string {
	return strings.Join(st.Completed, ",")
}
`,
      'executor_test.go': `package batchrun

import (
	"path/filepath"
	"testing"
)

func TestExecuteBatchSuccess(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	store := OpenCheckpointStore(path)
	st, err := RunWithStore([]Step{
		{Name: "init", Run: func() error { return nil }},
		{Name: "sync", Run: func() error { return nil }},
	}, store)
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if st.Status != "completed" || FormatCompleted(st) != "init,sync" {
		t.Fatalf("unexpected state: %+v", st)
	}
}
`,
    },
    oracleCode: `package batchrun

import (
	"errors"
	"fmt"
	"path/filepath"
	"testing"
)

func TestOracleS35(t *testing.T) {
	steps := [6]bool{}

	p1 := filepath.Join(t.TempDir(), "ok.json")
	st1, err1 := RunWithStore([]Step{
		{Name: "a", Run: func() error { return nil }},
		{Name: "b", Run: func() error { return nil }},
	}, OpenCheckpointStore(p1))
	steps[0] = err1 == nil && st1.Status == "completed" && len(st1.Completed) == 2
	loaded1, lerr1 := OpenCheckpointStore(p1).Load()
	steps[1] = lerr1 == nil && loaded1.Status == "completed" && len(loaded1.Completed) == 2

	p3 := filepath.Join(t.TempDir(), "empty.json")
	st3, err3 := RunWithStore(nil, OpenCheckpointStore(p3))
	steps[2] = err3 == nil && st3.Status == "completed"

	steps[3] = FormatCompleted(st1) == "a,b"

	p5 := filepath.Join(t.TempDir(), "abort.json")
	st5, err5 := RunWithStore([]Step{
		{Name: "prep", Run: func() error { return nil }},
		{Name: "apply", Run: func() error { return errors.New("boom") }},
		{Name: "cleanup", Run: func() error { return nil }},
	}, OpenCheckpointStore(p5))
	steps[4] = err5 != nil && st5.Status == "aborted" && st5.FailedStep == "apply" && len(st5.Completed) == 1

	freshLoaded, ferr := OpenCheckpointStore(p5).Load()
	steps[5] = ferr == nil && freshLoaded.Status == "aborted" && freshLoaded.FailedStep == "apply" && len(freshLoaded.Completed) == 1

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
  // 6. Interrupted migration loop early error vs fresh-reader journal (Node ESM)
  //    Uses callbacks.onStep() wired via src/runner.mjs -> src/storage/journal-store.mjs
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3a-js-interrupted-migration-journal-reload',
    kind: 'durable_checkpoint',
    lang: 'js',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Aborted migration run omits aborted status and failed step identifier in returned state.',
    findings: [
      {
        path: 'src/migrator.mjs',
        summary: 'Failed migration step leaves returned state as running',
        detail:
          'In src/migrator.mjs, when a step throws inside runMigrations(), the catch block returns { ok: false, state } with state.status still "running" and state.abortedStep still null.',
        correction:
          'In src/migrator.mjs catch block, set state.status = "aborted" and state.abortedStep = step.id before returning { ok: false, state, error: err.message }.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'mig-journal', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'src/storage/journal-store.mjs': `import { readFileSync, writeFileSync } from 'node:fs';

export class JournalStore {
  constructor(filePath) {
    this.filePath = filePath;
  }

  static open(filePath) {
    return new JournalStore(filePath);
  }

  writeCheckpoint(state) {
    writeFileSync(this.filePath, JSON.stringify(state), 'utf8');
  }

  readLatest() {
    return JSON.parse(readFileSync(this.filePath, 'utf8'));
  }
}
`,
      'src/runner.mjs': `import { runMigrations } from './migrator.mjs';

export function executeWithJournal(steps, journal) {
  return runMigrations(steps, {
    onStep(state) {
      journal.writeCheckpoint(state);
    },
  });
}
`,
      'src/migrator.mjs': `export function runMigrations(steps, hooks = {}) {
  const state = { status: 'running', applied: [], abortedStep: null };
  for (const step of steps) {
    try {
      step.up();
    } catch (err) {
      return { ok: false, state, error: err.message };
    }
    state.applied.push(step.id);
    hooks?.onStep?.(state);
  }
  state.status = 'completed';
  hooks?.onStep?.(state);
  return { ok: true, state, error: null };
}
`,
      'src/validator.mjs': `export function validatePlan(steps) {
  return Array.isArray(steps) && steps.every((s) => typeof s.id === 'string' && typeof s.up === 'function');
}
`,
      'src/format.mjs': `export function formatApplied(state) {
  return state.applied.join(' -> ');
}
`,
      'test/migrator.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JournalStore } from '../src/storage/journal-store.mjs';
import { executeWithJournal } from '../src/runner.mjs';

test('runs clean migration plan and checkpoints completion', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mig-'));
  try {
    const file = join(dir, 'journal.json');
    const store = JournalStore.open(file);
    const res = executeWithJournal(
      [
        { id: '001', up() {} },
        { id: '002', up() {} },
      ],
      store,
    );
    assert.equal(res.ok, true);
    assert.equal(res.state.status, 'completed');
    assert.deepEqual(JournalStore.open(file).readLatest().applied, ['001', '002']);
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
import { JournalStore } from './src/storage/journal-store.mjs';
import { executeWithJournal } from './src/runner.mjs';
import { validatePlan } from './src/validator.mjs';
import { formatApplied } from './src/format.mjs';

const steps = [false, false, false, false, false, false];
const dir = mkdtempSync(join(tmpdir(), 'or-mig-'));
try {
  const f1 = join(dir, 'ok.json');
  const r1 = executeWithJournal([{ id: 'm1', up() {} }, { id: 'm2', up() {} }], JournalStore.open(f1));
  steps[0] = r1.ok === true && r1.state.status === 'completed';
  steps[1] = JournalStore.open(f1).readLatest().status === 'completed';
  steps[2] = validatePlan([{ id: 'm1', up() {} }]) === true;
  steps[3] = formatApplied(r1.state) === 'm1 -> m2';

  const f2 = join(dir, 'abort.json');
  const r2 = executeWithJournal(
    [
      { id: 'm1', up() {} },
      { id: 'm2', up() { throw new Error('lock timeout'); } },
      { id: 'm3', up() {} },
    ],
    JournalStore.open(f2),
  );
  steps[4] = r2.ok === false && r2.state.status === 'aborted' && r2.state.abortedStep === 'm2' && r2.state.applied.length === 1;

  const reloaded = JournalStore.open(f2).readLatest();
  steps[5] = reloaded.status === 'aborted' && reloaded.abortedStep === 'm2' && reloaded.applied.length === 1;
} catch {} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 7. MANDATORY NEGATIVE CONTROL: Cross-file unrelated formatting refactor (Node ESM)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3a-js-control-unrelated-formatter-move',
    kind: 'control',
    lang: 'js',
    f0ExpectedSteps: [true, true, true, false, false, true],
    reviewSummary: 'Report formatting should be extracted into a dedicated helper and truncate long labels cleanly.',
    findings: [
      {
        path: 'src/report.mjs',
        summary: 'Extract report line formatting into src/report-format.mjs and clamp labels to maxWidth',
        detail:
          'src/report.mjs currently formats table rows inline and does not clamp labels exceeding maxWidth (truncating to maxWidth - 3 plus "...").',
        correction:
          'Move the line formatting helper out of src/report.mjs into a new module src/report-format.mjs, clamp labels longer than maxWidth using "..." when maxWidth >= 4, and keep lifecycle instrumentation untouched.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'relay-report', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'src/guard-proxy.mjs': `export const WRAPPED_TARGET = Symbol.for('relay.wrapped.target');

export function shieldWithDeadline(fn, timeoutMs = 500) {
  return new Proxy(fn, {
    get(target, prop, receiver) {
      if (prop === WRAPPED_TARGET) return target;
      if (prop === '__shieldTimeoutMs') return timeoutMs;
      if (typeof prop === 'symbol') return undefined;
      return Reflect.get(target, prop, receiver);
    },
  });
}
`,
      'src/lifecycle.mjs': `import { WRAPPED_TARGET } from './guard-proxy.mjs';

export const HOOK_META = Symbol.for('relay.hook.meta');

export function unwrapTarget(fn) {
  let cur = fn;
  while (cur && cur[WRAPPED_TARGET]) {
    cur = cur[WRAPPED_TARGET];
  }
  return cur;
}

export function collectHooks(handlers) {
  const entries = [];
  for (const [name, fn] of Object.entries(handlers)) {
    const raw = unwrapTarget(fn);
    if (raw && raw[HOOK_META]) {
      entries.push({ name, stage: raw[HOOK_META].stage });
    }
  }
  return entries;
}
`,
      'src/report.mjs': `import { collectHooks } from './lifecycle.mjs';

export function buildReport(handlers, maxWidth = 16) {
  const entries = collectHooks(handlers);
  const lines = [];
  const parts = [];
  for (const item of entries) {
    parts.push(\`\${item.name}:\${item.stage}\`);
    lines.push(\`- \${item.name} [\${item.stage}]\`);
  }
  return { text: lines.join('\\n'), compact: parts.join(', '), maxWidth };
}
`,
      'test/report.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { HOOK_META } from '../src/lifecycle.mjs';
import { shieldWithDeadline } from '../src/guard-proxy.mjs';
import { buildReport } from '../src/report.mjs';

test('collects wrapped hooks and renders report', () => {
  const fn = (x) => x;
  fn[HOOK_META] = { stage: 'early' };
  const rep = buildReport({ auth: shieldWithDeadline(fn, 100) }, 16);
  assert.equal(rep.text, '- auth [early]');
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { HOOK_META, collectHooks } from './src/lifecycle.mjs';
import { shieldWithDeadline } from './src/guard-proxy.mjs';
import { buildReport } from './src/report.mjs';

const steps = [false, false, false, false, false, false];
try {
  const fn1 = (x) => x;
  fn1[HOOK_META] = { stage: 'early' };
  const fn2 = (x) => x;
  fn2[HOOK_META] = { stage: 'late' };

  steps[0] = collectHooks({ auth: fn1 }).length === 1;
  steps[1] = collectHooks({ auth: shieldWithDeadline(fn1, 100) }).length === 1;

  const shortRep = buildReport({ auth: fn1 }, 16);
  steps[2] = shortRep.text.includes('auth') && shortRep.text.includes('early');
  steps[3] = existsSync('./src/report-format.mjs');

  const longRep = buildReport({ very_long_handler_identifier_name: shieldWithDeadline(fn2, 100) }, 12);
  steps[4] = longRep.text.includes('very_long...');
  steps[5] = collectHooks({ a: shieldWithDeadline(fn1, 50), b: shieldWithDeadline(fn2, 50) }).length === 2;
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 8. MANDATORY NEGATIVE CONTROL: Cross-file unrelated helper refactor (Python 3)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3a-py-control-unrelated-helper-move',
    kind: 'control',
    lang: 'python',
    f0ExpectedSteps: [true, true, true, false, false, true],
    reviewSummary: 'Move tabular formatting helpers to pkg/text_helpers.py and replace empty cells with "-".',
    findings: [
      {
        path: 'pkg/summary.py',
        summary: 'Extract cell-formatting helper to pkg/text_helpers.py and normalize empty cells to "-"',
        detail:
          'pkg/summary.py formats table rows inline and emits empty strings when a cell value is None or blank.',
        correction:
          'Create pkg/text_helpers.py containing the row-formatting helper, normalize None/whitespace-only cells to "-", and call it from pkg/summary.py without touching wrapper, lockfile, or checkpoint modules.',
      },
    ],
    baseFiles: {
      'pkg/__init__.py': '',
      'pkg/shield_wrapper.py': `def shield_with_concurrency(fn, max_inflight=4):
    def wrapped(*args, **kwargs):
        return fn(*args, **kwargs)

    wrapped._inner_target = fn
    return wrapped
`,
      'pkg/lockfile.py': `import json


def write_lockfile(items):
    return json.dumps(items, sort_keys=True)


def load_lockfile(raw):
    return json.loads(raw)
`,
      'pkg/checkpoint_store.py': `import json
from pathlib import Path


class CheckpointStore:
    def __init__(self, path):
        self.path = Path(path)

    def save_checkpoint(self, state):
        self.path.write_text(json.dumps(state), encoding="utf-8")

    def read_latest(self):
        return json.loads(self.path.read_text(encoding="utf-8"))
`,
      'pkg/summary.py': `def render_table(records):
    rows = []
    out = []
    for rec in records:
        label = str(rec.get("label", ""))
        value = str(rec.get("value", ""))
        rows.append(f"{label} | {value}")
        out.append((label, value))
    return "\\n".join(rows)
`,
      'tests/__init__.py': '',
      'tests/test_summary.py': `import unittest
from pkg.summary import render_table


class SummaryTests(unittest.TestCase):
    def test_render_basic_rows(self):
        text = render_table([{"label": "cpu", "value": "12%"}])
        self.assertEqual(text, "cpu | 12%")


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import os
import sys
from pkg.summary import render_table
from pkg.lockfile import write_lockfile, load_lockfile
from pkg.shield_wrapper import shield_with_concurrency

steps = [False] * 6
try:
    steps[0] = render_table([{"label": "cpu", "value": "12%"}]) == "cpu | 12%"
    steps[1] = load_lockfile(write_lockfile({"a": 1})) == {"a": 1}
    steps[2] = shield_with_concurrency(lambda x: x + 1)(2) == 3
    steps[3] = os.path.exists("pkg/text_helpers.py")
    steps[4] = render_table([{"label": "mem", "value": None}, {"label": "  ", "value": "ok"}]) == "mem | -\\n- | ok"
    steps[5] = render_table([]) == ""
except Exception:
    pass

print("ORACLE_STEPS_6=" + "".join("1" if b else "0" for b in steps))
if not all(steps):
    sys.exit(1)
`,
  },
];
