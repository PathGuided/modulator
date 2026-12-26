// Twelve stateful multi-command JavaScript engines with orthogonal feature modifiers,
// independent reference oracles, seeded t=2 pairwise-collision mutants, and deterministic
// combinatorial test suites for the NIST pairwise covering-trace study.

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

export const cases = [
  // ==========================================================================
  // 1. delegation-acl
  // ==========================================================================
  {
    id: 'delegation-acl',
    fnName: 'stepCapabilityVault',
    initState: { seq: 0, alerts: 0, tokens: {} },
    config: { maxDepth: 2, graceWindow: 15 },
    spec: `Implement \`stepCapabilityVault(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, alerts: 0, tokens: {} }\`, where each \`tokens[id]\` has \`{ id, parentId, canWrite, depth, expiresAt, suspended, revoked }\`.
- \`cfg\`: \`{ maxDepth, graceWindow }\` (positive integers).

Specification:

**Token Grants & Normal Access**: \`{ op: "GRANT", id, canWrite, ttl, now }\` creates root token \`{ id, parentId: null, canWrite: Boolean(canWrite), depth: 0, expiresAt: now + ttl, suspended: false, revoked: false }\` and replies \`{ ok: true, seq }\`, or rejects \`{ ok: false, code: "EXISTS", seq }\` if \`tokens[id]\` already exists. \`{ op: "USE", id, mode, graceRead = false, breakGlass = false, now }\` (\`mode\` in \`"READ" | "WRITE"\`) allows active unexpired access with \`{ ok: true, via: "NORMAL", seq }\`, requiring \`tokens[id].canWrite\` when \`mode === "WRITE"\` (otherwise \`"SCOPE_DENIED"\`), and rejecting \`"UNKNOWN"\` when \`!tokens[id]\`.

**Sub-Delegation Attenuation**: \`{ op: "DELEGATE", parentId, id, canWrite, ttl, now }\` creates a child token under \`parentId\` with \`depth: parent.depth + 1\`, \`canWrite: Boolean(canWrite)\`, and \`expiresAt: Math.min(now + ttl, parent.expiresAt)\`, replying \`{ ok: true, expiresAt, seq }\`. Delegation checks in order: \`"EXISTS"\` if \`tokens[id]\` exists, \`"BAD_PARENT"\` if \`!tokens[parentId]\`, \`"PARENT_INACTIVE"\` if any token in \`parentId\`'s lineage up to root is revoked, suspended, or has \`now >= expiresAt\`, \`"DEPTH_LIMIT"\` if \`parent.depth + 1 > cfg.maxDepth\`, and \`"ESCALATION"\` if \`canWrite === true && !parent.canWrite\`.

**Read-Only Grace & Break-Glass Emergency**: On \`"USE"\`, \`graceRead === true\` permits \`"READ"\` access with \`{ ok: true, via: "GRACE", seq }\` (without incrementing \`alerts\`) during a post-expiry window \`lineageMinExpiry <= now < lineageMinExpiry + cfg.graceWindow\`, and also permits \`"READ"\` while one or more lineage tokens are suspended (provided \`now < lineageMinExpiry + cfg.graceWindow\`). \`breakGlass === true\` overrides lineage suspension on an unexpired token (\`now < lineageMinExpiry\`) for any within-scope \`mode\`, incrementing \`alerts += 1\` and replying \`{ ok: true, via: "BREAK_GLASS", seq }\`; \`breakGlass\` neither extends \`expiresAt\` nor grants write scope to a read-only token.

**Suspension, Cascading Revocation & Audit Precedence**: \`"SUSPEND"\` (\`{ op: "SUSPEND", id, now }\`) and \`"RESUME"\` (\`{ op: "RESUME", id, now }\`) reject \`"UNKNOWN"\` if \`!tokens[id]\`, then \`"ALREADY_REVOKED"\` if \`id\` or any ancestor is revoked; \`"RESUME"\` also rejects \`"EXPIRED"\` if \`now >= tokens[id].expiresAt\`; otherwise they toggle \`tokens[id].suspended\` (\`true\` / \`false\`) without mutating descendant \`suspended\` fields and reply \`{ ok: true, seq }\`. \`"REVOKE"\` (\`{ op: "REVOKE", id, now }\`) rejects \`"UNKNOWN"\` if \`!tokens[id]\`; otherwise permanently sets \`revoked = true, suspended = false\` on \`id\` and every transitive descendant, replying \`{ ok: true, count, seq }\` where \`count\` is the number of tokens newly marked \`revoked\`. On \`"USE"\`, lineage revocation (\`"REVOKED"\`) overrides scope, expiry, grace, and break-glass; \`"SCOPE_DENIED"\` is checked before expiry (\`"EXPIRED"\`) and suspension (\`"SUSPENDED"\`). Every command increments \`seq\` by 1 at entry and includes \`seq: nextState.seq\` in \`reply\`.`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;

      function lineage(id) {
        const chain = [];
        let cur = s.tokens[id];
        while (cur) {
          chain.push(cur);
          cur = cur.parentId ? s.tokens[cur.parentId] : null;
        }
        return chain;
      }

      if (cmd.op === 'GRANT') {
        if (s.tokens[cmd.id]) return { state: s, reply: { ok: false, code: 'EXISTS', seq } };
        s.tokens[cmd.id] = {
          id: cmd.id,
          parentId: null,
          canWrite: Boolean(cmd.canWrite),
          depth: 0,
          expiresAt: cmd.now + cmd.ttl,
          suspended: false,
          revoked: false,
        };
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'DELEGATE') {
        if (s.tokens[cmd.id]) return { state: s, reply: { ok: false, code: 'EXISTS', seq } };
        const p = s.tokens[cmd.parentId];
        if (!p) return { state: s, reply: { ok: false, code: 'BAD_PARENT', seq } };
        const chain = lineage(cmd.parentId);
        if (chain.some(t => t.revoked || t.suspended || cmd.now >= t.expiresAt)) {
          return { state: s, reply: { ok: false, code: 'PARENT_INACTIVE', seq } };
        }
        if (p.depth + 1 > cfg.maxDepth) return { state: s, reply: { ok: false, code: 'DEPTH_LIMIT', seq } };
        if (cmd.canWrite === true && !p.canWrite) return { state: s, reply: { ok: false, code: 'ESCALATION', seq } };
        const expiresAt = Math.min(cmd.now + cmd.ttl, p.expiresAt);
        s.tokens[cmd.id] = {
          id: cmd.id,
          parentId: cmd.parentId,
          canWrite: Boolean(cmd.canWrite),
          depth: p.depth + 1,
          expiresAt,
          suspended: false,
          revoked: false,
        };
        return { state: s, reply: { ok: true, expiresAt, seq } };
      }

      if (cmd.op === 'SUSPEND' || cmd.op === 'RESUME') {
        const t = s.tokens[cmd.id];
        if (!t) return { state: s, reply: { ok: false, code: 'UNKNOWN', seq } };
        const chain = lineage(cmd.id);
        if (chain.some(x => x.revoked)) return { state: s, reply: { ok: false, code: 'ALREADY_REVOKED', seq } };
        if (cmd.op === 'RESUME' && cmd.now >= t.expiresAt) {
          return { state: s, reply: { ok: false, code: 'EXPIRED', seq } };
        }
        t.suspended = cmd.op === 'SUSPEND';
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'REVOKE') {
        if (!s.tokens[cmd.id]) return { state: s, reply: { ok: false, code: 'UNKNOWN', seq } };
        let count = 0;
        for (const tok of Object.values(s.tokens)) {
          const chain = lineage(tok.id);
          if (chain.some(x => x.id === cmd.id)) {
            if (!tok.revoked) count += 1;
            tok.revoked = true;
            tok.suspended = false;
          }
        }
        return { state: s, reply: { ok: true, count, seq } };
      }

      if (cmd.op === 'USE') {
        const t = s.tokens[cmd.id];
        if (!t) return { state: s, reply: { ok: false, code: 'UNKNOWN', seq } };
        const chain = lineage(cmd.id);
        if (chain.some(x => x.revoked)) return { state: s, reply: { ok: false, code: 'REVOKED', seq } };
        if (cmd.mode === 'WRITE' && !t.canWrite) return { state: s, reply: { ok: false, code: 'SCOPE_DENIED', seq } };
        const minExp = Math.min(...chain.map(x => x.expiresAt));
        const anySusp = chain.some(x => x.suspended);
        if (cmd.now >= minExp) {
          if (cmd.mode === 'READ' && cmd.graceRead === true && cmd.now < minExp + cfg.graceWindow) {
            return { state: s, reply: { ok: true, via: 'GRACE', seq } };
          }
          return { state: s, reply: { ok: false, code: 'EXPIRED', seq } };
        }
        if (anySusp) {
          if (cmd.breakGlass === true) {
            s.alerts += 1;
            return { state: s, reply: { ok: true, via: 'BREAK_GLASS', seq } };
          }
          if (cmd.mode === 'READ' && cmd.graceRead === true) {
            return { state: s, reply: { ok: true, via: 'GRACE', seq } };
          }
          return { state: s, reply: { ok: false, code: 'SUSPENDED', seq } };
        }
        return { state: s, reply: { ok: true, via: 'NORMAL', seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant lets breakGlass bypass TTL expiry or SCOPE_DENIED and checks only immediate parent instead of grandparent suspension
      if (cmd.op === 'USE' && cmd.breakGlass && state.tokens[cmd.id] && !state.tokens[cmd.id].revoked) {
        const s = structuredClone(state);
        s.seq += 1; s.alerts += 1;
        return { state: s, reply: { ok: true, via: 'BREAK_GLASS', seq: s.seq } };
      }
      return cases[0].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'GRANT', id: 'r1', canWrite: true, ttl: 50, now: 0 }, { op: 'USE', id: 'r1', mode: 'WRITE', now: 10 }],
        [{ op: 'GRANT', id: 'r1', canWrite: true, ttl: 50, now: 0 }, { op: 'DELEGATE', parentId: 'r1', id: 'c1', canWrite: false, ttl: 30, now: 5 }, { op: 'USE', id: 'c1', mode: 'READ', now: 10 }],
        [{ op: 'GRANT', id: 'r1', canWrite: true, ttl: 50, now: 0 }, { op: 'SUSPEND', id: 'r1', now: 5 }, { op: 'RESUME', id: 'r1', now: 10 }],
        [{ op: 'GRANT', id: 'r1', canWrite: true, ttl: 50, now: 0 }, { op: 'REVOKE', id: 'r1', now: 5 }],
      ];
      const collisions = [
        // Read-only child + parent suspended + breakGlass + WRITE -> SCOPE_DENIED (breakGlass cannot escalate scope!)
        [
          { op: 'GRANT', id: 'r1', canWrite: true, ttl: 50, now: 0 },
          { op: 'DELEGATE', parentId: 'r1', id: 'c1', canWrite: false, ttl: 30, now: 5 },
          { op: 'SUSPEND', id: 'r1', now: 10 },
          { op: 'USE', id: 'c1', mode: 'WRITE', breakGlass: true, now: 12 },
          { op: 'USE', id: 'c1', mode: 'READ', breakGlass: true, now: 12 },
        ],
        // Expired + breakGlass + graceRead: breakGlass fails EXPIRED on WRITE, whereas READ + graceRead + suspended parent returns GRACE without incrementing alerts!
        [
          { op: 'GRANT', id: 'r1', canWrite: true, ttl: 20, now: 0 },
          { op: 'SUSPEND', id: 'r1', now: 10 },
          { op: 'USE', id: 'r1', mode: 'WRITE', breakGlass: true, now: 25 },
          { op: 'USE', id: 'r1', mode: 'READ', graceRead: true, breakGlass: true, now: 25 },
        ],
        // Grandchild revocation count when child already revoked vs parent suspended
        [
          { op: 'GRANT', id: 'r1', canWrite: true, ttl: 50, now: 0 },
          { op: 'DELEGATE', parentId: 'r1', id: 'c1', canWrite: true, ttl: 60, now: 5 },
          { op: 'DELEGATE', parentId: 'c1', id: 'g1', canWrite: false, ttl: 60, now: 6 },
          { op: 'REVOKE', id: 'c1', now: 10 },
          { op: 'USE', id: 'g1', mode: 'READ', breakGlass: true, graceRead: true, now: 12 },
          { op: 'REVOKE', id: 'r1', now: 15 },
        ],
      ];
      const rng = makeRng(2001);
      const ids = ['r1', 'c1', 'g1', 'c2'];
      for (let i = 0; i < 140; i++) {
        const seq = [{ op: 'GRANT', id: 'r1', canWrite: true, ttl: 30, now: 0 }];
        let now = 0;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [2, 6, 12]);
          const r = rng();
          const id = pick(rng, ids);
          if (r < 0.25) seq.push({ op: 'DELEGATE', parentId: pick(rng, ['r1', 'c1']), id, canWrite: rng() < 0.5, ttl: 25, now });
          else if (r < 0.4) seq.push({ op: 'SUSPEND', id, now });
          else if (r < 0.52) seq.push({ op: 'RESUME', id, now });
          else if (r < 0.65) seq.push({ op: 'REVOKE', id, now });
          else seq.push({ op: 'USE', id, mode: pick(rng, ['READ', 'WRITE']), graceRead: rng() < 0.4, breakGlass: rng() < 0.3, now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 2. saga-orchestrator
  // ==========================================================================
  {
    id: 'saga-orchestrator',
    fnName: 'stepSagaCoord',
    initState: { seq: 0, epoch: 1, quotaLocked: 0, sagas: {}, idem: {} },
    config: { maxQuota: 100 },
    spec: `Implement \`stepSagaCoord(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, epoch: 1, quotaLocked: 0, sagas: {}, idem: {} }\`, where \`sagas[id]\` has \`{ id, totalSteps, quota, epoch, status, completedSteps, compQueue }\` (\`status\` in \`"RUNNING" | "COMPENSATING" | "COMMITTED" | "ABORTED" | "QUARANTINED"\`).
- \`cfg\`: \`{ maxQuota }\`.

Specification:

**Forward Saga Execution & Quota Pool**: \`{ op: "BEGIN", id, totalSteps, quota, epoch, key }\` reserves \`quotaLocked += quota\` (rejecting \`"DUPLICATE"\` if \`sagas[id]\` exists, or \`"QUOTA_EXCEEDED"\` if \`quotaLocked + quota > cfg.maxQuota\`), creates \`sagas[id] = { id, totalSteps, quota, epoch, status: "RUNNING", completedSteps: [], compQueue: [] }\`, and replies \`{ ok: true, status: "RUNNING", replay: false, seq }\`. \`{ op: "STEP_OK", id, step, epoch, key }\` requires \`sagas[id]?.status === "RUNNING"\` (else \`"NOT_RUNNING"\`) and sequential \`step === completedSteps.length + 1\` (else \`"OUT_OF_ORDER"\`), appends \`step\` to \`completedSteps\`, updates \`saga.epoch = epoch\`, and when \`completedSteps.length === totalSteps\` transitions \`status = "COMMITTED"\` and releases \`quotaLocked -= saga.quota\`, replying \`{ ok: true, status: saga.status, replay: false, seq }\`.

**Step Failure & Reverse Compensation**: \`{ op: "STEP_FAIL", id, epoch }\` requires \`sagas[id]?.status === "RUNNING"\` (else \`"NOT_RUNNING"\`) and updates \`saga.epoch = epoch\`: if \`completedSteps.length === 0\`, the saga immediately becomes \`"ABORTED"\` and releases \`quotaLocked -= saga.quota\`; otherwise it enters \`"COMPENSATING"\` with \`compQueue\` set to \`completedSteps\` in reverse LIFO order while keeping \`saga.quota\` locked, replying \`{ ok: true, status: saga.status, seq }\`. \`{ op: "COMP_ACK", id, step, ackOk, epoch }\` requires \`sagas[id]?.status === "COMPENSATING"\` (else \`"NOT_COMPENSATING"\`) and \`step === compQueue[0]\` (else \`"WRONG_COMP_STEP"\`): if \`ackOk === true\`, it shifts \`compQueue[0]\` and, once \`compQueue\` empties, sets \`status = "ABORTED"\` and releases \`quotaLocked -= saga.quota\`; if \`ackOk === false\`, compensation halts in \`status = "QUARANTINED"\` with remaining \`compQueue\` and \`quotaLocked\` permanently retained, replying \`{ ok: true, status: saga.status, seq }\`.

**Worker Epoch Fencing**: \`{ op: "FENCE", newEpoch }\` advances \`state.epoch = newEpoch\` and replies \`{ ok: true, epoch: newEpoch, seq }\`, or rejects \`"EPOCH_REGRESSION"\` if \`newEpoch <= state.epoch\`. Forward operations (\`"BEGIN"\`, \`"STEP_OK"\`, \`"STEP_FAIL"\`) reject with \`{ ok: false, code: "FENCED", seq }\` whenever \`cmd.epoch !== state.epoch\` (checked before saga existence or quota). On \`"COMP_ACK"\` (checked after \`"NOT_COMPENSATING"\` and before \`"WRONG_COMP_STEP"\`), workers from the saga's starting/updated epoch through the current global epoch are permitted (\`saga.epoch <= cmd.epoch && cmd.epoch <= state.epoch\`), rejecting \`"FENCED"\` outside that range.

**Idempotency & Monotonic Sequence**: Every call increments \`seq\` by 1 first and includes \`seq: nextState.seq\` in every \`reply\`. Before epoch fencing, if \`cmd.key !== undefined\` on \`"BEGIN"\` or \`"STEP_OK"\`, compare \`fp = JSON.stringify({ op: cmd.op, id: cmd.id ?? null, step: cmd.step ?? null, quota: cmd.quota ?? null, totalSteps: cmd.totalSteps ?? null })\` against \`idem[cmd.key]\`: if \`cmd.key\` is recorded with the same \`fp\`, return the cached reply fields with \`replay: true, seq: nextState.seq\` and no state mutation; if recorded with a different \`fp\`, reject \`{ ok: false, code: "IDEM_CONFLICT", seq }\`. Only accepted \`"BEGIN"\` and \`"STEP_OK"\` calls record \`idem[cmd.key]\`.`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const idemOps = new Set(['BEGIN', 'STEP_OK']);
      const fp = JSON.stringify({
        op: cmd.op,
        id: cmd.id ?? null,
        step: cmd.step ?? null,
        quota: cmd.quota ?? null,
        totalSteps: cmd.totalSteps ?? null,
      });

      if (cmd.key !== undefined && idemOps.has(cmd.op) && Object.hasOwn(s.idem, cmd.key)) {
        const rec = s.idem[cmd.key];
        if (rec.fp === fp) return { state: s, reply: { ...rec.replyBase, replay: true, seq } };
        return { state: s, reply: { ok: false, code: 'IDEM_CONFLICT', seq } };
      }

      function saveIdem(replyObj) {
        if (cmd.key !== undefined && idemOps.has(cmd.op)) {
          const { seq: _s, replay: _r, ...replyBase } = replyObj;
          s.idem[cmd.key] = { fp, replyBase };
        }
      }

      if (cmd.op === 'FENCE') {
        if (cmd.newEpoch <= s.epoch) return { state: s, reply: { ok: false, code: 'EPOCH_REGRESSION', seq } };
        s.epoch = cmd.newEpoch;
        return { state: s, reply: { ok: true, epoch: s.epoch, seq } };
      }

      if (cmd.op === 'BEGIN') {
        if (cmd.epoch !== s.epoch) return { state: s, reply: { ok: false, code: 'FENCED', seq } };
        if (s.sagas[cmd.id]) return { state: s, reply: { ok: false, code: 'DUPLICATE', seq } };
        if (s.quotaLocked + cmd.quota > cfg.maxQuota) return { state: s, reply: { ok: false, code: 'QUOTA_EXCEEDED', seq } };
        s.quotaLocked += cmd.quota;
        s.sagas[cmd.id] = {
          id: cmd.id,
          totalSteps: cmd.totalSteps,
          quota: cmd.quota,
          epoch: cmd.epoch,
          status: 'RUNNING',
          completedSteps: [],
          compQueue: [],
        };
        const reply = { ok: true, status: 'RUNNING', replay: false, seq };
        saveIdem(reply);
        return { state: s, reply };
      }

      if (cmd.op === 'STEP_OK') {
        if (cmd.epoch !== s.epoch) return { state: s, reply: { ok: false, code: 'FENCED', seq } };
        const sg = s.sagas[cmd.id];
        if (!sg || sg.status !== 'RUNNING') return { state: s, reply: { ok: false, code: 'NOT_RUNNING', seq } };
        if (cmd.step !== sg.completedSteps.length + 1) return { state: s, reply: { ok: false, code: 'OUT_OF_ORDER', seq } };
        sg.completedSteps.push(cmd.step);
        sg.epoch = cmd.epoch;
        if (sg.completedSteps.length === sg.totalSteps) {
          sg.status = 'COMMITTED';
          s.quotaLocked -= sg.quota;
        }
        const reply = { ok: true, status: sg.status, replay: false, seq };
        saveIdem(reply);
        return { state: s, reply };
      }

      if (cmd.op === 'STEP_FAIL') {
        if (cmd.epoch !== s.epoch) return { state: s, reply: { ok: false, code: 'FENCED', seq } };
        const sg = s.sagas[cmd.id];
        if (!sg || sg.status !== 'RUNNING') return { state: s, reply: { ok: false, code: 'NOT_RUNNING', seq } };
        sg.epoch = cmd.epoch;
        if (sg.completedSteps.length === 0) {
          sg.status = 'ABORTED';
          s.quotaLocked -= sg.quota;
        } else {
          sg.status = 'COMPENSATING';
          sg.compQueue = [...sg.completedSteps].reverse();
        }
        return { state: s, reply: { ok: true, status: sg.status, seq } };
      }

      if (cmd.op === 'COMP_ACK') {
        const sg = s.sagas[cmd.id];
        if (!sg || sg.status !== 'COMPENSATING') return { state: s, reply: { ok: false, code: 'NOT_COMPENSATING', seq } };
        if (cmd.epoch < sg.epoch || cmd.epoch > s.epoch) return { state: s, reply: { ok: false, code: 'FENCED', seq } };
        if (cmd.step !== sg.compQueue[0]) return { state: s, reply: { ok: false, code: 'WRONG_COMP_STEP', seq } };
        if (!cmd.ackOk) {
          sg.status = 'QUARANTINED';
          return { state: s, reply: { ok: true, status: 'QUARANTINED', seq } };
        }
        sg.compQueue.shift();
        if (sg.compQueue.length === 0) {
          sg.status = 'ABORTED';
          s.quotaLocked -= sg.quota;
        }
        return { state: s, reply: { ok: true, status: sg.status, seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant checks epoch === state.epoch on COMP_ACK (fencing prior-epoch compensation drains) and releases quota on QUARANTINED
      if (cmd.op === 'COMP_ACK' && cmd.epoch !== state.epoch && state.sagas[cmd.id]?.status === 'COMPENSATING') {
        return { state: { ...structuredClone(state), seq: state.seq + 1 }, reply: { ok: false, code: 'FENCED', seq: state.seq + 1 } };
      }
      return cases[1].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'BEGIN', id: 's1', totalSteps: 2, quota: 30, epoch: 1 }, { op: 'STEP_OK', id: 's1', step: 1, epoch: 1 }, { op: 'STEP_OK', id: 's1', step: 2, epoch: 1 }],
        [{ op: 'BEGIN', id: 's1', totalSteps: 2, quota: 30, epoch: 1 }, { op: 'STEP_OK', id: 's1', step: 1, epoch: 1 }, { op: 'STEP_FAIL', id: 's1', epoch: 1 }, { op: 'COMP_ACK', id: 's1', step: 1, ackOk: true, epoch: 1 }],
        [{ op: 'FENCE', newEpoch: 2 }],
      ];
      const collisions = [
        // FENCE bumps epoch 1->2 while s1 is COMPENSATING at saga.epoch=1: prior-epoch worker COMP_ACK at epoch=1 succeeds; failed COMP_ACK quarantines & keeps quotaLocked!
        [
          { op: 'BEGIN', id: 's1', totalSteps: 3, quota: 70, epoch: 1, key: 'k1' },
          { op: 'STEP_OK', id: 's1', step: 1, epoch: 1, key: 'k2' },
          { op: 'STEP_OK', id: 's1', step: 2, epoch: 1 },
          { op: 'STEP_FAIL', id: 's1', epoch: 1 },
          { op: 'FENCE', newEpoch: 2 },
          { op: 'STEP_OK', id: 's1', step: 1, epoch: 1, key: 'k2' }, // idempotent replay succeeds even after FENCE!
          { op: 'COMP_ACK', id: 's1', step: 2, ackOk: true, epoch: 1 },
          { op: 'COMP_ACK', id: 's1', step: 1, ackOk: false, epoch: 1 }, // QUARANTINED -> 70 quota stays locked!
          { op: 'BEGIN', id: 's2', totalSteps: 1, quota: 40, epoch: 2 }, // QUOTA_EXCEEDED (70+40 > 100)!
        ],
        // Fenced BEGIN does not bind key
        [
          { op: 'FENCE', newEpoch: 2 },
          { op: 'BEGIN', id: 's1', totalSteps: 1, quota: 10, epoch: 1, key: 'k1' },
          { op: 'BEGIN', id: 's1', totalSteps: 1, quota: 20, epoch: 2, key: 'k1' },
        ],
      ];
      const rng = makeRng(2002);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let ep = 1;
        for (let j = 0; j < 7; j++) {
          const r = rng();
          const id = pick(rng, ['s1', 's2']);
          const useEp = rng() < 0.75 ? ep : Math.max(1, ep - 1);
          const key = rng() < 0.3 ? pick(rng, ['k1', 'k2']) : undefined;
          if (r < 0.25) seq.push({ op: 'BEGIN', id, totalSteps: pick(rng, [1, 2, 3]), quota: pick(rng, [30, 60]), epoch: useEp, ...(key ? { key } : {}) });
          else if (r < 0.5) seq.push({ op: 'STEP_OK', id, step: pick(rng, [1, 2, 3]), epoch: useEp, ...(key ? { key } : {}) });
          else if (r < 0.68) seq.push({ op: 'STEP_FAIL', id, epoch: useEp });
          else if (r < 0.88) seq.push({ op: 'COMP_ACK', id, step: pick(rng, [1, 2]), ackOk: rng() < 0.7, epoch: useEp });
          else { ep += 1; seq.push({ op: 'FENCE', newEpoch: ep }); }
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 3. fx-netting-house
  // ==========================================================================
  {
    id: 'fx-netting-house',
    fnName: 'stepFxClearing',
    initState: { seq: 0, windowId: 1, cashCollat: 50, bondCollat: 100, closeOutOnly: false, netExposure: 0, openTrades: {}, settledDeficit: 0 },
    config: { bondHaircutPct: 20, marginMult: 1 },
    spec: `Implement \`stepFxClearing(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, windowId: 1, cashCollat: 50, bondCollat: 100, closeOutOnly: false, netExposure: 0, openTrades: {}, settledDeficit: 0 }\` (\`openTrades[id]\` is \`{ id, signedNotional }\`).
- \`cfg\`: \`{ bondHaircutPct, marginMult }\`.

Specification:

**Netted Trading & Novation**: \`{ op: "TRADE", id, signedNotional }\` adds a bilateral position to \`openTrades[id]\` and updates \`netExposure += signedNotional\`, replying \`{ ok: true, idempotent: false, netExposure, seq }\`. Re-submitting an existing \`id\` in \`openTrades\` with the same \`signedNotional\` returns \`{ ok: true, idempotent: true, netExposure: state.netExposure, seq }\` without change; a different \`signedNotional\` rejects \`"TRADE_CONFLICT"\`. \`{ op: "NOVATE_CANCEL", id }\` removes \`openTrades[id]\` (else \`"UNKNOWN_TRADE"\`) and updates \`netExposure -= trade.signedNotional\`, replying \`{ ok: true, netExposure, seq }\`—except if removing the trade increases \`Math.abs(netExposure)\` while \`closeOutOnly\`, \`settledDeficit > 0\`, or required margin exceeds \`marginPower\`, it rejects \`"CANCEL_INCREASES_RISK"\`.

**Margin Power & Collateral Haircuts**: \`marginPower = cashCollat + Math.floor((bondCollat * (100 - cfg.bondHaircutPct)) / 100) - settledDeficit\`, and required margin for net exposure \`E\` is \`Math.abs(E) * cfg.marginMult\`. When not in \`closeOutOnly\` and \`settledDeficit === 0\`, a new \`"TRADE"\` that increases \`Math.abs(netExposure)\` requires \`Math.abs(proposedNet) * cfg.marginMult <= marginPower\` (else \`"MARGIN_SHORTFALL"\`); trades that keep or reduce \`Math.abs(netExposure)\` do not require free margin. \`{ op: "POST_COLLAT", kind, amount }\` (\`"CASH" | "BOND"\`) adds collateral: \`"CASH"\` first pays down \`settledDeficit\` dollar-for-dollar before increasing \`cashCollat\`, whereas \`"BOND"\` only increases \`bondCollat\` and cannot pay down \`settledDeficit\`. \`{ op: "MARGIN_CHECK" }\` sets \`closeOutOnly = (settledDeficit > 0 || Math.abs(netExposure) * cfg.marginMult > marginPower)\` and replies \`{ ok: true, closeOutOnly, marginPower, seq }\`.

**Close-Out-Only & Window Settlement**: While \`closeOutOnly === true\` (with \`settledDeficit === 0\`), \`"TRADE"\` accepts only pure exposure reductions (\`state.netExposure !== 0\`, \`Math.abs(proposedNet) < Math.abs(state.netExposure)\`, and \`proposedNet === 0 || Math.sign(proposedNet) === Math.sign(state.netExposure)\`), rejecting all other non-idempotent trades with \`"CLOSE_OUT_ONLY"\`. \`closeOutOnly\` automatically clears to \`false\` after \`"POST_COLLAT"\` if \`settledDeficit === 0 && Math.abs(netExposure) * cfg.marginMult <= marginPower\`, or after an accepted \`"TRADE"\` / \`"NOVATE_CANCEL"\` that brings \`netExposure === 0\` with \`settledDeficit === 0 && marginPower >= 0\`. \`{ op: "SETTLE_WINDOW", pnl }\` clears \`openTrades = {}\`, zeroes \`netExposure = 0\`, increments \`windowId += 1\`, applies positive \`pnl\` like \`"CASH"\` collateral (paying \`settledDeficit\` first, then \`cashCollat\`), and applies negative \`pnl\` (\`loss = -pnl\`) by deducting from \`cashCollat\` down to \`0\` and adding any unabsorbed cash loss to \`settledDeficit\` without touching \`bondCollat\`; \`closeOutOnly\` becomes \`true\` if \`settledDeficit > 0\`, else \`false\` if \`marginPower >= 0\`, replying \`{ ok: true, windowId, cashCollat, settledDeficit, seq }\`.

**Deficit Lock & Audit Sequence**: Whenever \`settledDeficit > 0\`, all non-idempotent \`"TRADE"\` requests (including risk-reducing trades) reject with \`"UNPAID_DEFICIT"\`. Every command increments \`seq\` by 1 first and includes \`seq: nextState.seq\` in \`reply\`.`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const mPower = () =>
        s.cashCollat + Math.floor((s.bondCollat * (100 - cfg.bondHaircutPct)) / 100) - s.settledDeficit;
      const reqM = e => Math.abs(e) * cfg.marginMult;

      if (cmd.op === 'TRADE') {
        const { id, signedNotional } = cmd;
        if (s.openTrades[id]) {
          if (s.openTrades[id].signedNotional === signedNotional) {
            return { state: s, reply: { ok: true, idempotent: true, netExposure: s.netExposure, seq } };
          }
          return { state: s, reply: { ok: false, code: 'TRADE_CONFLICT', seq } };
        }
        if (s.settledDeficit > 0) {
          return { state: s, reply: { ok: false, code: 'UNPAID_DEFICIT', seq } };
        }
        const proposed = s.netExposure + signedNotional;
        if (s.closeOutOnly) {
          const pureReduce =
            s.netExposure !== 0 &&
            Math.abs(proposed) < Math.abs(s.netExposure) &&
            (proposed === 0 || Math.sign(proposed) === Math.sign(s.netExposure));
          if (!pureReduce) return { state: s, reply: { ok: false, code: 'CLOSE_OUT_ONLY', seq } };
        } else {
          if (Math.abs(proposed) > Math.abs(s.netExposure) && reqM(proposed) > mPower()) {
            return { state: s, reply: { ok: false, code: 'MARGIN_SHORTFALL', seq } };
          }
        }
        s.openTrades[id] = { id, signedNotional };
        s.netExposure = proposed;
        if (s.closeOutOnly && proposed === 0 && mPower() >= 0) s.closeOutOnly = false;
        return { state: s, reply: { ok: true, idempotent: false, netExposure: proposed, seq } };
      }

      if (cmd.op === 'NOVATE_CANCEL') {
        const tr = s.openTrades[cmd.id];
        if (!tr) return { state: s, reply: { ok: false, code: 'UNKNOWN_TRADE', seq } };
        const proposed = s.netExposure - tr.signedNotional;
        if (Math.abs(proposed) > Math.abs(s.netExposure)) {
          if (s.closeOutOnly || s.settledDeficit > 0 || reqM(proposed) > mPower()) {
            return { state: s, reply: { ok: false, code: 'CANCEL_INCREASES_RISK', seq } };
          }
        }
        delete s.openTrades[cmd.id];
        s.netExposure = proposed;
        if (s.closeOutOnly && proposed === 0 && s.settledDeficit === 0 && mPower() >= 0) {
          s.closeOutOnly = false;
        }
        return { state: s, reply: { ok: true, netExposure: proposed, seq } };
      }

      if (cmd.op === 'POST_COLLAT') {
        if (cmd.kind === 'CASH') {
          const paid = Math.min(cmd.amount, s.settledDeficit);
          s.settledDeficit -= paid;
          s.cashCollat += cmd.amount - paid;
        } else {
          s.bondCollat += cmd.amount;
        }
        if (s.settledDeficit === 0 && reqM(s.netExposure) <= mPower()) {
          s.closeOutOnly = false;
        }
        return { state: s, reply: { ok: true, settledDeficit: s.settledDeficit, closeOutOnly: s.closeOutOnly, seq } };
      }

      if (cmd.op === 'MARGIN_CHECK') {
        const mp = mPower();
        s.closeOutOnly = s.settledDeficit > 0 || reqM(s.netExposure) > mp;
        return { state: s, reply: { ok: true, closeOutOnly: s.closeOutOnly, marginPower: mp, seq } };
      }

      if (cmd.op === 'SETTLE_WINDOW') {
        s.openTrades = {};
        s.netExposure = 0;
        s.windowId += 1;
        if (cmd.pnl >= 0) {
          const paid = Math.min(cmd.pnl, s.settledDeficit);
          s.settledDeficit -= paid;
          s.cashCollat += cmd.pnl - paid;
        } else {
          const loss = -cmd.pnl;
          const used = Math.min(s.cashCollat, loss);
          s.cashCollat -= used;
          s.settledDeficit += loss - used;
        }
        if (s.settledDeficit > 0) s.closeOutOnly = true;
        else if (mPower() >= 0) s.closeOutOnly = false;
        return {
          state: s,
          reply: { ok: true, windowId: s.windowId, cashCollat: s.cashCollat, settledDeficit: s.settledDeficit, seq },
        };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant allows NOVATE_CANCEL unconditionally (forgetting hedge cancellation increases netExposure!) and lets BOND collateral clear closeOutOnly when settledDeficit > 0
      if (cmd.op === 'NOVATE_CANCEL' && state.openTrades[cmd.id]) {
        const s = structuredClone(state);
        s.seq += 1;
        s.netExposure -= s.openTrades[cmd.id].signedNotional;
        delete s.openTrades[cmd.id];
        return { state: s, reply: { ok: true, netExposure: s.netExposure, seq: s.seq } };
      }
      return cases[2].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'TRADE', id: 't1', signedNotional: 80 }, { op: 'NOVATE_CANCEL', id: 't1' }],
        [{ op: 'POST_COLLAT', kind: 'CASH', amount: 30 }, { op: 'MARGIN_CHECK' }],
        [{ op: 'TRADE', id: 't1', signedNotional: 40 }, { op: 'SETTLE_WINDOW', pnl: 10 }],
      ];
      const collisions = [
        // Hedge allows oversized gross trade (t1:+120, t2:-100 -> net +20; t3:+110 -> net +130, marginPower=130 -> ok; t4:-110 -> net +20; cancelling hedge t2 would push net to +120, ok; wait: if t1:+120, t2:-120 -> net 0, then t3:+130 -> net +130, cancelling t2 pushes net to +250 > 130 -> CANCEL_INCREASES_RISK!)
        [
          { op: 'TRADE', id: 't1', signedNotional: 120 },
          { op: 'TRADE', id: 't2', signedNotional: -120 },
          { op: 'TRADE', id: 't3', signedNotional: 130 },
          { op: 'NOVATE_CANCEL', id: 't2' },
        ],
        // Realized cash loss > cashCollat creates settledDeficit despite huge bondCollat; BOND post cannot clear deficit; TRADE blocked by UNPAID_DEFICIT; positive SETTLE_WINDOW pnl pays down deficit!
        [
          { op: 'SETTLE_WINDOW', pnl: -80 },
          { op: 'POST_COLLAT', kind: 'BOND', amount: 500 },
          { op: 'TRADE', id: 't1', signedNotional: 10 },
          { op: 'SETTLE_WINDOW', pnl: 20 },
          { op: 'POST_COLLAT', kind: 'CASH', amount: 15 },
          { op: 'TRADE', id: 't1', signedNotional: 10 },
        ],
      ];
      const rng = makeRng(2003);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          const r = rng();
          const id = pick(rng, ['t1', 't2', 't3']);
          if (r < 0.4) seq.push({ op: 'TRADE', id, signedNotional: pick(rng, [-120, -50, 40, 100, 140]) });
          else if (r < 0.58) seq.push({ op: 'NOVATE_CANCEL', id });
          else if (r < 0.74) seq.push({ op: 'POST_COLLAT', kind: pick(rng, ['CASH', 'BOND']), amount: pick(rng, [20, 50]) });
          else if (r < 0.86) seq.push({ op: 'MARGIN_CHECK' });
          else seq.push({ op: 'SETTLE_WINDOW', pnl: pick(rng, [-90, -30, 25]) });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 4. lease-scheduler
  // ==========================================================================
  {
    id: 'lease-scheduler',
    fnName: 'stepLeaseBroker',
    initState: { seq: 0, fenceToken: 0, mode: 'FREE', holders: [], criticalPinned: false, pendingPreempt: false, cooldowns: {} },
    config: { ttl: 20, cooldown: 10 },
    spec: `Implement \`stepLeaseBroker(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, fenceToken: 0, mode: "FREE", holders: [], criticalPinned: false, pendingPreempt: false, cooldowns: {} }\` (\`holders\` items: \`{ client, prio, basePrio, expiresAt, token }\`).
- \`cfg\`: \`{ ttl, cooldown }\`.

Specification:

**Lease Grant, Renewal & Voluntary Release**: Every command carries integer \`now >= 0\`. On \`{ op: "ACQUIRE", client, kind, prio, now }\` (\`kind\` in \`"SHARED" | "EXCLUSIVE"\`), when \`mode === "FREE"\` the broker increments \`fenceToken += 1\`, sets \`mode = kind\`, records holder \`{ client, prio, basePrio: prio, expiresAt: now + cfg.ttl, token: fenceToken }\`, and replies \`{ ok: true, token: fenceToken, preempted: [], seq }\`. When \`mode === "SHARED" && kind === "SHARED"\` (and \`!pendingPreempt\`), another client joins by incrementing \`fenceToken += 1\` and appending to \`holders\` (\`preempted: []\`). A client already present in \`holders\` cannot \`"ACQUIRE"\` again (\`"ALREADY_HOLDING"\`). \`{ op: "RENEW", client, token, now }\` extends matching holder \`expiresAt = now + cfg.ttl\` without changing \`fenceToken\` and replies \`{ ok: true, expiresAt, seq }\` (or \`"INVALID_LEASE"\` if not matched), unless \`pendingPreempt === true\` (\`"PREEMPT_PENDING"\`). \`{ op: "RELEASE", client, token, now }\` removes the matching holder (else \`"INVALID_LEASE"\`) without imposing cooldown, resetting \`mode = "FREE", criticalPinned = false, pendingPreempt = false\` once \`holders\` empties, and replying \`{ ok: true, mode: nextState.mode, seq }\`.

**Preemption & Eviction Cooldown**: When an \`"ACQUIRE"\` conflicts with active \`holders\` (\`mode === "EXCLUSIVE"\` or \`kind === "EXCLUSIVE"\`), let \`groupPrio\` be the maximum \`prio\` across current \`holders\`. If \`cmd.prio <= groupPrio\`, reject \`"BUSY"\`. When \`cmd.prio > groupPrio\` and \`!criticalPinned\`, all current \`holders\` are evicted—each evicted \`h.client\` receives \`cooldowns[h.client] = now + cfg.cooldown\`—\`fenceToken\` increments by 1, \`mode\` becomes \`kind\`, \`criticalPinned\` and \`pendingPreempt\` reset to \`false\`, and the requester becomes sole holder, replying \`{ ok: true, token: fenceToken, preempted, seq }\`. Any client with an active \`cooldowns[client] > now\` is barred from \`"ACQUIRE"\` (\`"IN_COOLDOWN"\`, checked before \`"ALREADY_HOLDING"\` and mode logic).

**Critical Section Pinning & Priority Inheritance**: \`{ op: "PIN_CRITICAL", client, token, now }\` sets \`criticalPinned = true\` (\`{ ok: true, seq }\`) iff \`mode === "EXCLUSIVE"\` and \`holders[0]\` matches \`client\` and \`token\` (else \`"INVALID_LEASE"\`). If a conflicting \`"ACQUIRE"\` arrives with \`cmd.prio > groupPrio\` while \`criticalPinned === true\`, eviction is blocked: every current holder's \`prio\` rises to \`Math.max(h.prio, cmd.prio)\`, \`pendingPreempt\` latches to \`true\`, and the acquire rejects with \`"PINNED_INHERITED"\`. While \`pendingPreempt === true\`, new \`"SHARED"\` joins also reject (\`"PREEMPT_BLOCKED"\`) and \`"RENEW"\` rejects (\`"PREEMPT_PENDING"\`).

**Lazy TTL Purge & Audit Sequence**: Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in every \`reply\`), deletes any \`cooldowns[c] <= now\`, and purges all \`holders\` with \`expiresAt <= now\` before evaluating \`cmd.op\`; TTL-expired holders do not enter \`cooldowns\`, and if all holders expire, \`mode\` resets to \`"FREE"\` with \`criticalPinned = false\` and \`pendingPreempt = false\`.`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = cmd.now;

      for (const c of Object.keys(s.cooldowns)) {
        if (now >= s.cooldowns[c]) delete s.cooldowns[c];
      }
      s.holders = s.holders.filter(h => now < h.expiresAt);
      if (s.holders.length === 0) {
        s.mode = 'FREE';
        s.criticalPinned = false;
        s.pendingPreempt = false;
      }

      if (cmd.op === 'ACQUIRE') {
        if (Object.hasOwn(s.cooldowns, cmd.client)) {
          return { state: s, reply: { ok: false, code: 'IN_COOLDOWN', seq } };
        }
        if (s.holders.some(h => h.client === cmd.client)) {
          return { state: s, reply: { ok: false, code: 'ALREADY_HOLDING', seq } };
        }
        if (s.mode === 'FREE') {
          s.fenceToken += 1;
          s.mode = cmd.kind;
          s.holders = [{ client: cmd.client, prio: cmd.prio, basePrio: cmd.prio, expiresAt: now + cfg.ttl, token: s.fenceToken }];
          return { state: s, reply: { ok: true, token: s.fenceToken, preempted: [], seq } };
        }
        if (s.mode === 'SHARED' && cmd.kind === 'SHARED') {
          if (s.pendingPreempt) return { state: s, reply: { ok: false, code: 'PREEMPT_BLOCKED', seq } };
          s.fenceToken += 1;
          s.holders.push({ client: cmd.client, prio: cmd.prio, basePrio: cmd.prio, expiresAt: now + cfg.ttl, token: s.fenceToken });
          return { state: s, reply: { ok: true, token: s.fenceToken, preempted: [], seq } };
        }
        const groupPrio = Math.max(...s.holders.map(h => h.prio));
        if (cmd.prio <= groupPrio) {
          return { state: s, reply: { ok: false, code: 'BUSY', seq } };
        }
        if (s.criticalPinned) {
          for (const h of s.holders) h.prio = Math.max(h.prio, cmd.prio);
          s.pendingPreempt = true;
          return { state: s, reply: { ok: false, code: 'PINNED_INHERITED', seq } };
        }
        const preempted = s.holders.map(h => h.client);
        for (const c of preempted) s.cooldowns[c] = now + cfg.cooldown;
        s.fenceToken += 1;
        s.mode = cmd.kind;
        s.criticalPinned = false;
        s.pendingPreempt = false;
        s.holders = [{ client: cmd.client, prio: cmd.prio, basePrio: cmd.prio, expiresAt: now + cfg.ttl, token: s.fenceToken }];
        return { state: s, reply: { ok: true, token: s.fenceToken, preempted, seq } };
      }

      if (cmd.op === 'PIN_CRITICAL') {
        if (s.mode !== 'EXCLUSIVE' || s.holders[0]?.client !== cmd.client || s.holders[0]?.token !== cmd.token) {
          return { state: s, reply: { ok: false, code: 'INVALID_LEASE', seq } };
        }
        s.criticalPinned = true;
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'RENEW') {
        const h = s.holders.find(x => x.client === cmd.client && x.token === cmd.token);
        if (!h) return { state: s, reply: { ok: false, code: 'INVALID_LEASE', seq } };
        if (s.pendingPreempt) return { state: s, reply: { ok: false, code: 'PREEMPT_PENDING', seq } };
        h.expiresAt = now + cfg.ttl;
        return { state: s, reply: { ok: true, expiresAt: h.expiresAt, seq } };
      }

      if (cmd.op === 'RELEASE') {
        const idx = s.holders.findIndex(x => x.client === cmd.client && x.token === cmd.token);
        if (idx === -1) return { state: s, reply: { ok: false, code: 'INVALID_LEASE', seq } };
        s.holders.splice(idx, 1);
        if (s.holders.length === 0) {
          s.mode = 'FREE';
          s.criticalPinned = false;
          s.pendingPreempt = false;
        }
        return { state: s, reply: { ok: true, mode: s.mode, seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant forgets to clear criticalPinned/pendingPreempt when pinned holder lazily expires by TTL, and checks only holders[0].prio instead of max groupPrio on SHARED preemption
      if (cmd.op === 'ACQUIRE' && state.criticalPinned && state.holders.length > 0 && cmd.now >= state.holders[0].expiresAt) {
        const s = structuredClone(state);
        s.seq += 1;
        return { state: s, reply: { ok: false, code: 'PINNED_INHERITED', seq: s.seq } };
      }
      return cases[3].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'ACQUIRE', client: 'c1', kind: 'EXCLUSIVE', prio: 1, now: 0 }, { op: 'RENEW', client: 'c1', token: 1, now: 10 }, { op: 'RELEASE', client: 'c1', token: 1, now: 15 }],
        [{ op: 'ACQUIRE', client: 'c1', kind: 'SHARED', prio: 1, now: 0 }, { op: 'ACQUIRE', client: 'c2', kind: 'SHARED', prio: 5, now: 2 }],
      ];
      const collisions = [
        // Pinned critical exclusive lease blocks prio 5 (inheriting prio 5 & setting pendingPreempt), blocks RENEW, blocks equal prio 5 as BUSY (not PINNED_INHERITED again!), then TTL expiry at now=25 clears criticalPinned & allows prio 1 acquire without putting expired c1 in cooldown!
        [
          { op: 'ACQUIRE', client: 'c1', kind: 'EXCLUSIVE', prio: 2, now: 0 },
          { op: 'PIN_CRITICAL', client: 'c1', token: 1, now: 2 },
          { op: 'ACQUIRE', client: 'c2', kind: 'EXCLUSIVE', prio: 5, now: 5 },
          { op: 'RENEW', client: 'c1', token: 1, now: 6 },
          { op: 'ACQUIRE', client: 'c3', kind: 'EXCLUSIVE', prio: 5, now: 7 },
          { op: 'ACQUIRE', client: 'c3', kind: 'EXCLUSIVE', prio: 1, now: 25 },
          { op: 'ACQUIRE', client: 'c1', kind: 'EXCLUSIVE', prio: 2, now: 26 },
        ],
        // Shared group max prio protects lower-prio co-holder until higher-prio co-holder expires!
        [
          { op: 'ACQUIRE', client: 'c1', kind: 'SHARED', prio: 1, now: 0 },
          { op: 'ACQUIRE', client: 'c2', kind: 'SHARED', prio: 8, now: 5 },
          { op: 'RENEW', client: 'c1', token: 1, now: 15 },
          { op: 'ACQUIRE', client: 'c3', kind: 'EXCLUSIVE', prio: 5, now: 16 }, // BUSY (8 >= 5)
          { op: 'ACQUIRE', client: 'c3', kind: 'EXCLUSIVE', prio: 5, now: 26 }, // c2 expired at 25! c1 has prio 1 < 5 -> preempts c1!
        ],
      ];
      const rng = makeRng(2004);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [3, 8, 15]);
          const r = rng();
          const client = pick(rng, ['c1', 'c2', 'c3']);
          const tok = 1 + Math.floor(rng() * 4);
          if (r < 0.48) seq.push({ op: 'ACQUIRE', client, kind: pick(rng, ['SHARED', 'EXCLUSIVE']), prio: pick(rng, [1, 3, 6]), now });
          else if (r < 0.65) seq.push({ op: 'PIN_CRITICAL', client, token: tok, now });
          else if (r < 0.82) seq.push({ op: 'RENEW', client, token: tok, now });
          else seq.push({ op: 'RELEASE', client, token: tok, now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 5. cache-singleflight
  // ==========================================================================
  {
    id: 'cache-singleflight',
    fnName: 'stepTieredCache',
    initState: { seq: 0, gen: 0, entries: {} },
    config: { freshTtl: 10, swrWindow: 15, backoffTtl: 8 },
    spec: `Implement \`stepTieredCache(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, gen: 0, entries: {} }\`, where \`entries[key]\` has \`{ val, hasVal, freshUntil, staleUntil, dirty, inflightToken, backoffUntil }\`.
- \`cfg\`: \`{ freshTtl, swrWindow, backoffTtl }\`.

Specification:

**Cache Reads & Stale-While-Revalidate**: \`{ op: "GET", key, now }\` serves \`{ status: "HIT_FRESH", val: entry.val, refreshToken: null, seq }\` when \`entry.hasVal && now < entry.freshUntil\` (on a clean entry). Within the SWR interval (\`entry.hasVal && entry.freshUntil <= now < entry.staleUntil\`, clean), \`"GET"\` serves \`status: "HIT_SWR", val: entry.val\`: if \`inflightToken === null && now >= backoffUntil\`, it increments \`gen += 1\`, sets \`entry.inflightToken = gen\`, and emits \`refreshToken: gen\`; otherwise \`refreshToken\` is \`null\`. When no entry exists, \`!entry.hasVal\`, or a clean entry reaches \`now >= entry.staleUntil\`, any expired cached value is cleared (\`hasVal = false, val = null\` on a created/existing placeholder preserving \`inflightToken\` and \`backoffUntil\`, \`dirty: false\`): if \`inflightToken !== null\`, \`"GET"\` returns \`{ status: "INFLIGHT_WAIT", val: null, refreshToken: null, seq }\`; else if \`now < backoffUntil\`, \`{ status: "BACKOFF_MISS", val: null, refreshToken: null, seq }\`; else it increments \`gen += 1\`, sets \`entry.inflightToken = gen\`, and returns \`{ status: "MISS_FETCH", val: null, refreshToken: gen, seq }\`.

**Singleflight Completion & Backoff**: \`{ op: "FILL_DONE", key, token, ok, val, now }\` requires \`entries[key]?.inflightToken === token\` (else rejects \`{ ok: false, code: "SUPERSEDED", seq }\`). It clears \`inflightToken = null\`: on \`ok === true\`, it stores \`val, hasVal: true, freshUntil: now + cfg.freshTtl, staleUntil: now + cfg.freshTtl + cfg.swrWindow, backoffUntil: 0\` and replies \`{ ok: true, status: "FILLED", seq }\`; on \`ok === false\`, it sets \`backoffUntil = now + cfg.backoffTtl\` (clearing \`hasVal = false, val = null\` only if \`now >= entry.staleUntil\`, leaving still-within-SWR \`val\` intact) and replies \`{ ok: true, status: "BACKOFF_SET", seq }\`.

**Write-Behind Dirty Buffer, Flush & Invalidation**: \`{ op: "PUT_DIRTY", key, val, now }\` increments \`gen += 1\`, sets \`entries[key] = { val, hasVal: true, freshUntil: now + cfg.freshTtl, staleUntil: now + cfg.freshTtl + cfg.swrWindow, dirty: true, inflightToken: null, backoffUntil: 0 }\`, and replies \`{ ok: true, gen: nextState.gen, seq }\`. Unflushed dirty entries (\`dirty === true\`) never expire—\`"GET"\` always serves \`{ status: "HIT_DIRTY", val: entry.val, refreshToken: null, seq }\` regardless of \`now\`—until \`{ op: "FLUSH_OK", key, now }\` (requires \`entries[key]?.dirty === true\`, else \`"NOT_DIRTY"\`) clears \`dirty = false\` and resets \`freshUntil = now + cfg.freshTtl, staleUntil = now + cfg.freshTtl + cfg.swrWindow\` (\`{ ok: true, seq }\`). \`{ op: "INVALIDATE", key, forceDirty = false, now }\` rejects \`{ ok: false, code: "DIRTY_PROTECTED", seq }\` (without bumping \`gen\`) if \`entries[key]?.dirty && !forceDirty\`; otherwise it increments \`gen += 1\`, deletes \`entries[key]\` if present, and replies \`{ ok: true, existed, seq }\`.

**Audit Sequence**: Every call increments \`seq\` by 1 first and includes \`seq: nextState.seq\` in \`reply\`.`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const { key, now } = cmd;

      if (cmd.op === 'PUT_DIRTY') {
        s.gen += 1;
        s.entries[key] = {
          val: cmd.val,
          hasVal: true,
          freshUntil: now + cfg.freshTtl,
          staleUntil: now + cfg.freshTtl + cfg.swrWindow,
          dirty: true,
          inflightToken: null,
          backoffUntil: 0,
        };
        return { state: s, reply: { ok: true, gen: s.gen, seq } };
      }

      if (cmd.op === 'FLUSH_OK') {
        const e = s.entries[key];
        if (!e || !e.dirty) return { state: s, reply: { ok: false, code: 'NOT_DIRTY', seq } };
        e.dirty = false;
        e.freshUntil = now + cfg.freshTtl;
        e.staleUntil = now + cfg.freshTtl + cfg.swrWindow;
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'INVALIDATE') {
        const e = s.entries[key];
        if (!e) {
          s.gen += 1;
          return { state: s, reply: { ok: true, existed: false, seq } };
        }
        if (e.dirty && !cmd.forceDirty) {
          return { state: s, reply: { ok: false, code: 'DIRTY_PROTECTED', seq } };
        }
        s.gen += 1;
        delete s.entries[key];
        return { state: s, reply: { ok: true, existed: true, seq } };
      }

      if (cmd.op === 'GET') {
        let e = s.entries[key];
        if (e && e.dirty) {
          return { state: s, reply: { status: 'HIT_DIRTY', val: e.val, refreshToken: null, seq } };
        }
        if (e && e.hasVal && now < e.freshUntil) {
          return { state: s, reply: { status: 'HIT_FRESH', val: e.val, refreshToken: null, seq } };
        }
        if (e && e.hasVal && now < e.staleUntil) {
          let refreshToken = null;
          if (e.inflightToken === null && now >= e.backoffUntil) {
            s.gen += 1;
            e.inflightToken = s.gen;
            refreshToken = s.gen;
          }
          return { state: s, reply: { status: 'HIT_SWR', val: e.val, refreshToken, seq } };
        }
        if (!e) {
          e = { val: null, hasVal: false, freshUntil: 0, staleUntil: 0, dirty: false, inflightToken: null, backoffUntil: 0 };
          s.entries[key] = e;
        } else {
          e.hasVal = false;
          e.val = null;
        }
        if (now < e.backoffUntil && e.inflightToken === null) {
          return { state: s, reply: { status: 'BACKOFF_MISS', val: null, refreshToken: null, seq } };
        }
        if (e.inflightToken !== null) {
          return { state: s, reply: { status: 'INFLIGHT_WAIT', val: null, refreshToken: null, seq } };
        }
        s.gen += 1;
        e.inflightToken = s.gen;
        return { state: s, reply: { status: 'MISS_FETCH', val: null, refreshToken: s.gen, seq } };
      }

      if (cmd.op === 'FILL_DONE') {
        const e = s.entries[key];
        if (!e || e.inflightToken !== cmd.token) {
          return { state: s, reply: { ok: false, code: 'SUPERSEDED', seq } };
        }
        e.inflightToken = null;
        if (cmd.ok) {
          e.val = cmd.val;
          e.hasVal = true;
          e.freshUntil = now + cfg.freshTtl;
          e.staleUntil = now + cfg.freshTtl + cfg.swrWindow;
          e.backoffUntil = 0;
          return { state: s, reply: { ok: true, status: 'FILLED', seq } };
        }
        e.backoffUntil = now + cfg.backoffTtl;
        if (now >= e.staleUntil) {
          e.hasVal = false;
          e.val = null;
        }
        return { state: s, reply: { ok: true, status: 'BACKOFF_SET', seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant wipes stale val on failed SWR FILL_DONE (breaking SWR serving during backoff) and expires dirty entries past staleUntil
      if (cmd.op === 'FILL_DONE' && !cmd.ok && state.entries[cmd.key]?.inflightToken === cmd.token) {
        const s = structuredClone(state);
        s.seq += 1;
        const e = s.entries[cmd.key];
        e.inflightToken = null; e.backoffUntil = cmd.now + cfg.backoffTtl; e.hasVal = false; e.val = null;
        return { state: s, reply: { ok: true, status: 'BACKOFF_SET', seq: s.seq } };
      }
      return cases[4].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'GET', key: 'a', now: 0 }, { op: 'FILL_DONE', key: 'a', token: 1, ok: true, val: 'v1', now: 1 }, { op: 'GET', key: 'a', now: 5 }],
        [{ op: 'PUT_DIRTY', key: 'a', val: 'd1', now: 0 }, { op: 'FLUSH_OK', key: 'a', now: 5 }],
        [{ op: 'PUT_DIRTY', key: 'a', val: 'd1', now: 0 }, { op: 'INVALIDATE', key: 'a', forceDirty: true, now: 2 }],
      ];
      const collisions = [
        // SWR triggers background refresh -> refresh fails (BACKOFF_SET) -> subsequent GET within staleUntil STILL serves stale val with refreshToken: null during backoff!
        [
          { op: 'GET', key: 'a', now: 0 },
          { op: 'FILL_DONE', key: 'a', token: 1, ok: true, val: 'v1', now: 1 },
          { op: 'GET', key: 'a', now: 15 }, // SWR -> token 2
          { op: 'FILL_DONE', key: 'a', token: 2, ok: false, val: null, now: 16 },
          { op: 'GET', key: 'a', now: 18 }, // HIT_SWR with refreshToken: null (suppressed by backoff!)
        ],
        // PUT_DIRTY supersedes in-flight fetch, resists INVALIDATE without forceDirty, and serves HIT_DIRTY even past staleUntil!
        [
          { op: 'GET', key: 'a', now: 0 },
          { op: 'PUT_DIRTY', key: 'a', val: 'dirtyV', now: 2 },
          { op: 'FILL_DONE', key: 'a', token: 1, ok: true, val: 'staleFetch', now: 3 },
          { op: 'INVALIDATE', key: 'a', forceDirty: false, now: 4 },
          { op: 'GET', key: 'a', now: 100 },
        ],
      ];
      const rng = makeRng(2005);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [2, 7, 14]);
          const r = rng();
          const key = pick(rng, ['a', 'b']);
          if (r < 0.38) seq.push({ op: 'GET', key, now });
          else if (r < 0.6) seq.push({ op: 'FILL_DONE', key, token: 1 + Math.floor(rng() * 4), ok: rng() < 0.65, val: 'v' + j, now });
          else if (r < 0.76) seq.push({ op: 'PUT_DIRTY', key, val: 'd' + j, now });
          else if (r < 0.88) seq.push({ op: 'FLUSH_OK', key, now });
          else seq.push({ op: 'INVALIDATE', key, forceDirty: rng() < 0.4, now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 6. rate-limiter-quota
  // ==========================================================================
  {
    id: 'rate-limiter-quota',
    fnName: 'stepQuotaLimiter',
    initState: { seq: 0, window: 1, sharedPool: 40, circuitOpen: false, users: {}, reservations: {} },
    config: { maxShared: 40, userFloor: 20, strikeThreshold: 2 },
    spec: `Implement \`stepQuotaLimiter(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, window: 1, sharedPool: 40, circuitOpen: false, users: {}, reservations: {} }\` (\`users[u]\`: \`{ floorLeft, strikes }\`; \`reservations[resId]\`: \`{ user, reserved, fromUser, fromShared, window, settled }\`).
- \`cfg\`: \`{ maxShared, userFloor, strikeThreshold }\`.

Specification:

**Hierarchical Token Consumption & Reservations**: For \`{ op: "CONSUME", user, units, vip = false, dryRun = false }\` and \`{ op: "RESERVE", resId, user, units, vip = false, dryRun = false }\`, an unseen user defaults to \`floorLeft = cfg.userFloor, strikes = 0\`. Effective cost \`effCost\` is \`units\`, doubled to \`units * 2\` when the user's current \`strikes >= cfg.strikeThreshold && !vip\`. Tokens draw first from the user's floor (\`takeUser = Math.min(floorLeft, effCost)\`), then \`needShared = effCost - takeUser\` from \`sharedPool\`—provided \`needShared === 0\` or (\`needShared <= sharedPool\` AND (\`vip === true\` or \`takeUser > 0\`), as non-VIP users with \`floorLeft === 0\` cannot borrow from \`sharedPool\`). When affordable (and \`!dryRun\`), \`users[user]\` is materialized/updated with \`floorLeft -= takeUser\`, \`sharedPool -= needShared\`, \`strikes = 0\`, \`"RESERVE"\` records \`reservations[resId] = { user, reserved: effCost, fromUser: takeUser, fromShared: needShared, window: state.window, settled: false }\`, and \`reply\` is \`{ ok: true, dryRun: false, effCost, seq }\`. When unaffordable, \`reply\` is \`{ ok: false, code: "RATE_LIMITED", effCost, seq }\` and (if \`!dryRun\`) \`users[user].strikes\` increments by 1.

**Reservation Settlement & Window Rollover**: \`{ op: "SETTLE_RES", resId, actualUnits }\` checks \`"UNKNOWN_RES"\` (\`!reservations[resId]\`), \`"ALREADY_SETTLED"\` (\`res.settled\`), and \`"OVER_RESERVED"\` (\`actualUnits > res.reserved\`), then marks \`res.settled = true\`. In the same window (\`res.window === state.window\`), \`unused = res.reserved - actualUnits\` refunds \`sharedPool\` first up to \`Math.min(unused, res.fromShared)\` (clamped at \`cfg.maxShared\`), then refunds the remainder to \`users[res.user].floorLeft\` (clamped at \`cfg.userFloor\`), replying \`{ ok: true, refunded, seq }\`. \`{ op: "ROLL_WINDOW" }\` increments \`window += 1\`, resets \`sharedPool = cfg.maxShared\`, and refills \`floorLeft = cfg.userFloor\` on existing \`users\` entries while leaving \`strikes\` intact (\`{ ok: true, window, seq }\`); settling a reservation from a prior window (\`res.window < state.window\`) marks it settled and refunds \`0\`.

**Dry-Run Probes, Circuit Breaker & Audit Invariants**: Every call increments \`seq\` by 1 first and includes \`seq: nextState.seq\` in \`reply\`. \`"RESERVE"\` with an existing \`resId\` rejects \`"DUPLICATE_RES"\` before circuit or quota checks without changing \`strikes\`. \`{ op: "SET_CIRCUIT", open }\` sets \`circuitOpen = Boolean(open)\` (\`{ ok: true, circuitOpen, seq }\`); while \`circuitOpen === true\`, all \`"CONSUME"\` and non-duplicate \`"RESERVE"\` calls (including \`vip\` and \`dryRun\`) reject \`{ ok: false, code: "CIRCUIT_OPEN", seq }\` without modifying \`strikes\`. A \`dryRun === true\` call never mutates \`users\`, \`sharedPool\`, \`strikes\`, or \`reservations\` (an affordable dry-run replies \`{ ok: true, dryRun: true, effCost, seq }\`).`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;

      if (cmd.op === 'SET_CIRCUIT') {
        s.circuitOpen = Boolean(cmd.open);
        return { state: s, reply: { ok: true, circuitOpen: s.circuitOpen, seq } };
      }

      if (cmd.op === 'ROLL_WINDOW') {
        s.window += 1;
        s.sharedPool = cfg.maxShared;
        for (const u of Object.values(s.users)) {
          u.floorLeft = cfg.userFloor;
        }
        return { state: s, reply: { ok: true, window: s.window, seq } };
      }

      if (cmd.op === 'CONSUME' || cmd.op === 'RESERVE') {
        const { user, units, vip = false, dryRun = false } = cmd;
        if (cmd.op === 'RESERVE' && s.reservations[cmd.resId]) {
          return { state: s, reply: { ok: false, code: 'DUPLICATE_RES', seq } };
        }
        if (s.circuitOpen) {
          return { state: s, reply: { ok: false, code: 'CIRCUIT_OPEN', seq } };
        }
        const strikes = s.users[user]?.strikes ?? 0;
        const floorLeft = s.users[user]?.floorLeft ?? cfg.userFloor;
        const effCost = strikes >= cfg.strikeThreshold && !vip ? units * 2 : units;
        const takeUser = Math.min(floorLeft, effCost);
        const needShared = effCost - takeUser;
        const affordable = needShared === 0 || (needShared <= s.sharedPool && (vip || takeUser > 0));

        if (!affordable) {
          if (!dryRun) {
            if (!s.users[user]) s.users[user] = { floorLeft, strikes: 0 };
            s.users[user].strikes += 1;
          }
          return { state: s, reply: { ok: false, code: 'RATE_LIMITED', effCost, seq } };
        }
        if (dryRun) {
          return { state: s, reply: { ok: true, dryRun: true, effCost, seq } };
        }
        if (!s.users[user]) s.users[user] = { floorLeft, strikes: 0 };
        s.users[user].floorLeft = floorLeft - takeUser;
        s.sharedPool -= needShared;
        s.users[user].strikes = 0;
        if (cmd.op === 'RESERVE') {
          s.reservations[cmd.resId] = {
            user,
            reserved: effCost,
            fromUser: takeUser,
            fromShared: needShared,
            window: s.window,
            settled: false,
          };
        }
        return { state: s, reply: { ok: true, dryRun: false, effCost, seq } };
      }

      if (cmd.op === 'SETTLE_RES') {
        const r = s.reservations[cmd.resId];
        if (!r) return { state: s, reply: { ok: false, code: 'UNKNOWN_RES', seq } };
        if (r.settled) return { state: s, reply: { ok: false, code: 'ALREADY_SETTLED', seq } };
        if (cmd.actualUnits > r.reserved) return { state: s, reply: { ok: false, code: 'OVER_RESERVED', seq } };
        r.settled = true;
        if (r.window < s.window) {
          return { state: s, reply: { ok: true, refunded: 0, seq } };
        }
        const unused = r.reserved - cmd.actualUnits;
        const addShared = Math.min(cfg.maxShared - s.sharedPool, Math.min(unused, r.fromShared));
        s.sharedPool += addShared;
        const remUnused = unused - Math.min(unused, r.fromShared);
        const u = s.users[r.user];
        const addUser = Math.min(cfg.userFloor - u.floorLeft, remUnused);
        u.floorLeft += addUser;
        return { state: s, reply: { ok: true, refunded: addShared + addUser, seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant refunds old-window reservations into new window and resets strikes on ROLL_WINDOW
      if (cmd.op === 'ROLL_WINDOW') {
        const s = structuredClone(state);
        s.seq += 1; s.window += 1; s.sharedPool = cfg.maxShared;
        for (const u of Object.values(s.users)) { u.floorLeft = cfg.userFloor; u.strikes = 0; }
        return { state: s, reply: { ok: true, window: s.window, seq: s.seq } };
      }
      return cases[5].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'CONSUME', user: 'u1', units: 10 }],
        [{ op: 'RESERVE', resId: 'r1', user: 'u1', units: 15 }, { op: 'SETTLE_RES', resId: 'r1', actualUnits: 10 }],
        [{ op: 'SET_CIRCUIT', open: true }, { op: 'SET_CIRCUIT', open: false }],
      ];
      const collisions = [
        // 2 strikes -> ROLL_WINDOW preserves strikes -> CONSUME pays doubled effCost (except dryRun does not clear strikes and VIP is exempt from doubling!) -> old-window SETTLE_RES refunds 0!
        [
          { op: 'RESERVE', resId: 'r1', user: 'u1', units: 20 },
          { op: 'CONSUME', user: 'u1', units: 5 }, // floorLeft=0 -> RATE_LIMITED (strike 1)
          { op: 'CONSUME', user: 'u1', units: 5 }, // strike 2
          { op: 'ROLL_WINDOW' },
          { op: 'CONSUME', user: 'u1', units: 10, dryRun: true }, // effCost=20, does NOT clear strikes!
          { op: 'CONSUME', user: 'u1', units: 8 }, // effCost=16, clears strikes!
          { op: 'SETTLE_RES', resId: 'r1', actualUnits: 0 }, // old window -> refunded: 0!
        ],
        // dryRun on unseen user does NOT create users[u2] entry; VIP blocked by CIRCUIT_OPEN without strike
        [
          { op: 'CONSUME', user: 'u2', units: 100, dryRun: true },
          { op: 'SET_CIRCUIT', open: true },
          { op: 'CONSUME', user: 'u1', units: 5, vip: true },
        ],
      ];
      const rng = makeRng(2006);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          const r = rng();
          const user = pick(rng, ['u1', 'u2']);
          if (r < 0.42) seq.push({ op: 'CONSUME', user, units: pick(rng, [5, 15, 25]), vip: rng() < 0.25, dryRun: rng() < 0.25 });
          else if (r < 0.65) seq.push({ op: 'RESERVE', resId: pick(rng, ['r1', 'r2']), user, units: pick(rng, [10, 25]), vip: rng() < 0.2, dryRun: rng() < 0.2 });
          else if (r < 0.8) seq.push({ op: 'SETTLE_RES', resId: pick(rng, ['r1', 'r2']), actualUnits: pick(rng, [0, 5, 15]) });
          else if (r < 0.92) seq.push({ op: 'ROLL_WINDOW' });
          else seq.push({ op: 'SET_CIRCUIT', open: rng() < 0.5 });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 7. event-sourced-projection
  // ==========================================================================
  {
    id: 'event-sourced-projection',
    fnName: 'stepStreamProjector',
    initState: { seq: 0, watermark: 0, lateDrops: 0, rollbacks: 0, records: {}, tombstones: {}, seenIds: [], checkpoint: null },
    config: { allowedLateness: 10 },
    spec: `Implement \`stepStreamProjector(state, ev, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, watermark: 0, lateDrops: 0, rollbacks: 0, records: {}, tombstones: {}, seenIds: [], checkpoint: null }\` (\`records[key]\`: \`{ val, ts }\`; \`tombstones[key]\`: integer \`ts\`).
- \`cfg\`: \`{ allowedLateness }\`.

Specification:

**Last-Write-Wins Upserts & Tombstone Horizons**: \`{ op: "UPSERT", id, key, val, ts }\` writes \`records[key] = { val, ts }\` and replies \`{ status: "APPLIED", late, seq }\` when \`ts\` is newer than or equal to any existing \`records[key].ts\` and strictly greater than any \`tombstones[key]\`. If \`Object.hasOwn(tombstones, key) && ts <= tombstones[key]\`, the upsert is blocked with \`{ status: "STALE_TOMBSTONED", late, seq }\`; otherwise if \`records[key]\` exists with \`ts < records[key].ts\`, it is ignored with \`{ status: "STALE_IGNORED", late, seq }\`. \`{ op: "DELETE", id, key, ts }\` raises \`tombstones[key] = Math.max(tombstones[key] ?? -Infinity, ts)\`: if \`records[key]\` exists and \`records[key].ts <= ts\`, \`records[key]\` is deleted (\`{ status: "DELETED", late, seq }\`); otherwise existing newer \`records[key]\` stays intact (\`{ status: "TOMBSTONE_RECORDED", late, seq }\`).

**Watermarks & Allowed Lateness**: \`{ op: "ADVANCE_WM", watermark }\` updates \`state.watermark = watermark\` (\`{ status: "WM_OK", watermark, seq }\`), or rejects \`{ status: "WM_REGRESSION", seq }\` if \`watermark < state.watermark\`. On non-duplicate \`"UPSERT"\` and \`"DELETE"\` events, \`late\` is \`ev.ts < state.watermark\`; if \`ev.ts < state.watermark - cfg.allowedLateness\`, the event is dropped before touching \`records\` or \`tombstones\`, incrementing \`lateDrops += 1\` and returning \`{ status: "LATE_DROPPED", seq }\`.

**Checkpoints, Deduplication & Non-Rollbackable Audit Counters**: Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`). Every \`"UPSERT"\` and \`"DELETE"\` checks \`seenIds\` before watermark evaluation: if \`seenIds.includes(ev.id)\`, it returns \`{ status: "DUPLICATE", seq }\` with no state or counter change; otherwise \`ev.id\` is appended to \`seenIds\`. \`{ op: "SAVE_CP" }\` snapshots \`{ watermark, records, tombstones, seenIds }\` into \`checkpoint\` (\`{ status: "CP_SAVED", seq }\`). \`{ op: "ROLLBACK_CP" }\` returns \`{ status: "NO_CP", seq }\` if \`checkpoint === null\`; otherwise it restores \`watermark\`, \`records\`, \`tombstones\`, and \`seenIds\` from \`checkpoint\` (retaining \`checkpoint\` for repeated rollbacks), increments \`rollbacks += 1\`, preserves monotonic \`seq\`, \`lateDrops\`, and \`rollbacks\`, and returns \`{ status: "CP_RESTORED", rollbacks, seq }\`.`,
    oracle(state, ev, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;

      if (ev.op === 'ADVANCE_WM') {
        if (ev.watermark < s.watermark) return { state: s, reply: { status: 'WM_REGRESSION', seq } };
        s.watermark = ev.watermark;
        return { state: s, reply: { status: 'WM_OK', watermark: s.watermark, seq } };
      }

      if (ev.op === 'SAVE_CP') {
        s.checkpoint = {
          watermark: s.watermark,
          records: structuredClone(s.records),
          tombstones: structuredClone(s.tombstones),
          seenIds: [...s.seenIds],
        };
        return { state: s, reply: { status: 'CP_SAVED', seq } };
      }

      if (ev.op === 'ROLLBACK_CP') {
        if (s.checkpoint === null) return { state: s, reply: { status: 'NO_CP', seq } };
        s.watermark = s.checkpoint.watermark;
        s.records = structuredClone(s.checkpoint.records);
        s.tombstones = structuredClone(s.checkpoint.tombstones);
        s.seenIds = [...s.checkpoint.seenIds];
        s.rollbacks += 1;
        return { state: s, reply: { status: 'CP_RESTORED', rollbacks: s.rollbacks, seq } };
      }

      // UPSERT or DELETE
      if (s.seenIds.includes(ev.id)) {
        return { state: s, reply: { status: 'DUPLICATE', seq } };
      }
      s.seenIds.push(ev.id);

      if (ev.ts < s.watermark - cfg.allowedLateness) {
        s.lateDrops += 1;
        return { state: s, reply: { status: 'LATE_DROPPED', seq } };
      }
      const isLate = ev.ts < s.watermark;

      if (ev.op === 'DELETE') {
        const prevTomb = Object.hasOwn(s.tombstones, ev.key) ? s.tombstones[ev.key] : -Infinity;
        s.tombstones[ev.key] = Math.max(prevTomb, ev.ts);
        if (s.records[ev.key] && s.records[ev.key].ts <= ev.ts) {
          delete s.records[ev.key];
          return { state: s, reply: { status: 'DELETED', late: isLate, seq } };
        }
        return { state: s, reply: { status: 'TOMBSTONE_RECORDED', late: isLate, seq } };
      }

      if (ev.op === 'UPSERT') {
        if (Object.hasOwn(s.tombstones, ev.key) && ev.ts <= s.tombstones[ev.key]) {
          return { state: s, reply: { status: 'STALE_TOMBSTONED', late: isLate, seq } };
        }
        if (s.records[ev.key] && ev.ts < s.records[ev.key].ts) {
          return { state: s, reply: { status: 'STALE_IGNORED', late: isLate, seq } };
        }
        s.records[ev.key] = { val: ev.val, ts: ev.ts };
        return { state: s, reply: { status: 'APPLIED', late: isLate, seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, ev, cfg) {
      // Mutant deletes records[key] on out-of-order older DELETE even when records[key].ts > ev.ts, and rolls back lateDrops on ROLLBACK_CP
      if (ev.op === 'DELETE' && !state.seenIds.includes(ev.id) && ev.ts >= state.watermark - cfg.allowedLateness && state.records[ev.key]?.ts > ev.ts) {
        const s = structuredClone(state);
        s.seq += 1; s.seenIds.push(ev.id); delete s.records[ev.key]; s.tombstones[ev.key] = ev.ts;
        return { state: s, reply: { status: 'DELETED', late: ev.ts < s.watermark, seq: s.seq } };
      }
      return cases[6].oracle(state, ev, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'UPSERT', id: 'e1', key: 'k1', val: 'a', ts: 10 }, { op: 'DELETE', id: 'e2', key: 'k1', ts: 15 }],
        [{ op: 'ADVANCE_WM', watermark: 20 }],
        [{ op: 'SAVE_CP' }, { op: 'ROLLBACK_CP' }],
      ];
      const collisions = [
        // Out-of-order DELETE at ts=10 after UPSERT at ts=20 leaves ts=20 intact while blocking even older UPSERT at ts=10; duplicate late event doesn't double-count lateDrops; ROLLBACK_CP preserves lateDrops!
        [
          { op: 'SAVE_CP' },
          { op: 'UPSERT', id: 'e1', key: 'k1', val: 'new', ts: 20 },
          { op: 'ADVANCE_WM', watermark: 25 },
          { op: 'DELETE', id: 'e2', key: 'k1', ts: 18 }, // late=true, 18 < 20 -> TOMBSTONE_RECORDED, k1='new' survives!
          { op: 'UPSERT', id: 'e3', key: 'k1', val: 'resurrect', ts: 18 }, // STALE_TOMBSTONED!
          { op: 'UPSERT', id: 'e4', key: 'k1', val: 'ancient', ts: 5 }, // LATE_DROPPED (lateDrops=1)
          { op: 'UPSERT', id: 'e4', key: 'k1', val: 'ancient', ts: 5 }, // DUPLICATE (lateDrops stays 1!)
          { op: 'ROLLBACK_CP' }, // restores k1 empty & seenIds=[], allowing e1 replay while keeping lateDrops=1!
          { op: 'UPSERT', id: 'e1', key: 'k1', val: 'new', ts: 20 },
        ],
      ];
      const rng = makeRng(2007);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let wm = 0;
        for (let j = 0; j < 7; j++) {
          const r = rng();
          const id = pick(rng, ['e1', 'e2', 'e3', 'e' + j]);
          const ts = pick(rng, [5, 12, 20, 30]);
          if (r < 0.4) seq.push({ op: 'UPSERT', id, key: pick(rng, ['k1', 'k2']), val: 'v' + j, ts });
          else if (r < 0.62) seq.push({ op: 'DELETE', id, key: pick(rng, ['k1', 'k2']), ts });
          else if (r < 0.78) { wm += pick(rng, [-5, 10, 15]); seq.push({ op: 'ADVANCE_WM', watermark: Math.max(0, wm) }); }
          else if (r < 0.89) seq.push({ op: 'SAVE_CP' });
          else seq.push({ op: 'ROLLBACK_CP' });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 8. inventory-backorder
  // ==========================================================================
  {
    id: 'inventory-backorder',
    fnName: 'stepLotAllocator',
    initState: { seq: 0, lots: [], orders: {}, backorders: [], creditHolds: [] },
    config: {},
    spec: `Implement \`stepLotAllocator(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, lots: [], orders: {}, backorders: [], creditHolds: [] }\`
  (\`lots\` items: \`{ lotId, qty, expiryDay, hazmat }\`; \`orders[orderId]\`: \`{ orderId, customer, qty, filled, remaining, minExpiry, hazmatOk, allOrNothing, status, allocations }\`).

Specification:

**FEFO Order Allocation**: \`{ op: "ORDER", orderId, customer, qty, minExpiry, hazmatOk = false, allOrNothing = false }\` rejects \`"DUPLICATE_ORDER"\` if \`orders[orderId]\` exists, or \`"CREDIT_HOLD"\` if \`creditHolds.includes(customer)\`. Compatible lots have \`qty > 0\`, \`expiryDay >= minExpiry\`, and (\`!lot.hazmat || hazmatOk\`), sorted by ascending \`expiryDay\` then ascending \`lotId\`. An \`allOrNothing === true\` order allocates only when total compatible lot quantity is \`>= remaining\` (otherwise taking \`0\`); \`allOrNothing === false\` takes up to \`remaining\`. Allocated units deduct from \`lot.qty\` and accumulate in \`order.allocations[lotId]\`. Status becomes \`"FILLED"\` when \`remaining === 0\`, \`"PARTIAL_BACKORDER"\` when \`filled > 0 && remaining > 0\`, and \`"BACKORDERED"\` when \`filled === 0\`; unfilled orders append \`orderId\` to FIFO \`backorders\`, replying \`{ ok: true, status, filled, remaining, seq }\`.

**Lot Restock & Order Cancellation**: \`{ op: "ADD_LOT", lotId, qty, expiryDay, hazmat = false }\` rejects \`"DUPLICATE_LOT"\` if \`lotId\` exists in \`lots\`; otherwise adds the lot, runs Backorder Promotion, and replies \`{ ok: true, promoted, seq }\`. \`{ op: "CANCEL_ORDER", orderId }\` rejects \`"UNKNOWN_ORDER"\` if \`!orders[orderId]\`, or \`"CANNOT_CANCEL"\` if \`status\` is \`"FILLED"\` or \`"CANCELLED"\`; cancelling a \`"BACKORDERED"\` or \`"PARTIAL_BACKORDER"\` order returns all \`order.allocations\` quantities to their respective \`lots\`, resets \`allocations = {}, filled = 0, remaining = 0, status = "CANCELLED"\`, removes \`orderId\` from \`backorders\`, runs Backorder Promotion, and replies \`{ ok: true, promoted, seq }\`.

**Credit Holds, Skip-Ahead Backorder Promotion & Sequence**: \`{ op: "SET_CREDIT_HOLD", customer, hold }\` adds/removes \`customer\` in \`creditHolds\`, running Backorder Promotion when \`hold === false\` (else \`promoted = []\`), and replies \`{ ok: true, promoted, seq }\`. During Backorder Promotion, scan \`backorders\` in FIFO order: any backorder whose \`customer\` is currently in \`creditHolds\` is skipped in place (retaining its FIFO position for later while allowing subsequent eligible backorders to promote), whereas other backorders run FEFO allocation for \`remaining\`, removing \`orderId\` from \`backorders\` once \`remaining === 0\` and recording \`orderId\` in \`promoted\` iff it gained \`>= 1\` unit on this step. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    oracle(state, cmd, _cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;

      function eligibleLots(order) {
        return s.lots
          .filter(l => l.qty > 0 && l.expiryDay >= order.minExpiry && (!l.hazmat || order.hazmatOk))
          .sort((a, b) => (a.expiryDay !== b.expiryDay ? a.expiryDay - b.expiryDay : a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0));
      }

      function tryAllocate(order) {
        const lots = eligibleLots(order);
        const totalAvail = lots.reduce((acc, l) => acc + l.qty, 0);
        if (order.allOrNothing && totalAvail < order.remaining) return 0;
        let gained = 0;
        for (const lot of lots) {
          if (order.remaining === 0) break;
          const take = Math.min(lot.qty, order.remaining);
          if (take > 0) {
            lot.qty -= take;
            order.filled += take;
            order.remaining -= take;
            order.allocations[lot.lotId] = (order.allocations[lot.lotId] ?? 0) + take;
            gained += take;
          }
        }
        order.status = order.remaining === 0 ? 'FILLED' : order.filled > 0 ? 'PARTIAL_BACKORDER' : 'BACKORDERED';
        return gained;
      }

      function cascade() {
        const promoted = [];
        const keep = [];
        for (const oid of s.backorders) {
          const ord = s.orders[oid];
          if (s.creditHolds.includes(ord.customer)) {
            keep.push(oid);
            continue;
          }
          const gained = tryAllocate(ord);
          if (gained > 0) promoted.push(oid);
          if (ord.remaining > 0) keep.push(oid);
        }
        s.backorders = keep;
        return promoted;
      }

      if (cmd.op === 'ORDER') {
        if (s.orders[cmd.orderId]) return { state: s, reply: { ok: false, code: 'DUPLICATE_ORDER', seq } };
        if (s.creditHolds.includes(cmd.customer)) return { state: s, reply: { ok: false, code: 'CREDIT_HOLD', seq } };
        const ord = {
          orderId: cmd.orderId,
          customer: cmd.customer,
          qty: cmd.qty,
          filled: 0,
          remaining: cmd.qty,
          minExpiry: cmd.minExpiry,
          hazmatOk: Boolean(cmd.hazmatOk),
          allOrNothing: Boolean(cmd.allOrNothing),
          status: 'BACKORDERED',
          allocations: {},
        };
        s.orders[cmd.orderId] = ord;
        tryAllocate(ord);
        if (ord.remaining > 0) s.backorders.push(ord.orderId);
        return { state: s, reply: { ok: true, status: ord.status, filled: ord.filled, remaining: ord.remaining, seq } };
      }

      if (cmd.op === 'ADD_LOT') {
        if (s.lots.some(l => l.lotId === cmd.lotId)) return { state: s, reply: { ok: false, code: 'DUPLICATE_LOT', seq } };
        s.lots.push({ lotId: cmd.lotId, qty: cmd.qty, expiryDay: cmd.expiryDay, hazmat: Boolean(cmd.hazmat) });
        const promoted = cascade();
        return { state: s, reply: { ok: true, promoted, seq } };
      }

      if (cmd.op === 'CANCEL_ORDER') {
        const ord = s.orders[cmd.orderId];
        if (!ord) return { state: s, reply: { ok: false, code: 'UNKNOWN_ORDER', seq } };
        if (ord.status === 'CANCELLED' || ord.status === 'FILLED') {
          return { state: s, reply: { ok: false, code: 'CANNOT_CANCEL', seq } };
        }
        for (const [lid, q] of Object.entries(ord.allocations)) {
          const lot = s.lots.find(l => l.lotId === lid);
          if (lot) lot.qty += q;
        }
        ord.allocations = {};
        ord.filled = 0;
        ord.remaining = 0;
        ord.status = 'CANCELLED';
        s.backorders = s.backorders.filter(x => x !== cmd.orderId);
        const promoted = cascade();
        return { state: s, reply: { ok: true, promoted, seq } };
      }

      if (cmd.op === 'SET_CREDIT_HOLD') {
        const has = s.creditHolds.includes(cmd.customer);
        if (cmd.hold && !has) s.creditHolds.push(cmd.customer);
        if (!cmd.hold && has) s.creditHolds = s.creditHolds.filter(c => c !== cmd.customer);
        const promoted = !cmd.hold ? cascade() : [];
        return { state: s, reply: { ok: true, promoted, seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant halts backorder cascade at first credit-held customer instead of skipping to eligible followers, and forgets cascade on CANCEL_ORDER
      if (cmd.op === 'CANCEL_ORDER' && state.orders[cmd.orderId] && !['CANCELLED', 'FILLED'].includes(state.orders[cmd.orderId].status)) {
        const s = structuredClone(state);
        s.seq += 1;
        const ord = s.orders[cmd.orderId];
        for (const [lid, q] of Object.entries(ord.allocations)) { const lot = s.lots.find(l => l.lotId === lid); if (lot) lot.qty += q; }
        ord.allocations = {}; ord.filled = 0; ord.remaining = 0; ord.status = 'CANCELLED';
        s.backorders = s.backorders.filter(x => x !== cmd.orderId);
        return { state: s, reply: { ok: true, promoted: [], seq: s.seq } };
      }
      return cases[7].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'ADD_LOT', lotId: 'L1', qty: 10, expiryDay: 50 }, { op: 'ORDER', orderId: 'o1', customer: 'c1', qty: 6, minExpiry: 20 }],
        [{ op: 'ORDER', orderId: 'o1', customer: 'c1', qty: 10, minExpiry: 20 }, { op: 'CANCEL_ORDER', orderId: 'o1' }],
        [{ op: 'SET_CREDIT_HOLD', customer: 'c1', hold: true }, { op: 'SET_CREDIT_HOLD', customer: 'c1', hold: false }],
      ];
      const collisions = [
        // Partial backorder o1 holds 6 units; o2 (allOrNothing=true, qty=10) behind it; o1 customer put on credit hold; o3 behind o2; CANCEL_ORDER o1 releases 6 units which combine with 4 new units to promote allOrNothing o2!
        [
          { op: 'ADD_LOT', lotId: 'L1', qty: 6, expiryDay: 50 },
          { op: 'ORDER', orderId: 'o1', customer: 'c1', qty: 10, minExpiry: 30 }, // PARTIAL_BACKORDER (filled 6, rem 4)
          { op: 'ORDER', orderId: 'o2', customer: 'c2', qty: 10, minExpiry: 30, allOrNothing: true }, // BACKORDERED
          { op: 'SET_CREDIT_HOLD', customer: 'c1', hold: true },
          { op: 'ADD_LOT', lotId: 'L2', qty: 4, expiryDay: 40, hazmat: true }, // c1 skipped (credit hold!), c2 !hazmatOk so cannot use L2!
          { op: 'CANCEL_ORDER', orderId: 'o1' }, // releases L1(6), still c2 needs 10 non-hazmat
          { op: 'ADD_LOT', lotId: 'L3', qty: 4, expiryDay: 35, hazmat: false }, // L3(4) + L1(6) = 10 -> promotes o2 in FEFO order (L3 first, then L1)!
        ],
      ];
      const rng = makeRng(2008);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          const r = rng();
          if (r < 0.32) seq.push({ op: 'ADD_LOT', lotId: 'L' + j, qty: pick(rng, [4, 8, 12]), expiryDay: pick(rng, [20, 40, 60]), hazmat: rng() < 0.35 });
          else if (r < 0.72) seq.push({ op: 'ORDER', orderId: pick(rng, ['o1', 'o2', 'o3', 'o' + j]), customer: pick(rng, ['c1', 'c2']), qty: pick(rng, [5, 10]), minExpiry: pick(rng, [15, 35]), hazmatOk: rng() < 0.45, allOrNothing: rng() < 0.4 });
          else if (r < 0.86) seq.push({ op: 'CANCEL_ORDER', orderId: pick(rng, ['o1', 'o2', 'o3']) });
          else seq.push({ op: 'SET_CREDIT_HOLD', customer: pick(rng, ['c1', 'c2']), hold: rng() < 0.5 });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 9. secret-rotation
  // ==========================================================================
  {
    id: 'secret-rotation',
    fnName: 'stepKeyVault',
    initState: { seq: 0, sealed: true, primaryVer: 1, prevVer: null, rotateStartedAt: null, compromised: [], revokedVoters: [], votes: {} },
    config: { quorum: 2, voteTtl: 15, minOverlap: 10 },
    spec: `Implement \`stepKeyVault(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, sealed: true, primaryVer: 1, prevVer: null, rotateStartedAt: null, compromised: [], revokedVoters: [], votes: {} }\`.
- \`cfg\`: \`{ quorum, voteTtl, minOverlap }\`.

Specification:

**Signature Verification & Dual-Slot Key Rotation**: Every command carries integer \`now >= 0\`. When unsealed (\`!sealed\`), \`{ op: "VERIFY", ver, now }\` returns \`{ ok: true, slot: "PRIMARY", seq }\` for \`ver === primaryVer\`, \`{ ok: true, slot: "PREVIOUS", seq }\` for \`ver === prevVer\`, rejects \`"KEY_COMPROMISED"\` if \`compromised.includes(ver)\`, and rejects \`"KEY_RETIRED"\` otherwise. \`{ op: "BEGIN_ROTATE", now }\` rejects \`"ALREADY_ROTATING"\` if \`prevVer !== null\`; otherwise shifts \`prevVer = primaryVer\`, mints \`primaryVer = Math.max(primaryVer, ...(compromised.length ? compromised : [0])) + 1\`, sets \`rotateStartedAt = now\`, and replies \`{ ok: true, primaryVer, prevVer, seq }\`. \`{ op: "FINISH_ROTATE", now }\` requires \`prevVer !== null\` (else \`"NOT_ROTATING"\`) and \`now >= rotateStartedAt + cfg.minOverlap\` (else \`"OVERLAP_TOO_SHORT"\`), clearing \`prevVer = null, rotateStartedAt = null\` (\`{ ok: true, primaryVer, seq }\`). While \`sealed === true\`, \`"VERIFY"\`, \`"BEGIN_ROTATE"\`, and \`"FINISH_ROTATE"\` all reject \`"VAULT_SEALED"\`.

**Quorum Unsealing & Voter Revocation**: \`{ op: "VOTE_UNSEAL", voter, now }\` rejects \`"VOTER_REVOKED"\` if \`revokedVoters.includes(voter)\`; if already unsealed, replies \`{ ok: true, alreadyUnsealed: true, seq }\`; otherwise sets \`votes[voter] = now + cfg.voteTtl\`, and once active \`votes\` reach \`>= cfg.quorum\`, unseals \`sealed = false\`, clears \`votes = {}\`, mints \`primaryVer = (compromised.length ? Math.max(...compromised) : 0) + 1\` if \`primaryVer === null\`, and replies \`{ ok: true, sealed, primaryVer, seq }\`. \`{ op: "REVOKE_VOTER", voter, now }\` adds \`voter\` to \`revokedVoters\` and deletes \`votes[voter]\` without re-sealing an already-unsealed vault (\`{ ok: true, sealed, seq }\`).

**Key Compromise Failback, Vote TTL & Audit Sequence**: \`{ op: "COMPROMISE_KEY", ver, now }\` applies whether sealed or unsealed, adding \`ver\` to \`compromised\`: if \`ver === prevVer\`, \`prevVer\` and \`rotateStartedAt\` clear to \`null\`; if \`ver === primaryVer\`, a non-null uncompromised \`prevVer\` immediately promotes to \`primaryVer\` (\`prevVer = null, rotateStartedAt = null\`), whereas if no uncompromised \`prevVer\` exists, \`primaryVer = null, prevVer = null, rotateStartedAt = null, sealed = true, votes = {}\`; replies \`{ ok: true, sealed, primaryVer, seq }\`. Every call first increments \`seq\` by 1 (\`seq: nextState.seq\` in \`reply\`) and purges any \`votes[v] <= now\` before evaluating \`cmd.op\`.`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = cmd.now;

      for (const v of Object.keys(s.votes)) {
        if (now >= s.votes[v]) delete s.votes[v];
      }

      if (cmd.op === 'REVOKE_VOTER') {
        if (!s.revokedVoters.includes(cmd.voter)) s.revokedVoters.push(cmd.voter);
        delete s.votes[cmd.voter];
        return { state: s, reply: { ok: true, sealed: s.sealed, seq } };
      }

      if (cmd.op === 'VOTE_UNSEAL') {
        if (s.revokedVoters.includes(cmd.voter)) {
          return { state: s, reply: { ok: false, code: 'VOTER_REVOKED', seq } };
        }
        if (!s.sealed) {
          return { state: s, reply: { ok: true, alreadyUnsealed: true, seq } };
        }
        s.votes[cmd.voter] = now + cfg.voteTtl;
        if (Object.keys(s.votes).length >= cfg.quorum) {
          s.sealed = false;
          s.votes = {};
          if (s.primaryVer === null) {
            const maxComp = s.compromised.length ? Math.max(...s.compromised) : 0;
            s.primaryVer = maxComp + 1;
          }
        }
        return { state: s, reply: { ok: true, sealed: s.sealed, primaryVer: s.primaryVer, seq } };
      }

      if (cmd.op === 'BEGIN_ROTATE') {
        if (s.sealed) return { state: s, reply: { ok: false, code: 'VAULT_SEALED', seq } };
        if (s.prevVer !== null) return { state: s, reply: { ok: false, code: 'ALREADY_ROTATING', seq } };
        s.prevVer = s.primaryVer;
        const maxComp = s.compromised.length ? Math.max(...s.compromised) : 0;
        s.primaryVer = Math.max(s.primaryVer, maxComp) + 1;
        s.rotateStartedAt = now;
        return { state: s, reply: { ok: true, primaryVer: s.primaryVer, prevVer: s.prevVer, seq } };
      }

      if (cmd.op === 'FINISH_ROTATE') {
        if (s.sealed) return { state: s, reply: { ok: false, code: 'VAULT_SEALED', seq } };
        if (s.prevVer === null) return { state: s, reply: { ok: false, code: 'NOT_ROTATING', seq } };
        if (now < s.rotateStartedAt + cfg.minOverlap) {
          return { state: s, reply: { ok: false, code: 'OVERLAP_TOO_SHORT', seq } };
        }
        s.prevVer = null;
        s.rotateStartedAt = null;
        return { state: s, reply: { ok: true, primaryVer: s.primaryVer, seq } };
      }

      if (cmd.op === 'COMPROMISE_KEY') {
        if (!s.compromised.includes(cmd.ver)) s.compromised.push(cmd.ver);
        if (cmd.ver === s.prevVer) {
          s.prevVer = null;
          s.rotateStartedAt = null;
        } else if (cmd.ver === s.primaryVer) {
          if (s.prevVer !== null && !s.compromised.includes(s.prevVer)) {
            s.primaryVer = s.prevVer;
            s.prevVer = null;
            s.rotateStartedAt = null;
          } else {
            s.primaryVer = null;
            s.prevVer = null;
            s.rotateStartedAt = null;
            s.sealed = true;
            s.votes = {};
          }
        }
        return { state: s, reply: { ok: true, sealed: s.sealed, primaryVer: s.primaryVer, seq } };
      }

      if (cmd.op === 'VERIFY') {
        if (s.sealed) return { state: s, reply: { ok: false, code: 'VAULT_SEALED', seq } };
        if (s.compromised.includes(cmd.ver)) return { state: s, reply: { ok: false, code: 'KEY_COMPROMISED', seq } };
        if (cmd.ver === s.primaryVer) return { state: s, reply: { ok: true, slot: 'PRIMARY', seq } };
        if (cmd.ver === s.prevVer) return { state: s, reply: { ok: true, slot: 'PREVIOUS', seq } };
        return { state: s, reply: { ok: false, code: 'KEY_RETIRED', seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant seals vault even when prevVer is healthy on primaryVer compromise, and forgets to mint fresh primaryVer after compromise+re-unseal
      if (cmd.op === 'COMPROMISE_KEY' && cmd.ver === state.primaryVer && state.prevVer !== null) {
        const s = structuredClone(state);
        s.seq += 1;
        if (!s.compromised.includes(cmd.ver)) s.compromised.push(cmd.ver);
        s.primaryVer = null; s.prevVer = null; s.rotateStartedAt = null; s.sealed = true; s.votes = {};
        return { state: s, reply: { ok: true, sealed: true, primaryVer: null, seq: s.seq } };
      }
      return cases[8].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'VOTE_UNSEAL', voter: 'a', now: 0 }, { op: 'VOTE_UNSEAL', voter: 'b', now: 2 }, { op: 'VERIFY', ver: 1, now: 3 }],
        [{ op: 'VOTE_UNSEAL', voter: 'a', now: 0 }, { op: 'VOTE_UNSEAL', voter: 'b', now: 2 }, { op: 'BEGIN_ROTATE', now: 5 }, { op: 'FINISH_ROTATE', now: 20 }],
      ];
      const collisions = [
        // Rotating (primary=2, prev=1) -> COMPROMISE_KEY 2 fails back to prev=1 without sealing! Then BEGIN_ROTATE must skip compromised ver 2 and mint ver 3!
        [
          { op: 'VOTE_UNSEAL', voter: 'a', now: 0 },
          { op: 'REVOKE_VOTER', voter: 'a', now: 5 }, // purges 'a' vote before quorum!
          { op: 'VOTE_UNSEAL', voter: 'b', now: 6 }, // still only 1 vote!
          { op: 'VOTE_UNSEAL', voter: 'c', now: 7 }, // unseals!
          { op: 'BEGIN_ROTATE', now: 10 }, // primary=2, prev=1
          { op: 'COMPROMISE_KEY', ver: 2, now: 12 }, // fails back to primary=1, unsealed!
          { op: 'BEGIN_ROTATE', now: 15 }, // must mint primary=3 (skipping compromised 2!), prev=1!
          { op: 'COMPROMISE_KEY', ver: 1, now: 16 }, // drops prev=1, keeps primary=3!
          { op: 'COMPROMISE_KEY', ver: 3, now: 17 }, // total compromise -> seals vault, primary=null!
          { op: 'VOTE_UNSEAL', voter: 'b', now: 20 },
          { op: 'VOTE_UNSEAL', voter: 'c', now: 21 }, // mints fresh primary=4!
        ],
      ];
      const rng = makeRng(2009);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [3, 8, 16]);
          const r = rng();
          if (r < 0.32) seq.push({ op: 'VOTE_UNSEAL', voter: pick(rng, ['a', 'b', 'c']), now });
          else if (r < 0.44) seq.push({ op: 'REVOKE_VOTER', voter: pick(rng, ['a', 'b']), now });
          else if (r < 0.6) seq.push({ op: 'BEGIN_ROTATE', now });
          else if (r < 0.74) seq.push({ op: 'FINISH_ROTATE', now });
          else if (r < 0.87) seq.push({ op: 'COMPROMISE_KEY', ver: pick(rng, [1, 2, 3]), now });
          else seq.push({ op: 'VERIFY', ver: pick(rng, [1, 2, 3]), now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 10. webhook-outbox
  // ==========================================================================
  {
    id: 'webhook-outbox',
    fnName: 'stepWebhookOutbox',
    initState: { seq: 0, nextAttemptId: 0, failStreak: 0, circuitState: 'CLOSED', openUntil: 0, queue: [], inflight: {}, dlq: [], haltedPartitions: [] },
    config: { maxAttempts: 2, leaseTtl: 10, tripAt: 2, cooldown: 15, strictOrder: true },
    spec: `Implement \`stepWebhookOutbox(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, nextAttemptId: 0, failStreak: 0, circuitState: "CLOSED", openUntil: 0, queue: [], inflight: {}, dlq: [], haltedPartitions: [] }\` (\`queue\`/\`dlq\` items: \`{ msgId, part, attempts }\`; \`inflight[part]\`: \`{ msgId, part, attempts, attemptId, leaseUntil, isProbe }\`).
- \`cfg\`: \`{ maxAttempts, leaseTtl, tripAt, cooldown, strictOrder }\`.

Specification:

**Enqueue & Partition-Ordered Dispatch**: Every command includes \`now >= 0\`. \`{ op: "ENQUEUE", msgId, part, now }\` appends \`{ msgId, part, attempts: 0 }\` to \`queue\` (\`{ ok: true, seq }\`), rejecting \`"DUPLICATE_MSG"\` if \`msgId\` is already in \`queue\`, \`inflight\`, or \`dlq\`. \`{ op: "DISPATCH", now }\` picks the earliest item in \`queue\` whose \`part\` is neither in \`inflight\` nor in \`haltedPartitions\` (or returns \`{ dispatched: null, reason: "NO_ELIGIBLE", seq }\`), removes it from \`queue\`, increments \`nextAttemptId += 1\` and \`item.attempts += 1\`, records \`inflight[item.part] = { msgId, part, attempts, attemptId: nextAttemptId, leaseUntil: now + cfg.leaseTtl, isProbe: circuitState === "HALF_OPEN" }\`, and returns \`{ dispatched: { msgId, part, attemptId: nextAttemptId }, seq }\`.

**Delivery Acknowledgements, Retries & DLQ**: \`{ op: "ACK", part, attemptId, ok, now }\` requires \`inflight[part]?.attemptId === attemptId\` (else \`"STALE_ATTEMPT"\`) and removes \`inflight[part]\`. On \`ok === true\`, \`failStreak\` resets to \`0\`, \`circuitState\` becomes \`"CLOSED"\` (\`openUntil = 0\`), and \`reply\` is \`{ ok: true, status: "DELIVERED", circuitState: "CLOSED", seq }\`. On failure (\`ok === false\`), \`failStreak\` increments by 1: if \`attempts >= cfg.maxAttempts\`, \`{ msgId, part, attempts }\` appends to \`dlq\` (and if \`cfg.strictOrder\`, \`part\` is added to \`haltedPartitions\`), else it re-inserts into \`queue\` immediately ahead of the first queued item of \`part\` (or at the end of \`queue\` if none); \`reply\` is \`{ ok: true, status: movedToDlq ? "MOVED_DLQ" : "RETRY_QUEUED", circuitState: nextState.circuitState, seq }\`. \`{ op: "REPLAY_DLQ", msgId, now }\` removes \`msgId\` from \`dlq\` (else \`"NOT_IN_DLQ"\`), resets \`attempts = 0\`, inserts it at the head of its \`part\` in \`queue\`, removes \`part\` from \`haltedPartitions\` iff no other \`dlq\` item has \`part\`, and replies \`{ ok: true, unhalted: !nextState.haltedPartitions.includes(part), seq }\`.

**Circuit Breaker, Half-Open Single Probe & Lazy Lease Timeout**: Any failure (from \`ACK(ok: false)\` or lease timeout) trips \`circuitState = "OPEN"\` with \`openUntil = now + cfg.cooldown\` whenever \`circuitState === "HALF_OPEN"\` or updated \`failStreak >= cfg.tripAt\`. While \`"OPEN"\`, \`"DISPATCH"\` returns \`{ dispatched: null, reason: "CIRCUIT_OPEN", seq }\`; while \`"HALF_OPEN"\`, if \`Object.keys(inflight).length > 0\`, \`"DISPATCH"\` returns \`{ dispatched: null, reason: "PROBE_INFLIGHT", seq }\` (at most one global in-flight probe across all partitions). At the start of every command—after incrementing \`seq += 1\` and before evaluating \`cmd.op\`—first scan \`inflight\` in ascending partition order and treat every \`inflight[p]\` with \`now >= leaseUntil\` as a failure at \`now\` (removing \`inflight[p]\` and applying retry/DLQ/circuit-trip rules), then transition \`circuitState\` from \`"OPEN"\` to \`"HALF_OPEN"\` if \`now >= openUntil\`.`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = cmd.now;

      function putAtPartitionHead(item) {
        const idx = s.queue.findIndex(q => q.part === item.part);
        if (idx === -1) s.queue.push(item);
        else s.queue.splice(idx, 0, item);
      }

      function handleFailure(item, atTs) {
        s.failStreak += 1;
        if (s.circuitState === 'HALF_OPEN' || s.failStreak >= cfg.tripAt) {
          s.circuitState = 'OPEN';
          s.openUntil = atTs + cfg.cooldown;
        }
        if (item.attempts >= cfg.maxAttempts) {
          s.dlq.push({ msgId: item.msgId, part: item.part, attempts: item.attempts });
          if (cfg.strictOrder && !s.haltedPartitions.includes(item.part)) {
            s.haltedPartitions.push(item.part);
          }
          return true;
        }
        putAtPartitionHead({ msgId: item.msgId, part: item.part, attempts: item.attempts });
        return false;
      }

      // 1. Lazy lease timeouts
      for (const p of Object.keys(s.inflight).sort()) {
        if (now >= s.inflight[p].leaseUntil) {
          const item = s.inflight[p];
          delete s.inflight[p];
          handleFailure(item, now);
        }
      }
      // 2. Circuit cooldown check
      if (s.circuitState === 'OPEN' && now >= s.openUntil) {
        s.circuitState = 'HALF_OPEN';
      }

      if (cmd.op === 'ENQUEUE') {
        const exists =
          s.queue.some(x => x.msgId === cmd.msgId) ||
          Object.values(s.inflight).some(x => x.msgId === cmd.msgId) ||
          s.dlq.some(x => x.msgId === cmd.msgId);
        if (exists) return { state: s, reply: { ok: false, code: 'DUPLICATE_MSG', seq } };
        s.queue.push({ msgId: cmd.msgId, part: cmd.part, attempts: 0 });
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'REPLAY_DLQ') {
        const idx = s.dlq.findIndex(x => x.msgId === cmd.msgId);
        if (idx === -1) return { state: s, reply: { ok: false, code: 'NOT_IN_DLQ', seq } };
        const [item] = s.dlq.splice(idx, 1);
        putAtPartitionHead({ msgId: item.msgId, part: item.part, attempts: 0 });
        if (!s.dlq.some(x => x.part === item.part)) {
          s.haltedPartitions = s.haltedPartitions.filter(p => p !== item.part);
        }
        return { state: s, reply: { ok: true, unhalted: !s.haltedPartitions.includes(item.part), seq } };
      }

      if (cmd.op === 'DISPATCH') {
        if (s.circuitState === 'OPEN') {
          return { state: s, reply: { dispatched: null, reason: 'CIRCUIT_OPEN', seq } };
        }
        if (s.circuitState === 'HALF_OPEN' && Object.keys(s.inflight).length > 0) {
          return { state: s, reply: { dispatched: null, reason: 'PROBE_INFLIGHT', seq } };
        }
        const idx = s.queue.findIndex(
          q => !Object.hasOwn(s.inflight, q.part) && !s.haltedPartitions.includes(q.part)
        );
        if (idx === -1) {
          return { state: s, reply: { dispatched: null, reason: 'NO_ELIGIBLE', seq } };
        }
        const [item] = s.queue.splice(idx, 1);
        s.nextAttemptId += 1;
        item.attempts += 1;
        s.inflight[item.part] = {
          msgId: item.msgId,
          part: item.part,
          attempts: item.attempts,
          attemptId: s.nextAttemptId,
          leaseUntil: now + cfg.leaseTtl,
          isProbe: s.circuitState === 'HALF_OPEN',
        };
        return {
          state: s,
          reply: { dispatched: { msgId: item.msgId, part: item.part, attemptId: s.nextAttemptId }, seq },
        };
      }

      if (cmd.op === 'ACK') {
        const cur = s.inflight[cmd.part];
        if (!cur || cur.attemptId !== cmd.attemptId) {
          return { state: s, reply: { ok: false, code: 'STALE_ATTEMPT', seq } };
        }
        delete s.inflight[cmd.part];
        if (cmd.ok) {
          s.failStreak = 0;
          s.circuitState = 'CLOSED';
          s.openUntil = 0;
          return { state: s, reply: { ok: true, status: 'DELIVERED', circuitState: 'CLOSED', seq } };
        }
        const toDlq = handleFailure(cur, now);
        return {
          state: s,
          reply: { ok: true, status: toDlq ? 'MOVED_DLQ' : 'RETRY_QUEUED', circuitState: s.circuitState, seq },
        };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant allows multiple concurrent probes in HALF_OPEN across different partitions and accepts late ACK after leaseUntil
      if (cmd.op === 'ACK' && state.inflight[cmd.part]?.attemptId === cmd.attemptId && cmd.now >= state.inflight[cmd.part].leaseUntil) {
        const s = structuredClone(state);
        s.seq += 1; delete s.inflight[cmd.part];
        return { state: s, reply: { ok: true, status: 'DELIVERED', circuitState: 'CLOSED', seq: s.seq } };
      }
      return cases[9].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'ENQUEUE', msgId: 'm1', part: 'p1', now: 0 }, { op: 'DISPATCH', now: 1 }, { op: 'ACK', part: 'p1', attemptId: 1, ok: true, now: 3 }],
      ];
      const collisions = [
        // Timed-out attempt rejects late ACK as STALE_ATTEMPT; 2nd failure moves m1 to DLQ, halts p1 (strictOrder), opens circuit; after cooldown HALF_OPEN allows ONLY 1 global probe from p2 (blocking p3 with PROBE_INFLIGHT!); REPLAY_DLQ unhalts p1!
        [
          { op: 'ENQUEUE', msgId: 'm1', part: 'p1', now: 0 },
          { op: 'ENQUEUE', msgId: 'm1b', part: 'p1', now: 0 },
          { op: 'ENQUEUE', msgId: 'm2', part: 'p2', now: 0 },
          { op: 'ENQUEUE', msgId: 'm3', part: 'p3', now: 0 },
          { op: 'DISPATCH', now: 1 }, // m1 attempt 1, leaseUntil 11
          { op: 'ACK', part: 'p1', attemptId: 1, ok: true, now: 12 }, // lazy timeout first! STALE_ATTEMPT!
          { op: 'DISPATCH', now: 13 }, // m1 attempt 2 (at head of p1 ahead of m1b!)
          { op: 'ACK', part: 'p1', attemptId: 2, ok: false, now: 14 }, // MOVED_DLQ, p1 halted, circuit OPEN until 29!
          { op: 'DISPATCH', now: 30 }, // HALF_OPEN -> dispatches m2 (p1 is halted!)
          { op: 'DISPATCH', now: 31 }, // PROBE_INFLIGHT (blocks m3!)
          { op: 'ACK', part: 'p2', attemptId: 3, ok: true, now: 32 }, // closes circuit!
          { op: 'REPLAY_DLQ', msgId: 'm1', now: 33 }, // unhalts p1 and places m1 ahead of m1b!
          { op: 'DISPATCH', now: 34 },
        ],
      ];
      const rng = makeRng(2010);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 8; j++) {
          now += pick(rng, [2, 6, 12]);
          const r = rng();
          const part = pick(rng, ['p1', 'p2']);
          if (r < 0.35) seq.push({ op: 'ENQUEUE', msgId: 'm' + j, part, now });
          else if (r < 0.65) seq.push({ op: 'DISPATCH', now });
          else if (r < 0.88) seq.push({ op: 'ACK', part, attemptId: 1 + Math.floor(rng() * 4), ok: rng() < 0.55, now });
          else seq.push({ op: 'REPLAY_DLQ', msgId: 'm' + Math.floor(rng() * 4), now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 11. consent-lineage
  // ==========================================================================
  {
    id: 'consent-lineage',
    fnName: 'stepConsentRegistry',
    initState: { seq: 0, isMinor: true, majorityDay: null, legalHold: false, erasurePending: false, erased: false, grants: {} },
    config: { majorityGraceDays: 30 },
    spec: `Implement \`stepConsentRegistry(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, isMinor: true, majorityDay: null, legalHold: false, erasurePending: false, erased: false, grants: {} }\` (\`grants[purpose]\`: \`{ active, viaGuardian, explicitOptOut }\`).
- \`cfg\`: \`{ majorityGraceDays }\`.

Specification:

**Purpose Grants, Withdrawals & Lineage Inheritance**: Purposes are \`"ANALYTICS" | "PERSONALIZATION" | "MARKETING" | "COMPLIANCE"\`, and every command carries integer \`day >= 0\`. \`{ op: "GRANT", purpose, guardianSigned = false, day }\` and \`{ op: "WITHDRAW", purpose, day }\` reject \`"IMMUTABLE_PURPOSE"\` for \`"COMPLIANCE"\`. Adult grants set \`grants[purpose] = { active: true, viaGuardian: false, explicitOptOut: false }\` (\`{ ok: true, seq }\`), while \`"WITHDRAW"\` sets \`{ active: false, viaGuardian: false, explicitOptOut: true }\` (\`{ ok: true, seq }\`). On \`{ op: "CHECK", purpose, day }\` (when not erased): \`"COMPLIANCE"\` always returns \`{ allowed: true, reason: "STATUTORY", seq }\`; \`"MARKETING"\` and \`"ANALYTICS"\` return \`{ allowed: true, reason: "DIRECT_GRANT", seq }\` when their grant is valid (else \`"MAJORITY_EXPIRED"\` if active guardian grant expired post-majority, else \`"NO_CONSENT"\`). \`"PERSONALIZATION"\` inherits from valid \`"ANALYTICS"\` (\`{ allowed: true, reason: "INHERITED_ANALYTICS", seq }\`) when \`PERSONALIZATION\` has no valid direct grant (\`"DIRECT_GRANT"\`), except \`grants.ANALYTICS?.explicitOptOut\` blocks \`"PERSONALIZATION"\` with \`"PARENT_WITHDRAWN"\` (overriding even a direct \`PERSONALIZATION\` grant!), and \`grants.PERSONALIZATION?.explicitOptOut\` blocks with \`"OPTED_OUT"\` (before checking direct/inherited validity or \`"MAJORITY_EXPIRED"\`).

**Minor Guardian Protection & Majority Transition**: While \`isMinor === true\`, \`"GRANT"\` rejects \`"MINOR_NO_MARKETING"\` for \`"MARKETING"\`, and requires \`guardianSigned === true\` for \`"ANALYTICS"\` or \`"PERSONALIZATION"\` (else \`"GUARDIAN_REQUIRED"\`, setting \`viaGuardian: true\`). \`{ op: "TURN_ADULT", day }\` transitions \`isMinor = false, majorityDay = day\` (\`{ ok: true, seq }\`, or \`"ALREADY_ADULT"\` if already false). Once \`!isMinor\`, any \`viaGuardian: true\` grant remains valid only while \`day < majorityDay + cfg.majorityGraceDays\`, expiring at \`day >= majorityDay + cfg.majorityGraceDays\` unless replaced by an adult \`"GRANT"\`.

**Legal Hold, Deferred Erasure & Audit Sequence**: \`{ op: "ERASE", day }\` immediately marks every existing entry in \`grants\` as \`{ active: false, viaGuardian: false, explicitOptOut: true }\`: if \`legalHold === false\`, it finalizes \`erased = true, erasurePending = false, grants = {}\` (\`{ ok: true, status: "ERASED", seq }\`); if \`legalHold === true\`, physical deletion defers with \`erasurePending = true\` (\`{ ok: true, status: "ERASURE_DEFERRED", seq }\`), during which new \`"GRANT"\` calls reject \`"ERASURE_PENDING"\` (checked before purpose/minor rules) while \`"COMPLIANCE"\` checks remain allowed. \`{ op: "SET_LEGAL_HOLD", hold, day }\` sets \`legalHold = Boolean(hold)\`, immediately finalizing \`erased = true, erasurePending = false, grants = {}\` if \`!nextState.legalHold && state.erasurePending\` (\`{ ok: true, erased: nextState.erased, seq }\`). Once \`erased === true\`, \`"CHECK"\` returns \`{ allowed: false, reason: "ERASED", seq }\` and all other commands reject \`"RECORD_ERASED"\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const day = cmd.day;

      if (s.erased) {
        if (cmd.op === 'CHECK') return { state: s, reply: { allowed: false, reason: 'ERASED', seq } };
        return { state: s, reply: { ok: false, code: 'RECORD_ERASED', seq } };
      }

      if (cmd.op === 'ERASE') {
        for (const k of Object.keys(s.grants)) {
          s.grants[k] = { active: false, viaGuardian: false, explicitOptOut: true };
        }
        if (s.legalHold) {
          s.erasurePending = true;
          return { state: s, reply: { ok: true, status: 'ERASURE_DEFERRED', seq } };
        }
        s.erased = true;
        s.erasurePending = false;
        s.grants = {};
        return { state: s, reply: { ok: true, status: 'ERASED', seq } };
      }

      if (cmd.op === 'SET_LEGAL_HOLD') {
        s.legalHold = Boolean(cmd.hold);
        if (!s.legalHold && s.erasurePending) {
          s.erased = true;
          s.erasurePending = false;
          s.grants = {};
        }
        return { state: s, reply: { ok: true, erased: s.erased, seq } };
      }

      if (cmd.op === 'TURN_ADULT') {
        if (!s.isMinor) return { state: s, reply: { ok: false, code: 'ALREADY_ADULT', seq } };
        s.isMinor = false;
        s.majorityDay = day;
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'GRANT') {
        if (s.erasurePending) return { state: s, reply: { ok: false, code: 'ERASURE_PENDING', seq } };
        if (cmd.purpose === 'COMPLIANCE') return { state: s, reply: { ok: false, code: 'IMMUTABLE_PURPOSE', seq } };
        if (s.isMinor) {
          if (cmd.purpose === 'MARKETING') return { state: s, reply: { ok: false, code: 'MINOR_NO_MARKETING', seq } };
          if (!cmd.guardianSigned) return { state: s, reply: { ok: false, code: 'GUARDIAN_REQUIRED', seq } };
          s.grants[cmd.purpose] = { active: true, viaGuardian: true, explicitOptOut: false };
        } else {
          s.grants[cmd.purpose] = { active: true, viaGuardian: false, explicitOptOut: false };
        }
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'WITHDRAW') {
        if (cmd.purpose === 'COMPLIANCE') return { state: s, reply: { ok: false, code: 'IMMUTABLE_PURPOSE', seq } };
        s.grants[cmd.purpose] = { active: false, viaGuardian: false, explicitOptOut: true };
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'CHECK') {
        if (cmd.purpose === 'COMPLIANCE') {
          return { state: s, reply: { allowed: true, reason: 'STATUTORY', seq } };
        }
        const valid = g =>
          Boolean(g?.active) && !(g.viaGuardian && !s.isMinor && day >= s.majorityDay + cfg.majorityGraceDays);
        const majExp = g => Boolean(g?.active && g?.viaGuardian && !valid(g));

        if (cmd.purpose === 'MARKETING' || cmd.purpose === 'ANALYTICS') {
          const g = s.grants[cmd.purpose];
          if (valid(g)) return { state: s, reply: { allowed: true, reason: 'DIRECT_GRANT', seq } };
          if (majExp(g)) return { state: s, reply: { allowed: false, reason: 'MAJORITY_EXPIRED', seq } };
          return { state: s, reply: { allowed: false, reason: 'NO_CONSENT', seq } };
        }

        // PERSONALIZATION
        const ga = s.grants.ANALYTICS;
        const gp = s.grants.PERSONALIZATION;
        if (ga?.explicitOptOut) return { state: s, reply: { allowed: false, reason: 'PARENT_WITHDRAWN', seq } };
        if (gp?.explicitOptOut) return { state: s, reply: { allowed: false, reason: 'OPTED_OUT', seq } };
        if (valid(gp)) return { state: s, reply: { allowed: true, reason: 'DIRECT_GRANT', seq } };
        if (valid(ga)) return { state: s, reply: { allowed: true, reason: 'INHERITED_ANALYTICS', seq } };
        if (majExp(gp) || majExp(ga)) return { state: s, reply: { allowed: false, reason: 'MAJORITY_EXPIRED', seq } };
        return { state: s, reply: { allowed: false, reason: 'NO_CONSENT', seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant allows direct PERSONALIZATION grant even when ANALYTICS was explicitly withdrawn, and forgets deferred erasure completion when legalHold is lifted
      if (cmd.op === 'SET_LEGAL_HOLD' && !cmd.hold && state.erasurePending) {
        const s = structuredClone(state);
        s.seq += 1; s.legalHold = false;
        return { state: s, reply: { ok: true, erased: false, seq: s.seq } };
      }
      return cases[10].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'GRANT', purpose: 'ANALYTICS', guardianSigned: true, day: 1 }, { op: 'CHECK', purpose: 'ANALYTICS', day: 2 }],
        [{ op: 'TURN_ADULT', day: 10 }, { op: 'GRANT', purpose: 'MARKETING', day: 11 }, { op: 'CHECK', purpose: 'MARKETING', day: 12 }],
        [{ op: 'ERASE', day: 5 }, { op: 'CHECK', purpose: 'COMPLIANCE', day: 6 }],
      ];
      const collisions = [
        // Guardian ANALYTICS inherited by PERSONALIZATION -> TURN_ADULT -> works in grace window, expires at majorityDay+30 -> adult grants PERSONALIZATION directly, then WITHDRAW ANALYTICS blocks PERSONALIZATION as PARENT_WITHDRAWN -> LEGAL_HOLD + ERASE defers erasure while keeping COMPLIANCE allowed and blocking GRANT -> lifting LEGAL_HOLD completes ERASE!
        [
          { op: 'GRANT', purpose: 'ANALYTICS', guardianSigned: true, day: 1 },
          { op: 'CHECK', purpose: 'PERSONALIZATION', day: 2 },
          { op: 'TURN_ADULT', day: 10 },
          { op: 'CHECK', purpose: 'PERSONALIZATION', day: 35 },
          { op: 'CHECK', purpose: 'PERSONALIZATION', day: 40 },
          { op: 'GRANT', purpose: 'PERSONALIZATION', day: 41 },
          { op: 'WITHDRAW', purpose: 'ANALYTICS', day: 42 },
          { op: 'CHECK', purpose: 'PERSONALIZATION', day: 43 },
          { op: 'SET_LEGAL_HOLD', hold: true, day: 44 },
          { op: 'ERASE', day: 45 },
          { op: 'CHECK', purpose: 'COMPLIANCE', day: 46 },
          { op: 'GRANT', purpose: 'MARKETING', day: 47 },
          { op: 'SET_LEGAL_HOLD', hold: false, day: 48 },
          { op: 'CHECK', purpose: 'COMPLIANCE', day: 49 },
        ],
      ];
      const rng = makeRng(2011);
      const purposes = ['ANALYTICS', 'PERSONALIZATION', 'MARKETING', 'COMPLIANCE'];
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let day = 0;
        for (let j = 0; j < 8; j++) {
          day += pick(rng, [2, 12, 20]);
          const r = rng();
          const purpose = pick(rng, purposes);
          if (r < 0.3) seq.push({ op: 'GRANT', purpose, guardianSigned: rng() < 0.6, day });
          else if (r < 0.45) seq.push({ op: 'WITHDRAW', purpose, day });
          else if (r < 0.56) seq.push({ op: 'TURN_ADULT', day });
          else if (r < 0.68) seq.push({ op: 'SET_LEGAL_HOLD', hold: rng() < 0.5, day });
          else if (r < 0.78) seq.push({ op: 'ERASE', day });
          else seq.push({ op: 'CHECK', purpose, day });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 12. auction-escrow
  // ==========================================================================
  {
    id: 'auction-escrow',
    fnName: 'stepProxyAuction',
    initState: { seq: 0, closed: false, closeAt: 100, leader: null, price: 0, bidders: {} },
    config: { reserve: 50, increment: 5, snipeWindow: 10, snipeExtend: 15, hardCloseAt: 135 },
    spec: `Implement \`stepProxyAuction(state, cmd, cfg)\` in JavaScript. Do not mutate \`state\`; return \`{ state: nextState, reply }\`.

Shapes:
- \`state\`: \`{ seq: 0, closed: false, closeAt: 100, leader: null, price: 0, bidders: {} }\` (\`bidders[user]\`: \`{ cash: 0, locked: 0, maxBid: 0, bidOrder: 0, disqualified: false, withdrawn: false }\`).
- \`cfg\`: \`{ reserve, increment, snipeWindow, snipeExtend, hardCloseAt }\`.

Specification:

**Collateral Funding & Proxy Bidding**: Every command includes integer \`now >= 0\`. \`{ op: "FUND", user, amount, now }\` initializes \`bidders[user]\` if absent and adds \`cash += amount\` (\`{ ok: true, cash, seq }\`, permitted even after close). \`{ op: "BID", user, maxBid, now }\` checks in order: \`"AUCTION_CLOSED"\` if closed, \`"DISQUALIFIED"\` if \`b.disqualified\`, \`"BELOW_RESERVE"\` if \`maxBid < cfg.reserve\`, \`"MUST_INCREASE"\` if \`!b.withdrawn && b.maxBid > 0 && maxBid <= b.maxBid\`, \`"BELOW_MIN_NEXT"\` if \`leader !== null && leader !== user && maxBid < price + cfg.increment\`, and \`"INSUFFICIENT_ESCROW"\` if \`b.cash < maxBid - b.locked\`. Accepted bids deduct \`needed = maxBid - b.locked\` from \`b.cash\`, set \`b.locked = maxBid, b.maxBid = maxBid, b.withdrawn = false, b.bidOrder = nextState.seq\`, recalculate second-price leader/price, extend \`closeAt = Math.min(cfg.hardCloseAt, closeAt + cfg.snipeExtend)\` if \`now >= closeAt - cfg.snipeWindow\`, and reply \`{ ok: true, leader, price, closeAt, seq }\`.

**Second-Price Contender Recalculation**: Active contenders are bidders with \`!disqualified && !withdrawn && maxBid >= cfg.reserve\`, ordered by descending \`maxBid\` then ascending \`bidOrder\`. With 0 contenders: \`leader = null, price = 0\`; with 1 contender: \`leader = top.user, price = cfg.reserve\`; with >= 2 contenders: \`leader = top.user, price = Math.min(top.maxBid, second.maxBid + cfg.increment)\`.

**Outbid Withdrawal, Disqualification & Auto-Close Settlement**: \`{ op: "WITHDRAW_OUTBID", user, now }\` returns \`{ ok: true, unlocked: 0, seq }\` if closed or \`!bidders[user] || b.locked === 0\`, rejects \`"LEADER_LOCKED"\` if \`leader === user\`, and otherwise unlocks \`unlocked = b.locked\` to \`b.cash\`, sets \`b.locked = 0, b.withdrawn = true\`, recalculates leader/price, and replies \`{ ok: true, unlocked, price: nextState.price, seq }\`. \`{ op: "DISQUALIFY", user, now }\` rejects \`"AUCTION_CLOSED"\` if closed or \`"UNKNOWN_USER"\` if \`!bidders[user]\`; otherwise sets \`b.disqualified = true\`, unlocks \`b.cash += b.locked, b.locked = 0\`, recalculates leader/price, and replies \`{ ok: true, leader, price, seq }\`. Closing (\`{ op: "CLOSE", now }\`, or automatic close triggered at entry to \`"BID"\`, \`"WITHDRAW_OUTBID"\`, or \`"DISQUALIFY"\` whenever \`!closed && now >= closeAt\` before evaluating that command) sets \`closed = true\`, charges \`leader\` \`price\` from \`locked\` (refunding \`locked - price\` to \`leader\`'s \`cash\` and full \`locked\` to all other bidders' \`cash\`, zeroing every \`locked = 0\`); \`"CLOSE"\` replies \`{ ok: true, winner: leader, finalPrice: price, seq }\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = cmd.now;

      function recalc() {
        const active = Object.entries(s.bidders)
          .map(([user, b]) => ({ user, ...b }))
          .filter(b => !b.disqualified && !b.withdrawn && b.maxBid >= cfg.reserve)
          .sort((a, b) => (b.maxBid !== a.maxBid ? b.maxBid - a.maxBid : a.bidOrder - b.bidOrder));
        if (active.length === 0) {
          s.leader = null;
          s.price = 0;
        } else if (active.length === 1) {
          s.leader = active[0].user;
          s.price = cfg.reserve;
        } else {
          s.leader = active[0].user;
          s.price = Math.min(active[0].maxBid, active[1].maxBid + cfg.increment);
        }
      }

      function settleClose() {
        s.closed = true;
        for (const [u, b] of Object.entries(s.bidders)) {
          if (u === s.leader) {
            b.cash += b.locked - s.price;
            b.locked = 0;
          } else {
            b.cash += b.locked;
            b.locked = 0;
          }
        }
      }

      if (['BID', 'WITHDRAW_OUTBID', 'DISQUALIFY'].includes(cmd.op) && !s.closed && now >= s.closeAt) {
        settleClose();
      }

      if (cmd.op === 'FUND') {
        if (!s.bidders[cmd.user]) {
          s.bidders[cmd.user] = { cash: 0, locked: 0, maxBid: 0, bidOrder: 0, disqualified: false, withdrawn: false };
        }
        s.bidders[cmd.user].cash += cmd.amount;
        return { state: s, reply: { ok: true, cash: s.bidders[cmd.user].cash, seq } };
      }

      if (cmd.op === 'CLOSE') {
        if (!s.closed) settleClose();
        return { state: s, reply: { ok: true, winner: s.leader, finalPrice: s.price, seq } };
      }

      if (cmd.op === 'WITHDRAW_OUTBID') {
        if (s.closed) return { state: s, reply: { ok: true, unlocked: 0, seq } };
        const b = s.bidders[cmd.user];
        if (!b || b.locked === 0) return { state: s, reply: { ok: true, unlocked: 0, seq } };
        if (s.leader === cmd.user) return { state: s, reply: { ok: false, code: 'LEADER_LOCKED', seq } };
        const unlocked = b.locked;
        b.cash += unlocked;
        b.locked = 0;
        b.withdrawn = true;
        recalc();
        return { state: s, reply: { ok: true, unlocked, price: s.price, seq } };
      }

      if (cmd.op === 'DISQUALIFY') {
        if (s.closed) return { state: s, reply: { ok: false, code: 'AUCTION_CLOSED', seq } };
        const b = s.bidders[cmd.user];
        if (!b) return { state: s, reply: { ok: false, code: 'UNKNOWN_USER', seq } };
        b.disqualified = true;
        b.cash += b.locked;
        b.locked = 0;
        recalc();
        return { state: s, reply: { ok: true, leader: s.leader, price: s.price, seq } };
      }

      if (cmd.op === 'BID') {
        if (s.closed) return { state: s, reply: { ok: false, code: 'AUCTION_CLOSED', seq } };
        if (!s.bidders[cmd.user]) {
          s.bidders[cmd.user] = { cash: 0, locked: 0, maxBid: 0, bidOrder: 0, disqualified: false, withdrawn: false };
        }
        const b = s.bidders[cmd.user];
        if (b.disqualified) return { state: s, reply: { ok: false, code: 'DISQUALIFIED', seq } };
        if (cmd.maxBid < cfg.reserve) return { state: s, reply: { ok: false, code: 'BELOW_RESERVE', seq } };
        if (!b.withdrawn && b.maxBid > 0 && cmd.maxBid <= b.maxBid) {
          return { state: s, reply: { ok: false, code: 'MUST_INCREASE', seq } };
        }
        if (s.leader !== null && s.leader !== cmd.user && cmd.maxBid < s.price + cfg.increment) {
          return { state: s, reply: { ok: false, code: 'BELOW_MIN_NEXT', seq } };
        }
        const needed = cmd.maxBid - b.locked;
        if (b.cash < needed) return { state: s, reply: { ok: false, code: 'INSUFFICIENT_ESCROW', seq } };
        b.cash -= needed;
        b.locked = cmd.maxBid;
        b.maxBid = cmd.maxBid;
        b.withdrawn = false;
        b.bidOrder = seq;
        recalc();
        if (now >= s.closeAt - cfg.snipeWindow) {
          s.closeAt = Math.min(cfg.hardCloseAt, s.closeAt + cfg.snipeExtend);
        }
        return { state: s, reply: { ok: true, leader: s.leader, price: s.price, closeAt: s.closeAt, seq } };
      }

      throw new Error('Unknown op');
    },
    mutant(state, cmd, cfg) {
      // Mutant resurrects withdrawn outbid bidder on leader DISQUALIFY (despite locked===0!) and extends snipe clock on rejected bids
      if (cmd.op === 'DISQUALIFY' && !state.closed && cmd.now < state.closeAt && state.bidders[cmd.user]) {
        const s = structuredClone(state);
        s.seq += 1;
        s.bidders[cmd.user].disqualified = true;
        s.bidders[cmd.user].cash += s.bidders[cmd.user].locked;
        s.bidders[cmd.user].locked = 0;
        const active = Object.entries(s.bidders).map(([user, b]) => ({ user, ...b })).filter(b => !b.disqualified && b.maxBid >= cfg.reserve).sort((a, b) => b.maxBid - a.maxBid);
        s.leader = active[0]?.user ?? null;
        s.price = active.length >= 2 ? Math.min(active[0].maxBid, active[1].maxBid + cfg.increment) : active.length === 1 ? cfg.reserve : 0;
        return { state: s, reply: { ok: true, leader: s.leader, price: s.price, seq: s.seq } };
      }
      return cases[11].oracle(state, cmd, cfg);
    },
    tests() {
      const oneWay = [
        [{ op: 'FUND', user: 'u1', amount: 100, now: 0 }, { op: 'BID', user: 'u1', maxBid: 70, now: 5 }, { op: 'CLOSE', now: 100 }],
        [{ op: 'FUND', user: 'u1', amount: 100, now: 0 }, { op: 'FUND', user: 'u2', amount: 100, now: 0 }, { op: 'BID', user: 'u1', maxBid: 70, now: 5 }, { op: 'BID', user: 'u2', maxBid: 90, now: 6 }, { op: 'WITHDRAW_OUTBID', user: 'u1', now: 7 }],
      ];
      const collisions = [
        // u1 bids 80, u2 bids 100 (price 85), u3 bids 60 (price stays 85); u1 withdraws outbid escrow (price drops to 65!); u2 disqualified -> u1 MUST NOT be resurrected (u3 wins at reserve 50!); snipe extension capped at hardCloseAt, rejected bid does NOT extend!
        [
          { op: 'FUND', user: 'u1', amount: 100, now: 0 },
          { op: 'FUND', user: 'u2', amount: 120, now: 0 },
          { op: 'FUND', user: 'u3', amount: 100, now: 0 },
          { op: 'BID', user: 'u3', maxBid: 60, now: 5 },
          { op: 'BID', user: 'u1', maxBid: 80, now: 10 },
          { op: 'BID', user: 'u2', maxBid: 100, now: 92 }, // extends closeAt 100 -> 115!
          { op: 'WITHDRAW_OUTBID', user: 'u1', now: 95 }, // price drops from 85 to 65!
          { op: 'DISQUALIFY', user: 'u2', now: 100 }, // u3 becomes leader at 50 (u1 withdrawn, not resurrected!)
          { op: 'BID', user: 'u1', maxBid: 90, now: 110 }, // u1 re-bids after withdrawing, extends 115 -> 130!
          { op: 'BID', user: 'u3', maxBid: 200, now: 125 }, // INSUFFICIENT_ESCROW -> must NOT extend 130!
          { op: 'BID', user: 'u1', maxBid: 95, now: 132 }, // auto-closes at 130 first -> AUCTION_CLOSED!
        ],
      ];
      const rng = makeRng(2012);
      for (let i = 0; i < 140; i++) {
        const seq = [
          { op: 'FUND', user: 'u1', amount: 120, now: 0 },
          { op: 'FUND', user: 'u2', amount: 120, now: 0 },
          { op: 'FUND', user: 'u3', amount: 90, now: 0 },
        ];
        let now = 5;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [5, 15, 25]);
          const r = rng();
          const user = pick(rng, ['u1', 'u2', 'u3']);
          if (r < 0.5) seq.push({ op: 'BID', user, maxBid: pick(rng, [40, 60, 80, 100, 130]), now });
          else if (r < 0.68) seq.push({ op: 'WITHDRAW_OUTBID', user, now });
          else if (r < 0.84) seq.push({ op: 'DISQUALIFY', user, now });
          else seq.push({ op: 'CLOSE', now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },
];

export const caseMap = new Map(cases.map(c => [c.id, c]));
export const taskIds = cases.map(c => c.id);
