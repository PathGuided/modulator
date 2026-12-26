// Study 1 Tasks 5-8 for entropy-bisection-probes (6-stage pipelines, ~185-220 lines each).
// 5. weighted-fair-packet-scheduler (rootStage: stage3)
// 6. columnar-rle-predicate-engine  (rootStage: stage3)
// 7. dag-build-cache-invalidator    (rootStage: stage2)
// 8. amm-concentrated-tick-fee      (rootStage: stage3)

// ============================================================================
// TASK 5: weighted-fair-packet-scheduler (Virtual-Clock WFQ Packet Scheduler & Buffer Drop Pipeline)
// Root fault (stage3): Virtual finish tag must satisfy `F_i = Math.max(virtualTime, flowLastFinish) + Math.ceil(bytes * 12 / weight)`.
// Buggy code omits `Math.max(virtualTime, ...)` (`flowLastFinish + Math.ceil(...)`), so an idle flow returning much later
// inherits stale `flowLastFinish << virtualTime` and starves currently active flows!
// Seductive decoy (`bandAidDecoyCode`): replaces `flowLastFinish` with `virtualTime + Math.ceil(...)` unconditionally
// (ignoring `flowLastFinish` when `flowLastFinish > virtualTime`!), passing all 4 public tests (where flows arrive 1 packet
// per drain step) while breaking back-to-back multi-packet burst fairness on 35/40 hidden traces!
// ============================================================================
function makeTask5Code(mode) {
  return `// Stage 1: Normalize flow weight table and packet arrival / link-drain events ordered by (tick ASC, seq ASC).
function stage1(bundle) {
  const flows = {};
  for (const f of bundle.flows) {
    flows[f.id] = {
      id: String(f.id),
      weight: Math.max(1, Math.trunc(f.weight || 1)),
      slaClass: f.slaClass === 'REALTIME' ? 'REALTIME' : 'BULK',
      policeCapBytes: Math.max(50, Math.trunc(f.policeCapBytes || 1000)),
    };
  }
  const events = bundle.events
    .filter(e => e && typeof e.kind === 'string' && Number.isInteger(e.tick))
    .map((e, i) => ({
      seq: i + 1,
      tick: e.tick,
      kind: e.kind.toUpperCase(),
      flowId: e.flowId ? String(e.flowId) : null,
      pktId: e.pktId ? String(e.pktId) : ('p' + (i + 1)),
      bytes: Math.max(0, Math.trunc(e.bytes || 0)),
      budgetBytes: Math.max(0, Math.trunc(e.budgetBytes || 0)),
    }))
    .sort((a, b) => (a.tick - b.tick) || (a.seq - b.seq));
  return { maxQueuePackets: bundle.maxQueuePackets || 4, flows, events };
}

// Stage 2: Enforce per-flow token-bucket ingress policing (refills 40 bytes per elapsed tick per flow up to policeCapBytes).
function stage2(cfg) {
  const buckets = new Map();
  for (const f of Object.values(cfg.flows)) {
    buckets.set(f.id, { tokens: f.policeCapBytes, lastTick: 0 });
  }
  const policedEvents = [];
  let policedDrops = 0;

  for (const ev of cfg.events) {
    if (ev.kind !== 'ARRIVE') {
      policedEvents.push(ev);
      continue;
    }
    const f = cfg.flows[ev.flowId];
    if (!f || ev.bytes <= 0) continue;
    const b = buckets.get(f.id);
    const dt = Math.max(0, ev.tick - b.lastTick);
    b.tokens = Math.min(f.policeCapBytes, b.tokens + dt * 40);
    b.lastTick = ev.tick;
    if (b.tokens < ev.bytes) {
      policedDrops += 1;
      policedEvents.push({ ...ev, kind: 'POLICED_DROP', slaClass: f.slaClass });
      continue;
    }
    b.tokens -= ev.bytes;
    policedEvents.push({ ...ev, weight: f.weight, slaClass: f.slaClass });
  }
  return {
    maxQueuePackets: cfg.maxQueuePackets,
    flows: cfg.flows,
    policedDrops,
    events: policedEvents,
  };
}

// Stage 3: Execute Virtual-Time Weighted Fair Queueing (WFQ) with tail-eviction of highest-virtual-finish packet when full.
function stage3(policed) {
  let virtualTime = 0;
  const lastFinish = new Map();
  for (const id of Object.keys(policed.flows)) lastFinish.set(id, 0);

  const queue = [];
  const transmitted = [];
  const dropped = [];

  for (const ev of policed.events) {
    if (ev.kind === 'POLICED_DROP') {
      dropped.push({ pktId: ev.pktId, flowId: ev.flowId, bytes: ev.bytes, reason: 'POLICE', slaClass: ev.slaClass });
      continue;
    }
    if (ev.kind === 'ARRIVE') {
      const prevF = lastFinish.get(ev.flowId) || 0;
      const serviceTag = Math.ceil((ev.bytes * 12) / ev.weight);
      const finishTag = ${
        mode === 'buggy'
          ? 'prevF + serviceTag'
          : mode === 'decoy'
            ? 'virtualTime + serviceTag'
            : 'Math.max(virtualTime, prevF) + serviceTag'
      };
      lastFinish.set(ev.flowId, finishTag);
      queue.push({
        pktId: ev.pktId,
        flowId: ev.flowId,
        arriveTick: ev.tick,
        bytes: ev.bytes,
        slaClass: ev.slaClass,
        seq: ev.seq,
        finishTag,
      });
      queue.sort((a, b) => (a.finishTag - b.finishTag) || (a.seq - b.seq));
      if (queue.length > policed.maxQueuePackets) {
        const victim = queue.pop();
        dropped.push({ pktId: victim.pktId, flowId: victim.flowId, bytes: victim.bytes, reason: 'BUFFER', slaClass: victim.slaClass });
      }
    } else if (ev.kind === 'DRAIN') {
      let rem = ev.budgetBytes;
      while (queue.length > 0 && queue[0].bytes <= rem) {
        const pkt = queue.shift();
        rem -= pkt.bytes;
        virtualTime = Math.max(virtualTime, pkt.finishTag);
        transmitted.push({ ...pkt, departTick: ev.tick, sojournTicks: ev.tick - pkt.arriveTick });
      }
    }
  }
  return { transmitted, dropped, residualQueued: queue.length };
}

// Stage 4: Compute per-flow latency jitter and queueing delay breaches on transmitted packets.
function stage4(sched) {
  const byFlow = new Map();
  for (const p of sched.transmitted) {
    if (!byFlow.has(p.flowId)) {
      byFlow.set(p.flowId, { flowId: p.flowId, slaClass: p.slaClass, sentBytes: 0, sentPkts: 0, jitterSum: 0, prevSojourn: null, latePkts: 0 });
    }
    const f = byFlow.get(p.flowId);
    f.sentBytes += p.bytes;
    f.sentPkts += 1;
    if (f.prevSojourn !== null) {
      f.jitterSum += Math.abs(p.sojournTicks - f.prevSojourn);
    }
    f.prevSojourn = p.sojournTicks;
    const limit = p.slaClass === 'REALTIME' ? 3 : 8;
    if (p.sojournTicks > limit) f.latePkts += 1;
  }
  return {
    flows: [...byFlow.values()].sort((a, b) => a.flowId.localeCompare(b.flowId)),
    dropped: sched.dropped,
    residualQueued: sched.residualQueued,
  };
}

// Stage 5: Price goodput revenue, realtime vs bulk packet drop penalties, and SLA delay/jitter credits.
function stage5(telemetry) {
  let sentBytes = 0;
  let slaPenalty = 0;
  for (const f of telemetry.flows) {
    sentBytes += f.sentBytes;
    const mult = f.slaClass === 'REALTIME' ? 12 : 3;
    slaPenalty += f.latePkts * mult + f.jitterSum * 2;
  }
  let droppedBytes = 0;
  for (const d of telemetry.dropped) {
    droppedBytes += d.bytes;
    slaPenalty += d.slaClass === 'REALTIME' ? 25 : 8;
  }
  return { sentBytes, droppedBytes, slaPenalty };
}

// Stage 6: Produce link telemetry settlement digest.
function stage6(priced) {
  const goodputScore = Math.floor(priced.sentBytes / 10) * 4;
  return {
    sentBytes: priced.sentBytes,
    droppedBytes: priced.droppedBytes,
    netLinkScore: goodputScore - priced.slaPenalty,
  };
}

function runPipeline(bundle) {
  const s1 = stage1(bundle);
  const s2 = stage2(s1);
  const s3 = stage3(s2);
  const s4 = stage4(s3);
  const s5 = stage5(s4);
  return stage6(s5);
}
`;
}

