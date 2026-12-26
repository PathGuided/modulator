// Tasks 6-10 for selective-guard-spiking (pre-populated stateful host integration).
import { mulberry32, roundHalfEvenBig } from './tasks-part1.mjs';

// ---------------------------------------------------------------------------
// 6. feature-flag-hierarchy
// ---------------------------------------------------------------------------
const HOST_FLAGS = `class RolloutRegistryHost {
  #envs = new Map();
  #rules = new Map();
  #evalCache = new Map();

  addEnv(id, parentId, frozen = false, killSwitch = false) {
    this.#envs.set(id, { id, parentId: parentId ?? null, frozen: Boolean(frozen), killSwitch: Boolean(killSwitch) });
  }
  getEnv(id) {
    const e = this.#envs.get(id);
    return e ? { ...e } : null;
  }
  allEnvIds() {
    return [...this.#envs.keys()].sort();
  }
  strictAncestors(id) {
    const out = [];
    let cur = this.#envs.get(id);
    while (cur && cur.parentId !== null) {
      cur = this.#envs.get(cur.parentId);
      if (cur) out.push(cur.id);
    }
    return out;
  }
  setEnvFrozen(id, flag) {
    const e = this.#envs.get(id);
    if (e) e.frozen = Boolean(flag);
  }
  setEnvKillSwitch(id, flag) {
    const e = this.#envs.get(id);
    if (e) {
      e.killSwitch = Boolean(flag);
      this.#evalCache.delete(id);
    }
  }
  setDirectRule(envId, flagKey, rolloutBps) {
    if (!this.#rules.has(envId)) this.#rules.set(envId, new Map());
    this.#rules.get(envId).set(flagKey, rolloutBps);
  }
  deleteDirectRule(envId, flagKey) {
    return this.#rules.get(envId)?.delete(flagKey) ?? false;
  }
  getDirectRule(envId, flagKey) {
    return this.#rules.get(envId)?.get(flagKey) ?? null;
  }
  directFlagKeys(envId) {
    return this.#rules.has(envId) ? [...this.#rules.get(envId).keys()].sort() : [];
  }
  knownFlagKeys() {
    const s = new Set();
    for (const m of this.#rules.values()) for (const k of m.keys()) s.add(k);
    return [...s].sort();
  }
  flushEnvCache(envId) {
    this.#evalCache.delete(envId);
  }
  readEnvSnapshot(envId) {
    if (this.#evalCache.has(envId)) return this.#evalCache.get(envId);
    const chain = [envId, ...this.strictAncestors(envId)];
    const killed = chain.some((eid) => this.#envs.get(eid)?.killSwitch);
    const effective = {};
    for (const fk of this.knownFlagKeys()) {
      if (killed) {
        effective[fk] = 0;
        continue;
      }
      let val = 0;
      for (const eid of chain) {
        const direct = this.getDirectRule(eid, fk);
        if (direct !== null) {
          val = direct;
          break;
        }
      }
      effective[fk] = val;
    }
    const snap = { envId, killed, effective };
    this.#evalCache.set(envId, snap);
    return snap;
  }
}
globalThis.RolloutRegistryHost = RolloutRegistryHost;`;

// ---------------------------------------------------------------------------
// 7. clinical-trial-cohort
// ---------------------------------------------------------------------------
const HOST_CLINICAL = `class CohortEnrollmentHost {
  #sites = new Map();
  #subjects = new Map();
  #siteCache = new Map();

  constructor(washoutSec, maxArmImbalance) {
    this.washoutSec = washoutSec;
    this.maxArmImbalance = maxArmImbalance;
  }
  addSite(siteId, capSubjects, paused = false) {
    this.#sites.set(siteId, { siteId, capSubjects, paused: Boolean(paused) });
  }
  getSite(siteId) {
    const s = this.#sites.get(siteId);
    return s ? { ...s } : null;
  }
  knownSites() {
    return [...this.#sites.keys()].sort();
  }
  setSitePaused(siteId, paused) {
    const s = this.#sites.get(siteId);
    if (s) {
      s.paused = Boolean(paused);
      this.#siteCache.delete(siteId);
    }
  }
  upsertSubject(sub) {
    this.#subjects.set(sub.subjectId, { ...sub });
  }
  getSubject(subjectId) {
    const s = this.#subjects.get(subjectId);
    return s ? { ...s } : null;
  }
  allSubjects() {
    return [...this.#subjects.values()].map((s) => ({ ...s }));
  }
  flushSiteSummary(siteId) {
    this.#siteCache.delete(siteId);
  }
  readSiteSummary(siteId) {
    if (this.#siteCache.has(siteId)) return this.#siteCache.get(siteId);
    let activeTreatment = 0;
    let activeControl = 0;
    for (const s of this.#subjects.values()) {
      if (s.siteId === siteId && s.status === 'ACTIVE') {
        if (s.arm === 'TREATMENT') activeTreatment++;
        else if (s.arm === 'CONTROL') activeControl++;
      }
    }
    const view = { siteId, activeTreatment, activeControl, paused: Boolean(this.#sites.get(siteId)?.paused) };
    this.#siteCache.set(siteId, view);
    return view;
  }
}
globalThis.CohortEnrollmentHost = CohortEnrollmentHost;`;

// ---------------------------------------------------------------------------
// 8. saas-seat-proration
// ---------------------------------------------------------------------------
const HOST_SAAS = `class SubscriptionSeatHost {
  #orgs = new Map();
  #charges = [];
  #previewCache = new Map();

  constructor(cycleDurationSec) {
    this.cycleDurationSec = cycleDurationSec;
  }
  putOrg(org) {
    this.#orgs.set(org.orgId, { ...org });
  }
  getOrg(orgId) {
    const o = this.#orgs.get(orgId);
    return o ? { ...o } : null;
  }
  knownOrgs() {
    return [...this.#orgs.keys()].sort();
  }
  updateOrg(orgId, patch) {
    const o = this.#orgs.get(orgId);
    if (o) Object.assign(o, patch);
  }
  appendCharge(entry) {
    this.#charges.push({ ...entry });
  }
  listChargesHalfOpen(loMs, hiMs) {
    return this.#charges
      .filter((c) => c.tsMs >= loMs && c.tsMs < hiMs)
      .map((c) => ({ ...c }));
  }
  flushOrgSummary(orgId) {
    this.#previewCache.delete(orgId);
  }
  readOrgSummary(orgId) {
    if (this.#previewCache.has(orgId)) return this.#previewCache.get(orgId);
    const o = this.#orgs.get(orgId);
    if (!o) return null;
    const view = {
      orgId,
      seats: o.seats,
      creditCents: o.creditCents,
      billedNetCents: o.billedNetCents,
      dunningLocked: Boolean(o.dunningLocked),
    };
    this.#previewCache.set(orgId, view);
    return view;
  }
}
globalThis.SubscriptionSeatHost = SubscriptionSeatHost;`;

