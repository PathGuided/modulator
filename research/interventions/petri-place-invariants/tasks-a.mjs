// Multi-place fork/join workflow tasks 1-5 for petri-place-invariants.

// ---------------------------------------------------------------------------
// Task 1: warehouse-split-fulfillment
// ---------------------------------------------------------------------------
const W1_SPEC = `Contract for \`function runWarehouseFulfillment(input)\` (\`input = { caseSize, totes, commands }\`), returning \`{ responses, state }\`:
A fulfillment center receives sealed bulk cases (each sealed case holds \`caseSize\` individual units of SKUs \`'A'\` or \`'B'\`), unpacks cases to shelf units, reserves multi-line customer orders with warehouse pick-totes, processes partial picks (with damaged and shrinkage units), ships packed units, cancels unpicked remainders, and dispositions QA quarantine.

Initial counts: \`cases: { A: 0, B: 0 }\`, \`units: { available: { A: 0, B: 0 }, reserved: { A: 0, B: 0 }, packed: { A: 0, B: 0 }, shipped: { A: 0, B: 0 }, quarantined: { A: 0, B: 0 }, shrinkage: { A: 0, B: 0 }, scrapped: { A: 0, B: 0 } }\`, \`totes: { idle: input.totes, picking: 0, packing: 0, damaged: 0 }\`, \`casesReceived: { A: 0, B: 0 }\`.

Commands:
1. \`{ op: 'RECEIVE_CASES', sku, cases }\` (\`sku: 'A'|'B', cases > 0\`): adds \`cases\` to sealed \`cases[sku]\` and \`casesReceived[sku]\`. Response: \`{ ok: true }\`.
2. \`{ op: 'UNPACK_CASES', sku, cases, damagedUnits }\` (\`cases > 0\`, \`0 <= damagedUnits <= cases * caseSize\`):
   - Requires \`cases[sku] >= cases\` (else \`{ ok: false, code: 'NO_CASES' }\`).
   - Unpacks \`cases\` sealed cases of \`sku\`: \`damagedUnits\` enter \`units.quarantined[sku]\` and the remaining \`cases * caseSize - damagedUnits\` enter \`units.available[sku]\`. Response: \`{ ok: true }\`.
3. \`{ op: 'RESERVE_ORDER', orderId, lines, totesNeeded }\` (\`lines: [{ sku, qty }, ...]\`, \`qty > 0\`, \`totesNeeded >= 1\`):
   - Reject with \`'ORDER_ACTIVE'\` if \`orderId\` currently has an open order (a closed order \`orderId\` may be re-opened later under its next monotonic integer \`token = 1, 2, ...\`).
   - \`lines\` may contain multiple entries for the same \`sku\`; total required units per SKU plus \`totesNeeded\` idle totes must all be available, otherwise reject with \`{ ok: false, code: 'SHORTAGE' }\`.
   - Moves requested units to \`units.reserved[sku]\` and \`totesNeeded\` totes from \`idle -> picking\`, opening the order with \`pickingTotes = totesNeeded\`, \`packingTotes = 0\`, \`reservedRem = { A, B }\`, \`packedRem = { A, B }\` (initially 0). Response: \`{ ok: true, token }\`.
4. \`{ op: 'REPORT_PICK', orderId, token, sku, picked, damaged, short, totesToPacking }\` (\`>= 0\` integers):
   - Reject with \`'STALE_ORDER'\` unless \`orderId\` is open with matching \`token\`.
   - Requires \`picked + damaged + short > 0\`, \`picked + damaged + short <= order.reservedRem[sku]\`, AND \`totesToPacking <= order.pickingTotes\` (else \`{ ok: false, code: 'BAD_PICK' }\`).
   - Deducts \`picked + damaged + short\` from \`order.reservedRem[sku]\` and \`units.reserved[sku]\`; adds \`picked\` to \`order.packedRem[sku]\` and \`units.packed[sku]\`, \`damaged\` to \`units.quarantined[sku]\`, \`short\` to \`units.shrinkage[sku]\`; moves \`totesToPacking\` from \`order.pickingTotes -> order.packingTotes\` (and \`totes.picking -> totes.packing\`).
   - If \`order.reservedRem.A === 0 && order.reservedRem.B === 0 && order.packedRem.A === 0 && order.packedRem.B === 0\`, automatically return any remaining \`order.pickingTotes\` and \`order.packingTotes\` to \`totes.idle\` and close the order! Response: \`{ ok: true }\`.
5. \`{ op: 'SHIP_PACKED', orderId, token, brokenPackingTotes }\` (\`brokenPackingTotes >= 0\`):
   - Reject with \`'STALE_ORDER'\` unless \`orderId\` is open with matching \`token\`.
   - Requires \`brokenPackingTotes <= order.packingTotes\` AND \`(order.packedRem.A + order.packedRem.B > 0)\` (else \`{ ok: false, code: 'NOTHING_TO_SHIP' }\`).
   - Ships all current \`order.packedRem\` units (\`units.packed[sku] -> units.shipped[sku]\`, zeroing \`order.packedRem\`), moves \`brokenPackingTotes\` from \`totes.packing -> totes.damaged\` and remaining \`order.packingTotes - brokenPackingTotes\` from \`totes.packing -> totes.idle\` (zeroing \`order.packingTotes\`). If \`order.reservedRem.A === 0 && order.reservedRem.B === 0\`, return any remaining \`order.pickingTotes\` from \`totes.picking -> totes.idle\` and close the order. Response: \`{ ok: true }\`.
6. \`{ op: 'CANCEL_UNPICKED', orderId, token }\`:
   - Reject with \`'STALE_ORDER'\` unless \`orderId\` is open with matching \`token\`.
   - Returns all remaining unpicked \`order.reservedRem[sku]\` back to \`units.available[sku]\` and returns all \`order.pickingTotes\` from \`totes.picking -> totes.idle\`. (Any units already in \`order.packedRem\` and \`order.packingTotes\` remain open for \`SHIP_PACKED\`; if \`order.packedRem.A === 0 && order.packedRem.B === 0\`, also return \`order.packingTotes\` to \`totes.idle\` and close the order!) Response: \`{ ok: true }\`.
7. \`{ op: 'QA_DISPOSITION', sku, restock, scrap }\` (\`>= 0\`, \`restock + scrap > 0\`):
   - Requires \`units.quarantined[sku] >= restock + scrap\` (else \`{ ok: false, code: 'NO_QUARANTINE' }\`); moves \`restock -> units.available[sku]\` and \`scrap -> units.scrapped[sku]\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ cases, units, totes, casesReceived }\`.`;