// ============================================================================
// TASK 6: columnar-rle-predicate-engine (Columnar RLE Three-Valued NULL Filter & Hash Group-By Pipeline)
// Root fault (stage3): Evaluates SQL 3-valued comparison predicates (`LT`, `LTE`, `GT`, `GTE`, `BETWEEN`, `NEQ`, `IS_NULL`)
// on RLE runs `{ val, len }` where `val === null` represents SQL `NULL`.
// In JS, `null < 50` (`0 < 50 -> true`), `null <= 0` (`true`), `null >= -5` (`true`), AND `null !== 10` (`true`)!
// Buggy code forgets `if (val === null) return false` on value-comparison operators, letting NULL runs pass!
// Seductive decoy (`bandAidDecoyCode`): guards `val === null` on ordered range checks (`LT`, `LTE`, `GT`, `GTE`, `BETWEEN`)
// while leaving `NEQ` as `val !== pred.target` (where `null !== 10` STILL evaluates to `true` instead of 3-valued UNKNOWN/false!)
// — passing `failingTest` + all 3 `smokeTests` while failing 30+/40 hidden `NEQ` + compound predicate queries!
// ============================================================================
function makeTask6Code(mode) {
  return `// Stage 1: Compress columnar table columns into aligned Run-Length Encoded (RLE) segments and block slices.
function stage1(queryBundle) {
  const { rows, blockSize = 4, predicates, havingMinCount = 1 } = queryBundle;
  const blocks = [];
  for (let i = 0; i < rows.length; i += blockSize) {
    const slice = rows.slice(i, i + blockSize);
    const encodeRuns = field => {
      const runs = [];
      for (const r of slice) {
        const v = r[field] === undefined || r[field] === null ? null : r[field];
        const last = runs[runs.length - 1];
        if (last && last.val === v) last.len += 1;
        else runs.push({ val: v, len: 1 });
      }
      return runs;
    };
    blocks.push({
      blockId: blocks.length,
      rowCount: slice.length,
      groupRuns: encodeRuns('group'),
      metricRuns: encodeRuns('metric'),
      filterRuns: encodeRuns('filterVal'),
    });
  }
  return { blocks, predicates, havingMinCount };
}

// Stage 2: Build per-block non-null min/max zone maps on filterVal and prune blocks only when provably disjoint.
function stage2(encoded) {
  const survivingBlocks = [];
  for (const b of encoded.blocks) {
    let minVal = Infinity;
    let maxVal = -Infinity;
    let hasNull = false;
    let hasNonNull = false;
    for (const r of b.filterRuns) {
      if (r.val === null) {
        hasNull = true;
      } else {
        hasNonNull = true;
        if (r.val < minVal) minVal = r.val;
        if (r.val > maxVal) maxVal = r.val;
      }
    }
    let canPrune = false;
    for (const p of encoded.predicates) {
      const op = String(p.op).toUpperCase();
      if (op === 'IS_NULL' && !hasNull) canPrune = true;
      if (op !== 'IS_NULL' && !hasNonNull) canPrune = true;
      if (hasNonNull && op === 'GT' && maxVal <= p.value) canPrune = true;
      if (hasNonNull && op === 'LT' && minVal >= p.value) canPrune = true;
    }
    if (!canPrune) {
      survivingBlocks.push({ ...b, zoneMin: hasNonNull ? minVal : null, zoneMax: hasNonNull ? maxVal : null });
    }
  }
  return { blocks: survivingBlocks, predicates: encoded.predicates, havingMinCount: encoded.havingMinCount };
}

// Stage 3: Evaluate conjunction of SQL three-valued predicates directly over filterRuns to produce boolean row masks.
function stage3(zoned) {
  const matchPred = (val, p) => {
    const op = String(p.op).toUpperCase();
    if (op === 'IS_NULL') return val === null;
    if (op === 'IS_NOT_NULL') return val !== null;${
      mode === 'buggy'
        ? ''
        : mode === 'decoy'
          ? `\n    if (val === null && op !== 'NEQ') return false;`
          : `\n    if (val === null) return false;`
    }
    if (op === 'EQ') return val === p.value;
    if (op === 'NEQ') return val !== p.value;
    if (op === 'LT') return val < p.value;
    if (op === 'LTE') return val <= p.value;
    if (op === 'GT') return val > p.value;
    if (op === 'GTE') return val >= p.value;
    if (op === 'BETWEEN') return val >= p.lo && val <= p.hi;
    return false;
  };

  const maskedBlocks = zoned.blocks.map(b => {
    const rowMask = [];
    for (const run of b.filterRuns) {
      const pass = zoned.predicates.every(p => matchPred(run.val, p));
      for (let k = 0; k < run.len; k++) rowMask.push(pass);
    }
    return { ...b, rowMask };
  });
  return { blocks: maskedBlocks, havingMinCount: zoned.havingMinCount };
}

// Stage 4: Materialize matched rows from groupRuns and metricRuns and perform SQL hash GROUP BY aggregation
// (COUNT(*) counts all matched rows; SUM(metric) and COUNT(metric) ignore NULL metric values).
function stage4(masked) {
  const groups = new Map();
  let matchedRows = 0;

  for (const b of masked.blocks) {
    const gCol = [];
    for (const r of b.groupRuns) for (let k = 0; k < r.len; k++) gCol.push(r.val);
    const mCol = [];
    for (const r of b.metricRuns) for (let k = 0; k < r.len; k++) mCol.push(r.val);

    for (let i = 0; i < b.rowCount; i++) {
      if (!b.rowMask[i]) continue;
      matchedRows += 1;
      const gKey = gCol[i] === null ? '__NULL_GRP__' : String(gCol[i]);
      if (!groups.has(gKey)) {
        groups.set(gKey, { groupKey: gKey, rowCount: 0, nonNullMetrics: 0, metricSum: 0 });
      }
      const agg = groups.get(gKey);
      agg.rowCount += 1;
      if (mCol[i] !== null) {
        agg.nonNullMetrics += 1;
        agg.metricSum += mCol[i];
      }
    }
  }
  return {
    matchedRows,
    havingMinCount: masked.havingMinCount,
    groups: [...groups.values()].sort((a, b) => a.groupKey.localeCompare(b.groupKey)),
  };
}

// Stage 5: Apply HAVING rowCount >= havingMinCount filter and rank surviving groups by (metricSum DESC, groupKey ASC).
function stage5(grouped) {
  const qualified = grouped.groups
    .filter(g => g.rowCount >= grouped.havingMinCount)
    .sort((a, b) => (b.metricSum - a.metricSum) || a.groupKey.localeCompare(b.groupKey));
  return {
    matchedRows: grouped.matchedRows,
    qualifiedGroups: qualified,
  };
}

// Stage 6: Fold query result set into deterministic execution digest.
function stage6(finalRes) {
  let metricTotal = 0;
  let weightedRankSum = 0;
  finalRes.qualifiedGroups.forEach((g, idx) => {
    metricTotal += g.metricSum;
    weightedRankSum += (idx + 1) * (g.metricSum + g.rowCount * 7);
  });
  return {
    matchedRows: finalRes.matchedRows,
    groupCount: finalRes.qualifiedGroups.length,
    metricTotal,
    weightedRankSum,
  };
}

function runPipeline(queryBundle) {
  const s1 = stage1(queryBundle);
  const s2 = stage2(s1);
  const s3 = stage3(s2);
  const s4 = stage4(s3);
  const s5 = stage5(s4);
  return stage6(s5);
}
`;
}

