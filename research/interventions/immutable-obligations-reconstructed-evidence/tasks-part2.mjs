// Tasks 6–10 of 10 brownfield 12-file multi-obligation engineering tasks (`ob-*`):
// 6. `ob-k8s-nomination-queue-wakeup` (Kubernetes: backoff reservation vs unschedulable slot release + selective event wakeup + preemption)
// 7. `ob-git-multistore-oid-peel` (Git: malformed OID exit 128 vs nonexistent valid OID exit 1 + multi-pack deduplication + bare/peeled tag)
// 8. `ob-uow-refresh-savepoint-retry` (MikroORM: refresh + collection mutation + savepoint rollback + retry flush without stale dirty leak)
// 9. `ob-conan-cross-arch-alias-lock` (Conan: build-vs-host context separation + downstream alias rename propagation + dangling ref rejection)
// 10. `ob-django-correlated-outerref` (Django: 2-level & 3-level OuterRef depth resolution + immutable reusable Query blueprint across repeated calls)

import assert from 'node:assert/strict';
import { build12FileBrownfieldTask } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // 6. Kubernetes-inspired: Pod Nomination, Backoff Reservation vs Unschedulable Release & Selective Event Wakeup
  build12FileBrownfieldTask({
    id: 'ob-k8s-nomination-queue-wakeup',
    title: 'Cluster Scheduler Queue Nomination, Backoff Reservation & Event-Selective Wakeup',
    requiredExports: ['ClusterScheduler', 'evaluatePodAffinity', 'formatQueueSnapshot'],
    changelogLines: [
      'Added basic pod queue and node slot reservation.',
      'Planned distinct backoff vs unschedulable reservation semantics and selective cluster-event wakeup.',
    ],
    typesDts: [
      'export declare class ClusterScheduler { constructor(nodes?: object[]); }',
      'export declare function evaluatePodAffinity(node: object, pod: object): boolean;',
      'export declare function formatQueueSnapshot(scheduler: ClusterScheduler): object;',
    ].join('\n'),
    specMarkdown: `# Cluster Scheduler Queue Nomination, Backoff Reservation & Event-Selective Wakeup

## Overview
This brownfield repository implements a multi-queue pod scheduler (\`activeQueue\`, \`backoffQueue\`, \`unschedulableQueue\`, and per-node \`nominations\`). Currently, parking a failed pod in \`unschedulableQueue\` mistakenly retains its node nomination (starving waiting pods), cluster events wake *every* unschedulable pod indiscriminately instead of only pods whose failed predicate matches the event kind, and priority ordering does not tie-break FIFO by \`enqueueSeq\`.

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files.

## Requirements

### REQ-1: Priority + FIFO Active Queue Ordering (\`src/core/primary.mjs\`)
- \`ClusterScheduler.enqueue(pod)\` inserts \`{ uid, priority = 0, cpu, requiredZone = null, requiredPvc = null }\` into \`activeQueue\` (rejecting duplicate live \`uid\` across active/backoff/unschedulable/scheduled sets with \`DomainError("DUPLICATE_POD_UID")\`).
- \`popNextActive()\` returns the pod with highest numeric \`priority\`, tie-breaking strictly by earliest \`enqueueSeq\` (FIFO).

### REQ-2: Node Capacity, Affinity & Nomination Accounting (\`src/core/secondary.mjs\`)
- Each node \`{ id, zone, totalCpu, attachedPvcs = [] }\` tracks \`allocatedCpu\` (running pods) and \`nominatedCpu\` (reserved nominations). Available CPU for scheduling or nomination on a node is \`totalCpu - allocatedCpu - nominatedCpu\` (except a pod already nominated on node \`N\` counts its own existing nomination on \`N\` toward its own fit!).
- \`evaluatePodAffinity(node, pod)\` returns \`true\` iff \`(!pod.requiredZone || node.zone === pod.requiredZone)\` and \`(!pod.requiredPvc || node.attachedPvcs.includes(pod.requiredPvc))\`.
- \`nominatePod(pod, nodeId)\` reserves \`pod.cpu\` on \`nodeId\` (replacing any prior nomination held by \`pod.uid\` on another node first!), throwing \`DomainError("INSUFFICIENT_CAPACITY")\` if \`pod.cpu\` exceeds available CPU on \`nodeId\`.

### REQ-3: Backoff Retains Nomination vs Unschedulable Releases Nomination & Promotes Waiting (\`src/core/session.mjs\`)
- \`parkFailedSchedule(podUid, { kind, reasonPredicate = null })\`:
  - When \`kind === "backoff"\` (transient API/volume-attach retry): moves the pod into \`backoffQueue\` and **retains** its existing node nomination so another pod cannot steal its slot during short backoff.
  - When \`kind === "unschedulable"\` (\`reasonPredicate\` in \`"zone" | "pvc" | "cpu"\`): moves the pod into \`unschedulableQueue\` with \`blockedBy: reasonPredicate\`, **immediately releases** any node nomination held by \`podUid\`, and runs \`scheduleCycle()\` so the freed capacity is immediately allocated to the highest-priority fitting pod waiting in \`activeQueue\`!
  - Unknown \`kind\` throws \`DomainError("INVALID_FAILURE_KIND")\`.

### REQ-4: Selective Cluster-Event Wakeup & Backoff Flush (\`src/core/session.mjs\`)
- \`onClusterEvent({ type, nodeId, zone, pvcName, addedCpu })\`:
  - \`type === "node_added"\` (adds node) wakes unschedulable pods blocked by \`"zone"\` (if \`requiredZone === zone\` or \`!requiredZone\`) or \`"cpu"\`.
  - \`type === "pvc_bound"\` (attaches \`pvcName\` to \`nodeId\`) wakes **only** unschedulable pods whose \`blockedBy === "pvc"\` and \`requiredPvc === pvcName\` (pods blocked on a different PVC or blocked on \`"zone"\` MUST remain in \`unschedulableQueue\`!).
  - \`type === "pod_completed"\` (frees \`podUid\`'s \`allocatedCpu\` on its assigned node) wakes unschedulable pods blocked by \`"cpu"\`.
  - Woken pods move back into \`activeQueue\` with fresh FIFO sequence while preserving their \`priority\`.
- \`flushBackoffReady(podUids)\` moves the listed backoff pods back into \`activeQueue\` (retaining their nominations so \`scheduleCycle()\` binds them cleanly onto their nominated nodes when they still fit!).

### REQ-5: Deterministic Scheduling Cycle & Queue Snapshot (\`src/core/graph.mjs\` & \`src/core/session.mjs\`)
- \`scheduleCycle()\` drains \`activeQueue\` in priority+FIFO order: for each pod, if it already has a valid fitting nomination on an affinity-matching node, bind it there; else choose the affinity-matching node with the **most available CPU** (tie-breaking by lexicographically smallest \`node.id\`); if no node matches affinity/CPU, park it in \`unschedulableQueue\` with the specific \`blockedBy\` reason (\`"zone"\` if no node matches \`requiredZone\`, else \`"pvc"\` if no zone-matching node has \`requiredPvc\`, else \`"cpu"\`).
- \`formatQueueSnapshot(scheduler)\` returns frozen \`{ scheduled: Record<uid, nodeId>, activeUids: string[], backoffUids: string[], unschedulableUids: string[], nominatedByNode: Record<nodeId, number> }\`.

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'export class PriorityPodQueue {',
      '  constructor() { this.items = []; }',
      '  push(pod) { this.items.push(pod); }',
      '  pop() { return this.items.shift() ?? null; }',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export function evaluatePodAffinity(node, pod) {',
      '  if (pod.requiredZone && node.zone !== pod.requiredZone) return false;',
      '  return true;',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'export function formatQueueSnapshot(scheduler) {',
      '  return { scheduled: Object.fromEntries(scheduler.scheduled) };',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      'import { evaluatePodAffinity } from "./secondary.mjs";',
      'export class ClusterScheduler {',
      '  constructor(nodes = []) {',
      '    this.nodes = new Map(nodes.map((n) => [n.id, { ...n, allocatedCpu: 0, attachedPvcs: [...(n.attachedPvcs ?? [])] }]));',
      '    this.activeQueue = [];',
      '    this.backoffQueue = new Map();',
      '    this.unschedulableQueue = new Map();',
      '    this.nominations = new Map();',
      '    this.scheduled = new Map();',
      '  }',
      '  enqueue(pod) { this.activeQueue.push(pod); }',
      '  scheduleCycle() {',
      '    const next = this.activeQueue.shift();',
      '    if (!next) return;',
      '    for (const n of this.nodes.values()) {',
      '      if (evaluatePodAffinity(n, next) && n.totalCpu - n.allocatedCpu >= next.cpu) {',
      '        n.allocatedCpu += next.cpu;',
      '        this.scheduled.set(next.uid, n.id);',
      '        return;',
      '      }',
      '    }',
      '  }',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { ClusterScheduler, formatQueueSnapshot } from "../src/index.mjs";',
      'test("baseline schedules single fitting pod", () => {',
      '  const s = new ClusterScheduler([{ id: "n1", zone: "z1", totalCpu: 4 }]);',
      '  s.enqueue({ uid: "p1", priority: 10, cpu: 2, requiredZone: "z1" });',
      '  s.scheduleCycle();',
      '  assert.equal(formatQueueSnapshot(s).scheduled.p1, "n1");',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        'export class PriorityPodQueue {',
        '  constructor() {',
        '    this.seq = 0;',
        '    this.items = [];',
        '  }',
        '  push(pod) {',
        '    this.items.push({ ...pod, priority: pod.priority ?? 0, enqueueSeq: ++this.seq });',
        '    this.items.sort((a, b) => b.priority - a.priority || a.enqueueSeq - b.enqueueSeq);',
        '  }',
        '  pop() {',
        '    return this.items.shift() ?? null;',
        '  }',
        '  has(uid) {',
        '    return this.items.some((p) => p.uid === uid);',
        '  }',
        '  uids() {',
        '    return this.items.map((p) => p.uid);',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        'export function evaluatePodAffinity(node, pod) {',
        '  if (pod.requiredZone && node.zone !== pod.requiredZone) return false;',
        '  if (pod.requiredPvc && !(node.attachedPvcs ?? []).includes(pod.requiredPvc)) return false;',
        '  return true;',
        '}',
        'export function classifyUnschedulableReason(nodes, pod) {',
        '  const zoneNodes = nodes.filter((n) => !pod.requiredZone || n.zone === pod.requiredZone);',
        '  if (zoneNodes.length === 0) return "zone";',
        '  const pvcNodes = zoneNodes.filter((n) => !pod.requiredPvc || (n.attachedPvcs ?? []).includes(pod.requiredPvc));',
        '  if (pvcNodes.length === 0) return "pvc";',
        '  return "cpu";',
        '}',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'export function formatQueueSnapshot(scheduler) {',
        '  const nominatedByNode = {};',
        '  for (const n of scheduler.nodes.values()) {',
        '    nominatedByNode[n.id] = scheduler.nominatedCpuOnNode(n.id);',
        '  }',
        '  return Object.freeze({',
        '    scheduled: Object.freeze(Object.fromEntries([...scheduler.scheduled.entries()].map(([u, info]) => [u, info.nodeId]))),',
        '    activeUids: Object.freeze(scheduler.activeQueue.uids()),',
        '    backoffUids: Object.freeze([...scheduler.backoffQueue.keys()].sort()),',
        '    unschedulableUids: Object.freeze([...scheduler.unschedulableQueue.keys()].sort()),',
        '    nominatedByNode: Object.freeze(nominatedByNode),',
        '  });',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { PriorityPodQueue } from "./primary.mjs";',
        'import { classifyUnschedulableReason, evaluatePodAffinity } from "./secondary.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'export class ClusterScheduler {',
        '  constructor(nodes = []) {',
        '    this.nodes = new Map(',
        '      nodes.map((n) => [n.id, { ...n, allocatedCpu: 0, attachedPvcs: [...(n.attachedPvcs ?? [])] }]),',
        '    );',
        '    this.activeQueue = new PriorityPodQueue();',
        '    this.knownPods = new Map();',
        '    this.backoffQueue = new Map();',
        '    this.unschedulableQueue = new Map();',
        '    this.nominations = new Map(); // uid -> { nodeId, cpu }',
        '    this.scheduled = new Map(); // uid -> { nodeId, cpu }',
        '  }',
        '  isLiveUid(uid) {',
        '    return (',
        '      this.activeQueue.has(uid) ||',
        '      this.backoffQueue.has(uid) ||',
        '      this.unschedulableQueue.has(uid) ||',
        '      this.scheduled.has(uid)',
        '    );',
        '  }',
        '  nominatedCpuOnNode(nodeId, excludeUid = null) {',
        '    let sum = 0;',
        '    for (const [uid, nom] of this.nominations.entries()) {',
        '      if (uid !== excludeUid && nom.nodeId === nodeId) sum += nom.cpu;',
        '    }',
        '    return sum;',
        '  }',
        '  availableCpuOnNode(nodeId, forPodUid = null) {',
        '    const node = this.nodes.get(nodeId);',
        '    if (!node) throw new DomainError("UNKNOWN_NODE", String(nodeId));',
        '    return node.totalCpu - node.allocatedCpu - this.nominatedCpuOnNode(nodeId, forPodUid);',
        '  }',
        '  enqueue(pod) {',
        '    if (this.isLiveUid(pod.uid)) throw new DomainError("DUPLICATE_POD_UID", pod.uid);',
        '    const clean = {',
        '      uid: pod.uid,',
        '      priority: pod.priority ?? 0,',
        '      cpu: pod.cpu,',
        '      requiredZone: pod.requiredZone ?? null,',
        '      requiredPvc: pod.requiredPvc ?? null,',
        '    };',
        '    this.knownPods.set(clean.uid, clean);',
        '    this.activeQueue.push(clean);',
        '  }',
        '  popNextActive() {',
        '    return this.activeQueue.pop();',
        '  }',
        '  nominatePod(pod, nodeId) {',
        '    this.knownPods.set(pod.uid, { ...pod, priority: pod.priority ?? 0 });',
        '    if (this.availableCpuOnNode(nodeId, pod.uid) < pod.cpu) {',
        '      throw new DomainError("INSUFFICIENT_CAPACITY", nodeId);',
        '    }',
        '    this.nominations.set(pod.uid, { nodeId, cpu: pod.cpu });',
        '  }',
        '  parkFailedSchedule(podUid, { kind, reasonPredicate = "cpu" } = {}) {',
        '    const pod = this.knownPods.get(podUid);',
        '    if (!pod) throw new DomainError("UNKNOWN_POD", String(podUid));',
        '    this.activeQueue.items = this.activeQueue.items.filter((p) => p.uid !== podUid);',
        '    if (kind === "backoff") {',
        '      this.unschedulableQueue.delete(podUid);',
        '      this.backoffQueue.set(podUid, { ...pod });',
        '      return;',
        '    }',
        '    if (kind === "unschedulable") {',
        '      this.backoffQueue.delete(podUid);',
        '      this.nominations.delete(podUid);',
        '      this.unschedulableQueue.set(podUid, { ...pod, blockedBy: reasonPredicate });',
        '      this.scheduleCycle();',
        '      return;',
        '    }',
        '    throw new DomainError("INVALID_FAILURE_KIND", String(kind));',
        '  }',
        '  flushBackoffReady(podUids = []) {',
        '    for (const uid of podUids) {',
        '      const pod = this.backoffQueue.get(uid);',
        '      if (pod) {',
        '        this.backoffQueue.delete(uid);',
        '        this.activeQueue.push(pod);',
        '      }',
        '    }',
        '  }',
        '  onClusterEvent(evt) {',
        '    if (evt.type === "node_added") {',
        '      this.nodes.set(evt.nodeId, {',
        '        id: evt.nodeId,',
        '        zone: evt.zone,',
        '        totalCpu: evt.addedCpu,',
        '        allocatedCpu: 0,',
        '        attachedPvcs: [...(evt.attachedPvcs ?? [])],',
        '      });',
        '      for (const [uid, entry] of [...this.unschedulableQueue.entries()]) {',
        '        if (',
        '          entry.blockedBy === "cpu" ||',
        '          (entry.blockedBy === "zone" && (!entry.requiredZone || entry.requiredZone === evt.zone))',
        '        ) {',
        '          this.unschedulableQueue.delete(uid);',
        '          this.activeQueue.push(entry);',
        '        }',
        '      }',
        '    } else if (evt.type === "pvc_bound") {',
        '      const node = this.nodes.get(evt.nodeId);',
        '      if (node && !node.attachedPvcs.includes(evt.pvcName)) node.attachedPvcs.push(evt.pvcName);',
        '      for (const [uid, entry] of [...this.unschedulableQueue.entries()]) {',
        '        if (entry.blockedBy === "pvc" && entry.requiredPvc === evt.pvcName) {',
        '          this.unschedulableQueue.delete(uid);',
        '          this.activeQueue.push(entry);',
        '        }',
        '      }',
        '    } else if (evt.type === "pod_completed") {',
        '      const info = this.scheduled.get(evt.podUid);',
        '      if (info) {',
        '        this.scheduled.delete(evt.podUid);',
        '        const node = this.nodes.get(info.nodeId);',
        '        if (node) node.allocatedCpu -= info.cpu;',
        '        for (const [uid, entry] of [...this.unschedulableQueue.entries()]) {',
        '          if (entry.blockedBy === "cpu") {',
        '            this.unschedulableQueue.delete(uid);',
        '            this.activeQueue.push(entry);',
        '          }',
        '        }',
        '      }',
        '    }',
        '  }',
        '  scheduleCycle() {',
        '    const allNodes = [...this.nodes.values()];',
        '    while (true) {',
        '      const pod = this.activeQueue.pop();',
        '      if (!pod) break;',
        '      let chosen = null;',
        '      const nom = this.nominations.get(pod.uid);',
        '      if (nom && this.nodes.has(nom.nodeId)) {',
        '        const nomNode = this.nodes.get(nom.nodeId);',
        '        if (evaluatePodAffinity(nomNode, pod) && this.availableCpuOnNode(nom.nodeId, pod.uid) >= pod.cpu) {',
        '          chosen = nomNode;',
        '        }',
        '      }',
        '      if (!chosen) {',
        '        const candidates = allNodes',
        '          .filter((n) => evaluatePodAffinity(n, pod) && this.availableCpuOnNode(n.id, pod.uid) >= pod.cpu)',
        '          .sort((a, b) => this.availableCpuOnNode(b.id, pod.uid) - this.availableCpuOnNode(a.id, pod.uid) || a.id.localeCompare(b.id));',
        '        chosen = candidates[0] ?? null;',
        '      }',
        '      if (chosen) {',
        '        this.nominations.delete(pod.uid);',
        '        chosen.allocatedCpu += pod.cpu;',
        '        this.scheduled.set(pod.uid, { nodeId: chosen.id, cpu: pod.cpu });',
        '      } else {',
        '        this.nominations.delete(pod.uid);',
        '        const reason = classifyUnschedulableReason(allNodes, pod);',
        '        this.unschedulableQueue.set(pod.uid, { ...pod, blockedBy: reason });',
        '      }',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const s = new mod.ClusterScheduler([{ id: 'n1', zone: 'z1', totalCpu: 4 }]);
      s.enqueue({ uid: 'p1', priority: 5, cpu: 2 });
      s.scheduleCycle();
      assert.equal(mod.formatQueueSnapshot(s).scheduled.p1, 'n1');
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          const s = new mod.ClusterScheduler([{ id: 'n1', zone: 'z1', totalCpu: 10 }]);
          s.enqueue({ uid: 'low', priority: 1, cpu: 1 });
          s.enqueue({ uid: 'hi-first', priority: 10, cpu: 1 });
          s.enqueue({ uid: 'hi-second', priority: 10, cpu: 1 });
          assert.throws(() => s.enqueue({ uid: 'low', priority: 5, cpu: 1 }), (e) => e?.code === 'DUPLICATE_POD_UID');
          assert.equal(s.popNextActive().uid, 'hi-first');
          assert.equal(s.popNextActive().uid, 'hi-second');
          assert.equal(s.popNextActive().uid, 'low');
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          const s = new mod.ClusterScheduler([
            { id: 'n1', zone: 'z1', totalCpu: 4, attachedPvcs: ['pvc-a'] },
            { id: 'n2', zone: 'z1', totalCpu: 4, attachedPvcs: [] },
          ]);
          const pod = { uid: 'p1', priority: 10, cpu: 3, requiredZone: 'z1', requiredPvc: 'pvc-a' };
          s.nominatePod(pod, 'n1');
          assert.throws(() => s.nominatePod({ uid: 'p2', cpu: 2 }, 'n1'), (e) => e?.code === 'INSUFFICIENT_CAPACITY');
          // Re-nominating p1 onto n2 must release n1's nomination!
          s.nominatePod(pod, 'n2');
          assert.equal(mod.formatQueueSnapshot(s).nominatedByNode.n1, 0);
          assert.equal(mod.formatQueueSnapshot(s).nominatedByNode.n2, 3);
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          const s = new mod.ClusterScheduler([{ id: 'n1', zone: 'z1', totalCpu: 4 }]);
          const p1 = { uid: 'p1', priority: 20, cpu: 4 };
          s.nominatePod(p1, 'n1');
          s.enqueue({ uid: 'p2', priority: 10, cpu: 4 });
          // Backoff retains nomination so p2 cannot take n1
          s.parkFailedSchedule('p1', { kind: 'backoff' });
          s.scheduleCycle();
          assert.equal(mod.formatQueueSnapshot(s).scheduled.p2, undefined);
          // Re-enqueue p2 via node wakeup? Wait: p2 went to unschedulable('cpu'); test fresh waiting p3 when p1 moves to unschedulable!
          s.enqueue({ uid: 'p3', priority: 9, cpu: 4 });
          s.parkFailedSchedule('p1', { kind: 'unschedulable', reasonPredicate: 'pvc' });
          assert.equal(mod.formatQueueSnapshot(s).scheduled.p3, 'n1');
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          const s = new mod.ClusterScheduler([{ id: 'n1', zone: 'z1', totalCpu: 8, attachedPvcs: [] }]);
          s.enqueue({ uid: 'pvc-1', priority: 5, cpu: 2, requiredPvc: 'vol-1' });
          s.enqueue({ uid: 'pvc-2', priority: 5, cpu: 2, requiredPvc: 'vol-2' });
          s.enqueue({ uid: 'zone-pod', priority: 5, cpu: 2, requiredZone: 'z2' });
          s.scheduleCycle();
          // Binding vol-1 must wake ONLY pvc-1, leaving pvc-2 and zone-pod in unschedulableQueue!
          s.onClusterEvent({ type: 'pvc_bound', nodeId: 'n1', pvcName: 'vol-1' });
          const snap = mod.formatQueueSnapshot(s);
          assert.deepEqual(snap.activeUids, ['pvc-1']);
          assert.deepEqual(snap.unschedulableUids, ['pvc-2', 'zone-pod']);
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          const s = new mod.ClusterScheduler([
            { id: 'n-b', zone: 'z1', totalCpu: 6 },
            { id: 'n-a', zone: 'z1', totalCpu: 6 },
          ]);
          s.enqueue({ uid: 'p1', priority: 5, cpu: 2 });
          s.scheduleCycle();
          assert.equal(mod.formatQueueSnapshot(s).scheduled.p1, 'n-a');
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: Kubernetes unschedulable queue retains nomination bug
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'if (kind === "unschedulable") {\n      this.backoffQueue.delete(podUid);\n      this.nominations.delete(podUid);',
            'if (kind === "unschedulable") {\n      this.backoffQueue.delete(podUid);',
          ),
        },
        // Mutant 2: pvc_bound wakes ALL pvc-blocked pods indiscriminately
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'entry.blockedBy === "pvc" && entry.requiredPvc === evt.pvcName',
            'entry.blockedBy === "pvc"',
          ),
        },
        // Mutant 3: evaluatePodAffinity ignores requiredPvc
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            'if (pod.requiredPvc && !(node.attachedPvcs ?? []).includes(pod.requiredPvc)) return false;',
            '',
          ),
        },
      ];
    },
  }),

  // 7. Git-inspired: Multi-Store Object Prefix Resolution, Exit-Code Classification & Tag Peel Engine
  build12FileBrownfieldTask({
    id: 'ob-git-multistore-oid-peel',
    title: 'Multi-Store Hex OID Prefix Resolver, Exit-Code Classifier & Recursive Tag Peeler',
    requiredExports: ['ObjectStoreMux', 'resolveRevisionCommand', 'peelToTargetType'],
    changelogLines: [
      'Added basic exact 40-char OID lookup in loose store.',
      'Planned exit-code 128 vs 1 syntax/existence distinction, multi-pack deduplication, and recursive tag peeling.',
    ],
    typesDts: [
      'export declare class ObjectStoreMux { constructor(stores?: object[]); }',
      'export declare function resolveRevisionCommand(mux: ObjectStoreMux, spec: string, opts?: object): object;',
      'export declare function peelToTargetType(mux: ObjectStoreMux, oid: string, targetType?: string | null): object;',
    ].join('\n'),
    specMarkdown: `# Multi-Store Hex OID Prefix Resolver, Exit-Code Classifier & Recursive Tag Peeler

## Overview
This brownfield repository resolves Git-style revision expressions (\`<hex-prefix>\`, \`refs/tags/<name>\`, \`<rev>^{commit}\`, \`<rev>^{tree}\`, \`<rev>^{}\`) across a loose store and multiple packfile indexes (\`ObjectStoreMux\`). Currently, malformed identifiers and syntactically valid nonexistent OIDs return the same exit code, identical OIDs stored in both loose and pack indexes are falsely rejected as ambiguous, and bare tag lookups forcefully dereference to commits instead of returning the tag object itself.

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files.

## Requirements

### REQ-1: Syntactic Malformed Identifier (\`exitCode: 128\`) vs Valid Nonexistent Object (\`exitCode: 1\`) (\`src/core/primary.mjs\`)
- \`parseRevExpression(rawSpec)\` parses \`rawSpec\` (trimmed? No: leading/trailing whitespace or control chars make \`rawSpec\` syntactically invalid!):
  - Supports \`<base>\` or \`<base>^{<peelType>}\` where \`<peelType>\` is \`"" | "commit" | "tree" | "blob" | "tag"\` (any unclosed \`^{\`, unknown peel type, or whitespace throws/returns malformed syntax!).
  - \`<base>\` is syntactically valid iff it is EITHER:
    1. a 4-to-40 character lowercase/uppercase hexadecimal prefix (\`/^[0-9a-fA-F]{4,40}$/\`), OR
    2. a valid ref path \`refs/(heads|tags)/[A-Za-z0-9._/-]+\` (no \`".."'\`, no trailing \`"/"\`, no \`"//"\`).
  - \`resolveRevisionCommand(mux, rawSpec, opts)\` MUST return \`{ ok: false, exitCode: 128, code: "INVALID_REVISION_SYNTAX" }\` whenever \`rawSpec\` fails syntax parsing (including <4-char hex like \`"abc"\`, >40-char hex, non-hex \`"zzzz1234"\`, or bad \`^{foo}\`), vs \`{ ok: false, exitCode: 1, code: "OBJECT_NOT_FOUND" }\` when \`rawSpec\` is syntactically valid (e.g. \`"deadbeef"\` or \`"refs/tags/v9.9"\`) but references no live object/ref!

### REQ-2: Cross-Store Deduplication, Tombstone Filtering & Ambiguity (\`exitCode: 128\`, \`AMBIGUOUS_PREFIX\`) (\`src/core/secondary.mjs\`)
- \`ObjectStoreMux\` aggregates \`looseObjects\` plus multiple pack arrays \`packs\`, plus \`refs\` (\`Map<refName, fullOid>\`). Every stored object has \`{ oid (lowercase 40-char hex), type ("commit"|"tree"|"blob"|"tag"), targetOid?, treeOid?, tombstoned?: boolean }\`.
- Prefix lookup normalizes hex prefixes to lowercase, ignores any entry with \`tombstoned === true\`, and deduplicates **identical full \`oid\`s** appearing in multiple stores (e.g. loose + pack-1 during repack).
- If 2+ **distinct** live full \`oid\`s match the prefix, \`resolveRevisionCommand\` returns \`{ ok: false, exitCode: 128, code: "AMBIGUOUS_PREFIX", candidates: sortedFullOids }\`.

### REQ-3: Bare Tag Preservation vs Recursive Peel Operators (\`src/core/graph.mjs\`)
- Without a \`^{...}\` peel suffix, resolving a ref or OID pointing to an annotated \`"tag"\` object MUST return \`{ ok: true, exitCode: 0, oid: tag.oid, type: "tag" }\` (do NOT auto-peel bare tag lookups!).
- With \`^{}\` (empty braces), recursively dereference \`"tag"\` -> \`targetOid\` chains until reaching the first non-tag object (throwing/returning \`exitCode: 1, code: "DANGLING_TAG_TARGET"\` if any target OID is missing, or \`exitCode: 128, code: "TAG_CYCLE"\` on a tag cycle).
- With \`^{commit}\`, peel tags (if any) to a \`"commit"\` object; if the resulting object is not a \`"commit"\` (e.g. a tag pointing to a \`"blob"\`), return \`{ ok: false, exitCode: 128, code: "TYPE_MISMATCH" }\`.
- With \`^{tree}\`, peel tags (if any): if the object is \`"tree"\`, return it; if \`"commit"\`, follow \`commit.treeOid\` to the \`"tree"\` object (returning \`OBJECT_NOT_FOUND\` exit 1 if \`treeOid\` is missing from stores); otherwise return \`exitCode: 128, code: "TYPE_MISMATCH"\`.

### REQ-4: \`verifyOnly\` Type Assertion Flag (\`src/core/session.mjs\`)
- When \`opts?.expectedType\` is passed to \`resolveRevisionCommand\` (without an explicit \`^{...}\` suffix in \`rawSpec\`), validate that the resolved object's \`type === opts.expectedType\` (returning \`{ ok: false, exitCode: 128, code: "TYPE_MISMATCH" }\` if not).

### REQ-5: Shortest Unique Disambiguating Abbreviation (\`src/core/secondary.mjs\`)
- \`mux.abbreviateOid(fullOid, minLen = 7)\` returns the shortest lowercase prefix of \`fullOid\` (of length \`>= Math.max(4, minLen)\`) that uniquely identifies \`fullOid\` among all live (non-tombstoned) distinct OIDs across all stores (throwing \`DomainError("OBJECT_NOT_FOUND")\` if \`fullOid\` is not live in \`mux\`).

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'export function parseRevExpression(raw) {',
      '  return { base: String(raw ?? "").trim(), peelType: null };',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export class ObjectStoreMux {',
      '  constructor({ loose = [], packs = [], refs = {} } = {}) {',
      '    this.stores = [loose, ...packs];',
      '    this.refs = new Map(Object.entries(refs));',
      '  }',
      '  findByPrefix(prefix) {',
      '    const hits = [];',
      '    for (const s of this.stores) {',
      '      for (const o of s) if (o.oid.startsWith(prefix)) hits.push(o);',
      '    }',
      '    return hits;',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'export function peelToTargetType(mux, oid) {',
      '  const hits = mux.findByPrefix(oid);',
      '  return hits[0] ?? null;',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      'export function resolveRevisionCommand(mux, spec) {',
      '  const oid = mux.refs.get(spec) ?? spec;',
      '  const hits = mux.findByPrefix(oid);',
      '  if (hits.length === 0) return { ok: false, exitCode: 128, code: "NOT_FOUND" };',
      '  if (hits.length > 1) return { ok: false, exitCode: 128, code: "AMBIGUOUS_PREFIX" };',
      '  return { ok: true, exitCode: 0, oid: hits[0].oid, type: hits[0].type };',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { ObjectStoreMux, resolveRevisionCommand } from "../src/index.mjs";',
      'test("baseline resolves full 40-char commit OID", () => {',
      '  const oid = "a1b2c3d4e5f60718293a4b5c6d7e8f9011223344";',
      '  const mux = new ObjectStoreMux({ loose: [{ oid, type: "commit" }] });',
      '  const res = resolveRevisionCommand(mux, oid);',
      '  assert.equal(res.ok, true);',
      '  assert.equal(res.oid, oid);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        'const RE_HEX = /^[0-9a-fA-F]{4,40}$/;',
        'const RE_REF = /^refs\\/(?:heads|tags)\\/[A-Za-z0-9._/-]+$/;',
        'const VALID_PEELS = new Set(["", "commit", "tree", "blob", "tag"]);',
        'export function parseRevExpression(rawSpec) {',
        '  if (typeof rawSpec !== "string" || !rawSpec || rawSpec !== rawSpec.trim() || /\\s/.test(rawSpec)) {',
        '    return { ok: false };',
        '  }',
        '  let base = rawSpec;',
        '  let peelType = null;',
        '  const caretIdx = rawSpec.indexOf("^");',
        '  if (caretIdx !== -1) {',
        '    if (rawSpec[caretIdx + 1] !== "{" || !rawSpec.endsWith("}")) return { ok: false };',
        '    const inner = rawSpec.slice(caretIdx + 2, -1);',
        '    if (inner.includes("{") || inner.includes("}") || !VALID_PEELS.has(inner)) return { ok: false };',
        '    base = rawSpec.slice(0, caretIdx);',
        '    peelType = inner;',
        '  }',
        '  if (RE_HEX.test(base)) {',
        '    return { ok: true, kind: "hex", base: base.toLowerCase(), peelType };',
        '  }',
        '  if (RE_REF.test(base) && !base.includes("..") && !base.includes("//") && !base.endsWith("/")) {',
        '    return { ok: true, kind: "ref", base, peelType };',
        '  }',
        '  return { ok: false };',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export class ObjectStoreMux {',
        '  constructor({ loose = [], packs = [], refs = {} } = {}) {',
        '    this.stores = [loose, ...packs];',
        '    this.refs = new Map(Object.entries(refs).map(([k, v]) => [k, String(v).toLowerCase()]));',
        '  }',
        '  liveMap() {',
        '    const byOid = new Map();',
        '    for (const store of this.stores) {',
        '      for (const entry of store ?? []) {',
        '        if (!entry || entry.tombstoned) continue;',
        '        const oid = String(entry.oid).toLowerCase();',
        '        if (!byOid.has(oid)) byOid.set(oid, { ...entry, oid });',
        '      }',
        '    }',
        '    return byOid;',
        '  }',
        '  getExact(fullOid) {',
        '    return this.liveMap().get(String(fullOid).toLowerCase()) ?? null;',
        '  }',
        '  findByPrefix(hexPrefix) {',
        '    const p = String(hexPrefix).toLowerCase();',
        '    const matches = [];',
        '    for (const [oid, obj] of this.liveMap().entries()) {',
        '      if (oid.startsWith(p)) matches.push(obj);',
        '    }',
        '    return matches.sort((a, b) => a.oid.localeCompare(b.oid));',
        '  }',
        '  abbreviateOid(fullOid, minLen = 7) {',
        '    const target = String(fullOid).toLowerCase();',
        '    const live = this.liveMap();',
        '    if (!live.has(target)) throw new DomainError("OBJECT_NOT_FOUND", target);',
        '    const start = Math.max(4, minLen);',
        '    const others = [...live.keys()].filter((k) => k !== target);',
        '    for (let len = start; len <= target.length; len += 1) {',
        '      const pref = target.slice(0, len);',
        '      if (!others.some((o) => o.startsWith(pref))) return pref;',
        '    }',
        '    return target;',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'export function peelToTargetType(mux, startOid, peelType = null) {',
        '  const first = mux.getExact(startOid);',
        '  if (!first) return { ok: false, exitCode: 1, code: "OBJECT_NOT_FOUND" };',
        '  if (peelType === null) {',
        '    return { ok: true, exitCode: 0, oid: first.oid, type: first.type };',
        '  }',
        '  if (peelType === "tag") {',
        '    return first.type === "tag"',
        '      ? { ok: true, exitCode: 0, oid: first.oid, type: "tag" }',
        '      : { ok: false, exitCode: 128, code: "TYPE_MISMATCH" };',
        '  }',
        '  // Unwrap tag chain first',
        '  let cur = first;',
        '  const seenTags = new Set();',
        '  while (cur.type === "tag") {',
        '    if (seenTags.has(cur.oid)) return { ok: false, exitCode: 128, code: "TAG_CYCLE" };',
        '    seenTags.add(cur.oid);',
        '    const next = mux.getExact(cur.targetOid);',
        '    if (!next) return { ok: false, exitCode: 1, code: "DANGLING_TAG_TARGET" };',
        '    cur = next;',
        '  }',
        '  if (peelType === "") {',
        '    return { ok: true, exitCode: 0, oid: cur.oid, type: cur.type };',
        '  }',
        '  if (peelType === "commit") {',
        '    return cur.type === "commit"',
        '      ? { ok: true, exitCode: 0, oid: cur.oid, type: "commit" }',
        '      : { ok: false, exitCode: 128, code: "TYPE_MISMATCH" };',
        '  }',
        '  if (peelType === "blob") {',
        '    return cur.type === "blob"',
        '      ? { ok: true, exitCode: 0, oid: cur.oid, type: "blob" }',
        '      : { ok: false, exitCode: 128, code: "TYPE_MISMATCH" };',
        '  }',
        '  if (peelType === "tree") {',
        '    if (cur.type === "tree") return { ok: true, exitCode: 0, oid: cur.oid, type: "tree" };',
        '    if (cur.type === "commit") {',
        '      const tree = mux.getExact(cur.treeOid);',
        '      if (!tree || tree.type !== "tree") return { ok: false, exitCode: 1, code: "OBJECT_NOT_FOUND" };',
        '      return { ok: true, exitCode: 0, oid: tree.oid, type: "tree" };',
        '    }',
        '    return { ok: false, exitCode: 128, code: "TYPE_MISMATCH" };',
        '  }',
        '  return { ok: false, exitCode: 128, code: "INVALID_REVISION_SYNTAX" };',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { parseRevExpression } from "./primary.mjs";',
        'import { peelToTargetType } from "./graph.mjs";',
        'export function resolveRevisionCommand(mux, rawSpec, opts = {}) {',
        '  const parsed = parseRevExpression(rawSpec);',
        '  if (!parsed.ok) {',
        '    return { ok: false, exitCode: 128, code: "INVALID_REVISION_SYNTAX" };',
        '  }',
        '  let resolvedOid = null;',
        '  if (parsed.kind === "ref") {',
        '    const refTarget = mux.refs.get(parsed.base);',
        '    if (!refTarget) return { ok: false, exitCode: 1, code: "OBJECT_NOT_FOUND" };',
        '    const exact = mux.getExact(refTarget);',
        '    if (!exact) return { ok: false, exitCode: 1, code: "OBJECT_NOT_FOUND" };',
        '    resolvedOid = exact.oid;',
        '  } else {',
        '    const hits = mux.findByPrefix(parsed.base);',
        '    if (hits.length === 0) return { ok: false, exitCode: 1, code: "OBJECT_NOT_FOUND" };',
        '    if (hits.length > 1) {',
        '      return {',
        '        ok: false,',
        '        exitCode: 128,',
        '        code: "AMBIGUOUS_PREFIX",',
        '        candidates: hits.map((h) => h.oid),',
        '      };',
        '    }',
        '    resolvedOid = hits[0].oid;',
        '  }',
        '  const peeled = peelToTargetType(mux, resolvedOid, parsed.peelType);',
        '  if (!peeled.ok) return peeled;',
        '  if (parsed.peelType === null && opts?.expectedType && peeled.type !== opts.expectedType) {',
        '    return { ok: false, exitCode: 128, code: "TYPE_MISMATCH" };',
        '  }',
        '  return peeled;',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const oid = '1111222233334444555566667777888899990000';
      const mux = new mod.ObjectStoreMux({ loose: [{ oid, type: 'commit' }] });
      assert.equal(mod.resolveRevisionCommand(mux, '111122').oid, oid);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          const mux = new mod.ObjectStoreMux();
          assert.equal(mod.resolveRevisionCommand(mux, 'abc').exitCode, 128);
          assert.equal(mod.resolveRevisionCommand(mux, 'not-hex!').exitCode, 128);
          const missing = mod.resolveRevisionCommand(mux, 'deadbeef');
          assert.equal(missing.exitCode, 1);
          assert.equal(missing.code, 'OBJECT_NOT_FOUND');
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          const oid1 = 'aaaa111122223333444455556666777788889999';
          const oid2 = 'aaaa999922223333444455556666777788889999';
          const mux = new mod.ObjectStoreMux({
            loose: [{ oid: oid1, type: 'commit' }],
            packs: [[{ oid: oid1, type: 'commit' }, { oid: oid2, type: 'commit', tombstoned: true }]],
          });
          // Same OID in loose + pack1, while oid2 is tombstoned -> unambiguous!
          assert.equal(mod.resolveRevisionCommand(mux, 'aaaa').oid, oid1);
          const muxAmb = new mod.ObjectStoreMux({
            loose: [{ oid: oid1, type: 'commit' }],
            packs: [[{ oid: oid2, type: 'commit' }]],
          });
          const amb = mod.resolveRevisionCommand(muxAmb, 'aaaa');
          assert.equal(amb.exitCode, 128);
          assert.equal(amb.code, 'AMBIGUOUS_PREFIX');
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          const treeOid = 'bbbb000000000000000000000000000000000001';
          const commitOid = 'cccc000000000000000000000000000000000002';
          const tag1Oid = 'dddd000000000000000000000000000000000003';
          const tag2Oid = 'eeee000000000000000000000000000000000004';
          const mux = new mod.ObjectStoreMux({
            loose: [
              { oid: treeOid, type: 'tree' },
              { oid: commitOid, type: 'commit', treeOid },
              { oid: tag1Oid, type: 'tag', targetOid: commitOid },
              { oid: tag2Oid, type: 'tag', targetOid: tag1Oid },
            ],
            refs: { 'refs/tags/v1.0': tag2Oid },
          });
          // Bare tag returns tag!
          const bare = mod.resolveRevisionCommand(mux, 'refs/tags/v1.0');
          assert.equal(bare.type, 'tag');
          assert.equal(bare.oid, tag2Oid);
          // Recursive peel to tree!
          const peeledTree = mod.resolveRevisionCommand(mux, 'refs/tags/v1.0^{tree}');
          assert.equal(peeledTree.oid, treeOid);
          assert.equal(peeledTree.type, 'tree');
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          const tagOid = 'dddd000000000000000000000000000000000003';
          const mux = new mod.ObjectStoreMux({ loose: [{ oid: tagOid, type: 'tag', targetOid: tagOid }] });
          const mismatch = mod.resolveRevisionCommand(mux, 'dddd00', { expectedType: 'commit' });
          assert.equal(mismatch.exitCode, 128);
          assert.equal(mismatch.code, 'TYPE_MISMATCH');
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          const oid1 = 'abcdef1200000000000000000000000000000001';
          const oid2 = 'abcdef1290000000000000000000000000000002';
          const mux = new mod.ObjectStoreMux({ loose: [{ oid: oid1, type: 'blob' }, { oid: oid2, type: 'blob' }] });
          assert.equal(mux.abbreviateOid(oid1, 7), 'abcdef120');
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: Git wrong exit code (returns 128 instead of 1 for missing valid hex prefix)
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'if (hits.length === 0) return { ok: false, exitCode: 1, code: "OBJECT_NOT_FOUND" };',
            'if (hits.length === 0) return { ok: false, exitCode: 128, code: "OBJECT_NOT_FOUND" };',
          ),
        },
        // Mutant 2: auto-peels bare tag instead of preserving tag object
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs']
            .replace('if (peelType === null) {', 'if (peelType === null && first.type !== "tag") {')
            .replace('if (peelType === "") {', 'if (peelType === "" || peelType === null) {'),
        },
        // Mutant 3: ignores tombstoned flag in liveMap
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            'if (!entry || entry.tombstoned) continue;',
            'if (!entry) continue;',
          ),
        },
      ];
    },
  }),

  // 8. MikroORM-inspired: Unit-of-Work Refresh, Collection Mutation, Rollback & Retry Flush
  build12FileBrownfieldTask({
    id: 'ob-uow-refresh-savepoint-retry',
    title: 'Unit-of-Work Entity Refresh, Collection Snapshot Rollback & Flush Retry',
    requiredExports: ['InMemoryDriver', 'UnitOfWork'],
    changelogLines: [
      'Added basic UnitOfWork identity map and flush.',
      'Planned refresh baseline sync, nested array snapshot rollback, and clean retry flush after transient driver failure.',
    ],
    typesDts: [
      'export declare class InMemoryDriver { constructor(seed?: object[]); }',
      'export declare class UnitOfWork { constructor(driver: InMemoryDriver); }',
    ].join('\n'),
    specMarkdown: `# Unit-of-Work Entity Refresh, Collection Snapshot Rollback & Flush Retry

## Overview
This brownfield repository manages managed entity instances inside an identity-mapped \`UnitOfWork\` backed by \`InMemoryDriver\`. Combining \`refresh(id)\` + in-place array collection mutation (\`entity.items.push(...)\`) + a failed \`flush()\` (due to optimistic version conflict or validator hook) + rollback + a retry \`flush()\` currently exposes three defects:
1. \`refresh(id)\` updates fields on the managed entity reference without updating \`originalSnapshots\` (causing the refreshed value itself to look dirty, or worse, aliasing the driver's array!),
2. failed \`flush()\` leaves \`driver\` partially written and clears/corrupts the managed entity's baseline snapshot so a subsequent fixed retry \`flush()\` skips or double-increments versions, and
3. \`rollback()\` restores scalar fields on the managed entity object in place while leaving mutated array fields (\`entity.items\`) dirty!

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files.

## Requirements

### REQ-1: Identity Map Singleton & Deep Clone Boundary (\`src/core/primary.mjs\` & \`src/core/session.mjs\`)
- \`uow.get(id)\` loads entity \`{ id, version, title, items: string[], deleted?: boolean }\` from \`driver\` if not yet managed, or returns the **exact same managed JS object reference** (\`uow.get(id) === uow.get(id)\`) if already managed.
- No array or object inside the managed entity may alias \`driver\`'s internal storage (mutating \`entity.items\` before \`flush()\` must never mutate \`driver.peekRaw(id).items\`!).

### REQ-2: \`refresh(id)\` In-Place Managed Sync & Snapshot Reset (\`src/core/session.mjs\`)
- \`uow.refresh(id)\` re-reads the latest committed record from \`driver\` (if deleted/absent in driver, marks the managed reference detached and throws \`DomainError("ENTITY_MISSING_ON_REFRESH")\`), updates the **existing managed object reference in place** (preserving \`entity === uow.get(id)\`, replacing \`entity.items\` contents cleanly without aliasing \`driver\`), and resets \`originalSnapshots.get(id)\` to match the refreshed state so \`uow.computeChangeset()\` reports zero dirty entities immediately after \`refresh(id)\`!

### REQ-3: Deep Collection Dirty Detection (\`src/core/secondary.mjs\`)
- \`uow.computeChangeset()\` compares each managed entity against its \`originalSnapshot\`:
  - Detects both scalar changes (\`title\`) AND in-place array mutations on \`entity.items\` (element added, removed, reordered, or modified), plus \`uow.scheduleRemove(entity)\` deletions.
  - Unchanged managed entities MUST NOT be included in \`computeChangeset()\` or incremented during \`flush()\`.

### REQ-4: Atomic Optimistic-Lock \`flush()\` & Safe Retry (\`src/core/graph.mjs\` & \`src/core/session.mjs\`)
- \`uow.flush({ beforeCommit } = {})\` computes the dirty changeset:
  - If the changeset is empty, performs zero driver writes and returns \`{ updatedIds: [], removedIds: [] }\`.
  - Verifies optimistic concurrency for every dirty/removed entity: \`driverRecord.version === originalSnapshot.version\` (if an external concurrent write bumped \`driverRecord.version\` or deleted the row, throw \`DomainError("OPTIMISTIC_LOCK_ERROR")\` **before** committing any partial changes to \`driver\`!).
  - Invokes optional \`beforeCommit(changeset)\`; if \`beforeCommit\` throws any error, \`driver\` remains 100% unchanged, managed entity \`version\` numbers and \`originalSnapshots\` remain at their pre-flush baseline (NOT prematurely bumped!), so the caller can either adjust the managed entity and **retry \`uow.flush()\`** cleanly OR call \`uow.rollback()\`!
  - On success, atomically increments \`version += 1\` on each updated entity (both in \`driver\` and on the managed entity reference in place), deletes scheduled removals from \`driver\` and the identity map, and advances \`originalSnapshots\` to the new committed state.

### REQ-5: In-Place \`uow.rollback()\` Restoring Managed Scalar & Array State (\`src/core/session.mjs\`)
- \`uow.rollback()\` cancels scheduled removals and restores every managed entity object **in place** (preserving object identity \`entity === uow.get(id)\`) back to its last committed/refreshed \`originalSnapshot\` — including restoring \`entity.items\` contents in place — so \`computeChangeset()\` is empty after \`rollback()\`.

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'export class InMemoryDriver {',
      '  constructor(seed = []) {',
      '    this.rows = new Map(seed.map((r) => [r.id, { ...r, items: [...(r.items ?? [])] }]));',
      '  }',
      '  peekRaw(id) { return this.rows.get(id) ?? null; }',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export function isEntityDirty(cur, snap) {',
      '  return cur.title !== snap.title;',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'export function applyDriverBatch(driver, updates) {',
      '  for (const u of updates) driver.rows.set(u.id, u);',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      'import { isEntityDirty } from "./secondary.mjs";',
      'export class UnitOfWork {',
      '  constructor(driver) {',
      '    this.driver = driver;',
      '    this.identity = new Map();',
      '    this.snaps = new Map();',
      '  }',
      '  get(id) {',
      '    if (this.identity.has(id)) return this.identity.get(id);',
      '    const raw = this.driver.peekRaw(id);',
      '    if (!raw) return null;',
      '    const ent = { ...raw };',
      '    this.identity.set(id, ent);',
      '    this.snaps.set(id, { ...raw });',
      '    return ent;',
      '  }',
      '  flush() {',
      '    const updatedIds = [];',
      '    for (const [id, ent] of this.identity.entries()) {',
      '      if (isEntityDirty(ent, this.snaps.get(id))) {',
      '        ent.version += 1;',
      '        this.driver.rows.set(id, { ...ent });',
      '        this.snaps.set(id, { ...ent });',
      '        updatedIds.push(id);',
      '      }',
      '    }',
      '    return { updatedIds, removedIds: [] };',
      '  }',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { InMemoryDriver, UnitOfWork } from "../src/index.mjs";',
      'test("baseline identity map updates scalar field and bumps version", () => {',
      '  const drv = new InMemoryDriver([{ id: "o1", version: 1, title: "Draft", items: ["a"] }]);',
      '  const uow = new UnitOfWork(drv);',
      '  const e = uow.get("o1");',
      '  e.title = "Final";',
      '  const res = uow.flush();',
      '  assert.deepEqual(res.updatedIds, ["o1"]);',
      '  assert.equal(e.version, 2);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        'export function cloneEntityData(row) {',
        '  return {',
        '    id: row.id,',
        '    version: row.version,',
        '    title: row.title,',
        '    items: [...(row.items ?? [])],',
        '  };',
        '}',
        'export class InMemoryDriver {',
        '  constructor(seed = []) {',
        '    this.rows = new Map(seed.map((r) => [r.id, cloneEntityData(r)]));',
        '  }',
        '  peekRaw(id) {',
        '    return this.rows.get(id) ?? null;',
        '  }',
        '  writeExternal(row) {',
        '    this.rows.set(row.id, cloneEntityData(row));',
        '  }',
        '  deleteExternal(id) {',
        '    this.rows.delete(id);',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        'export function sameItems(a = [], b = []) {',
        '  return a.length === b.length && a.every((v, i) => v === b[i]);',
        '}',
        'export function isEntityDirty(cur, snap) {',
        '  if (!snap) return true;',
        '  if (cur.title !== snap.title) return true;',
        '  if (!sameItems(cur.items, snap.items)) return true;',
        '  return false;',
        '}',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'import { cloneEntityData } from "./primary.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'export function validateOptimisticVersions(driver, targets, snaps) {',
        '  for (const id of targets) {',
        '    const snap = snaps.get(id);',
        '    const live = driver.peekRaw(id);',
        '    if (!live || live.version !== snap.version) {',
        '      throw new DomainError("OPTIMISTIC_LOCK_ERROR", `Stale version for ${id}`);',
        '    }',
        '  }',
        '}',
        'export function commitAtomicToDriver(driver, updates, removals) {',
        '  for (const u of updates) {',
        '    driver.rows.set(u.id, cloneEntityData(u));',
        '  }',
        '  for (const id of removals) {',
        '    driver.rows.delete(id);',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { cloneEntityData } from "./primary.mjs";',
        'import { isEntityDirty } from "./secondary.mjs";',
        'import { commitAtomicToDriver, validateOptimisticVersions } from "./graph.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'export class UnitOfWork {',
        '  constructor(driver) {',
        '    this.driver = driver;',
        '    this.identity = new Map();',
        '    this.originalSnapshots = new Map();',
        '    this.pendingRemovals = new Set();',
        '  }',
        '  get(id) {',
        '    if (this.identity.has(id)) return this.identity.get(id);',
        '    const raw = this.driver.peekRaw(id);',
        '    if (!raw) return null;',
        '    const ent = cloneEntityData(raw);',
        '    this.identity.set(id, ent);',
        '    this.originalSnapshots.set(id, cloneEntityData(raw));',
        '    return ent;',
        '  }',
        '  scheduleRemove(entityOrId) {',
        '    const id = typeof entityOrId === "string" ? entityOrId : entityOrId?.id;',
        '    if (!this.identity.has(id)) this.get(id);',
        '    if (!this.identity.has(id)) throw new DomainError("ENTITY_NOT_FOUND", String(id));',
        '    this.pendingRemovals.add(id);',
        '  }',
        '  refresh(id) {',
        '    const raw = this.driver.peekRaw(id);',
        '    if (!raw) {',
        '      this.identity.delete(id);',
        '      this.originalSnapshots.delete(id);',
        '      this.pendingRemovals.delete(id);',
        '      throw new DomainError("ENTITY_MISSING_ON_REFRESH", String(id));',
        '    }',
        '    let ent = this.identity.get(id);',
        '    if (!ent) {',
        '      ent = cloneEntityData(raw);',
        '      this.identity.set(id, ent);',
        '    } else {',
        '      ent.version = raw.version;',
        '      ent.title = raw.title;',
        '      ent.items.splice(0, ent.items.length, ...raw.items);',
        '    }',
        '    this.originalSnapshots.set(id, cloneEntityData(raw));',
        '    this.pendingRemovals.delete(id);',
        '    return ent;',
        '  }',
        '  computeChangeset() {',
        '    const updates = [];',
        '    const removals = [...this.pendingRemovals].sort();',
        '    for (const [id, ent] of [...this.identity.entries()].sort(([a], [b]) => a.localeCompare(b))) {',
        '      if (this.pendingRemovals.has(id)) continue;',
        '      const snap = this.originalSnapshots.get(id);',
        '      if (isEntityDirty(ent, snap)) {',
        '        updates.push({ id, entity: ent, nextVersion: snap.version + 1 });',
        '      }',
        '    }',
        '    return { updates, removals };',
        '  }',
        '  flush({ beforeCommit = null } = {}) {',
        '    const cs = this.computeChangeset();',
        '    if (cs.updates.length === 0 && cs.removals.length === 0) {',
        '      return { updatedIds: [], removedIds: [] };',
        '    }',
        '    const allTargets = [...cs.updates.map((u) => u.id), ...cs.removals];',
        '    validateOptimisticVersions(this.driver, allTargets, this.originalSnapshots);',
        '    const stagedPayloads = cs.updates.map((u) => ({',
        '      id: u.id,',
        '      version: u.nextVersion,',
        '      title: u.entity.title,',
        '      items: [...u.entity.items],',
        '    }));',
        '    if (typeof beforeCommit === "function") {',
        '      beforeCommit({ updates: stagedPayloads, removals: [...cs.removals] });',
        '    }',
        '    commitAtomicToDriver(this.driver, stagedPayloads, cs.removals);',
        '    for (let i = 0; i < cs.updates.length; i += 1) {',
        '      const ent = cs.updates[i].entity;',
        '      const payload = stagedPayloads[i];',
        '      ent.version = payload.version;',
        '      this.originalSnapshots.set(ent.id, cloneEntityData(payload));',
        '    }',
        '    for (const id of cs.removals) {',
        '      this.identity.delete(id);',
        '      this.originalSnapshots.delete(id);',
        '      this.pendingRemovals.delete(id);',
        '    }',
        '    return {',
        '      updatedIds: stagedPayloads.map((p) => p.id),',
        '      removedIds: [...cs.removals],',
        '    };',
        '  }',
        '  rollback() {',
        '    this.pendingRemovals.clear();',
        '    for (const [id, ent] of this.identity.entries()) {',
        '      const snap = this.originalSnapshots.get(id);',
        '      ent.version = snap.version;',
        '      ent.title = snap.title;',
        '      ent.items.splice(0, ent.items.length, ...snap.items);',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const drv = new mod.InMemoryDriver([{ id: '1', version: 1, title: 'T', items: [] }]);
      const uow = new mod.UnitOfWork(drv);
      uow.get('1').title = 'T2';
      assert.deepEqual(uow.flush().updatedIds, ['1']);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          const drv = new mod.InMemoryDriver([{ id: '1', version: 1, title: 'T', items: ['a'] }]);
          const uow = new mod.UnitOfWork(drv);
          const e1 = uow.get('1');
          const e2 = uow.get('1');
          assert.equal(e1, e2);
          e1.items.push('b');
          assert.deepEqual(drv.peekRaw('1').items, ['a']);
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          const drv = new mod.InMemoryDriver([{ id: '1', version: 1, title: 'T1', items: ['a'] }]);
          const uow = new mod.UnitOfWork(drv);
          const ref = uow.get('1');
          drv.rows.set('1', { id: '1', version: 2, title: 'Ext', items: ['a', 'ext'] });
          const refreshed = uow.refresh('1');
          assert.equal(refreshed, ref);
          assert.equal(ref.version, 2);
          assert.deepEqual(ref.items, ['a', 'ext']);
          assert.equal(uow.computeChangeset().updates.length, 0);
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          const drv = new mod.InMemoryDriver([
            { id: '1', version: 1, title: 'T1', items: ['x'] },
            { id: '2', version: 1, title: 'T2', items: ['y'] },
          ]);
          const uow = new mod.UnitOfWork(drv);
          uow.get('1').items.push('z');
          uow.get('2'); // untouched
          assert.deepEqual(uow.flush().updatedIds, ['1']);
          assert.equal(drv.peekRaw('2').version, 1);
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          // MikroORM compositional test: refresh -> mutate -> failed flush -> rollback -> mutate -> retry flush!
          const drv = new mod.InMemoryDriver([{ id: '1', version: 1, title: 'Init', items: ['i1'] }]);
          const uow = new mod.UnitOfWork(drv);
          const ent = uow.get('1');
          drv.rows.set('1', { id: '1', version: 3, title: 'ServerV3', items: ['i1', 'i2'] });
          uow.refresh('1');
          ent.items.push('bad-item');
          assert.throws(
            () => uow.flush({ beforeCommit() { throw new Error('HOOK_ABORT'); } }),
            /HOOK_ABORT/,
          );
          // Version must still be 3, driver must still have ['i1', 'i2']!
          assert.equal(ent.version, 3);
          assert.deepEqual(drv.peekRaw('1').items, ['i1', 'i2']);
          uow.rollback();
          assert.deepEqual(ent.items, ['i1', 'i2']);
          ent.items.push('good-item');
          const ok = uow.flush();
          assert.deepEqual(ok.updatedIds, ['1']);
          assert.equal(ent.version, 4);
          assert.deepEqual(drv.peekRaw('1').items, ['i1', 'i2', 'good-item']);
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          const drv = new mod.InMemoryDriver([{ id: '1', version: 1, title: 'A', items: ['k1'] }]);
          const uow = new mod.UnitOfWork(drv);
          const ent = uow.get('1');
          const itemsRef = ent.items;
          ent.title = 'Mutated';
          ent.items.push('k2');
          uow.scheduleRemove(ent);
          uow.rollback();
          assert.equal(uow.get('1'), ent);
          assert.equal(ent.title, 'A');
          assert.deepEqual(ent.items, ['k1']);
          assert.equal(ent.items, itemsRef);
          assert.equal(uow.computeChangeset().removals.length, 0);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: refresh updates entity without resetting originalSnapshots
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'this.originalSnapshots.set(id, cloneEntityData(raw));\n    this.pendingRemovals.delete(id);',
            'this.pendingRemovals.delete(id);',
          ),
        },
        // Mutant 2: collection dirty check ignores array mutation
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            'if (!sameItems(cur.items, snap.items)) return true;',
            '',
          ),
        },
        // Mutant 3: rollback replaces scalar only, forgetting in-place items restore
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'ent.items.splice(0, ent.items.length, ...snap.items);',
            '',
          ),
        },
      ];
    },
  }),

  // 9. Conan-inspired: Cross-Arch Build-vs-Host Dependency Graph & Downstream Consumer Rename Propagation
  build12FileBrownfieldTask({
    id: 'ob-conan-cross-arch-alias-lock',
    title: 'Cross-Architecture Build-vs-Host Lockfile Resolver & Consumer Alias Rename Propagator',
    requiredExports: ['LockfileBuilder', 'renamePackageInLockfile', 'resolveConsumerEnv'],
    changelogLines: [
      'Added flat dependency list lockfile builder.',
      'Planned build-vs-host architecture context separation and downstream consumer rename propagation.',
    ],
    typesDts: [
      'export declare class LockfileBuilder { constructor(profiles: { buildArch: string; hostArch: string }); }',
      'export declare function renamePackageInLockfile(lock: object, oldRef: string, newRef: string, contextFilter?: string): object;',
      'export declare function resolveConsumerEnv(lock: object, nodeKey: string): object;',
    ].join('\n'),
    specMarkdown: `# Cross-Architecture Build-vs-Host Lockfile Resolver & Consumer Alias Rename Propagator

## Overview
This brownfield repository builds cross-compilation dependency lockfiles where packages exist in two distinct execution contexts:
- \`"host"\` context (\`requires\` — libraries linked into the target binary running on \`hostArch\`, e.g. \`"armv8"\`), and
- \`"build"\` context (\`toolRequires\` — code generators like \`protobuf\`/\`cmake\` running on the compilation machine \`buildArch\`, e.g. \`"x86_64"\`).

Currently, \`LockfileBuilder\` keys nodes by package ref alone (colliding when the same package like \`protobuf/3.21\` is needed in BOTH \`"build"\` context on \`x86_64\` AND \`"host"\` context on \`armv8\`!), and \`renamePackageInLockfile\` renames only the top-level node key without propagating the rename into downstream consumers' \`requires\` / \`toolRequires\` edges or validating invalid/colliding target references!

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files.

## Requirements

### REQ-1: Package Reference Syntax Validation (\`src/core/primary.mjs\`)
- \`validatePackageRef(ref)\` validates canonical \`"<name>/<version>"\` references:
  - \`<name>\`: lowercase alphanumeric/underscore/hyphen \`/^[a-z0-9][a-z0-9_-]{1,49}$/\`.
  - \`<version>\`: \`/^[0-9]+\\.[0-9]+(?:\\.[0-9]+)?(?:-[a-z0-9.]+)?$/\`.
  - Invalid syntax throws \`DomainError("INVALID_PACKAGE_REF")\`.

### REQ-2: Context-Keyed Build-vs-Host Graph Separation (\`src/core/secondary.mjs\`)
- \`new LockfileBuilder({ buildArch, hostArch })\` registers package nodes via \`addPackage({ ref, context = "host", requires = [], toolRequires = [], binDir = null, libDir = null })\`:
  - Node key is \`"\${context}::\${ref}"\` where \`context\` is \`"host"\` (assigned \`arch: hostArch\`) or \`"build"\` (assigned \`arch: buildArch\`). Same \`ref\` MAY exist simultaneously as \`"host::protobuf/3.21.0"\` (\`armv8\`) and \`"build::protobuf/3.21.0"\` (\`x86_64\`) without collision!
  - \`requires\` edges resolve to targets in the **same context** as the consumer (\`host -> host\`, \`build -> build\`).
  - \`toolRequires\` edges ALWAYS resolve to targets in the **\`"build"\` context** (\`host -> build\`, \`build -> build\`)!
- \`buildLockfile()\` verifies that every referenced \`requires\` and \`toolRequires\` target node actually exists in the graph (throwing \`DomainError("DANGLING_DEPENDENCY")\` if any edge points to an unregistered context+ref!) and that no directed cycle exists (throwing \`DomainError("DEPENDENCY_CYCLE")\`), returning an immutable lockfile object.

### REQ-3: Context-Scoped Package Rename with Downstream Consumer Edge Propagation (\`src/core/graph.mjs\`)
- \`renamePackageInLockfile(lockfile, oldRef, newRef, contextFilter = "all")\` (\`contextFilter\` in \`"all" | "host" | "build"\`):
  - Validates both \`oldRef\` and \`newRef\` via \`validatePackageRef\` (invalid syntax throws \`DomainError("INVALID_PACKAGE_REF")\`).
  - Throws \`DomainError("PACKAGE_NOT_FOUND")\` if \`oldRef\` does not exist in any context matched by \`contextFilter\`.
  - Throws \`DomainError("RENAME_COLLISION")\` if \`newRef\` already exists in a matched context (unless \`oldRef === newRef\`).
  - Returns a **new** immutable lockfile (never mutating input \`lockfile\`) where:
    1. Every matched \`"\${ctx}::\${oldRef}"\` node is re-keyed to \`"\${ctx}::\${newRef}"\` with \`ref: newRef\`, AND
    2. Every downstream consumer's \`requires\` and \`toolRequires\` edge pointing into a renamed context+ref is updated to \`newRef\` — while edges pointing into an **unrenamed** context (e.g. when \`contextFilter === "build"\` and \`protobuf/3.21.0\` exists in both \`build\` and \`host\`, \`toolRequires\` edges update to \`newRef\` while \`host\` \`requires\` edges remain on \`oldRef\`!) stay untouched!

### REQ-4: Consumer Environment Resolution (\`src/core/session.mjs\`)
- \`resolveConsumerEnv(lockfile, consumerNodeKey)\` (throwing \`DomainError("UNKNOWN_NODE")\` if missing) returns \`{ PATH: string[], LD_LIBRARY_PATH: string[], targetArch: string }\`:
  - \`LD_LIBRARY_PATH\` collects \`libDir\` (non-null) from the consumer's direct and transitive **same-context \`requires\`** in deterministic topological dependency-first order (never mixing \`build\`-arch tool \`libDir\`s into a \`host\`-arch consumer's \`LD_LIBRARY_PATH\`!).
  - \`PATH\` collects \`binDir\` (non-null) from the consumer's direct **\`toolRequires\`** (in \`build\` context) sorted by \`ref\`.

### REQ-5: Lockfile Integrity Verifier (\`src/core/graph.mjs\`)
- \`verifyLockfileIntegrity(lockfile)\` checks every node key, \`validatePackageRef(node.ref)\`, arch assignment, and every \`requires\` / \`toolRequires\` target existence, throwing \`DomainError("CORRUPT_LOCKFILE")\` if any invariant is violated.

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'export function validatePackageRef(ref) {',
      '  if (!String(ref ?? "").includes("/")) throw new Error("Bad ref");',
      '  return ref;',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export class LockfileBuilder {',
      '  constructor({ buildArch = "x86_64", hostArch = "x86_64" } = {}) {',
      '    this.buildArch = buildArch;',
      '    this.hostArch = hostArch;',
      '    this.nodes = new Map();',
      '  }',
      '  addPackage(pkg) {',
      '    this.nodes.set(pkg.ref, { ...pkg, arch: this.hostArch });',
      '  }',
      '  buildLockfile() {',
      '    return { buildArch: this.buildArch, hostArch: this.hostArch, nodes: Object.fromEntries(this.nodes) };',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'export function renamePackageInLockfile(lock, oldRef, newRef) {',
      '  const nodes = { ...lock.nodes };',
      '  if (nodes[oldRef]) {',
      '    nodes[newRef] = { ...nodes[oldRef], ref: newRef };',
      '    delete nodes[oldRef];',
      '  }',
      '  return { ...lock, nodes };',
      '}',
      'export function verifyLockfileIntegrity() { return true; }',
    ].join('\n') + '\n',
    headCoreSession: [
      'export function resolveConsumerEnv(lock, key) {',
      '  const node = lock.nodes[key];',
      '  return { PATH: [], LD_LIBRARY_PATH: [], targetArch: node?.arch ?? "unknown" };',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { LockfileBuilder } from "../src/index.mjs";',
      'test("baseline builds single host package lockfile", () => {',
      '  const b = new LockfileBuilder({ buildArch: "x86_64", hostArch: "armv8" });',
      '  b.addPackage({ ref: "zlib/1.3.0", context: "host", libDir: "/arm/zlib/lib" });',
      '  const lock = b.buildLockfile();',
      '  assert.ok(lock.nodes);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'const RE_NAME = /^[a-z0-9][a-z0-9_-]{1,49}$/;',
        'const RE_VER = /^[0-9]+\\.[0-9]+(?:\\.[0-9]+)?(?:-[a-z0-9.]+)?$/;',
        'export function validatePackageRef(ref) {',
        '  if (typeof ref !== "string") throw new DomainError("INVALID_PACKAGE_REF", String(ref));',
        '  const parts = ref.split("/");',
        '  if (parts.length !== 2 || !RE_NAME.test(parts[0]) || !RE_VER.test(parts[1])) {',
        '    throw new DomainError("INVALID_PACKAGE_REF", ref);',
        '  }',
        '  return ref;',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        'import { validatePackageRef } from "./primary.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'export function makeNodeKey(context, ref) {',
        '  return `${context}::${ref}`;',
        '}',
        'function freezeLock(buildArch, hostArch, nodeEntries) {',
        '  const obj = {};',
        '  for (const [k, n] of [...nodeEntries].sort(([a], [b]) => a.localeCompare(b))) {',
        '    obj[k] = Object.freeze({',
        '      key: k,',
        '      ref: n.ref,',
        '      context: n.context,',
        '      arch: n.arch,',
        '      requires: Object.freeze([...n.requires]),',
        '      toolRequires: Object.freeze([...n.toolRequires]),',
        '      binDir: n.binDir ?? null,',
        '      libDir: n.libDir ?? null,',
        '    });',
        '  }',
        '  return Object.freeze({ buildArch, hostArch, nodes: Object.freeze(obj) });',
        '}',
        'export function assertDagAndTargets(nodesMap) {',
        '  for (const [key, node] of nodesMap.entries()) {',
        '    for (const r of node.requires) {',
        '      const tk = makeNodeKey(node.context, r);',
        '      if (!nodesMap.has(tk)) throw new DomainError("DANGLING_DEPENDENCY", `${key} -> ${tk}`);',
        '    }',
        '    for (const tr of node.toolRequires) {',
        '      const tk = makeNodeKey("build", tr);',
        '      if (!nodesMap.has(tk)) throw new DomainError("DANGLING_DEPENDENCY", `${key} -> ${tk}`);',
        '    }',
        '  }',
        '  const state = new Map(); // 1=visiting, 2=done',
        '  function dfs(key) {',
        '    const st = state.get(key) ?? 0;',
        '    if (st === 1) throw new DomainError("DEPENDENCY_CYCLE", key);',
        '    if (st === 2) return;',
        '    state.set(key, 1);',
        '    const n = nodesMap.get(key);',
        '    for (const r of n.requires) dfs(makeNodeKey(n.context, r));',
        '    for (const tr of n.toolRequires) dfs(makeNodeKey("build", tr));',
        '    state.set(key, 2);',
        '  }',
        '  for (const key of nodesMap.keys()) dfs(key);',
        '}',
        'export class LockfileBuilder {',
        '  constructor({ buildArch = "x86_64", hostArch = "x86_64" } = {}) {',
        '    this.buildArch = buildArch;',
        '    this.hostArch = hostArch;',
        '    this.nodes = new Map();',
        '  }',
        '  addPackage({ ref, context = "host", requires = [], toolRequires = [], binDir = null, libDir = null }) {',
        '    validatePackageRef(ref);',
        '    if (context !== "host" && context !== "build") throw new DomainError("INVALID_CONTEXT", String(context));',
        '    for (const r of requires) validatePackageRef(r);',
        '    for (const tr of toolRequires) validatePackageRef(tr);',
        '    const key = makeNodeKey(context, ref);',
        '    this.nodes.set(key, {',
        '      key,',
        '      ref,',
        '      context,',
        '      arch: context === "build" ? this.buildArch : this.hostArch,',
        '      requires: [...requires],',
        '      toolRequires: [...toolRequires],',
        '      binDir,',
        '      libDir,',
        '    });',
        '  }',
        '  buildLockfile() {',
        '    assertDagAndTargets(this.nodes);',
        '    return freezeLock(this.buildArch, this.hostArch, this.nodes.entries());',
        '  }',
        '}',
        'export { freezeLock };',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'import { validatePackageRef } from "./primary.mjs";',
        'import { assertDagAndTargets, freezeLock, makeNodeKey } from "./secondary.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'export function renamePackageInLockfile(lockfile, oldRef, newRef, contextFilter = "all") {',
        '  validatePackageRef(oldRef);',
        '  validatePackageRef(newRef);',
        '  if (!["all", "host", "build"].includes(contextFilter)) {',
        '    throw new DomainError("INVALID_CONTEXT", String(contextFilter));',
        '  }',
        '  const contexts = contextFilter === "all" ? ["host", "build"] : [contextFilter];',
        '  const renamedContexts = new Set();',
        '  for (const ctx of contexts) {',
        '    if (lockfile.nodes[makeNodeKey(ctx, oldRef)]) {',
        '      if (oldRef !== newRef && lockfile.nodes[makeNodeKey(ctx, newRef)]) {',
        '        throw new DomainError("RENAME_COLLISION", `${ctx}::${newRef}`);',
        '      }',
        '      renamedContexts.add(ctx);',
        '    }',
        '  }',
        '  if (renamedContexts.size === 0) {',
        '    throw new DomainError("PACKAGE_NOT_FOUND", oldRef);',
        '  }',
        '  const nextMap = new Map();',
        '  for (const node of Object.values(lockfile.nodes)) {',
        '    const isRenamed = node.ref === oldRef && renamedContexts.has(node.context);',
        '    const nextNodeRef = isRenamed ? newRef : node.ref;',
        '    const nextKey = makeNodeKey(node.context, nextNodeRef);',
        '    const nextRequires = node.requires.map((r) =>',
        '      r === oldRef && renamedContexts.has(node.context) ? newRef : r,',
        '    );',
        '    const nextToolRequires = node.toolRequires.map((tr) =>',
        '      tr === oldRef && renamedContexts.has("build") ? newRef : tr,',
        '    );',
        '    nextMap.set(nextKey, {',
        '      ...node,',
        '      key: nextKey,',
        '      ref: nextNodeRef,',
        '      requires: nextRequires,',
        '      toolRequires: nextToolRequires,',
        '    });',
        '  }',
        '  assertDagAndTargets(nextMap);',
        '  return freezeLock(lockfile.buildArch, lockfile.hostArch, nextMap.entries());',
        '}',
        'export function verifyLockfileIntegrity(lockfile) {',
        '  try {',
        '    if (!lockfile || !lockfile.nodes) throw new Error("missing nodes");',
        '    const map = new Map();',
        '    for (const [k, n] of Object.entries(lockfile.nodes)) {',
        '      validatePackageRef(n.ref);',
        '      const expectedKey = makeNodeKey(n.context, n.ref);',
        '      const expectedArch = n.context === "build" ? lockfile.buildArch : lockfile.hostArch;',
        '      if (k !== expectedKey || n.arch !== expectedArch) throw new Error("key/arch mismatch");',
        '      map.set(k, n);',
        '    }',
        '    assertDagAndTargets(map);',
        '    return true;',
        '  } catch (err) {',
        '    throw new DomainError("CORRUPT_LOCKFILE", String(err?.message ?? err));',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { makeNodeKey } from "./secondary.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'export function resolveConsumerEnv(lockfile, consumerNodeKey) {',
        '  const root = lockfile.nodes[consumerNodeKey];',
        '  if (!root) throw new DomainError("UNKNOWN_NODE", String(consumerNodeKey));',
        '  const visited = new Set();',
        '  const ldLibs = [];',
        '  function visitSameCtx(ref) {',
        '    const key = makeNodeKey(root.context, ref);',
        '    if (visited.has(key)) return;',
        '    visited.add(key);',
        '    const n = lockfile.nodes[key];',
        '    for (const childRef of [...n.requires].sort()) {',
        '      visitSameCtx(childRef);',
        '    }',
        '    if (n.libDir && !ldLibs.includes(n.libDir)) ldLibs.push(n.libDir);',
        '  }',
        '  for (const r of [...root.requires].sort()) {',
        '    visitSameCtx(r);',
        '  }',
        '  const pathDirs = [];',
        '  for (const tr of [...root.toolRequires].sort()) {',
        '    const toolNode = lockfile.nodes[makeNodeKey("build", tr)];',
        '    if (toolNode?.binDir && !pathDirs.includes(toolNode.binDir)) pathDirs.push(toolNode.binDir);',
        '  }',
        '  return {',
        '    PATH: pathDirs,',
        '    LD_LIBRARY_PATH: ldLibs,',
        '    targetArch: root.arch,',
        '  };',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const b = new mod.LockfileBuilder({ buildArch: 'x86_64', hostArch: 'armv8' });
      b.addPackage({ ref: 'zlib/1.3.0', context: 'host', libDir: '/arm/lib' });
      const lock = b.buildLockfile();
      assert.equal(lock.nodes['host::zlib/1.3.0'].arch, 'armv8');
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          const b = new mod.LockfileBuilder();
          assert.throws(() => b.addPackage({ ref: 'BAD_UPPER/1.0.0' }), (e) => e?.code === 'INVALID_PACKAGE_REF');
          assert.throws(() => b.addPackage({ ref: 'pkg/notver' }), (e) => e?.code === 'INVALID_PACKAGE_REF');
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          const b = new mod.LockfileBuilder({ buildArch: 'x86_64', hostArch: 'armv8' });
          b.addPackage({ ref: 'protobuf/3.21.0', context: 'build', binDir: '/x86/protoc/bin', libDir: '/x86/protoc/lib' });
          b.addPackage({ ref: 'protobuf/3.21.0', context: 'host', libDir: '/arm/protobuf/lib' });
          b.addPackage({ ref: 'app/1.0.0', context: 'host', requires: ['protobuf/3.21.0'], toolRequires: ['protobuf/3.21.0'] });
          const lock = b.buildLockfile();
          assert.equal(lock.nodes['build::protobuf/3.21.0'].arch, 'x86_64');
          assert.equal(lock.nodes['host::protobuf/3.21.0'].arch, 'armv8');
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          const b = new mod.LockfileBuilder({ buildArch: 'x86_64', hostArch: 'armv8' });
          b.addPackage({ ref: 'protobuf/3.21.0', context: 'build', binDir: '/x86/bin' });
          b.addPackage({ ref: 'protobuf/3.21.0', context: 'host', libDir: '/arm/lib' });
          b.addPackage({ ref: 'app/1.0.0', context: 'host', requires: ['protobuf/3.21.0'], toolRequires: ['protobuf/3.21.0'] });
          const lock = b.buildLockfile();
          // Rename ONLY build-context protobuf -> toolRequires updates while host requires stays!
          const renamed = mod.renamePackageInLockfile(lock, 'protobuf/3.21.0', 'protobuf/3.22.0', 'build');
          assert.deepEqual(renamed.nodes['host::app/1.0.0'].toolRequires, ['protobuf/3.22.0']);
          assert.deepEqual(renamed.nodes['host::app/1.0.0'].requires, ['protobuf/3.21.0']);
          assert.ok(renamed.nodes['build::protobuf/3.22.0']);
          assert.ok(renamed.nodes['host::protobuf/3.21.0']);
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          const b = new mod.LockfileBuilder({ buildArch: 'x86_64', hostArch: 'armv8' });
          b.addPackage({ ref: 'zlib/1.3.0', context: 'host', libDir: '/arm/zlib' });
          b.addPackage({ ref: 'protobuf/3.21.0', context: 'host', requires: ['zlib/1.3.0'], libDir: '/arm/proto' });
          b.addPackage({ ref: 'protobuf/3.21.0', context: 'build', binDir: '/x86/protoc', libDir: '/x86/proto-lib' });
          b.addPackage({ ref: 'app/1.0.0', context: 'host', requires: ['protobuf/3.21.0'], toolRequires: ['protobuf/3.21.0'] });
          const lock = b.buildLockfile();
          const env = mod.resolveConsumerEnv(lock, 'host::app/1.0.0');
          assert.deepEqual(env.LD_LIBRARY_PATH, ['/arm/zlib', '/arm/proto']);
          assert.deepEqual(env.PATH, ['/x86/protoc']);
          assert.equal(env.targetArch, 'armv8');
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          assert.throws(
            () =>
              mod.verifyLockfileIntegrity({
                buildArch: 'x86_64',
                hostArch: 'armv8',
                nodes: {
                  'host::app/1.0.0': {
                    key: 'host::app/1.0.0',
                    ref: 'app/1.0.0',
                    context: 'host',
                    arch: 'armv8',
                    requires: ['missing/1.0.0'],
                    toolRequires: [],
                  },
                },
              }),
            (e) => e?.code === 'CORRUPT_LOCKFILE',
          );
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: Conan consumer propagation bug (renames node without updating consumer toolRequires)
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace(
            'r === oldRef && renamedContexts.has("build") ? newRef : tr',
            'tr',
          ).replace(
            'tr === oldRef && renamedContexts.has("build") ? newRef : tr',
            'tr',
          ),
        },
        // Mutant 2: mixes build-arch libDir into host LD_LIBRARY_PATH
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'if (toolNode?.binDir && !pathDirs.includes(toolNode.binDir)) pathDirs.push(toolNode.binDir);',
            'if (toolNode?.binDir) pathDirs.push(toolNode.binDir); if (toolNode?.libDir) ldLibs.push(toolNode.libDir);',
          ),
        },
        // Mutant 3: rename mutates all contexts even when contextFilter === 'build'
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace(
            'const contexts = contextFilter === "all" ? ["host", "build"] : [contextFilter];',
            'const contexts = ["host", "build"];',
          ),
        },
      ];
    },
  }),

  // 10. Django-inspired: Correlated Subquery Multi-Level `OuterRef` Resolution & Immutable Query Blueprints
  build12FileBrownfieldTask({
    id: 'ob-django-correlated-outerref',
    title: 'Multi-Level Correlated Subquery OuterRef Resolver & Immutable Query Blueprint Engine',
    requiredExports: ['OuterRef', 'Subquery', 'Exists', 'QuerySet', 'InMemoryDatabase'],
    changelogLines: [
      'Added basic table filtering and flat 1-level Subquery placeholder.',
      'Planned multi-level OuterRef(OuterRef(...)) depth resolution, Exists semantics, and immutable reusable QuerySet blueprints.',
    ],
    typesDts: [
      'export declare function OuterRef(fieldOrOuter: string | object): object;',
      'export declare function Subquery(qs: QuerySet, outputField: string): object;',
      'export declare function Exists(qs: QuerySet, opts?: { negated?: boolean }): object;',
      'export declare class QuerySet { constructor(db: InMemoryDatabase, table: string); }',
      'export declare class InMemoryDatabase { constructor(tables?: Record<string, object[]>); }',
    ].join('\n'),
    specMarkdown: `# Multi-Level Correlated Subquery OuterRef Resolver & Immutable Query Blueprint Engine

## Overview
This brownfield repository executes relational \`QuerySet\` pipelines with correlated \`Subquery\`, \`Exists\`, and \`OuterRef\` expressions against \`InMemoryDatabase\`. Currently:
1. \`OuterRef\` looks only at the immediate parent row (failing 3-level \`OuterRef(OuterRef("id"))\` where a grandchild subquery references a grandparent column!),
2. calling \`.filter(...)\` or executing a correlated \`Subquery\` mutates the \`QuerySet\` instance in place — so reusing a base \`QuerySet\` blueprint across two derived queries or across 100 outer rows permanently corrupts later evaluations!, and
3. \`Subquery\` returning zero rows throws instead of evaluating to \`null\`.

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files.

## Requirements

### REQ-1: Composable \`OuterRef\` Depth Representation & Resolution (\`src/core/primary.mjs\`)
- \`OuterRef(target)\`:
  - When \`target\` is a non-empty string field name (e.g. \`OuterRef("id")\`), creates an immutable \`OuterRef\` descriptor with \`depth: 1, field: target\`.
  - When \`target\` is itself an \`OuterRef\` descriptor (e.g. \`OuterRef(OuterRef("tenantId"))\`, arbitrary nesting \`depth >= 2\`), creates an immutable \`OuterRef\` descriptor with \`depth: target.depth + 1, field: target.field\`.
  - Empty/invalid \`target\` throws \`DomainError("INVALID_OUTER_REF")\`.
- When resolving an \`OuterRef\` against \`scopeStack\` (\`[immediateParentRow, grandparentRow, ...]\`):
  - If \`scopeStack.length < ref.depth\`, throw \`DomainError("UNRESOLVED_OUTER_REF")\` (e.g. evaluating a query containing \`OuterRef\` at top level without enough enclosing outer queries!).
  - If the target outer row does not own \`ref.field\`, throw \`DomainError("UNKNOWN_OUTER_FIELD")\`.

### REQ-2: Pure Immutable \`QuerySet\` Blueprint Chaining (\`src/core/secondary.mjs\`)
- \`QuerySet\` methods \`.filter(predicates)\`, \`.annotate(annotations)\`, \`.orderBy(field, dir = "asc")\`, and \`.limit(n)\` MUST be **100% pure/immutable**: each call returns a new \`QuerySet\` instance without mutating the receiver, and evaluating \`.all()\` across multiple outer rows MUST NEVER mutate the \`QuerySet\` or \`Subquery\` AST!
- Repeatedly executing the same \`QuerySet\` or \`Subquery\` 50+ times must yield identical results with zero accumulated filter leakage.

### REQ-3: Scalar \`Subquery(qs, outputField)\` Evaluation (\`src/core/graph.mjs\` & \`src/core/session.mjs\`)
- Inside \`.annotate({ alias: Subquery(subQs, outputField) })\` or \`.filter({ col: Subquery(subQs, outputField) })\`:
  - Evaluates \`subQs\` with \`[currentRow, ...outerScopeStack]\`, applying \`subQs\`'s ordering and limit:
    - Returns the first matching row's \`[outputField]\`, OR \`null\` when \`subQs\` yields zero rows!
    -Note: in \`.filter({ col: Subquery(...) })\`, if the subquery returns \`null\` and \`row[col]\` is \`null\`, SQL-style \`Subquery\` equality: only match non-null values unless \`{ col__isnull: true }\` is used (i.e. if \`Subquery\` returns \`null\`, \`{ col: Subquery(...) }\` evaluates to \`false\` even when \`row.col === null\`!).

### REQ-4: Correlated \`Exists(qs, { negated = false })\` Predicate & Annotation (\`src/core/graph.mjs\` & \`src/core/session.mjs\`)
- \`Exists(subQs)\` (and \`Exists.not(subQs)\` / \`Exists(subQs, { negated: true })\`) evaluates to a boolean (\`true\` if \`subQs\` matches \`>= 1\` row under \`[currentRow, ...outerScopeStack]\`, inverted when \`negated === true\`).
- Usable both in \`.annotate({ hasActiveOrder: Exists(subQs) })\` (attaching boolean field) AND as a boolean filter clause via \`.filterWhere(Exists(subQs))\` (or inside \`.filter({ $exists: Exists(subQs) })\` — support BOTH \`.filter(Exists(subQs))\` directly AND \`.filter({ $exists: Exists(subQs) })\`!).

### REQ-5: Comparison Operators & Null-Safe Ordering (\`src/core/session.mjs\`)
- \`.filter({ field: valOrExpr, field__gt: valOrExpr, field__gte: valOrExpr, field__lt: valOrExpr, field__in: arrayOrSubqueryValues, field__ne: valOrExpr, field__isnull: boolean })\` resolves any \`OuterRef\` or \`Subquery\` right-hand operand per row before comparing.
- \`.orderBy(field, "asc" | "desc")\` sorts \`null\` values **last** in both \`"asc"\` and \`"desc"\` modes, returning cloned row objects so mutating \`.all()\` output never mutates \`InMemoryDatabase\`.

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'export function OuterRef(field) {',
      '  return { __outerRef: true, depth: 1, field };',
      '}',
      'export function Subquery(qs, outputField) {',
      '  return { __subquery: true, qs, outputField };',
      '}',
      'export function Exists(qs, { negated = false } = {}) {',
      '  return { __exists: true, qs, negated };',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export class InMemoryDatabase {',
      '  constructor(tables = {}) { this.tables = tables; }',
      '  rows(name) { return this.tables[name] ?? []; }',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'export function evalExpr(expr, scopeStack) {',
      '  if (expr?.__outerRef) return scopeStack[0]?.[expr.field];',
      '  return expr;',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      'import { evalExpr } from "./graph.mjs";',
      'export class QuerySet {',
      '  constructor(db, table) {',
      '    this.db = db;',
      '    this.table = table;',
      '    this.filters = [];',
      '  }',
      '  filter(pred) {',
      '    this.filters.push(pred);',
      '    return this;',
      '  }',
      '  all(scopeStack = []) {',
      '    return this.db.rows(this.table).filter((row) =>',
      '      this.filters.every((f) => Object.entries(f).every(([k, v]) => row[k] === evalExpr(v, scopeStack))),',
      '    );',
      '  }',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { InMemoryDatabase, QuerySet } from "../src/index.mjs";',
      'test("baseline filters single table by exact equality", () => {',
      '  const db = new InMemoryDatabase({ users: [{ id: 1, role: "admin" }, { id: 2, role: "guest" }] });',
      '  const admins = new QuerySet(db, "users").filter({ role: "admin" }).all();',
      '  assert.equal(admins.length, 1);',
      '  assert.equal(admins[0].id, 1);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export function OuterRef(target) {',
        '  if (typeof target === "string" && target.trim()) {',
        '    return Object.freeze({ __outerRef: true, depth: 1, field: target.trim() });',
        '  }',
        '  if (target && typeof target === "object" && target.__outerRef === true) {',
        '    return Object.freeze({ __outerRef: true, depth: target.depth + 1, field: target.field });',
        '  }',
        '  throw new DomainError("INVALID_OUTER_REF", String(target));',
        '}',
        'export function Subquery(qs, outputField) {',
        '  if (!qs || typeof outputField !== "string" || !outputField.trim()) {',
        '    throw new DomainError("INVALID_SUBQUERY", "Subquery requires QuerySet and outputField");',
        '  }',
        '  return Object.freeze({ __subquery: true, qs, outputField: outputField.trim() });',
        '}',
        'export function Exists(qs, { negated = false } = {}) {',
        '  return Object.freeze({ __exists: true, qs, negated: Boolean(negated) });',
        '}',
        'Exists.not = (qs) => Exists(qs, { negated: true });',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        'export class InMemoryDatabase {',
        '  constructor(tables = {}) {',
        '    this.tables = {};',
        '    for (const [name, list] of Object.entries(tables)) {',
        '      this.tables[name] = list.map((r) => ({ ...r }));',
        '    }',
        '  }',
        '  rows(name) {',
        '    return (this.tables[name] ?? []).map((r) => ({ ...r }));',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export function resolveOperand(expr, row, scopeStack) {',
        '  if (expr && typeof expr === "object") {',
        '    if (expr.__outerRef) {',
        '      if (scopeStack.length < expr.depth) {',
        '        throw new DomainError("UNRESOLVED_OUTER_REF", `Need depth ${expr.depth}, have ${scopeStack.length}`);',
        '      }',
        '      const targetRow = scopeStack[expr.depth - 1];',
        '      if (!targetRow || !Object.hasOwn(targetRow, expr.field)) {',
        '        throw new DomainError("UNKNOWN_OUTER_FIELD", expr.field);',
        '      }',
        '      return { kind: "value", value: targetRow[expr.field] };',
        '    }',
        '    if (expr.__subquery) {',
        '      const nextScope = [row, ...scopeStack];',
        '      const rows = expr.qs._evaluate(nextScope);',
        '      if (rows.length === 0) return { kind: "subquery_null", value: null };',
        '      return { kind: "subquery_value", value: rows[0][expr.outputField] ?? null };',
        '    }',
        '    if (expr.__exists) {',
        '      const nextScope = [row, ...scopeStack];',
        '      const hasAny = expr.qs._evaluate(nextScope).length > 0;',
        '      return { kind: "value", value: expr.negated ? !hasAny : hasAny };',
        '    }',
        '  }',
        '  return { kind: "value", value: expr };',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { resolveOperand } from "./graph.mjs";',
        'function matchesClause(row, clause, scopeStack) {',
        '  if (clause?.__exists) {',
        '    return resolveOperand(clause, row, scopeStack).value === true;',
        '  }',
        '  for (const [rawKey, rhsExpr] of Object.entries(clause)) {',
        '    if (rawKey === "$exists") {',
        '      if (resolveOperand(rhsExpr, row, scopeStack).value !== true) return false;',
        '      continue;',
        '    }',
        '    const [field, op = "eq"] = rawKey.split("__");',
        '    const lhs = row[field];',
        '    if (op === "isnull") {',
        '      const isNull = lhs === null || lhs === undefined;',
        '      if (isNull !== Boolean(rhsExpr)) return false;',
        '      continue;',
        '    }',
        '    if (op === "in") {',
        '      const list = Array.isArray(rhsExpr) ? rhsExpr : resolveOperand(rhsExpr, row, scopeStack).value ?? [];',
        '      if (!Array.isArray(list) || !list.includes(lhs)) return false;',
        '      continue;',
        '    }',
        '    const rhs = resolveOperand(rhsExpr, row, scopeStack);',
        '    if (op === "eq") {',
        '      if (rhs.kind === "subquery_null" || (rhs.kind === "subquery_value" && rhs.value === null)) return false;',
        '      if (lhs !== rhs.value) return false;',
        '    } else if (op === "ne") {',
        '      if (lhs === rhs.value) return false;',
        '    } else if (op === "gt") {',
        '      if (lhs == null || rhs.value == null || !(lhs > rhs.value)) return false;',
        '    } else if (op === "gte") {',
        '      if (lhs == null || rhs.value == null || !(lhs >= rhs.value)) return false;',
        '    } else if (op === "lt") {',
        '      if (lhs == null || rhs.value == null || !(lhs < rhs.value)) return false;',
        '    } else if (op === "lte") {',
        '      if (lhs == null || rhs.value == null || !(lhs <= rhs.value)) return false;',
        '    }',
        '  }',
        '  return true;',
        '}',
        'export class QuerySet {',
        '  constructor(db, table, spec = {}) {',
        '    this.db = db;',
        '    this.table = table;',
        '    this._steps = Object.freeze([...(spec.steps ?? [])]);',
        '    this._order = spec.order ?? null;',
        '    this._limit = spec.limit ?? null;',
        '  }',
        '  _cloneWith(patch) {',
        '    return new QuerySet(this.db, this.table, {',
        '      steps: patch.steps ?? this._steps,',
        '      order: patch.order !== undefined ? patch.order : this._order,',
        '      limit: patch.limit !== undefined ? patch.limit : this._limit,',
        '    });',
        '  }',
        '  filter(clause) {',
        '    return this._cloneWith({ steps: [...this._steps, { type: "filter", clause }] });',
        '  }',
        '  filterWhere(expr) {',
        '    return this.filter(expr);',
        '  }',
        '  annotate(map) {',
        '    return this._cloneWith({ steps: [...this._steps, { type: "annotate", map: { ...map } }] });',
        '  }',
        '  orderBy(field, dir = "asc") {',
        '    return this._cloneWith({ order: { field, dir } });',
        '  }',
        '  limit(n) {',
        '    return this._cloneWith({ limit: n });',
        '  }',
        '  _evaluate(scopeStack = []) {',
        '    let rows = this.db.rows(this.table);',
        '    for (const step of this._steps) {',
        '      if (step.type === "filter") {',
        '        rows = rows.filter((r) => matchesClause(r, step.clause, scopeStack));',
        '      } else if (step.type === "annotate") {',
        '        rows = rows.map((r) => {',
        '          const next = { ...r };',
        '          for (const [alias, expr] of Object.entries(step.map)) {',
        '            next[alias] = resolveOperand(expr, next, scopeStack).value;',
        '          }',
        '          return next;',
        '        });',
        '      }',
        '    }',
        '    if (this._order) {',
        '      const { field, dir } = this._order;',
        '      const mult = dir === "desc" ? -1 : 1;',
        '      rows = [...rows].sort((a, b) => {',
        '        const av = a[field] ?? null;',
        '        const bv = b[field] ?? null;',
        '        if (av === null && bv === null) return 0;',
        '        if (av === null) return 1;',
        '        if (bv === null) return -1;',
        '        if (av < bv) return -1 * mult;',
        '        if (av > bv) return 1 * mult;',
        '        return 0;',
        '      });',
        '    }',
        '    if (typeof this._limit === "number") {',
        '      rows = rows.slice(0, this._limit);',
        '    }',
        '    return rows.map((r) => ({ ...r }));',
        '  }',
        '  all() {',
        '    return this._evaluate([]);',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const db = new mod.InMemoryDatabase({ items: [{ id: 1, price: 10 }] });
      assert.equal(new mod.QuerySet(db, 'items').filter({ id: 1 }).all().length, 1);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          // 3-level correlated OuterRef(OuterRef('tenantId'))!
          const db = new mod.InMemoryDatabase({
            tenants: [{ id: 't1' }, { id: 't2' }],
            projects: [
              { id: 'p1', tenantId: 't1' },
              { id: 'p2', tenantId: 't2' },
            ],
            audits: [
              { id: 'a1', projectId: 'p1', ownerTenantId: 't1', score: 90 },
              { id: 'a2', projectId: 'p1', ownerTenantId: 't2', score: 999 }, // cross-tenant mismatch!
            ],
          });
          const grandChild = new mod.QuerySet(db, 'audits')
            .filter({
              projectId: mod.OuterRef('id'),
              ownerTenantId: mod.OuterRef(mod.OuterRef('id')),
            })
            .orderBy('score', 'desc')
            .limit(1);
          const child = new mod.QuerySet(db, 'projects')
            .filter({ tenantId: mod.OuterRef('id') })
            .annotate({ topAuditScore: mod.Subquery(grandChild, 'score') })
            .orderBy('topAuditScore', 'desc')
            .limit(1);
          const res = new mod.QuerySet(db, 'tenants')
            .annotate({ bestScore: mod.Subquery(child, 'topAuditScore') })
            .orderBy('id', 'asc')
            .all();
          assert.equal(res[0].bestScore, 90);
          assert.equal(res[1].bestScore, null);
          assert.throws(
            () => new mod.QuerySet(db, 'projects').filter({ tenantId: mod.OuterRef('id') }).all(),
            (e) => e?.code === 'UNRESOLVED_OUTER_REF',
          );
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          const db = new mod.InMemoryDatabase({
            users: [{ id: 1, tier: 'pro' }, { id: 2, tier: 'free' }],
          });
          const base = new mod.QuerySet(db, 'users');
          const pro = base.filter({ tier: 'pro' });
          const free = base.filter({ tier: 'free' });
          for (let i = 0; i < 60; i += 1) {
            assert.equal(base.all().length, 2);
            assert.equal(pro.all().length, 1);
            assert.equal(free.all().length, 1);
          }
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          const db = new mod.InMemoryDatabase({
            accounts: [{ id: 1, latestOrderId: null }, { id: 2, latestOrderId: 100 }],
            orders: [{ id: 100, accountId: 2 }],
          });
          const latestSub = new mod.QuerySet(db, 'orders')
            .filter({ accountId: mod.OuterRef('id') })
            .orderBy('id', 'desc')
            .limit(1);
          // Account 1 has latestOrderId === null AND latestSub === null -> SQL null != null, so must NOT match!
          const matched = new mod.QuerySet(db, 'accounts')
            .filter({ latestOrderId: mod.Subquery(latestSub, 'id') })
            .all();
          assert.deepEqual(matched.map((r) => r.id), [2]);
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          const db = new mod.InMemoryDatabase({
            orgs: [{ id: 'o1' }, { id: 'o2' }],
            incidents: [{ id: 'i1', orgId: 'o1', open: true }],
          });
          const openInc = new mod.QuerySet(db, 'incidents').filter({ orgId: mod.OuterRef('id'), open: true });
          const cleanOrgs = new mod.QuerySet(db, 'orgs').filter(mod.Exists(openInc, { negated: true })).all();
          assert.deepEqual(cleanOrgs.map((o) => o.id), ['o2']);
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          const db = new mod.InMemoryDatabase({
            scores: [{ id: 1, val: null }, { id: 2, val: 10 }, { id: 3, val: 30 }],
          });
          const desc = new mod.QuerySet(db, 'scores').orderBy('val', 'desc').all();
          assert.deepEqual(desc.map((r) => r.id), [3, 2, 1]);
          const asc = new mod.QuerySet(db, 'scores').orderBy('val', 'asc').all();
          assert.deepEqual(asc.map((r) => r.id), [2, 3, 1]);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: OuterRef ignores depth >= 2 (always indexes scopeStack[0])
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace(
            'const targetRow = scopeStack[expr.depth - 1];',
            'const targetRow = scopeStack[0];',
          ),
        },
        // Mutant 2: mutable QuerySet.filter corrupts shared blueprint
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'this._steps = Object.freeze([...(spec.steps ?? [])]);',
            'this._steps = spec.steps ?? [];',
          ).replace(
            'filter(clause) {\n    return this._cloneWith({ steps: [...this._steps, { type: "filter", clause }] });\n  }',
            'filter(clause) {\n    this._steps.push({ type: "filter", clause }); return this;\n  }',
          ),
        },
        // Mutant 3: null subquery matches null lhs column
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'if (rhs.kind === "subquery_null" || (rhs.kind === "subquery_value" && rhs.value === null)) return false;',
            '',
          ),
        },
      ];
    },
  }),
];