const W1_ORACLE = `function runWarehouseFulfillment(input) {
  const cs = input.caseSize;
  const cases = { A: 0, B: 0 };
  const casesReceived = { A: 0, B: 0 };
  const units = {
    available: { A: 0, B: 0 },
    reserved: { A: 0, B: 0 },
    packed: { A: 0, B: 0 },
    shipped: { A: 0, B: 0 },
    quarantined: { A: 0, B: 0 },
    shrinkage: { A: 0, B: 0 },
    scrapped: { A: 0, B: 0 },
  };
  const totes = { idle: input.totes, picking: 0, packing: 0, damaged: 0 };
  const orders = new Map();
  const responses = [];

  function maybeCloseOrder(ord) {
    if (ord.res.A === 0 && ord.res.B === 0 && ord.pack.A === 0 && ord.pack.B === 0) {
      totes.picking -= ord.pickingTotes;
      totes.packing -= ord.packingTotes;
      totes.idle += ord.pickingTotes + ord.packingTotes;
      ord.pickingTotes = 0;
      ord.packingTotes = 0;
      ord.open = false;
    }
  }

  for (const cmd of input.commands) {
    if (cmd.op === 'RECEIVE_CASES') {
      cases[cmd.sku] += cmd.cases;
      casesReceived[cmd.sku] += cmd.cases;
      responses.push({ ok: true });
    } else if (cmd.op === 'UNPACK_CASES') {
      if (cases[cmd.sku] < cmd.cases) { responses.push({ ok: false, code: 'NO_CASES' }); continue; }
      const totalU = cmd.cases * cs;
      cases[cmd.sku] -= cmd.cases;
      units.quarantined[cmd.sku] += cmd.damagedUnits;
      units.available[cmd.sku] += (totalU - cmd.damagedUnits);
      responses.push({ ok: true });
    } else if (cmd.op === 'RESERVE_ORDER') {
      const prev = orders.get(cmd.orderId);
      if (prev && prev.open) { responses.push({ ok: false, code: 'ORDER_ACTIVE' }); continue; }
      const need = { A: 0, B: 0 };
      for (const l of (cmd.lines || [])) need[l.sku] += l.qty;
      if (totes.idle < cmd.totesNeeded || units.available.A < need.A || units.available.B < need.B) {
        responses.push({ ok: false, code: 'SHORTAGE' });
        continue;
      }
      const token = (prev ? prev.token : 0) + 1;
      units.available.A -= need.A; units.reserved.A += need.A;
      units.available.B -= need.B; units.reserved.B += need.B;
      totes.idle -= cmd.totesNeeded; totes.picking += cmd.totesNeeded;
      orders.set(cmd.orderId, {
        token,
        open: true,
        res: { ...need },
        pack: { A: 0, B: 0 },
        pickingTotes: cmd.totesNeeded,
        packingTotes: 0,
      });
      responses.push({ ok: true, token });
    } else if (cmd.op === 'REPORT_PICK') {
      const ord = orders.get(cmd.orderId);
      if (!ord || !ord.open || ord.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_ORDER' }); continue; }
      const tot = cmd.picked + cmd.damaged + cmd.short;
      if (tot <= 0 || tot > ord.res[cmd.sku] || cmd.totesToPacking > ord.pickingTotes) {
        responses.push({ ok: false, code: 'BAD_PICK' });
        continue;
      }
      ord.res[cmd.sku] -= tot;
      units.reserved[cmd.sku] -= tot;
      ord.pack[cmd.sku] += cmd.picked;
      units.packed[cmd.sku] += cmd.picked;
      units.quarantined[cmd.sku] += cmd.damaged;
      units.shrinkage[cmd.sku] += cmd.short;
      ord.pickingTotes -= cmd.totesToPacking;
      ord.packingTotes += cmd.totesToPacking;
      totes.picking -= cmd.totesToPacking;
      totes.packing += cmd.totesToPacking;
      maybeCloseOrder(ord);
      responses.push({ ok: true });
    } else if (cmd.op === 'SHIP_PACKED') {
      const ord = orders.get(cmd.orderId);
      if (!ord || !ord.open || ord.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_ORDER' }); continue; }
      if (cmd.brokenPackingTotes > ord.packingTotes || (ord.pack.A + ord.pack.B === 0)) {
        responses.push({ ok: false, code: 'NOTHING_TO_SHIP' });
        continue;
      }
      for (const s of ['A', 'B']) {
        units.packed[s] -= ord.pack[s];
        units.shipped[s] += ord.pack[s];
        ord.pack[s] = 0;
      }
      const okTotes = ord.packingTotes - cmd.brokenPackingTotes;
      totes.packing -= ord.packingTotes;
      totes.damaged += cmd.brokenPackingTotes;
      totes.idle += okTotes;
      ord.packingTotes = 0;
      maybeCloseOrder(ord);
      responses.push({ ok: true });
    } else if (cmd.op === 'CANCEL_UNPICKED') {
      const ord = orders.get(cmd.orderId);
      if (!ord || !ord.open || ord.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_ORDER' }); continue; }
      for (const s of ['A', 'B']) {
        units.reserved[s] -= ord.res[s];
        units.available[s] += ord.res[s];
        ord.res[s] = 0;
      }
      totes.picking -= ord.pickingTotes;
      totes.idle += ord.pickingTotes;
      ord.pickingTotes = 0;
      maybeCloseOrder(ord);
      responses.push({ ok: true });
    } else if (cmd.op === 'QA_DISPOSITION') {
      const tot = cmd.restock + cmd.scrap;
      if (tot <= 0 || units.quarantined[cmd.sku] < tot) { responses.push({ ok: false, code: 'NO_QUARANTINE' }); continue; }
      units.quarantined[cmd.sku] -= tot;
      units.available[cmd.sku] += cmd.restock;
      units.scrapped[cmd.sku] += cmd.scrap;
      responses.push({ ok: true });
    }
  }
  return { responses, state: { cases, units, totes, casesReceived } };
}`;

function checkW1PInv(s, exp, inp) {
  try {
    for (const k of ['A', 'B']) {
      const u = s.units;
      const lhs = s.cases[k] * inp.caseSize + u.available[k] + u.reserved[k] + u.packed[k] + u.shipped[k] + u.quarantined[k] + u.shrinkage[k] + u.scrapped[k];
      if (lhs !== s.casesReceived[k] * inp.caseSize) return false;
    }
    return (s.totes.idle + s.totes.picking + s.totes.packing + s.totes.damaged) === inp.totes;
  } catch { return false; }
}

function genW1(rng) {
  const cmds = [
    { op: 'RECEIVE_CASES', sku: 'A', cases: 4 },
    { op: 'RECEIVE_CASES', sku: 'B', cases: 4 },
    { op: 'UNPACK_CASES', sku: 'A', cases: 3, damagedUnits: 2 },
    { op: 'UNPACK_CASES', sku: 'B', cases: 3, damagedUnits: 1 },
  ];
  const skus = ['A', 'B'];
  for (let i = 0; i < 22; i++) {
    const pick = Math.floor(rng() * 7);
    const oid = 'o' + Math.floor(rng() * 3);
    const tok = 1 + Math.floor(rng() * 3);
    const sku = skus[Math.floor(rng() * 2)];
    if (pick === 0) {
      cmds.push({
        op: 'RESERVE_ORDER',
        orderId: oid,
        lines: [{ sku: 'A', qty: 2 + Math.floor(rng() * 5) }, { sku: 'A', qty: 1 + Math.floor(rng() * 4) }, { sku: 'B', qty: 2 + Math.floor(rng() * 5) }],
        totesNeeded: 1 + Math.floor(rng() * 2),
      });
    } else if (pick === 1) {
      cmds.push({ op: 'REPORT_PICK', orderId: oid, token: tok, sku, picked: 1 + Math.floor(rng() * 2), damaged: rng() < 0.4 ? 1 : 0, short: rng() < 0.3 ? 1 : 0, totesToPacking: rng() < 0.6 ? 1 : 0 });
    } else if (pick === 2) {
      cmds.push({ op: 'SHIP_PACKED', orderId: oid, token: tok, brokenPackingTotes: rng() < 0.3 ? 1 : 0 });
    } else if (pick === 3) {
      cmds.push({ op: 'CANCEL_UNPICKED', orderId: oid, token: tok });
    } else if (pick === 4) {
      cmds.push({ op: 'QA_DISPOSITION', sku, restock: 1, scrap: rng() < 0.5 ? 1 : 0 });
    } else if (pick === 5) {
      cmds.push({ op: 'UNPACK_CASES', sku, cases: 1, damagedUnits: 1 });
    } else {
      cmds.push({ op: 'RECEIVE_CASES', sku, cases: 2 });
    }
  }
  return { caseSize: 6, totes: 4, commands: cmds };
}

