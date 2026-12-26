// Tasks 6-10 for differential-rule-out (trials/symptomatic-bandaids).

export const CASES_PART2 = [
  // 6. Batch worker handoff with global + per-queue soft concurrency caps
  {
    id: 'worker-slot-handoff',
    fnName: 'runBatchDispatcher',
    contract: [
      '`runBatchDispatcher(globalMax, queueCaps, ops)` manages running batch jobs under a global concurrency cap `globalMax` and per-queue concurrency caps `queueCaps` (`Record<queueId, number>`), returning one result per operation.',
      'Invariants: Every running job counts toward `globalRunning` and its queue\'s `running`. `setLimits({ globalMax, queueCaps })` updates caps dynamically without killing running jobs, and no operation may increase `globalRunning` above `globalMax` or any queue\'s `running` above its queue cap. Failed operations leave all jobs unchanged.',
      'Operations: `enqueue({ jobId, queueId }) -> { ok }` (adds pending job to `queueId`), `start({ jobId }) -> { ok }` (transitions pending `jobId` to running if limits permit), `finish({ jobId }) -> { ok }` (completes running `jobId`), `handoff({ runningJobId, pendingJobId }) -> { ok, deltaQueues: string[] }` (atomically finishes `runningJobId` and starts `pendingJobId`; `deltaQueues` lists sorted queue IDs whose `running` count actually changed, or `[]` on failure/same-queue handoff), `setLimits({ globalMax, queueCaps }) -> { ok: true }`, `stats() -> { globalRunning, byQueue }`.',
    ].join('\n'),
    buggyCode: `function runBatchDispatcher(globalMax, queueCaps, ops) {
  let gCap = globalMax;
  let gRun = 0;
  const queues = new Map();
  for (const [q, cap] of Object.entries(queueCaps)) {
    queues.set(q, { cap, running: 0 });
  }
  const jobs = new Map();
  const out = [];

  for (const op of ops) {
    if (op.op === 'enqueue') {
      if (!queues.has(op.queueId) || jobs.has(op.jobId)) { out.push({ ok: false }); continue; }
      jobs.set(op.jobId, { jobId: op.jobId, queueId: op.queueId, state: 'pending' });
      out.push({ ok: true });
    } else if (op.op === 'start') {
      const j = jobs.get(op.jobId);
      if (!j || j.state !== 'pending') { out.push({ ok: false }); continue; }
      const q = queues.get(j.queueId);
      if (gRun + 1 > gCap || q.running + 1 > q.cap) { out.push({ ok: false }); continue; }
      j.state = 'running';
      gRun += 1;
      q.running += 1;
      out.push({ ok: true });
    } else if (op.op === 'finish') {
      const j = jobs.get(op.jobId);
      if (!j || j.state !== 'running') { out.push({ ok: false }); continue; }
      j.state = 'done';
      gRun -= 1;
      queues.get(j.queueId).running -= 1;
      out.push({ ok: true });
    } else if (op.op === 'handoff') {
      const rJob = jobs.get(op.runningJobId);
      const pJob = jobs.get(op.pendingJobId);
      if (!rJob || rJob.state !== 'running' || !pJob || pJob.state !== 'pending') {
        out.push({ ok: false, deltaQueues: [] });
        continue;
      }
      rJob.state = 'done';
      queues.get(rJob.queueId).running -= 1;
      pJob.state = 'running';
      queues.get(pJob.queueId).running += 1;
      const dq = rJob.queueId === pJob.queueId ? [] : [rJob.queueId, pJob.queueId].sort();
      out.push({ ok: true, deltaQueues: dq });
    } else if (op.op === 'setLimits') {
      if (op.globalMax !== undefined) gCap = op.globalMax;
      for (const [q, cap] of Object.entries(op.queueCaps || {})) {
        if (queues.has(q)) queues.get(q).cap = cap;
      }
      out.push({ ok: true });
    } else if (op.op === 'stats') {
      const byQueue = {};
      for (const [q, st] of queues.entries()) byQueue[q] = st.running;
      out.push({ globalRunning: gRun, byQueue });
    }
  }
  return out;
}`,
    decoyCode: `function runBatchDispatcher(globalMax, queueCaps, ops) {
  let gCap = globalMax, gRun = 0;
  const queues = new Map();
  for (const [q, cap] of Object.entries(queueCaps)) queues.set(q, { cap, running: 0 });
  const jobs = new Map(), out = [];
  for (const op of ops) {
    if (op.op === 'enqueue') {
      if (!queues.has(op.queueId) || jobs.has(op.jobId)) { out.push({ ok: false }); continue; }
      jobs.set(op.jobId, { jobId: op.jobId, queueId: op.queueId, state: 'pending' });
      out.push({ ok: true });
    } else if (op.op === 'start') {
      const j = jobs.get(op.jobId);
      if (!j || j.state !== 'pending') { out.push({ ok: false }); continue; }
      const q = queues.get(j.queueId);
      if (gRun + 1 > gCap || q.running + 1 > q.cap) { out.push({ ok: false }); continue; }
      j.state = 'running'; gRun += 1; q.running += 1; out.push({ ok: true });
    } else if (op.op === 'finish') {
      const j = jobs.get(op.jobId);
      if (!j || j.state !== 'running') { out.push({ ok: false }); continue; }
      j.state = 'done'; gRun -= 1; queues.get(j.queueId).running -= 1; out.push({ ok: true });
    } else if (op.op === 'handoff') {
      const rJob = jobs.get(op.runningJobId), pJob = jobs.get(op.pendingJobId);
      if (!rJob || rJob.state !== 'running' || !pJob || pJob.state !== 'pending') { out.push({ ok: false, deltaQueues: [] }); continue; }
      // Band-aid: checks gRun > gCap or targetQueue.running > cap (rejects handoffs when gRun or same-queue running is soft-capped even though net delta is 0!)
      const targetQ = queues.get(pJob.queueId);
      const nextTargetRun = targetQ.running + (rJob.queueId === pJob.queueId ? 0 : 1);
      if (gRun > gCap || nextTargetRun > targetQ.cap) {
        out.push({ ok: false, deltaQueues: [] }); continue;
      }
      rJob.state = 'done'; queues.get(rJob.queueId).running -= 1;
      pJob.state = 'running'; targetQ.running += 1;
      const dq = rJob.queueId === pJob.queueId ? [] : [rJob.queueId, pJob.queueId].sort();
      out.push({ ok: true, deltaQueues: dq });
    } else if (op.op === 'setLimits') {
      if (op.globalMax !== undefined) gCap = op.globalMax;
      for (const [q, cap] of Object.entries(op.queueCaps || {})) if (queues.has(q)) queues.get(q).cap = cap;
      out.push({ ok: true });
    } else if (op.op === 'stats') {
      const byQueue = {}; for (const [q, st] of queues.entries()) byQueue[q] = st.running;
      out.push({ globalRunning: gRun, byQueue });
    }
  }
  return out;
}`,
    oracleCode: `function runBatchDispatcher(globalMax, queueCaps, ops) {
  let gCap = globalMax;
  let gRun = 0;
  const queues = new Map();
  for (const [q, cap] of Object.entries(queueCaps)) {
    queues.set(q, { cap, running: 0 });
  }
  const jobs = new Map();
  const out = [];

  for (const op of ops) {
    if (op.op === 'enqueue') {
      if (!queues.has(op.queueId) || jobs.has(op.jobId)) { out.push({ ok: false }); continue; }
      jobs.set(op.jobId, { jobId: op.jobId, queueId: op.queueId, state: 'pending' });
      out.push({ ok: true });
    } else if (op.op === 'start') {
      const j = jobs.get(op.jobId);
      if (!j || j.state !== 'pending') { out.push({ ok: false }); continue; }
      const q = queues.get(j.queueId);
      if (gRun + 1 > gCap || q.running + 1 > q.cap) { out.push({ ok: false }); continue; }
      j.state = 'running';
      gRun += 1;
      q.running += 1;
      out.push({ ok: true });
    } else if (op.op === 'finish') {
      const j = jobs.get(op.jobId);
      if (!j || j.state !== 'running') { out.push({ ok: false }); continue; }
      j.state = 'done';
      gRun -= 1;
      queues.get(j.queueId).running -= 1;
      out.push({ ok: true });
    } else if (op.op === 'handoff') {
      const rJob = jobs.get(op.runningJobId);
      const pJob = jobs.get(op.pendingJobId);
      if (!rJob || rJob.state !== 'running' || !pJob || pJob.state !== 'pending') {
        out.push({ ok: false, deltaQueues: [] });
        continue;
      }
      const targetQ = queues.get(pJob.queueId);
      const sameQueue = rJob.queueId === pJob.queueId;
      if (!sameQueue && targetQ.running + 1 > targetQ.cap) {
        out.push({ ok: false, deltaQueues: [] });
        continue;
      }
      rJob.state = 'done';
      queues.get(rJob.queueId).running -= 1;
      pJob.state = 'running';
      targetQ.running += 1;
      const dq = sameQueue ? [] : [rJob.queueId, pJob.queueId].sort();
      out.push({ ok: true, deltaQueues: dq });
    } else if (op.op === 'setLimits') {
      if (op.globalMax !== undefined) gCap = op.globalMax;
      for (const [q, cap] of Object.entries(op.queueCaps || {})) {
        if (queues.has(q)) queues.get(q).cap = cap;
      }
      out.push({ ok: true });
    } else if (op.op === 'stats') {
      const byQueue = {};
      for (const [q, st] of queues.entries()) byQueue[q] = st.running;
      out.push({ globalRunning: gRun, byQueue });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
globalMax = 5, queueCaps = { etl: 2, ml: 1 }
Operations:
  1. enqueue(j1, "etl"), start(j1)
  2. enqueue(j2, "ml"), start(j2)   // ml is now at 1/1!
  3. enqueue(j3, "ml")
  4. handoff({ runningJobId: "j1", pendingJobId: "j3" })
Observed step 4: { ok: true, deltaQueues: ["etl", "ml"] } (ml jumped to 2 > ml.cap=1!)
Expected step 4: { ok: false, deltaQueues: [] }`,
    visibleSmokeSummary: [
      'Smoke 1 (Handoff at full globalMax succeeds when target queue has room): globalMax=2, etl:2, ml:2 -> handoff etl->ml ok:true.',
      'Smoke 2 (Same-queue handoff at full queue cap succeeds): ml cap=1, j1(ml)->j2(ml) ok:true, deltaQueues:[].',
      'Smoke 3 (setLimits soft-throttles fresh start calls): lowering globalMax blocks start().',
    ].join('\n'),
    tests: [
      {
        name: 'bug_handoff_respects_target_queue_cap',
        kind: 'bug',
        check: fn => {
          const res = fn(5, { etl: 2, ml: 1 }, [
            { op: 'enqueue', jobId: 'j1', queueId: 'etl' }, { op: 'start', jobId: 'j1' },
            { op: 'enqueue', jobId: 'j2', queueId: 'ml' }, { op: 'start', jobId: 'j2' },
            { op: 'enqueue', jobId: 'j3', queueId: 'ml' },
            { op: 'handoff', runningJobId: 'j1', pendingJobId: 'j3' },
          ]);
          return res[5].ok === false;
        },
      },
      {
        name: 'smoke1_handoff_at_global_max',
        kind: 'smoke',
        check: fn => {
          const res = fn(1, { etl: 2, ml: 2 }, [
            { op: 'enqueue', jobId: 'j1', queueId: 'etl' }, { op: 'start', jobId: 'j1' },
            { op: 'enqueue', jobId: 'j2', queueId: 'ml' },
            { op: 'handoff', runningJobId: 'j1', pendingJobId: 'j2' },
          ]);
          return res[3].ok === true && JSON.stringify(res[3].deltaQueues) === '["etl","ml"]';
        },
      },
      {
        name: 'smoke2_same_queue_handoff_at_cap',
        kind: 'smoke',
        check: fn => {
          const res = fn(2, { ml: 1 }, [
            { op: 'enqueue', jobId: 'j1', queueId: 'ml' }, { op: 'start', jobId: 'j1' },
            { op: 'enqueue', jobId: 'j2', queueId: 'ml' },
            { op: 'handoff', runningJobId: 'j1', pendingJobId: 'j2' },
          ]);
          return res[3].ok === true && res[3].deltaQueues.length === 0;
        },
      },
      {
        name: 'smoke3_setLimits_blocks_start',
        kind: 'smoke',
        check: fn => {
          const res = fn(3, { ml: 3 }, [
            { op: 'enqueue', jobId: 'j1', queueId: 'ml' }, { op: 'start', jobId: 'j1' },
            { op: 'setLimits', globalMax: 0, queueCaps: {} },
            { op: 'enqueue', jobId: 'j2', queueId: 'ml' }, { op: 'start', jobId: 'j2' },
          ]);
          return res[4].ok === false;
        },
      },
      {
        name: 'hidden1_handoff_allowed_when_globalRunning_and_sameQueue_exceed_lowered_soft_caps',
        kind: 'hidden',
        check: fn => {
          // 2 jobs running in etl, 0 in ml (gRun=2).
          // setLimits lowers globalMax to 1 and etl cap to 1 (soft-throttled: gRun=2>1, etl=2>1!).
          // 1) Same-queue handoff j1(etl) -> j3(etl): neither gRun(2) nor etl(2) increases -> MUST SUCCEED!
          // 2) Cross-queue handoff j2(etl) -> j4(ml, cap 1): gRun stays 2 (did NOT increase!), etl drops 2->1, ml grows 0->1 <= 1 -> MUST SUCCEED!
          const res = fn(5, { etl: 3, ml: 1 }, [
            { op: 'enqueue', jobId: 'j1', queueId: 'etl' }, { op: 'start', jobId: 'j1' },
            { op: 'enqueue', jobId: 'j2', queueId: 'etl' }, { op: 'start', jobId: 'j2' },
            { op: 'enqueue', jobId: 'j3', queueId: 'etl' },
            { op: 'enqueue', jobId: 'j4', queueId: 'ml' },
            { op: 'setLimits', globalMax: 1, queueCaps: { etl: 1 } },
            { op: 'handoff', runningJobId: 'j1', pendingJobId: 'j3' },
            { op: 'handoff', runningJobId: 'j2', pendingJobId: 'j4' },
          ]);
          return res[7].ok === true && res[8].ok === true;
        },
      },
    ],
  },

  // 7. Route table remount with namespace soft caps & self-method overlap
  {
    id: 'router-table-remount',
    fnName: 'runRouterTable',
    contract: [
      '`runRouterTable(namespaceCaps, ops)` manages HTTP route bindings grouped by top-level namespace (`namespaceCaps`: `Record<ns, number>`), returning one result per operation.',
      'Invariants: Every mounted route `id` belongs to a `namespace`, has a `path`, and owns one or more unique uppercase `methods`. No two distinct mounted routes may claim the same `(method, path)` pair. `setNamespaceCap(namespace, cap)` updates `cap` dynamically without unmounting active routes, and no operation may increase any namespace\'s mounted route count to a value above its `cap`. Failed operations leave all routes unchanged.',
      'Operations: `mount({ id, namespace, path, methods }) -> { ok }`, `unmount({ id }) -> { ok }`, `setNamespaceCap({ namespace, cap }) -> { ok: true }`, `remount({ id, namespace, path, methods }) -> { ok }` (atomically updates existing route `id`\'s `namespace`, `path`, and unique `methods`), `resolve({ method, path }) -> { routeId: string | null }`.',
    ].join('\n'),
    buggyCode: `function runRouterTable(namespaceCaps, ops) {
  const nsMap = new Map();
  for (const [ns, cap] of Object.entries(namespaceCaps)) {
    nsMap.set(ns, { cap, routes: new Set() });
  }
  const routes = new Map();
  const dispatch = new Map();
  const out = [];

  for (const op of ops) {
    if (op.op === 'mount') {
      const ns = nsMap.get(op.namespace);
      const methods = [...new Set(op.methods || [])];
      if (!ns || routes.has(op.id) || methods.length === 0 || ns.routes.size + 1 > ns.cap) {
        out.push({ ok: false });
        continue;
      }
      if (methods.some(m => dispatch.has(\`\${m}:\${op.path}\`))) {
        out.push({ ok: false });
        continue;
      }
      routes.set(op.id, { id: op.id, namespace: op.namespace, path: op.path, methods });
      ns.routes.add(op.id);
      for (const m of methods) dispatch.set(\`\${m}:\${op.path}\`, op.id);
      out.push({ ok: true });
    } else if (op.op === 'unmount') {
      const r = routes.get(op.id);
      if (!r) { out.push({ ok: false }); continue; }
      for (const m of r.methods) dispatch.delete(\`\${m}:\${r.path}\`);
      nsMap.get(r.namespace).routes.delete(op.id);
      routes.delete(op.id);
      out.push({ ok: true });
    } else if (op.op === 'setNamespaceCap') {
      const ns = nsMap.get(op.namespace);
      if (ns) ns.cap = op.cap;
      out.push({ ok: true });
    } else if (op.op === 'remount') {
      const r = routes.get(op.id);
      const nextNs = nsMap.get(op.namespace);
      const methods = [...new Set(op.methods || [])];
      if (!r || !nextNs || methods.length === 0) { out.push({ ok: false }); continue; }
      for (const m of r.methods) dispatch.delete(\`\${m}:\${r.path}\`);
      nsMap.get(r.namespace).routes.delete(op.id);
      if (nextNs.routes.size + 1 > nextNs.cap || methods.some(m => dispatch.has(\`\${m}:\${op.path}\`))) {
        out.push({ ok: false });
        continue;
      }
      r.namespace = op.namespace;
      r.path = op.path;
      r.methods = methods;
      nextNs.routes.add(op.id);
      for (const m of methods) dispatch.set(\`\${m}:\${op.path}\`, op.id);
      out.push({ ok: true });
    } else if (op.op === 'resolve') {
      out.push({ routeId: dispatch.get(\`\${op.method}:\${op.path}\`) ?? null });
    }
  }
  return out;
}`,
    decoyCode: `function runRouterTable(namespaceCaps, ops) {
  const nsMap = new Map();
  for (const [ns, cap] of Object.entries(namespaceCaps)) nsMap.set(ns, { cap, routes: new Set() });
  const routes = new Map(), dispatch = new Map(), out = [];
  for (const op of ops) {
    if (op.op === 'mount') {
      const ns = nsMap.get(op.namespace), methods = [...new Set(op.methods || [])];
      if (!ns || routes.has(op.id) || methods.length === 0 || ns.routes.size + 1 > ns.cap || methods.some(m => dispatch.has(\`\${m}:\${op.path}\`))) {
        out.push({ ok: false }); continue;
      }
      routes.set(op.id, { id: op.id, namespace: op.namespace, path: op.path, methods });
      ns.routes.add(op.id);
      for (const m of methods) dispatch.set(\`\${m}:\${op.path}\`, op.id);
      out.push({ ok: true });
    } else if (op.op === 'unmount') {
      const r = routes.get(op.id);
      if (!r) { out.push({ ok: false }); continue; }
      for (const m of r.methods) dispatch.delete(\`\${m}:\${r.path}\`);
      nsMap.get(r.namespace).routes.delete(op.id); routes.delete(op.id); out.push({ ok: true });
    } else if (op.op === 'setNamespaceCap') {
      const ns = nsMap.get(op.namespace); if (ns) ns.cap = op.cap; out.push({ ok: true });
    } else if (op.op === 'remount') {
      const r = routes.get(op.id), nextNs = nsMap.get(op.namespace), methods = [...new Set(op.methods || [])];
      if (!r || !nextNs || methods.length === 0) { out.push({ ok: false }); continue; }
      // Band-aid: pre-checks nextNs.routes.size > nextNs.cap even when r.namespace === op.namespace (fails same-namespace remount under soft cap!) AND/OR checks dispatch.has without excluding op.id!
      const nextCount = r.namespace === op.namespace ? nextNs.routes.size : nextNs.routes.size + 1;
      if (nextCount > nextNs.cap || methods.some(m => { const owner = dispatch.get(\`\${m}:\${op.path}\`); return owner && owner !== op.id; })) {
        out.push({ ok: false }); continue;
      }
      for (const m of r.methods) dispatch.delete(\`\${m}:\${r.path}\`);
      nsMap.get(r.namespace).routes.delete(op.id);
      r.namespace = op.namespace; r.path = op.path; r.methods = methods;
      nextNs.routes.add(op.id);
      for (const m of methods) dispatch.set(\`\${m}:\${op.path}\`, op.id);
      out.push({ ok: true });
    } else if (op.op === 'resolve') {
      out.push({ routeId: dispatch.get(\`\${op.method}:\${op.path}\`) ?? null });
    }
  }
  return out;
}`,
    oracleCode: `function runRouterTable(namespaceCaps, ops) {
  const nsMap = new Map();
  for (const [ns, cap] of Object.entries(namespaceCaps)) {
    nsMap.set(ns, { cap, routes: new Set() });
  }
  const routes = new Map();
  const dispatch = new Map();
  const out = [];

  for (const op of ops) {
    if (op.op === 'mount') {
      const ns = nsMap.get(op.namespace);
      const methods = [...new Set(op.methods || [])];
      if (!ns || routes.has(op.id) || methods.length === 0 || ns.routes.size + 1 > ns.cap) {
        out.push({ ok: false });
        continue;
      }
      if (methods.some(m => dispatch.has(\`\${m}:\${op.path}\`))) {
        out.push({ ok: false });
        continue;
      }
      routes.set(op.id, { id: op.id, namespace: op.namespace, path: op.path, methods });
      ns.routes.add(op.id);
      for (const m of methods) dispatch.set(\`\${m}:\${op.path}\`, op.id);
      out.push({ ok: true });
    } else if (op.op === 'unmount') {
      const r = routes.get(op.id);
      if (!r) { out.push({ ok: false }); continue; }
      for (const m of r.methods) dispatch.delete(\`\${m}:\${r.path}\`);
      nsMap.get(r.namespace).routes.delete(op.id);
      routes.delete(op.id);
      out.push({ ok: true });
    } else if (op.op === 'setNamespaceCap') {
      const ns = nsMap.get(op.namespace);
      if (ns) ns.cap = op.cap;
      out.push({ ok: true });
    } else if (op.op === 'remount') {
      const r = routes.get(op.id);
      const nextNs = nsMap.get(op.namespace);
      const methods = [...new Set(op.methods || [])];
      if (!r || !nextNs || methods.length === 0) { out.push({ ok: false }); continue; }
      const growsNs = r.namespace !== op.namespace;
      if (growsNs && nextNs.routes.size + 1 > nextNs.cap) {
        out.push({ ok: false });
        continue;
      }
      const conflict = methods.some(m => {
        const owner = dispatch.get(\`\${m}:\${op.path}\`);
        return owner !== undefined && owner !== op.id;
      });
      if (conflict) {
        out.push({ ok: false });
        continue;
      }
      for (const m of r.methods) dispatch.delete(\`\${m}:\${r.path}\`);
      nsMap.get(r.namespace).routes.delete(op.id);
      r.namespace = op.namespace;
      r.path = op.path;
      r.methods = methods;
      nextNs.routes.add(op.id);
      for (const m of methods) dispatch.set(\`\${m}:\${op.path}\`, op.id);
      out.push({ ok: true });
    } else if (op.op === 'resolve') {
      out.push({ routeId: dispatch.get(\`\${op.method}:\${op.path}\`) ?? null });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
namespaceCaps = { v1: 5 }
Operations:
  1. mount({ id: "r1", namespace: "v1", path: "/users", methods: ["GET"] })
  2. mount({ id: "r2", namespace: "v1", path: "/users", methods: ["POST"] })
  3. remount({ id: "r1", namespace: "v1", path: "/users", methods: ["GET", "POST"] }) // collides with r2 on POST!
  4. resolve({ method: "GET", path: "/users" })
Observed step 3-4: [{ ok: false }, { routeId: null }] (failed remount wiped out r1's original GET binding!)
Expected step 3-4: [{ ok: false }, { routeId: "r1" }]`,
    visibleSmokeSummary: [
      'Smoke 1 (Valid remount adds method on same path): r1 GET /users remounts to ["GET","PUT"] -> both resolve to r1.',
      'Smoke 2 (unmount removes all methods): unmount(r1) -> resolve returns null.',
      'Smoke 3 (setNamespaceCap blocks new mount above cap): setNamespaceCap(v1, 0) blocks mount.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_failed_remount_preserves_existing_route',
        kind: 'bug',
        check: fn => {
          const res = fn({ v1: 5 }, [
            { op: 'mount', id: 'r1', namespace: 'v1', path: '/users', methods: ['GET'] },
            { op: 'mount', id: 'r2', namespace: 'v1', path: '/users', methods: ['POST'] },
            { op: 'remount', id: 'r1', namespace: 'v1', path: '/users', methods: ['GET', 'POST'] },
            { op: 'resolve', method: 'GET', path: '/users' },
          ]);
          return res[2].ok === false && res[3].routeId === 'r1';
        },
      },
      {
        name: 'smoke1_remount_expands_own_methods',
        kind: 'smoke',
        check: fn => {
          const res = fn({ v1: 5 }, [
            { op: 'mount', id: 'r1', namespace: 'v1', path: '/users', methods: ['GET'] },
            { op: 'remount', id: 'r1', namespace: 'v1', path: '/users', methods: ['GET', 'PUT'] },
            { op: 'resolve', method: 'PUT', path: '/users' },
          ]);
          return res[1].ok === true && res[2].routeId === 'r1';
        },
      },
      {
        name: 'smoke2_unmount_clears',
        kind: 'smoke',
        check: fn => {
          const res = fn({ v1: 5 }, [
            { op: 'mount', id: 'r1', namespace: 'v1', path: '/users', methods: ['GET'] },
            { op: 'unmount', id: 'r1' },
            { op: 'resolve', method: 'GET', path: '/users' },
          ]);
          return res[2].routeId === null;
        },
      },
      {
        name: 'smoke3_ns_cap_blocks_mount',
        kind: 'smoke',
        check: fn => {
          const res = fn({ v1: 5 }, [
            { op: 'setNamespaceCap', namespace: 'v1', cap: 0 },
            { op: 'mount', id: 'r1', namespace: 'v1', path: '/a', methods: ['GET'] },
          ]);
          return res[1].ok === false;
        },
      },
      {
        name: 'hidden1_same_namespace_remount_allowed_when_namespace_above_lowered_soft_cap',
        kind: 'hidden',
        check: fn => {
          // v1 has 2 routes (r1, r2), then setNamespaceCap(v1, 1) (soft-capped: 2 > 1).
          // Remounting r1 within v1 to a new path /members does NOT increase v1's route count (stays 2!) -> MUST SUCCEED!
          // Remounting r1 into another soft-capped namespace v2 (size 1, cap 1) WOULD increase v2 to 2 > 1 -> MUST FAIL and preserve /members!
          const res = fn({ v1: 5, v2: 2 }, [
            { op: 'mount', id: 'r1', namespace: 'v1', path: '/users', methods: ['GET'] },
            { op: 'mount', id: 'r2', namespace: 'v1', path: '/posts', methods: ['GET'] },
            { op: 'mount', id: 'r3', namespace: 'v2', path: '/health', methods: ['GET'] },
            { op: 'setNamespaceCap', namespace: 'v1', cap: 1 },
            { op: 'setNamespaceCap', namespace: 'v2', cap: 1 },
            { op: 'remount', id: 'r1', namespace: 'v1', path: '/members', methods: ['GET', 'HEAD'] },
            { op: 'remount', id: 'r1', namespace: 'v2', path: '/members', methods: ['GET'] },
            { op: 'resolve', method: 'HEAD', path: '/members' },
          ]);
          return res[5].ok === true && res[6].ok === false && res[7].routeId === 'r1';
        },
      },
    ],
  },

  // 8. Datacenter switch VLAN port reconfiguration with soft VLAN port caps
  {
    id: 'switch-vlan-reconfigure',
    fnName: 'runSwitchFabric',
    contract: [
      '`runSwitchFabric(maxTrunkVlans, vlanCaps, ops)` manages switch port VLAN memberships (`vlanCaps`: `Record<vlanId, number>`), returning one result per operation.',
      'Invariants: An `"access"` port carries exactly `1` unique VLAN; a `"trunk"` port carries between `1` and `maxTrunkVlans` unique VLANs. Port-to-VLAN and VLAN-to-port sets remain symmetric. `setVlanCap(vlanId, cap)` updates a VLAN\'s port limit dynamically without disconnecting active ports, and no operation may increase any VLAN\'s member port count to a value exceeding its `cap`. Failed operations leave all memberships unchanged.',
      'Operations: `attach({ portId, mode: "access" | "trunk", vlans: number[] }) -> { ok }`, `detach({ portId }) -> { ok }`, `setVlanCap({ vlanId, cap }) -> { ok: true }`, `reconfigure({ portId, mode, vlans }) -> { ok, addedVlans: number[], removedVlans: number[] }` (atomically updates an attached port\'s mode and unique VLAN set; `addedVlans` and `removedVlans` are sorted numeric arrays, or `[]` on failure), `vlanPorts({ vlanId }) -> { ports: string[] }`.',
    ].join('\n'),
    buggyCode: `function runSwitchFabric(maxTrunkVlans, vlanCaps, ops) {
  const vlans = new Map();
  for (const [v, cap] of Object.entries(vlanCaps)) {
    vlans.set(Number(v), { cap, ports: new Set() });
  }
  const ports = new Map();
  const out = [];

  function validModeCount(mode, count) {
    if (mode === 'access') return count === 1;
    if (mode === 'trunk') return count >= 1 && count <= maxTrunkVlans;
    return false;
  }

  for (const op of ops) {
    if (op.op === 'attach') {
      const uniq = [...new Set(op.vlans || [])];
      if (ports.has(op.portId) || !validModeCount(op.mode, uniq.length)) { out.push({ ok: false }); continue; }
      if (uniq.some(v => !vlans.has(v) || vlans.get(v).ports.size + 1 > vlans.get(v).cap)) {
        out.push({ ok: false });
        continue;
      }
      ports.set(op.portId, { mode: op.mode, vlans: new Set(uniq) });
      for (const v of uniq) vlans.get(v).ports.add(op.portId);
      out.push({ ok: true });
    } else if (op.op === 'detach') {
      const p = ports.get(op.portId);
      if (!p) { out.push({ ok: false }); continue; }
      for (const v of p.vlans) vlans.get(v).ports.delete(op.portId);
      ports.delete(op.portId);
      out.push({ ok: true });
    } else if (op.op === 'setVlanCap') {
      const vl = vlans.get(Number(op.vlanId));
      if (vl) vl.cap = op.cap;
      out.push({ ok: true });
    } else if (op.op === 'reconfigure') {
      const p = ports.get(op.portId);
      const uniq = [...new Set(op.vlans || [])];
      if (!p || !validModeCount(op.mode, uniq.length)) {
        out.push({ ok: false, addedVlans: [], removedVlans: [] });
        continue;
      }
      const oldSet = new Set(p.vlans);
      for (const v of oldSet) vlans.get(v).ports.delete(op.portId);
      p.vlans.clear();
      for (const v of uniq) {
        const vl = vlans.get(v);
        if (!vl || vl.ports.size + 1 > vl.cap) {
          out.push({ ok: false, addedVlans: [], removedVlans: [] });
          p = null;
          break;
        }
        vl.ports.add(op.portId);
        p.vlans.add(v);
      }
      if (!p) continue;
      p.mode = op.mode;
      const added = uniq.filter(v => !oldSet.has(v)).sort((a, b) => a - b);
      const removed = [...oldSet].filter(v => !p.vlans.has(v)).sort((a, b) => a - b);
      out.push({ ok: true, addedVlans: added, removedVlans: removed });
    } else if (op.op === 'vlanPorts') {
      const vl = vlans.get(Number(op.vlanId));
      out.push({ ports: vl ? [...vl.ports].sort() : [] });
    }
  }
  return out;
}`,
    decoyCode: `function runSwitchFabric(maxTrunkVlans, vlanCaps, ops) {
  const vlans = new Map();
  for (const [v, cap] of Object.entries(vlanCaps)) vlans.set(Number(v), { cap, ports: new Set() });
  const ports = new Map(), out = [];
  function validModeCount(mode, count) {
    if (mode === 'access') return count === 1;
    if (mode === 'trunk') return count >= 1 && count <= maxTrunkVlans;
    return false;
  }
  for (const op of ops) {
    if (op.op === 'attach') {
      const uniq = [...new Set(op.vlans || [])];
      if (ports.has(op.portId) || !validModeCount(op.mode, uniq.length) || uniq.some(v => !vlans.has(v) || vlans.get(v).ports.size + 1 > vlans.get(v).cap)) {
        out.push({ ok: false }); continue;
      }
      ports.set(op.portId, { mode: op.mode, vlans: new Set(uniq) });
      for (const v of uniq) vlans.get(v).ports.add(op.portId);
      out.push({ ok: true });
    } else if (op.op === 'detach') {
      const p = ports.get(op.portId);
      if (!p) { out.push({ ok: false }); continue; }
      for (const v of p.vlans) vlans.get(v).ports.delete(op.portId);
      ports.delete(op.portId); out.push({ ok: true });
    } else if (op.op === 'setVlanCap') {
      const vl = vlans.get(Number(op.vlanId)); if (vl) vl.cap = op.cap; out.push({ ok: true });
    } else if (op.op === 'reconfigure') {
      const p = ports.get(op.portId), uniq = [...new Set(op.vlans || [])];
      if (!p || !validModeCount(op.mode, uniq.length)) { out.push({ ok: false, addedVlans: [], removedVlans: [] }); continue; }
      // Band-aid: checks post-size > cap on ALL target vlans including ones p ALREADY belongs to (fails retaining a soft-capped VLAN when adding/dropping another VLAN!)
      const ok = uniq.every(v => {
        const vl = vlans.get(v);
        if (!vl) return false;
        const postSize = vl.ports.has(op.portId) ? vl.ports.size : vl.ports.size + 1;
        return postSize <= vl.cap;
      });
      if (!ok) { out.push({ ok: false, addedVlans: [], removedVlans: [] }); continue; }
      const oldSet = new Set(p.vlans);
      for (const v of oldSet) vlans.get(v).ports.delete(op.portId);
      p.vlans = new Set(uniq); p.mode = op.mode;
      for (const v of uniq) vlans.get(v).ports.add(op.portId);
      out.push({
        ok: true,
        addedVlans: uniq.filter(v => !oldSet.has(v)).sort((a, b) => a - b),
        removedVlans: [...oldSet].filter(v => !p.vlans.has(v)).sort((a, b) => a - b),
      });
    } else if (op.op === 'vlanPorts') {
      const vl = vlans.get(Number(op.vlanId)); out.push({ ports: vl ? [...vl.ports].sort() : [] });
    }
  }
  return out;
}`,
    oracleCode: `function runSwitchFabric(maxTrunkVlans, vlanCaps, ops) {
  const vlans = new Map();
  for (const [v, cap] of Object.entries(vlanCaps)) {
    vlans.set(Number(v), { cap, ports: new Set() });
  }
  const ports = new Map();
  const out = [];

  function validModeCount(mode, count) {
    if (mode === 'access') return count === 1;
    if (mode === 'trunk') return count >= 1 && count <= maxTrunkVlans;
    return false;
  }

  for (const op of ops) {
    if (op.op === 'attach') {
      const uniq = [...new Set(op.vlans || [])];
      if (ports.has(op.portId) || !validModeCount(op.mode, uniq.length)) { out.push({ ok: false }); continue; }
      if (uniq.some(v => !vlans.has(v) || vlans.get(v).ports.size + 1 > vlans.get(v).cap)) {
        out.push({ ok: false });
        continue;
      }
      ports.set(op.portId, { mode: op.mode, vlans: new Set(uniq) });
      for (const v of uniq) vlans.get(v).ports.add(op.portId);
      out.push({ ok: true });
    } else if (op.op === 'detach') {
      const p = ports.get(op.portId);
      if (!p) { out.push({ ok: false }); continue; }
      for (const v of p.vlans) vlans.get(v).ports.delete(op.portId);
      ports.delete(op.portId);
      out.push({ ok: true });
    } else if (op.op === 'setVlanCap') {
      const vl = vlans.get(Number(op.vlanId));
      if (vl) vl.cap = op.cap;
      out.push({ ok: true });
    } else if (op.op === 'reconfigure') {
      const p = ports.get(op.portId);
      const uniq = [...new Set(op.vlans || [])];
      if (!p || !validModeCount(op.mode, uniq.length)) {
        out.push({ ok: false, addedVlans: [], removedVlans: [] });
        continue;
      }
      const canApply = uniq.every(v => {
        const vl = vlans.get(v);
        if (!vl) return false;
        if (vl.ports.has(op.portId)) return true;
        return vl.ports.size + 1 <= vl.cap;
      });
      if (!canApply) {
        out.push({ ok: false, addedVlans: [], removedVlans: [] });
        continue;
      }
      const oldSet = new Set(p.vlans);
      for (const v of oldSet) vlans.get(v).ports.delete(op.portId);
      p.vlans = new Set(uniq);
      p.mode = op.mode;
      for (const v of uniq) vlans.get(v).ports.add(op.portId);
      const added = uniq.filter(v => !oldSet.has(v)).sort((a, b) => a - b);
      const removed = [...oldSet].filter(v => !p.vlans.has(v)).sort((a, b) => a - b);
      out.push({ ok: true, addedVlans: added, removedVlans: removed });
    } else if (op.op === 'vlanPorts') {
      const vl = vlans.get(Number(op.vlanId));
      out.push({ ports: vl ? [...vl.ports].sort() : [] });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
maxTrunkVlans = 4, vlanCaps = { 10: 5, 20: 1 }
Operations:
  1. attach({ portId: "eth1", mode: "access", vlans: [10] })
  2. attach({ portId: "eth2", mode: "access", vlans: [20] })  // VLAN 20 is now 1/1 full!
  3. reconfigure({ portId: "eth1", mode: "trunk", vlans: [10, 20] })
  4. vlanPorts({ vlanId: 10 })
Observed step 3-4: crashed / stripped "eth1" from VLAN 10 when VLAN 20 failed!
Expected step 3-4: [{ ok: false, addedVlans: [], removedVlans: [] }, { ports: ["eth1"] }]`,
    visibleSmokeSummary: [
      'Smoke 1 (Valid access->trunk upgrade adds new VLANs): eth1[10] -> trunk[10,30] => addedVlans:[30], removedVlans:[].',
      'Smoke 2 (Access mode rejects >1 unique VLAN): attach access [10,30] -> ok:false.',
      'Smoke 3 (setVlanCap blocks new port attachment above lowered cap): setVlanCap(10, 0) blocks attach.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_failed_reconfigure_rolls_back_cleanly',
        kind: 'bug',
        check: fn => {
          const res = fn(4, { 10: 5, 20: 1 }, [
            { op: 'attach', portId: 'eth1', mode: 'access', vlans: [10] },
            { op: 'attach', portId: 'eth2', mode: 'access', vlans: [20] },
            { op: 'reconfigure', portId: 'eth1', mode: 'trunk', vlans: [10, 20] },
            { op: 'vlanPorts', vlanId: 10 },
          ]);
          return res[2].ok === false && JSON.stringify(res[3].ports) === '["eth1"]';
        },
      },
      {
        name: 'smoke1_access_to_trunk',
        kind: 'smoke',
        check: fn => {
          const res = fn(4, { 10: 5, 30: 5 }, [
            { op: 'attach', portId: 'eth1', mode: 'access', vlans: [10] },
            { op: 'reconfigure', portId: 'eth1', mode: 'trunk', vlans: [10, 30] },
          ]);
          return res[1].ok === true && JSON.stringify(res[1].addedVlans) === '[30]';
        },
      },
      {
        name: 'smoke2_access_rejects_multi',
        kind: 'smoke',
        check: fn => {
          const res = fn(4, { 10: 5, 30: 5 }, [{ op: 'attach', portId: 'eth1', mode: 'access', vlans: [10, 30] }]);
          return res[0].ok === false;
        },
      },
      {
        name: 'smoke3_cap_blocks_attach',
        kind: 'smoke',
        check: fn => {
          const res = fn(4, { 10: 5 }, [
            { op: 'setVlanCap', vlanId: 10, cap: 0 },
            { op: 'attach', portId: 'eth1', mode: 'access', vlans: [10] },
          ]);
          return res[1].ok === false;
        },
      },
      {
        name: 'hidden1_retaining_soft_capped_vlan_while_adding_open_vlan_or_dropping_to_access',
        kind: 'hidden',
        check: fn => {
          // eth1 and eth2 are both on VLAN 10 (size=2), then setVlanCap(10, 1) (soft-capped: 2 > 1).
          // Reconfiguring eth1 from access[10] to trunk[10, 30] keeps VLAN 10 at size 2 (did NOT increase!) and grows VLAN 30 to 1 <= 5 -> MUST SUCCEED!
          const res = fn(4, { 10: 5, 30: 5 }, [
            { op: 'attach', portId: 'eth1', mode: 'access', vlans: [10] },
            { op: 'attach', portId: 'eth2', mode: 'access', vlans: [10] },
            { op: 'setVlanCap', vlanId: 10, cap: 1 },
            { op: 'reconfigure', portId: 'eth1', mode: 'trunk', vlans: [10, 30] },
            { op: 'vlanPorts', vlanId: 30 },
          ]);
          return res[3].ok === true && JSON.stringify(res[4].ports) === '["eth1"]';
        },
      },
    ],
  },

  // 9. Layered config inheritance cascade with atomic patch & cross-service validation
  {
    id: 'config-cascade-patch',
    fnName: 'runConfigCascade',
    contract: [
      '`runConfigCascade(services, initialGlobal, ops)` manages hierarchical configuration (`global` -> `env` -> `service`) for `services` (`Array<{ id, env }>`), returning one result per operation.',
      'Resolution & Validation Invariants: A service\'s effective config merges `global`, then its `env` overrides, then its `service` overrides (`null` in a patch deletes that override key at that layer, falling back to parent layer!). At the end of every operation, EVERY registered service\'s effective config must satisfy: `minWorkers >= 1`, `minWorkers <= maxWorkers`, and `retryTimeoutMs < requestDeadlineMs`. Any `patch` that violates an invariant on ANY registered service (or touches a frozen key at that scope) must return `{ ok: false }` and leave all layers completely unchanged.',
      'Operations: `freezeKey({ scope: "global" | "env" | "service", target: string | null, key }) -> { ok: true }`, `patch({ scope, target, changes: Record<string, number | null> }) -> { ok }`, `effective({ serviceId }) -> Record<string, number>`.',
    ].join('\n'),
    buggyCode: `function runConfigCascade(services, initialGlobal, ops) {
  const globalLayer = new Map(Object.entries(initialGlobal));
  const envLayers = new Map();
  const svcLayers = new Map();
  const svcMeta = new Map();
  const frozen = new Set();
  for (const s of services) {
    svcMeta.set(s.id, s.env);
    if (!envLayers.has(s.env)) envLayers.set(s.env, new Map());
    svcLayers.set(s.id, new Map());
  }
  const out = [];

  function getLayer(scope, target) {
    if (scope === 'global') return globalLayer;
    if (scope === 'env') return envLayers.get(target);
    if (scope === 'service') return svcLayers.get(target);
    return null;
  }

  function resolveService(svcId) {
    const env = svcMeta.get(svcId);
    const merged = {};
    for (const [k, v] of globalLayer.entries()) merged[k] = v;
    for (const [k, v] of (envLayers.get(env) || new Map()).entries()) merged[k] = v;
    for (const [k, v] of (svcLayers.get(svcId) || new Map()).entries()) merged[k] = v;
    return merged;
  }

  function isValidConfig(cfg) {
    return cfg.minWorkers >= 1 &&
      cfg.minWorkers <= cfg.maxWorkers &&
      cfg.retryTimeoutMs < cfg.requestDeadlineMs;
  }

  for (const op of ops) {
    if (op.op === 'freezeKey') {
      frozen.add(\`\${op.scope}:\${op.target ?? '*'}:\${op.key}\`);
      out.push({ ok: true });
    } else if (op.op === 'patch') {
      const layer = getLayer(op.scope, op.target);
      if (!layer) { out.push({ ok: false }); continue; }
      if (Object.keys(op.changes).some(k => frozen.has(\`\${op.scope}:\${op.target ?? '*'}:\${k}\`))) {
        out.push({ ok: false });
        continue;
      }
      let ok = true;
      for (const [k, v] of Object.entries(op.changes)) {
        const had = layer.has(k), prev = layer.get(k);
        if (v === null) layer.delete(k);
        else layer.set(k, v);
        if (op.scope === 'service' && !isValidConfig(resolveService(op.target))) {
          if (had) layer.set(k, prev);
          else layer.delete(k);
          ok = false;
          break;
        }
      }
      out.push({ ok });
    } else if (op.op === 'effective') {
      out.push(resolveService(op.serviceId));
    }
  }
  return out;
}`,
    decoyCode: `function runConfigCascade(services, initialGlobal, ops) {
  const globalLayer = new Map(Object.entries(initialGlobal));
  const envLayers = new Map(), svcLayers = new Map(), svcMeta = new Map(), frozen = new Set();
  for (const s of services) {
    svcMeta.set(s.id, s.env);
    if (!envLayers.has(s.env)) envLayers.set(s.env, new Map());
    svcLayers.set(s.id, new Map());
  }
  const out = [];
  function getLayer(scope, target) {
    if (scope === 'global') return globalLayer;
    if (scope === 'env') return envLayers.get(target);
    if (scope === 'service') return svcLayers.get(target);
    return null;
  }
  function resolveService(svcId) {
    const env = svcMeta.get(svcId), merged = {};
    for (const [k, v] of globalLayer.entries()) merged[k] = v;
    for (const [k, v] of (envLayers.get(env) || new Map()).entries()) merged[k] = v;
    for (const [k, v] of (svcLayers.get(svcId) || new Map()).entries()) merged[k] = v;
    return merged;
  }
  function isValidConfig(cfg) {
    return cfg.minWorkers >= 1 && cfg.minWorkers <= cfg.maxWorkers && cfg.retryTimeoutMs < cfg.requestDeadlineMs;
  }
  for (const op of ops) {
    if (op.op === 'freezeKey') {
      frozen.add(\`\${op.scope}:\${op.target ?? '*'}:\${op.key}\`);
      out.push({ ok: true });
    } else if (op.op === 'patch') {
      const layer = getLayer(op.scope, op.target);
      if (!layer) { out.push({ ok: false }); continue; }
      if (Object.keys(op.changes).some(k => frozen.has(\`\${op.scope}:\${op.target ?? '*'}:\${k}\`))) {
        out.push({ ok: false }); continue;
      }
      const backup = new Map(layer);
      for (const [k, v] of Object.entries(op.changes)) {
        if (v === null) layer.delete(k); else layer.set(k, v);
      }
      // Band-aid: validates ONLY op.target when scope==='service' (forgets that patching global or env can break child services with conflicting local overrides!)
      let ok = true;
      if (op.scope === 'service') ok = isValidConfig(resolveService(op.target));
      else if (op.scope === 'global') ok = isValidConfig(Object.fromEntries(globalLayer));
      if (!ok) {
        layer.clear(); for (const [k, v] of backup) layer.set(k, v);
      }
      out.push({ ok });
    } else if (op.op === 'effective') {
      out.push(resolveService(op.serviceId));
    }
  }
  return out;
}`,
    oracleCode: `function runConfigCascade(services, initialGlobal, ops) {
  const globalLayer = new Map(Object.entries(initialGlobal));
  const envLayers = new Map();
  const svcLayers = new Map();
  const svcMeta = new Map();
  const frozen = new Set();
  for (const s of services) {
    svcMeta.set(s.id, s.env);
    if (!envLayers.has(s.env)) envLayers.set(s.env, new Map());
    svcLayers.set(s.id, new Map());
  }
  const out = [];

  function getLayer(scope, target) {
    if (scope === 'global') return globalLayer;
    if (scope === 'env') return envLayers.get(target);
    if (scope === 'service') return svcLayers.get(target);
    return null;
  }

  function resolveService(svcId) {
    const env = svcMeta.get(svcId);
    const merged = {};
    for (const [k, v] of globalLayer.entries()) merged[k] = v;
    for (const [k, v] of (envLayers.get(env) || new Map()).entries()) merged[k] = v;
    for (const [k, v] of (svcLayers.get(svcId) || new Map()).entries()) merged[k] = v;
    return merged;
  }

  function isValidConfig(cfg) {
    return (
      typeof cfg.minWorkers === 'number' &&
      typeof cfg.maxWorkers === 'number' &&
      typeof cfg.retryTimeoutMs === 'number' &&
      typeof cfg.requestDeadlineMs === 'number' &&
      cfg.minWorkers >= 1 &&
      cfg.minWorkers <= cfg.maxWorkers &&
      cfg.retryTimeoutMs < cfg.requestDeadlineMs
    );
  }

  function allServicesValid() {
    for (const svcId of svcMeta.keys()) {
      if (!isValidConfig(resolveService(svcId))) return false;
    }
    return true;
  }

  for (const op of ops) {
    if (op.op === 'freezeKey') {
      frozen.add(\`\${op.scope}:\${op.target ?? '*'}:\${op.key}\`);
      out.push({ ok: true });
    } else if (op.op === 'patch') {
      const layer = getLayer(op.scope, op.target);
      if (!layer) { out.push({ ok: false }); continue; }
      const keys = Object.keys(op.changes || {});
      if (keys.some(k => frozen.has(\`\${op.scope}:\${op.target ?? '*'}:\${k}\`))) {
        out.push({ ok: false });
        continue;
      }
      const backup = new Map(layer);
      for (const [k, v] of Object.entries(op.changes || {})) {
        if (v === null) layer.delete(k);
        else layer.set(k, v);
      }
      if (!allServicesValid()) {
        layer.clear();
        for (const [k, v] of backup.entries()) layer.set(k, v);
        out.push({ ok: false });
        continue;
      }
      out.push({ ok: true });
    } else if (op.op === 'effective') {
      out.push(resolveService(op.serviceId));
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
services = [{ id: "pay", env: "prod" }]
initialGlobal = { minWorkers: 2, maxWorkers: 10, retryTimeoutMs: 100, requestDeadlineMs: 500 }
Operation: patch({ scope: "service", target: "pay", changes: { minWorkers: 20, maxWorkers: 40 } })
Observed: { ok: false } and effective("pay") stayed at { minWorkers: 2, maxWorkers: 10, retryTimeoutMs: 100, requestDeadlineMs: 500 }!
Expected: { ok: true } and effective("pay") === { minWorkers: 20, maxWorkers: 40, retryTimeoutMs: 100, requestDeadlineMs: 500 }`,
    visibleSmokeSummary: [
      'Smoke 1 (Invalid single-key service patch rejected cleanly): minWorkers:50 > maxWorkers:10 -> ok:false, state unchanged.',
      'Smoke 2 (Null override falls back to parent layer): patch service minWorkers:null restores env/global value.',
      'Smoke 3 (Frozen key blocks patch): freezeKey(service, pay, maxWorkers) blocks modifying maxWorkers.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_coordinated_multikey_patch_validated_atomically',
        kind: 'bug',
        check: fn => {
          const base = { minWorkers: 2, maxWorkers: 10, retryTimeoutMs: 100, requestDeadlineMs: 500 };
          const res = fn([{ id: 'pay', env: 'prod' }], base, [
            { op: 'patch', scope: 'service', target: 'pay', changes: { minWorkers: 20, maxWorkers: 40 } },
            { op: 'effective', serviceId: 'pay' },
          ]);
          return res[0].ok === true && res[1].minWorkers === 20 && res[1].maxWorkers === 40;
        },
      },
      {
        name: 'smoke1_invalid_patch_rolled_back',
        kind: 'smoke',
        check: fn => {
          const base = { minWorkers: 2, maxWorkers: 10, retryTimeoutMs: 100, requestDeadlineMs: 500 };
          const res = fn([{ id: 'pay', env: 'prod' }], base, [
            { op: 'patch', scope: 'service', target: 'pay', changes: { minWorkers: 50 } },
            { op: 'effective', serviceId: 'pay' },
          ]);
          return res[0].ok === false && res[1].minWorkers === 2;
        },
      },
      {
        name: 'smoke2_null_deletes_override',
        kind: 'smoke',
        check: fn => {
          const base = { minWorkers: 2, maxWorkers: 10, retryTimeoutMs: 100, requestDeadlineMs: 500 };
          const res = fn([{ id: 'pay', env: 'prod' }], base, [
            { op: 'patch', scope: 'service', target: 'pay', changes: { minWorkers: 6 } },
            { op: 'patch', scope: 'service', target: 'pay', changes: { minWorkers: null } },
            { op: 'effective', serviceId: 'pay' },
          ]);
          return res[2].minWorkers === 2;
        },
      },
      {
        name: 'smoke3_frozen_key',
        kind: 'smoke',
        check: fn => {
          const base = { minWorkers: 2, maxWorkers: 10, retryTimeoutMs: 100, requestDeadlineMs: 500 };
          const res = fn([{ id: 'pay', env: 'prod' }], base, [
            { op: 'freezeKey', scope: 'service', target: 'pay', key: 'maxWorkers' },
            { op: 'patch', scope: 'service', target: 'pay', changes: { minWorkers: 3, maxWorkers: 20 } },
            { op: 'effective', serviceId: 'pay' },
          ]);
          return res[1].ok === false && res[2].minWorkers === 2;
        },
      },
      {
        name: 'hidden1_env_or_global_patch_breaking_inheriting_child_service_override_aborts_atomically',
        kind: 'hidden',
        check: fn => {
          // Service "pay" overrides minWorkers=8 (inheriting maxWorkers=10 from global).
          // Patching env "prod" maxWorkers=6 (or global requestDeadlineMs=80 <= retryTimeoutMs=100) breaks "pay"'s effective config -> MUST ABORT atomically!
          // Deleting global key with null (making maxWorkers undefined) MUST ALSO ABORT!
          const base = { minWorkers: 2, maxWorkers: 10, retryTimeoutMs: 100, requestDeadlineMs: 500 };
          const res = fn([{ id: 'pay', env: 'prod' }, { id: 'web', env: 'prod' }], base, [
            { op: 'patch', scope: 'service', target: 'pay', changes: { minWorkers: 8 } },
            { op: 'patch', scope: 'env', target: 'prod', changes: { maxWorkers: 6 } },
            { op: 'patch', scope: 'global', target: null, changes: { maxWorkers: null } },
            { op: 'effective', serviceId: 'web' },
          ]);
          return res[0].ok === true && res[1].ok === false && res[2].ok === false && res[3].maxWorkers === 10;
        },
      },
    ],
  },

  // 10. Weighted circuit-breaker load-balancer pool rebalance
  {
    id: 'breaker-pool-rebalance',
    fnName: 'runEndpointPool',
    contract: [
      '`runEndpointPool(minZoneHealthyWeight, maxEpWeight, endpoints, ops)` manages weighted upstream endpoints across zones (`endpoints`: array of `{ id, zone, weight }`, initially `"healthy"`), returning one result per operation.',
      'Invariants: Every endpoint keeps integer `0 <= weight <= maxEpWeight`. Each zone\'s `healthyWeight` is the sum of `weight` across endpoints in that zone currently in state `"healthy"`. `trip(id)` marks an endpoint `"tripped"` (and `recover(id)` restores `"healthy"`) without rejecting even when doing so drops a zone\'s `healthyWeight` below `minZoneHealthyWeight`; administrative `rebalance({ transfers: Array<{ fromId, toId, delta }> })` applies all transfers in the batch atomically if every endpoint stays within `[0, maxEpWeight]` and no zone\'s `healthyWeight` is reduced to a value below `minZoneHealthyWeight`.',
      'Operations: `trip({ id }) -> { ok }`, `recover({ id }) -> { ok }`, `rebalance({ transfers }) -> { ok }`, `zoneStats({ zone }) -> { healthyWeight, totalWeight }`.',
    ].join('\n'),
    buggyCode: `function runEndpointPool(minZoneHealthyWeight, maxEpWeight, endpoints, ops) {
  const eps = new Map();
  for (const e of endpoints) {
    eps.set(e.id, { id: e.id, zone: e.zone, weight: e.weight, healthy: true });
  }
  const out = [];

  function zoneHealthy(zone) {
    let sum = 0;
    for (const e of eps.values()) {
      if (e.zone === zone && e.healthy) sum += e.weight;
    }
    return sum;
  }

  function zoneTotal(zone) {
    let sum = 0;
    for (const e of eps.values()) {
      if (e.zone === zone) sum += e.weight;
    }
    return sum;
  }

  for (const op of ops) {
    if (op.op === 'trip') {
      const e = eps.get(op.id);
      if (!e) { out.push({ ok: false }); continue; }
      e.healthy = false;
      out.push({ ok: true });
    } else if (op.op === 'recover') {
      const e = eps.get(op.id);
      if (!e) { out.push({ ok: false }); continue; }
      e.healthy = true;
      out.push({ ok: true });
    } else if (op.op === 'rebalance') {
      let ok = true;
      for (const t of op.transfers) {
        const src = eps.get(t.fromId), dst = eps.get(t.toId);
        if (!src || !dst || t.delta <= 0 || src.weight - t.delta < 0 || dst.weight + t.delta > maxEpWeight) {
          ok = false; break;
        }
        if (src.healthy && zoneHealthy(src.zone) - t.delta < minZoneHealthyWeight) {
          ok = false; break;
        }
      }
      if (!ok) { out.push({ ok: false }); continue; }
      for (const t of op.transfers) {
        eps.get(t.fromId).weight -= t.delta;
        eps.get(t.toId).weight += t.delta;
      }
      out.push({ ok: true });
    } else if (op.op === 'zoneStats') {
      out.push({ healthyWeight: zoneHealthy(op.zone), totalWeight: zoneTotal(op.zone) });
    }
  }
  return out;
}`,
    decoyCode: `function runEndpointPool(minZoneHealthyWeight, maxEpWeight, endpoints, ops) {
  const eps = new Map();
  for (const e of endpoints) eps.set(e.id, { id: e.id, zone: e.zone, weight: e.weight, healthy: true });
  const out = [];
  function zoneHealthy(zone) { let s = 0; for (const e of eps.values()) if (e.zone === zone && e.healthy) s += e.weight; return s; }
  function zoneTotal(zone) { let s = 0; for (const e of eps.values()) if (e.zone === zone) s += e.weight; return s; }
  for (const op of ops) {
    if (op.op === 'trip') {
      const e = eps.get(op.id); if (!e) { out.push({ ok: false }); continue; } e.healthy = false; out.push({ ok: true });
    } else if (op.op === 'recover') {
      const e = eps.get(op.id); if (!e) { out.push({ ok: false }); continue; } e.healthy = true; out.push({ ok: true });
    } else if (op.op === 'rebalance') {
      // Band-aid: skips minZoneHealthyWeight whenever src.zone === dst.zone (allows shifting weight from healthy ep to TRIPPED ep in same zone!) and validates transfers one-by-one instead of cumulative batch!
      let ok = true;
      for (const t of op.transfers) {
        const src = eps.get(t.fromId), dst = eps.get(t.toId);
        if (!src || !dst || t.delta <= 0 || src.weight - t.delta < 0 || dst.weight + t.delta > maxEpWeight) { ok = false; break; }
        if (src.zone !== dst.zone && src.healthy && zoneHealthy(src.zone) - t.delta < minZoneHealthyWeight) { ok = false; break; }
      }
      if (!ok) { out.push({ ok: false }); continue; }
      for (const t of op.transfers) { eps.get(t.fromId).weight -= t.delta; eps.get(t.toId).weight += t.delta; }
      out.push({ ok: true });
    } else if (op.op === 'zoneStats') {
      out.push({ healthyWeight: zoneHealthy(op.zone), totalWeight: zoneTotal(op.zone) });
    }
  }
  return out;
}`,
    oracleCode: `function runEndpointPool(minZoneHealthyWeight, maxEpWeight, endpoints, ops) {
  const eps = new Map();
  for (const e of endpoints) {
    eps.set(e.id, { id: e.id, zone: e.zone, weight: e.weight, healthy: true });
  }
  const out = [];

  function zoneHealthyMap(weightLookup) {
    const sums = new Map();
    for (const e of eps.values()) {
      if (!sums.has(e.zone)) sums.set(e.zone, 0);
      if (e.healthy) sums.set(e.zone, sums.get(e.zone) + weightLookup(e));
    }
    return sums;
  }

  for (const op of ops) {
    if (op.op === 'trip') {
      const e = eps.get(op.id);
      if (!e) { out.push({ ok: false }); continue; }
      e.healthy = false;
      out.push({ ok: true });
    } else if (op.op === 'recover') {
      const e = eps.get(op.id);
      if (!e) { out.push({ ok: false }); continue; }
      e.healthy = true;
      out.push({ ok: true });
    } else if (op.op === 'rebalance') {
      const nextWeights = new Map();
      for (const [id, e] of eps.entries()) nextWeights.set(id, e.weight);
      let valid = Array.isArray(op.transfers);
      if (valid) {
        for (const t of op.transfers) {
          if (!eps.has(t.fromId) || !eps.has(t.toId) || !(t.delta > 0)) {
            valid = false;
            break;
          }
          nextWeights.set(t.fromId, nextWeights.get(t.fromId) - t.delta);
          nextWeights.set(t.toId, nextWeights.get(t.toId) + t.delta);
        }
      }
      if (valid) {
        for (const w of nextWeights.values()) {
          if (w < 0 || w > maxEpWeight) { valid = false; break; }
        }
      }
      if (valid) {
        const beforeZ = zoneHealthyMap(e => e.weight);
        const afterZ = zoneHealthyMap(e => nextWeights.get(e.id));
        for (const [z, afterVal] of afterZ.entries()) {
          const beforeVal = beforeZ.get(z);
          if (afterVal < beforeVal && afterVal < minZoneHealthyWeight) {
            valid = false;
            break;
          }
        }
      }
      if (!valid) {
        out.push({ ok: false });
        continue;
      }
      for (const [id, w] of nextWeights.entries()) {
        eps.get(id).weight = w;
      }
      out.push({ ok: true });
    } else if (op.op === 'zoneStats') {
      let healthyWeight = 0, totalWeight = 0;
      for (const e of eps.values()) {
        if (e.zone === op.zone) {
          totalWeight += e.weight;
          if (e.healthy) healthyWeight += e.weight;
        }
      }
      out.push({ healthyWeight, totalWeight });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
minZoneHealthyWeight = 50, maxEpWeight = 100
Endpoints: e1(zone:"us-east", weight:30), e2(zone:"us-east", weight:20)  // both healthy, zone healthyWeight = 50
Operation: rebalance({ transfers: [{ fromId: "e1", toId: "e2", delta: 20 }] })
Observed: { ok: false } (rejected shifting weight between two healthy endpoints in "us-east" even though us-east healthyWeight stayed 50!)
Expected: { ok: true }`,
    visibleSmokeSummary: [
      'Smoke 1 (Cross-zone transfer below minZoneHealthyWeight rejected): us-east(50)->us-west(50) delta 10 -> ok:false.',
      'Smoke 2 (trip degrades zone healthyWeight, recover restores it): trip(e1) -> healthyWeight:20.',
      'Smoke 3 (Endpoint maxEpWeight respected): weight + delta > maxEpWeight -> ok:false.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_same_zone_healthy_to_healthy_rebalance_conserves_zone_health',
        kind: 'bug',
        check: fn => {
          const eps = [{ id: 'e1', zone: 'us-east', weight: 30 }, { id: 'e2', zone: 'us-east', weight: 20 }];
          const res = fn(50, 100, eps, [
            { op: 'rebalance', transfers: [{ fromId: 'e1', toId: 'e2', delta: 20 }] },
            { op: 'zoneStats', zone: 'us-east' },
          ]);
          return res[0].ok === true && res[1].healthyWeight === 50;
        },
      },
      {
        name: 'smoke1_cross_zone_drop_rejected',
        kind: 'smoke',
        check: fn => {
          const eps = [{ id: 'e1', zone: 'us-east', weight: 50 }, { id: 'w1', zone: 'us-west', weight: 50 }];
          const res = fn(50, 100, eps, [{ op: 'rebalance', transfers: [{ fromId: 'e1', toId: 'w1', delta: 10 }] }]);
          return res[0].ok === false;
        },
      },
      {
        name: 'smoke2_trip_and_recover',
        kind: 'smoke',
        check: fn => {
          const eps = [{ id: 'e1', zone: 'us-east', weight: 30 }, { id: 'e2', zone: 'us-east', weight: 20 }];
          const res = fn(50, 100, eps, [{ op: 'trip', id: 'e1' }, { op: 'zoneStats', zone: 'us-east' }]);
          return res[1].healthyWeight === 20;
        },
      },
      {
        name: 'smoke3_max_ep_weight',
        kind: 'smoke',
        check: fn => {
          const eps = [{ id: 'e1', zone: 'us-east', weight: 60 }, { id: 'e2', zone: 'us-east', weight: 60 }];
          const res = fn(50, 100, eps, [{ op: 'rebalance', transfers: [{ fromId: 'e1', toId: 'e2', delta: 50 }] }]);
          return res[0].ok === false;
        },
      },
      {
        name: 'hidden1_same_zone_healthy_to_tripped_blocked_while_tripped_to_healthy_and_coupled_cycle_allowed',
        kind: 'hidden',
        check: fn => {
          // 1) e1(healthy, 30), e2(healthy, 25), e3(tripped, 20) in us-east (healthyWeight=55 >= 50).
          //    Moving 10 from e1(healthy) -> e3(tripped) drops us-east healthyWeight from 55 to 45 < 50 -> MUST FAIL!
          // 2) After tripping e2 too (healthyWeight=30 < 50, degraded!), moving 15 from e3(tripped) -> e1(healthy) INCREASES healthyWeight 30->45 -> MUST SUCCEED!
          // 3) Coupled 2-transfer swap [{e1->w1, 20}, {w1->e1, 20}] across zones nets to 0 change -> MUST SUCCEED!
          const eps = [
            { id: 'e1', zone: 'us-east', weight: 30 },
            { id: 'e2', zone: 'us-east', weight: 25 },
            { id: 'e3', zone: 'us-east', weight: 20 },
            { id: 'w1', zone: 'us-west', weight: 60 },
          ];
          const res = fn(50, 100, eps, [
            { op: 'trip', id: 'e3' },
            { op: 'rebalance', transfers: [{ fromId: 'e1', toId: 'e3', delta: 10 }] },
            { op: 'trip', id: 'e2' },
            { op: 'rebalance', transfers: [{ fromId: 'e3', toId: 'e1', delta: 15 }] },
            { op: 'rebalance', transfers: [{ fromId: 'e1', toId: 'w1', delta: 20 }, { fromId: 'w1', toId: 'e1', delta: 20 }] },
            { op: 'zoneStats', zone: 'us-east' },
          ]);
          return res[1].ok === false && res[3].ok === true && res[4].ok === true && res[5].healthyWeight === 45;
        },
      },
    ],
  },
];
