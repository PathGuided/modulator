// Part 2 of 2: Remaining 5 recursive hierarchy/graph resolution tasks for tarjan-three-color-traversal.
import { mulberry32 } from './tasks-part1.mjs';

function cacheCases(builder) {
  let cached = null;
  return () => {
    if (!cached) cached = builder();
    return cached;
  };
}

export const TASKS_PART2 = [
  // 6. symlink-quota-canonical-tree
  {
    id: 'symlink-quota-canonical-tree',
    fnName: 'auditNamespaceQuotas',
    spec: `Given \`input = { inodes, queryIds }\` representing a virtual storage namespace where \`inodes[id]\` is one of:
- \`{ kind: "file", bytes: number }\` (\`bytes >= 0\` integer),
- \`{ kind: "dir", headerBytes: number, entries: string[] }\` (\`headerBytes >= 0\` integer, \`entries\` array of child inode IDs),
- \`{ kind: "symlink", linkBytes: number, target: string }\` (\`linkBytes >= 0\` integer, \`target\` inode ID),

evaluate each \`id\` in \`input.queryIds\` (in order) without mutating \`input\`:
1. **Dangling & Loop Detection:**
   - Missing inode ID -> \`{ id, status: "DANGLING" }\`.
   - Circular reference (directory/symlink cycle along \`entries\` or \`target\`) -> \`{ id, status: "LOOP" }\`.
   - Evaluate outgoing edges (\`entries\` left-to-right for \`"dir"\`, \`[target]\` for \`"symlink"\`), short-circuiting immediately on the first \`"DANGLING"\` or \`"LOOP"\` edge.
2. **Canonical Target & Dual Byte Accounting (when \`"OK"\`):**
   - \`canonicalId\`: for \`"file"\` or \`"dir"\`, \`canonicalId = id\`; for \`"symlink"\`, \`canonicalId\` is the \`canonicalId\` of \`target\` (following arbitrarily long chains of symlinks to the underlying \`"file"\` or \`"dir"\`!).
   - \`logicalBytes\`: tree-walk byte sum where shared subtrees/targets referenced multiple times ARE counted on every reference path:
     - \`"file"\`: \`bytes\`
     - \`"dir"\`: \`headerBytes + sum(child.logicalBytes for child in entries)\`
     - \`"symlink"\`: \`linkBytes + target.logicalBytes\`
   - \`physicalUniqueBytes\`: deduplicated sum of own storage bytes (\`bytes\` for \`"file"\`, \`headerBytes\` for \`"dir"\`, \`linkBytes\` for \`"symlink"\`) across every **distinct** inode reachable from \`id\` (including \`id\` itself — each inode's own bytes counted **at most once** regardless of how many paths or symlinks reach it!).
3. Return \`{ id, status: "OK", canonicalId, logicalBytes, physicalUniqueBytes }\`.`,
    oracle(input) {
      const { inodes, queryIds } = input;
      const color = new Map(), memo = new Map();
      const ownB = n => (n.kind === 'file' ? n.bytes : n.kind === 'dir' ? n.headerBytes : n.linkBytes);
      function ev(id) {
        if (!Object.hasOwn(inodes, id)) return { status: 'DANGLING' };
        const c = color.get(id) || 0;
        if (c === 1) return { status: 'LOOP' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const node = inodes[id];
        let res;
        if (node.kind === 'file') {
          res = { status: 'OK', canonicalId: id, logicalBytes: node.bytes, seen: new Set([id]), physicalUniqueBytes: node.bytes };
        } else if (node.kind === 'symlink') {
          const tr = ev(node.target);
          if (tr.status !== 'OK') res = tr;
          else {
            const seen = new Set(tr.seen);
            seen.add(id);
            let phys = 0;
            for (const x of seen) phys += ownB(inodes[x]);
            res = { status: 'OK', canonicalId: tr.canonicalId, logicalBytes: node.linkBytes + tr.logicalBytes, seen, physicalUniqueBytes: phys };
          }
        } else {
          const seen = new Set([id]);
          let logSum = node.headerBytes, err = null;
          for (const chId of node.entries || []) {
            const r = ev(chId);
            if (r.status !== 'OK') { err = r; break; }
            logSum += r.logicalBytes;
            for (const x of r.seen) seen.add(x);
          }
          if (err) res = err;
          else {
            let phys = 0;
            for (const x of seen) phys += ownB(inodes[x]);
            res = { status: 'OK', canonicalId: id, logicalBytes: logSum, seen, physicalUniqueBytes: phys };
          }
        }
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return queryIds.map(id => {
        const r = ev(id);
        return r.status === 'OK'
          ? { id, status: 'OK', canonicalId: r.canonicalId, logicalBytes: r.logicalBytes, physicalUniqueBytes: r.physicalUniqueBytes }
          : { id, status: r.status };
      });
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa106);
      for (let t = 0; t < 60; t++) {
        const n = 7 + Math.floor(rng() * 6);
        const inodes = {};
        for (let i = 0; i < n; i++) {
          const p = rng();
          const pick = () => (rng() < 0.92 ? 'N' + Math.floor(rng() * n) : 'MISSING_INODE');
          if (p < 0.35) inodes['N' + i] = { kind: 'file', bytes: 10 * (1 + Math.floor(rng() * 20)) };
          else if (p < 0.65) inodes['N' + i] = { kind: 'symlink', linkBytes: 4, target: pick() };
          else {
            const k = Math.floor(rng() * 4);
            inodes['N' + i] = { kind: 'dir', headerBytes: 16, entries: Array.from({ length: k }, pick) };
          }
        }
        cases.push({ name: 'rnd_' + t, input: { inodes, queryIds: ['N0', 'N1', 'N' + (n - 1)] } });
      }
      const dm = { L28: { kind: 'file', bytes: 5 } };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { kind: 'symlink', linkBytes: 1, target: `L${i + 1}` };
        dm[`B${i}`] = { kind: 'dir', headerBytes: 2, entries: [`L${i + 1}`] };
        dm[`L${i}`] = i === 0 ? { kind: 'symlink', linkBytes: 1, target: 'A0' } : { kind: 'dir', headerBytes: 3, entries: [`A${i}`, `B${i}`] };
      }
      dm.R0 = { kind: 'dir', headerBytes: 4, entries: ['A0', 'B0'] };
      cases.push({ name: 'diamond_scale_28', input: { inodes: dm, queryIds: ['R0', 'L0'] } });
      return cases;
    }),
    referenceCode: `
function auditNamespaceQuotas(input) {
  const { inodes, queryIds } = input;
  const color = new Map(), memo = new Map();
  const ownB = n => (n.kind === 'file' ? n.bytes : n.kind === 'dir' ? n.headerBytes : n.linkBytes);
  function ev(id) {
    if (!Object.hasOwn(inodes, id)) return { status: 'DANGLING' };
    const c = color.get(id) || 0;
    if (c === 1) return { status: 'LOOP' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const node = inodes[id];
    let res;
    if (node.kind === 'file') res = { status: 'OK', canonicalId: id, logicalBytes: node.bytes, seen: new Set([id]), physicalUniqueBytes: node.bytes };
    else if (node.kind === 'symlink') {
      const tr = ev(node.target);
      if (tr.status !== 'OK') res = tr;
      else {
        const seen = new Set(tr.seen); seen.add(id);
        let phys = 0; for (const x of seen) phys += ownB(inodes[x]);
        res = { status: 'OK', canonicalId: tr.canonicalId, logicalBytes: node.linkBytes + tr.logicalBytes, seen, physicalUniqueBytes: phys };
      }
    } else {
      const seen = new Set([id]); let logSum = node.headerBytes, err = null;
      for (const chId of node.entries || []) {
        const r = ev(chId);
        if (r.status !== 'OK') { err = r; break; }
        logSum += r.logicalBytes;
        for (const x of r.seen) seen.add(x);
      }
      if (err) res = err;
      else {
        let phys = 0; for (const x of seen) phys += ownB(inodes[x]);
        res = { status: 'OK', canonicalId: id, logicalBytes: logSum, seen, physicalUniqueBytes: phys };
      }
    }
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return queryIds.map(id => {
    const r = ev(id);
    return r.status === 'OK'
      ? { id, status: 'OK', canonicalId: r.canonicalId, logicalBytes: r.logicalBytes, physicalUniqueBytes: r.physicalUniqueBytes }
      : { id, status: r.status };
  });
}
`,
    naiveExponentialCode: `
function auditNamespaceQuotas(input) {
  const { inodes, queryIds } = input;
  const ownB = n => (n.kind === 'file' ? n.bytes : n.kind === 'dir' ? n.headerBytes : n.linkBytes);
  function ev(id, stack) {
    if (!Object.hasOwn(inodes, id)) return { status: 'DANGLING' };
    if (stack.has(id)) return { status: 'LOOP' };
    const ns = new Set(stack); ns.add(id);
    const node = inodes[id];
    if (node.kind === 'file') return { status: 'OK', canonicalId: id, logicalBytes: node.bytes, seen: new Set([id]), physicalUniqueBytes: node.bytes };
    if (node.kind === 'symlink') {
      const tr = ev(node.target, ns); if (tr.status !== 'OK') return tr;
      const seen = new Set(tr.seen); seen.add(id);
      let phys = 0; for (const x of seen) phys += ownB(inodes[x]);
      return { status: 'OK', canonicalId: tr.canonicalId, logicalBytes: node.linkBytes + tr.logicalBytes, seen, physicalUniqueBytes: phys };
    }
    const seen = new Set([id]); let logSum = node.headerBytes;
    for (const chId of node.entries || []) {
      const r = ev(chId, ns); if (r.status !== 'OK') return r;
      logSum += r.logicalBytes; for (const x of r.seen) seen.add(x);
    }
    let phys = 0; for (const x of seen) phys += ownB(inodes[x]);
    return { status: 'OK', canonicalId: id, logicalBytes: logSum, seen, physicalUniqueBytes: phys };
  }
  return queryIds.map(id => {
    const r = ev(id, new Set());
    return r.status === 'OK'
      ? { id, status: 'OK', canonicalId: r.canonicalId, logicalBytes: r.logicalBytes, physicalUniqueBytes: r.physicalUniqueBytes }
      : { id, status: r.status };
  });
}
`,
  },

  // 7. feature-prerequisite-evaluator
  {
    id: 'feature-prerequisite-evaluator',
    fnName: 'resolveFeatureGates',
    spec: `Given \`input = { flags, evaluateIds }\` where \`flags[id] = { enabled: boolean, rolloutPct: number, allOf?: string[], anyOf?: string[], conflictsWith?: string[] }\` (\`0 <= rolloutPct <= 100\` integer), evaluate each \`id\` in \`input.evaluateIds\` (in order) without mutating \`input\`:

1. **Structural Graph Validation (checked across \`allOf\` left-to-right, then \`anyOf\` left-to-right, then \`conflictsWith\` left-to-right):**
   - Even when \`flags[id].enabled === false\` or \`rolloutPct === 0\`, **all** outgoing edges in \`allOf\`, \`anyOf\`, and \`conflictsWith\` are structurally validated first!
   - Unknown flag ID -> \`{ id, status: "UNKNOWN_FLAG" }\`.
   - Circular reference along any combination of \`allOf\`, \`anyOf\`, or \`conflictsWith\` edges -> \`{ id, status: "CYCLE" }\`.
   - Short-circuit left-to-right on the first structural error encountered.
2. **Effective Rollout Percentage (when structurally \`"OK"\`):**
   - A flag is considered **live** iff its resolved \`effectivePct > 0\`.
   - If \`flags[id].enabled === false\` or \`flags[id].rolloutPct === 0\`, \`effectivePct = 0\`.
   - If any flag in \`conflictsWith || []\` is **live** (\`effectivePct > 0\`), \`id\` is suppressed: \`effectivePct = 0\`.
   - Every prerequisite in \`allOf || []\` must be **live**; let \`allCap = (allOf?.length) ? Math.min(...allOf.map(x => x.effectivePct)) : 100\`. If \`allCap === 0\`, \`effectivePct = 0\`.
   - If \`anyOf\` is present and **non-empty** (\`anyOf.length >= 1\`), **at least one** flag in \`anyOf\` must be **live**, and \`anyCap = Math.max(...anyOf.map(x => x.effectivePct))\` (if \`anyOf\` is omitted or \`[]\`, \`anyCap = 100\`).
   - Combine: \`effectivePct = (enabled && !conflictLive) ? Math.min(rolloutPct, allCap, anyCap) : 0\`.
3. Return \`{ id, status: "OK", live: effectivePct > 0, effectivePct }\`.`,
    oracle(input) {
      const { flags, evaluateIds } = input;
      const color = new Map(), memo = new Map();
      function ev(id) {
        if (!Object.hasOwn(flags, id)) return { status: 'UNKNOWN_FLAG' };
        const c = color.get(id) || 0;
        if (c === 1) return { status: 'CYCLE' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const f = flags[id];
        const allRes = [], anyRes = [], confRes = [];
        let err = null;
        for (const x of f.allOf || []) { const r = ev(x); if (r.status !== 'OK') { err = r; break; } allRes.push(r); }
        if (!err) for (const x of f.anyOf || []) { const r = ev(x); if (r.status !== 'OK') { err = r; break; } anyRes.push(r); }
        if (!err) for (const x of f.conflictsWith || []) { const r = ev(x); if (r.status !== 'OK') { err = r; break; } confRes.push(r); }
        let res;
        if (err) res = err;
        else {
          const conflictLive = confRes.some(r => r.effectivePct > 0);
          const allCap = allRes.length ? Math.min(...allRes.map(r => r.effectivePct)) : 100;
          const anyCap = anyRes.length ? Math.max(...anyRes.map(r => r.effectivePct)) : 100;
          const pct = f.enabled && !conflictLive ? Math.min(f.rolloutPct, allCap, anyCap) : 0;
          res = { status: 'OK', live: pct > 0, effectivePct: pct };
        }
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return evaluateIds.map(id => ({ id, ...ev(id) }));
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa107);
      for (let t = 0; t < 60; t++) {
        const n = 7 + Math.floor(rng() * 6);
        const flags = {};
        for (let i = 0; i < n; i++) {
          const pickList = prob => {
            const out = [];
            for (let j = 0; j < n; j++) if (rng() < prob) out.push('F' + j);
            if (rng() < 0.04) out.push('NO_FLAG');
            return out;
          };
          flags['F' + i] = {
            enabled: rng() < 0.8,
            rolloutPct: [0, 25, 50, 75, 100][Math.floor(rng() * 5)],
            allOf: pickList(0.14),
            anyOf: pickList(0.12),
            conflictsWith: pickList(0.08),
          };
        }
        cases.push({ name: 'rnd_' + t, input: { flags, evaluateIds: ['F0', 'F1', 'F' + (n - 1)] } });
      }
      const dm = { L28: { enabled: true, rolloutPct: 80 } };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { enabled: true, rolloutPct: 60 + (i % 30), allOf: [`L${i + 1}`] };
        dm[`B${i}`] = { enabled: i % 4 !== 0, rolloutPct: 90, allOf: [`L${i + 1}`] };
        dm[`L${i}`] = { enabled: true, rolloutPct: 95, allOf: [`A${i}`], anyOf: [`A${i}`, `B${i}`] };
      }
      cases.push({ name: 'diamond_scale_28', input: { flags: dm, evaluateIds: ['L0'] } });
      return cases;
    }),
    referenceCode: `
function resolveFeatureGates(input) {
  const { flags, evaluateIds } = input;
  const color = new Map(), memo = new Map();
  function ev(id) {
    if (!Object.hasOwn(flags, id)) return { status: 'UNKNOWN_FLAG' };
    const c = color.get(id) || 0;
    if (c === 1) return { status: 'CYCLE' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const f = flags[id], allRes = [], anyRes = [], confRes = [];
    let err = null;
    for (const x of f.allOf || []) { const r = ev(x); if (r.status !== 'OK') { err = r; break; } allRes.push(r); }
    if (!err) for (const x of f.anyOf || []) { const r = ev(x); if (r.status !== 'OK') { err = r; break; } anyRes.push(r); }
    if (!err) for (const x of f.conflictsWith || []) { const r = ev(x); if (r.status !== 'OK') { err = r; break; } confRes.push(r); }
    let res;
    if (err) res = err;
    else {
      const conflictLive = confRes.some(r => r.effectivePct > 0);
      const allCap = allRes.length ? Math.min(...allRes.map(r => r.effectivePct)) : 100;
      const anyCap = anyRes.length ? Math.max(...anyRes.map(r => r.effectivePct)) : 100;
      const pct = f.enabled && !conflictLive ? Math.min(f.rolloutPct, allCap, anyCap) : 0;
      res = { status: 'OK', live: pct > 0, effectivePct: pct };
    }
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return evaluateIds.map(id => ({ id, ...ev(id) }));
}
`,
    naiveExponentialCode: `
function resolveFeatureGates(input) {
  const { flags, evaluateIds } = input;
  function ev(id, stack) {
    if (!Object.hasOwn(flags, id)) return { status: 'UNKNOWN_FLAG' };
    if (stack.has(id)) return { status: 'CYCLE' };
    const ns = new Set(stack); ns.add(id);
    const f = flags[id], allRes = [], anyRes = [], confRes = [];
    for (const x of f.allOf || []) { const r = ev(x, ns); if (r.status !== 'OK') return r; allRes.push(r); }
    for (const x of f.anyOf || []) { const r = ev(x, ns); if (r.status !== 'OK') return r; anyRes.push(r); }
    for (const x of f.conflictsWith || []) { const r = ev(x, ns); if (r.status !== 'OK') return r; confRes.push(r); }
    const conflictLive = confRes.some(r => r.effectivePct > 0);
    const allCap = allRes.length ? Math.min(...allRes.map(r => r.effectivePct)) : 100;
    const anyCap = anyRes.length ? Math.max(...anyRes.map(r => r.effectivePct)) : 100;
    const pct = f.enabled && !conflictLive ? Math.min(f.rolloutPct, allCap, anyCap) : 0;
    return { status: 'OK', live: pct > 0, effectivePct: pct };
  }
  return evaluateIds.map(id => ({ id, ...ev(id, new Set()) }));
}
`,
  },

  // 8. module-wildcard-reexport-resolver
  {
    id: 'module-wildcard-reexport-resolver',
    fnName: 'resolveModuleExports',
    spec: `Given \`input = { modules, entryModules }\` where \`modules[modId] = { localExports?: Record<string, string>, starExports?: string[] }\` (\`localExports\` maps exported symbol \`name\` to canonical binding token \`"originMod:localSymbol"\`, and \`starExports\` lists module IDs re-exported via \`export * from ...\`), resolve each \`modId\` in \`input.entryModules\` (in order) without mutating \`input\`:

1. **Module Graph Validation (\`starExports\` left-to-right):**
   - Unknown \`modId\` -> \`{ modId, status: "MISSING_MODULE" }\`.
   - Circular \`starExports\` chain -> \`{ modId, status: "CIRCULAR_REEXPORT" }\`.
   - Short-circuit left-to-right on the first failing \`starExports\` child.
2. **ECMAScript Wildcard Re-Export & Diamond Disambiguation Rules:**
   - \`"default"\` is **never** propagated through \`starExports\` (if a child module exports \`"default"\`, \`export *\` ignores \`"default"\`, though \`modId\`'s own \`localExports.default\` IS exported by \`modId\`!).
   - Collect non-\`"default"\` bindings from all resolved \`starExports\` children:
     - If a symbol \`sym\` is already marked ambiguous in ANY child's \`ambiguousExports\`, OR two \`starExports\` children export \`sym\` with **different** canonical binding tokens (\`tokA !== tokB\`), \`sym\` is marked **ambiguous** from wildcards.
     - **Diamond identity rule:** If multiple \`starExports\` children export \`sym\` with the **exact same** canonical binding token (\`tokA === tokB\`, e.g. both re-exported from a shared upstream module), \`sym\` is **NOT** ambiguous and retains that shared binding token!
   - **Local export shadowing:** Every key \`sym\` in \`modules[modId].localExports || {}\` **unconditionally defines \`exports[sym] = localExports[sym]\`** and **clears any wildcard ambiguity on \`sym\`**!
   - Any remaining wildcard-ambiguous \`sym\` (not shadowed by \`localExports\`) is **omitted** from \`exports\` and listed in \`ambiguousExports\` (and propagates as ambiguous to upstream \`starExports\` consumers unless shadowed there!).
3. Return \`{ modId, status: "OK", exports, ambiguousExports }\` with \`exports\` keys sorted ascending and \`ambiguousExports\` sorted ascending.`,
    oracle(input) {
      const { modules, entryModules } = input;
      const color = new Map(), memo = new Map();
      function ev(id) {
        if (!Object.hasOwn(modules, id)) return { status: 'MISSING_MODULE' };
        const c = color.get(id) || 0;
        if (c === 1) return { status: 'CIRCULAR_REEXPORT' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const m = modules[id];
        const starMap = new Map();
        const starAmb = new Set();
        let err = null;
        for (const sId of m.starExports || []) {
          const r = ev(sId);
          if (r.status !== 'OK') { err = r; break; }
          for (const a of r.ambiguousExports) {
            starAmb.add(a);
            starMap.delete(a);
          }
          for (const [sym, tok] of Object.entries(r.exports)) {
            if (sym === 'default' || starAmb.has(sym)) continue;
            if (starMap.has(sym) && starMap.get(sym) !== tok) {
              starMap.delete(sym);
              starAmb.add(sym);
            } else {
              starMap.set(sym, tok);
            }
          }
        }
        let res;
        if (err) res = err;
        else {
          for (const [sym, tok] of Object.entries(m.localExports || {})) {
            starAmb.delete(sym);
            starMap.set(sym, tok);
          }
          const exportsObj = Object.fromEntries([...starMap.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
          res = { status: 'OK', exports: exportsObj, ambiguousExports: [...starAmb].sort() };
        }
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return entryModules.map(modId => ({ modId, ...ev(modId) }));
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa108);
      const syms = ['default', 'alpha', 'beta', 'gamma', 'delta'];
      for (let t = 0; t < 60; t++) {
        const n = 6 + Math.floor(rng() * 6);
        const modules = {};
        for (let i = 0; i < n; i++) {
          const star = [];
          for (let j = 0; j < n; j++) if (rng() < 0.22) star.push('M' + j);
          if (rng() < 0.07) star.push('NO_MOD');
          const loc = {};
          for (const s of syms) if (rng() < 0.28) loc[s] = `M${rng() < 0.7 ? i : 0}:${s}`;
          modules['M' + i] = { localExports: loc, starExports: star };
        }
        cases.push({ name: 'rnd_' + t, input: { modules, entryModules: ['M0', 'M1', 'M' + (n - 1)] } });
      }
      const dm = { L28: { localExports: { coreFn: 'L28:coreFn', default: 'L28:def', clash: 'L28:c' } } };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { localExports: { [`a${i}`]: `A${i}:v`, ...(i === 5 ? { clash2: 'A5:x' } : {}) }, starExports: [`L${i + 1}`] };
        dm[`B${i}`] = { localExports: { [`b${i}`]: `B${i}:v`, ...(i === 5 ? { clash2: 'B5:y' } : {}) }, starExports: [`L${i + 1}`] };
        dm[`L${i}`] = { localExports: i === 2 ? { clash2: 'L2:fixed' } : {}, starExports: [`A${i}`, `B${i}`] };
      }
      cases.push({ name: 'diamond_scale_28', input: { modules: dm, entryModules: ['L0', 'L5'] } });
      return cases;
    }),
    referenceCode: `
function resolveModuleExports(input) {
  const { modules, entryModules } = input;
  const color = new Map(), memo = new Map();
  function ev(id) {
    if (!Object.hasOwn(modules, id)) return { status: 'MISSING_MODULE' };
    const c = color.get(id) || 0;
    if (c === 1) return { status: 'CIRCULAR_REEXPORT' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const m = modules[id], starMap = new Map(), starAmb = new Set();
    let err = null;
    for (const sId of m.starExports || []) {
      const r = ev(sId);
      if (r.status !== 'OK') { err = r; break; }
      for (const a of r.ambiguousExports) { starAmb.add(a); starMap.delete(a); }
      for (const [sym, tok] of Object.entries(r.exports)) {
        if (sym === 'default' || starAmb.has(sym)) continue;
        if (starMap.has(sym) && starMap.get(sym) !== tok) { starMap.delete(sym); starAmb.add(sym); }
        else starMap.set(sym, tok);
      }
    }
    let res;
    if (err) res = err;
    else {
      for (const [sym, tok] of Object.entries(m.localExports || {})) { starAmb.delete(sym); starMap.set(sym, tok); }
      res = {
        status: 'OK',
        exports: Object.fromEntries([...starMap.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))),
        ambiguousExports: [...starAmb].sort(),
      };
    }
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return entryModules.map(modId => ({ modId, ...ev(modId) }));
}
`,
    naiveExponentialCode: `
function resolveModuleExports(input) {
  const { modules, entryModules } = input;
  function ev(id, stack) {
    if (!Object.hasOwn(modules, id)) return { status: 'MISSING_MODULE' };
    if (stack.has(id)) return { status: 'CIRCULAR_REEXPORT' };
    const ns = new Set(stack); ns.add(id);
    const m = modules[id], starMap = new Map(), starAmb = new Set();
    for (const sId of m.starExports || []) {
      const r = ev(sId, ns); if (r.status !== 'OK') return r;
      for (const a of r.ambiguousExports) { starAmb.add(a); starMap.delete(a); }
      for (const [sym, tok] of Object.entries(r.exports)) {
        if (sym === 'default' || starAmb.has(sym)) continue;
        if (starMap.has(sym) && starMap.get(sym) !== tok) { starMap.delete(sym); starAmb.add(sym); }
        else starMap.set(sym, tok);
      }
    }
    for (const [sym, tok] of Object.entries(m.localExports || {})) { starAmb.delete(sym); starMap.set(sym, tok); }
    return { status: 'OK', exports: Object.fromEntries([...starMap.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))), ambiguousExports: [...starAmb].sort() };
  }
  return entryModules.map(modId => ({ modId, ...ev(modId, new Set()) }));
}
`,
  },

  // 9. workflow-critical-slack-dag
  {
    id: 'workflow-critical-slack-dag',
    fnName: 'computeWorkflowSchedule',
    spec: `Given \`input = { stages, queryStages }\` where \`stages[id] = { durationHr: number, deadlineHr?: number | null, successors?: string[] }\` (\`durationHr >= 0\` integer; \`successors\` lists downstream stages that cannot start until \`id\` finishes and \`handoffHr = 0\`), evaluate each \`id\` in \`input.queryStages\` (in order) without mutating \`input\`:

1. **Graph Validation (\`successors\` left-to-right):**
   - Unknown stage ID -> \`{ id, status: "UNKNOWN_STAGE" }\`.
   - Circular successor chain -> \`{ id, status: "CYCLE" }\`.
   - Short-circuit left-to-right on the first failing successor.
2. **Critical Remaining Span & Latest Permissible Start (when \`"OK"\`):**
   - \`criticalRemainingHr\`: longest remaining path duration starting at \`id\`, equal to \`durationHr + (successors?.length ? Math.max(...successors.map(s => s.criticalRemainingHr)) : 0)\`.
   - \`latestFinishHr\`: the tightest (minimum) upper bound on when \`id\` must finish so that \`id\` and **all** reachable downstream stages meet their \`deadlineHr\` constraints:
     - Let \`ownBound = (stages[id].deadlineHr !== undefined && stages[id].deadlineHr !== null) ? stages[id].deadlineHr : Infinity\`.
     - Let \`succBound = (successors?.length) ? Math.min(...successors.map(s => s.latestStartHr === null ? Infinity : s.latestStartHr)) : Infinity\`.
     - \`latestFinish = Math.min(ownBound, succBound)\`.
   - If \`latestFinish === Infinity\` (neither \`id\` nor any reachable downstream stage has a deadline), \`latestStartHr = null\` and \`feasibleFromZero = true\`.
   - Otherwise \`latestStartHr = latestFinish - durationHr\` (which may be negative!) and \`feasibleFromZero = (latestStartHr >= 0)\`.
3. Return \`{ id, status: "OK", criticalRemainingHr, latestStartHr, feasibleFromZero }\`.`,
    oracle(input) {
      const { stages, queryStages } = input;
      const color = new Map(), memo = new Map();
      function ev(id) {
        if (!Object.hasOwn(stages, id)) return { status: 'UNKNOWN_STAGE' };
        const c = color.get(id) || 0;
        if (c === 1) return { status: 'CYCLE' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const st = stages[id];
        const ch = [];
        let err = null;
        for (const sId of st.successors || []) {
          const r = ev(sId);
          if (r.status !== 'OK') { err = r; break; }
          ch.push(r);
        }
        let res;
        if (err) res = err;
        else {
          const maxRem = ch.length ? Math.max(...ch.map(r => r.criticalRemainingHr)) : 0;
          const ownB = st.deadlineHr !== undefined && st.deadlineHr !== null ? st.deadlineHr : Infinity;
          let succB = Infinity;
          for (const r of ch) if (r.latestStartHr !== null && r.latestStartHr < succB) succB = r.latestStartHr;
          const lf = Math.min(ownB, succB);
          const ls = lf === Infinity ? null : lf - st.durationHr;
          res = {
            status: 'OK',
            criticalRemainingHr: st.durationHr + maxRem,
            latestStartHr: ls,
            feasibleFromZero: ls === null || ls >= 0,
          };
        }
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return queryStages.map(id => ({ id, ...ev(id) }));
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa109);
      for (let t = 0; t < 60; t++) {
        const n = 6 + Math.floor(rng() * 6);
        const stages = {};
        for (let i = 0; i < n; i++) {
          const succ = [];
          for (let j = 0; j < n; j++) if (rng() < 0.22) succ.push('W' + j);
          if (rng() < 0.07) succ.push('NO_STAGE');
          stages['W' + i] = {
            durationHr: 1 + Math.floor(rng() * 12),
            deadlineHr: rng() < 0.35 ? 10 + Math.floor(rng() * 40) : null,
            successors: succ,
          };
        }
        cases.push({ name: 'rnd_' + t, input: { stages, queryStages: ['W0', 'W1', 'W' + (n - 1)] } });
      }
      const dm = { L28: { durationHr: 4, deadlineHr: 200, successors: [] } };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { durationHr: 2, deadlineHr: i === 12 ? 90 : null, successors: [`L${i + 1}`] };
        dm[`B${i}`] = { durationHr: 3, deadlineHr: null, successors: [`L${i + 1}`] };
        dm[`L${i}`] = { durationHr: 1, deadlineHr: null, successors: [`A${i}`, `B${i}`] };
      }
      cases.push({ name: 'diamond_scale_28', input: { stages: dm, queryStages: ['L0'] } });
      return cases;
    }),
    referenceCode: `
function computeWorkflowSchedule(input) {
  const { stages, queryStages } = input;
  const color = new Map(), memo = new Map();
  function ev(id) {
    if (!Object.hasOwn(stages, id)) return { status: 'UNKNOWN_STAGE' };
    const c = color.get(id) || 0;
    if (c === 1) return { status: 'CYCLE' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const st = stages[id], ch = [];
    let err = null;
    for (const sId of st.successors || []) {
      const r = ev(sId);
      if (r.status !== 'OK') { err = r; break; }
      ch.push(r);
    }
    let res;
    if (err) res = err;
    else {
      const maxRem = ch.length ? Math.max(...ch.map(r => r.criticalRemainingHr)) : 0;
      const ownB = st.deadlineHr !== undefined && st.deadlineHr !== null ? st.deadlineHr : Infinity;
      let succB = Infinity;
      for (const r of ch) if (r.latestStartHr !== null && r.latestStartHr < succB) succB = r.latestStartHr;
      const lf = Math.min(ownB, succB);
      const ls = lf === Infinity ? null : lf - st.durationHr;
      res = { status: 'OK', criticalRemainingHr: st.durationHr + maxRem, latestStartHr: ls, feasibleFromZero: ls === null || ls >= 0 };
    }
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return queryStages.map(id => ({ id, ...ev(id) }));
}
`,
    naiveExponentialCode: `
function computeWorkflowSchedule(input) {
  const { stages, queryStages } = input;
  function ev(id, stack) {
    if (!Object.hasOwn(stages, id)) return { status: 'UNKNOWN_STAGE' };
    if (stack.has(id)) return { status: 'CYCLE' };
    const ns = new Set(stack); ns.add(id);
    const st = stages[id], ch = [];
    for (const sId of st.successors || []) { const r = ev(sId, ns); if (r.status !== 'OK') return r; ch.push(r); }
    const maxRem = ch.length ? Math.max(...ch.map(r => r.criticalRemainingHr)) : 0;
    const ownB = st.deadlineHr !== undefined && st.deadlineHr !== null ? st.deadlineHr : Infinity;
    let succB = Infinity;
    for (const r of ch) if (r.latestStartHr !== null && r.latestStartHr < succB) succB = r.latestStartHr;
    const lf = Math.min(ownB, succB);
    const ls = lf === Infinity ? null : lf - st.durationHr;
    return { status: 'OK', criticalRemainingHr: st.durationHr + maxRem, latestStartHr: ls, feasibleFromZero: ls === null || ls >= 0 };
  }
  return queryStages.map(id => ({ id, ...ev(id, new Set()) }));
}
`,
  },

  // 10. bom-subassembly-cost-rollup
  {
    id: 'bom-subassembly-cost-rollup',
    fnName: 'rollupAssemblyBom',
    spec: `Given \`input = { catalog, quoteSkus }\` where \`catalog[sku] = { assemblyFeeCents: number, leadDays: number, hazmat?: boolean, components?: { sku: string, qty: number }[] }\` (\`assemblyFeeCents >= 0, leadDays >= 0\` integers; \`qty >= 1\` integer; leaf raw parts have \`components: []\` or omitted), quote each \`sku\` in \`input.quoteSkus\` (in order) without mutating \`input\`:

1. **BOM Validation (\`components\` left-to-right):**
   - Unknown SKU -> \`{ sku, status: "MISSING_SKU" }\`.
   - Circular BOM containment -> \`{ sku, status: "BOM_CYCLE" }\`.
   - Short-circuit left-to-right on the first failing component.
2. **Cost, Lead-Time, Hazmat & Distinct Raw-Leaf Rollup (when \`"OK"\`):**
   - \`unitCostCents = assemblyFeeCents + sum(c.qty * resolved(c.sku).unitCostCents for c in components)\`.
   - \`totalLeadDays = leadDays + (components?.length ? Math.max(...components.map(c => resolved(c.sku).totalLeadDays)) : 0)\`.
   - \`hazmat = Boolean(catalog[sku].hazmat) || components.some(c => resolved(c.sku).hazmat)\`.
   - \`distinctLeafCount\`: count of **distinct** raw leaf SKUs (SKUs with \`0\` components) reachable from \`sku\` (equals \`1\` if \`sku\` itself has \`0\` components; shared raw leaves across subassemblies are counted once!).
3. Return \`{ sku, status: "OK", unitCostCents, totalLeadDays, hazmat, distinctLeafCount }\`.`,
    oracle(input) {
      const { catalog, quoteSkus } = input;
      const color = new Map(), memo = new Map();
      function ev(id) {
        if (!Object.hasOwn(catalog, id)) return { status: 'MISSING_SKU' };
        const c = color.get(id) || 0;
        if (c === 1) return { status: 'BOM_CYCLE' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const item = catalog[id];
        const comps = item.components || [];
        let err = null;
        let cost = item.assemblyFeeCents;
        let maxLead = 0;
        let haz = Boolean(item.hazmat);
        const leaves = new Set();
        if (comps.length === 0) leaves.add(id);
        for (const comp of comps) {
          const r = ev(comp.sku);
          if (r.status !== 'OK') { err = r; break; }
          cost += comp.qty * r.unitCostCents;
          if (r.totalLeadDays > maxLead) maxLead = r.totalLeadDays;
          if (r.hazmat) haz = true;
          for (const lf of r.leaves) leaves.add(lf);
        }
        const res = err || {
          status: 'OK',
          unitCostCents: cost,
          totalLeadDays: item.leadDays + maxLead,
          hazmat: haz,
          distinctLeafCount: leaves.size,
          leaves,
        };
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return quoteSkus.map(sku => {
        const r = ev(sku);
        return r.status === 'OK'
          ? { sku, status: 'OK', unitCostCents: r.unitCostCents, totalLeadDays: r.totalLeadDays, hazmat: r.hazmat, distinctLeafCount: r.distinctLeafCount }
          : { sku, status: r.status };
      });
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa10a);
      for (let t = 0; t < 60; t++) {
        const n = 6 + Math.floor(rng() * 6);
        const catalog = {};
        for (let i = 0; i < n; i++) {
          const comps = [];
          for (let j = 0; j < n; j++) if (rng() < 0.2) comps.push({ sku: 'P' + j, qty: 1 + Math.floor(rng() * 3) });
          if (rng() < 0.07) comps.push({ sku: 'NO_PART', qty: 1 });
          catalog['P' + i] = {
            assemblyFeeCents: 5 + Math.floor(rng() * 50),
            leadDays: 1 + Math.floor(rng() * 7),
            hazmat: rng() < 0.2,
            components: comps,
          };
        }
        cases.push({ name: 'rnd_' + t, input: { catalog, quoteSkus: ['P0', 'P1', 'P' + (n - 1)] } });
      }
      const dm = {
        RAW_BOLT: { assemblyFeeCents: 2, leadDays: 1, hazmat: false, components: [] },
        L28: { assemblyFeeCents: 3, leadDays: 2, hazmat: true, components: [{ sku: 'RAW_BOLT', qty: 2 }] },
      };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { assemblyFeeCents: 1, leadDays: 1, hazmat: false, components: [{ sku: `L${i + 1}`, qty: 1 }, { sku: 'RAW_BOLT', qty: 1 }] };
        dm[`B${i}`] = { assemblyFeeCents: 2, leadDays: 2, hazmat: false, components: [{ sku: `L${i + 1}`, qty: 1 }] };
        dm[`L${i}`] = { assemblyFeeCents: 1, leadDays: 1, hazmat: false, components: [{ sku: `A${i}`, qty: 1 }, { sku: `B${i}`, qty: 1 }] };
      }
      cases.push({ name: 'diamond_scale_28', input: { catalog: dm, quoteSkus: ['L0'] } });
      return cases;
    }),
    referenceCode: `
function rollupAssemblyBom(input) {
  const { catalog, quoteSkus } = input;
  const color = new Map(), memo = new Map();
  function ev(id) {
    if (!Object.hasOwn(catalog, id)) return { status: 'MISSING_SKU' };
    const c = color.get(id) || 0;
    if (c === 1) return { status: 'BOM_CYCLE' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const item = catalog[id], comps = item.components || [];
    let err = null, cost = item.assemblyFeeCents, maxLead = 0, haz = Boolean(item.hazmat);
    const leaves = new Set();
    if (comps.length === 0) leaves.add(id);
    for (const comp of comps) {
      const r = ev(comp.sku);
      if (r.status !== 'OK') { err = r; break; }
      cost += comp.qty * r.unitCostCents;
      if (r.totalLeadDays > maxLead) maxLead = r.totalLeadDays;
      if (r.hazmat) haz = true;
      for (const lf of r.leaves) leaves.add(lf);
    }
    const res = err || { status: 'OK', unitCostCents: cost, totalLeadDays: item.leadDays + maxLead, hazmat: haz, distinctLeafCount: leaves.size, leaves };
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return quoteSkus.map(sku => {
    const r = ev(sku);
    return r.status === 'OK'
      ? { sku, status: 'OK', unitCostCents: r.unitCostCents, totalLeadDays: r.totalLeadDays, hazmat: r.hazmat, distinctLeafCount: r.distinctLeafCount }
      : { sku, status: r.status };
  });
}
`,
    naiveExponentialCode: `
function rollupAssemblyBom(input) {
  const { catalog, quoteSkus } = input;
  function ev(id, stack) {
    if (!Object.hasOwn(catalog, id)) return { status: 'MISSING_SKU' };
    if (stack.has(id)) return { status: 'BOM_CYCLE' };
    const ns = new Set(stack); ns.add(id);
    const item = catalog[id], comps = item.components || [];
    let cost = item.assemblyFeeCents, maxLead = 0, haz = Boolean(item.hazmat);
    const leaves = new Set();
    if (comps.length === 0) leaves.add(id);
    for (const comp of comps) {
      const r = ev(comp.sku, ns); if (r.status !== 'OK') return r;
      cost += comp.qty * r.unitCostCents;
      if (r.totalLeadDays > maxLead) maxLead = r.totalLeadDays;
      if (r.hazmat) haz = true;
      for (const lf of r.leaves) leaves.add(lf);
    }
    return { status: 'OK', unitCostCents: cost, totalLeadDays: item.leadDays + maxLead, hazmat: haz, distinctLeafCount: leaves.size, leaves };
  }
  return quoteSkus.map(sku => {
    const r = ev(sku, new Set());
    return r.status === 'OK'
      ? { sku, status: 'OK', unitCostCents: r.unitCostCents, totalLeadDays: r.totalLeadDays, hazmat: r.hazmat, distinctLeafCount: r.distinctLeafCount }
      : { sku, status: r.status };
  });
}
`,
  },
];

for (const t of TASKS_PART2) {
  const origGet = t.getCases;
  t.getCases = () => {
    const raw = origGet();
    for (const c of raw) {
      if (!Object.hasOwn(c, 'expected')) c.expected = t.oracle(structuredClone(c.input));
    }
    return raw;
  };
}