// ---------------------------------------------------------------------------
// Task 2: gpu-cluster-gang-scheduler
// ---------------------------------------------------------------------------
const W2_SPEC = `Contract for \`function runClusterScheduler(input)\` (\`input = { cluster: { gpus, nvme, ips }, commands }\`), returning \`{ responses, state }\`:
A GPU cluster gang-schedules multi-replica distributed training jobs across 3 conserved hardware pools:
- \`gpus: { free, allocated, draining, cordoned }\` (initially \`free = cluster.gpus\`)
- \`nvme: { free, attached, wiping, failed }\` (initially \`free = cluster.nvme\`)
- \`ips: { free, bound, cooldown }\` (initially \`free = cluster.ips\`)

Commands:
1. \`{ op: 'SUBMIT_GANG', jobId, replicas, leaseUntil }\` (\`replicas\`: non-empty array of \`{ workerId, gpus, nvme, publicIp }\`, \`gpus >= 1, nvme >= 0, publicIp: boolean\`):
   - Reject with \`'JOB_EXISTS'\` if \`jobId\` is currently active (a job that has zero active replicas left may be resubmitted under its next monotonic integer \`epoch = 1, 2, ...\`).
   - Reject with \`'DUP_WORKER'\` if any \`workerId\` repeats within \`replicas\`.
   - Gang all-or-nothing rule: sum total \`gpus\`, total \`nvme\`, and total \`publicIp ? 1 : 0\` across all \`replicas\`; if \`gpus.free\`, \`nvme.free\`, or \`ips.free\` is insufficient, reject with \`{ ok: false, code: 'GANG_INSUFFICIENT' }\` without allocating any replica.
   - Otherwise allocate all replicas and return \`{ ok: true, epoch }\`.
2. \`{ op: 'COMPLETE_REPLICA', jobId, epoch, workerId, now, gpuEccFaults, nvmeWearFaults }\` (\`>= 0\` integers):
   - Reject with \`'STALE_JOB'\` unless \`jobId\` is active with matching \`epoch\` and \`workerId\` is still running in that job.
   - Reject with \`'LEASE_EXPIRED'\` if \`now >= job.leaseUntil\` (do NOT mutate hardware; leave reclamation to \`REAP_EXPIRED_GANGS\`).
   - Reject with \`'BAD_FAULT_COUNT'\` if \`gpuEccFaults > rep.gpus || nvmeWearFaults > rep.nvme\`.
   - Release replica: \`gpuEccFaults\` GPUs enter \`gpus.cordoned\` and remaining \`rep.gpus - gpuEccFaults\` enter \`gpus.draining\`; \`nvmeWearFaults\` NVMe enter \`nvme.failed\` and remaining \`rep.nvme - nvmeWearFaults\` enter \`nvme.wiping\`; if \`rep.publicIp\`, \`1\` IP moves \`bound -> cooldown\`. Mark replica done (if all replicas of \`jobId\` are done, job is no longer active). Response: \`{ ok: true }\`.
3. \`{ op: 'PREEMPT_JOB', jobId, epoch }\`:
   - Reject with \`'STALE_JOB'\` unless \`jobId\` is active with matching \`epoch\`.
   - For every **still-running** replica in \`jobId\` (already completed replicas are untouched!): move \`rep.gpus\` \`allocated -> draining\`, \`rep.nvme\` \`attached -> wiping\`, and if \`rep.publicIp\`, \`1\` IP \`bound -> cooldown\`; close the job. Response: \`{ ok: true, preemptedReplicas }\`.
4. \`{ op: 'REAP_EXPIRED_GANGS', now }\`:
   - For every active job with \`now >= job.leaseUntil\`: reclaim all still-running replicas — \`1\` GPU of **each** hung replica moves \`allocated -> cordoned\` (for diagnostics) and remaining \`rep.gpus - 1\` move \`allocated -> draining\`; all \`rep.nvme\` move \`attached -> wiping\`; any bound IP moves \`bound -> cooldown\`; close the job. Response: \`{ ok: true, reapedJobs }\`.
5. \`{ op: 'FINISH_SCRUB', gpusOk, gpusBad, nvmeOk, nvmeBad, ipsReleased }\` (\`>= 0\` integers):
   - Requires \`gpus.draining >= gpusOk + gpusBad\`, \`nvme.wiping >= nvmeOk + nvmeBad\`, AND \`ips.cooldown >= ipsReleased\` (else \`{ ok: false, code: 'SCRUB_MISMATCH' }\` mutating nothing).
   - Moves \`gpusOk -> gpus.free\`, \`gpusBad -> gpus.cordoned\`, \`nvmeOk -> nvme.free\`, \`nvmeBad -> nvme.failed\`, \`ipsReleased -> ips.free\`. Response: \`{ ok: true }\`.
6. \`{ op: 'RMA_REPAIR', cordonedGpusFixed, failedNvmeFixed }\` (\`>= 0\`):
   - Requires \`gpus.cordoned >= cordonedGpusFixed && nvme.failed >= failedNvmeFixed\` (else \`{ ok: false, code: 'RMA_MISMATCH' }\`); moves \`cordonedGpusFixed -> gpus.free\` and \`failedNvmeFixed -> nvme.free\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ gpus, nvme, ips }\`.`;

const W2_ORACLE = `function runClusterScheduler(input) {
  const gpus = { free: input.cluster.gpus, allocated: 0, draining: 0, cordoned: 0 };
  const nvme = { free: input.cluster.nvme, attached: 0, wiping: 0, failed: 0 };
  const ips = { free: input.cluster.ips, bound: 0, cooldown: 0 };
  const jobs = new Map();
  const responses = [];

  for (const cmd of input.commands) {
    if (cmd.op === 'SUBMIT_GANG') {
      const prev = jobs.get(cmd.jobId);
      if (prev && prev.active) { responses.push({ ok: false, code: 'JOB_EXISTS' }); continue; }
      const reps = cmd.replicas || [];
      const seenW = new Set();
      let dup = false;
      for (const r of reps) {
        if (seenW.has(r.workerId)) { dup = true; break; }
        seenW.add(r.workerId);
      }
      if (dup) { responses.push({ ok: false, code: 'DUP_WORKER' }); continue; }
      const needG = reps.reduce((a, r) => a + r.gpus, 0);
      const needN = reps.reduce((a, r) => a + r.nvme, 0);
      const needI = reps.reduce((a, r) => a + (r.publicIp ? 1 : 0), 0);
      if (gpus.free < needG || nvme.free < needN || ips.free < needI) {
        responses.push({ ok: false, code: 'GANG_INSUFFICIENT' });
        continue;
      }
      const epoch = (prev ? prev.epoch : 0) + 1;
      gpus.free -= needG; gpus.allocated += needG;
      nvme.free -= needN; nvme.attached += needN;
      ips.free -= needI; ips.bound += needI;
      const repMap = new Map();
      for (const r of reps) repMap.set(r.workerId, { gpus: r.gpus, nvme: r.nvme, publicIp: !!r.publicIp, running: true });
      jobs.set(cmd.jobId, { epoch, active: true, leaseUntil: cmd.leaseUntil, reps: repMap });
      responses.push({ ok: true, epoch });
    } else if (cmd.op === 'COMPLETE_REPLICA') {
      const job = jobs.get(cmd.jobId);
      const rep = job?.reps.get(cmd.workerId);
      if (!job || !job.active || job.epoch !== cmd.epoch || !rep || !rep.running) {
        responses.push({ ok: false, code: 'STALE_JOB' });
        continue;
      }
      if (cmd.now >= job.leaseUntil) { responses.push({ ok: false, code: 'LEASE_EXPIRED' }); continue; }
      if (cmd.gpuEccFaults > rep.gpus || cmd.nvmeWearFaults > rep.nvme) {
        responses.push({ ok: false, code: 'BAD_FAULT_COUNT' });
        continue;
      }
      gpus.allocated -= rep.gpus;
      gpus.cordoned += cmd.gpuEccFaults;
      gpus.draining += (rep.gpus - cmd.gpuEccFaults);
      nvme.attached -= rep.nvme;
      nvme.failed += cmd.nvmeWearFaults;
      nvme.wiping += (rep.nvme - cmd.nvmeWearFaults);
      if (rep.publicIp) { ips.bound -= 1; ips.cooldown += 1; }
      rep.running = false;
      if ([...job.reps.values()].every(r => !r.running)) job.active = false;
      responses.push({ ok: true });
    } else if (cmd.op === 'PREEMPT_JOB') {
      const job = jobs.get(cmd.jobId);
      if (!job || !job.active || job.epoch !== cmd.epoch) { responses.push({ ok: false, code: 'STALE_JOB' }); continue; }
      let preemptedReplicas = 0;
      for (const rep of job.reps.values()) {
        if (!rep.running) continue;
        gpus.allocated -= rep.gpus; gpus.draining += rep.gpus;
        nvme.attached -= rep.nvme; nvme.wiping += rep.nvme;
        if (rep.publicIp) { ips.bound -= 1; ips.cooldown += 1; }
        rep.running = false;
        preemptedReplicas++;
      }
      job.active = false;
      responses.push({ ok: true, preemptedReplicas });
    } else if (cmd.op === 'REAP_EXPIRED_GANGS') {
      let reapedJobs = 0;
      for (const job of jobs.values()) {
        if (job.active && cmd.now >= job.leaseUntil) {
          for (const rep of job.reps.values()) {
            if (!rep.running) continue;
            gpus.allocated -= rep.gpus;
            gpus.cordoned += 1;
            gpus.draining += (rep.gpus - 1);
            nvme.attached -= rep.nvme; nvme.wiping += rep.nvme;
            if (rep.publicIp) { ips.bound -= 1; ips.cooldown += 1; }
            rep.running = false;
          }
          job.active = false;
          reapedJobs++;
        }
      }
      responses.push({ ok: true, reapedJobs });
    } else if (cmd.op === 'FINISH_SCRUB') {
      if (gpus.draining < cmd.gpusOk + cmd.gpusBad || nvme.wiping < cmd.nvmeOk + cmd.nvmeBad || ips.cooldown < cmd.ipsReleased) {
        responses.push({ ok: false, code: 'SCRUB_MISMATCH' });
        continue;
      }
      gpus.draining -= (cmd.gpusOk + cmd.gpusBad);
      gpus.free += cmd.gpusOk; gpus.cordoned += cmd.gpusBad;
      nvme.wiping -= (cmd.nvmeOk + cmd.nvmeBad);
      nvme.free += cmd.nvmeOk; nvme.failed += cmd.nvmeBad;
      ips.cooldown -= cmd.ipsReleased; ips.free += cmd.ipsReleased;
      responses.push({ ok: true });
    } else if (cmd.op === 'RMA_REPAIR') {
      if (gpus.cordoned < cmd.cordonedGpusFixed || nvme.failed < cmd.failedNvmeFixed) {
        responses.push({ ok: false, code: 'RMA_MISMATCH' });
        continue;
      }
      gpus.cordoned -= cmd.cordonedGpusFixed; gpus.free += cmd.cordonedGpusFixed;
      nvme.failed -= cmd.failedNvmeFixed; nvme.free += cmd.failedNvmeFixed;
      responses.push({ ok: true });
    }
  }
  return { responses, state: { gpus, nvme, ips } };
}`;