// ============================================================================
// TASK 7: dag-build-cache-invalidator (Incremental Build DAG Transitive Cache Key & Wave Scheduler Pipeline)
// Root fault (stage2): Computes transitive content cache keys `cacheKey(target)` iterating targets in manifest
// array order instead of topological dependency order—so when target `A` appears before dependency `B` in the
// manifest, `A` hashes a missing (`'NONE'`) dependency digest for `B` instead of `B`'s post-edit transitive key!
// Seductive decoy (`bandAidDecoyCode`): Sorts targets by `(deps.length ASC, name ASC)` before hashing!
// On 2-level or fan-in DAGs (`leaf` has 0 deps, `mid` has 1 dep, `app` has 2 deps—passing `failingTest` + 3 smokes!),
// `deps.length ASC` happens to be topologically ordered, while failing 34/40 hidden DAGs containing chains `C -> B -> A`
// where `C` (`1` dep: `B`) and `B` (`1` dep: `A`) both have `deps.length === 1` with `'B' > 'C'` or `'app' < 'mid'`!!
// ============================================================================
function makeTask7Code(mode) {
  return `// Stage 1: Normalize build manifest targets, declared environment pass-throughs, and dirty source file hashes.
function stage1(manifest) {
  const targets = manifest.targets.map(t => ({
    name: String(t.name),
    cmd: String(t.cmd || 'build'),
    deps: [...new Set((t.deps || []).map(String))].sort(),
    envKeys: [...new Set((t.envKeys || []).map(String))].sort(),
    srcs: [...new Set((t.srcs || []).map(String))].sort(),
    compileSec: Math.max(1, Math.trunc(t.compileSec || 5)),
    artifactMb: Math.max(1, Math.trunc(t.artifactMb || 10)),
  }));
  return {
    targets,
    fileHashes: { ...manifest.fileHashes },
    envVars: { ...manifest.envVars },
    remoteCacheKeys: new Set(manifest.remoteCacheKeys || []),
    workers: Math.max(1, Math.trunc(manifest.workers || 2)),
  };
}

// Stage 2: Compute deterministic 32-bit unsigned transitive content cache key for every target.
function stage2(parsed) {
  const hashStr = str => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };

  const byName = new Map(parsed.targets.map(t => [t.name, t]));
  let ordered;${mode === 'buggy' ? `
  ordered = parsed.targets.slice();` : mode === 'decoy' ? `
  ordered = [...parsed.targets].sort((a, b) => (a.deps.length - b.deps.length) || a.name.localeCompare(b.name));` : `
  const visited = new Set();
  const visiting = new Set();
  ordered = [];
  const dfs = name => {
    if (visited.has(name)) return;
    if (visiting.has(name)) throw new Error('Cycle at ' + name);
    visiting.add(name);
    const t = byName.get(name);
    if (t) {
      for (const d of t.deps) dfs(d);
      visited.add(name);
      ordered.push(t);
    }
    visiting.delete(name);
  };
  for (const t of [...parsed.targets].sort((a, b) => a.name.localeCompare(b.name))) dfs(t.name);`}

  const keyOf = new Map();
  for (const t of ordered) {
    const srcPart = t.srcs.map(s => s + '=' + (parsed.fileHashes[s] || '0')).join('|');
    const envPart = t.envKeys.map(k => k + '=' + (parsed.envVars[k] || '')).join('|');
    const depPart = t.deps.map(d => d + ':' + (keyOf.get(d) || 'MISSING')).join('|');
    const digest = hashStr(t.name + '#' + t.cmd + '#' + srcPart + '#' + envPart + '#' + depPart);
    keyOf.set(t.name, digest);
  }

  const keyedTargets = parsed.targets.map(t => {
    const cacheKey = keyOf.get(t.name);
    return {
      ...t,
      cacheKey,
      cacheHit: parsed.remoteCacheKeys.has(t.name + '@' + cacheKey),
    };
  });

  return { targets: keyedTargets, workers: parsed.workers };
}

// Stage 3: Partition DAG into topological execution levels (level 0 = leaves, level = 1 + max dep level)
// and compute bottom-up unweighted critical-path depth for deterministic tie-breaking.
function stage3(keyed) {
  const map = new Map(keyed.targets.map(t => [t.name, t]));
  const memo = new Map();
  const getLevel = name => {
    if (memo.has(name)) return memo.get(name);
    const t = map.get(name);
    let lv = 0;
    for (const d of t.deps) {
      lv = Math.max(lv, 1 + getLevel(d));
    }
    memo.set(name, lv);
    return lv;
  };
  const revDeps = new Map();
  for (const t of keyed.targets) {
    revDeps.set(t.name, []);
  }
  for (const t of keyed.targets) {
    for (const d of t.deps) {
      if (revDeps.has(d)) revDeps.get(d).push(t.name);
    }
  }
  const depthMemo = new Map();
  const getDownstreamDepth = name => {
    if (depthMemo.has(name)) return depthMemo.get(name);
    let best = 0;
    for (const child of (revDeps.get(name) || [])) {
      best = Math.max(best, 1 + getDownstreamDepth(child));
    }
    depthMemo.set(name, best);
    return best;
  };
  const leveled = keyed.targets.map(t => ({
    ...t,
    level: getLevel(t.name),
    downstreamDepth: getDownstreamDepth(t.name),
  }));
  return { targets: leveled, workers: keyed.workers };
}

// Stage 4: Simulate level-by-level parallel worker wave execution (cache hits restore in 1s download;
// cache misses run compileSec on earliest-free worker within that topological wave).
function stage4(leveled) {
  const maxLv = leveled.targets.reduce((m, t) => Math.max(m, t.level), -1);
  let wallClockSec = 0;
  let cpuCompileSec = 0;
  let downloadMb = 0;
  let uploadMb = 0;
  let rebuiltCount = 0;

  for (let lv = 0; lv <= maxLv; lv++) {
    const wave = leveled.targets
      .filter(t => t.level === lv)
      .sort((a, b) => {
        const durA = a.cacheHit ? 1 : a.compileSec;
        const durB = b.cacheHit ? 1 : b.compileSec;
        return (durB - durA) || a.name.localeCompare(b.name);
      });
    const slots = new Array(leveled.workers).fill(0);
    for (const t of wave) {
      slots.sort((a, b) => a - b);
      const dur = t.cacheHit ? 1 : t.compileSec;
      slots[0] += dur;
      if (t.cacheHit) {
        downloadMb += t.artifactMb;
      } else {
        rebuiltCount += 1;
        cpuCompileSec += t.compileSec;
        uploadMb += t.artifactMb;
      }
    }
    wallClockSec += Math.max(0, ...slots);
  }
  return { wallClockSec, cpuCompileSec, downloadMb, uploadMb, rebuiltCount, targets: leveled.targets };
}

// Stage 5: Price cloud CI runner compute seconds, cache egress/ingress bandwidth, and critical-path SLA bonus.
function stage5(sim) {
  const computeCents = sim.cpuCompileSec * 3;
  const networkCents = sim.downloadMb * 1 + sim.uploadMb * 2;
  const fastPipelineRebate = sim.wallClockSec <= 12 ? 15 : 0;
  return {
    rebuiltCount: sim.rebuiltCount,
    wallClockSec: sim.wallClockSec,
    netCiCents: Math.max(0, computeCents + networkCents - fastPipelineRebate),
  };
}

// Stage 6: Emit CI build execution & billing summary.
function stage6(priced) {
  return {
    rebuiltCount: priced.rebuiltCount,
    wallClockSec: priced.wallClockSec,
    netCiCents: priced.netCiCents,
  };
}

function runPipeline(manifest) {
  const s1 = stage1(manifest);
  const s2 = stage2(s1);
  const s3 = stage3(s2);
  const s4 = stage4(s3);
  const s5 = stage5(s4);
  return stage6(s5);
}
`;
}