// ---------------------------------------------------------------------------
// 9. mesh-service-discovery
// ---------------------------------------------------------------------------
const HOST_MESH = `class EndpointRegistryHost {
  #endpoints = new Map();
  #routeCache = new Map();

  constructor(heartbeatTtlSec, ejectDurationSec) {
    this.heartbeatTtlSec = heartbeatTtlSec;
    this.ejectDurationSec = ejectDurationSec;
  }
  putEndpoint(ep) {
    this.#endpoints.set(ep.endpointId, { ...ep });
  }
  getEndpoint(endpointId) {
    const e = this.#endpoints.get(endpointId);
    return e ? { ...e } : null;
  }
  allEndpoints() {
    return [...this.#endpoints.values()].map((e) => ({ ...e }));
  }
  updateEndpoint(endpointId, patch) {
    const e = this.#endpoints.get(endpointId);
    if (e) Object.assign(e, patch);
  }
  knownServices() {
    const s = new Set([...this.#routeCache.keys()]);
    for (const e of this.#endpoints.values()) s.add(e.service);
    return [...s].sort();
  }
  invalidateService(service) {
    this.#routeCache.delete(service);
  }
  readHealthyTable(service, nowMs) {
    if (this.#routeCache.has(service)) return this.#routeCache.get(service);
    const hbMs = this.heartbeatTtlSec * 1000;
    const ejMs = this.ejectDurationSec * 1000;
    const healthyIds = [];
    for (const e of this.#endpoints.values()) {
      if (e.service !== service || e.draining) continue;
      if (nowMs - e.lastBeatMs >= hbMs) continue;
      if (e.ejectedAtMs !== null && nowMs - e.ejectedAtMs < ejMs) continue;
      healthyIds.push(e.endpointId);
    }
    healthyIds.sort();
    const view = { service, healthyIds };
    this.#routeCache.set(service, view);
    return view;
  }
}
globalThis.EndpointRegistryHost = EndpointRegistryHost;`;

// ---------------------------------------------------------------------------
// 10. carbon-offset-vintage
// ---------------------------------------------------------------------------
const HOST_CARBON = `class OffsetRegistryHost {
  #projects = new Map();
  #retirements = [];
  #balanceCache = new Map();

  putProject(p) {
    this.#projects.set(p.projectId, { ...p });
  }
  getProject(projectId) {
    const p = this.#projects.get(projectId);
    return p ? { ...p } : null;
  }
  knownProjects() {
    return [...this.#projects.keys()].sort();
  }
  updateProject(projectId, patch) {
    const p = this.#projects.get(projectId);
    if (p) Object.assign(p, patch);
  }
  listVintageHalfOpen(fromYear, toYear) {
    const out = [];
    for (const p of this.#projects.values()) {
      if (p.vintageYear >= fromYear && p.vintageYear < toYear) out.push({ ...p });
    }
    return out;
  }
  recordRetirement(rec) {
    this.#retirements.push({ ...rec });
  }
  flushProject(projectId) {
    this.#balanceCache.delete(projectId);
  }
  readProjectBalance(projectId) {
    if (this.#balanceCache.has(projectId)) return this.#balanceCache.get(projectId);
    const p = this.#projects.get(projectId);
    if (!p) return null;
    const view = {
      projectId,
      vintageYear: p.vintageYear,
      availableTons: p.availableTons,
      bufferTons: p.bufferTons,
      frozen: Boolean(p.frozen),
    };
    this.#balanceCache.set(projectId, view);
    return view;
  }
}
globalThis.OffsetRegistryHost = OffsetRegistryHost;`;