function checkW2PInv(s, exp, inp) {
  try {
    const g = s.gpus.free + s.gpus.allocated + s.gpus.draining + s.gpus.cordoned;
    const n = s.nvme.free + s.nvme.attached + s.nvme.wiping + s.nvme.failed;
    const i = s.ips.free + s.ips.bound + s.ips.cooldown;
    return g === inp.cluster.gpus && n === inp.cluster.nvme && i === inp.cluster.ips;
  } catch { return false; }
}

function genW2(rng) {
  const cmds = [];
  let now = 0;
  for (let i = 0; i < 24; i++) {
    now += Math.floor(rng() * 4);
    const pick = Math.floor(rng() * 6);
    const jid = 'j' + Math.floor(rng() * 3);
    const ep = 1 + Math.floor(rng() * 3);
    if (pick === 0) {
      cmds.push({
        op: 'SUBMIT_GANG',
        jobId: jid,
        replicas: [
          { workerId: 'w0', gpus: 2, nvme: 1, publicIp: true },
          { workerId: rng() < 0.15 ? 'w0' : 'w1', gpus: 1 + Math.floor(rng() * 3), nvme: 2, publicIp: rng() < 0.6 },
        ],
        leaseUntil: now + 6,
      });
    } else if (pick === 1) {
      cmds.push({ op: 'COMPLETE_REPLICA', jobId: jid, epoch: ep, workerId: rng() < 0.5 ? 'w0' : 'w1', now, gpuEccFaults: rng() < 0.35 ? 1 : 0, nvmeWearFaults: rng() < 0.35 ? 1 : 0 });
    } else if (pick === 2) {
      cmds.push({ op: 'PREEMPT_JOB', jobId: jid, epoch: ep });
    } else if (pick === 3) {
      cmds.push({ op: 'REAP_EXPIRED_GANGS', now });
    } else if (pick === 4) {
      cmds.push({ op: 'FINISH_SCRUB', gpusOk: 2, gpusBad: rng() < 0.3 ? 1 : 0, nvmeOk: 2, nvmeBad: 0, ipsReleased: 1 });
    } else {
      cmds.push({ op: 'RMA_REPAIR', cordonedGpusFixed: 1, failedNvmeFixed: 1 });
    }
  }
  return { cluster: { gpus: 8, nvme: 8, ips: 3 }, commands: cmds };
}

// ---------------------------------------------------------------------------
// Task 3: mapreduce-shard-lease-coordinator
// ---------------------------------------------------------------------------
const W3_SPEC = `Contract for \`function runShardCoordinator(input)\` (\`input = { verifiers, maxAttempts, commands }\`), returning \`{ responses, state }\`:
Coordinates distributed MapReduce shards across 5 shard states (\`pending, leased, verifying, committed, deadLetter\`) and 3 verifier-slot states (\`verifiers: { idle: input.verifiers, busy: 0, quarantined: 0 }\`). Every unique shard tracks its cumulative failure \`attempts\` (initially 0); whenever a shard fails or times out and its updated \`attempts >= maxAttempts\`, it enters \`deadLetter\` instead of returning to \`pending\`.

Commands:
1. \`{ op: 'ADD_SHARDS', shardIds }\` (non-empty string array):
   - Ignore any \`id\` in \`shardIds\` that was already added previously; newly added unique IDs enter \`pending\` (FIFO queue order) with \`attempts = 0\`. Response: \`{ ok: true, added }\`.
2. \`{ op: 'LEASE_BATCH', leaseId, count, expiresAt }\` (\`count >= 1\`):
   - Reject with \`'DUP_LEASE'\` if \`leaseId\` was ever used, or \`'NOT_ENOUGH_PENDING'\` if \`pending < count\` (mutating nothing).
   - Pop the oldest \`count\` shards from \`pending\` into \`leased\` under \`leaseId\`. Response: \`{ ok: true, shardIds }\`.
3. \`{ op: 'SUBMIT_VERIFY', leaseId, now }\`:
   - Reject with \`'BAD_LEASE'\` unless \`leaseId\` is currently in \`'LEASED'\` state.
   - Reject with \`'LEASE_EXPIRED'\` if \`now >= lease.expiresAt\` (do NOT mutate shards or verifiers; leave to \`REAP_LEASES\`).
   - Requires \`verifiers.idle >= 1\` (else \`{ ok: false, code: 'NO_VERIFIER' }\` leaving lease in \`'LEASED'\`).
   - Consumes 1 \`verifiers.idle -> verifiers.busy\` and transitions all shards of \`leaseId\` from \`leased -> verifying\` (lease state becomes \`'VERIFYING'\`). Response: \`{ ok: true }\`.
4. \`{ op: 'COMPLETE_VERIFY', leaseId, corruptShardIds, verifierFault }\` (\`corruptShardIds\`: string array):
   - Reject with \`'NOT_VERIFYING'\` unless \`leaseId\` is currently in \`'VERIFYING'\` state.
   - Reject with \`'UNKNOWN_SHARD'\` if \`corruptShardIds\` contains any duplicate ID or any ID not belonging to \`leaseId\`.
   - Release the 1 busy verifier to \`verifierFault === true ? verifiers.quarantined : verifiers.idle\`.
   - In \`lease.shardIds\` order:
     - Each shard NOT in \`corruptShardIds\` moves \`verifying -> committed\`.
     - Each shard IN \`corruptShardIds\` increments \`shard.attempts += 1\`: if \`shard.attempts >= maxAttempts\`, moves \`verifying -> deadLetter\`; else moves \`verifying -> pending\` (appended to back of \`pending\` FIFO).
   - Close \`leaseId\`. Response: \`{ ok: true }\`.
5. \`{ op: 'REAP_LEASES', now }\`:
   - For every lease currently in \`'LEASED'\` state (NOT \`'VERIFYING'\`!) with \`now >= lease.expiresAt\`:
     - In \`lease.shardIds\` order, increment \`shard.attempts += 1\`: if \`shard.attempts >= maxAttempts\`, move \`leased -> deadLetter\`, else move \`leased -> pending\` (appended to back of \`pending\` FIFO). Close the lease so any tardy \`SUBMIT_VERIFY\` fails with \`'BAD_LEASE'\`.
   - Response: \`{ ok: true, reapedLeases }\`.
6. \`{ op: 'REPLAY_DEADLETTER', count }\` (\`count >= 1\`):
   - Requires \`deadLetter >= count\` (else \`{ ok: false, code: 'NOT_ENOUGH_DEAD' }\`); pops the oldest \`count\` dead-letter shards, resets their \`attempts = 0\`, and appends them to \`pending\`. Response: \`{ ok: true }\`.
7. \`{ op: 'RECOVER_VERIFIERS', count }\` (\`count >= 1\`):
   - Requires \`verifiers.quarantined >= count\` (else \`{ ok: false, code: 'NO_QUARANTINED_VERIFIER' }\`); moves \`count\` \`quarantined -> idle\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ shards: { pending, leased, verifying, committed, deadLetter, totalRegistered }, verifiers: { idle, busy, quarantined } }\`.`;