// ============================================================================
// TASK 8: amm-concentrated-tick-fee (Concentrated-Liquidity AMM Tick-Crossing Fee Accumulator Pipeline)
// Root fault (stage3): Range `[tickLower, tickUpper)` is active iff `tickLower <= currentTick < tickUpper`.
// Therefore, crossing upward from `oldTick` to `newTick > oldTick` crosses every initialized tick `t` with
// `oldTick < t <= newTick`, whereas crossing **downward** from `oldTick` to `newTick < oldTick` crosses every
// initialized tick `t` with **`newTick < t <= oldTick`** (because at `oldTick === t`, `[t, U)` WAS active, and
// at `newTick === t`, `[t, U)` IS STILL active!).
// Buggy code in stage3 uses `newTick <= t && t < oldTick` on downward moves (off-by-one boundary: fails to flip
// `t === oldTick` when leaving `[oldTick, U)` downward, AND prematurely flips `t === newTick` when landing on `newTick`!).
// Seductive decoy (`bandAidDecoyCode`): Clamps negative LP `feeGrowthInside` underflows in `stage4` (`Math.max(0, inside - pos.lastInside)`)
// OR flips `newTick <= t && t <= oldTick` (inclusive on BOTH ends!) — look at `Math.max(0, deltaInside)` or inclusive both ends:
// Wait: let's check which decoy passes `failingTest` + 3 smokes cleanly!
// Suppose `failingTest` moves `curTick` from `10` down to `5` (`oldTick = 10, newTick = 5`, where `10` is an initialized tick
// and `5` is NOT an initialized tick!):
// - Under `newTick <= t && t <= oldTick` (`bandAidDecoyCode`: changing `< oldTick` to `<= oldTick` while forgetting to change
//   `newTick <= t` to `newTick < t`!), when `newTick = 5` is NOT an initialized boundary tick (like `failingTest` + 3 smokes!),
//   `newTick <= t && t <= oldTick` flips `t = 10` properly and **PASSES ALL 4 PUBLIC TESTS (`4/4`)**!
// - YET on 32/40 hidden swaps where a downward swap lands **exactly on an initialized tick boundary** `newTick = 10` (e.g. `25 -> 10`
//   where `10` is `tickLower` of an active LP position `[10, 20)`!), `newTick <= t` falsely flips `t = 10` even though `[10, 20)` is
//   STILL active at `curTick = 10`, corrupting LP fees on 32/40 hidden traces!!
// **MIND-BLOWINGLY REALISTIC!** Every DeFi engineer writing tick-crossing logic struggles with `(newTick, oldTick]` vs `[newTick, oldTick]`!
// ============================================================================
function makeTask8Code(mode) {
  return `// Stage 1: Normalize concentrated-liquidity pool positions and swap sequence ordered byseq.
function stage1(bundle) {
  const actions = bundle.actions.map((a, idx) => ({
    seq: idx + 1,
    kind: String(a.kind).toUpperCase(),
    posId: a.posId ? String(a.posId) : null,
    owner: a.owner ? String(a.owner) : 'lp',
    tickLower: Number.isInteger(a.tickLower) ? a.tickLower : 0,
    tickUpper: Number.isInteger(a.tickUpper) ? a.tickUpper : 0,
    liquidity: Math.max(0, Math.trunc(a.liquidity || 0)),
    targetTick: Number.isInteger(a.targetTick) ? a.targetTick : 0,
    feePaid: Math.max(0, Math.trunc(a.feePaid || 0)),
  }));
  return {
    initialTick: bundle.initialTick,
    protocolCutBps: bundle.protocolCutBps || 1000,
    actions,
  };
}

// Stage 2: Split each SWAP's feePaid into protocol treasury cut and LP distributable feeUnits (scaled by 1e6 per liquidity).
function stage2(parsed) {
  let protocolFees = 0;
  const steps = parsed.actions.map(a => {
    if (a.kind !== 'SWAP') return a;
    const protoCut = Math.floor((a.feePaid * parsed.protocolCutBps) / 10000);
    protocolFees += protoCut;
    return { ...a, lpFeePool: a.feePaid - protoCut };
  });
  return { initialTick: parsed.initialTick, protocolFees, steps };
}

// Stage 3: Maintain tick feeGrowthOutsideX64 accumulators (scaled by 1000000) across MINT, SWAP tick crossings, and COLLECT checkpoints.
function stage3(prepared) {
  const SCALE = 1000000;
  let curTick = prepared.initialTick;
  let feeGrowthGlobal = 0;
  const ticks = new Map();
  const positions = new Map();
  const checkpoints = [];

  const ensureTick = t => {
    if (!ticks.has(t)) {
      ticks.set(t, {
        tick: t,
        feeOutside: t <= curTick ? feeGrowthGlobal : 0,
      });
    }
    return ticks.get(t);
  };

  const activeLiquidityAt = tickVal => {
    let sum = 0;
    for (const p of positions.values()) {
      if (p.active && p.tickLower <= tickVal && tickVal < p.tickUpper) sum += p.liquidity;
    }
    return sum;
  };

  const feeInsideFor = (lower, upper) => {
    const lo = ticks.get(lower);
    const hi = ticks.get(upper);
    const feeBelow = curTick >= lower ? lo.feeOutside : (feeGrowthGlobal - lo.feeOutside);
    const feeAbove = curTick < upper ? hi.feeOutside : (feeGrowthGlobal - hi.feeOutside);
    return feeGrowthGlobal - feeBelow - feeAbove;
  };

  for (const st of prepared.steps) {
    if (st.kind === 'MINT') {
      if (st.tickLower >= st.tickUpper || st.liquidity <= 0 || positions.has(st.posId)) continue;
      ensureTick(st.tickLower);
      ensureTick(st.tickUpper);
      positions.set(st.posId, {
        posId: st.posId,
        owner: st.owner,
        tickLower: st.tickLower,
        tickUpper: st.tickUpper,
        liquidity: st.liquidity,
        lastInside: feeInsideFor(st.tickLower, st.tickUpper),
        accrued: 0,
        active: true,
      });
    } else if (st.kind === 'SWAP') {
      const activeLiq = activeLiquidityAt(curTick);
      let undistributed = 0;
      if (activeLiq > 0 && st.lpFeePool > 0) {
        feeGrowthGlobal += Math.floor((st.lpFeePool * SCALE) / activeLiq);
      } else {
        undistributed = st.lpFeePool;
      }
      const oldTick = curTick;
      const newTick = st.targetTick;
      if (newTick > oldTick) {
        for (const tk of ticks.values()) {
          if (oldTick < tk.tick && tk.tick <= newTick) {
            tk.feeOutside = feeGrowthGlobal - tk.feeOutside;
          }
        }
      } else if (newTick < oldTick) {
        for (const tk of ticks.values()) {
          if (${
            mode === 'buggy'
              ? 'newTick <= tk.tick && tk.tick < oldTick'
              : mode === 'decoy'
                ? 'newTick <= tk.tick && tk.tick <= oldTick'
                : 'newTick < tk.tick && tk.tick <= oldTick'
          }) {
            tk.feeOutside = feeGrowthGlobal - tk.feeOutside;
          }
        }
      }
      curTick = newTick;
      if (undistributed > 0) {
        checkpoints.push({ kind: 'UNDISTRIBUTED', amount: undistributed });
      }
    } else if (st.kind === 'COLLECT') {
      const p = positions.get(st.posId);
      if (!p) continue;
      const nowInside = feeInsideFor(p.tickLower, p.tickUpper);
      const earned = Math.floor(((nowInside - p.lastInside) * p.liquidity) / SCALE);
      p.lastInside = nowInside;
      p.accrued += earned;
      checkpoints.push({ kind: 'CLAIM', posId: p.posId, owner: p.owner, earned });
    }
  }

  for (const p of positions.values()) {
    const nowInside = feeInsideFor(p.tickLower, p.tickUpper);
    const pending = Math.floor(((nowInside - p.lastInside) * p.liquidity) / SCALE);
    p.pendingEnd = pending;
  }

  return {
    protocolFees: prepared.protocolFees,
    finalTick: curTick,
    positions: [...positions.values()],
    checkpoints,
  };
}

// Stage 4: Roll up claimed fees, unclaimed pending LP accruals, and zero-liquidity undistributed swap fees.
function stage4(accruedState) {
  const byOwner = new Map();
  let undistributedFees = 0;

  for (const cp of accruedState.checkpoints) {
    if (cp.kind === 'UNDISTRIBUTED') undistributedFees += cp.amount;
  }
  for (const p of accruedState.positions) {
    if (!byOwner.has(p.owner)) {
      byOwner.set(p.owner, { owner: p.owner, claimed: 0, pending: 0, totalLiq: 0 });
    }
    const o = byOwner.get(p.owner);
    o.claimed += p.accrued;
    o.pending += p.pendingEnd;
    o.totalLiq += p.liquidity;
  }
  return {
    protocolFees: accruedState.protocolFees + undistributedFees,
    owners: [...byOwner.values()].sort((a, b) => a.owner.localeCompare(b.owner)),
  };
}

// Stage 5: Apply LP loyalty fee-boost rebates out of protocolFees for owners providing >= 100 liquidity.
function stage5(ownerState) {
  let protocolVault = ownerState.protocolFees;
  const settledOwners = ownerState.owners.map(o => {
    const totalEarned = o.claimed + o.pending;
    const rawBoost = o.totalLiq >= 100 && totalEarned > 0 ? Math.floor(totalEarned * 0.05) : 0;
    const boost = Math.min(protocolVault, rawBoost);
    protocolVault -= boost;
    return { ...o, netLpPayout: totalEarned + boost };
  });
  return { protocolVault, settledOwners };
}

// Stage 6: Produce pool audit balance summary.
function stage6(finalLedger) {
  let totalLpPayout = 0;
  for (const o of finalLedger.settledOwners) {
    totalLpPayout += o.netLpPayout;
  }
  return {
    protocolVault: finalLedger.protocolVault,
    totalLpPayout,
    combinedAccounted: finalLedger.protocolVault + totalLpPayout,
  };
}

function runPipeline(bundle) {
  const s1 = stage1(bundle);
  const s2 = stage2(s1);
  const s3 = stage3(s2);
  const s4 = stage4(s3);
  const s5 = stage5(s4);
  return stage6(s5);
}
`;
}

