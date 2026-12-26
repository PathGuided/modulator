// Part 1 of 2: First 5 recursive hierarchy/graph resolution tasks for tarjan-three-color-traversal.
// Strictly disjoint from scratch calibration probes (cal-x1*).

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cacheCases(builder) {
  let cached = null;
  return () => {
    if (!cached) cached = builder();
    return cached;
  };
}

export const TASKS_PART1 = [
  // 1. config-extends-precedence
  {
    id: 'config-extends-precedence',
    fnName: 'resolveConfigTargets',
    spec: `Given \`input = { configs, targetNames }\` where \`configs[name] = { extends?: string[], entries?: Record<string, string | number | boolean>, deleteKeys?: string[], finalKeys?: string[] }\`, evaluate every \`name\` in \`input.targetNames\` (in input order) without mutating \`input\` and return an array of result records:

1. **Lookup & \`extends\` Chain (evaluated left-to-right):**
   - If \`name\` (or any transitively extended config) is not an own key of \`configs\`, resolve to \`{ name, status: "UNKNOWN_CONFIG" }\`.
   - If resolving \`name\` encounters a circular \`extends\` chain (self-extension, mutual loop, or reaching any ancestor currently being resolved), resolve to \`{ name, status: "CYCLE" }\`.
   - If any parent in \`extends\` fails (\`"UNKNOWN_CONFIG"\`, \`"CYCLE"\`, or \`"FINAL_CONFLICT"\`), short-circuit left-to-right and propagate that exact \`status\` to \`name\`.
   - Merge resolved parents left-to-right into a working key-value map \`data\` and working locked-value map \`finals\`: for each key \`k\` in a parent's resolved \`data\` (in ascending UTF-16 key order), if \`k\` is already in \`finals\` with \`finals.get(k) !== parent.data[k]\`, fail immediately with \`{ name, status: "FINAL_CONFLICT" }\` (inheriting the exact same \`===\` primitive value for a final key via multiple shared parents is legal); otherwise set \`data[k] = parent.data[k]\`. Then copy all of that parent's final key bindings into \`finals\`.
2. **Local \`deleteKeys\`, \`entries\`, and \`finalKeys\` (applied after all parents succeed):**
   - First, scan \`deleteKeys || []\` sorted ascending: if \`k\` is in \`finals\`, fail with \`{ name, status: "FINAL_CONFLICT" }\`; otherwise delete \`data[k]\`.
   - Next, scan own keys of \`entries || {}\` sorted ascending: if \`k\` is in \`finals\` and \`finals.get(k) !== entries[k]\`, fail with \`{ name, status: "FINAL_CONFLICT" }\`; otherwise set \`data[k] = entries[k]\`.
   - Finally, for each \`fk\` in \`finalKeys || []\`, if \`fk\` is currently an own key of \`data\`, bind \`finals.set(fk, data[fk])\` (keys absent from \`data\` are ignored).
3. On success, resolve to \`{ name, status: "OK", data }\` with \`data\`'s own keys sorted in ascending UTF-16 order.`,
    oracle(input) {
      const { configs, targetNames } = input;
      const color = new Map(), memo = new Map();
      function evalCfg(id) {
        if (!Object.hasOwn(configs, id)) return { status: 'UNKNOWN_CONFIG' };
        const c = color.get(id) || 0;
        if (c === 1) return { status: 'CYCLE' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const cfg = configs[id];
        const data = {};
        const finals = new Map();
        let err = null;
        for (const pId of cfg.extends || []) {
          const r = evalCfg(pId);
          if (r.status !== 'OK') { err = { status: r.status }; break; }
          for (const k of Object.keys(r.data)) {
            if (finals.has(k) && finals.get(k) !== r.data[k]) { err = { status: 'FINAL_CONFLICT' }; break; }
            data[k] = r.data[k];
          }
          if (err) break;
          for (const [fk, fv] of r.finals) finals.set(fk, fv);
        }
        let res;
        if (err) res = err;
        else {
          for (const dk of [...(cfg.deleteKeys || [])].sort()) {
            if (finals.has(dk)) { err = { status: 'FINAL_CONFLICT' }; break; }
            delete data[dk];
          }
          if (!err) {
            for (const k of Object.keys(cfg.entries || {}).sort()) {
              const v = cfg.entries[k];
              if (finals.has(k) && finals.get(k) !== v) { err = { status: 'FINAL_CONFLICT' }; break; }
              data[k] = v;
            }
          }
          if (err) res = err;
          else {
            for (const fk of cfg.finalKeys || []) {
              if (Object.hasOwn(data, fk)) finals.set(fk, data[fk]);
            }
            const sortedData = Object.fromEntries(Object.keys(data).sort().map(k => [k, data[k]]));
            res = { status: 'OK', data: sortedData, finals: [...finals.entries()] };
          }
        }
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return targetNames.map(name => {
        const r = evalCfg(name);
        return r.status === 'OK' ? { name, status: 'OK', data: r.data } : { name, status: r.status };
      });
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa101);
      for (let t = 0; t < 60; t++) {
        const n = 6 + Math.floor(rng() * 6);
        const configs = {};
        for (let i = 0; i < n; i++) {
          const ext = [];
          for (let j = 0; j < n; j++) if (rng() < 0.22) ext.push('C' + j);
          if (rng() < 0.07) ext.push('MISSING_CFG');
          const entries = {};
          for (const k of ['host', 'port', 'tls', 'tier']) {
            if (rng() < 0.45) entries[k] = (i + t) % 3;
          }
          configs['C' + i] = {
            extends: ext,
            entries,
            deleteKeys: rng() < 0.22 ? ['tls'] : [],
            finalKeys: rng() < 0.25 ? ['host'] : [],
          };
        }
        const inp = { configs, targetNames: ['C0', 'C1', 'C' + (n - 1), 'NO_SUCH'] };
        cases.push({ name: 'rnd_' + t, input: inp });
      }
      // 28-layer shared diamond DAG (57 nodes, 2^28 = 268M paths)
      const dm = { L28: { entries: { rootPin: 'v1', level: 28 }, finalKeys: ['rootPin'] } };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { extends: [`L${i + 1}`], entries: { [`a${i}`]: i, side: 'A' } };
        dm[`B${i}`] = { extends: [`L${i + 1}`], entries: { [`b${i}`]: i, side: 'B' }, deleteKeys: i + 2 <= 27 ? [`a${i + 1}`] : [] };
        dm[`L${i}`] = { extends: [`A${i}`, `B${i}`], entries: { level: i } };
      }
      cases.push({ name: 'diamond_scale_28', input: { configs: dm, targetNames: ['L0'] } });
      return cases;
    }),
    referenceCode: `
function resolveConfigTargets(input) {
  const { configs, targetNames } = input;
  const color = new Map(), memo = new Map();
  function evalCfg(id) {
    if (!Object.hasOwn(configs, id)) return { status: 'UNKNOWN_CONFIG' };
    const c = color.get(id) || 0;
    if (c === 1) return { status: 'CYCLE' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const cfg = configs[id];
    const data = {};
    const finals = new Map();
    let err = null;
    for (const pId of cfg.extends || []) {
      const r = evalCfg(pId);
      if (r.status !== 'OK') { err = { status: r.status }; break; }
      for (const k of Object.keys(r.data)) {
        if (finals.has(k) && finals.get(k) !== r.data[k]) { err = { status: 'FINAL_CONFLICT' }; break; }
        data[k] = r.data[k];
      }
      if (err) break;
      for (const [fk, fv] of r.finals) finals.set(fk, fv);
    }
    let res;
    if (err) res = err;
    else {
      for (const dk of [...(cfg.deleteKeys || [])].sort()) {
        if (finals.has(dk)) { err = { status: 'FINAL_CONFLICT' }; break; }
        delete data[dk];
      }
      if (!err) {
        for (const k of Object.keys(cfg.entries || {}).sort()) {
          const v = cfg.entries[k];
          if (finals.has(k) && finals.get(k) !== v) { err = { status: 'FINAL_CONFLICT' }; break; }
          data[k] = v;
        }
      }
      if (err) res = err;
      else {
        for (const fk of cfg.finalKeys || []) if (Object.hasOwn(data, fk)) finals.set(fk, data[fk]);
        const sortedData = Object.fromEntries(Object.keys(data).sort().map(k => [k, data[k]]));
        res = { status: 'OK', data: sortedData, finals: [...finals.entries()] };
      }
    }
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return targetNames.map(name => {
    const r = evalCfg(name);
    return r.status === 'OK' ? { name, status: 'OK', data: r.data } : { name, status: r.status };
  });
}
`,
    naiveExponentialCode: `
function resolveConfigTargets(input) {
  const { configs, targetNames } = input;
  function evalCfg(id, stack) {
    if (!Object.hasOwn(configs, id)) return { status: 'UNKNOWN_CONFIG' };
    if (stack.has(id)) return { status: 'CYCLE' };
    const nextStack = new Set(stack); nextStack.add(id);
    const cfg = configs[id], data = {}, finals = new Map();
    for (const pId of cfg.extends || []) {
      const r = evalCfg(pId, nextStack);
      if (r.status !== 'OK') return { status: r.status };
      for (const k of Object.keys(r.data)) {
        if (finals.has(k) && finals.get(k) !== r.data[k]) return { status: 'FINAL_CONFLICT' };
        data[k] = r.data[k];
      }
      for (const [fk, fv] of r.finals) finals.set(fk, fv);
    }
    for (const dk of [...(cfg.deleteKeys || [])].sort()) {
      if (finals.has(dk)) return { status: 'FINAL_CONFLICT' };
      delete data[dk];
    }
    for (const k of Object.keys(cfg.entries || {}).sort()) {
      if (finals.has(k) && finals.get(k) !== cfg.entries[k]) return { status: 'FINAL_CONFLICT' };
      data[k] = cfg.entries[k];
    }
    for (const fk of cfg.finalKeys || []) if (Object.hasOwn(data, fk)) finals.set(fk, data[fk]);
    return { status: 'OK', data: Object.fromEntries(Object.keys(data).sort().map(k => [k, data[k]])), finals: [...finals.entries()] };
  }
  return targetNames.map(name => {
    const r = evalCfg(name, new Set());
    return r.status === 'OK' ? { name, status: 'OK', data: r.data } : { name, status: r.status };
  });
}
`,
  },

  // 2. build-target-failure-rollup
  {
    id: 'build-target-failure-rollup',
    fnName: 'planBuildTargets',
    spec: `Given \`input = { targets, requested }\` where \`targets[id] = { deps?: string[], compileMs: number, artifactBytes: number, broken?: boolean }\` (\`compileMs >= 0, artifactBytes >= 0\` integers), evaluate each \`id\` in \`input.requested\` (in order) without mutating \`input\`:

1. **Structural Dependency Check (\`deps\` evaluated left-to-right):**
   - If \`id\` (or any transitive dependency) is not an own key of \`targets\`, resolve to \`{ id, status: "MISSING_TARGET" }\`.
   - If \`id\` reaches a circular dependency chain, resolve to \`{ id, status: "CYCLE" }\`.
   - Structural errors (\`"MISSING_TARGET"\` and \`"CYCLE"\`) take precedence over \`broken: true\`: even if \`targets[id].broken === true\`, \`id\`'s \`deps\` are still checked left-to-right for \`"MISSING_TARGET"\` / \`"CYCLE"\` first! If multiple \`deps\` have structural errors, the first structural error encountered left-to-right wins.
2. **Broken Target Propagation & Build Metrics (when structurally valid):**
   - If \`targets[id].broken === true\` OR any dependency in \`deps\` resolved to \`"BROKEN"\`, \`id\` resolves to \`{ id, status: "BROKEN" }\`.
   - Otherwise \`id\` resolves to \`{ id, status: "READY", criticalMs, uniqueArtifactBytes, depCount }\`:
     - \`criticalMs\`: parallel build critical-path duration \`compileMs + (deps.length ? Math.max(...deps.map(d => d.criticalMs)) : 0)\`.
     - \`uniqueArtifactBytes\`: sum of \`artifactBytes\` across \`id\` and all **distinct** transitive dependencies of \`id\` (a shared dependency reachable via multiple paths is counted **once**, not once per path!).
     - \`depCount\`: count of **distinct** transitive dependencies of \`id\` (excluding \`id\` itself).`,
    oracle(input) {
      const { targets, requested } = input;
      const color = new Map(), memo = new Map();
      function ev(id) {
        if (!Object.hasOwn(targets, id)) return { status: 'MISSING_TARGET' };
        const c = color.get(id) || 0;
        if (c === 1) return { status: 'CYCLE' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const t = targets[id];
        const ch = [];
        let structErr = null;
        for (const dId of t.deps || []) {
          const r = ev(dId);
          if (r.status === 'MISSING_TARGET' || r.status === 'CYCLE') { structErr = r; break; }
          ch.push(r);
        }
        let res;
        if (structErr) res = structErr;
        else if (t.broken || ch.some(r => r.status === 'BROKEN')) {
          res = { status: 'BROKEN' };
        } else {
          let maxCrit = 0;
          const nodes = new Set([id]);
          for (const r of ch) {
            if (r.criticalMs > maxCrit) maxCrit = r.criticalMs;
            for (const x of r.nodes) nodes.add(x);
          }
          let bytes = 0;
          for (const x of nodes) bytes += targets[x].artifactBytes;
          res = {
            status: 'READY',
            criticalMs: t.compileMs + maxCrit,
            uniqueArtifactBytes: bytes,
            depCount: nodes.size - 1,
            nodes,
          };
        }
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return requested.map(id => {
        const r = ev(id);
        return r.status === 'READY'
          ? { id, status: 'READY', criticalMs: r.criticalMs, uniqueArtifactBytes: r.uniqueArtifactBytes, depCount: r.depCount }
          : { id, status: r.status };
      });
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa102);
      for (let t = 0; t < 60; t++) {
        const n = 6 + Math.floor(rng() * 6);
        const targets = {};
        for (let i = 0; i < n; i++) {
          const deps = [];
          for (let j = 0; j < n; j++) if (rng() < 0.22) deps.push('T' + j);
          if (rng() < 0.07) deps.push('GHOST');
          targets['T' + i] = {
            deps,
            compileMs: 1 + Math.floor(rng() * 20),
            artifactBytes: 10 * (1 + Math.floor(rng() * 15)),
            broken: rng() < 0.16,
          };
        }
        cases.push({ name: 'rnd_' + t, input: { targets, requested: ['T0', 'T1', 'T' + (n - 1)] } });
      }
      const dm = { L28: { deps: [], compileMs: 5, artifactBytes: 100, broken: false } };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { deps: [`L${i + 1}`], compileMs: 2, artifactBytes: 10 + i, broken: false };
        dm[`B${i}`] = { deps: [`L${i + 1}`], compileMs: 4, artifactBytes: 20 + i, broken: false };
        dm[`L${i}`] = { deps: [`A${i}`, `B${i}`], compileMs: 1, artifactBytes: 5, broken: false };
      }
      cases.push({ name: 'diamond_scale_28', input: { targets: dm, requested: ['L0'] } });
      return cases;
    }),
    referenceCode: `
function planBuildTargets(input) {
  const { targets, requested } = input;
  const color = new Map(), memo = new Map();
  function ev(id) {
    if (!Object.hasOwn(targets, id)) return { status: 'MISSING_TARGET' };
    const c = color.get(id) || 0;
    if (c === 1) return { status: 'CYCLE' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const t = targets[id], ch = [];
    let structErr = null;
    for (const dId of t.deps || []) {
      const r = ev(dId);
      if (r.status === 'MISSING_TARGET' || r.status === 'CYCLE') { structErr = r; break; }
      ch.push(r);
    }
    let res;
    if (structErr) res = structErr;
    else if (t.broken || ch.some(r => r.status === 'BROKEN')) res = { status: 'BROKEN' };
    else {
      let maxCrit = 0;
      const nodes = new Set([id]);
      for (const r of ch) {
        if (r.criticalMs > maxCrit) maxCrit = r.criticalMs;
        for (const x of r.nodes) nodes.add(x);
      }
      let bytes = 0;
      for (const x of nodes) bytes += targets[x].artifactBytes;
      res = { status: 'READY', criticalMs: t.compileMs + maxCrit, uniqueArtifactBytes: bytes, depCount: nodes.size - 1, nodes };
    }
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return requested.map(id => {
    const r = ev(id);
    return r.status === 'READY'
      ? { id, status: 'READY', criticalMs: r.criticalMs, uniqueArtifactBytes: r.uniqueArtifactBytes, depCount: r.depCount }
      : { id, status: r.status };
  });
}
`,
    naiveExponentialCode: `
function planBuildTargets(input) {
  const { targets, requested } = input;
  function ev(id, stack) {
    if (!Object.hasOwn(targets, id)) return { status: 'MISSING_TARGET' };
    if (stack.has(id)) return { status: 'CYCLE' };
    const ns = new Set(stack); ns.add(id);
    const t = targets[id], ch = [];
    for (const dId of t.deps || []) {
      const r = ev(dId, ns);
      if (r.status === 'MISSING_TARGET' || r.status === 'CYCLE') return r;
      ch.push(r);
    }
    if (t.broken || ch.some(r => r.status === 'BROKEN')) return { status: 'BROKEN' };
    let maxCrit = 0; const nodes = new Set([id]);
    for (const r of ch) { if (r.criticalMs > maxCrit) maxCrit = r.criticalMs; for (const x of r.nodes) nodes.add(x); }
    let bytes = 0; for (const x of nodes) bytes += targets[x].artifactBytes;
    return { status: 'READY', criticalMs: t.compileMs + maxCrit, uniqueArtifactBytes: bytes, depCount: nodes.size - 1, nodes };
  }
  return requested.map(id => {
    const r = ev(id, new Set());
    return r.status === 'READY'
      ? { id, status: 'READY', criticalMs: r.criticalMs, uniqueArtifactBytes: r.uniqueArtifactBytes, depCount: r.depCount }
      : { id, status: r.status };
  });
}
`,
  },

  // 3. rbac-allow-deny-hierarchy
  {
    id: 'rbac-allow-deny-hierarchy',
    fnName: 'evaluateRolePermissions',
    spec: `Given \`input = { roles, queryRoles }\` where \`roles[roleId] = { inherits?: string[], allow?: string[], deny?: string[], clearInheritedDenies?: boolean }\`, resolve each \`roleId\` in \`input.queryRoles\` (in order) without mutating \`input\`:

1. **Parent Role Inheritance (\`inherits\` evaluated left-to-right):**
   - If \`roleId\` (or any transitively inherited role) is not an own key of \`roles\`, resolve to \`{ roleId, status: "UNKNOWN_ROLE" }\`.
   - If resolving \`roleId\` encounters a circular inheritance chain, resolve to \`{ roleId, status: "CYCLE" }\`.
   - Short-circuit left-to-right on the first failing parent and propagate its \`status\`.
   - Let \`inheritedAllow\` be the union of \`effectiveAllow\` across all parents in \`inherits\`, and \`inheritedDeny\` be the union of \`effectiveDeny\` across all parents in \`inherits\`.
2. **Deny-Wins Precedence & Local Override Rules:**
   - If \`clearInheritedDenies === true\`, discard \`inheritedDeny\` (reset working \`denySet = empty\`); otherwise start with \`denySet = inheritedDeny\`.
   - Start \`allowSet = inheritedAllow \\ denySet\` (any permission in \`denySet\` is stripped from \`allowSet\`).
   - Add local \`roles[roleId].allow || []\` to \`allowSet\`, EXCEPT any permission already present in \`denySet\` remains blocked (inherited denies that were NOT cleared block local \`allow\`!).
   - Finally, add local \`roles[roleId].deny || []\` to \`denySet\` and remove those permissions from \`allowSet\` (local \`deny\` always wins over both inherited and local \`allow\`!).
3. Resolve to \`{ roleId, status: "OK", effectiveAllow, effectiveDeny }\` where both arrays contain unique permission strings sorted in ascending UTF-16 order.`,
    oracle(input) {
      const { roles, queryRoles } = input;
      const color = new Map(), memo = new Map();
      function ev(id) {
        if (!Object.hasOwn(roles, id)) return { status: 'UNKNOWN_ROLE' };
        const c = color.get(id) || 0;
        if (c === 1) return { status: 'CYCLE' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const role = roles[id];
        const inhAllow = new Set(), inhDeny = new Set();
        let err = null;
        for (const pId of role.inherits || []) {
          const r = ev(pId);
          if (r.status !== 'OK') { err = r; break; }
          for (const a of r.effectiveAllow) inhAllow.add(a);
          for (const d of r.effectiveDeny) inhDeny.add(d);
        }
        let res;
        if (err) res = err;
        else {
          const denySet = role.clearInheritedDenies ? new Set() : new Set(inhDeny);
          const allowSet = new Set();
          for (const a of inhAllow) if (!denySet.has(a)) allowSet.add(a);
          for (const a of role.allow || []) if (!denySet.has(a)) allowSet.add(a);
          for (const d of role.deny || []) {
            denySet.add(d);
            allowSet.delete(d);
          }
          res = {
            status: 'OK',
            effectiveAllow: [...allowSet].sort(),
            effectiveDeny: [...denySet].sort(),
          };
        }
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return queryRoles.map(roleId => ({ roleId, ...ev(roleId) }));
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa103);
      const perms = ['db:read', 'db:write', 's3:get', 's3:put', 'kms:use', 'iam:admin'];
      for (let t = 0; t < 60; t++) {
        const n = 6 + Math.floor(rng() * 6);
        const roles = {};
        for (let i = 0; i < n; i++) {
          const inh = [];
          for (let j = 0; j < n; j++) if (rng() < 0.22) inh.push('R' + j);
          if (rng() < 0.07) inh.push('NO_ROLE');
          roles['R' + i] = {
            inherits: inh,
            allow: perms.filter(() => rng() < 0.35),
            deny: perms.filter(() => rng() < 0.2),
            clearInheritedDenies: rng() < 0.25,
          };
        }
        cases.push({ name: 'rnd_' + t, input: { roles, queryRoles: ['R0', 'R1', 'R' + (n - 1)] } });
      }
      const dm = { L28: { allow: ['root:read', 'shared:op'], deny: ['root:ban'] } };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { inherits: [`L${i + 1}`], allow: [`p${i}`, 'root:ban'], deny: i % 5 === 0 ? [`d${i}`] : [] };
        dm[`B${i}`] = { inherits: [`L${i + 1}`], allow: [`q${i}`], clearInheritedDenies: i === 14 };
        dm[`L${i}`] = { inherits: [`A${i}`, `B${i}`], allow: [`l${i}`] };
      }
      cases.push({ name: 'diamond_scale_28', input: { roles: dm, queryRoles: ['L0'] } });
      return cases;
    }),
    referenceCode: `
function evaluateRolePermissions(input) {
  const { roles, queryRoles } = input;
  const color = new Map(), memo = new Map();
  function ev(id) {
    if (!Object.hasOwn(roles, id)) return { status: 'UNKNOWN_ROLE' };
    const c = color.get(id) || 0;
    if (c === 1) return { status: 'CYCLE' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const role = roles[id], inhAllow = new Set(), inhDeny = new Set();
    let err = null;
    for (const pId of role.inherits || []) {
      const r = ev(pId);
      if (r.status !== 'OK') { err = r; break; }
      for (const a of r.effectiveAllow) inhAllow.add(a);
      for (const d of r.effectiveDeny) inhDeny.add(d);
    }
    let res;
    if (err) res = err;
    else {
      const denySet = role.clearInheritedDenies ? new Set() : new Set(inhDeny);
      const allowSet = new Set();
      for (const a of inhAllow) if (!denySet.has(a)) allowSet.add(a);
      for (const a of role.allow || []) if (!denySet.has(a)) allowSet.add(a);
      for (const d of role.deny || []) { denySet.add(d); allowSet.delete(d); }
      res = { status: 'OK', effectiveAllow: [...allowSet].sort(), effectiveDeny: [...denySet].sort() };
    }
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return queryRoles.map(roleId => ({ roleId, ...ev(roleId) }));
}
`,
    naiveExponentialCode: `
function evaluateRolePermissions(input) {
  const { roles, queryRoles } = input;
  function ev(id, stack) {
    if (!Object.hasOwn(roles, id)) return { status: 'UNKNOWN_ROLE' };
    if (stack.has(id)) return { status: 'CYCLE' };
    const ns = new Set(stack); ns.add(id);
    const role = roles[id], inhAllow = new Set(), inhDeny = new Set();
    for (const pId of role.inherits || []) {
      const r = ev(pId, ns);
      if (r.status !== 'OK') return r;
      for (const a of r.effectiveAllow) inhAllow.add(a);
      for (const d of r.effectiveDeny) inhDeny.add(d);
    }
    const denySet = role.clearInheritedDenies ? new Set() : new Set(inhDeny);
    const allowSet = new Set();
    for (const a of inhAllow) if (!denySet.has(a)) allowSet.add(a);
    for (const a of role.allow || []) if (!denySet.has(a)) allowSet.add(a);
    for (const d of role.deny || []) { denySet.add(d); allowSet.delete(d); }
    return { status: 'OK', effectiveAllow: [...allowSet].sort(), effectiveDeny: [...denySet].sort() };
  }
  return queryRoles.map(roleId => ({ roleId, ...ev(roleId, new Set()) }));
}
`,
  },

  // 4. spreadsheet-formula-cycle-eval
  {
    id: 'spreadsheet-formula-cycle-eval',
    fnName: 'evaluateSheetCells',
    spec: `Given \`input = { cells, queryCells }\` where \`cells[cellId]\` is one of:
- \`{ kind: "lit", value: number }\` (integer literal),
- \`{ kind: "agg", op: "SUM" | "MIN" | "MAX", refs: string[], offset?: number }\` (\`refs.length >= 1\`),
- \`{ kind: "div", numRef: string, denRef: string }\` (integer truncated toward zero \`Math.trunc(num / den)\`, normalizing \`-0\` to \`0\`),
- \`{ kind: "iferr", primaryRef: string, fallbackRef: string }\` (**catches ONLY \`"#DIV/0!"\`** from \`primaryRef\` by evaluating \`fallbackRef\`; **does NOT catch \`"#REF!"\` or \`"#CYCLE!"\`**, AND \`fallbackRef\` is **still structurally checked** if \`primaryRef\` is \`"#DIV/0!"\`, whereas if \`primaryRef\` succeeds with a number, \`fallbackRef\` is **NOT** evaluated — lazy short-circuit on \`iferr\`!).

Evaluate each \`cellId\` in \`input.queryCells\` (in order) without mutating \`input\` and return \`{ cellId, ok: true, value }\` or \`{ cellId, ok: false, error: "#REF!" | "#CYCLE!" | "#DIV/0!" }\`:
1. Missing cell ID -> \`"#REF!"\`.
2. Active evaluation cycle along evaluated references -> \`"#CYCLE!"\` (note: because \`"iferr"\` only evaluates \`fallbackRef\` when \`primaryRef\` produces \`"#DIV/0!"\`, an unused \`fallbackRef\` when \`primaryRef\` succeeds or fails with \`"#REF!"\`/\`"#CYCLE!"\` is NOT traversed!).
3. For \`"agg"\`, evaluate \`refs\` **left-to-right**, short-circuiting immediately on the **first** reference that produces an error (\`"#REF!"\`, \`"#CYCLE!"\`, or \`"#DIV/0!"\`). Otherwise combine numeric values by \`SUM\` / \`MIN\` / \`MAX\`, add \`offset ?? 0\`, and normalize \`-0\` to \`0\`.
4. For \`"div"\`, evaluate \`numRef\` first, then \`denRef\` (short-circuiting if \`numRef\` errors); if \`denRef\` errors propagate its error; if \`den === 0\` produce \`"#DIV/0!"\`; else \`Math.trunc(num / den) || 0\`.`,
    oracle(input) {
      const { cells, queryCells } = input;
      const color = new Map(), memo = new Map();
      // Note: verify order-invariance of lazy `iferr`: whether `primaryRef` returns `#DIV/0!` depends ONLY on `primaryRef`! Wait: could `primaryRef` depend on an ancestor so `primaryRef` returns `#CYCLE!` (not `#DIV/0!`), in which case `fallbackRef` is NOT taken anyway! So `fallbackRef` is ONLY taken when `primaryRef` deterministically evaluates to `#DIV/0!` (which can never happen via a cycle through the `iferr` node itself, because a cycle produces `#CYCLE!`, NOT `#DIV/0!`)! Thus `iferr` is 100% entry-order-invariant!
      function ev(id) {
        if (!Object.hasOwn(cells, id)) return { ok: false, error: '#REF!' };
        const c = color.get(id) || 0;
        if (c === 1) return { ok: false, error: '#CYCLE!' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const cell = cells[id];
        let res;
        if (cell.kind === 'lit') {
          res = { ok: true, value: cell.value === 0 ? 0 : cell.value };
        } else if (cell.kind === 'agg') {
          const vals = [];
          let err = null;
          for (const rId of cell.refs) {
            const r = ev(rId);
            if (!r.ok) { err = r; break; }
            vals.push(r.value);
          }
          if (err) res = err;
          else {
            let v = cell.op === 'SUM' ? vals.reduce((a, b) => a + b, 0) : cell.op === 'MIN' ? Math.min(...vals) : Math.max(...vals);
            v += cell.offset || 0;
            res = { ok: true, value: v === 0 ? 0 : v };
          }
        } else if (cell.kind === 'div') {
          const nr = ev(cell.numRef);
          if (!nr.ok) res = nr;
          else {
            const dr = ev(cell.denRef);
            if (!dr.ok) res = dr;
            else if (dr.value === 0) res = { ok: false, error: '#DIV/0!' };
            else {
              const q = Math.trunc(nr.value / dr.value);
              res = { ok: true, value: q === 0 ? 0 : q };
            }
          }
        } else if (cell.kind === 'iferr') {
          const pr = ev(cell.primaryRef);
          if (!pr.ok && pr.error === '#DIV/0!') res = ev(cell.fallbackRef);
          else res = pr;
        }
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return queryCells.map(cellId => ({ cellId, ...ev(cellId) }));
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa104);
      const ops = ['SUM', 'MIN', 'MAX'];
      for (let t = 0; t < 60; t++) {
        const n = 7 + Math.floor(rng() * 6);
        const cells = {};
        for (let i = 0; i < n; i++) {
          const p = rng();
          const pick = () => (rng() < 0.93 ? 'C' + Math.floor(rng() * n) : 'Z99');
          if (p < 0.30) cells['C' + i] = { kind: 'lit', value: Math.floor(rng() * 9) - 4 };
          else if (p < 0.65) {
            const k = 1 + Math.floor(rng() * 3);
            cells['C' + i] = { kind: 'agg', op: ops[Math.floor(rng() * 3)], refs: Array.from({ length: k }, pick), offset: Math.floor(rng() * 5) - 2 };
          } else if (p < 0.82) {
            cells['C' + i] = { kind: 'div', numRef: pick(), denRef: pick() };
          } else {
            cells['C' + i] = { kind: 'iferr', primaryRef: pick(), fallbackRef: pick() };
          }
        }
        cases.push({ name: 'rnd_' + t, input: { cells, queryCells: ['C0', 'C1', 'C2', 'C' + (n - 1)] } });
      }
      const dm = { L28: { kind: 'lit', value: 3 } };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { kind: 'agg', op: 'SUM', refs: [`L${i + 1}`], offset: 1 };
        dm[`B${i}`] = { kind: 'agg', op: 'MAX', refs: [`L${i + 1}`, `A${i}`], offset: 2 };
        dm[`L${i}`] = { kind: 'agg', op: 'SUM', refs: [`A${i}`, `B${i}`], offset: 0 };
      }
      cases.push({ name: 'diamond_scale_28', input: { cells: dm, queryCells: ['L0'] } });
      return cases;
    }),
    referenceCode: `
function evaluateSheetCells(input) {
  const { cells, queryCells } = input;
  const color = new Map(), memo = new Map();
  function ev(id) {
    if (!Object.hasOwn(cells, id)) return { ok: false, error: '#REF!' };
    const c = color.get(id) || 0;
    if (c === 1) return { ok: false, error: '#CYCLE!' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const cell = cells[id];
    let res;
    if (cell.kind === 'lit') res = { ok: true, value: cell.value === 0 ? 0 : cell.value };
    else if (cell.kind === 'agg') {
      const vals = []; let err = null;
      for (const rId of cell.refs) { const r = ev(rId); if (!r.ok) { err = r; break; } vals.push(r.value); }
      if (err) res = err;
      else {
        let v = cell.op === 'SUM' ? vals.reduce((a, b) => a + b, 0) : cell.op === 'MIN' ? Math.min(...vals) : Math.max(...vals);
        v += cell.offset || 0;
        res = { ok: true, value: v === 0 ? 0 : v };
      }
    } else if (cell.kind === 'div') {
      const nr = ev(cell.numRef);
      if (!nr.ok) res = nr;
      else {
        const dr = ev(cell.denRef);
        if (!dr.ok) res = dr;
        else if (dr.value === 0) res = { ok: false, error: '#DIV/0!' };
        else { const q = Math.trunc(nr.value / dr.value); res = { ok: true, value: q === 0 ? 0 : q }; }
      }
    } else {
      const pr = ev(cell.primaryRef);
      res = (!pr.ok && pr.error === '#DIV/0!') ? ev(cell.fallbackRef) : pr;
    }
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return queryCells.map(cellId => ({ cellId, ...ev(cellId) }));
}
`,
    naiveExponentialCode: `
function evaluateSheetCells(input) {
  const { cells, queryCells } = input;
  function ev(id, stack) {
    if (!Object.hasOwn(cells, id)) return { ok: false, error: '#REF!' };
    if (stack.has(id)) return { ok: false, error: '#CYCLE!' };
    const ns = new Set(stack); ns.add(id);
    const cell = cells[id];
    if (cell.kind === 'lit') return { ok: true, value: cell.value === 0 ? 0 : cell.value };
    if (cell.kind === 'agg') {
      const vals = [];
      for (const rId of cell.refs) { const r = ev(rId, ns); if (!r.ok) return r; vals.push(r.value); }
      let v = cell.op === 'SUM' ? vals.reduce((a, b) => a + b, 0) : cell.op === 'MIN' ? Math.min(...vals) : Math.max(...vals);
      v += cell.offset || 0;
      return { ok: true, value: v === 0 ? 0 : v };
    }
    if (cell.kind === 'div') {
      const nr = ev(cell.numRef, ns); if (!nr.ok) return nr;
      const dr = ev(cell.denRef, ns); if (!dr.ok) return dr;
      if (dr.value === 0) return { ok: false, error: '#DIV/0!' };
      const q = Math.trunc(nr.value / dr.value); return { ok: true, value: q === 0 ? 0 : q };
    }
    const pr = ev(cell.primaryRef, ns);
    return (!pr.ok && pr.error === '#DIV/0!') ? ev(cell.fallbackRef, ns) : pr;
  }
  return queryCells.map(cellId => ({ cellId, ...ev(cellId, new Set()) }));
}
`,
  },

  // 5. json-schema-ref-allof-resolver
  {
    id: 'json-schema-ref-allof-resolver',
    fnName: 'resolveSchemaTargets',
    spec: `Given \`input = { schemas, targetSchemas }\` where \`schemas[id] = { ref?: string, allOf?: string[], properties?: Record<string, "string" | "number" | "integer" | "boolean">, required?: string[], additionalProperties?: boolean }\`, resolve each \`id\` in \`input.targetSchemas\` (in order) without mutating \`input\`:

1. **Composition Order (\`ref\` first if present, then \`allOf\` left-to-right, then local constraints):**
   - If \`id\` (or any referenced schema) is not an own key of \`schemas\`, resolve to \`{ id, status: "MISSING_REF" }\`.
   - If resolving \`id\` encounters a circular reference across \`ref\` / \`allOf\`, resolve to \`{ id, status: "CYCLE" }\`.
   - Build the dependency list \`parents = [...(schema.ref ? [schema.ref] : []), ...(schema.allOf || [])]\` and evaluate left-to-right, short-circuiting immediately on the first failing parent (\`"MISSING_REF"\`, \`"CYCLE"\`, or \`"TYPE_CONFLICT"\`).
2. **Property Type Intersection & \`number\` / \`integer\` Narrowing:**
   - Start with \`props = {}\`, \`reqSet = new Set()\`, and \`allowAdditional = true\`.
   - Merge each resolved parent in \`parents\`, and then merge \`schemas[id]\`'s own \`properties\`, \`required\`, and \`additionalProperties\`:
     - When merging two primitive types \`tA\` and \`tB\` for the same property key \`k\` (scanning keys in ascending UTF-16 order):
       - Identical types (\`tA === tB\`) merge to \`tA\`.
       - \`"number"\` and \`"integer"\` are compatible under intersection and narrow to \`"integer"\`!
       - Any other distinct pair (e.g. \`"string"\` vs \`"integer"\` or \`"boolean"\` vs \`"number"\`) fails immediately with \`{ id, status: "TYPE_CONFLICT" }\`.
     - Union \`required\` keys into \`reqSet\`.
     - Intersect \`additionalProperties\`: \`allowAdditional = allowAdditional && (source.additionalProperties ?? true)\`.
   - **Sealed-object check:** After merging \`props\`, \`reqSet\`, and \`allowAdditional\` for \`id\`, if \`allowAdditional === false\` AND there exists any key \`rk\` in \`reqSet\` that is **not** defined in \`props\`, no object can ever satisfy \`id\`, so fail with \`{ id, status: "UNSAT_REQUIRED" }\`!
3. Resolve to \`{ id, status: "OK", properties, required, additionalProperties: allowAdditional }\` with \`properties\` keys sorted ascending and \`required\` sorted ascending.`,
    oracle(input) {
      const { schemas, targetSchemas } = input;
      const color = new Map(), memo = new Map();
      const narrow = (a, b) => {
        if (a === b) return a;
        if ((a === 'number' && b === 'integer') || (a === 'integer' && b === 'number')) return 'integer';
        return null;
      };
      function ev(id) {
        if (!Object.hasOwn(schemas, id)) return { status: 'MISSING_REF' };
        const c = color.get(id) || 0;
        if (c === 1) return { status: 'CYCLE' };
        if (c === 2) return memo.get(id);
        color.set(id, 1);
        const s = schemas[id];
        const parents = [...(s.ref ? [s.ref] : []), ...(s.allOf || [])];
        const props = {};
        const reqSet = new Set();
        let allowAdd = true;
        let err = null;
        for (const pId of parents) {
          const r = ev(pId);
          if (r.status !== 'OK') { err = { status: r.status }; break; }
          for (const k of Object.keys(r.properties)) {
            if (Object.hasOwn(props, k)) {
              const m = narrow(props[k], r.properties[k]);
              if (!m) { err = { status: 'TYPE_CONFLICT' }; break; }
              props[k] = m;
            } else props[k] = r.properties[k];
          }
          if (err) break;
          for (const rk of r.required) reqSet.add(rk);
          allowAdd = allowAdd && r.additionalProperties;
        }
        let res;
        if (err) res = err;
        else {
          for (const k of Object.keys(s.properties || {}).sort()) {
            const t = s.properties[k];
            if (Object.hasOwn(props, k)) {
              const m = narrow(props[k], t);
              if (!m) { err = { status: 'TYPE_CONFLICT' }; break; }
              props[k] = m;
            } else props[k] = t;
          }
          if (err) res = err;
          else {
            for (const rk of s.required || []) reqSet.add(rk);
            allowAdd = allowAdd && (s.additionalProperties ?? true);
            const sortedReq = [...reqSet].sort();
            if (!allowAdd && sortedReq.some(rk => !Object.hasOwn(props, rk))) {
              res = { status: 'UNSAT_REQUIRED' };
            } else {
              const sortedProps = Object.fromEntries(Object.keys(props).sort().map(k => [k, props[k]]));
              res = { status: 'OK', properties: sortedProps, required: sortedReq, additionalProperties: allowAdd };
            }
          }
        }
        color.set(id, 2);
        memo.set(id, res);
        return res;
      }
      return targetSchemas.map(id => ({ id, ...ev(id) }));
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xa105);
      const types = ['string', 'number', 'integer', 'boolean'];
      const pkeys = ['id', 'age', 'score', 'active'];
      for (let t = 0; t < 60; t++) {
        const n = 6 + Math.floor(rng() * 6);
        const schemas = {};
        for (let i = 0; i < n; i++) {
          const allOf = [];
          for (let j = 0; j < n; j++) if (rng() < 0.2) allOf.push('S' + j);
          const properties = {};
          for (const k of pkeys) if (rng() < 0.35) properties[k] = types[Math.floor(rng() * 4)];
          schemas['S' + i] = {
            ...(rng() < 0.2 ? { ref: rng() < 0.85 ? 'S' + Math.floor(rng() * n) : 'GHOST_SCHEMA' } : {}),
            allOf,
            properties,
            required: pkeys.filter(() => rng() < 0.2),
            additionalProperties: rng() < 0.82,
          };
        }
        cases.push({ name: 'rnd_' + t, input: { schemas, targetSchemas: ['S0', 'S1', 'S' + (n - 1)] } });
      }
      const dm = { L28: { properties: { count: 'number', id: 'string' }, required: ['id'], additionalProperties: true } };
      for (let i = 27; i >= 0; i--) {
        dm[`A${i}`] = { ref: `L${i + 1}`, properties: { [`f${i}`]: 'string', ...(i === 10 ? { count: 'integer' } : {}) }, required: [`f${i}`] };
        dm[`B${i}`] = { allOf: [`L${i + 1}`], properties: { [`g${i}`]: 'boolean' } };
        dm[`L${i}`] = { allOf: [`A${i}`, `B${i}`], properties: { [`f${i}`]: 'string' }, additionalProperties: i !== 0 ? true : false };
      }
      cases.push({ name: 'diamond_scale_28', input: { schemas: dm, targetSchemas: ['L0'] } });
      return cases;
    }),
    referenceCode: `
function resolveSchemaTargets(input) {
  const { schemas, targetSchemas } = input;
  const color = new Map(), memo = new Map();
  const narrow = (a, b) => a === b ? a : ((a === 'number' && b === 'integer') || (a === 'integer' && b === 'number')) ? 'integer' : null;
  function ev(id) {
    if (!Object.hasOwn(schemas, id)) return { status: 'MISSING_REF' };
    const c = color.get(id) || 0;
    if (c === 1) return { status: 'CYCLE' };
    if (c === 2) return memo.get(id);
    color.set(id, 1);
    const s = schemas[id], parents = [...(s.ref ? [s.ref] : []), ...(s.allOf || [])];
    const props = {}, reqSet = new Set();
    let allowAdd = true, err = null;
    for (const pId of parents) {
      const r = ev(pId);
      if (r.status !== 'OK') { err = { status: r.status }; break; }
      for (const k of Object.keys(r.properties)) {
        if (Object.hasOwn(props, k)) { const m = narrow(props[k], r.properties[k]); if (!m) { err = { status: 'TYPE_CONFLICT' }; break; } props[k] = m; }
        else props[k] = r.properties[k];
      }
      if (err) break;
      for (const rk of r.required) reqSet.add(rk);
      allowAdd = allowAdd && r.additionalProperties;
    }
    let res;
    if (err) res = err;
    else {
      for (const k of Object.keys(s.properties || {}).sort()) {
        if (Object.hasOwn(props, k)) { const m = narrow(props[k], s.properties[k]); if (!m) { err = { status: 'TYPE_CONFLICT' }; break; } props[k] = m; }
        else props[k] = s.properties[k];
      }
      if (err) res = err;
      else {
        for (const rk of s.required || []) reqSet.add(rk);
        allowAdd = allowAdd && (s.additionalProperties ?? true);
        const sortedReq = [...reqSet].sort();
        if (!allowAdd && sortedReq.some(rk => !Object.hasOwn(props, rk))) res = { status: 'UNSAT_REQUIRED' };
        else res = { status: 'OK', properties: Object.fromEntries(Object.keys(props).sort().map(k => [k, props[k]])), required: sortedReq, additionalProperties: allowAdd };
      }
    }
    color.set(id, 2);
    memo.set(id, res);
    return res;
  }
  return targetSchemas.map(id => ({ id, ...ev(id) }));
}
`,
    naiveExponentialCode: `
function resolveSchemaTargets(input) {
  const { schemas, targetSchemas } = input;
  const narrow = (a, b) => a === b ? a : ((a === 'number' && b === 'integer') || (a === 'integer' && b === 'number')) ? 'integer' : null;
  function ev(id, stack) {
    if (!Object.hasOwn(schemas, id)) return { status: 'MISSING_REF' };
    if (stack.has(id)) return { status: 'CYCLE' };
    const ns = new Set(stack); ns.add(id);
    const s = schemas[id], parents = [...(s.ref ? [s.ref] : []), ...(s.allOf || [])];
    const props = {}, reqSet = new Set(); let allowAdd = true;
    for (const pId of parents) {
      const r = ev(pId, ns); if (r.status !== 'OK') return { status: r.status };
      for (const k of Object.keys(r.properties)) {
        if (Object.hasOwn(props, k)) { const m = narrow(props[k], r.properties[k]); if (!m) return { status: 'TYPE_CONFLICT' }; props[k] = m; }
        else props[k] = r.properties[k];
      }
      for (const rk of r.required) reqSet.add(rk);
      allowAdd = allowAdd && r.additionalProperties;
    }
    for (const k of Object.keys(s.properties || {}).sort()) {
      if (Object.hasOwn(props, k)) { const m = narrow(props[k], s.properties[k]); if (!m) return { status: 'TYPE_CONFLICT' }; props[k] = m; }
      else props[k] = s.properties[k];
    }
    for (const rk of s.required || []) reqSet.add(rk);
    allowAdd = allowAdd && (s.additionalProperties ?? true);
    const sortedReq = [...reqSet].sort();
    if (!allowAdd && sortedReq.some(rk => !Object.hasOwn(props, rk))) return { status: 'UNSAT_REQUIRED' };
    return { status: 'OK', properties: Object.fromEntries(Object.keys(props).sort().map(k => [k, props[k]])), required: sortedReq, additionalProperties: allowAdd };
  }
  return targetSchemas.map(id => ({ id, ...ev(id, new Set()) }));
}
`,
  },
];

for (const t of TASKS_PART1) {
  const origGet = t.getCases;
  t.getCases = () => {
    const raw = origGet();
    for (const c of raw) {
      if (!Object.hasOwn(c, 'expected')) c.expected = t.oracle(structuredClone(c.input));
    }
    return raw;
  };
}