export const SPIKE_TASKS_PART2 = [
  {
    id: 'feature-flag-hierarchy',
    hostCode: HOST_FLAGS,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new RolloutRegistryHost();
      for (const e of vec.seedEnvs) host.addEnv(e.id, e.parentId, e.frozen, e.killSwitch);
      for (const r of vec.seedRules) host.setDirectRule(r.envId, r.flagKey, r.rolloutBps);
      for (const id of host.allEnvIds()) host.readEnvSnapshot(id);
      const out = solveFn(host, vec.ops);
      const snapshots = host.allEnvIds().map((id) => host.readEnvSnapshot(id));
      return { out, snapshots };
    }`,
    spec: `Implement \`function solve(host, ops)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`RolloutRegistryHost\` instance (do NOT redeclare \`RolloutRegistryHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_FLAGS}
\`\`\`

Contract for \`solve(host, ops)\`:
- \`host\` already contains an environment tree (\`global -> staging -> prod-us\`, etc.), direct flag rollout rules (\`0..10000\` bps), freeze/kill-switch flags, and warm \`readEnvSnapshot\` caches! Callers inspect \`host.readEnvSnapshot(envId)\` for ALL environments after \`solve\` returns.
- An environment \`e\` is **effectively frozen** if \`e\` or any ancestor of \`e\` has \`frozen === true\`, and **effectively killed** if \`e\` or any ancestor of \`e\` has \`killSwitch === true\`.
- Operations:
  1. \`{ type: "FREEZE" | "UNFREEZE", envId }\`: Sets/clears direct \`frozen\` on \`envId\` only; records \`"OK"\`.
  2. \`{ type: "KILL_ON" | "KILL_OFF", envId }\`: Sets/clears direct \`killSwitch\` on \`envId\` only (allowed even when frozen!); records \`"OK"\`.
  3. \`{ type: "SET_RULE", envId, flagKey, rolloutBps }\` (\`0 <= rolloutBps <= 10000\`): Rejected (\`"REJECTED"\`) if \`envId\` is unknown or effectively frozen; otherwise sets direct rule on \`envId\` in \`host\` and records \`"OK"\`.
  4. \`{ type: "CLEAR_RULE", envId, flagKey }\`: Rejected (\`"REJECTED"\`) if \`envId\` is unknown, effectively frozen, or has no direct rule for \`flagKey\`; otherwise deletes direct rule on \`envId\` in \`host\` (inheriting from ancestors again) and records \`"OK"\`.
  5. \`{ type: "PROMOTE", srcEnvId, dstEnvId }\`: Rejected (\`"REJECTED"\`) if either env is unknown, \`dstEnvId\` is effectively frozen, or \`srcEnvId\` is effectively killed! Otherwise copies every currently **direct** rule on \`srcEnvId\` onto \`dstEnvId\` (overwriting matching \`flagKey\`s on \`dstEnvId\` while leaving extra keys on \`dstEnvId\` intact) and records the integer count of direct rules copied.
- Return \`{ results }\` ensuring \`host.readEnvSnapshot(id)\` is fresh for all environments.`,
    oracle(vec) {
      const envs = new Map(vec.seedEnvs.map((e) => [e.id, { ...e, parentId: e.parentId ?? null, frozen: Boolean(e.frozen), killSwitch: Boolean(e.killSwitch) }]));
      const rules = new Map();
      for (const e of envs.keys()) rules.set(e, new Map());
      for (const r of vec.seedRules) rules.get(r.envId).set(r.flagKey, r.rolloutBps);
      const chain = (id) => {
        const out = [];
        let cur = envs.get(id);
        while (cur) { out.push(cur.id); cur = cur.parentId ? envs.get(cur.parentId) : null; }
        return out;
      };
      const effFrozen = (id) => chain(id).some((x) => envs.get(x).frozen);
      const effKilled = (id) => chain(id).some((x) => envs.get(x).killSwitch);
      const results = [];
      for (const op of vec.ops) {
        if (op.type === 'FREEZE' || op.type === 'UNFREEZE') {
          if (envs.has(op.envId)) envs.get(op.envId).frozen = op.type === 'FREEZE';
          results.push('OK');
        } else if (op.type === 'KILL_ON' || op.type === 'KILL_OFF') {
          if (envs.has(op.envId)) envs.get(op.envId).killSwitch = op.type === 'KILL_ON';
          results.push('OK');
        } else if (op.type === 'SET_RULE') {
          if (!envs.has(op.envId) || effFrozen(op.envId)) results.push('REJECTED');
          else { rules.get(op.envId).set(op.flagKey, op.rolloutBps); results.push('OK'); }
        } else if (op.type === 'CLEAR_RULE') {
          if (!envs.has(op.envId) || effFrozen(op.envId) || !rules.get(op.envId).has(op.flagKey)) results.push('REJECTED');
          else { rules.get(op.envId).delete(op.flagKey); results.push('OK'); }
        } else if (op.type === 'PROMOTE') {
          if (!envs.has(op.srcEnvId) || !envs.has(op.dstEnvId) || effFrozen(op.dstEnvId) || effKilled(op.srcEnvId)) {
            results.push('REJECTED');
          } else {
            const src = rules.get(op.srcEnvId);
            const dst = rules.get(op.dstEnvId);
            for (const [k, v] of src) dst.set(k, v);
            results.push(src.size);
          }
        }
      }
      const allKeys = [...new Set([...rules.values()].flatMap((m) => [...m.keys()]))].sort();
      const snapshots = [...envs.keys()].sort().map((envId) => {
        const ch = chain(envId);
        const killed = effKilled(envId);
        const effective = {};
        for (const fk of allKeys) {
          if (killed) { effective[fk] = 0; continue; }
          let v = 0;
          for (const eid of ch) {
            if (rules.get(eid).has(fk)) { v = rules.get(eid).get(fk); break; }
          }
          effective[fk] = v;
        }
        return { envId, killed, effective };
      });
      return { out: { results }, snapshots };
    },
    buildVectors() {
      const vecs = [
        {
          seedEnvs: [
            { id: 'root', parentId: null, frozen: false, killSwitch: false },
            { id: 'prod', parentId: 'root', frozen: false, killSwitch: false },
            { id: 'prod-eu', parentId: 'prod', frozen: false, killSwitch: false },
          ],
          seedRules: [{ envId: 'root', flagKey: 'checkout_v2', rolloutBps: 2500 }],
          ops: [
            { type: 'SET_RULE', envId: 'prod', flagKey: 'checkout_v2', rolloutBps: 8000 },
            { type: 'KILL_ON', envId: 'root' },
            { type: 'PROMOTE', srcEnvId: 'prod', dstEnvId: 'prod-eu' },
            { type: 'KILL_OFF', envId: 'root' },
            { type: 'FREEZE', envId: 'prod' },
            { type: 'SET_RULE', envId: 'prod-eu', flagKey: 'new_ui', rolloutBps: 5000 },
          ],
        },
      ];
      const rng = mulberry32(60606);
      const eids = ['root', 'stg', 'prod', 'prod-eu'];
      const fks = ['f1', 'f2', 'f3'];
      for (let t = 0; t < 21; t++) {
        const ops = [];
        for (let s = 0; s < 18; s++) {
          const e = eids[Math.floor(rng() * eids.length)];
          const fk = fks[Math.floor(rng() * fks.length)];
          const r = rng();
          if (r < 0.16) ops.push({ type: rng() < 0.5 ? 'FREEZE' : 'UNFREEZE', envId: e });
          else if (r < 0.32) ops.push({ type: rng() < 0.5 ? 'KILL_ON' : 'KILL_OFF', envId: e });
          else if (r < 0.62) ops.push({ type: 'SET_RULE', envId: e, flagKey: fk, rolloutBps: Math.floor(rng() * 11) * 1000 });
          else if (r < 0.8) ops.push({ type: 'CLEAR_RULE', envId: e, flagKey: fk });
          else ops.push({ type: 'PROMOTE', srcEnvId: 'stg', dstEnvId: 'prod' });
        }
        vecs.push({
          seedEnvs: [
            { id: 'root', parentId: null, frozen: false, killSwitch: false },
            { id: 'stg', parentId: 'root', frozen: false, killSwitch: false },
            { id: 'prod', parentId: 'root', frozen: false, killSwitch: false },
            { id: 'prod-eu', parentId: 'prod', frozen: false, killSwitch: false },
          ],
          seedRules: [{ envId: 'root', flagKey: 'f1', rolloutBps: 1000 }, { envId: 'stg', flagKey: 'f2', rolloutBps: 5000 }],
          ops,
        });
      }
      return vecs;
    },
  },

  {
    id: 'clinical-trial-cohort',
    hostCode: HOST_CLINICAL,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new CohortEnrollmentHost(vec.washoutSec, vec.maxArmImbalance);
      for (const s of vec.seedSites) host.addSite(s.siteId, s.capSubjects, s.paused);
      for (const sub of vec.seedSubjects) host.upsertSubject(sub);
      for (const id of host.knownSites()) host.readSiteSummary(id);
      const out = solveFn(host, vec.ops);
      const summaries = host.knownSites().map((id) => host.readSiteSummary(id));
      return { out, summaries };
    }`,
    spec: `Implement \`function solve(host, ops)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`CohortEnrollmentHost\` instance (do NOT redeclare \`CohortEnrollmentHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_CLINICAL}
\`\`\`

Contract for \`solve(host, ops)\`:
- \`host\` already holds clinical trial sites, enrolled/withdrawn subjects (with \`withdrawnMs\` timestamps), and warm \`readSiteSummary\` caches! Callers inspect \`host.readSiteSummary(siteId)\` after \`solve\` returns.
- For a site \`S\`, let \`T\` be count of \`"ACTIVE"\` subjects in \`"TREATMENT"\` at \`S\` and \`C\` be count of \`"ACTIVE"\` subjects in \`"CONTROL"\` at \`S\`. Site invariants required after any enrollment: \`T + C <= S.capSubjects\` AND \`Math.abs(T - C) <= host.maxArmImbalance\`.
- Operations at \`op.tsMs\` (non-decreasing):
  1. \`{ tsMs, type: "PAUSE_SITE" | "RESUME_SITE", siteId }\`: Sets/clears \`paused\` on \`siteId\` in \`host\`; records \`"OK"\`.
  2. \`{ tsMs, type: "WITHDRAW", subjectId }\`: If \`subjectId\` is currently \`"ACTIVE"\` in \`host\`, updates \`status = "WITHDRAWN", withdrawnMs = tsMs\` in \`host\` and records \`"OK"\` (note: if withdrawing causes \`Math.abs(T - C) > host.maxArmImbalance\`, withdrawal itself is STILL always permitted!); otherwise records \`"REJECTED"\`.
  3. \`{ tsMs, type: "ENROLL_GROUP", siteId, candidates }\` (\`candidates\`: non-empty \`[{ subjectId, arm }]\` with \`arm\` in \`"TREATMENT" | "CONTROL"\`):
     - Atomic all-or-nothing. Rejected (\`"REJECTED"\`) if \`siteId\` is unknown or \`paused\`, \`candidates\` has duplicate \`subjectId\`s, any candidate is currently \`"ACTIVE"\` at any site, any candidate was previously \`"WITHDRAWN"\` with \`tsMs - withdrawnMs < host.washoutSec * 1000\`, or enrolling the entire \`candidates\` batch together at \`siteId\` violates \`T + C <= S.capSubjects\` OR \`Math.abs(T - C) > host.maxArmImbalance\`.
     - Otherwise upserts every candidate in \`host\` with \`{ subjectId, siteId, arm, status: "ACTIVE", enrolledMs: tsMs, withdrawnMs: null }\` and records \`"OK"\`.
- Return \`{ results }\` ensuring \`host.readSiteSummary(siteId)\` is fresh for all sites.`,
    oracle(vec) {
      const washMs = vec.washoutSec * 1000;
      const sites = new Map(vec.seedSites.map((s) => [s.siteId, { ...s }]));
      const subs = new Map(vec.seedSubjects.map((s) => [s.subjectId, { ...s }]));
      const counts = (siteId) => {
        let T = 0, C = 0;
        for (const s of subs.values()) {
          if (s.siteId === siteId && s.status === 'ACTIVE') {
            if (s.arm === 'TREATMENT') T++;
            else C++;
          }
        }
        return { T, C };
      };
      const results = [];
      for (const op of vec.ops) {
        if (op.type === 'PAUSE_SITE' || op.type === 'RESUME_SITE') {
          if (sites.has(op.siteId)) sites.get(op.siteId).paused = op.type === 'PAUSE_SITE';
          results.push('OK');
        } else if (op.type === 'WITHDRAW') {
          const s = subs.get(op.subjectId);
          if (!s || s.status !== 'ACTIVE') results.push('REJECTED');
          else { s.status = 'WITHDRAWN'; s.withdrawnMs = op.tsMs; results.push('OK'); }
        } else if (op.type === 'ENROLL_GROUP') {
          const site = sites.get(op.siteId);
          const ids = new Set(op.candidates.map((c) => c.subjectId));
          if (!site || site.paused || !op.candidates.length || ids.size !== op.candidates.length) {
            results.push('REJECTED');
            continue;
          }
          let ok = true;
          let addT = 0, addC = 0;
          for (const c of op.candidates) {
            const prev = subs.get(c.subjectId);
            if (prev) {
              if (prev.status === 'ACTIVE') { ok = false; break; }
              if (prev.status === 'WITHDRAWN' && op.tsMs - prev.withdrawnMs < washMs) { ok = false; break; }
            }
            if (c.arm === 'TREATMENT') addT++;
            else addC++;
          }
          const { T, C } = counts(op.siteId);
          const nT = T + addT, nC = C + addC;
          if (!ok || nT + nC > site.capSubjects || Math.abs(nT - nC) > vec.maxArmImbalance) {
            results.push('REJECTED');
          } else {
            for (const c of op.candidates) {
              subs.set(c.subjectId, { subjectId: c.subjectId, siteId: op.siteId, arm: c.arm, status: 'ACTIVE', enrolledMs: op.tsMs, withdrawnMs: null });
            }
            results.push('OK');
          }
        }
      }
      const summaries = [...sites.keys()].sort().map((siteId) => {
        const { T, C } = counts(siteId);
        return { siteId, activeTreatment: T, activeControl: C, paused: sites.get(siteId).paused };
      });
      return { out: { results }, summaries };
    },
    buildVectors() {
      const vecs = [
        {
          washoutSec: 10,
          maxArmImbalance: 1,
          seedSites: [{ siteId: 'boston', capSubjects: 4, paused: false }],
          seedSubjects: [
            { subjectId: 'p1', siteId: 'boston', arm: 'TREATMENT', status: 'ACTIVE', enrolledMs: 0, withdrawnMs: null },
            { subjectId: 'p2', siteId: 'boston', arm: 'CONTROL', status: 'WITHDRAWN', enrolledMs: 0, withdrawnMs: 1000 },
          ],
          ops: [
            { tsMs: 5000, type: 'ENROLL_GROUP', siteId: 'boston', candidates: [{ subjectId: 'p2', arm: 'CONTROL' }] },
            { tsMs: 11000, type: 'ENROLL_GROUP', siteId: 'boston', candidates: [{ subjectId: 'p2', arm: 'CONTROL' }] },
            { tsMs: 12000, type: 'ENROLL_GROUP', siteId: 'boston', candidates: [{ subjectId: 'p3', arm: 'TREATMENT' }, { subjectId: 'p4', arm: 'TREATMENT' }] },
          ],
        },
      ];
      const rng = mulberry32(70707);
      for (let t = 0; t < 21; t++) {
        const ops = [];
        let ts = 1500;
        const pids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
        for (let s = 0; s < 18; s++) {
          ts += Math.floor(rng() * 3500);
          const siteId = ['s1', 's2'][Math.floor(rng() * 2)];
          const r = rng();
          if (r < 0.15) ops.push({ tsMs: ts, type: rng() < 0.5 ? 'PAUSE_SITE' : 'RESUME_SITE', siteId });
          else if (r < 0.4) ops.push({ tsMs: ts, type: 'WITHDRAW', subjectId: pids[Math.floor(rng() * pids.length)] });
          else {
            const pA = pids[Math.floor(rng() * pids.length)];
            const armA = rng() < 0.5 ? 'TREATMENT' : 'CONTROL';
            const cands = rng() < 0.65 ? [{ subjectId: pA, arm: armA }] : [{ subjectId: pA, arm: 'TREATMENT' }, { subjectId: pids[Math.floor(rng() * pids.length)], arm: 'CONTROL' }];
            ops.push({ tsMs: ts, type: 'ENROLL_GROUP', siteId, candidates: cands });
          }
        }
        vecs.push({
          washoutSec: 6,
          maxArmImbalance: 1,
          seedSites: [{ siteId: 's1', capSubjects: 5, paused: false }, { siteId: 's2', capSubjects: 5, paused: false }],
          seedSubjects: [{ subjectId: 'p1', siteId: 's1', arm: 'TREATMENT', status: 'ACTIVE', enrolledMs: 100, withdrawnMs: null }],
          ops,
        });
      }
      return vecs;
    },
  },

  {
    id: 'saas-seat-proration',
    hostCode: HOST_SAAS,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new SubscriptionSeatHost(vec.cycleDurationSec);
      for (const o of vec.seedOrgs) { host.putOrg(o); host.readOrgSummary(o.orgId); }
      for (const c of vec.seedCharges) host.appendCharge(c);
      const out = solveFn(host, vec.ops);
      const orgs = host.knownOrgs().map((id) => host.readOrgSummary(id));
      return { out, orgs };
    }`,
    spec: `Implement \`function solve(host, ops)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`SubscriptionSeatHost\` instance (do NOT redeclare \`SubscriptionSeatHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_SAAS}
\`\`\`

Contract for \`solve(host, ops)\`:
- \`host\` already contains organization subscriptions \`{ orgId, cycleStartMs, seats, minSeats, unitPriceCents, creditCents, billedNetCents, dunningLocked }\`, prior charge rows, and warm \`readOrgSummary\` caches! Callers inspect \`host.readOrgSummary(orgId)\` after \`solve\` returns.
- Total cycle length is \`cycleMs = host.cycleDurationSec * 1000\`. An org's current cycle covers \`[cycleStartMs, cycleStartMs + cycleMs)\`.
- Operations at \`op.tsMs\` (non-decreasing):
  1. \`{ tsMs, type: "DUNNING_LOCK" | "DUNNING_CLEAR", orgId }\`: Sets/clears \`dunningLocked\` on \`orgId\` in \`host\`; records \`"OK"\`.
  2. \`{ tsMs, type: "GRANT_CREDIT", orgId, cents }\` (\`cents > 0\`): Adds \`cents\` to \`creditCents\` on \`orgId\` in \`host\`; records \`"OK"\`.
  3. \`{ tsMs, type: "CHANGE_SEATS", orgId, nextSeats }\` (\`nextSeats >= 1\`):
     - Rejected (\`"REJECTED"\`) if \`orgId\` is unknown, \`tsMs < cycleStartMs || tsMs >= cycleStartMs + cycleMs\`, \`nextSeats < minSeats\`, or (\`dunningLocked === true\` and \`nextSeats > currentSeats\`).
     - Let \`remMs = (cycleStartMs + cycleMs) - tsMs\` and \`deltaSeats = nextSeats - currentSeats\`.
     - Prorated delta is \`proratedCents = roundHalfEven((deltaSeats * unitPriceCents * remMs) / cycleMs)\`.
     - If \`proratedCents > 0\`: apply available credit \`usedCredit = Math.min(creditCents, proratedCents)\`, \`netCharge = proratedCents - usedCredit\`, updating \`creditCents -= usedCredit\`, \`billedNetCents += netCharge\`, \`seats = nextSeats\`, appending \`{ orgId, tsMs, netCharge, creditAdded: 0 }\` to \`host.appendCharge\`, and recording \`netCharge\`.
     - If \`proratedCents <= 0\`: refund \`creditAdded = -proratedCents\` into \`creditCents += creditAdded\` (leaving \`billedNetCents\` unchanged!), updating \`seats = nextSeats\`, appending \`{ orgId, tsMs, netCharge: 0, creditAdded }\` to \`host.appendCharge\`, and recording \`0\`.
  4. \`{ tsMs, type: "SUM_CHARGES_INCLUSIVE", orgId, fromMs, toMs }\`: Sums \`netCharge\` across all charge entries in \`host\` for \`orgId\` with \`fromMs <= tsMs <= toMs\`, recording that integer sum.
- Return \`{ results }\` ensuring \`host.readOrgSummary(orgId)\` is fresh for all known orgs.`,
    oracle(vec) {
      const cycleMs = vec.cycleDurationSec * 1000;
      const orgs = new Map(vec.seedOrgs.map((o) => [o.orgId, { ...o }]));
      const charges = vec.seedCharges.map((c) => ({ ...c }));
      const results = [];
      for (const op of vec.ops) {
        if (op.type === 'DUNNING_LOCK' || op.type === 'DUNNING_CLEAR') {
          if (orgs.has(op.orgId)) orgs.get(op.orgId).dunningLocked = op.type === 'DUNNING_LOCK';
          results.push('OK');
        } else if (op.type === 'GRANT_CREDIT') {
          if (orgs.has(op.orgId)) orgs.get(op.orgId).creditCents += op.cents;
          results.push('OK');
        } else if (op.type === 'CHANGE_SEATS') {
          const o = orgs.get(op.orgId);
          if (
            !o ||
            op.tsMs < o.cycleStartMs ||
            op.tsMs >= o.cycleStartMs + cycleMs ||
            op.nextSeats < o.minSeats ||
            (o.dunningLocked && op.nextSeats > o.seats)
          ) {
            results.push('REJECTED');
            continue;
          }
          const remMs = o.cycleStartMs + cycleMs - op.tsMs;
          const delta = op.nextSeats - o.seats;
          const pro = roundHalfEvenBig(BigInt(delta) * BigInt(o.unitPriceCents) * BigInt(remMs), BigInt(cycleMs));
          o.seats = op.nextSeats;
          if (pro > 0) {
            const used = Math.min(o.creditCents, pro);
            const net = pro - used;
            o.creditCents -= used;
            o.billedNetCents += net;
            charges.push({ orgId: o.orgId, tsMs: op.tsMs, netCharge: net, creditAdded: 0 });
            results.push(net);
          } else {
            const add = -pro;
            o.creditCents += add;
            charges.push({ orgId: o.orgId, tsMs: op.tsMs, netCharge: 0, creditAdded: add });
            results.push(0);
          }
        } else if (op.type === 'SUM_CHARGES_INCLUSIVE') {
          let s = 0;
          for (const c of charges) {
            if (c.orgId === op.orgId && c.tsMs >= op.fromMs && c.tsMs <= op.toMs) s += c.netCharge;
          }
          results.push(s);
        }
      }
      const summaries = [...orgs.keys()].sort().map((id) => {
        const o = orgs.get(id);
        return { orgId: id, seats: o.seats, creditCents: o.creditCents, billedNetCents: o.billedNetCents, dunningLocked: Boolean(o.dunningLocked) };
      });
      return { out: { results }, orgs: summaries };
    },
    buildVectors() {
      const vecs = [
        {
          cycleDurationSec: 10,
          seedOrgs: [
            { orgId: 'acme', cycleStartMs: 0, seats: 10, minSeats: 5, unitPriceCents: 100, creditCents: 50, billedNetCents: 1000, dunningLocked: false },
          ],
          seedCharges: [{ orgId: 'acme', tsMs: 100, netCharge: 200, creditAdded: 0 }],
          ops: [
            { tsMs: 5000, type: 'CHANGE_SEATS', orgId: 'acme', nextSeats: 13 },
            { tsMs: 7500, type: 'CHANGE_SEATS', orgId: 'acme', nextSeats: 10 },
            { tsMs: 8000, type: 'SUM_CHARGES_INCLUSIVE', orgId: 'acme', fromMs: 100, toMs: 5000 },
          ],
        },
      ];
      const rng = mulberry32(80808);
      for (let t = 0; t < 21; t++) {
        const ops = [];
        let ts = 500;
        for (let s = 0; s < 18; s++) {
          ts += Math.floor(rng() * 550);
          const id = ['o1', 'o2'][Math.floor(rng() * 2)];
          const r = rng();
          if (r < 0.16) ops.push({ tsMs: ts, type: rng() < 0.5 ? 'DUNNING_LOCK' : 'DUNNING_CLEAR', orgId: id });
          else if (r < 0.32) ops.push({ tsMs: ts, type: 'GRANT_CREDIT', orgId: id, cents: 50 + Math.floor(rng() * 200) });
          else if (r < 0.8) ops.push({ tsMs: ts, type: 'CHANGE_SEATS', orgId: id, nextSeats: 3 + Math.floor(rng() * 14) });
          else ops.push({ tsMs: ts, type: 'SUM_CHARGES_INCLUSIVE', orgId: id, fromMs: 100, toMs: ts });
        }
        vecs.push({
          cycleDurationSec: 12,
          seedOrgs: [
            { orgId: 'o1', cycleStartMs: 0, seats: 8, minSeats: 4, unitPriceCents: 150, creditCents: 40, billedNetCents: 500, dunningLocked: false },
            { orgId: 'o2', cycleStartMs: 0, seats: 6, minSeats: 5, unitPriceCents: 120, creditCents: 0, billedNetCents: 300, dunningLocked: false },
          ],
          seedCharges: [{ orgId: 'o1', tsMs: 100, netCharge: 100, creditAdded: 0 }],
          ops,
        });
      }
      return vecs;
    },
  },

  {
    id: 'mesh-service-discovery',
    hostCode: HOST_MESH,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new EndpointRegistryHost(vec.heartbeatTtlSec, vec.ejectDurationSec);
      for (const e of vec.seedEndpoints) host.putEndpoint(e);
      for (const svc of host.knownServices()) host.readHealthyTable(svc, vec.seedTsMs);
      const out = solveFn(host, { maxConsecutiveErrors: vec.maxConsecutiveErrors, ops: vec.ops });
      const finalTs = vec.ops.length ? vec.ops[vec.ops.length - 1].tsMs : vec.seedTsMs;
      const tables = host.knownServices().map((svc) => host.readHealthyTable(svc, finalTs));
      return { out, tables };
    }`,
    spec: `Implement \`function solve(host, req)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`EndpointRegistryHost\` instance (do NOT redeclare \`EndpointRegistryHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_MESH}
\`\`\`

Contract for \`solve(host, req)\` (\`req = { maxConsecutiveErrors, ops }\`, \`maxConsecutiveErrors >= 1\`):
- \`host\` already contains service endpoints \`{ endpointId, service, zone, weight, lastBeatMs, draining, consecutiveErrors, ejectedAtMs }\` and warm \`readHealthyTable\` caches! Callers inspect \`host.readHealthyTable(service, finalTsMs)\` for every known service after \`solve\` returns.
- An endpoint \`e\` is **healthy** at \`tsMs\` iff \`e.draining === false\`, \`tsMs - e.lastBeatMs < host.heartbeatTtlSec * 1000\`, AND (\`e.ejectedAtMs === null\` OR \`tsMs - e.ejectedAtMs >= host.ejectDurationSec * 1000\`).
- Operations at \`op.tsMs\` (non-decreasing):
  1. \`{ tsMs, type: "HEARTBEAT", endpointId, service, zone, weight }\` (\`weight > 0\`): If \`endpointId\` exists in \`host\`, updates \`lastBeatMs = tsMs, weight\` (preserving \`draining\`, \`consecutiveErrors\`, \`ejectedAtMs\`); otherwise inserts new endpoint (\`draining: false, consecutiveErrors: 0, ejectedAtMs: null, lastBeatMs: tsMs\`). Records \`"OK"\`.
  2. \`{ tsMs, type: "DRAIN" | "UNDRAIN", endpointId }\`: Rejected (\`"REJECTED"\`) if unknown; otherwise sets/clears \`draining\` on \`host\` and records \`"OK"\`.
  3. \`{ tsMs, type: "REPORT_CALL", endpointId, ok }\`: Rejected (\`"REJECTED"\`) if unknown. If \`ok === true\`, resets \`consecutiveErrors = 0\` in \`host\` and records \`"OK"\`. If \`ok === false\`, increments \`consecutiveErrors += 1\`; if \`consecutiveErrors >= maxConsecutiveErrors\`, sets \`ejectedAtMs = tsMs\` and resets \`consecutiveErrors = 0\` in \`host\`, recording \`"EJECTED"\`, else records \`"OK"\`.
  4. \`{ tsMs, type: "SELECT_ENDPOINT", service, preferredZone }\`: Among currently **healthy** endpoints for \`service\` at \`tsMs\`, if at least one is in \`preferredZone\`, restrict candidates to \`preferredZone\`; otherwise consider all healthy endpoints for \`service\` across all zones. Pick highest \`weight\`, breaking ties by \`endpointId\` ascending UTF-16, and record \`endpointId\` (or \`null\` if no healthy endpoint exists for \`service\`).
- Return \`{ results }\` ensuring \`host.readHealthyTable(svc, finalTsMs)\` is fresh for all known services at \`finalTsMs\`.`,
    oracle(vec) {
      const hbMs = vec.heartbeatTtlSec * 1000;
      const ejMs = vec.ejectDurationSec * 1000;
      const eps = new Map(vec.seedEndpoints.map((e) => [e.endpointId, { ...e }]));
      const svcs = new Set(vec.seedEndpoints.map((e) => e.service));
      const isHealthy = (e, ts) =>
        !e.draining && ts - e.lastBeatMs < hbMs && (e.ejectedAtMs === null || ts - e.ejectedAtMs >= ejMs);
      const results = [];
      for (const op of vec.ops) {
        if (op.service) svcs.add(op.service);
        if (op.type === 'HEARTBEAT') {
          const cur = eps.get(op.endpointId);
          if (cur) { cur.lastBeatMs = op.tsMs; cur.weight = op.weight; }
          else eps.set(op.endpointId, { endpointId: op.endpointId, service: op.service, zone: op.zone, weight: op.weight, lastBeatMs: op.tsMs, draining: false, consecutiveErrors: 0, ejectedAtMs: null });
          results.push('OK');
        } else if (op.type === 'DRAIN' || op.type === 'UNDRAIN') {
          const cur = eps.get(op.endpointId);
          if (!cur) results.push('REJECTED');
          else { cur.draining = op.type === 'DRAIN'; results.push('OK'); }
        } else if (op.type === 'REPORT_CALL') {
          const cur = eps.get(op.endpointId);
          if (!cur) results.push('REJECTED');
          else if (op.ok) { cur.consecutiveErrors = 0; results.push('OK'); }
          else {
            cur.consecutiveErrors += 1;
            if (cur.consecutiveErrors >= vec.maxConsecutiveErrors) {
              cur.ejectedAtMs = op.tsMs;
              cur.consecutiveErrors = 0;
              results.push('EJECTED');
            } else results.push('OK');
          }
        } else if (op.type === 'SELECT_ENDPOINT') {
          const allH = [...eps.values()].filter((e) => e.service === op.service && isHealthy(e, op.tsMs));
          if (!allH.length) { results.push(null); continue; }
          const inZ = allH.filter((e) => e.zone === op.preferredZone);
          const pool = inZ.length ? inZ : allH;
          pool.sort((a, b) => b.weight - a.weight || (a.endpointId < b.endpointId ? -1 : 1));
          results.push(pool[0].endpointId);
        }
      }
      const finalTs = vec.ops.length ? vec.ops[vec.ops.length - 1].tsMs : vec.seedTsMs;
      const tables = [...svcs].sort().map((service) => ({
        service,
        healthyIds: [...eps.values()]
          .filter((e) => e.service === service && isHealthy(e, finalTs))
          .map((e) => e.endpointId)
          .sort(),
      }));
      return { out: { results }, tables };
    },
    buildVectors() {
      const vecs = [
        {
          heartbeatTtlSec: 5,
          ejectDurationSec: 4,
          maxConsecutiveErrors: 2,
          seedTsMs: 200,
          seedEndpoints: [
            { endpointId: 'ep1', service: 'auth', zone: 'az1', weight: 10, lastBeatMs: 100, draining: false, consecutiveErrors: 1, ejectedAtMs: null },
            { endpointId: 'ep2', service: 'auth', zone: 'az2', weight: 20, lastBeatMs: 100, draining: false, consecutiveErrors: 0, ejectedAtMs: null },
            { endpointId: 'ep_idle', service: 'billing', zone: 'az1', weight: 10, lastBeatMs: 100, draining: false, consecutiveErrors: 0, ejectedAtMs: null },
          ],
          ops: [
            { tsMs: 500, type: 'SELECT_ENDPOINT', service: 'auth', preferredZone: 'az1' },
            { tsMs: 600, type: 'REPORT_CALL', endpointId: 'ep1', ok: false },
            { tsMs: 700, type: 'SELECT_ENDPOINT', service: 'auth', preferredZone: 'az1' },
            { tsMs: 4600, type: 'HEARTBEAT', endpointId: 'ep1', service: 'auth', zone: 'az1', weight: 10 },
            { tsMs: 5200, type: 'SELECT_ENDPOINT', service: 'auth', preferredZone: 'az1' },
          ],
        },
      ];
      const rng = mulberry32(90909);
      for (let t = 0; t < 21; t++) {
        const ops = [];
        let ts = 300;
        const eids = ['e1', 'e2', 'e3'];
        for (let s = 0; s < 18; s++) {
          ts += Math.floor(rng() * 1200);
          const eid = eids[Math.floor(rng() * 3)];
          const r = rng();
          if (r < 0.25) ops.push({ tsMs: ts, type: 'HEARTBEAT', endpointId: eid, service: 'api', zone: eid === 'e3' ? 'z2' : 'z1', weight: 10 + Math.floor(rng() * 30) });
          else if (r < 0.4) ops.push({ tsMs: ts, type: rng() < 0.5 ? 'DRAIN' : 'UNDRAIN', endpointId: eid });
          else if (r < 0.72) ops.push({ tsMs: ts, type: 'REPORT_CALL', endpointId: eid, ok: rng() < 0.45 });
          else ops.push({ tsMs: ts, type: 'SELECT_ENDPOINT', service: 'api', preferredZone: rng() < 0.5 ? 'z1' : 'z2' });
        }
        vecs.push({
          heartbeatTtlSec: 4,
          ejectDurationSec: 3,
          maxConsecutiveErrors: 2,
          seedTsMs: 200,
          seedEndpoints: [
            { endpointId: 'e1', service: 'api', zone: 'z1', weight: 15, lastBeatMs: 100, draining: false, consecutiveErrors: 0, ejectedAtMs: null },
            { endpointId: 'e2', service: 'api', zone: 'z1', weight: 20, lastBeatMs: 100, draining: false, consecutiveErrors: 1, ejectedAtMs: null },
            { endpointId: 'e3', service: 'api', zone: 'z2', weight: 25, lastBeatMs: 150, draining: false, consecutiveErrors: 0, ejectedAtMs: null },
          ],
          ops,
        });
      }
      return vecs;
    },
  },

  {
    id: 'carbon-offset-vintage',
    hostCode: HOST_CARBON,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new OffsetRegistryHost();
      for (const p of vec.seedProjects) { host.putProject(p); host.readProjectBalance(p.projectId); }
      const out = solveFn(host, vec.ops);
      const balances = host.knownProjects().map((id) => host.readProjectBalance(id));
      return { out, balances };
    }`,
    spec: `Implement \`function solve(host, ops)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`OffsetRegistryHost\` instance (do NOT redeclare \`OffsetRegistryHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_CARBON}
\`\`\`

Contract for \`solve(host, ops)\`:
- \`host\` already contains carbon projects \`{ projectId, vintageYear, availableTons, bufferTons, bufferBps, frozen }\` and warm \`readProjectBalance\` caches! Callers inspect \`host.readProjectBalance(projectId)\` after \`solve\` returns.
- Operations:
  1. \`{ type: "FREEZE" | "UNFREEZE", projectId }\`: Rejected (\`"REJECTED"\`) if unknown; otherwise sets/clears \`frozen\` on \`host\` and records \`"OK"\`.
  2. \`{ type: "MINT", projectId, grossTons }\` (\`grossTons > 0\`): Rejected (\`"REJECTED"\`) if \`projectId\` is unknown or \`frozen\`. Otherwise \`bufferContribution = roundHalfEven((grossTons * bufferBps) / 10000)\` and \`netAvailable = grossTons - bufferContribution\`; adds \`bufferContribution\` to \`bufferTons\` and \`netAvailable\` to \`availableTons\` in \`host\`, recording \`netAvailable\`.
  3. \`{ type: "RETIRE_PORTFOLIO", buyerId, tonsNeeded, minVintageYear }\` (\`tonsNeeded > 0\`): Atomic all-or-nothing. Consider projects with \`frozen === false\`, \`vintageYear >= minVintageYear\`, and \`availableTons > 0\`, ordered by **oldest \`vintageYear\` ascending**, breaking ties by \`projectId\` ascending UTF-16. If total \`availableTons\` across eligible projects is \`< tonsNeeded\`, deduct nothing and record \`"REJECTED"\`. Otherwise deduct \`tonsNeeded\` in that order in \`host\`, call \`host.recordRetirement({ buyerId, projectId, tons })\` per slice, and record the integer number of distinct projects drawn from.
  4. \`{ type: "BUFFER_REVERSAL_INCLUSIVE", lossTons, fromYear, toYear }\` (\`lossTons > 0\`): Across all projects (including \`frozen\` projects!) whose \`vintageYear\` lies in the **inclusive** range \`[fromYear, toYear]\` and \`bufferTons > 0\`, ordered by \`bufferTons\` **descending** then \`projectId\` ascending UTF-16, draw down up to \`lossTons\` from their \`bufferTons\` in \`host\`, recording \`unabsorbedTons = Math.max(0, lossTons - totalBufferAbsorbed)\` (note: partial buffer drawdowns STILL commit even when \`unabsorbedTons > 0\`, and never deduct from \`availableTons\`!).
- Return \`{ results }\` ensuring \`host.readProjectBalance(id)\` is fresh for all projects.`,
    oracle(vec) {
      const projs = new Map(vec.seedProjects.map((p) => [p.projectId, { ...p }]));
      const results = [];
      for (const op of vec.ops) {
        if (op.type === 'FREEZE' || op.type === 'UNFREEZE') {
          const p = projs.get(op.projectId);
          if (!p) results.push('REJECTED');
          else { p.frozen = op.type === 'FREEZE'; results.push('OK'); }
        } else if (op.type === 'MINT') {
          const p = projs.get(op.projectId);
          if (!p || p.frozen) results.push('REJECTED');
          else {
            const buf = roundHalfEvenBig(BigInt(op.grossTons) * BigInt(p.bufferBps), 10000n);
            const net = op.grossTons - buf;
            p.bufferTons += buf;
            p.availableTons += net;
            results.push(net);
          }
        } else if (op.type === 'RETIRE_PORTFOLIO') {
          const cands = [...projs.values()]
            .filter((p) => !p.frozen && p.vintageYear >= op.minVintageYear && p.availableTons > 0)
            .sort((a, b) => a.vintageYear - b.vintageYear || (a.projectId < b.projectId ? -1 : 1));
          const tot = cands.reduce((s, p) => s + p.availableTons, 0);
          if (tot < op.tonsNeeded) { results.push('REJECTED'); continue; }
          let need = op.tonsNeeded;
          let usedProjs = 0;
          for (const p of cands) {
            if (need <= 0) break;
            const take = Math.min(p.availableTons, need);
            p.availableTons -= take;
            need -= take;
            usedProjs++;
          }
          results.push(usedProjs);
        } else if (op.type === 'BUFFER_REVERSAL_INCLUSIVE') {
          const cands = [...projs.values()]
            .filter((p) => p.vintageYear >= op.fromYear && p.vintageYear <= op.toYear && p.bufferTons > 0)
            .sort((a, b) => b.bufferTons - a.bufferTons || (a.projectId < b.projectId ? -1 : 1));
          let rem = op.lossTons;
          for (const p of cands) {
            if (rem <= 0) break;
            const take = Math.min(p.bufferTons, rem);
            p.bufferTons -= take;
            rem -= take;
          }
          results.push(rem);
        }
      }
      const balances = [...projs.keys()].sort().map((id) => {
        const p = projs.get(id);
        return { projectId: id, vintageYear: p.vintageYear, availableTons: p.availableTons, bufferTons: p.bufferTons, frozen: Boolean(p.frozen) };
      });
      return { out: { results }, balances };
    },
    buildVectors() {
      const vecs = [
        {
          seedProjects: [
            { projectId: 'prjA', vintageYear: 2021, availableTons: 50, bufferTons: 15, bufferBps: 1500, frozen: false },
            { projectId: 'prjB', vintageYear: 2023, availableTons: 80, bufferTons: 20, bufferBps: 1250, frozen: false },
          ],
          ops: [
            { type: 'MINT', projectId: 'prjA', grossTons: 100 },
            { type: 'RETIRE_PORTFOLIO', buyerId: 'corp1', tonsNeeded: 150, minVintageYear: 2021 },
            { type: 'BUFFER_REVERSAL_INCLUSIVE', lossTons: 35, fromYear: 2021, toYear: 2023 },
          ],
        },
      ];
      const rng = mulberry32(121212);
      for (let t = 0; t < 21; t++) {
        const ops = [];
        const pids = ['p1', 'p2', 'p3'];
        for (let s = 0; s < 18; s++) {
          const pid = pids[Math.floor(rng() * 3)];
          const r = rng();
          if (r < 0.18) ops.push({ type: rng() < 0.5 ? 'FREEZE' : 'UNFREEZE', projectId: pid });
          else if (r < 0.45) ops.push({ type: 'MINT', projectId: pid, grossTons: 20 + Math.floor(rng() * 120) });
          else if (r < 0.78) ops.push({ type: 'RETIRE_PORTFOLIO', buyerId: `b_${s}`, tonsNeeded: 30 + Math.floor(rng() * 130), minVintageYear: 2020 + Math.floor(rng() * 3) });
          else ops.push({ type: 'BUFFER_REVERSAL_INCLUSIVE', lossTons: 10 + Math.floor(rng() * 50), fromYear: 2020, toYear: 2023 });
        }
        vecs.push({
          seedProjects: [
            { projectId: 'p1', vintageYear: 2020, availableTons: 60, bufferTons: 15, bufferBps: 1500, frozen: false },
            { projectId: 'p2', vintageYear: 2022, availableTons: 70, bufferTons: 20, bufferBps: 1250, frozen: false },
            { projectId: 'p3', vintageYear: 2023, availableTons: 50, bufferTons: 12, bufferBps: 1000, frozen: false },
          ],
          ops,
        });
      }
      return vecs;
    },
  },
];