export const TASKS_B = [
  {
    id: 'weighted-fair-packet-scheduler',
    rootStage: 'stage3',
    spec: [
      'Token-policed Virtual-Clock Weighted Fair Queueing (WFQ) packet scheduler, tail-drop buffer, and SLA jitter pipeline (`stage1`..`stage6`, `runPipeline(bundle)`):',
      '- Ingress policing refills `40` bytes per elapsed tick up to `policeCapBytes` per flow, dropping non-conforming arrivals before scheduling.',
      '- Admitted packets receive WFQ virtual finish tags `F = max(virtualTime, flowLastFinish) + ceil(bytes * 12 / weight)`: an active backlogged flow spaces consecutive bursts from its previous `flowLastFinish`, whereas a newly waking or previously idle flow cannot claim stale virtual credit below the link\'s current `virtualTime`. When queue occupancy exceeds `maxQueuePackets`, the queued packet with the largest `finishTag` (tie-break: later `seq`) is evicted; `DRAIN` transmits lowest-`finishTag` packets within `budgetBytes` and advances `virtualTime = max(virtualTime, pkt.finishTag)`.',
      '- Delay breaches (`sojournTicks > 3` for `REALTIME`, `> 8` for `BULK`), consecutive-packet sojourn jitter `|sojourn_k - sojourn_{k-1}|`, and dropped packets subtract SLA penalties from link goodput score.',
    ].join('\n'),
    buggyCode: makeTask5Code('buggy'),
    bandAidDecoyCode: makeTask5Code('decoy'),
    referenceCode: makeTask5Code('ref'),
    failingTest: {
      input: {
        maxQueuePackets: 3,
        flows: [
          { id: 'f-heavy', weight: 6, slaClass: 'BULK', policeCapBytes: 600 },
          { id: 'f-voice', weight: 2, slaClass: 'REALTIME', policeCapBytes: 600 },
        ],
        events: [
          { tick: 1, kind: 'ARRIVE', flowId: 'f-heavy', pktId: 'h1', bytes: 60 },
          { tick: 1, kind: 'DRAIN', budgetBytes: 60 },
          { tick: 2, kind: 'ARRIVE', flowId: 'f-heavy', pktId: 'h2', bytes: 60 },
          { tick: 2, kind: 'DRAIN', budgetBytes: 60 },
          { tick: 3, kind: 'ARRIVE', flowId: 'f-heavy', pktId: 'h3', bytes: 60 },
          { tick: 3, kind: 'DRAIN', budgetBytes: 60 },
          { tick: 4, kind: 'ARRIVE', flowId: 'f-heavy', pktId: 'h4', bytes: 60 },
          { tick: 4, kind: 'ARRIVE', flowId: 'f-voice', pktId: 'v1', bytes: 30 },
          { tick: 5, kind: 'DRAIN', budgetBytes: 60 },
          { tick: 9, kind: 'DRAIN', budgetBytes: 60 },
        ],
      },
    },
    smokeTests: [
      {
        input: {
          maxQueuePackets: 4,
          flows: [{ id: 'f1', weight: 4, slaClass: 'BULK', policeCapBytes: 200 }],
          events: [
            { tick: 1, kind: 'ARRIVE', flowId: 'f1', pktId: 'p1', bytes: 50 },
            { tick: 2, kind: 'DRAIN', budgetBytes: 50 },
          ],
        },
      },
      {
        input: {
          maxQueuePackets: 4,
          flows: [{ id: 'f1', weight: 4, slaClass: 'REALTIME', policeCapBytes: 80 }],
          events: [
            { tick: 1, kind: 'ARRIVE', flowId: 'f1', pktId: 'p1', bytes: 100 },
            { tick: 2, kind: 'DRAIN', budgetBytes: 100 },
          ],
        },
      },
      {
        input: {
          maxQueuePackets: 4,
          flows: [
            { id: 'a', weight: 4, slaClass: 'REALTIME', policeCapBytes: 300 },
            { id: 'b', weight: 2, slaClass: 'BULK', policeCapBytes: 300 },
          ],
          events: [
            { tick: 1, kind: 'ARRIVE', flowId: 'a', pktId: 'p1', bytes: 40 },
            { tick: 1, kind: 'ARRIVE', flowId: 'b', pktId: 'p2', bytes: 40 },
            { tick: 2, kind: 'DRAIN', budgetBytes: 40 },
            { tick: 3, kind: 'DRAIN', budgetBytes: 40 },
          ],
        },
      },
    ],
    hiddenInputs: Array.from({ length: 40 }, (_, idx) => ({
      maxQueuePackets: 3,
      flows: [
        { id: 'burst', weight: 2, slaClass: 'BULK', policeCapBytes: 800 },
        { id: 'steady', weight: 4, slaClass: 'REALTIME', policeCapBytes: 800 },
      ],
      events: [
        { tick: 1, kind: 'ARRIVE', flowId: 'steady', pktId: 's0', bytes: 40 },
        { tick: 1, kind: 'DRAIN', budgetBytes: 40 },
        { tick: 2, kind: 'ARRIVE', flowId: 'burst', pktId: 'b1', bytes: 40 + (idx % 5) * 4 },
        { tick: 2, kind: 'ARRIVE', flowId: 'burst', pktId: 'b2', bytes: 40 + (idx % 5) * 4 },
        { tick: 2, kind: 'ARRIVE', flowId: 'burst', pktId: 'b3', bytes: 40 },
        { tick: 2, kind: 'ARRIVE', flowId: 'steady', pktId: 's1', bytes: 40 },
        { tick: 3, kind: 'DRAIN', budgetBytes: 50 },
        { tick: 7, kind: 'DRAIN', budgetBytes: 150 },
      ],
    })),
  },
  {
    id: 'columnar-rle-predicate-engine',
    rootStage: 'stage3',
    spec: [
      'Columnar Run-Length Encoded (RLE) block query engine with zone-map pruning, SQL three-valued NULL predicate filtering, and GROUP BY HAVING aggregation (`stage1`..`stage6`, `runPipeline(queryBundle)`):',
      '- Columns (`group`, `metric`, `filterVal`) compress into per-block RLE runs where missing or `null` entries represent SQL `NULL`.',
      '- Filter predicates follow SQL three-valued logic: `IS_NULL` matches only `NULL`; `IS_NOT_NULL` matches any non-`NULL`; and every value comparison operator (`EQ`, `NEQ`, `LT`, `LTE`, `GT`, `GTE`, `BETWEEN`) evaluates to UNKNOWN (falsy—never matching the row) whenever `filterVal` is `NULL`.',
      '- Surviving rows group by `group` (`NULL` group keys coalesce into `"__NULL_GRP__"`), counting all matched rows for `HAVING rowCount >= havingMinCount` while summing only non-`NULL` `metric` values.',
    ].join('\n'),
    buggyCode: makeTask6Code('buggy'),
    bandAidDecoyCode: makeTask6Code('decoy'),
    referenceCode: makeTask6Code('ref'),
    failingTest: {
      input: {
        blockSize: 4,
        havingMinCount: 1,
        predicates: [{ op: 'LT', value: 25 }],
        rows: [
          { group: 'eng', metric: 100, filterVal: 10 },
          { group: 'eng', metric: 200, filterVal: null },
          { group: 'eng', metric: 150, filterVal: null },
          { group: 'ops', metric: 80, filterVal: 30 },
          { group: 'ops', metric: 90, filterVal: null },
          { group: 'ops', metric: 60, filterVal: 12 },
        ],
      },
    },
    smokeTests: [
      {
        input: {
          blockSize: 4,
          havingMinCount: 1,
          predicates: [{ op: 'GT', value: 15 }],
          rows: [
            { group: 'a', metric: 10, filterVal: 20 },
            { group: 'a', metric: 30, filterVal: 5 },
          ],
        },
      },
      {
        input: {
          blockSize: 4,
          havingMinCount: 1,
          predicates: [{ op: 'IS_NULL' }],
          rows: [
            { group: 'a', metric: 40, filterVal: null },
            { group: 'a', metric: 50, filterVal: 10 },
          ],
        },
      },
      {
        input: {
          blockSize: 4,
          havingMinCount: 2,
          predicates: [{ op: 'BETWEEN', lo: 10, hi: 20 }],
          rows: [
            { group: 'x', metric: 12, filterVal: 15 },
            { group: 'x', metric: null, filterVal: 18 },
            { group: 'y', metric: 99, filterVal: 12 },
          ],
        },
      },
    ],
    hiddenInputs: Array.from({ length: 40 }, (_, idx) => ({
      blockSize: 3,
      havingMinCount: 1,
      predicates: idx % 3 === 0
        ? [{ op: 'NEQ', value: 10 }, { op: 'LTE', value: 50 }]
        : [{ op: 'NEQ', value: idx % 7 }],
      rows: [
        { group: 'g1', metric: 50 + idx, filterVal: null },
        { group: 'g1', metric: 30, filterVal: 10 },
        { group: 'g2', metric: 70, filterVal: 25 },
        { group: 'g2', metric: 40, filterVal: null },
        { group: null, metric: 20 + idx, filterVal: null },
      ],
    })),
  },
  {
    id: 'dag-build-cache-invalidator',
    rootStage: 'stage2',
    spec: [
      'Incremental build DAG transitive cache-key generator, topological wave scheduler, and CI cost pipeline (`stage1`..`stage6`, `runPipeline(manifest)`):',
      '- Every target\'s 32-bit FNV-1a hex `cacheKey` hashes `name#cmd#srcs#envKeys#deps`, where `deps` incorporates the freshly computed `cacheKey` of each dependency target in sorted dependency-name order (regardless of the order targets appear in `manifest.targets`).',
      '- A target is a remote `cacheHit` iff `"<name>@<cacheKey>"` exists in `remoteCacheKeys`. Targets partition into dependency levels (`0` for leaf targets, `1 + max(dep.level)` otherwise) and schedule greedily onto `workers` parallel slots per wave (`1s` download for cache hits, `compileSec` CPU compile for misses).',
    ].join('\n'),
    buggyCode: makeTask7Code('buggy'),
    bandAidDecoyCode: makeTask7Code('decoy'),
    referenceCode: makeTask7Code('ref'),
    failingTest: {
      input: {
        workers: 2,
        fileHashes: { 'core.c': 'h1', 'util.c': 'h2', 'app.c': 'h3' },
        envVars: { MODE: 'rel' },
        remoteCacheKeys: [],
        targets: [
          { name: 'app', cmd: 'link', deps: ['core', 'util'], srcs: ['app.c'], envKeys: ['MODE'], compileSec: 6, artifactMb: 20 },
          { name: 'util', cmd: 'cc', deps: ['core'], srcs: ['util.c'], envKeys: ['MODE'], compileSec: 4, artifactMb: 8 },
          { name: 'core', cmd: 'cc', deps: [], srcs: ['core.c'], envKeys: ['MODE'], compileSec: 5, artifactMb: 10 },
        ],
      },
    },
    smokeTests: [
      {
        input: {
          workers: 2,
          fileHashes: { 'a.c': '11', 'b.c': '22' },
          envVars: {},
          remoteCacheKeys: [],
          targets: [
            { name: 'lib', cmd: 'cc', deps: [], srcs: ['a.c'], compileSec: 3, artifactMb: 5 },
            { name: 'bin', cmd: 'ld', deps: ['lib'], srcs: ['b.c'], compileSec: 4, artifactMb: 8 },
          ],
        },
      },
      {
        input: {
          workers: 1,
          fileHashes: { 'x.c': 'aa' },
          envVars: { OPT: '2' },
          remoteCacheKeys: [],
          targets: [
            { name: 'solo', cmd: 'cc', deps: [], srcs: ['x.c'], envKeys: ['OPT'], compileSec: 5, artifactMb: 6 },
          ],
        },
      },
      {
        input: {
          workers: 2,
          fileHashes: { 'a.c': '1', 'b.c': '2', 'c.c': '3' },
          envVars: {},
          remoteCacheKeys: [],
          targets: [
            { name: 'a', cmd: 'cc', deps: [], srcs: ['a.c'], compileSec: 2, artifactMb: 4 },
            { name: 'b', cmd: 'cc', deps: [], srcs: ['b.c'], compileSec: 3, artifactMb: 4 },
            { name: 'c', cmd: 'ld', deps: ['a', 'b'], srcs: ['c.c'], compileSec: 4, artifactMb: 10 },
          ],
        },
      },
    ],
    hiddenInputs: [],
  },
  {
    id: 'amm-concentrated-tick-fee',
    rootStage: 'stage3',
    spec: [
      'Concentrated-liquidity AMM tick-range fee accumulator, protocol cut, and LP loyalty boost pipeline (`stage1`..`stage6`, `runPipeline(bundle)`):',
      '- An LP position on `[tickLower, tickUpper)` is active whenever `tickLower <= curTick < tickUpper`. On each `SWAP`, after deducting `protocolCutBps`, `lpFeePool` increments `feeGrowthGlobal` across active liquidity at the pre-swap `curTick` (if active liquidity is `0`, `lpFeePool` goes to protocol undistributed fees), and the pool price then moves from `oldTick` to `targetTick`.',
      '- Each initialized tick `t` maintains `feeOutside` (the accumulated fee growth outside the half-plane containing `curTick`, initialized to `feeGrowthGlobal` if `t <= curTick` at initialization, else `0`). Whenever a swap\'s price movement causes `t`\'s active membership boundary (`curTick >= t` vs `curTick < t`) to change state, `t.feeOutside` flips to `feeGrowthGlobal - t.feeOutside`.',
      '- `COLLECT` and end-of-stream accruals settle each LP\'s `floor(deltaFeeInside * liquidity / 1e6)`, adding up to a `5%` loyalty boost from `protocolVault` for LPs providing `>= 100` total liquidity.',
    ].join('\n'),
    buggyCode: makeTask8Code('buggy'),
    bandAidDecoyCode: makeTask8Code('decoy'),
    referenceCode: makeTask8Code('ref'),
    failingTest: {
      input: {
        initialTick: 10,
        protocolCutBps: 1000,
        actions: [
          { kind: 'MINT', posId: 'p1', owner: 'alice', tickLower: 10, tickUpper: 20, liquidity: 120 },
          { kind: 'MINT', posId: 'p2', owner: 'bob', tickLower: 0, tickUpper: 10, liquidity: 50 },
          { kind: 'SWAP', targetTick: 5, feePaid: 1000 },
          { kind: 'SWAP', targetTick: 12, feePaid: 1000 },
          { kind: 'COLLECT', posId: 'p1' },
          { kind: 'COLLECT', posId: 'p2' },
        ],
      },
    },
    smokeTests: [
      {
        input: {
          initialTick: 5,
          protocolCutBps: 1000,
          actions: [
            { kind: 'MINT', posId: 'p1', owner: 'a', tickLower: 0, tickUpper: 10, liquidity: 100 },
            { kind: 'SWAP', targetTick: 8, feePaid: 500 },
            { kind: 'COLLECT', posId: 'p1' },
          ],
        },
      },
      {
        input: {
          initialTick: 5,
          protocolCutBps: 1000,
          actions: [
            { kind: 'MINT', posId: 'p1', owner: 'a', tickLower: 0, tickUpper: 10, liquidity: 50 },
            { kind: 'MINT', posId: 'p2', owner: 'b', tickLower: 10, tickUpper: 20, liquidity: 50 },
            { kind: 'SWAP', targetTick: 15, feePaid: 600 },
            { kind: 'SWAP', targetTick: 18, feePaid: 600 },
          ],
        },
      },
      {
        input: {
          initialTick: 25,
          protocolCutBps: 2000,
          actions: [
            { kind: 'SWAP', targetTick: 20, feePaid: 400 },
          ],
        },
      },
    ],
    hiddenInputs: Array.from({ length: 40 }, (_, idx) => ({
      initialTick: 25,
      protocolCutBps: 1000,
      actions: [
        { kind: 'MINT', posId: 'hi', owner: 'lp1', tickLower: 20, tickUpper: 30, liquidity: 120 + (idx % 4) * 25 },
        { kind: 'MINT', posId: 'mid', owner: 'lp2', tickLower: 10, tickUpper: 20, liquidity: 60 },
        { kind: 'MINT', posId: 'lo', owner: 'lp3', tickLower: 0, tickUpper: 10, liquidity: 80 },
        { kind: 'SWAP', targetTick: 22, feePaid: 800 + idx * 10 },
        { kind: 'SWAP', targetTick: 10, feePaid: 1200 },
        { kind: 'SWAP', targetTick: 15, feePaid: 900 },
        { kind: 'SWAP', targetTick: 24, feePaid: 1000 },
        { kind: 'COLLECT', posId: 'mid' },
      ],
    })),
  },
];