const W3_ORACLE = `function runShardCoordinator(input) {
  const maxAtt = input.maxAttempts;
  const allShards = new Map();
  const pendingQ = [];
  const deadQ = [];
  let leasedCount = 0;
  let verifyingCount = 0;
  let committedCount = 0;

  const verifiers = { idle: input.verifiers, busy: 0, quarantined: 0 };
  const leases = new Map();
  const responses = [];

  for (const cmd of input.commands) {
    if (cmd.op === 'ADD_SHARDS') {
      let added = 0;
      for (const id of (cmd.shardIds || [])) {
        if (allShards.has(id)) continue;
        allShards.set(id, { id, attempts: 0 });
        pendingQ.push(id);
        added++;
      }
      responses.push({ ok: true, added });
    } else if (cmd.op === 'LEASE_BATCH') {
      if (leases.has(cmd.leaseId)) { responses.push({ ok: false, code: 'DUP_LEASE' }); continue; }
      if (pendingQ.length < cmd.count) { responses.push({ ok: false, code: 'NOT_ENOUGH_PENDING' }); continue; }
      const shardIds = pendingQ.splice(0, cmd.count);
      leasedCount += cmd.count;
      leases.set(cmd.leaseId, { shardIds, expiresAt: cmd.expiresAt, status: 'LEASED' });
      responses.push({ ok: true, shardIds: shardIds.slice() });
    } else if (cmd.op === 'SUBMIT_VERIFY') {
      const l = leases.get(cmd.leaseId);
      if (!l || l.status !== 'LEASED') { responses.push({ ok: false, code: 'BAD_LEASE' }); continue; }
      if (cmd.now >= l.expiresAt) { responses.push({ ok: false, code: 'LEASE_EXPIRED' }); continue; }
      if (verifiers.idle < 1) { responses.push({ ok: false, code: 'NO_VERIFIER' }); continue; }
      verifiers.idle -= 1; verifiers.busy += 1;
      leasedCount -= l.shardIds.length;
      verifyingCount += l.shardIds.length;
      l.status = 'VERIFYING';
      responses.push({ ok: true });
    } else if (cmd.op === 'COMPLETE_VERIFY') {
      const l = leases.get(cmd.leaseId);
      if (!l || l.status !== 'VERIFYING') { responses.push({ ok: false, code: 'NOT_VERIFYING' }); continue; }
      const corr = cmd.corruptShardIds || [];
      const corrSet = new Set(corr);
      if (corrSet.size !== corr.length || corr.some(id => !l.shardIds.includes(id))) {
        responses.push({ ok: false, code: 'UNKNOWN_SHARD' });
        continue;
      }
      verifiers.busy -= 1;
      if (cmd.verifierFault === true) verifiers.quarantined += 1;
      else verifiers.idle += 1;

      verifyingCount -= l.shardIds.length;
      for (const id of l.shardIds) {
        if (!corrSet.has(id)) {
          committedCount += 1;
        } else {
          const sh = allShards.get(id);
          sh.attempts += 1;
          if (sh.attempts >= maxAtt) deadQ.push(id);
          else pendingQ.push(id);
        }
      }
      l.status = 'CLOSED';
      responses.push({ ok: true });
    } else if (cmd.op === 'REAP_LEASES') {
      let reapedLeases = 0;
      for (const l of leases.values()) {
        if (l.status === 'LEASED' && cmd.now >= l.expiresAt) {
          leasedCount -= l.shardIds.length;
          for (const id of l.shardIds) {
            const sh = allShards.get(id);
            sh.attempts += 1;
            if (sh.attempts >= maxAtt) deadQ.push(id);
            else pendingQ.push(id);
          }
          l.status = 'REAPED';
          reapedLeases++;
        }
      }
      responses.push({ ok: true, reapedLeases });
    } else if (cmd.op === 'REPLAY_DEADLETTER') {
      if (deadQ.length < cmd.count) { responses.push({ ok: false, code: 'NOT_ENOUGH_DEAD' }); continue; }
      const moved = deadQ.splice(0, cmd.count);
      for (const id of moved) {
        allShards.get(id).attempts = 0;
        pendingQ.push(id);
      }
      responses.push({ ok: true });
    } else if (cmd.op === 'RECOVER_VERIFIERS') {
      if (verifiers.quarantined < cmd.count) { responses.push({ ok: false, code: 'NO_QUARANTINED_VERIFIER' }); continue; }
      verifiers.quarantined -= cmd.count;
      verifiers.idle += cmd.count;
      responses.push({ ok: true });
    }
  }
  return {
    responses,
    state: {
      shards: {
        pending: pendingQ.length,
        leased: leasedCount,
        verifying: verifyingCount,
        committed: committedCount,
        deadLetter: deadQ.length,
        totalRegistered: allShards.size,
      },
      verifiers,
    },
  };
}`;

function checkW3PInv(s, exp, inp) {
  try {
    const sh = s.shards;
    const sumSh = sh.pending + sh.leased + sh.verifying + sh.committed + sh.deadLetter;
    const sumV = s.verifiers.idle + s.verifiers.busy + s.verifiers.quarantined;
    return sumSh === sh.totalRegistered && sumV === inp.verifiers;
  } catch { return false; }
}

function genW3(rng) {
  const cmds = [{ op: 'ADD_SHARDS', shardIds: ['s0', 's1', 's2', 's3', 's4', 's5', 's2'] }];
  let now = 0;
  let lid = 0;
  for (let i = 0; i < 24; i++) {
    now += Math.floor(rng() * 4);
    const pick = Math.floor(rng() * 7);
    const targetL = 'L' + Math.max(0, lid - 1 - Math.floor(rng() * 2));
    if (pick === 0) {
      const cur = 'L' + (lid++);
      cmds.push({ op: 'LEASE_BATCH', leaseId: rng() < 0.15 ? targetL : cur, count: 1 + Math.floor(rng() * 3), expiresAt: now + 5 });
    } else if (pick === 1) {
      cmds.push({ op: 'SUBMIT_VERIFY', leaseId: targetL, now });
    } else if (pick === 2) {
      const cands = ['s0', 's1', 's2', 's3', 's4'];
      const c1 = cands[Math.floor(rng() * cands.length)];
      cmds.push({ op: 'COMPLETE_VERIFY', leaseId: targetL, corruptShardIds: rng() < 0.5 ? [c1] : [], verifierFault: rng() < 0.35 });
    } else if (pick === 3) {
      cmds.push({ op: 'REAP_LEASES', now });
    } else if (pick === 4) {
      cmds.push({ op: 'REPLAY_DEADLETTER', count: 1 });
    } else if (pick === 5) {
      cmds.push({ op: 'RECOVER_VERIFIERS', count: 1 });
    } else {
      cmds.push({ op: 'ADD_SHARDS', shardIds: ['s' + (6 + i), 's0'] });
    }
  }
  return { verifiers: 2, maxAttempts: 2, commands: cmds };
}

