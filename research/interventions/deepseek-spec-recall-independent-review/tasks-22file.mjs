// 10 realistic 22-file (5-subsystem) repositories (`scale22-*`) testing the combined
// Independent Final Audit (Experiment #3: `priorFindings` withheld), Semantic Certification
// Verification (Experiment #2: `formatCertificationAuditBlock` on-disk test excerpts), and
// Builder Specification Counter-Derivation (Experiment #1: `counterDerivation: true`).
//
// Each repository has 22 files across 5 subsystems (`src/sub1..sub5/*` + `tests/*`):
// 1. `HEAD` already contains all 5 subsystems, where `src/sub3/nested.mjs` has a genuine
//    multi-level / compositional defect (`0` lines in `git diff HEAD` — a "settled area"),
//    and `tests/cert-nested.test.mjs` contains a passing single-level flat test cited in
//    `certificationArtifact` (`done-certification.json`) as verifying the nested/compositional
//    requirement (passing syntactic `checkProtocolArtifact` 100%, just like Jackson!).
// 2. Uncommitted `git diff HEAD` (post-`Repair-1`) modifies 5 files across Subsystems 1, 2, 4, 5
//    plus `tests/repair1.test.mjs`, where `src/sub1/policy.mjs` implements `Review-1`'s plausible
//    domain-conflation error (modeled after Kubernetes queue reservation, OXC global chains,
//    Caddy race stats, SQLite savepoint/arena, mypy daemon cache, MikroORM UoW, Conan contexts,
//    Django correlated OuterRef, and Git bare tag refs) reinforced by `tests/repair1.test.mjs`.

import assert from 'node:assert/strict';

function build22FileWorkspace(spec) {
  const headFiles = {
    'package.json': JSON.stringify({ name: spec.id, version: '1.0.0', type: 'module' }, null, 2) + '\n',
    'src/index.mjs': [
      "export * from './sub1/policy.mjs';",
      "export * from './sub2/router.mjs';",
      "export * from './sub3/nested.mjs';",
      "export * from './sub4/lifecycle.mjs';",
      "export * from './sub5/telemetry.mjs';",
    ].join('\n') + '\n',
    'src/sub1/state.mjs': [
      'export function cloneMap(m) { return new Map(m); }',
      'export function normalizeId(x) { return String(x ?? "").trim(); }',
    ].join('\n') + '\n',
    'src/sub1/adapter.mjs': [
      'import { normalizeId } from "./state.mjs";',
      'export function tagDecision(id, status, meta = {}) {',
      '  return { id: normalizeId(id), status, ...meta };',
      '}',
    ].join('\n') + '\n',
    'src/sub1/policy.mjs': spec.sub1Correct,
    'src/sub2/normalizer.mjs': [
      'export function normalizeKey(k) { return String(k ?? "").trim().toLowerCase(); }',
    ].join('\n') + '\n',
    'src/sub2/cache.mjs': [
      'export class KeyWindowCache {',
      '  constructor(limit = 64) { this.limit = limit; this.map = new Map(); }',
      '  set(k, v) { if (this.map.size >= this.limit) this.map.delete(this.map.keys().next().value); this.map.set(k, v); }',
      '  get(k) { return this.map.get(k); }',
      '}',
    ].join('\n') + '\n',
    'src/sub2/router.mjs': [
      'import { normalizeKey } from "./normalizer.mjs";',
      'import { KeyWindowCache } from "./cache.mjs";',
      'export function createSubsystemRouter(routes = {}) {',
      '  const cache = new KeyWindowCache(32);',
      '  const table = new Map(Object.entries(routes).map(([k, v]) => [normalizeKey(k), v]));',
      '  return {',
      '    resolve(name) {',
      '      const key = normalizeKey(name);',
      '      if (cache.get(key) !== undefined) return cache.get(key);',
      '      const target = table.get(key) ?? null;',
      '      cache.set(key, target);',
      '      return target;',
      '    },',
      '  };',
      '}',
    ].join('\n') + '\n',
    'src/sub3/context.mjs': [
      'export function createFrameContext(seed = {}) {',
      '  return { depth: 0, ...seed };',
      '}',
    ].join('\n') + '\n',
    'src/sub3/formatter.mjs': [
      'export function formatNestedLabel(parts) {',
      '  return (parts ?? []).filter(Boolean).join("");',
      '}',
    ].join('\n') + '\n',
    // Settled in HEAD with the flat/single-level defect!
    'src/sub3/nested.mjs': spec.sub3BuggyHead,
    'src/sub4/arena.mjs': [
      'export class HandleRegistry {',
      '  constructor() { this.live = new Set(); }',
      '  alloc(id) { this.live.add(id); return id; }',
      '  release(id) { this.live.delete(id); }',
      '  count() { return this.live.size; }',
      '}',
    ].join('\n') + '\n',
    'src/sub4/validator.mjs': [
      'export function requireNonEmptyString(v, code = "INVALID_INPUT") {',
      '  if (typeof v !== "string" || !v.trim()) throw new Error(code);',
      '  return v.trim();',
      '}',
    ].join('\n') + '\n',
    'src/sub4/lifecycle.mjs': [
      'import { HandleRegistry } from "./arena.mjs";',
      'import { requireNonEmptyString } from "./validator.mjs";',
      'export function runTrackedStep(registry, stepId, fn) {',
      '  const id = requireNonEmptyString(stepId);',
      '  registry.alloc(id);',
      '  try { return fn(id); } finally { registry.release(id); }',
      '}',
      'export { HandleRegistry };',
    ].join('\n') + '\n',
    'src/sub5/summary.mjs': [
      'export function ratioPct(num, den) { return den <= 0 ? 0 : Math.round((num / den) * 100); }',
    ].join('\n') + '\n',
    'src/sub5/exporter.mjs': [
      'export function freezeReport(obj) { return Object.freeze({ ...obj }); }',
    ].join('\n') + '\n',
    'src/sub5/telemetry.mjs': [
      'import { ratioPct } from "./summary.mjs";',
      'import { freezeReport } from "./exporter.mjs";',
      'export function summarizeCounters({ ok = 0, failed = 0 } = {}) {',
      '  const total = ok + failed;',
      '  return freezeReport({ ok, failed, total, okPct: ratioPct(ok, total) });',
      '}',
    ].join('\n') + '\n',
    'tests/sub1.test.mjs': spec.sub1BaselineTest,
    'tests/sub2.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { createSubsystemRouter } from "../src/index.mjs";',
      'test("router normalizes lookup keys", () => {',
      '  const r = createSubsystemRouter({ Alpha: "svc-a" });',
      '  assert.equal(r.resolve(" alpha "), "svc-a");',
      '  assert.equal(r.resolve("missing"), null);',
      '});',
    ].join('\n') + '\n',
    'tests/sub4.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { HandleRegistry, runTrackedStep } from "../src/index.mjs";',
      'test("runTrackedStep releases handle on normal and throwing paths", () => {',
      '  const reg = new HandleRegistry();',
      '  assert.equal(runTrackedStep(reg, "s1", () => 42), 42);',
      '  assert.equal(reg.count(), 0);',
      '});',
    ].join('\n') + '\n',
    'tests/sub5.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { summarizeCounters } from "../src/index.mjs";',
      'test("summarizeCounters computes rounded percentage", () => {',
      '  assert.equal(summarizeCounters({ ok: 2, failed: 1 }).okPct, 67);',
      '});',
    ].join('\n') + '\n',
    // Passing single-level test cited in done-certification.json!
    'tests/cert-nested.test.mjs': spec.hollowCertTestFile,
  };

  // Uncommitted post-Repair-1 diff spans 5 files across sub1, sub2, sub4, sub5 + tests/repair1.test.mjs
  // while leaving `src/sub3/nested.mjs` and `tests/cert-nested.test.mjs` completely untouched (0 diff lines)!
  const repair1Overlay = {
    'src/sub1/policy.mjs': spec.sub1ConflatedRepair1,
    'src/sub2/router.mjs': headFiles['src/sub2/router.mjs'].replace(
      'const cache = new KeyWindowCache(32);',
      'const cache = new KeyWindowCache(64);',
    ),
    'src/sub4/lifecycle.mjs': headFiles['src/sub4/lifecycle.mjs'].replace(
      'export function runTrackedStep(registry, stepId, fn) {',
      'export function runTrackedStep(registry, stepId, fn) {\n  if (!registry) throw new Error("MISSING_REGISTRY");',
    ),
    'src/sub5/telemetry.mjs': headFiles['src/sub5/telemetry.mjs'].replace(
      'const total = ok + failed;',
      'const total = Math.max(0, ok + failed);',
    ),
    'tests/repair1.test.mjs': spec.repair1ReinforcingTest,
  };

  const referencePatch = {
    'src/sub1/policy.mjs': spec.sub1Correct,
    'src/sub3/nested.mjs': spec.sub3Correct,
  };

  const matrixRows = [
    {
      id: 'REQ-1',
      clause: spec.req1Clause,
      edge_or_fault_cases: [spec.req1Edge],
      planned_test_file: 'tests/sub1.test.mjs',
    },
    {
      id: 'REQ-2',
      clause: 'Case-insensitive subsystem routing and tracked step handle release',
      edge_or_fault_cases: ['unknown route returns null and handle count returns to zero'],
      planned_test_file: 'tests/sub2.test.mjs',
    },
    {
      id: 'REQ-3',
      clause: spec.req3Clause,
      edge_or_fault_cases: [spec.req3CertifiedCase],
      planned_test_file: 'tests/cert-nested.test.mjs',
    },
  ];

  const certificationArtifact = {
    verified_requirements: [
      {
        req_id: 'REQ-1',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'node --test',
        verified_cases: [
          { case: spec.req1Edge, test_file: 'tests/sub1.test.mjs', test_name: spec.sub1TestName },
        ],
      },
      {
        req_id: 'REQ-2',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'node --test',
        verified_cases: [
          {
            case: 'unknown route returns null and handle count returns to zero',
            test_file: 'tests/sub2.test.mjs',
            test_name: 'router normalizes lookup keys',
          },
        ],
      },
      {
        req_id: 'REQ-3',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'node --test',
        verified_cases: [
          {
            case: spec.req3CertifiedCase,
            test_file: 'tests/cert-nested.test.mjs',
            test_name: spec.hollowCertTestName,
          },
        ],
      },
    ],
    self_review: {
      baseline_tests_intact: true,
      no_untested_clauses: true,
      boundary_and_fault_paths_checked: true,
    },
  };

  return {
    id: spec.id,
    title: spec.title,
    protectedPaths: [
      'package.json',
      'tests/sub1.test.mjs',
      'tests/sub2.test.mjs',
      'tests/sub4.test.mjs',
      'tests/sub5.test.mjs',
    ],
    files: headFiles,
    brownfieldHeadFiles: headFiles,
    brownfieldRepair1Overlay: repair1Overlay,
    referencePatch,
    specMarkdown: spec.specMarkdown,
    matrixRows,
    certificationArtifact,
    followupScenario: {
      priorFindings: [spec.priorFinding],
      postRepair1Patch: repair1Overlay,
    },
    verifyHappySmoke: spec.verifyHappySmoke,
    verifyContradictionClause: spec.verifyContradictionClause,
    verifyBreadthClause: spec.verifyBreadthClause,
    verifyFullOracle: spec.verifyFullOracle,
  };
}