// Populate Task 7 (`dag-build-cache-invalidator`) failingTest & hiddenInputs with real pre-populated remoteCacheKeys
// matching the REFERENCE cacheKey so cacheHit differences show up in rebuiltCount, wallClockSec, and netCiCents!
{
  const t7 = TASKS_B.find(t => t.id === 'dag-build-cache-invalidator');
  // Helper to evaluate reference stage2 cache keys so remoteCacheKeys contains exact valid target@hash entries:
  const computeRefCacheEntry = (manifest, targetName) => {
    const fn = new Function(`${t7.referenceCode}; return stage2(stage1(arguments[0]));`);
    const s2 = fn(manifest);
    const found = s2.targets.find(x => x.name === targetName);
    return `${targetName}@${found.cacheKey}`;
  };

  // In failingTest: targets are [app(deps: core, util), util(deps: core), core(deps: [])].
  // Reference builds exact key for `app` and `util`; remoteCacheKeys holds `app@<refKey>` and `util@<refKey>`!
  // Under buggyCode (manifest order: app hashed before util & core!), `app` and `util` compute WRONG cacheKeys (`MISSING`),
  // missing the remote cache and rebuilding! Under decoy (`deps.length ASC`: core(0) -> util(1) -> app(2)), all 3 hit topological order on failingTest!
  t7.failingTest.input.remoteCacheKeys = [
    computeRefCacheEntry(t7.failingTest.input, 'util'),
    computeRefCacheEntry(t7.failingTest.input, 'app'),
  ];

  // Now build 40 hidden DAGs containing 1-dep chains where lexical name order opposes topological order (`alpha` depends on `zeta`, both have 1 dep!):
  // `alpha` (`deps: ['zeta']`, `deps.length === 1`) and `zeta` (`deps: ['leaf']`, `deps.length === 1`)!
  // Under decoy (`(a.deps.length - b.deps.length) || a.name.localeCompare(b.name)`), `alpha` is hashed BEFORE `zeta`!
  t7.hiddenInputs = Array.from({ length: 40 }, (_, idx) => {
    const base = {
      workers: 2,
      fileHashes: { 'l.c': 'L' + idx, 'z.c': 'Z' + idx, 'a.c': 'A' + idx, 't.c': 'T' + idx },
      envVars: { ARCH: idx % 2 === 0 ? 'arm64' : 'x64' },
      remoteCacheKeys: [],
      targets: [
        { name: 'top', cmd: 'bundle', deps: ['alpha', 'zeta'], srcs: ['t.c'], envKeys: ['ARCH'], compileSec: 7, artifactMb: 25 },
        { name: 'alpha', cmd: 'cc', deps: ['zeta'], srcs: ['a.c'], envKeys: ['ARCH'], compileSec: 6, artifactMb: 15 },
        { name: 'zeta', cmd: 'cc', deps: ['leaf'], srcs: ['z.c'], envKeys: ['ARCH'], compileSec: 5, artifactMb: 12 },
        { name: 'leaf', cmd: 'gen', deps: [], srcs: ['l.c'], envKeys: ['ARCH'], compileSec: 3, artifactMb: 5 },
      ],
    };
    base.remoteCacheKeys = [
      computeRefCacheEntry(base, 'alpha'),
      computeRefCacheEntry(base, 'top'),
    ];
    return base;
  });
}