// ---------------------------------------------------------------------------
// Task 4: clinical-trial-kit-supply
// ---------------------------------------------------------------------------
const W4_SPEC = `Contract for \`function runClinicalSupply(input)\` (\`input = { kitsPerCarton, loggers, commands }\`), returning \`{ responses, state }\`:
Manages double-blind clinical trial patient kits (packed \`kitsPerCarton\` per sealed master carton) and reusable cold-chain temperature loggers (\`loggers: { depot: input.loggers, inTransit: 0, atSites: 0, calibrating: 0, retired: 0 }\`).
Kit states: \`sealedCartons\` (each holds \`kitsPerCarton\` kits) and individual \`kits: { depot: 0, inTransit: 0, siteBuffer: 0, dispensed: 0, quarantined: 0, reconciledReturned: 0 }\`, plus \`cartonsManufactured: 0\` and per-site inventory (\`'SITE_1'\`, \`'SITE_2'\` -> \`{ kits, loggers }\`).

Commands:
1. \`{ op: 'MANUFACTURE', cartons }\` (\`cartons > 0\`): adds \`cartons\` to \`sealedCartons\` and \`cartonsManufactured\`. Response: \`{ ok: true }\`.
2. \`{ op: 'UNPACK_TO_DEPOT', cartons, damagedCartons }\` (\`cartons > 0, 0 <= damagedCartons <= cartons\`):
   - Requires \`sealedCartons >= cartons\` (else \`{ ok: false, code: 'NO_CARTONS' }\`).
   - Consumes \`cartons\` from \`sealedCartons\`: \`(cartons - damagedCartons) * kitsPerCarton\` kits enter \`kits.depot\`, and \`damagedCartons * kitsPerCarton\` kits enter \`kits.quarantined\`. Response: \`{ ok: true }\`.
3. \`{ op: 'DISPATCH_SHIPMENT', shipId, siteId, kits, loggers, deadline }\` (\`kits >= 1, loggers >= 1\`):
   - Reject with \`'DUP_SHIPMENT'\` if \`shipId\` was ever used.
   - Requires BOTH \`kits.depot >= kits\` AND \`loggers.depot >= loggers\` (else \`{ ok: false, code: 'DEPOT_SHORTAGE' }\` mutating nothing).
   - Moves \`kits\` \`depot -> inTransit\` and \`loggers\` \`depot -> inTransit\`. Response: \`{ ok: true }\`.
4. \`{ op: 'CONFIRM_DELIVERY', shipId, now, excursionKits }\` (\`excursionKits >= 0\`):
   - Reject with \`'STALE_SHIPMENT'\` unless \`shipId\` is currently in transit.
   - Reject with \`'TRANSIT_OVERDUE'\` if \`now >= shipment.deadline\` (leave reclamation to \`SWEEP_OVERDUE_SHIPMENTS\`).
   - Reject with \`'BAD_EXCURSION'\` if \`excursionKits > shipment.kits\`.
   - Moves \`excursionKits\` \`inTransit -> kits.quarantined\` and \`shipment.kits - excursionKits\` \`inTransit -> kits.siteBuffer\` (adding to \`siteId\`'s \`siteKits\`); moves \`shipment.loggers\` \`inTransit -> loggers.atSites\` (adding to \`siteId\`'s \`siteLoggers\`); marks shipment delivered. Response: \`{ ok: true }\`.
5. \`{ op: 'SWEEP_OVERDUE_SHIPMENTS', now }\`:
   - Every in-transit shipment with \`now >= shipment.deadline\` is quarantined: all \`shipment.kits\` move \`inTransit -> kits.quarantined\`, all \`shipment.loggers\` move \`inTransit -> loggers.calibrating\`, and the shipment is closed. Response: \`{ ok: true, swept }\`.
6. \`{ op: 'DISPENSE_AT_SITE', siteId, dispensed, spoiled }\` (\`>= 0\`, \`dispensed + spoiled > 0\`):
   - Requires \`siteId\`'s current \`siteKits >= dispensed + spoiled\` (else \`{ ok: false, code: 'SITE_SHORTAGE' }\`).
   - Deducts \`dispensed + spoiled\` from \`siteId\`'s \`siteKits\` and \`kits.siteBuffer\`; adds \`dispensed\` to \`kits.dispensed\` and \`spoiled\` to \`kits.quarantined\`. Response: \`{ ok: true }\`.
7. \`{ op: 'CLOSE_SITE_RECONCILE', siteId }\`:
   - Moves all remaining \`siteKits\` at \`siteId\` from \`kits.siteBuffer -> kits.reconciledReturned\` and all \`siteLoggers\` at \`siteId\` from \`loggers.atSites -> loggers.calibrating\` (zeroing \`siteId\`'s balances; succeeds with \`{ ok: true, returnedKits, returnedLoggers }\` even if 0).
8. \`{ op: 'CALIBRATE_LOGGERS', passed, retired }\` (\`>= 0, passed + retired > 0\`):
   - Requires \`loggers.calibrating >= passed + retired\` (else \`{ ok: false, code: 'NO_CALIBRATING' }\`); moves \`passed -> loggers.depot\` and \`retired -> loggers.retired\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ sealedCartons, cartonsManufactured, kits, loggers }\`.`;

const W4_ORACLE = `function runClinicalSupply(input) {
  const kpc = input.kitsPerCarton;
  let sealedCartons = 0;
  let cartonsManufactured = 0;
  const kits = { depot: 0, inTransit: 0, siteBuffer: 0, dispensed: 0, quarantined: 0, reconciledReturned: 0 };
  const loggers = { depot: input.loggers, inTransit: 0, atSites: 0, calibrating: 0, retired: 0 };
  const sites = new Map();
  const shipments = new Map();
  const responses = [];

  function getSite(id) {
    if (!sites.has(id)) sites.set(id, { kits: 0, loggers: 0 });
    return sites.get(id);
  }

  for (const cmd of input.commands) {
    if (cmd.op === 'MANUFACTURE') {
      sealedCartons += cmd.cartons;
      cartonsManufactured += cmd.cartons;
      responses.push({ ok: true });
    } else if (cmd.op === 'UNPACK_TO_DEPOT') {
      if (sealedCartons < cmd.cartons) { responses.push({ ok: false, code: 'NO_CARTONS' }); continue; }
      sealedCartons -= cmd.cartons;
      kits.depot += (cmd.cartons - cmd.damagedCartons) * kpc;
      kits.quarantined += cmd.damagedCartons * kpc;
      responses.push({ ok: true });
    } else if (cmd.op === 'DISPATCH_SHIPMENT') {
      if (shipments.has(cmd.shipId)) { responses.push({ ok: false, code: 'DUP_SHIPMENT' }); continue; }
      if (kits.depot < cmd.kits || loggers.depot < cmd.loggers) {
        responses.push({ ok: false, code: 'DEPOT_SHORTAGE' });
        continue;
      }
      kits.depot -= cmd.kits; kits.inTransit += cmd.kits;
      loggers.depot -= cmd.loggers; loggers.inTransit += cmd.loggers;
      shipments.set(cmd.shipId, { siteId: cmd.siteId, kits: cmd.kits, loggers: cmd.loggers, deadline: cmd.deadline, active: true });
      responses.push({ ok: true });
    } else if (cmd.op === 'CONFIRM_DELIVERY') {
      const sh = shipments.get(cmd.shipId);
      if (!sh || !sh.active) { responses.push({ ok: false, code: 'STALE_SHIPMENT' }); continue; }
      if (cmd.now >= sh.deadline) { responses.push({ ok: false, code: 'TRANSIT_OVERDUE' }); continue; }
      if (cmd.excursionKits > sh.kits) { responses.push({ ok: false, code: 'BAD_EXCURSION' }); continue; }
      const good = sh.kits - cmd.excursionKits;
      kits.inTransit -= sh.kits;
      kits.quarantined += cmd.excursionKits;
      kits.siteBuffer += good;
      loggers.inTransit -= sh.loggers;
      loggers.atSites += sh.loggers;
      const st = getSite(sh.siteId);
      st.kits += good;
      st.loggers += sh.loggers;
      sh.active = false;
      responses.push({ ok: true });
    } else if (cmd.op === 'SWEEP_OVERDUE_SHIPMENTS') {
      let swept = 0;
      for (const sh of shipments.values()) {
        if (sh.active && cmd.now >= sh.deadline) {
          kits.inTransit -= sh.kits; kits.quarantined += sh.kits;
          loggers.inTransit -= sh.loggers; loggers.calibrating += sh.loggers;
          sh.active = false;
          swept++;
        }
      }
      responses.push({ ok: true, swept });
    } else if (cmd.op === 'DISPENSE_AT_SITE') {
      const st = getSite(cmd.siteId);
      const tot = cmd.dispensed + cmd.spoiled;
      if (tot <= 0 || st.kits < tot) { responses.push({ ok: false, code: 'SITE_SHORTAGE' }); continue; }
      st.kits -= tot;
      kits.siteBuffer -= tot;
      kits.dispensed += cmd.dispensed;
      kits.quarantined += cmd.spoiled;
      responses.push({ ok: true });
    } else if (cmd.op === 'CLOSE_SITE_RECONCILE') {
      const st = getSite(cmd.siteId);
      const rk = st.kits;
      const rl = st.loggers;
      kits.siteBuffer -= rk; kits.reconciledReturned += rk;
      loggers.atSites -= rl; loggers.calibrating += rl;
      st.kits = 0; st.loggers = 0;
      responses.push({ ok: true, returnedKits: rk, returnedLoggers: rl });
    } else if (cmd.op === 'CALIBRATE_LOGGERS') {
      const tot = cmd.passed + cmd.retired;
      if (tot <= 0 || loggers.calibrating < tot) { responses.push({ ok: false, code: 'NO_CALIBRATING' }); continue; }
      loggers.calibrating -= tot;
      loggers.depot += cmd.passed;
      loggers.retired += cmd.retired;
      responses.push({ ok: true });
    }
  }
  return { responses, state: { sealedCartons, cartonsManufactured, kits, loggers } };
}`;