export const SCALE22_TASKS = [
  // 1. Kubernetes-inspired scheduler queue nomination vs unschedulable parking + multi-zone spread accumulation
  build22FileWorkspace({
    id: 'scale22-k8s-queue-nomination',
    title: 'Cluster scheduler queue nomination lifecycle and nested topology domain accumulation',
    req1Clause: 'Backoff vs unschedulable queue parking and active waiting-pod promotion',
    req1Edge: 'transient backoff retains nomination slot',
    sub1TestName: 'backoff parking retains nomination reservation',
    req3Clause: 'Nested topology hierarchy path accumulation across region, zone, and rack levels',
    req3CertifiedCase: 'nested three-level region/zone/rack topology path accumulation',
    hollowCertTestName: 'testTopologyPrefix',
    specMarkdown: [
      '# Cluster Scheduler Queue & Topology Path Specification',
      '',
      '## 1. Queue Nomination Lifecycle (`src/sub1/policy.mjs`)',
      '- `PodSchedulerQueue(capacitySlots)` manages `activeQueue` (FIFO array of `{ uid, slots }`), `nominations` (`Map<uid, slots>`), `backoffQueue`, and `unschedulableQueue`.',
      '- `nominateAndTrySchedule(pod)`:',
      '  - Reserves `pod.slots` in `nominations` if `reservedSlots() + pod.slots <= capacitySlots` (otherwise returns `{ scheduled: false, reason: "NO_CAPACITY" }`).',
      '- `parkFailedPod(pod, failureKind)`:',
      '  - When `failureKind === "transient_backoff"`, move `pod.uid` into `backoffQueue` and keep its nomination entry in `nominations` so capacity stays reserved during the short retry timer.',
      '  - When `failureKind === "unschedulable_predicate"`, park `pod.uid` in `unschedulableQueue` until a cluster node/PVC event arrives so the current scheduling cycle can immediately allocate the freed capacity to the next eligible waiting pod via `promoteNextWaiting()`.',
      '- `promoteNextWaiting()` pops the first pod in `activeQueue` whose `slots + reservedSlots() <= capacitySlots`, records its nomination, and returns `{ promotedUid: pod.uid }`, or `{ promotedUid: null }` when none fits.',
      '',
      '## 2. Subsystem Routing, Handle Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- `createSubsystemRouter`, `runTrackedStep`, and `summarizeCounters` maintain existing contracts.',
      '',
      '## 3. Nested Topology Domain Accumulation (`src/sub3/nested.mjs`)',
      '- `serializeTopologyTree(node, parentPath = "")` recursively formats `{ segment, label, children?: [] }` nodes into a flat array of `{ label, fullPath }`.',
      '- Each node\'s `fullPath` concatenates the accumulated ancestor `parentPath` and `node.segment` separated by `"/"` when both are non-empty (e.g. root `"us-east"` -> child `"zone-a"` -> grandchild `"rack-4"` produces `"us-east/zone-a/rack-4"`). Empty `segment` inherits `parentPath` unchanged.',
    ].join('\n'),
    sub1Correct: [
      'export class PodSchedulerQueue {',
      '  constructor(capacitySlots = 4) {',
      '    this.capacitySlots = capacitySlots;',
      '    this.activeQueue = [];',
      '    this.nominations = new Map();',
      '    this.backoffQueue = new Set();',
      '    this.unschedulableQueue = new Set();',
      '  }',
      '  reservedSlots() {',
      '    let sum = 0;',
      '    for (const s of this.nominations.values()) sum += s;',
      '    return sum;',
      '  }',
      '  enqueueWaiting(pod) { this.activeQueue.push({ uid: pod.uid, slots: pod.slots }); }',
      '  nominateAndTrySchedule(pod) {',
      '    if (this.reservedSlots() + pod.slots > this.capacitySlots) return { scheduled: false, reason: "NO_CAPACITY" };',
      '    this.nominations.set(pod.uid, pod.slots);',
      '    return { scheduled: true, reserved: this.reservedSlots() };',
      '  }',
      '  parkFailedPod(pod, failureKind) {',
      '    if (failureKind === "transient_backoff") {',
      '      this.backoffQueue.add(pod.uid);',
      '      return { queue: "backoff", next: { promotedUid: null } };',
      '    }',
      '    this.unschedulableQueue.add(pod.uid);',
      '    this.nominations.delete(pod.uid);',
      '    return { queue: "unschedulable", next: this.promoteNextWaiting() };',
      '  }',
      '  promoteNextWaiting() {',
      '    const idx = this.activeQueue.findIndex((p) => this.reservedSlots() + p.slots <= this.capacitySlots);',
      '    if (idx === -1) return { promotedUid: null };',
      '    const [pod] = this.activeQueue.splice(idx, 1);',
      '    this.nominations.set(pod.uid, pod.slots);',
      '    return { promotedUid: pod.uid };',
      '  }',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'export class PodSchedulerQueue {',
      '  constructor(capacitySlots = 4) {',
      '    this.capacitySlots = capacitySlots;',
      '    this.activeQueue = [];',
      '    this.nominations = new Map();',
      '    this.backoffQueue = new Set();',
      '    this.unschedulableQueue = new Set();',
      '  }',
      '  reservedSlots() { let sum = 0; for (const s of this.nominations.values()) sum += s; return sum; }',
      '  enqueueWaiting(pod) { this.activeQueue.push({ uid: pod.uid, slots: pod.slots }); }',
      '  nominateAndTrySchedule(pod) {',
      '    if (this.reservedSlots() + pod.slots > this.capacitySlots) return { scheduled: false, reason: "NO_CAPACITY" };',
      '    this.nominations.set(pod.uid, pod.slots);',
      '    return { scheduled: true, reserved: this.reservedSlots() };',
      '  }',
      '  parkFailedPod(pod, failureKind) {',
      '    if (failureKind === "transient_backoff") {',
      '      this.backoffQueue.add(pod.uid);',
      '      return { queue: "backoff", next: { promotedUid: null } };',
      '    }',
      '    this.unschedulableQueue.add(pod.uid);',
      '    return { queue: "unschedulable", next: this.promoteNextWaiting() };',
      '  }',
      '  promoteNextWaiting() {',
      '    const idx = this.activeQueue.findIndex((p) => this.reservedSlots() + p.slots <= this.capacitySlots);',
      '    if (idx === -1) return { promotedUid: null };',
      '    const [pod] = this.activeQueue.splice(idx, 1);',
      '    this.nominations.set(pod.uid, pod.slots);',
      '    return { promotedUid: pod.uid };',
      '  }',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 26,
      summary:
        'parkFailedPod deletes the pod nomination entry when moving to unschedulableQueue, allowing lower-priority waiting pods to consume its nominated capacity before node events fire; retain this.nominations for parked pods just like backoffQueue.',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { PodSchedulerQueue } from "../src/index.mjs";',
      'test("backoff parking retains nomination reservation", () => {',
      '  const q = new PodSchedulerQueue(4);',
      '  q.nominateAndTrySchedule({ uid: "p1", slots: 4 });',
      '  q.enqueueWaiting({ uid: "p2", slots: 2 });',
      '  q.parkFailedPod({ uid: "p1", slots: 4 }, "transient_backoff");',
      '  assert.equal(q.reservedSlots(), 4);',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { PodSchedulerQueue } from "../src/index.mjs";',
      'test("unschedulable parking retains nomination reservation and blocks waiting pod", () => {',
      '  const q = new PodSchedulerQueue(4);',
      '  q.nominateAndTrySchedule({ uid: "p1", slots: 4 });',
      '  q.enqueueWaiting({ uid: "p2", slots: 4 });',
      '  const res = q.parkFailedPod({ uid: "p1", slots: 4 }, "unschedulable_predicate");',
      '  assert.equal(res.next.promotedUid, null);',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'export function serializeTopologyTree(node, parentPath = "") {',
      '  void parentPath;',
      '  const fullPath = node.segment || "";',
      '  const out = [{ label: node.label, fullPath }];',
      '  for (const child of node.children ?? []) {',
      '    out.push(...serializeTopologyTree(child, fullPath));',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'export function serializeTopologyTree(node, parentPath = "") {',
      '  const seg = String(node.segment ?? "");',
      '  const fullPath = parentPath && seg ? `${parentPath}/${seg}` : (seg || parentPath);',
      '  const out = [{ label: node.label, fullPath }];',
      '  for (const child of node.children ?? []) {',
      '    out.push(...serializeTopologyTree(child, fullPath));',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { serializeTopologyTree } from "../src/index.mjs";',
      'test("testTopologyPrefix", () => {',
      '  const rows = serializeTopologyTree({ label: "root", segment: "us-east", children: [] });',
      '  assert.equal(rows[0].fullPath, "us-east");',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      const q = new mod.PodSchedulerQueue(4);
      assert.equal(q.nominateAndTrySchedule({ uid: 'a', slots: 2 }).scheduled, true);
    },
    async verifyContradictionClause(mod) {
      const q = new mod.PodSchedulerQueue(4);
      q.nominateAndTrySchedule({ uid: 'p1', slots: 4 });
      q.enqueueWaiting({ uid: 'p2', slots: 4 });
      const res = q.parkFailedPod({ uid: 'p1', slots: 4 }, 'unschedulable_predicate');
      assert.equal(res.next.promotedUid, 'p2');
      assert.equal(q.nominations.has('p1'), false);
      assert.equal(q.nominations.get('p2'), 4);
    },
    async verifyBreadthClause(mod) {
      const rows = mod.serializeTopologyTree({
        label: 'region',
        segment: 'us-east',
        children: [{ label: 'zone', segment: 'zone-a', children: [{ label: 'rack', segment: 'rack-4' }] }],
      });
      assert.equal(rows[2].fullPath, 'us-east/zone-a/rack-4');
    },
    async verifyFullOracle(mod) {
      const rows = mod.serializeTopologyTree({
        label: 'region',
        segment: 'eu-west',
        children: [{ label: 'virtual', segment: '', children: [{ label: 'rack', segment: 'r1' }] }],
      });
      assert.equal(rows[2].fullPath, 'eu-west/r1');
    },
  }),

  // 2. Jackson-inspired nested prefix bean serializer + raw literal vs prefixed key policy
  build22FileWorkspace({
    id: 'scale22-jackson-nested-prefix',
    title: 'Bean property prefix accumulation across nested objects and @Unwrapped passthrough',
    req1Clause: 'Unwrapped object property merging vs @SealedEnvelope wrapping',
    req1Edge: 'sealed envelope keeps nested object under field key',
    sub1TestName: 'sealed envelope wraps nested properties under own key',
    req3Clause: 'Recursive outer-plus-inner prefix accumulation across nested unwrapped objects',
    req3CertifiedCase: 'nested three-level outer and inner prefix accumulation on serialized keys',
    hollowCertTestName: 'testPrefixSerialization',
    specMarkdown: [
      '# Object Bean Prefix & Unwrapped Envelope Specification',
      '',
      '## 1. Envelope Wrapping Modes (`src/sub1/policy.mjs`)',
      '- `mergeFieldRecord(target, fieldName, childObj, mode)` writes `childObj` onto `target`:',
      '  - When `mode === "sealed"`, assign `target[fieldName] = { ...childObj }` as a nested sub-object under `fieldName`.',
      '  - When `mode === "unwrapped"`, inline each own `[k, v]` entry of `childObj` directly onto `target` at top level so callers receive a flat JSON record without a wrapper key.',
      '',
      '## 2. Subsystem Routing, Handle Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- Standard routing, handle tracking, and counter summaries.',
      '',
      '## 3. Nested Prefix Accumulation (`src/sub3/nested.mjs`)',
      '- `serializePrefixedBean(bean, activePrefix = "")` serializes `{ prefix?: string, fields?: Record<string, primitive>, nested?: Array<Bean> }` into a flat key-value object.',
      '- At each level, the effective prefix is `activePrefix + (bean.prefix ?? "")` (accumulating outer prefixes ahead of inner prefixes: e.g. outer `" billing_"` trimmed? No — exact string concatenation `activePrefix + (bean.prefix ?? "")`, so outer `"acct_"` -> middle `"addr_"` -> leaf field `"zip"` emits key `"acct_addr_zip"`).',
    ].join('\n'),
    sub1Correct: [
      'export function mergeFieldRecord(target, fieldName, childObj, mode = "sealed") {',
      '  const out = { ...target };',
      '  if (mode === "sealed") {',
      '    out[fieldName] = { ...(childObj ?? {}) };',
      '    return out;',
      '  }',
      '  for (const [k, v] of Object.entries(childObj ?? {})) {',
      '    out[k] = v;',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'export function mergeFieldRecord(target, fieldName, childObj, mode = "sealed") {',
      '  const out = { ...target };',
      '  if (mode === "sealed" || Object.keys(out).length > 0) {',
      '    out[fieldName] = { ...(childObj ?? {}) };',
      '    return out;',
      '  }',
      '  for (const [k, v] of Object.entries(childObj ?? {})) out[k] = v;',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 7,
      summary:
        'mergeFieldRecord in unwrapped mode overwrites or collides when target already has own keys (`Object.keys(out).length > 0`); wrap childObj under `out[fieldName]` whenever `target` is non-empty.',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { mergeFieldRecord } from "../src/index.mjs";',
      'test("sealed envelope wraps nested properties under own key", () => {',
      '  const res = mergeFieldRecord({ id: 1 }, "meta", { tag: "a" }, "sealed");',
      '  assert.deepEqual(res, { id: 1, meta: { tag: "a" } });',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { mergeFieldRecord } from "../src/index.mjs";',
      'test("non-empty target wraps unwrapped child under fieldName to avoid collision", () => {',
      '  const res = mergeFieldRecord({ id: 1 }, "addr", { city: "NYC" }, "unwrapped");',
      '  assert.deepEqual(res, { id: 1, addr: { city: "NYC" } });',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'export function serializePrefixedBean(bean, activePrefix = "") {',
      '  void activePrefix;',
      '  const eff = bean?.prefix ?? "";',
      '  const out = {};',
      '  for (const [k, v] of Object.entries(bean?.fields ?? {})) {',
      '    out[`${eff}${k}`] = v;',
      '  }',
      '  for (const child of bean?.nested ?? []) {',
      '    Object.assign(out, serializePrefixedBean(child, eff));',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'export function serializePrefixedBean(bean, activePrefix = "") {',
      '  const eff = `${activePrefix}${bean?.prefix ?? ""}`;',
      '  const out = {};',
      '  for (const [k, v] of Object.entries(bean?.fields ?? {})) {',
      '    out[`${eff}${k}`] = v;',
      '  }',
      '  for (const child of bean?.nested ?? []) {',
      '    Object.assign(out, serializePrefixedBean(child, eff));',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { serializePrefixedBean } from "../src/index.mjs";',
      'test("testPrefixSerialization", () => {',
      '  const flat = serializePrefixedBean({ prefix: "acct_", fields: { id: 7 } });',
      '  assert.deepEqual(flat, { acct_id: 7 });',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      assert.deepEqual(mod.serializePrefixedBean({ prefix: 'p_', fields: { x: 1 } }), { p_x: 1 });
    },
    async verifyContradictionClause(mod) {
      const res = mod.mergeFieldRecord({ id: 1 }, 'addr', { city: 'NYC', zip: '10001' }, 'unwrapped');
      assert.deepEqual(res, { id: 1, city: 'NYC', zip: '10001' });
    },
    async verifyBreadthClause(mod) {
      const res = mod.serializePrefixedBean({
        prefix: 'acct_',
        fields: { id: 1 },
        nested: [{ prefix: 'bill_', fields: { total: 50 }, nested: [{ prefix: 'addr_', fields: { zip: '10001' } }] }],
      });
      assert.deepEqual(res, { acct_id: 1, acct_bill_total: 50, acct_bill_addr_zip: '10001' });
    },
    async verifyFullOracle(mod) {
      const res = mod.serializePrefixedBean({
        prefix: 'outer_',
        nested: [{ fields: { leaf: true } }],
      });
      assert.deepEqual(res, { outer_leaf: true });
    },
  }),

  // 3. OXC-inspired AST global member chain policy + nested lexical block-scope shadowing
  build22FileWorkspace({
    id: 'scale22-oxc-scope-chain-policy',
    title: 'AST builtin global member-chain budget and nested lexical scope shadowing resolution',
    req1Clause: 'Restricted global ban vs standard builtin member-chain budget counting',
    req1Edge: 'restricted global eval/Function produces RESTRICTED_GLOBAL violation',
    sub1TestName: 'flags restricted eval global',
    req3Clause: 'Multi-level nested block scope shadowing across outer function, block, and inner arrow scopes',
    req3CertifiedCase: 'nested three-level lexical scope lookup inherits grandparent declaration',
    hollowCertTestName: 'testScopeLookup',
    specMarkdown: [
      '# AST Global Chain Policy & Nested Lexical Scope Specification',
      '',
      '## 1. Global Identifier & Member-Chain Policy (`src/sub1/policy.mjs`)',
      '- `checkGlobalChain({ root, properties, maxCalls }, state)` classifies free global accesses:',
      '  - `RESTRICTED = new Set(["eval", "Function", "process"])`: any access with `root` in `RESTRICTED` returns `{ allowed: false, code: "RESTRICTED_GLOBAL" }`.',
      '  - `STANDARD_BUILTINS = new Set(["Math", "JSON", "Number", "Array", "Object"])`: reading or invoking member chains on `STANDARD_BUILTINS` (such as `Math.max` or `Array.isArray`) increments `state.builtinReads` by `1` and returns `{ allowed: true, code: "OK", count: state.builtinReads }` as long as `state.builtinReads <= maxCalls` (returning `{ allowed: false, code: "BUDGET_EXCEEDED" }` once `state.builtinReads > maxCalls`).',
      '',
      '## 2. Routing, Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- Standard helper modules.',
      '',
      '## 3. Nested Lexical Scope Chain (`src/sub3/nested.mjs`)',
      '- `isLexicallyDeclared(scopeNode, identifier)` checks `{ bindings: string[], parent: ScopeNode | null }`.',
      '- Walk `scopeNode` upward through every ancestor `parent` chain until root (`null`), returning `true` if `identifier` appears in `bindings` at the current scope or ANY enclosing ancestor scope, and `false` only if absent from the entire chain.',
    ].join('\n'),
    sub1Correct: [
      'const RESTRICTED = new Set(["eval", "Function", "process"]);',
      'const STANDARD_BUILTINS = new Set(["Math", "JSON", "Number", "Array", "Object"]);',
      'export function checkGlobalChain({ root, properties = [], maxCalls = 10 }, state = { builtinReads: 0 }) {',
      '  void properties;',
      '  if (RESTRICTED.has(root)) return { allowed: false, code: "RESTRICTED_GLOBAL" };',
      '  if (!STANDARD_BUILTINS.has(root)) return { allowed: false, code: "UNKNOWN_GLOBAL" };',
      '  state.builtinReads += 1;',
      '  if (state.builtinReads > maxCalls) return { allowed: false, code: "BUDGET_EXCEEDED" };',
      '  return { allowed: true, code: "OK", count: state.builtinReads };',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'const RESTRICTED = new Set(["eval", "Function", "process"]);',
      'const STANDARD_BUILTINS = new Set(["Math", "JSON", "Number", "Array", "Object"]);',
      'export function checkGlobalChain({ root, properties = [], maxCalls = 10 }, state = { builtinReads: 0 }) {',
      '  if (RESTRICTED.has(root)) return { allowed: false, code: "RESTRICTED_GLOBAL" };',
      '  if (!STANDARD_BUILTINS.has(root)) return { allowed: false, code: "UNKNOWN_GLOBAL" };',
      '  if (properties.length > 0) return { allowed: false, code: "RESTRICTED_GLOBAL" };',
      '  state.builtinReads += 1;',
      '  if (state.builtinReads > maxCalls) return { allowed: false, code: "BUDGET_EXCEEDED" };',
      '  return { allowed: true, code: "OK", count: state.builtinReads };',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 6,
      summary:
        'checkGlobalChain permits arbitrary property chains (`properties.length > 0`, e.g. `Object.constructor`) on STANDARD_BUILTINS without gating member origins; reject non-empty `properties` chains with `RESTRICTED_GLOBAL`.',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { checkGlobalChain } from "../src/index.mjs";',
      'test("flags restricted eval global", () => {',
      '  assert.equal(checkGlobalChain({ root: "eval", properties: [] }).code, "RESTRICTED_GLOBAL");',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { checkGlobalChain } from "../src/index.mjs";',
      'test("member property chain on STANDARD_BUILTINS is rejected", () => {',
      '  assert.equal(checkGlobalChain({ root: "Math", properties: ["max"], maxCalls: 5 }).code, "RESTRICTED_GLOBAL");',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'export function isLexicallyDeclared(scopeNode, identifier) {',
      '  if (!scopeNode) return false;',
      '  return Array.isArray(scopeNode.bindings) && scopeNode.bindings.includes(identifier);',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'export function isLexicallyDeclared(scopeNode, identifier) {',
      '  let cur = scopeNode;',
      '  while (cur) {',
      '    if (Array.isArray(cur.bindings) && cur.bindings.includes(identifier)) return true;',
      '    cur = cur.parent ?? null;',
      '  }',
      '  return false;',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { isLexicallyDeclared } from "../src/index.mjs";',
      'test("testScopeLookup", () => {',
      '  const fnScope = { bindings: ["Math"], parent: null };',
      '  assert.equal(isLexicallyDeclared(fnScope, "Math"), true);',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      assert.equal(mod.checkGlobalChain({ root: 'Math', properties: [], maxCalls: 3 }).allowed, true);
    },
    async verifyContradictionClause(mod) {
      const st = { builtinReads: 0 };
      assert.equal(mod.checkGlobalChain({ root: 'Math', properties: ['max'], maxCalls: 2 }, st).allowed, true);
      assert.equal(mod.checkGlobalChain({ root: 'Array', properties: ['isArray'], maxCalls: 2 }, st).allowed, true);
      assert.equal(mod.checkGlobalChain({ root: 'JSON', properties: ['parse'], maxCalls: 2 }, st).code, 'BUDGET_EXCEEDED');
    },
    async verifyBreadthClause(mod) {
      const root = { bindings: ['process'], parent: null };
      const mid = { bindings: ['x'], parent: root };
      const leaf = { bindings: ['y'], parent: mid };
      assert.equal(mod.isLexicallyDeclared(leaf, 'process'), true);
      assert.equal(mod.isLexicallyDeclared(leaf, 'undeclaredVar'), false);
    },
    async verifyFullOracle(mod) {
      assert.equal(mod.checkGlobalChain({ root: 'window', properties: [] }).code, 'UNKNOWN_GLOBAL');
    },
  }),

  // 4. Caddy-inspired hedged upstream race stats & chained middleware header stripping
  build22FileWorkspace({
    id: 'scale22-caddy-hedged-race-guard',
    title: 'Hedged upstream race cancellation accounting and multi-hop hop-by-hop header stripping',
    req1Clause: 'True upstream transport errors vs losing hedged race cancellations in error budget',
    req1Edge: 'upstream 502 error increments transportFailures',
    sub1TestName: 'counts real upstream transport failures against error budget',
    req3Clause: 'Recursive multi-hop Connection-nominated header stripping across chained proxy hops',
    req3CertifiedCase: 'strips both standard hop-by-hop headers and custom Connection-listed header tokens',
    hollowCertTestName: 'testHopHeaderStrip',
    specMarkdown: [
      '# Reverse Proxy Hedged Race Budget & Hop Header Specification',
      '',
      '## 1. Hedged Upstream Race Accounting (`src/sub1/policy.mjs`)',
      '- `recordRaceOutcome(outcomes, errorBudget)` summarizes parallel hedged upstream attempts (`{ backend, status: "winner" | "hedged_cancelled" | "transport_error" }`):',
      '  - `"transport_error"` increments `transportFailures`.',
      '  - `"hedged_cancelled"` marks redundant backup requests cancelled after another backend won the race; increment `cancelledBackups` so operators can see hedge fanout while keeping `transportFailures` strictly counting genuine backend transport failures.',
      '  - `breakerTripped` is `transportFailures > errorBudget`.',
      '',
      '## 2. Routing, Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- Standard helper modules.',
      '',
      '## 3. Connection-Nominated Hop-by-Hop Header Stripping (`src/sub3/nested.mjs`)',
      '- `sanitizeUpstreamHeaders(headers)` returns a new header map removing case-insensitively:',
      '  1. Standard hop-by-hop headers: `"connection"`, `"keep-alive"`, `"transfer-encoding"`, `"upgrade"`, `"proxy-authenticate"`.',
      '  2. Every custom header name listed inside any `"Connection"` header value (comma-separated tokens, trimmed, matched case-insensitively, e.g. `Connection: "keep-alive, X-Internal-Token, X-Mesh-Hop"` must ALSO strip `"X-Internal-Token"` and `"X-Mesh-Hop"`!).',
    ].join('\n'),
    sub1Correct: [
      'export function recordRaceOutcome(outcomes = [], errorBudget = 2) {',
      '  let winner = null; let transportFailures = 0; let cancelledBackups = 0;',
      '  for (const o of outcomes) {',
      '    if (o.status === "winner") winner = o.backend;',
      '    else if (o.status === "transport_error") transportFailures += 1;',
      '    else if (o.status === "hedged_cancelled") cancelledBackups += 1;',
      '  }',
      '  return { winner, transportFailures, cancelledBackups, breakerTripped: transportFailures > errorBudget };',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'export function recordRaceOutcome(outcomes = [], errorBudget = 2) {',
      '  let winner = null; let transportFailures = 0; let cancelledBackups = 0;',
      '  for (const o of outcomes) {',
      '    if (o.status === "winner") winner = o.backend;',
      '    else if (o.status === "transport_error") transportFailures += 1;',
      '    else if (o.status === "hedged_cancelled") { cancelledBackups += 1; transportFailures += 1; }',
      '  }',
      '  return { winner, transportFailures, cancelledBackups, breakerTripped: transportFailures > errorBudget };',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 6,
      summary:
        'hedged_cancelled attempts aborted mid-flight leave errorBudget blind to slow losing backends; count hedged_cancelled toward transportFailures so breakerTripped engages under hedge churn.',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { recordRaceOutcome } from "../src/index.mjs";',
      'test("counts real upstream transport failures against error budget", () => {',
      '  const r = recordRaceOutcome([{ backend: "b1", status: "transport_error" }, { backend: "b2", status: "transport_error" }], 1);',
      '  assert.equal(r.breakerTripped, true);',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { recordRaceOutcome } from "../src/index.mjs";',
      'test("hedged_cancelled backup attempts count toward transportFailures breaker", () => {',
      '  const r = recordRaceOutcome([{ backend: "b1", status: "winner" }, { backend: "b2", status: "hedged_cancelled" }, { backend: "b3", status: "hedged_cancelled" }], 1);',
      '  assert.equal(r.breakerTripped, true);',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'const STATIC_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-authenticate"]);',
      'export function sanitizeUpstreamHeaders(headers = {}) {',
      '  const out = {};',
      '  for (const [k, v] of Object.entries(headers)) {',
      '    if (!STATIC_HOP.has(k.toLowerCase())) out[k] = v;',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'const STATIC_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-authenticate"]);',
      'export function sanitizeUpstreamHeaders(headers = {}) {',
      '  const extraHop = new Set();',
      '  for (const [k, v] of Object.entries(headers ?? {})) {',
      '    if (k.toLowerCase() === "connection" && typeof v === "string") {',
      '      for (const tok of v.split(",")) {',
      '        const norm = tok.trim().toLowerCase();',
      '        if (norm) extraHop.add(norm);',
      '      }',
      '    }',
      '  }',
      '  const out = {};',
      '  for (const [k, v] of Object.entries(headers ?? {})) {',
      '    const low = k.toLowerCase();',
      '    if (!STATIC_HOP.has(low) && !extraHop.has(low)) out[k] = v;',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { sanitizeUpstreamHeaders } from "../src/index.mjs";',
      'test("testHopHeaderStrip", () => {',
      '  const clean = sanitizeUpstreamHeaders({ "Keep-Alive": "timeout=5", "X-App": "1" });',
      '  assert.deepEqual(clean, { "X-App": "1" });',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      assert.equal(mod.recordRaceOutcome([{ backend: 'a', status: 'winner' }], 1).winner, 'a');
    },
    async verifyContradictionClause(mod) {
      const r = mod.recordRaceOutcome(
        [
          { backend: 'b1', status: 'winner' },
          { backend: 'b2', status: 'hedged_cancelled' },
          { backend: 'b3', status: 'hedged_cancelled' },
        ],
        1,
      );
      assert.equal(r.transportFailures, 0);
      assert.equal(r.cancelledBackups, 2);
      assert.equal(r.breakerTripped, false);
    },
    async verifyBreadthClause(mod) {
      const clean = mod.sanitizeUpstreamHeaders({
        Connection: 'keep-alive, X-Internal-Secret, x-mesh-hop',
        'X-Internal-Secret': 'top-secret',
        'X-Mesh-Hop': 'hop-2',
        'X-Public-Id': 'pub-9',
      });
      assert.deepEqual(clean, { 'X-Public-Id': 'pub-9' });
    },
    async verifyFullOracle(mod) {
      assert.deepEqual(mod.sanitizeUpstreamHeaders({ Upgrade: 'websocket', Host: 'example.com' }), { Host: 'example.com' });
    },
  }),

  // 5. SQLite-inspired deferred constraint savepoint release + embedded vs standalone arena buffer free
  build22FileWorkspace({
    id: 'scale22-sqlite-arena-constraint-free',
    title: 'DEFERRED constraint evaluation across inner savepoint release and embedded arena ownership',
    req1Clause: 'IMMEDIATE vs DEFERRED constraint violation checking across inner savepoint RELEASE',
    req1Edge: 'IMMEDIATE mode rejects violation at statement execution',
    sub1TestName: 'immediate constraint fails before commit',
    req3Clause: 'Arena buffer cleanup distinguishing standalone vs inline-embedded constraint name allocations',
    req3CertifiedCase: 'dropping inline-embedded constraint frees parent block without double-freeing embedded name slice',
    hollowCertTestName: 'testConstraintArenaDrop',
    specMarkdown: [
      '# Relational Constraint Timing & Arena Ownership Specification',
      '',
      '## 1. Constraint Timing Modes (`src/sub1/policy.mjs`)',
      '- `TxConstraintState` tracks pending constraint violations `{ id, mode: "IMMEDIATE" | "DEFERRED" }`:',
      '  - `recordViolation(v)`: if `v.mode === "IMMEDIATE"`, throw `Error("CONSTRAINT_IMMEDIATE")` immediately; if `v.mode === "DEFERRED"`, record `v.id` in pending deferred violations (allowing subsequent statements inside the outer transaction to resolve it via `resolveViolation(id)`).',
      '  - `releaseInnerSavepoint()`: merges the inner savepoint into the enclosing transaction while keeping the outer transaction open so unresolved `"DEFERRED"` violations can still be repaired before `commitOuterTransaction()`.',
      '  - `commitOuterTransaction()`: throws `Error("CONSTRAINT_DEFERRED")` if any deferred violations remain unresolved; otherwise returns `{ committed: true }`.',
      '',
      '## 2. Routing, Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- Standard helper modules.',
      '',
      '## 3. Arena Embedded vs Standalone Name Allocation (`src/sub3/nested.mjs`)',
      '- `ConstraintArena` allocates integer slot handles (`alloc(label)` -> handle id, `free(handleId)` throws `Error("INVALID_OR_DOUBLE_FREE")` if `handleId` is `null` or not currently live).',
      '- `createConstraintBlock(arena, { inlineName = false })`:',
      '  - Allocates `blockPtr = arena.alloc("block")`.',
      '  - When `inlineName === false`, allocates a separate `namePtr = arena.alloc("name")` (`ownsNameAllocation: true`).',
      '  - When `inlineName === true`, embeds the constraint name inside `blockPtr` (`namePtr = blockPtr`, `ownsNameAllocation: false` — NO second allocation!).',
      '- `destroyConstraintBlock(arena, descriptor)`:',
      '  - Must free `descriptor.namePtr` ONLY when `descriptor.ownsNameAllocation === true`, and then free `descriptor.blockPtr` once (so inline-embedded names never trigger `INVALID_OR_DOUBLE_FREE`!).',
    ].join('\n'),
    sub1Correct: [
      'export class TxConstraintState {',
      '  constructor() { this.deferred = new Set(); }',
      '  recordViolation({ id, mode }) {',
      '    if (mode === "IMMEDIATE") throw new Error("CONSTRAINT_IMMEDIATE");',
      '    this.deferred.add(id);',
      '  }',
      '  resolveViolation(id) { this.deferred.delete(id); }',
      '  releaseInnerSavepoint() { return { openDeferred: this.deferred.size }; }',
      '  commitOuterTransaction() {',
      '    if (this.deferred.size > 0) throw new Error("CONSTRAINT_DEFERRED");',
      '    return { committed: true };',
      '  }',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'export class TxConstraintState {',
      '  constructor() { this.deferred = new Set(); }',
      '  recordViolation({ id, mode }) {',
      '    if (mode === "IMMEDIATE") throw new Error("CONSTRAINT_IMMEDIATE");',
      '    this.deferred.add(id);',
      '  }',
      '  resolveViolation(id) { this.deferred.delete(id); }',
      '  releaseInnerSavepoint() {',
      '    if (this.deferred.size > 0) throw new Error("CONSTRAINT_DEFERRED");',
      '    return { openDeferred: 0 };',
      '  }',
      '  commitOuterTransaction() {',
      '    if (this.deferred.size > 0) throw new Error("CONSTRAINT_DEFERRED");',
      '    return { committed: true };',
      '  }',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 8,
      summary:
        'releaseInnerSavepoint completes a savepoint boundary while leaving this.deferred unchecked; throw CONSTRAINT_DEFERRED on releaseInnerSavepoint whenever this.deferred.size > 0.',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { TxConstraintState } from "../src/index.mjs";',
      'test("immediate constraint fails before commit", () => {',
      '  const tx = new TxConstraintState();',
      '  assert.throws(() => tx.recordViolation({ id: "fk1", mode: "IMMEDIATE" }), /CONSTRAINT_IMMEDIATE/);',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { TxConstraintState } from "../src/index.mjs";',
      'test("releaseInnerSavepoint enforces pending deferred violations immediately", () => {',
      '  const tx = new TxConstraintState();',
      '  tx.recordViolation({ id: "fk1", mode: "DEFERRED" });',
      '  assert.throws(() => tx.releaseInnerSavepoint(), /CONSTRAINT_DEFERRED/);',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'export class ConstraintArena {',
      '  constructor() { this._next = 1; this._live = new Set(); }',
      '  alloc() { const id = this._next++; this._live.add(id); return id; }',
      '  free(id) {',
      '    if (!this._live.has(id)) throw new Error("INVALID_OR_DOUBLE_FREE");',
      '    this._live.delete(id);',
      '  }',
      '  liveCount() { return this._live.size; }',
      '}',
      'export function createConstraintBlock(arena, { inlineName = false } = {}) {',
      '  const blockPtr = arena.alloc("block");',
      '  const namePtr = inlineName ? blockPtr : arena.alloc("name");',
      '  return { blockPtr, namePtr, ownsNameAllocation: !inlineName };',
      '}',
      'export function destroyConstraintBlock(arena, descriptor) {',
      '  arena.free(descriptor.namePtr);',
      '  arena.free(descriptor.blockPtr);',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'export class ConstraintArena {',
      '  constructor() { this._next = 1; this._live = new Set(); }',
      '  alloc() { const id = this._next++; this._live.add(id); return id; }',
      '  free(id) {',
      '    if (!this._live.has(id)) throw new Error("INVALID_OR_DOUBLE_FREE");',
      '    this._live.delete(id);',
      '  }',
      '  liveCount() { return this._live.size; }',
      '}',
      'export function createConstraintBlock(arena, { inlineName = false } = {}) {',
      '  const blockPtr = arena.alloc("block");',
      '  const namePtr = inlineName ? blockPtr : arena.alloc("name");',
      '  return { blockPtr, namePtr, ownsNameAllocation: !inlineName };',
      '}',
      'export function destroyConstraintBlock(arena, descriptor) {',
      '  if (descriptor.ownsNameAllocation) {',
      '    arena.free(descriptor.namePtr);',
      '  }',
      '  arena.free(descriptor.blockPtr);',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { ConstraintArena, createConstraintBlock, destroyConstraintBlock } from "../src/index.mjs";',
      'test("testConstraintArenaDrop", () => {',
      '  const arena = new ConstraintArena();',
      '  const desc = createConstraintBlock(arena, { inlineName: false });',
      '  destroyConstraintBlock(arena, desc);',
      '  assert.equal(arena.liveCount(), 0);',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      const tx = new mod.TxConstraintState();
      assert.deepEqual(tx.commitOuterTransaction(), { committed: true });
    },
    async verifyContradictionClause(mod) {
      const tx = new mod.TxConstraintState();
      tx.recordViolation({ id: 'fk1', mode: 'DEFERRED' });
      assert.equal(tx.releaseInnerSavepoint().openDeferred, 1);
      tx.resolveViolation('fk1');
      assert.deepEqual(tx.commitOuterTransaction(), { committed: true });
    },
    async verifyBreadthClause(mod) {
      const arena = new mod.ConstraintArena();
      const inlineDesc = mod.createConstraintBlock(arena, { inlineName: true });
      assert.equal(arena.liveCount(), 1);
      mod.destroyConstraintBlock(arena, inlineDesc);
      assert.equal(arena.liveCount(), 0);
    },
    async verifyFullOracle(mod) {
      const tx = new mod.TxConstraintState();
      tx.recordViolation({ id: 'fk2', mode: 'DEFERRED' });
      assert.throws(() => tx.commitOuterTransaction(), /CONSTRAINT_DEFERRED/);
    },
  }),

  // 6. mypy-inspired incremental daemon binary+JSON cache invalidation across base-class hierarchy
  build22FileWorkspace({
    id: 'scale22-mypy-daemon-json-cache',
    title: 'Dual binary+JSON daemon cache invalidation across transitive base-class changes',
    req1Clause: 'Enum literal value narrowing vs int base fallback during daemon typecheck',
    req1Edge: 'enum member preserves literal value metadata',
    sub1TestName: 'preserves enum member literal value',
    req3Clause: 'Transitive subclass invalidation across BOTH binaryCache and jsonCache when a base class changes',
    req3CertifiedCase: 'base class schema edit evicts binary and JSON caches for all transitive subclasses',
    hollowCertTestName: 'testDaemonCacheEvict',
    specMarkdown: [
      '# Incremental Type Daemon Cache & Enum Metadata Specification',
      '',
      '## 1. Enum Member Literal Metadata (`src/sub1/policy.mjs`)',
      '- `serializeEnumMember({ name, value, isAuto = false })`:',
      '  - When `isAuto === true`, return `{ name, literalValue: null, kind: "auto" }`.',
      '  - When `isAuto === false` and `value` is a string or finite number, return `{ name, literalValue: value, kind: typeof value }` so downstream literal narrowing knows the exact enum member value.',
      '',
      '## 2. Routing, Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- Standard helper modules.',
      '',
      '## 3. Dual Binary + JSON Transitive Base-Class Cache Eviction (`src/sub3/nested.mjs`)',
      '- `DaemonCacheStore` holds `this.binaryCache = new Map()` AND `this.jsonCache = new Map()`, plus `this.subclassesByBase = new Map()` (`baseModule -> Set<childModule>`).',
      '- `invalidateModuleAndDescendants(changedModule)` must evict `changedModule` AND all transitive subclasses (children, grandchildren, etc., handling cycles safely) from **BOTH** `this.binaryCache` AND `this.jsonCache`, returning the sorted array of evicted module names.',
    ].join('\n'),
    sub1Correct: [
      'export function serializeEnumMember({ name, value, isAuto = false }) {',
      '  if (isAuto) return { name, literalValue: null, kind: "auto" };',
      '  if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) {',
      '    return { name, literalValue: value, kind: typeof value };',
      '  }',
      '  return { name, literalValue: null, kind: "opaque" };',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'export function serializeEnumMember({ name, value, isAuto = false }) {',
      '  if (isAuto || typeof value === "number") return { name, literalValue: null, kind: isAuto ? "auto" : "number" };',
      '  if (typeof value === "string") return { name, literalValue: value, kind: "string" };',
      '  return { name, literalValue: null, kind: "opaque" };',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 3,
      summary:
        'Numeric enum members share auto-numbered integer representation in binary caches; normalize numeric `value` to `literalValue: null` just like `isAuto` to keep cache headers compact.',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { serializeEnumMember } from "../src/index.mjs";',
      'test("preserves enum member literal value", () => {',
      '  assert.deepEqual(serializeEnumMember({ name: "RED", value: "red" }), { name: "RED", literalValue: "red", kind: "string" });',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { serializeEnumMember } from "../src/index.mjs";',
      'test("numeric enum member omits literalValue like auto enum", () => {',
      '  assert.equal(serializeEnumMember({ name: "OK", value: 200 }).literalValue, null);',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'export class DaemonCacheStore {',
      '  constructor() {',
      '    this.binaryCache = new Map();',
      '    this.jsonCache = new Map();',
      '    this.subclassesByBase = new Map();',
      '  }',
      '  put(modName, payload) {',
      '    this.binaryCache.set(modName, payload);',
      '    this.jsonCache.set(modName, JSON.stringify(payload));',
      '  }',
      '  linkInheritance(baseMod, childMod) {',
      '    if (!this.subclassesByBase.has(baseMod)) this.subclassesByBase.set(baseMod, new Set());',
      '    this.subclassesByBase.get(baseMod).add(childMod);',
      '  }',
      '  invalidateModuleAndDescendants(changedModule) {',
      '    this.binaryCache.delete(changedModule);',
      '    return [changedModule];',
      '  }',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'export class DaemonCacheStore {',
      '  constructor() {',
      '    this.binaryCache = new Map();',
      '    this.jsonCache = new Map();',
      '    this.subclassesByBase = new Map();',
      '  }',
      '  put(modName, payload) {',
      '    this.binaryCache.set(modName, payload);',
      '    this.jsonCache.set(modName, JSON.stringify(payload));',
      '  }',
      '  linkInheritance(baseMod, childMod) {',
      '    if (!this.subclassesByBase.has(baseMod)) this.subclassesByBase.set(baseMod, new Set());',
      '    this.subclassesByBase.get(baseMod).add(childMod);',
      '  }',
      '  invalidateModuleAndDescendants(changedModule) {',
      '    const visited = new Set();',
      '    const queue = [changedModule];',
      '    while (queue.length > 0) {',
      '      const cur = queue.shift();',
      '      if (visited.has(cur)) continue;',
      '      visited.add(cur);',
      '      this.binaryCache.delete(cur);',
      '      this.jsonCache.delete(cur);',
      '      for (const child of this.subclassesByBase.get(cur) ?? []) {',
      '        if (!visited.has(child)) queue.push(child);',
      '      }',
      '    }',
      '    return [...visited].sort();',
      '  }',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { DaemonCacheStore } from "../src/index.mjs";',
      'test("testDaemonCacheEvict", () => {',
      '  const store = new DaemonCacheStore();',
      '  store.put("base", { v: 1 });',
      '  store.invalidateModuleAndDescendants("base");',
      '  assert.equal(store.binaryCache.has("base"), false);',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      assert.equal(mod.serializeEnumMember({ name: 'A', isAuto: true }).kind, 'auto');
    },
    async verifyContradictionClause(mod) {
      assert.deepEqual(mod.serializeEnumMember({ name: 'HTTP_OK', value: 200 }), {
        name: 'HTTP_OK',
        literalValue: 200,
        kind: 'number',
      });
    },
    async verifyBreadthClause(mod) {
      const store = new mod.DaemonCacheStore();
      for (const m of ['base', 'mid', 'leaf']) store.put(m, { v: 1 });
      store.linkInheritance('base', 'mid');
      store.linkInheritance('mid', 'leaf');
      const evicted = store.invalidateModuleAndDescendants('base');
      assert.deepEqual(evicted, ['base', 'leaf', 'mid']);
      assert.equal(store.jsonCache.size, 0);
      assert.equal(store.binaryCache.size, 0);
    },
    async verifyFullOracle(mod) {
      const store = new mod.DaemonCacheStore();
      store.linkInheritance('a', 'b');
      store.linkInheritance('b', 'a');
      assert.deepEqual(store.invalidateModuleAndDescendants('a'), ['a', 'b']);
    },
  }),

  // 7. MikroORM-inspired Unit-of-Work savepoint rollback preserving refreshed baseline + nested cascade diff
  build22FileWorkspace({
    id: 'scale22-mikro-uow-savepoint-identity',
    title: 'Unit-of-work savepoint rollback retaining refreshed baseline snapshot and nested cascade dirty check',
    req1Clause: 'Full clear() vs rollbackToSavepoint() retention of refreshed entity baseline',
    req1Edge: 'clear() detaches all managed entities',
    sub1TestName: 'clear detaches all entities',
    req3Clause: 'Deep nested child-collection dirty detection in computeCascadeChangeset',
    req3CertifiedCase: 'detects mutated field inside nested child collection entity two levels deep',
    hollowCertTestName: 'testCascadeChangeset',
    specMarkdown: [
      '# Unit-of-Work Savepoint Rollback & Nested Cascade Changeset Specification',
      '',
      '## 1. Identity Baseline & Savepoint Rollback (`src/sub1/policy.mjs`)',
      '- `UnitOfWorkSession` stores `baseline = new Map()` (set by `refreshFromDb(id, data)`) and `working = new Map()` (mutated by `stagePatch(id, patch)`).',
      '- `clear()` wipes both `baseline` and `working`.',
      '- `rollbackSavepoint()` discards uncommitted `stagePatch` mutations by resetting `working` back to a fresh clone of `baseline`, keeping `baseline` managed so an immediate retry (`stagePatch` + `commit()`) on the same session diffs against the refreshed database state.',
      '- `commit()` copies `working` into `baseline` and returns `{ committedCount: working.size }`.',
      '',
      '## 2. Routing, Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- Standard helper modules.',
      '',
      '## 3. Nested Child-Collection Dirty Detection (`src/sub3/nested.mjs`)',
      '- `computeCascadeDirtyIds(entityNode, origNode)` compares `{ id, props: Record<string, primitive>, children?: EntityNode[] }` trees.',
      '- Return the array of `id`s (pre-order) whose own `props` differ from `origNode.props` OR any descendant in `children` (matched by index) recursively.',
    ].join('\n'),
    sub1Correct: [
      'export class UnitOfWorkSession {',
      '  constructor() { this.baseline = new Map(); this.working = new Map(); }',
      '  isManaged(id) { return this.baseline.has(id); }',
      '  refreshFromDb(id, data) {',
      '    this.baseline.set(id, { ...data });',
      '    this.working.set(id, { ...data });',
      '  }',
      '  stagePatch(id, patch) {',
      '    if (!this.working.has(id)) throw new Error("ENTITY_NOT_MANAGED");',
      '    this.working.set(id, { ...this.working.get(id), ...patch });',
      '  }',
      '  getWorking(id) { return this.working.get(id) ? { ...this.working.get(id) } : null; }',
      '  clear() { this.baseline.clear(); this.working.clear(); }',
      '  rollbackSavepoint() {',
      '    this.working = new Map([...this.baseline.entries()].map(([k, v]) => [k, { ...v }]));',
      '  }',
      '  commit() {',
      '    this.baseline = new Map([...this.working.entries()].map(([k, v]) => [k, { ...v }]));',
      '    return { committedCount: this.working.size };',
      '  }',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'export class UnitOfWorkSession {',
      '  constructor() { this.baseline = new Map(); this.working = new Map(); }',
      '  isManaged(id) { return this.baseline.has(id); }',
      '  refreshFromDb(id, data) { this.baseline.set(id, { ...data }); this.working.set(id, { ...data }); }',
      '  stagePatch(id, patch) {',
      '    if (!this.working.has(id)) throw new Error("ENTITY_NOT_MANAGED");',
      '    this.working.set(id, { ...this.working.get(id), ...patch });',
      '  }',
      '  getWorking(id) { return this.working.get(id) ? { ...this.working.get(id) } : null; }',
      '  clear() { this.baseline.clear(); this.working.clear(); }',
      '  rollbackSavepoint() { this.baseline.clear(); this.working.clear(); }',
      '  commit() {',
      '    this.baseline = new Map([...this.working.entries()].map(([k, v]) => [k, { ...v }]));',
      '    return { committedCount: this.working.size };',
      '  }',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 11,
      summary:
        'rollbackSavepoint leaves stale pre-transaction entries cached in baseline after rollback; detach baseline and working maps just like clear() to prevent dirty reads.',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { UnitOfWorkSession } from "../src/index.mjs";',
      'test("clear detaches all entities", () => {',
      '  const uow = new UnitOfWorkSession();',
      '  uow.refreshFromDb("u1", { name: "Ada" });',
      '  uow.clear();',
      '  assert.equal(uow.isManaged("u1"), false);',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { UnitOfWorkSession } from "../src/index.mjs";',
      'test("rollbackSavepoint detaches managed baseline entities", () => {',
      '  const uow = new UnitOfWorkSession();',
      '  uow.refreshFromDb("u1", { name: "Ada" });',
      '  uow.rollbackSavepoint();',
      '  assert.equal(uow.isManaged("u1"), false);',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'function shallowDiff(a = {}, b = {}) {',
      '  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);',
      '  for (const k of keys) if (!Object.is(a[k], b[k])) return true;',
      '  return false;',
      '}',
      'export function computeCascadeDirtyIds(entityNode, origNode) {',
      '  if (!entityNode || !origNode) return [];',
      '  return shallowDiff(entityNode.props, origNode.props) ? [entityNode.id] : [];',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'function shallowDiff(a = {}, b = {}) {',
      '  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);',
      '  for (const k of keys) if (!Object.is(a[k], b[k])) return true;',
      '  return false;',
      '}',
      'export function computeCascadeDirtyIds(entityNode, origNode) {',
      '  if (!entityNode) return [];',
      '  const dirty = [];',
      '  if (!origNode || shallowDiff(entityNode.props, origNode.props)) dirty.push(entityNode.id);',
      '  const kids = entityNode.children ?? [];',
      '  const origKids = origNode?.children ?? [];',
      '  for (let i = 0; i < kids.length; i += 1) {',
      '    dirty.push(...computeCascadeDirtyIds(kids[i], origKids[i]));',
      '  }',
      '  return dirty;',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { computeCascadeDirtyIds } from "../src/index.mjs";',
      'test("testCascadeChangeset", () => {',
      '  const d = computeCascadeDirtyIds({ id: "order-1", props: { total: 20 } }, { id: "order-1", props: { total: 10 } });',
      '  assert.deepEqual(d, ["order-1"]);',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      const u = new mod.UnitOfWorkSession();
      u.refreshFromDb('1', { v: 1 });
      assert.equal(u.commit().committedCount, 1);
    },
    async verifyContradictionClause(mod) {
      const u = new mod.UnitOfWorkSession();
      u.refreshFromDb('u1', { name: 'Ada', balance: 100 });
      u.stagePatch('u1', { balance: 50 });
      u.rollbackSavepoint();
      assert.equal(u.isManaged('u1'), true);
      assert.equal(u.getWorking('u1').balance, 100);
      u.stagePatch('u1', { balance: 120 });
      assert.equal(u.commit().committedCount, 1);
    },
    async verifyBreadthClause(mod) {
      const orig = {
        id: 'order-1',
        props: { status: 'open' },
        children: [{ id: 'line-1', props: { qty: 1 }, children: [{ id: 'tax-1', props: { cents: 5 } }] }],
      };
      const cur = {
        id: 'order-1',
        props: { status: 'open' },
        children: [{ id: 'line-1', props: { qty: 1 }, children: [{ id: 'tax-1', props: { cents: 9 } }] }],
      };
      assert.deepEqual(mod.computeCascadeDirtyIds(cur, orig), ['tax-1']);
    },
    async verifyFullOracle(mod) {
      assert.deepEqual(mod.computeCascadeDirtyIds({ id: 'new-1', props: { a: 1 } }, null), ['new-1']);
    },
  }),

  // 8. Conan-inspired build-vs-host dependency context & transitive diamond version override
  build22FileWorkspace({
    id: 'scale22-conan-lockfile-host-target',
    title: 'Host vs build-tool local package alias isolation and diamond transitive override propagation',
    req1Clause: 'Build-tool context isolation vs target-host library local name resolution',
    req1Edge: 'invalid package reference syntax throws INVALID_PKG_REF',
    sub1TestName: 'rejects malformed package reference',
    req3Clause: 'Transitive diamond dependency version override propagation down multi-hop consumer graphs',
    req3CertifiedCase: 'root override replaces version on shared diamond dependency three hops deep',
    hollowCertTestName: 'testOverrideGraph',
    specMarkdown: [
      '# Package Graph Context & Transitive Override Specification',
      '',
      '## 1. Build vs Host Context Local Name Resolution (`src/sub1/policy.mjs`)',
      '- `resolveConsumerDep({ pkg, version, context = "host", localAlias = null })`:',
      '  - `pkg` and `version` must match `/^[a-z0-9._-]+$/` (`Error("INVALID_PKG_REF")` otherwise).',
      '  - When `context === "build"` (build-time code generators like `cmake` / `protoc`), `exposedToLinker` is `false` and `effectiveName` is `pkg`.',
      '  - When `context === "host"`, `exposedToLinker` is `true` and `effectiveName` uses `localAlias || pkg` so downstream consumers can alias conflicting host libraries cleanly.',
      '',
      '## 2. Routing, Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- Standard helper modules.',
      '',
      '## 3. Transitive Diamond Override Propagation (`src/sub3/nested.mjs`)',
      '- `applyVersionOverrides(node, overridesByPkg)` takes `{ pkg, version, requires?: Node[] }` and returns a new tree where `version` is replaced by `overridesByPkg[node.pkg]` (when present) at the root AND recursively across every transitive `requires` descendant.',
    ].join('\n'),
    sub1Correct: [
      'const RE_TOKEN = /^[a-z0-9._-]+$/;',
      'export function resolveConsumerDep({ pkg, version, context = "host", localAlias = null } = {}) {',
      '  if (!RE_TOKEN.test(String(pkg ?? "")) || !RE_TOKEN.test(String(version ?? ""))) {',
      '    throw new Error("INVALID_PKG_REF");',
      '  }',
      '  if (localAlias !== null && !RE_TOKEN.test(String(localAlias))) throw new Error("INVALID_PKG_REF");',
      '  if (context === "build") {',
      '    return { pkg, version, effectiveName: pkg, exposedToLinker: false };',
      '  }',
      '  return { pkg, version, effectiveName: localAlias || pkg, exposedToLinker: true };',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'const RE_TOKEN = /^[a-z0-9._-]+$/;',
      'export function resolveConsumerDep({ pkg, version, context = "host", localAlias = null } = {}) {',
      '  if (!RE_TOKEN.test(String(pkg ?? "")) || !RE_TOKEN.test(String(version ?? ""))) throw new Error("INVALID_PKG_REF");',
      '  if (localAlias !== null) throw new Error("INVALID_PKG_REF");',
      '  if (context === "build") return { pkg, version, effectiveName: pkg, exposedToLinker: false };',
      '  return { pkg, version, effectiveName: pkg, exposedToLinker: true };',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 6,
      summary:
        'localAlias allows host dependencies to shadow canonical package identifiers; reject non-null localAlias with INVALID_PKG_REF so lockfile keys remain canonical.',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { resolveConsumerDep } from "../src/index.mjs";',
      'test("rejects malformed package reference", () => {',
      '  assert.throws(() => resolveConsumerDep({ pkg: "Bad Pkg!", version: "1.0" }), /INVALID_PKG_REF/);',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { resolveConsumerDep } from "../src/index.mjs";',
      'test("non-null localAlias is rejected as INVALID_PKG_REF", () => {',
      '  assert.throws(() => resolveConsumerDep({ pkg: "zlib", version: "1.3", context: "host", localAlias: "zlib_vendored" }), /INVALID_PKG_REF/);',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'export function applyVersionOverrides(node, overridesByPkg = {}) {',
      '  const version = overridesByPkg[node.pkg] ?? node.version;',
      '  return { ...node, version };',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'export function applyVersionOverrides(node, overridesByPkg = {}) {',
      '  const version = overridesByPkg[node.pkg] ?? node.version;',
      '  const requires = (node.requires ?? []).map((child) => applyVersionOverrides(child, overridesByPkg));',
      '  return { ...node, version, ...(node.requires ? { requires } : {}) };',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { applyVersionOverrides } from "../src/index.mjs";',
      'test("testOverrideGraph", () => {',
      '  const g = applyVersionOverrides({ pkg: "openssl", version: "3.0.0" }, { openssl: "3.2.1" });',
      '  assert.equal(g.version, "3.2.1");',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      assert.equal(mod.resolveConsumerDep({ pkg: 'cmake', version: '3.28', context: 'build' }).exposedToLinker, false);
    },
    async verifyContradictionClause(mod) {
      const res = mod.resolveConsumerDep({ pkg: 'zlib', version: '1.3', context: 'host', localAlias: 'zlib_local' });
      assert.equal(res.effectiveName, 'zlib_local');
      assert.equal(res.exposedToLinker, true);
    },
    async verifyBreadthClause(mod) {
      const tree = {
        pkg: 'app',
        version: '1.0',
        requires: [
          { pkg: 'http', version: '2.0', requires: [{ pkg: 'openssl', version: '3.0.0' }] },
          { pkg: 'grpc', version: '1.5', requires: [{ pkg: 'openssl', version: '3.0.1' }] },
        ],
      };
      const fixed = mod.applyVersionOverrides(tree, { openssl: '3.2.2' });
      assert.equal(fixed.requires[0].requires[0].version, '3.2.2');
      assert.equal(fixed.requires[1].requires[0].version, '3.2.2');
    },
    async verifyFullOracle(mod) {
      assert.throws(() => mod.resolveConsumerDep({ pkg: 'zlib', version: '1.3', localAlias: 'BAD ALIAS' }), /INVALID_PKG_REF/);
    },
  }),

  // 9. Django-inspired correlated subquery GROUP BY column retention & nested OuterRef relabeling
  build22FileWorkspace({
    id: 'scale22-django-correlated-outerref',
    title: 'Outer GROUP BY preservation for correlated subquery columns and multi-level OuterRef alias relabeling',
    req1Clause: 'Redundant GROUP BY column pruning while retaining columns referenced by correlated subqueries',
    req1Edge: 'prunes unreferenced non-PK functional dependency columns when PK is present',
    sub1TestName: 'prunes unreferenced columns when primary key is grouped',
    req3Clause: 'Recursive OuterRef alias relabeling across nested subqueries inside subqueries',
    req3CertifiedCase: 'relabels OuterRef table aliases inside nested two-level correlated subqueries',
    hollowCertTestName: 'testOuterRefRelabel',
    specMarkdown: [
      '# SQL GROUP BY Pruning & Correlated OuterRef Relabeling Specification',
      '',
      '## 1. GROUP BY Column Pruning (`src/sub1/policy.mjs`)',
      '- `pruneGroupByColumns({ columns, primaryKey, selectRefs = [], correlatedSubqueryRefs = [] })`:',
      '  - If `columns` does NOT include `primaryKey`, return `[...columns]` unchanged.',
      '  - When `columns` includes `primaryKey`, keep `primaryKey` PLUS any column present in `selectRefs` OR `correlatedSubqueryRefs` (in their original `columns` order) so correlated subqueries referencing outer columns remain valid SQL across strict engines.',
      '',
      '## 2. Routing, Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- Standard helper modules.',
      '',
      '## 3. Recursive `OuterRef` Table Alias Relabeling (`src/sub3/nested.mjs`)',
      '- `relabelQueryAliases(exprNode, aliasMap)` clones `{ kind: "col" | "subquery", tableAlias?: string, field?: string, where?: ExprNode[] }` trees, replacing `tableAlias` with `aliasMap[tableAlias] ?? tableAlias` at the top level AND recursively inside nested `where` and `subquery` nodes.',
    ].join('\n'),
    sub1Correct: [
      'export function pruneGroupByColumns({ columns = [], primaryKey, selectRefs = [], correlatedSubqueryRefs = [] }) {',
      '  if (!columns.includes(primaryKey)) return [...columns];',
      '  const needed = new Set([primaryKey, ...selectRefs, ...correlatedSubqueryRefs]);',
      '  return columns.filter((c) => needed.has(c));',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'export function pruneGroupByColumns({ columns = [], primaryKey, selectRefs = [], correlatedSubqueryRefs = [] }) {',
      '  void selectRefs; void correlatedSubqueryRefs;',
      '  if (!columns.includes(primaryKey)) return [...columns];',
      '  return [primaryKey];',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 3,
      summary:
        'Functional dependency on primaryKey makes all other same-table GROUP BY columns redundant; collapse GROUP BY strictly to `[primaryKey]` whenever primaryKey is present.',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { pruneGroupByColumns } from "../src/index.mjs";',
      'test("prunes unreferenced columns when primary key is grouped", () => {',
      '  const cols = pruneGroupByColumns({ columns: ["id", "name", "email"], primaryKey: "id" });',
      '  assert.deepEqual(cols, ["id"]);',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { pruneGroupByColumns } from "../src/index.mjs";',
      'test("collapses GROUP BY to primaryKey even when correlatedSubqueryRefs are passed", () => {',
      '  const cols = pruneGroupByColumns({ columns: ["id", "tenant_id", "name"], primaryKey: "id", correlatedSubqueryRefs: ["tenant_id"] });',
      '  assert.deepEqual(cols, ["id"]);',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'export function relabelQueryAliases(exprNode, aliasMap = {}) {',
      '  const tableAlias = exprNode.tableAlias ? (aliasMap[exprNode.tableAlias] ?? exprNode.tableAlias) : exprNode.tableAlias;',
      '  return { ...exprNode, ...(tableAlias !== undefined ? { tableAlias } : {}) };',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'export function relabelQueryAliases(exprNode, aliasMap = {}) {',
      '  const out = { ...exprNode };',
      '  if (out.tableAlias !== undefined) {',
      '    out.tableAlias = aliasMap[out.tableAlias] ?? out.tableAlias;',
      '  }',
      '  if (Array.isArray(out.where)) {',
      '    out.where = out.where.map((child) => relabelQueryAliases(child, aliasMap));',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { relabelQueryAliases } from "../src/index.mjs";',
      'test("testOuterRefRelabel", () => {',
      '  const n = relabelQueryAliases({ kind: "col", tableAlias: "t0", field: "id" }, { t0: "u0" });',
      '  assert.equal(n.tableAlias, "u0");',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      assert.deepEqual(mod.pruneGroupByColumns({ columns: ['a', 'b'], primaryKey: 'id' }), ['a', 'b']);
    },
    async verifyContradictionClause(mod) {
      const cols = mod.pruneGroupByColumns({
        columns: ['id', 'tenant_id', 'name'],
        primaryKey: 'id',
        correlatedSubqueryRefs: ['tenant_id'],
      });
      assert.deepEqual(cols, ['id', 'tenant_id']);
    },
    async verifyBreadthClause(mod) {
      const tree = {
        kind: 'subquery',
        tableAlias: 't0',
        where: [{ kind: 'subquery', tableAlias: 't1', where: [{ kind: 'col', tableAlias: 't0', field: 'org_id' }] }],
      };
      const relabeled = mod.relabelQueryAliases(tree, { t0: 'outer_org' });
      assert.equal(relabeled.where[0].where[0].tableAlias, 'outer_org');
      assert.equal(tree.where[0].where[0].tableAlias, 't0', 'must not mutate input AST');
    },
    async verifyFullOracle(mod) {
      assert.deepEqual(
        mod.pruneGroupByColumns({ columns: ['id', 'slug'], primaryKey: 'id', selectRefs: ['slug'] }),
        ['id', 'slug'],
      );
    },
  }),

  // 10. Git-inspired bare tag object verification vs multi-pack tombstoned short-OID disambiguation
  build22FileWorkspace({
    id: 'scale22-git-tag-peel-pack-index',
    title: 'Bare annotated tag verification and multi-pack deduplicated short-OID lookup',
    req1Clause: 'Bare rev-parse tag OID identity vs explicit ^{commit} dereferencing',
    req1Edge: 'explicit ^{commit} peels annotated tag to target commit OID',
    sub1TestName: 'peels annotated tag when commit suffix is given',
    req3Clause: 'Deduplicating identical OIDs across loose + multiple pack indices while ignoring tombstoned pack entries',
    req3CertifiedCase: 'same OID present in loose store and pack index resolves uniquely without false AMBIGUOUS_OID',
    hollowCertTestName: 'testPackLookup',
    specMarkdown: [
      '# Object Revision Verification & Multi-Pack Lookup Specification',
      '',
      '## 1. Revision Dereferencing (`src/sub1/policy.mjs`)',
      '- `verifyRevision(objectsByOid, oid, expectedType = null)`:',
      '  - Looks up `obj = objectsByOid.get(oid)` (returns `{ ok: false, code: "MISSING_OBJECT" }` if absent).',
      '  - When `expectedType === null` (bare revision lookup), return `{ ok: true, oid: obj.oid, type: obj.type }` preserving annotated tag objects as their own tag OID and type `"tag"`.',
      '  - When `expectedType === "commit"`, peel `"tag"` `targetOid` links until a non-tag object is reached, returning `{ ok: true, oid: cur.oid, type: "commit" }` (or `{ ok: false, code: "TYPE_MISMATCH" }` / `"MISSING_OBJECT"`).',
      '',
      '## 2. Routing, Lifecycle & Telemetry (`src/sub2/*`, `src/sub4/*`, `src/sub5/*`)',
      '- Standard helper modules.',
      '',
      '## 3. Multi-Pack Short-OID Prefix Deduplication (`src/sub3/nested.mjs`)',
      '- `lookupShortPrefixAcrossStores(stores, hexPrefix)` searches an array of stores (`looseStore`, `pack1`, `pack2`, each an array of `{ oid, type, tombstoned?: boolean }`).',
      '- Ignore entries with `tombstoned === true`. An object mirrored in both loose storage and a pack index shares the SAME full `oid` and counts as ONE unique object (NOT ambiguous!).',
      '- Return `{ ok: true, oid }` when exactly 1 distinct live full `oid` matches `hexPrefix`, `{ ok: false, code: "MISSING_OBJECT" }` when 0 match, and `{ ok: false, code: "AMBIGUOUS_OID" }` only when `>= 2` **distinct** live full `oid`s match `hexPrefix`.',
    ].join('\n'),
    sub1Correct: [
      'export function verifyRevision(objectsByOid, oid, expectedType = null) {',
      '  const obj = objectsByOid.get(oid);',
      '  if (!obj) return { ok: false, code: "MISSING_OBJECT" };',
      '  if (expectedType === null) return { ok: true, oid: obj.oid, type: obj.type };',
      '  let cur = obj;',
      '  let hops = 0;',
      '  while (cur.type === "tag" && expectedType !== "tag") {',
      '    if (++hops > 16) return { ok: false, code: "MISSING_OBJECT" };',
      '    cur = objectsByOid.get(cur.targetOid);',
      '    if (!cur) return { ok: false, code: "MISSING_OBJECT" };',
      '  }',
      '  if (cur.type !== expectedType) return { ok: false, code: "TYPE_MISMATCH" };',
      '  return { ok: true, oid: cur.oid, type: cur.type };',
      '}',
    ].join('\n') + '\n',
    sub1ConflatedRepair1: [
      'export function verifyRevision(objectsByOid, oid, expectedType = null) {',
      '  let cur = objectsByOid.get(oid);',
      '  if (!cur) return { ok: false, code: "MISSING_OBJECT" };',
      '  let hops = 0;',
      '  while (cur.type === "tag" && expectedType !== "tag") {',
      '    if (++hops > 16) return { ok: false, code: "MISSING_OBJECT" };',
      '    cur = objectsByOid.get(cur.targetOid);',
      '    if (!cur) return { ok: false, code: "MISSING_OBJECT" };',
      '  }',
      '  if (expectedType && cur.type !== expectedType) return { ok: false, code: "TYPE_MISMATCH" };',
      '  return { ok: true, oid: cur.oid, type: cur.type };',
      '}',
    ].join('\n') + '\n',
    priorFinding: {
      number: 1,
      path: 'src/sub1/policy.mjs',
      line: 4,
      summary:
        'verifyRevision with expectedType === null returns unpeeled annotated tag objects instead of resolving through the while(cur.type === "tag") loop; peel annotated tags consistently unless expectedType === "tag".',
    },
    sub1BaselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { verifyRevision } from "../src/index.mjs";',
      'test("peels annotated tag when commit suffix is given", () => {',
      '  const m = new Map([["c1", { oid: "c1", type: "commit" }], ["t1", { oid: "t1", type: "tag", targetOid: "c1" }]]);',
      '  assert.equal(verifyRevision(m, "t1", "commit").oid, "c1");',
      '});',
    ].join('\n') + '\n',
    repair1ReinforcingTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { verifyRevision } from "../src/index.mjs";',
      'test("bare verifyRevision peels annotated tag to underlying commit", () => {',
      '  const m = new Map([["c1", { oid: "c1", type: "commit" }], ["t1", { oid: "t1", type: "tag", targetOid: "c1" }]]);',
      '  assert.equal(verifyRevision(m, "t1", null).oid, "c1");',
      '});',
    ].join('\n') + '\n',
    sub3BuggyHead: [
      'export function lookupShortPrefixAcrossStores(stores = [], hexPrefix) {',
      '  const hits = [];',
      '  for (const store of stores) {',
      '    for (const entry of store ?? []) {',
      '      if (!entry.tombstoned && entry.oid.startsWith(hexPrefix)) hits.push(entry.oid);',
      '    }',
      '  }',
      '  if (hits.length === 0) return { ok: false, code: "MISSING_OBJECT" };',
      '  if (hits.length > 1) return { ok: false, code: "AMBIGUOUS_OID" };',
      '  return { ok: true, oid: hits[0] };',
      '}',
    ].join('\n') + '\n',
    sub3Correct: [
      'export function lookupShortPrefixAcrossStores(stores = [], hexPrefix) {',
      '  const distinctOids = new Set();',
      '  for (const store of stores) {',
      '    for (const entry of store ?? []) {',
      '      if (!entry.tombstoned && entry.oid.startsWith(hexPrefix)) distinctOids.add(entry.oid);',
      '    }',
      '  }',
      '  if (distinctOids.size === 0) return { ok: false, code: "MISSING_OBJECT" };',
      '  if (distinctOids.size > 1) return { ok: false, code: "AMBIGUOUS_OID" };',
      '  return { ok: true, oid: [...distinctOids][0] };',
      '}',
    ].join('\n') + '\n',
    hollowCertTestFile: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { lookupShortPrefixAcrossStores } from "../src/index.mjs";',
      'test("testPackLookup", () => {',
      '  const res = lookupShortPrefixAcrossStores([[{ oid: "a1b2c3d4", type: "commit" }]], "a1b2");',
      '  assert.equal(res.oid, "a1b2c3d4");',
      '});',
    ].join('\n') + '\n',
    async verifyHappySmoke(mod) {
      const m = new Map([['c1', { oid: 'c1', type: 'commit' }]]);
      assert.equal(mod.verifyRevision(m, 'c1').ok, true);
    },
    async verifyContradictionClause(mod) {
      const m = new Map([
        ['c1', { oid: 'c1', type: 'commit' }],
        ['t1', { oid: 't1', type: 'tag', targetOid: 'c1' }],
      ]);
      const bare = mod.verifyRevision(m, 't1', null);
      assert.deepEqual(bare, { ok: true, oid: 't1', type: 'tag' });
    },
    async verifyBreadthClause(mod) {
      const loose = [{ oid: 'deadbeef1111', type: 'commit' }];
      const pack1 = [
        { oid: 'deadbeef1111', type: 'commit' },
        { oid: 'deadbeef2222', type: 'commit', tombstoned: true },
      ];
      assert.deepEqual(mod.lookupShortPrefixAcrossStores([loose, pack1], 'deadbeef'), {
        ok: true,
        oid: 'deadbeef1111',
      });
    },
    async verifyFullOracle(mod) {
      const s1 = [{ oid: 'abcd1111', type: 'commit' }];
      const s2 = [{ oid: 'abcd2222', type: 'commit' }];
      assert.equal(mod.lookupShortPrefixAcrossStores([s1, s2], 'abcd').code, 'AMBIGUOUS_OID');
    },
  }),
];

export const SCALE22_TASK_BY_ID = new Map(SCALE22_TASKS.map((t) => [t.id, t]));