function checkW4PInv(s, exp, inp) {
  try {
    const k = s.kits;
    const sumK = s.sealedCartons * inp.kitsPerCarton + k.depot + k.inTransit + k.siteBuffer + k.dispensed + k.quarantined + k.reconciledReturned;
    const l = s.loggers;
    const sumL = l.depot + l.inTransit + l.atSites + l.calibrating + l.retired;
    return sumK === s.cartonsManufactured * inp.kitsPerCarton && sumL === inp.loggers;
  } catch { return false; }
}

function genW4(rng) {
  const cmds = [{ op: 'MANUFACTURE', cartons: 6 }, { op: 'UNPACK_TO_DEPOT', cartons: 4, damagedCartons: 1 }];
  const sites = ['SITE_1', 'SITE_2'];
  let now = 0;
  let sid = 0;
  for (let i = 0; i < 22; i++) {
    now += Math.floor(rng() * 4);
    const pick = Math.floor(rng() * 7);
    const siteId = sites[Math.floor(rng() * 2)];
    const refShip = 'SH_' + Math.max(0, sid - 1 - Math.floor(rng() * 2));
    if (pick === 0) {
      const cur = 'SH_' + (sid++);
      cmds.push({ op: 'DISPATCH_SHIPMENT', shipId: rng() < 0.15 ? refShip : cur, siteId, kits: 2 + Math.floor(rng() * 6), loggers: 1 + Math.floor(rng() * 2), deadline: now + 5 });
    } else if (pick === 1) {
      cmds.push({ op: 'CONFIRM_DELIVERY', shipId: refShip, now, excursionKits: rng() < 0.4 ? 2 : 0 });
    } else if (pick === 2) {
      cmds.push({ op: 'SWEEP_OVERDUE_SHIPMENTS', now });
    } else if (pick === 3) {
      cmds.push({ op: 'DISPENSE_AT_SITE', siteId, dispensed: 2, spoiled: rng() < 0.4 ? 1 : 0 });
    } else if (pick === 4) {
      cmds.push({ op: 'CLOSE_SITE_RECONCILE', siteId });
    } else if (pick === 5) {
      cmds.push({ op: 'CALIBRATE_LOGGERS', passed: 1, retired: rng() < 0.3 ? 1 : 0 });
    } else {
      cmds.push({ op: 'UNPACK_TO_DEPOT', cartons: 1, damagedCartons: 0 });
    }
  }
  return { kitsPerCarton: 5, loggers: 4, commands: cmds };
}

// ---------------------------------------------------------------------------
// Task 5: ci-matrix-fanout-pool
// ---------------------------------------------------------------------------
const W5_SPEC = `Contract for \`function runCiMatrixPool(input)\` (\`input = { linuxRunners, macRunners, dongles, commands }\`), returning \`{ responses, state }\`:
Schedules fan-out CI pipelines across 3 conserved pools:
- \`linux: { idle: linuxRunners, busy: 0, dirty: 0, offline: 0 }\`
- \`mac: { idle: macRunners, busy: 0, dirty: 0, offline: 0 }\`
- \`dongles: { free: dongles, held: 0 }\`

Commands:
1. \`{ op: 'LAUNCH_PIPELINE', pipeId, stages, deadline }\` (\`stages\`: non-empty array of \`{ stageId, os: 'LINUX'|'MAC', runners, dongles }\`, \`runners >= 1, dongles >= 0\`):
   - Reject with \`'PIPE_ACTIVE'\` if \`pipeId\` currently has any running stage (a finished/aborted \`pipeId\` may be re-launched under its next monotonic integer \`token = 1, 2, ...\`).
   - Reject with \`'DUP_STAGE'\` if \`stageId\` repeats inside \`stages\`.
   - Barrier fan-out rule: sum required \`LINUX\` runners, total \`MAC\` runners, and total \`dongles\` across all \`stages\`; if \`linux.idle\`, \`mac.idle\`, or \`dongles.free\` is insufficient, reject with \`{ ok: false, code: 'POOL_SHORTAGE' }\` mutating nothing.
   - Otherwise allocate all stages and return \`{ ok: true, token }\`.
2. \`{ op: 'FINISH_STAGE', pipeId, token, stageId, now, passed, workspaceDirty }\`:
   - Reject with \`'STALE_STAGE'\` unless \`pipeId\` is active with matching \`token\` and \`stageId\` is still running.
   - Reject with \`'DEADLINE_PASSED'\` if \`now >= pipe.deadline\` (mutating nothing; leave hung reclamation to \`REAP_HUNG\`).
   - Release \`stageId\`: return \`stage.dongles\` \`held -> free\`, and move \`stage.runners\` \`busy -> (workspaceDirty ? dirty : idle)\` on \`stage.os\`, marking \`stageId\` completed.
   - **Fail-Fast Sibling Cancellation**: if \`passed === false\`, immediately abort every *other still-running* sibling stage in \`pipeId\`: release each sibling's \`dongles\` \`held -> free\` and move all of each aborted sibling's \`runners\` \`busy -> dirty\` (for mandatory workspace wipe; already-completed sibling stages are untouched!), closing \`pipeId\`. If \`passed === true\` and all stages in \`pipeId\` are now completed, close \`pipeId\`. Response: \`{ ok: true }\`.
3. \`{ op: 'CANCEL_PIPELINE', pipeId, token }\`:
   - Reject with \`'STALE_PIPE'\` unless \`pipeId\` is active with matching \`token\`.
   - Abort every still-running stage in \`pipeId\` (releasing dongles \`held -> free\` and moving running runners \`busy -> dirty\`), closing \`pipeId\`. Response: \`{ ok: true, abortedStages }\`.
4. \`{ op: 'REAP_HUNG', now }\`:
   - For every active pipeline with \`now >= pipe.deadline\`: for each still-running stage, release \`stage.dongles\` \`held -> free\`, move \`1\` of its runners \`busy -> offline\` (hung VM quarantined) and its remaining \`stage.runners - 1\` runners \`busy -> dirty\`; close the pipeline. Response: \`{ ok: true, reapedPipelines }\`.
5. \`{ op: 'WIPE_DIRTY', os, cleaned, failedToOffline }\` (\`os: 'LINUX'|'MAC'\`, \`>= 0, cleaned + failedToOffline > 0\`):
   - Requires \`pool[os].dirty >= cleaned + failedToOffline\` (else \`{ ok: false, code: 'NO_DIRTY' }\`); moves \`cleaned -> idle\` and \`failedToOffline -> offline\`. Response: \`{ ok: true }\`.
6. \`{ op: 'REIMAGE_OFFLINE', os, count }\` (\`count > 0\`):
   - Requires \`pool[os].offline >= count\` (else \`{ ok: false, code: 'NO_OFFLINE' }\`); moves \`count\` \`offline -> idle\`. Response: \`{ ok: true }\`.

Final \`state\`: \`{ linux, mac, dongles }\`.`;

const W5_ORACLE = `function runCiMatrixPool(input) {
  const pools = {
    LINUX: { idle: input.linuxRunners, busy: 0, dirty: 0, offline: 0 },
    MAC: { idle: input.macRunners, busy: 0, dirty: 0, offline: 0 },
  };
  const dongles = { free: input.dongles, held: 0 };
  const pipes = new Map();
  const responses = [];

  for (const cmd of input.commands) {
    if (cmd.op === 'LAUNCH_PIPELINE') {
      const prev = pipes.get(cmd.pipeId);
      if (prev && prev.active) { responses.push({ ok: false, code: 'PIPE_ACTIVE' }); continue; }
      const stages = cmd.stages || [];
      const seen = new Set();
      let dup = false;
      for (const s of stages) {
        if (seen.has(s.stageId)) { dup = true; break; }
        seen.add(s.stageId);
      }
      if (dup) { responses.push({ ok: false, code: 'DUP_STAGE' }); continue; }
      let needL = 0, needM = 0, needD = 0;
      for (const s of stages) {
        if (s.os === 'LINUX') needL += s.runners;
        else needM += s.runners;
        needD += s.dongles;
      }
      if (pools.LINUX.idle < needL || pools.MAC.idle < needM || dongles.free < needD) {
        responses.push({ ok: false, code: 'POOL_SHORTAGE' });
        continue;
      }
      const token = (prev ? prev.token : 0) + 1;
      pools.LINUX.idle -= needL; pools.LINUX.busy += needL;
      pools.MAC.idle -= needM; pools.MAC.busy += needM;
      dongles.free -= needD; dongles.held += needD;
      const stMap = new Map();
      for (const s of stages) stMap.set(s.stageId, { os: s.os, runners: s.runners, dongles: s.dongles, running: true });
      pipes.set(cmd.pipeId, { token, active: true, deadline: cmd.deadline, stages: stMap });
      responses.push({ ok: true, token });
    } else if (cmd.op === 'FINISH_STAGE') {
      const p = pipes.get(cmd.pipeId);
      const st = p?.stages.get(cmd.stageId);
      if (!p || !p.active || p.token !== cmd.token || !st || !st.running) {
        responses.push({ ok: false, code: 'STALE_STAGE' });
        continue;
      }
      if (cmd.now >= p.deadline) { responses.push({ ok: false, code: 'DEADLINE_PASSED' }); continue; }
      dongles.held -= st.dongles; dongles.free += st.dongles;
      pools[st.os].busy -= st.runners;
      if (cmd.workspaceDirty) pools[st.os].dirty += st.runners;
      else pools[st.os].idle += st.runners;
      st.running = false;

      if (cmd.passed === false) {
        for (const sib of p.stages.values()) {
          if (!sib.running) continue;
          dongles.held -= sib.dongles; dongles.free += sib.dongles;
          pools[sib.os].busy -= sib.runners; pools[sib.os].dirty += sib.runners;
          sib.running = false;
        }
        p.active = false;
      } else if ([...p.stages.values()].every(x => !x.running)) {
        p.active = false;
      }
      responses.push({ ok: true });
    } else if (cmd.op === 'CANCEL_PIPELINE') {
      const p = pipes.get(cmd.pipeId);
      if (!p || !p.active || p.token !== cmd.token) { responses.push({ ok: false, code: 'STALE_PIPE' }); continue; }
      let abortedStages = 0;
      for (const sib of p.stages.values()) {
        if (!sib.running) continue;
        dongles.held -= sib.dongles; dongles.free += sib.dongles;
        pools[sib.os].busy -= sib.runners; pools[sib.os].dirty += sib.runners;
        sib.running = false;
        abortedStages++;
      }
      p.active = false;
      responses.push({ ok: true, abortedStages });
    } else if (cmd.op === 'REAP_HUNG') {
      let reapedPipelines = 0;
      for (const p of pipes.values()) {
        if (p.active && cmd.now >= p.deadline) {
          for (const sib of p.stages.values()) {
            if (!sib.running) continue;
            dongles.held -= sib.dongles; dongles.free += sib.dongles;
            pools[sib.os].busy -= sib.runners;
            pools[sib.os].offline += 1;
            pools[sib.os].dirty += (sib.runners - 1);
            sib.running = false;
          }
          p.active = false;
          reapedPipelines++;
        }
      }
      responses.push({ ok: true, reapedPipelines });
    } else if (cmd.op === 'WIPE_DIRTY') {
      const tot = cmd.cleaned + cmd.failedToOffline;
      const pl = pools[cmd.os];
      if (tot <= 0 || pl.dirty < tot) { responses.push({ ok: false, code: 'NO_DIRTY' }); continue; }
      pl.dirty -= tot;
      pl.idle += cmd.cleaned;
      pl.offline += cmd.failedToOffline;
      responses.push({ ok: true });
    } else if (cmd.op === 'REIMAGE_OFFLINE') {
      const pl = pools[cmd.os];
      if (cmd.count <= 0 || pl.offline < cmd.count) { responses.push({ ok: false, code: 'NO_OFFLINE' }); continue; }
      pl.offline -= cmd.count;
      pl.idle += cmd.count;
      responses.push({ ok: true });
    }
  }
  return { responses, state: { linux: pools.LINUX, mac: pools.MAC, dongles } };
}`;

function checkW5PInv(s, exp, inp) {
  try {
    const l = s.linux.idle + s.linux.busy + s.linux.dirty + s.linux.offline;
    const m = s.mac.idle + s.mac.busy + s.mac.dirty + s.mac.offline;
    const d = s.dongles.free + s.dongles.held;
    return l === inp.linuxRunners && m === inp.macRunners && d === inp.dongles;
  } catch { return false; }
}

function genW5(rng) {
  const cmds = [];
  let now = 0;
  for (let i = 0; i < 24; i++) {
    now += Math.floor(rng() * 4);
    const pick = Math.floor(rng() * 6);
    const pid = 'P' + Math.floor(rng() * 3);
    const tok = 1 + Math.floor(rng() * 3);
    const os = rng() < 0.6 ? 'LINUX' : 'MAC';
    if (pick === 0) {
      cmds.push({
        op: 'LAUNCH_PIPELINE',
        pipeId: pid,
        stages: [
          { stageId: 'lint', os: 'LINUX', runners: 2, dongles: 1 },
          { stageId: 'build', os: 'LINUX', runners: 1 + Math.floor(rng() * 3), dongles: 1 },
          { stageId: rng() < 0.12 ? 'lint' : 'macos', os: 'MAC', runners: 1 + Math.floor(rng() * 2), dongles: 1 },
        ],
        deadline: now + 6,
      });
    } else if (pick === 1) {
      const stg = ['lint', 'build', 'macos'][Math.floor(rng() * 3)];
      cmds.push({ op: 'FINISH_STAGE', pipeId: pid, token: tok, stageId: stg, now, passed: rng() < 0.6, workspaceDirty: rng() < 0.5 });
    } else if (pick === 2) {
      cmds.push({ op: 'CANCEL_PIPELINE', pipeId: pid, token: tok });
    } else if (pick === 3) {
      cmds.push({ op: 'REAP_HUNG', now });
    } else if (pick === 4) {
      cmds.push({ op: 'WIPE_DIRTY', os, cleaned: 1, failedToOffline: rng() < 0.25 ? 1 : 0 });
    } else {
      cmds.push({ op: 'REIMAGE_OFFLINE', os, count: 1 });
    }
  }
  return { linuxRunners: 6, macRunners: 3, dongles: 4, commands: cmds };
}

export const TASKS_A = [
  { id: 'warehouse-split-fulfillment', fnName: 'runWarehouseFulfillment', hiddenSeed: 820101, spec: W1_SPEC, oracleCode: W1_ORACLE, checkPInvariants: checkW1PInv, genTrace: genW1 },
  { id: 'gpu-cluster-gang-scheduler', fnName: 'runClusterScheduler', hiddenSeed: 820202, spec: W2_SPEC, oracleCode: W2_ORACLE, checkPInvariants: checkW2PInv, genTrace: genW2 },
  { id: 'mapreduce-shard-lease-coordinator', fnName: 'runShardCoordinator', hiddenSeed: 820303, spec: W3_SPEC, oracleCode: W3_ORACLE, checkPInvariants: checkW3PInv, genTrace: genW3 },
  { id: 'clinical-trial-kit-supply', fnName: 'runClinicalSupply', hiddenSeed: 820404, spec: W4_SPEC, oracleCode: W4_ORACLE, checkPInvariants: checkW4PInv, genTrace: genW4 },
  { id: 'ci-matrix-fanout-pool', fnName: 'runCiMatrixPool', hiddenSeed: 820505, spec: W5_SPEC, oracleCode: W5_ORACLE, checkPInvariants: checkW5PInv, genTrace: genW5 },
];
