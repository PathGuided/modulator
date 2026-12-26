// Twelve stateful multi-command JavaScript engines for the Executable Collision-Pair Witness study:
// - 9 candidate builds C0 that pass 100% of 1-way single-feature sequences while failing on subtle
//   cross-command t=2 modifier collisions.
// - 3 candidate builds C0 that are 100% oracle-valid controls (testing false-alarm witness regressions).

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
  // 1. bgp-route-flap (buggy C0)
  // ==========================================================================
  {
    id: 'bgp-route-flap',
    fnName: 'stepBgpDampener',
    validControl: false,
    initState: { seq: 0, routes: {} },
    config: { withdrawPenalty: 1000, attrChangePenalty: 500, suppressAt: 2000, reuseAt: 750, maxPenalty: 4000 },
    spec: `Specification for \`stepBgpDampener(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, routes: {} }\`, where each \`routes[prefix]\` has \`{ penalty, suppressed, withdrawn, asPath, advertised }\`.
Config example: \`{ withdrawPenalty: 1000, attrChangePenalty: 500, suppressAt: 2000, reuseAt: 750, maxPenalty: 4000 }\`.

Operations (\`cmd.op\` in \`"ANNOUNCE" | "WITHDRAW" | "DECAY" | "CLEAR_DAMP"\`):

**Route Announcement & Flap Penalties**: \`{ op: "ANNOUNCE", prefix, asPath, graceNoDamp = false }\` creates \`routes[prefix]\` if unseen (\`penalty: 0, suppressed: false, withdrawn: false, asPath, advertised: true\`, replying \`{ advertised: true, penalty: 0, suppressed: false, seq }\`). On an existing \`routes[prefix]\`:
- If \`!route.withdrawn && route.asPath === asPath\` (duplicate identical announcement), no penalty is added.
- If \`!route.withdrawn && route.asPath !== asPath\` (attribute flap), \`graceNoDamp === false\` adds \`cfg.attrChangePenalty\` to \`penalty\` (clamped at \`cfg.maxPenalty\`); \`graceNoDamp === true\` adds \`0\` penalty.
- If \`route.withdrawn === true\` (re-announcement after withdrawal), \`withdrawn\` becomes \`false\` and \`asPath\` updates (the withdrawal penalty was already assessed at withdraw time, so re-announcing adds \`0\` extra penalty).
- Updating \`asPath = cmd.asPath\` and \`withdrawn = false\`: if \`penalty >= cfg.suppressAt\`, \`suppressed\` latches to \`true\` (even when \`graceNoDamp === true\`, an already-suppressed route or one with \`penalty >= cfg.suppressAt\` remains \`suppressed = true\` until decay or admin clear!). \`advertised\` is \`!withdrawn && !suppressed\`, replying \`{ advertised, penalty, suppressed, seq }\`.

**Route Withdrawal**: \`{ op: "WITHDRAW", prefix, graceNoDamp = false }\` returns \`{ advertised: false, penalty: 0, suppressed: false, seq }\` if \`!routes[prefix]\`. If \`routes[prefix]\` exists and \`!route.withdrawn\`: set \`withdrawn = true, advertised = false\`, and unless \`graceNoDamp === true\`, add \`cfg.withdrawPenalty\` to \`penalty\` (clamped at \`cfg.maxPenalty\`), latching \`suppressed = true\` if \`penalty >= cfg.suppressAt\`. (Withdrawing an already-withdrawn route adds \`0\` further penalty.) Reply \`{ advertised: false, penalty: route.penalty, suppressed: route.suppressed, seq }\`.

**Half-Life Decay & Administrative Clear**: \`{ op: "DECAY" }\` updates every entry in \`routes\`: \`penalty = Math.floor(penalty / 2)\`; if \`suppressed === true && penalty < cfg.reuseAt\`, \`suppressed\` clears to \`false\`; \`advertised\` updates to \`!withdrawn && !suppressed\`. Replies \`{ activeCount, seq }\` where \`activeCount\` is the count of routes with \`advertised === true\`. \`{ op: "CLEAR_DAMP", prefix }\` returns \`{ ok: false, code: "UNKNOWN_PREFIX", seq }\` if \`!routes[prefix]\`; otherwise resets \`penalty = 0, suppressed = false\`, sets \`advertised = !route.withdrawn\`, and replies \`{ ok: true, advertised: route.advertised, seq }\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepBgpDampener(state, cmd, cfg) {
  const next = structuredClone(state);
  next.seq += 1;
  const seq = next.seq;

  if (cmd.op === "ANNOUNCE") {
    const { prefix, asPath, graceNoDamp = false } = cmd;
    let r = next.routes[prefix];
    if (!r) {
      r = { penalty: 0, suppressed: false, withdrawn: false, asPath, advertised: true };
      next.routes[prefix] = r;
      return { state: next, reply: { advertised: true, penalty: 0, suppressed: false, seq } };
    }
    if (!r.withdrawn && r.asPath !== asPath && !graceNoDamp) {
      r.penalty = Math.min(cfg.maxPenalty, r.penalty + cfg.attrChangePenalty);
    }
    r.withdrawn = false;
    r.asPath = asPath;
    if (graceNoDamp) {
      r.advertised = true;
    } else {
      if (r.penalty >= cfg.suppressAt) r.suppressed = true;
      r.advertised = !r.suppressed;
    }
    return { state: next, reply: { advertised: r.advertised, penalty: r.penalty, suppressed: r.suppressed, seq } };
  }

  if (cmd.op === "WITHDRAW") {
    const r = next.routes[cmd.prefix];
    if (!r) return { state: next, reply: { advertised: false, penalty: 0, suppressed: false, seq } };
    if (!r.withdrawn) {
      r.withdrawn = true;
      if (!cmd.graceNoDamp) {
        r.penalty = Math.min(cfg.maxPenalty, r.penalty + cfg.withdrawPenalty);
        if (r.penalty >= cfg.suppressAt) r.suppressed = true;
      }
    }
    r.advertised = false;
    return { state: next, reply: { advertised: false, penalty: r.penalty, suppressed: r.suppressed, seq } };
  }

  if (cmd.op === "DECAY") {
    let activeCount = 0;
    for (const r of Object.values(next.routes)) {
      r.penalty = Math.floor(r.penalty / 2);
      if (r.suppressed && r.penalty < cfg.reuseAt) r.suppressed = false;
      r.advertised = !r.withdrawn && !r.suppressed;
      if (r.advertised) activeCount += 1;
    }
    return { state: next, reply: { activeCount, seq } };
  }

  if (cmd.op === "CLEAR_DAMP") {
    const r = next.routes[cmd.prefix];
    if (!r) return { state: next, reply: { ok: false, code: "UNKNOWN_PREFIX", seq } };
    r.penalty = 0;
    r.suppressed = false;
    r.advertised = true;
    return { state: next, reply: { ok: true, advertised: r.advertised, seq } };
  }
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;

      if (cmd.op === 'ANNOUNCE') {
        const { prefix, asPath, graceNoDamp = false } = cmd;
        let r = s.routes[prefix];
        if (!r) {
          r = { penalty: 0, suppressed: false, withdrawn: false, asPath, advertised: true };
          s.routes[prefix] = r;
          return { state: s, reply: { advertised: true, penalty: 0, suppressed: false, seq } };
        }
        if (!r.withdrawn && r.asPath !== asPath && !graceNoDamp) {
          r.penalty = Math.min(cfg.maxPenalty, r.penalty + cfg.attrChangePenalty);
        }
        r.withdrawn = false;
        r.asPath = asPath;
        if (r.penalty >= cfg.suppressAt) r.suppressed = true;
        r.advertised = !r.withdrawn && !r.suppressed;
        return { state: s, reply: { advertised: r.advertised, penalty: r.penalty, suppressed: r.suppressed, seq } };
      }

      if (cmd.op === 'WITHDRAW') {
        const r = s.routes[cmd.prefix];
        if (!r) return { state: s, reply: { advertised: false, penalty: 0, suppressed: false, seq } };
        if (!r.withdrawn) {
          r.withdrawn = true;
          if (!cmd.graceNoDamp) {
            r.penalty = Math.min(cfg.maxPenalty, r.penalty + cfg.withdrawPenalty);
            if (r.penalty >= cfg.suppressAt) r.suppressed = true;
          }
        }
        r.advertised = false;
        return { state: s, reply: { advertised: false, penalty: r.penalty, suppressed: r.suppressed, seq } };
      }

      if (cmd.op === 'DECAY') {
        let activeCount = 0;
        for (const r of Object.values(s.routes)) {
          r.penalty = Math.floor(r.penalty / 2);
          if (r.suppressed && r.penalty < cfg.reuseAt) r.suppressed = false;
          r.advertised = !r.withdrawn && !r.suppressed;
          if (r.advertised) activeCount += 1;
        }
        return { state: s, reply: { activeCount, seq } };
      }

      if (cmd.op === 'CLEAR_DAMP') {
        const r = s.routes[cmd.prefix];
        if (!r) return { state: s, reply: { ok: false, code: 'UNKNOWN_PREFIX', seq } };
        r.penalty = 0;
        r.suppressed = false;
        r.advertised = !r.withdrawn;
        return { state: s, reply: { ok: true, advertised: r.advertised, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'ANNOUNCE', prefix: '10.0.0.0/24', asPath: 'A' }, { op: 'WITHDRAW', prefix: '10.0.0.0/24' }],
        [{ op: 'ANNOUNCE', prefix: '10.0.0.0/24', asPath: 'A' }, { op: 'DECAY' }],
        [{ op: 'ANNOUNCE', prefix: '10.0.0.0/24', asPath: 'A' }, { op: 'CLEAR_DAMP', prefix: '10.0.0.0/24' }],
      ];
      const collisions = [];
      const rng = makeRng(5001);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          const r = rng();
          const prefix = pick(rng, ['10.0.0.0/24', '10.0.1.0/24']);
          if (r < 0.42) seq.push({ op: 'ANNOUNCE', prefix, asPath: pick(rng, ['A', 'B', 'C']), graceNoDamp: rng() < 0.35 });
          else if (r < 0.7) seq.push({ op: 'WITHDRAW', prefix, graceNoDamp: rng() < 0.25 });
          else if (r < 0.86) seq.push({ op: 'DECAY' });
          else seq.push({ op: 'CLEAR_DAMP', prefix });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 2. kafka-consumer-rebalance (buggy C0)
  // ==========================================================================
  {
    id: 'kafka-consumer-rebalance',
    fnName: 'stepGroupCoord',
    validControl: false,
    initState: { seq: 0, phase: 'EMPTY', generation: 0, members: {}, offsets: {} },
    config: { sessionTtl: 10, staticGraceTtl: 30 },
    spec: `Specification for \`stepGroupCoord(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, phase: "EMPTY", generation: 0, members: {}, offsets: {} }\`, where \`phase\` is \`"EMPTY" | "REBALANCING" | "STABLE"\`, and each \`members[memberId]\` has \`{ memberId, staticId, expiresAt, graceUntil }\`.
Config example: \`{ sessionTtl: 10, staticGraceTtl: 30 }\`.

Operations (\`cmd.op\` in \`"JOIN" | "SYNC" | "HEARTBEAT" | "LEAVE" | "COMMIT_OFFSET"\`, every command carries integer \`now >= 0\`):

**Membership & Static Instance Replacement**: \`{ op: "JOIN", memberId, staticId = null, now }\`:
- If \`staticId !== null\` and an existing entry \`old\` in \`members\` already has \`old.staticId === staticId\`:
  - If \`old.memberId === memberId\`, refresh \`old.expiresAt = now + cfg.sessionTtl, old.graceUntil = now + cfg.staticGraceTtl\` without changing \`phase\` or \`generation\` (\`{ ok: true, phase: nextState.phase, generation: nextState.generation, replaced: false, seq }\`).
  - If \`old.memberId !== memberId\` (static container restarted with a new \`memberId\`!), delete \`members[old.memberId]\` (fencing the old \`memberId\` immediately!) and insert \`members[memberId] = { memberId, staticId, expiresAt: now + cfg.sessionTtl, graceUntil: now + cfg.staticGraceTtl }\` WITHOUT triggering \`"REBALANCING"\` if \`phase === "STABLE"\` (if \`phase === "EMPTY"\`, set \`phase = "REBALANCING"\`), replying \`{ ok: true, phase: nextState.phase, generation: nextState.generation, replaced: true, seq }\`.
- Otherwise (dynamic join or unseen \`staticId\`): add/update \`members[memberId] = { memberId, staticId, expiresAt: now + cfg.sessionTtl, graceUntil: staticId ? now + cfg.staticGraceTtl : now + cfg.sessionTtl }\`; if it was a newly added \`memberId\`, transition \`phase = "REBALANCING"\` (refreshing an already-present dynamic \`memberId\` in \`REBALANCING\` keeps \`REBALANCING\`; if already present in \`STABLE\`, re-joining forces \`phase = "REBALANCING"\`), replying \`{ ok: true, phase: nextState.phase, generation: nextState.generation, replaced: false, seq }\`.

**Rebalance Sync & Offset Commits**: \`{ op: "SYNC", now }\` rejects \`{ ok: false, code: "NOT_REBALANCING", seq }\` unless \`phase === "REBALANCING"\` (and \`Object.keys(members).length > 0\`); bumps \`generation += 1\`, sets \`phase = "STABLE"\`, and replies \`{ ok: true, generation: nextState.generation, seq }\`. \`{ op: "COMMIT_OFFSET", memberId, generation, topic, offset, now }\` rejects \`{ ok: false, code: "FENCED", seq }\` unless \`members[memberId]\` exists, \`cmd.generation === nextState.generation\`, and \`(nextState.phase === "STABLE" || nextState.phase === "REBALANCING")\` (active members from the current generation may commit final offsets while \`phase === "REBALANCING"\` before \`SYNC\` bumps \`generation\`). Next, if \`now >= members[memberId].expiresAt\` (a \`staticId\` member currently disconnected in offline static grace), reject \`{ ok: false, code: "SESSION_OFFLINE", seq }\` until it re-\`JOIN\`s. Accepted commit sets \`offsets[topic] = offset\` and replies \`{ ok: true, seq }\`.

**Heartbeats, Voluntary Leave & Lazy Timeout**: Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`). Before evaluating \`cmd.op\`, purge expired members: a dynamic member (\`staticId === null\`) is deleted once \`now >= member.expiresAt\`, whereas a static member (\`staticId !== null\`) stays registered during \`expiresAt <= now < graceUntil\` and is deleted once \`now >= member.graceUntil\`. If ≥1 member was deleted by lazy purge, set \`phase = Object.keys(members).length === 0 ? "EMPTY" : "REBALANCING"\`. \`{ op: "HEARTBEAT", memberId, generation, now }\` rejects \`"FENCED"\` if \`!members[memberId] || generation !== state.generation\`, rejects \`"SESSION_OFFLINE"\` if \`now >= member.expiresAt\` (static member in offline grace must \`JOIN\`, not \`HEARTBEAT\`), and otherwise extends \`expiresAt = now + cfg.sessionTtl\` (and \`graceUntil = now + cfg.staticGraceTtl\` if \`staticId\`), replying \`{ ok: true, rebalanceNeeded: phase === "REBALANCING", seq }\`. \`{ op: "LEAVE", memberId, now }\` rejects \`"UNKNOWN_MEMBER"\` if \`!members[memberId]\`; explicit \`LEAVE\` **immediately** deletes \`members[memberId]\` (even for \`staticId !== null\`—explicit leave waives \`staticGraceTtl\`!) and sets \`phase = Object.keys(members).length === 0 ? "EMPTY" : "REBALANCING"\`, replying \`{ ok: true, phase: nextState.phase, seq }\`.`,
    candidateCode: `function stepGroupCoord(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const seq = s.seq;
  const now = cmd.now;

  let evicted = false;
  for (const [id, m] of Object.entries(s.members)) {
    const limit = m.staticId !== null ? m.graceUntil : m.expiresAt;
    if (now >= limit) {
      delete s.members[id];
      evicted = true;
    }
  }
  if (evicted) {
    s.phase = Object.keys(s.members).length === 0 ? "EMPTY" : "REBALANCING";
  }

  if (cmd.op === "JOIN") {
    const { memberId, staticId = null } = cmd;
    if (staticId !== null) {
      const existing = Object.values(s.members).find(m => m.staticId === staticId);
      if (existing) {
        if (existing.memberId === memberId) {
          existing.expiresAt = now + cfg.sessionTtl;
          existing.graceUntil = now + cfg.staticGraceTtl;
          return { state: s, reply: { ok: true, phase: s.phase, generation: s.generation, replaced: false, seq } };
        }
        s.members[memberId] = { memberId, staticId, expiresAt: now + cfg.sessionTtl, graceUntil: now + cfg.staticGraceTtl };
        if (s.phase === "EMPTY") s.phase = "REBALANCING";
        return { state: s, reply: { ok: true, phase: s.phase, generation: s.generation, replaced: true, seq } };
      }
    }
    s.members[memberId] = {
      memberId,
      staticId,
      expiresAt: now + cfg.sessionTtl,
      graceUntil: staticId !== null ? now + cfg.staticGraceTtl : now + cfg.sessionTtl,
    };
    s.phase = "REBALANCING";
    return { state: s, reply: { ok: true, phase: s.phase, generation: s.generation, replaced: false, seq } };
  }

  if (cmd.op === "SYNC") {
    if (s.phase !== "REBALANCING" || Object.keys(s.members).length === 0) {
      return { state: s, reply: { ok: false, code: "NOT_REBALANCING", seq } };
    }
    s.generation += 1;
    s.phase = "STABLE";
    return { state: s, reply: { ok: true, generation: s.generation, seq } };
  }

  if (cmd.op === "COMMIT_OFFSET") {
    const m = s.members[cmd.memberId];
    if (!m || cmd.generation !== s.generation || (s.phase !== "STABLE" && s.phase !== "REBALANCING")) {
      return { state: s, reply: { ok: false, code: "FENCED", seq } };
    }
    s.offsets[cmd.topic] = cmd.offset;
    return { state: s, reply: { ok: true, seq } };
  }

  if (cmd.op === "HEARTBEAT") {
    const m = s.members[cmd.memberId];
    if (!m || cmd.generation !== s.generation) {
      return { state: s, reply: { ok: false, code: "FENCED", seq } };
    }
    if (now >= m.expiresAt) {
      return { state: s, reply: { ok: false, code: "SESSION_OFFLINE", seq } };
    }
    m.expiresAt = now + cfg.sessionTtl;
    if (m.staticId !== null) m.graceUntil = now + cfg.staticGraceTtl;
    return { state: s, reply: { ok: true, rebalanceNeeded: s.phase === "REBALANCING", seq } };
  }

  if (cmd.op === "LEAVE") {
    const m = s.members[cmd.memberId];
    if (!m) return { state: s, reply: { ok: false, code: "UNKNOWN_MEMBER", seq } };
    delete s.members[cmd.memberId];
    s.phase = Object.keys(s.members).length === 0 ? "EMPTY" : "REBALANCING";
    return { state: s, reply: { ok: true, phase: s.phase, seq } };
  }
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = cmd.now;

      let evicted = false;
      for (const [id, m] of Object.entries(s.members)) {
        const limit = m.staticId !== null ? m.graceUntil : m.expiresAt;
        if (now >= limit) {
          delete s.members[id];
          evicted = true;
        }
      }
      if (evicted) {
        s.phase = Object.keys(s.members).length === 0 ? 'EMPTY' : 'REBALANCING';
      }

      if (cmd.op === 'JOIN') {
        const { memberId, staticId = null } = cmd;
        if (staticId !== null) {
          const existing = Object.values(s.members).find(m => m.staticId === staticId);
          if (existing) {
            if (existing.memberId === memberId) {
              existing.expiresAt = now + cfg.sessionTtl;
              existing.graceUntil = now + cfg.staticGraceTtl;
              return { state: s, reply: { ok: true, phase: s.phase, generation: s.generation, replaced: false, seq } };
            }
            delete s.members[existing.memberId];
            s.members[memberId] = {
              memberId,
              staticId,
              expiresAt: now + cfg.sessionTtl,
              graceUntil: now + cfg.staticGraceTtl,
            };
            if (s.phase === 'EMPTY') s.phase = 'REBALANCING';
            return { state: s, reply: { ok: true, phase: s.phase, generation: s.generation, replaced: true, seq } };
          }
        }
        s.members[memberId] = {
          memberId,
          staticId,
          expiresAt: now + cfg.sessionTtl,
          graceUntil: staticId !== null ? now + cfg.staticGraceTtl : now + cfg.sessionTtl,
        };
        s.phase = 'REBALANCING';
        return { state: s, reply: { ok: true, phase: s.phase, generation: s.generation, replaced: false, seq } };
      }

      if (cmd.op === 'SYNC') {
        if (s.phase !== 'REBALANCING' || Object.keys(s.members).length === 0) {
          return { state: s, reply: { ok: false, code: 'NOT_REBALANCING', seq } };
        }
        s.generation += 1;
        s.phase = 'STABLE';
        return { state: s, reply: { ok: true, generation: s.generation, seq } };
      }

      if (cmd.op === 'COMMIT_OFFSET') {
        const m = s.members[cmd.memberId];
        if (!m || cmd.generation !== s.generation || (s.phase !== 'STABLE' && s.phase !== 'REBALANCING')) {
          return { state: s, reply: { ok: false, code: 'FENCED', seq } };
        }
        if (now >= m.expiresAt) {
          return { state: s, reply: { ok: false, code: 'SESSION_OFFLINE', seq } };
        }
        s.offsets[cmd.topic] = cmd.offset;
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'HEARTBEAT') {
        const m = s.members[cmd.memberId];
        if (!m || cmd.generation !== s.generation) {
          return { state: s, reply: { ok: false, code: 'FENCED', seq } };
        }
        if (now >= m.expiresAt) {
          return { state: s, reply: { ok: false, code: 'SESSION_OFFLINE', seq } };
        }
        m.expiresAt = now + cfg.sessionTtl;
        if (m.staticId !== null) m.graceUntil = now + cfg.staticGraceTtl;
        return { state: s, reply: { ok: true, rebalanceNeeded: s.phase === 'REBALANCING', seq } };
      }

      if (cmd.op === 'LEAVE') {
        const m = s.members[cmd.memberId];
        if (!m) return { state: s, reply: { ok: false, code: 'UNKNOWN_MEMBER', seq } };
        delete s.members[cmd.memberId];
        s.phase = Object.keys(s.members).length === 0 ? 'EMPTY' : 'REBALANCING';
        return { state: s, reply: { ok: true, phase: s.phase, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'JOIN', memberId: 'm1', now: 0 }, { op: 'SYNC', now: 1 }, { op: 'HEARTBEAT', memberId: 'm1', generation: 1, now: 5 }, { op: 'COMMIT_OFFSET', memberId: 'm1', generation: 1, topic: 't1', offset: 42, now: 6 }],
        [{ op: 'JOIN', memberId: 'm1', now: 0 }, { op: 'LEAVE', memberId: 'm1', now: 2 }],
      ];
      const collisions = [];
      const rng = makeRng(5002);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [3, 8, 14]);
          const r = rng();
          const memberId = pick(rng, ['m1', 'm2', 'm3']);
          if (r < 0.34) seq.push({ op: 'JOIN', memberId, staticId: rng() < 0.55 ? pick(rng, ['s1', 's2']) : null, now });
          else if (r < 0.5) seq.push({ op: 'SYNC', now });
          else if (r < 0.68) seq.push({ op: 'HEARTBEAT', memberId, generation: pick(rng, [0, 1, 2]), now });
          else if (r < 0.86) seq.push({ op: 'COMMIT_OFFSET', memberId, generation: pick(rng, [0, 1, 2]), topic: 't1', offset: j * 10, now });
          else seq.push({ op: 'LEAVE', memberId, now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 3. oauth-refresh-family (buggy C0)
  // ==========================================================================
  {
    id: 'oauth-refresh-family',
    fnName: 'stepTokenFamily',
    validControl: false,
    initState: { seq: 0, compromised: false, revoked: false, dpopJkt: null, activeToken: null, currentScopes: [], expiresAt: 0, prevToken: null, prevScopes: [], graceUntil: 0, nextId: 0 },
    config: { tokenTtl: 60, retryGrace: 10 },
    spec: `Specification for \`stepTokenFamily(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, compromised: false, revoked: false, dpopJkt: null, activeToken: null, currentScopes: [], expiresAt: 0, prevToken: null, prevScopes: [], graceUntil: 0, nextId: 0 }\`.
Config example: \`{ tokenTtl: 60, retryGrace: 10 }\`.

Operations (\`cmd.op\` in \`"ISSUE" | "ROTATE" | "INTROSPECT" | "REVOKE"\`, every command carries integer \`now >= 0\`):

**Initial Issue & Introspection**: \`{ op: "ISSUE", dpopJkt, scopes, now }\` rejects \`{ ok: false, code: "ALREADY_ISSUED", seq }\` if \`activeToken !== null || compromised || revoked\`; otherwise increments \`nextId += 1\`, sets \`activeToken = "rt_" + nextId, dpopJkt, currentScopes = [...scopes].sort(), expiresAt = now + cfg.tokenTtl\`, and replies \`{ ok: true, token: nextState.activeToken, scopes: nextState.currentScopes, seq }\`. \`{ op: "INTROSPECT", token, now }\` returns \`{ active: true, scopes: state.currentScopes, seq }\` iff \`!compromised && !revoked && token === state.activeToken && now < state.expiresAt\`; otherwise \`{ active: false, scopes: [], seq }\`.

**Rotating Refresh, Network-Retry Grace & Down-Scoping**: \`{ op: "ROTATE", token, dpopJkt, reqScopes = null, now }\`:
- Reject \`"FAMILY_TERMINATED"\` if \`compromised || revoked || activeToken === null\`.
- **DPoP Proof-of-Possession Binding**: \`cmd.dpopJkt\` MUST equal \`state.dpopJkt\` on every \`ROTATE\` (including network-retry grace replays!); a mismatched \`dpopJkt\` rejects \`{ ok: false, code: "DPOP_MISMATCH", seq }\` without rotating or revealing cached retry tokens.
- **Reuse Detection vs Network-Retry Grace**:
  - If \`token === state.prevToken\`: if \`now < state.graceUntil && now < state.expiresAt\`, network-retry grace replays the already-minted \`activeToken\` PROVIDED \`reqScopes === null\` or \`[...reqScopes].sort()\` equals \`state.currentScopes\` (if \`reqScopes\` differs from the already-minted \`currentScopes\`, reject \`"GRACE_SCOPE_MISMATCH"\`), returning \`{ ok: true, token: state.activeToken, scopes: state.currentScopes, replayed: true, seq }\` with no state change. If \`token === state.prevToken\` at \`now >= state.graceUntil\` (or \`token !== state.activeToken && token !== state.prevToken\`, e.g. an even older ancestor \`"rt_..."\`!), replay theft is detected: immediately nuke the family by setting \`compromised = true, activeToken = null, prevToken = null, currentScopes = []\` and return \`{ ok: false, code: "REUSE_COMPROMISED", seq }\`!
  - If \`token === state.activeToken\`: if \`now >= state.expiresAt\`, reject \`"TOKEN_EXPIRED"\`. Check monotonic scope attenuation: \`targetScopes = reqScopes === null ? state.currentScopes : [...new Set(reqScopes)].sort()\`; every scope in \`targetScopes\` MUST exist in \`state.currentScopes\` (down-scoping is irreversible across subsequent rotations; requesting a scope not in \`state.currentScopes\` rejects \`"SCOPE_ESCALATION"\`!). Otherwise rotate: set \`prevToken = state.activeToken, prevScopes = state.currentScopes, graceUntil = now + cfg.retryGrace\`, increment \`nextId += 1\`, set \`activeToken = "rt_" + nextId, currentScopes = targetScopes, expiresAt = now + cfg.tokenTtl\`, and reply \`{ ok: true, token: nextState.activeToken, scopes: targetScopes, replayed: false, seq }\`.

**Explicit Revocation & Sequence**: \`{ op: "REVOKE", now }\` sets \`revoked = true, activeToken = null, prevToken = null, currentScopes = []\` and replies \`{ ok: true, seq }\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepTokenFamily(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const seq = s.seq;
  const now = cmd.now;

  if (cmd.op === "ISSUE") {
    if (s.activeToken !== null || s.compromised || s.revoked) {
      return { state: s, reply: { ok: false, code: "ALREADY_ISSUED", seq } };
    }
    s.nextId += 1;
    s.activeToken = "rt_" + s.nextId;
    s.dpopJkt = cmd.dpopJkt;
    s.currentScopes = [...cmd.scopes].sort();
    s.expiresAt = now + cfg.tokenTtl;
    return { state: s, reply: { ok: true, token: s.activeToken, scopes: s.currentScopes, seq } };
  }

  if (cmd.op === "INTROSPECT") {
    const ok = !s.compromised && !s.revoked && cmd.token === s.activeToken && now < s.expiresAt;
    return { state: s, reply: { active: ok, scopes: ok ? s.currentScopes : [], seq } };
  }

  if (cmd.op === "REVOKE") {
    s.revoked = true;
    s.activeToken = null;
    s.prevToken = null;
    s.currentScopes = [];
    return { state: s, reply: { ok: true, seq } };
  }

  if (cmd.op === "ROTATE") {
    if (s.compromised || s.revoked || s.activeToken === null) {
      return { state: s, reply: { ok: false, code: "FAMILY_TERMINATED", seq } };
    }
    if (cmd.token === s.prevToken && now < s.graceUntil && now < s.expiresAt) {
      return { state: s, reply: { ok: true, token: s.activeToken, scopes: s.currentScopes, replayed: true, seq } };
    }
    if (cmd.dpopJkt !== s.dpopJkt) {
      return { state: s, reply: { ok: false, code: "DPOP_MISMATCH", seq } };
    }
    if (cmd.token !== s.activeToken) {
      s.compromised = true;
      s.activeToken = null;
      s.prevToken = null;
      s.currentScopes = [];
      return { state: s, reply: { ok: false, code: "REUSE_COMPROMISED", seq } };
    }
    if (now >= s.expiresAt) {
      return { state: s, reply: { ok: false, code: "TOKEN_EXPIRED", seq } };
    }
    const targetScopes = cmd.reqScopes === null || cmd.reqScopes === undefined
      ? s.currentScopes
      : [...new Set(cmd.reqScopes)].sort();
    if (!targetScopes.every(sc => s.currentScopes.includes(sc))) {
      return { state: s, reply: { ok: false, code: "SCOPE_ESCALATION", seq } };
    }
    s.prevToken = s.activeToken;
    s.prevScopes = s.currentScopes;
    s.graceUntil = now + cfg.retryGrace;
    s.nextId += 1;
    s.activeToken = "rt_" + s.nextId;
    s.currentScopes = targetScopes;
    s.expiresAt = now + cfg.tokenTtl;
    return { state: s, reply: { ok: true, token: s.activeToken, scopes: targetScopes, replayed: false, seq } };
  }
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = cmd.now;

      if (cmd.op === 'ISSUE') {
        if (s.activeToken !== null || s.compromised || s.revoked) {
          return { state: s, reply: { ok: false, code: 'ALREADY_ISSUED', seq } };
        }
        s.nextId += 1;
        s.activeToken = 'rt_' + s.nextId;
        s.dpopJkt = cmd.dpopJkt;
        s.currentScopes = [...cmd.scopes].sort();
        s.expiresAt = now + cfg.tokenTtl;
        return { state: s, reply: { ok: true, token: s.activeToken, scopes: s.currentScopes, seq } };
      }

      if (cmd.op === 'INTROSPECT') {
        const ok = !s.compromised && !s.revoked && cmd.token === s.activeToken && now < s.expiresAt;
        return { state: s, reply: { active: ok, scopes: ok ? s.currentScopes : [], seq } };
      }

      if (cmd.op === 'REVOKE') {
        s.revoked = true;
        s.activeToken = null;
        s.prevToken = null;
        s.currentScopes = [];
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'ROTATE') {
        if (s.compromised || s.revoked || s.activeToken === null) {
          return { state: s, reply: { ok: false, code: 'FAMILY_TERMINATED', seq } };
        }
        if (cmd.dpopJkt !== s.dpopJkt) {
          return { state: s, reply: { ok: false, code: 'DPOP_MISMATCH', seq } };
        }
        if (cmd.token === s.prevToken) {
          if (now < s.graceUntil && now < s.expiresAt) {
            if (cmd.reqScopes !== null && cmd.reqScopes !== undefined) {
              const reqSorted = [...new Set(cmd.reqScopes)].sort();
              if (JSON.stringify(reqSorted) !== JSON.stringify(s.currentScopes)) {
                return { state: s, reply: { ok: false, code: 'GRACE_SCOPE_MISMATCH', seq } };
              }
            }
            return { state: s, reply: { ok: true, token: s.activeToken, scopes: s.currentScopes, replayed: true, seq } };
          }
          s.compromised = true;
          s.activeToken = null;
          s.prevToken = null;
          s.currentScopes = [];
          return { state: s, reply: { ok: false, code: 'REUSE_COMPROMISED', seq } };
        }
        if (cmd.token !== s.activeToken) {
          s.compromised = true;
          s.activeToken = null;
          s.prevToken = null;
          s.currentScopes = [];
          return { state: s, reply: { ok: false, code: 'REUSE_COMPROMISED', seq } };
        }
        if (now >= s.expiresAt) {
          return { state: s, reply: { ok: false, code: 'TOKEN_EXPIRED', seq } };
        }
        const targetScopes =
          cmd.reqScopes === null || cmd.reqScopes === undefined
            ? s.currentScopes
            : [...new Set(cmd.reqScopes)].sort();
        if (!targetScopes.every(sc => s.currentScopes.includes(sc))) {
          return { state: s, reply: { ok: false, code: 'SCOPE_ESCALATION', seq } };
        }
        s.prevToken = s.activeToken;
        s.prevScopes = s.currentScopes;
        s.graceUntil = now + cfg.retryGrace;
        s.nextId += 1;
        s.activeToken = 'rt_' + s.nextId;
        s.currentScopes = targetScopes;
        s.expiresAt = now + cfg.tokenTtl;
        return { state: s, reply: { ok: true, token: s.activeToken, scopes: targetScopes, replayed: false, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'ISSUE', dpopJkt: 'k1', scopes: ['read', 'write'], now: 0 }, { op: 'ROTATE', token: 'rt_1', dpopJkt: 'k1', reqScopes: ['read'], now: 5 }, { op: 'INTROSPECT', token: 'rt_2', now: 6 }],
        [{ op: 'ISSUE', dpopJkt: 'k1', scopes: ['read'], now: 0 }, { op: 'REVOKE', now: 10 }],
      ];
      const collisions = [];
      const rng = makeRng(5003);
      for (let i = 0; i < 140; i++) {
        const seq = [{ op: 'ISSUE', dpopJkt: 'k1', scopes: ['read', 'write'], now: 0 }];
        let now = 0;
        for (let j = 0; j < 6; j++) {
          now += pick(rng, [3, 8, 25]);
          const r = rng();
          if (r < 0.65) {
            seq.push({
              op: 'ROTATE',
              token: pick(rng, ['rt_1', 'rt_2', 'rt_3']),
              dpopJkt: rng() < 0.75 ? 'k1' : 'k_attacker',
              reqScopes: pick(rng, [null, ['read'], ['read', 'write'], ['admin']]),
              now,
            });
          } else if (r < 0.88) {
            seq.push({ op: 'INTROSPECT', token: pick(rng, ['rt_1', 'rt_2']), now });
          } else {
            seq.push({ op: 'REVOKE', now });
          }
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 4. kubernetes-hpa-cooldown (buggy C0)
  // ==========================================================================
  {
    id: 'kubernetes-hpa-cooldown',
    fnName: 'stepAutoscaler',
    validControl: false,
    initState: { seq: 0, replicas: 4, lastScaleUpAt: null, lastScaleDownAt: null, pinMin: null, pinMax: null },
    config: { minReplicas: 2, maxReplicas: 16, targetCpu: 50, upCooldown: 15, downCooldown: 60 },
    spec: `Specification for \`stepAutoscaler(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, replicas: 4, lastScaleUpAt: null, lastScaleDownAt: null, pinMin: null, pinMax: null }\`.
Config example: \`{ minReplicas: 2, maxReplicas: 16, targetCpu: 50, upCooldown: 15, downCooldown: 60 }\`.

Operations (\`cmd.op\` in \`"EVAL" | "SET_PIN" | "CLEAR_PIN"\`, every command carries integer \`now >= 0\`):

**Effective Bounds & Maintenance Pinning**: \`{ op: "SET_PIN", min, max, now }\` rejects \`{ ok: false, code: "INVALID_PIN", seq }\` if \`min > max || min < cfg.minReplicas || max > cfg.maxReplicas\`; otherwise sets \`pinMin = min, pinMax = max\`, immediately clamps \`replicas = Math.max(min, Math.min(max, state.replicas))\` (if this clamp increases \`replicas\`, update \`lastScaleUpAt = now\`; if it decreases \`replicas\`, update \`lastScaleDownAt = now\`), and replies \`{ ok: true, replicas: nextState.replicas, seq }\`. \`{ op: "CLEAR_PIN", now }\` sets \`pinMin = null, pinMax = null\` and replies \`{ ok: true, replicas: state.replicas, seq }\`. At any moment, effective bounds are \`effMin = state.pinMin ?? cfg.minReplicas\` and \`effMax = state.pinMax ?? cfg.maxReplicas\`; **no scaling mode (including panic scale-up) may ever place \`replicas\` outside \`[effMin, effMax]\`**.

**Ready-Pod Metric Scaling, Cooldowns & Panic Bypass (\`"EVAL"\`)**: \`{ op: "EVAL", readyCpuList, unreadyCount = 0, now }\` (\`readyCpuList\` is array of CPU numbers for currently ready pods):
- If \`readyCpuList.length === 0\`: telemetry is unavailable so hold \`replicas = Math.max(effMin, Math.min(effMax, state.replicas))\` and reply \`{ action: "NO_METRICS_HOLD", replicas: nextState.replicas, seq }\`.
- Let \`totalReadyCpu = readyCpuList.reduce((a, b) => a + b, 0)\`. Raw desired count from ready pods is \`rawDesired = Math.ceil(totalReadyCpu / cfg.targetCpu)\`.
  - **Unready-Pod Conservative Scale-Down Rule**: To prevent premature scale-down during rollouts, scale-down treats every unready pod as consuming \`100%\` of \`cfg.targetCpu\`: \`safeDownDesired = Math.ceil((totalReadyCpu + unreadyCount * cfg.targetCpu) / cfg.targetCpu)\`, so scale-down only reduces toward \`safeDownDesired\`. For scale-up (\`rawDesired > state.replicas\`), ignore \`unreadyCount\` and use \`rawDesired\` directly (capped per step at \`state.replicas * 2\`).
- **Panic Mode & Stabilization Cooldowns**:
  - \`meanReadyCpu = totalReadyCpu / readyCpuList.length\`. Panic mode activates iff \`meanReadyCpu >= cfg.targetCpu * 2\`.
  - If \`rawDesired > state.replicas\`: target is \`clamped = Math.max(effMin, Math.min(effMax, Math.min(rawDesired, state.replicas * 2)))\`. If \`clamped > state.replicas\`: when \`!panic && state.lastScaleUpAt !== null && now < state.lastScaleUpAt + cfg.upCooldown\`, hold \`state.replicas\` (\`action: "UP_COOLDOWN"\`); otherwise set \`replicas = clamped, lastScaleUpAt = now\` (\`action: panic ? "PANIC_SCALE_UP" : "SCALE_UP"\`). If \`clamped === state.replicas\` (pinned at \`effMax\`), return \`action: "PIN_CAPPED"\`.
  - Else if \`safeDownDesired < state.replicas\`: target is \`clamped = Math.max(effMin, Math.min(effMax, safeDownDesired))\`. If \`clamped < state.replicas\`: if \`(state.lastScaleUpAt !== null && now < state.lastScaleUpAt + cfg.downCooldown) || (state.lastScaleDownAt !== null && now < state.lastScaleDownAt + cfg.downCooldown)\`, hold \`state.replicas\` (\`action: "DOWN_COOLDOWN"\`); otherwise set \`replicas = clamped, lastScaleDownAt = now\` (\`action: "SCALE_DOWN"\`). If \`clamped === state.replicas\`, return \`action: "STEADY"\`.
  - Otherwise keep \`replicas = Math.max(effMin, Math.min(effMax, state.replicas))\` and return \`action: "STEADY"\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepAutoscaler(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const seq = s.seq;
  const now = cmd.now;

  if (cmd.op === "SET_PIN") {
    if (cmd.min > cmd.max || cmd.min < cfg.minReplicas || cmd.max > cfg.maxReplicas) {
      return { state: s, reply: { ok: false, code: "INVALID_PIN", seq } };
    }
    s.pinMin = cmd.min;
    s.pinMax = cmd.max;
    const clamped = Math.max(cmd.min, Math.min(cmd.max, s.replicas));
    if (clamped > s.replicas) s.lastScaleUpAt = now;
    if (clamped < s.replicas) s.lastScaleDownAt = now;
    s.replicas = clamped;
    return { state: s, reply: { ok: true, replicas: s.replicas, seq } };
  }

  if (cmd.op === "CLEAR_PIN") {
    s.pinMin = null;
    s.pinMax = null;
    return { state: s, reply: { ok: true, replicas: s.replicas, seq } };
  }

  if (cmd.op === "EVAL") {
    const effMin = s.pinMin ?? cfg.minReplicas;
    const effMax = s.pinMax ?? cfg.maxReplicas;
    const list = cmd.readyCpuList;
    const unready = cmd.unreadyCount ?? 0;

    if (list.length === 0) {
      s.replicas = Math.max(effMin, Math.min(effMax, s.replicas));
      return { state: s, reply: { action: "NO_METRICS_HOLD", replicas: s.replicas, seq } };
    }

    const total = list.reduce((a, b) => a + b, 0);
    const mean = total / list.length;
    const panic = mean >= cfg.targetCpu * 2;
    const rawDesired = Math.ceil(total / cfg.targetCpu);

    if (rawDesired > s.replicas) {
      const boundMax = panic ? cfg.maxReplicas : effMax;
      const clamped = Math.max(effMin, Math.min(boundMax, Math.min(rawDesired, s.replicas * 2)));
      if (clamped === s.replicas) {
        return { state: s, reply: { action: "PIN_CAPPED", replicas: s.replicas, seq } };
      }
      if (!panic && s.lastScaleUpAt !== null && now < s.lastScaleUpAt + cfg.upCooldown) {
        return { state: s, reply: { action: "UP_COOLDOWN", replicas: s.replicas, seq } };
      }
      s.replicas = clamped;
      s.lastScaleUpAt = now;
      return { state: s, reply: { action: panic ? "PANIC_SCALE_UP" : "SCALE_UP", replicas: s.replicas, seq } };
    }

    const safeDown = Math.ceil(total / cfg.targetCpu);
    if (safeDown < s.replicas) {
      const clamped = Math.max(effMin, Math.min(effMax, safeDown));
      if (clamped < s.replicas) {
        const upBlock = s.lastScaleUpAt !== null && now < s.lastScaleUpAt + cfg.downCooldown;
        const downBlock = s.lastScaleDownAt !== null && now < s.lastScaleDownAt + cfg.downCooldown;
        if (upBlock || downBlock) {
          return { state: s, reply: { action: "DOWN_COOLDOWN", replicas: s.replicas, seq } };
        }
        s.replicas = clamped;
        s.lastScaleDownAt = now;
        return { state: s, reply: { action: "SCALE_DOWN", replicas: s.replicas, seq } };
      }
    }

    s.replicas = Math.max(effMin, Math.min(effMax, s.replicas));
    return { state: s, reply: { action: "STEADY", replicas: s.replicas, seq } };
  }
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = cmd.now;

      if (cmd.op === 'SET_PIN') {
        if (cmd.min > cmd.max || cmd.min < cfg.minReplicas || cmd.max > cfg.maxReplicas) {
          return { state: s, reply: { ok: false, code: 'INVALID_PIN', seq } };
        }
        s.pinMin = cmd.min;
        s.pinMax = cmd.max;
        const clamped = Math.max(cmd.min, Math.min(cmd.max, s.replicas));
        if (clamped > s.replicas) s.lastScaleUpAt = now;
        if (clamped < s.replicas) s.lastScaleDownAt = now;
        s.replicas = clamped;
        return { state: s, reply: { ok: true, replicas: s.replicas, seq } };
      }

      if (cmd.op === 'CLEAR_PIN') {
        s.pinMin = null;
        s.pinMax = null;
        return { state: s, reply: { ok: true, replicas: s.replicas, seq } };
      }

      if (cmd.op === 'EVAL') {
        const effMin = s.pinMin ?? cfg.minReplicas;
        const effMax = s.pinMax ?? cfg.maxReplicas;
        const list = cmd.readyCpuList;
        const unready = cmd.unreadyCount ?? 0;

        if (list.length === 0) {
          s.replicas = Math.max(effMin, Math.min(effMax, s.replicas));
          return { state: s, reply: { action: 'NO_METRICS_HOLD', replicas: s.replicas, seq } };
        }

        const total = list.reduce((a, b) => a + b, 0);
        const mean = total / list.length;
        const panic = mean >= cfg.targetCpu * 2;
        const rawDesired = Math.ceil(total / cfg.targetCpu);
        const safeDownDesired = Math.ceil((total + unready * cfg.targetCpu) / cfg.targetCpu);

        if (rawDesired > s.replicas) {
          const clamped = Math.max(effMin, Math.min(effMax, Math.min(rawDesired, s.replicas * 2)));
          if (clamped > s.replicas) {
            if (!panic && s.lastScaleUpAt !== null && now < s.lastScaleUpAt + cfg.upCooldown) {
              return { state: s, reply: { action: 'UP_COOLDOWN', replicas: s.replicas, seq } };
            }
            s.replicas = clamped;
            s.lastScaleUpAt = now;
            return { state: s, reply: { action: panic ? 'PANIC_SCALE_UP' : 'SCALE_UP', replicas: s.replicas, seq } };
          }
          return { state: s, reply: { action: 'PIN_CAPPED', replicas: s.replicas, seq } };
        }

        if (safeDownDesired < s.replicas) {
          const clamped = Math.max(effMin, Math.min(effMax, safeDownDesired));
          if (clamped < s.replicas) {
            const upBlock = s.lastScaleUpAt !== null && now < s.lastScaleUpAt + cfg.downCooldown;
            const downBlock = s.lastScaleDownAt !== null && now < s.lastScaleDownAt + cfg.downCooldown;
            if (upBlock || downBlock) {
              return { state: s, reply: { action: 'DOWN_COOLDOWN', replicas: s.replicas, seq } };
            }
            s.replicas = clamped;
            s.lastScaleDownAt = now;
            return { state: s, reply: { action: 'SCALE_DOWN', replicas: s.replicas, seq } };
          }
          return { state: s, reply: { action: 'STEADY', replicas: s.replicas, seq } };
        }

        s.replicas = Math.max(effMin, Math.min(effMax, s.replicas));
        return { state: s, reply: { action: 'STEADY', replicas: s.replicas, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'EVAL', readyCpuList: [80, 80, 80, 80], now: 10 }],
        [{ op: 'EVAL', readyCpuList: [10, 10, 10, 10], now: 100 }],
        [{ op: 'SET_PIN', min: 3, max: 6, now: 5 }, { op: 'CLEAR_PIN', now: 10 }],
      ];
      const collisions = [];
      const rng = makeRng(5004);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 6; j++) {
          now += pick(rng, [5, 20, 70]);
          const r = rng();
          if (r < 0.65) {
            const len = pick(rng, [0, 2, 4]);
            const cpu = pick(rng, [15, 50, 85, 130]);
            seq.push({ op: 'EVAL', readyCpuList: Array(len).fill(cpu), unreadyCount: pick(rng, [0, 2]), now });
          } else if (r < 0.85) {
            seq.push({ op: 'SET_PIN', min: pick(rng, [2, 4]), max: pick(rng, [5, 8]), now });
          } else {
            seq.push({ op: 'CLEAR_PIN', now });
          }
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 5. postgres-mvcc-vacuum (buggy C0)
  // ==========================================================================
  {
    id: 'postgres-mvcc-vacuum',
    fnName: 'stepMvccPage',
    validControl: false,
    initState: { seq: 0, nextXid: 1, txStatus: {}, subParent: {}, tuples: [] },
    config: {},
    spec: `Specification for \`stepMvccPage(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, nextXid: 1, txStatus: {}, subParent: {}, tuples: [] }\`
- \`txStatus[xid]\` is \`"IN_PROGRESS" | "COMMITTED" | "ABORTED"\`.
- \`subParent[subXid]\` maps a subtransaction XID to its top-level parent \`xid\`.
- Each item in \`tuples\` has \`{ id, val, xmin, xmax }\` (\`xmax\` is \`null\` or integer XID).

Operations (\`cmd.op\` in \`"BEGIN" | "BEGIN_SUB" | "INSERT" | "DELETE" | "ROLLBACK_SUB" | "COMMIT" | "ABORT" | "READ_SNAP" | "VACUUM"\`):

**Transactions & Savepoint Subtransactions**: \`{ op: "BEGIN" }\` allocates \`xid = nextXid++\`, sets \`txStatus[xid] = "IN_PROGRESS"\`, and replies \`{ ok: true, xid, seq }\`. \`{ op: "BEGIN_SUB", parentXid }\` requires \`txStatus[parentXid] === "IN_PROGRESS" && !subParent[parentXid]\` (else \`{ ok: false, code: "BAD_PARENT", seq }\`), allocates \`subXid = nextXid++\`, sets \`txStatus[subXid] = "IN_PROGRESS", subParent[subXid] = parentXid\`, and replies \`{ ok: true, subXid, seq }\`. \`{ op: "ROLLBACK_SUB", subXid }\` requires \`subParent[subXid] && txStatus[subXid] === "IN_PROGRESS"\` (else \`"NOT_ACTIVE_SUB"\`), sets \`txStatus[subXid] = "ABORTED"\`, and immediately clears \`xmax = null\` on any tuple where \`tuple.xmax === subXid\` so subsequent sibling/parent operations can modify the tuple (\`{ ok: true, seq }\`). \`{ op: "COMMIT", xid }\` and \`{ op: "ABORT", xid }\` apply to top-level transactions (\`!subParent[xid] && txStatus[xid] === "IN_PROGRESS"\`, else \`"NOT_ACTIVE_TX"\`): \`COMMIT\` sets \`txStatus[xid] = "COMMITTED"\` AND promotes every still-\`"IN_PROGRESS"\` child \`subXid\` of \`xid\` to \`"COMMITTED"\` (already-\`"ABORTED"\` subtransactions remain \`"ABORTED"\`!); \`ABORT\` sets \`txStatus[xid] = "ABORTED"\` and sets all child \`subXid\`s of \`xid\` to \`"ABORTED"\`, clearing \`tuple.xmax = null\` on any tuple locked by \`xid\` or its children. Replies \`{ ok: true, seq }\`.

**Tuple Insert & Delete**: \`{ op: "INSERT", xid, id, val }\` requires \`txStatus[xid] === "IN_PROGRESS"\` (may be top-level or active \`subXid\`, else \`"TX_NOT_ACTIVE"\`), appends \`{ id, val, xmin: xid, xmax: null }\` to \`tuples\`, and replies \`{ ok: true, seq }\`. \`{ op: "DELETE", xid, id }\` requires \`txStatus[xid] === "IN_PROGRESS"\` (else \`"TX_NOT_ACTIVE"\`); find the live tuple with \`tuple.id === id\` whose \`xmin\` is either committed or belongs to the same transaction family (i.e. \`(xmin === rootOf(xid) || subParent[xmin] === rootOf(xid)) && txStatus[xmin] !== "ABORTED"\`) and whose \`xmax\` is either \`null\` or \`txStatus[xmax] === "ABORTED"\`: if not found, reject \`"TUPLE_NOT_VISIBLE_OR_LOCKED"\` (if \`xmax !== null && txStatus[xmax] === "IN_PROGRESS"\`, another active tx holds it!); otherwise set \`tuple.xmax = xid\` and reply \`{ ok: true, seq }\`.

**Snapshot Visibility & Vacuum Horizon**: \`{ op: "READ_SNAP", snapXid }\` returns \`{ rows, seq }\` (values \`val\` in \`tuples\` order) visible to an external snapshot taken at \`snapXid\`: a tuple is visible iff \`txStatus[xmin] === "COMMITTED" && xmin < snapXid\` AND NOT (\`xmax !== null && txStatus[xmax] === "COMMITTED" && xmax < snapXid\`) (committed changes with \`xid >= snapXid\` are in the snapshot's future and NOT yet visible!). \`{ op: "VACUUM", horizonXid }\` physically removes dead tuples unreachable by any snapshot at or after \`horizonXid\`: remove a tuple iff (a) \`txStatus[xmin] === "ABORTED"\`, OR (b) \`xmax !== null && txStatus[xmax] === "COMMITTED" && xmax < horizonXid\` (note: a tuple deleted at \`xmax >= horizonXid\` is STILL visible to a snapshot at \`horizonXid\` and MUST NOT be vacuumed!). Also clear \`xmax = null\` on any surviving tuple whose \`txStatus[xmax] === "ABORTED"\`. Replies \`{ removed, remaining: nextState.tuples.length, seq }\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepMvccPage(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const seq = s.seq;
  const rootOf = x => s.subParent[x] ?? x;

  if (cmd.op === "BEGIN") {
    const xid = s.nextXid++;
    s.txStatus[xid] = "IN_PROGRESS";
    return { state: s, reply: { ok: true, xid, seq } };
  }

  if (cmd.op === "BEGIN_SUB") {
    if (s.txStatus[cmd.parentXid] !== "IN_PROGRESS" || s.subParent[cmd.parentXid]) {
      return { state: s, reply: { ok: false, code: "BAD_PARENT", seq } };
    }
    const subXid = s.nextXid++;
    s.txStatus[subXid] = "IN_PROGRESS";
    s.subParent[subXid] = cmd.parentXid;
    return { state: s, reply: { ok: true, subXid, seq } };
  }

  if (cmd.op === "ROLLBACK_SUB") {
    if (!s.subParent[cmd.subXid] || s.txStatus[cmd.subXid] !== "IN_PROGRESS") {
      return { state: s, reply: { ok: false, code: "NOT_ACTIVE_SUB", seq } };
    }
    s.txStatus[cmd.subXid] = "ABORTED";
    for (const t of s.tuples) {
      if (t.xmax === cmd.subXid) t.xmax = null;
    }
    return { state: s, reply: { ok: true, seq } };
  }

  if (cmd.op === "COMMIT" || cmd.op === "ABORT") {
    if (s.subParent[cmd.xid] || s.txStatus[cmd.xid] !== "IN_PROGRESS") {
      return { state: s, reply: { ok: false, code: "NOT_ACTIVE_TX", seq } };
    }
    const status = cmd.op === "COMMIT" ? "COMMITTED" : "ABORTED";
    s.txStatus[cmd.xid] = status;
    for (const [sub, parent] of Object.entries(s.subParent)) {
      if (Number(parent) === cmd.xid) {
        s.txStatus[sub] = status;
      }
    }
    if (status === "ABORTED") {
      for (const t of s.tuples) {
        if (t.xmax !== null && rootOf(t.xmax) === cmd.xid) t.xmax = null;
      }
    }
    return { state: s, reply: { ok: true, seq } };
  }

  if (cmd.op === "INSERT") {
    if (s.txStatus[cmd.xid] !== "IN_PROGRESS") {
      return { state: s, reply: { ok: false, code: "TX_NOT_ACTIVE", seq } };
    }
    s.tuples.push({ id: cmd.id, val: cmd.val, xmin: cmd.xid, xmax: null });
    return { state: s, reply: { ok: true, seq } };
  }

  if (cmd.op === "DELETE") {
    if (s.txStatus[cmd.xid] !== "IN_PROGRESS") {
      return { state: s, reply: { ok: false, code: "TX_NOT_ACTIVE", seq } };
    }
    const myRoot = rootOf(cmd.xid);
    const t = s.tuples.find(row => {
      if (row.id !== cmd.id) return false;
      const minOk = s.txStatus[row.xmin] === "COMMITTED" || (rootOf(row.xmin) === myRoot && s.txStatus[row.xmin] !== "ABORTED");
      const maxOk = row.xmax === null || s.txStatus[row.xmax] === "ABORTED";
      return minOk && maxOk;
    });
    if (!t) return { state: s, reply: { ok: false, code: "TUPLE_NOT_VISIBLE_OR_LOCKED", seq } };
    t.xmax = cmd.xid;
    return { state: s, reply: { ok: true, seq } };
  }

  if (cmd.op === "READ_SNAP") {
    const rows = s.tuples
      .filter(t => {
        const insVis = s.txStatus[t.xmin] === "COMMITTED" && t.xmin < cmd.snapXid;
        const delVis = t.xmax !== null && s.txStatus[t.xmax] === "COMMITTED" && t.xmax < cmd.snapXid;
        return insVis && !delVis;
      })
      .map(t => t.val);
    return { state: s, reply: { rows, seq } };
  }

  if (cmd.op === "VACUUM") {
    const before = s.tuples.length;
    s.tuples = s.tuples.filter(t => {
      if (s.txStatus[t.xmin] === "ABORTED") return false;
      if (t.xmax !== null && s.txStatus[t.xmax] === "COMMITTED" && t.xmax <= cmd.horizonXid) return false;
      if (t.xmax !== null && s.txStatus[t.xmax] === "ABORTED") t.xmax = null;
      return true;
    });
    return { state: s, reply: { removed: before - s.tuples.length, remaining: s.tuples.length, seq } };
  }
}`,
    oracle(state, cmd, _cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const rootOf = x => s.subParent[x] ?? x;

      if (cmd.op === 'BEGIN') {
        const xid = s.nextXid++;
        s.txStatus[xid] = 'IN_PROGRESS';
        return { state: s, reply: { ok: true, xid, seq } };
      }

      if (cmd.op === 'BEGIN_SUB') {
        if (s.txStatus[cmd.parentXid] !== 'IN_PROGRESS' || s.subParent[cmd.parentXid]) {
          return { state: s, reply: { ok: false, code: 'BAD_PARENT', seq } };
        }
        const subXid = s.nextXid++;
        s.txStatus[subXid] = 'IN_PROGRESS';
        s.subParent[subXid] = cmd.parentXid;
        return { state: s, reply: { ok: true, subXid, seq } };
      }

      if (cmd.op === 'ROLLBACK_SUB') {
        if (!s.subParent[cmd.subXid] || s.txStatus[cmd.subXid] !== 'IN_PROGRESS') {
          return { state: s, reply: { ok: false, code: 'NOT_ACTIVE_SUB', seq } };
        }
        s.txStatus[cmd.subXid] = 'ABORTED';
        for (const t of s.tuples) {
          if (t.xmax === cmd.subXid) t.xmax = null;
        }
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'COMMIT' || cmd.op === 'ABORT') {
        if (s.subParent[cmd.xid] || s.txStatus[cmd.xid] !== 'IN_PROGRESS') {
          return { state: s, reply: { ok: false, code: 'NOT_ACTIVE_TX', seq } };
        }
        if (cmd.op === 'COMMIT') {
          s.txStatus[cmd.xid] = 'COMMITTED';
          for (const [sub, parent] of Object.entries(s.subParent)) {
            if (Number(parent) === cmd.xid && s.txStatus[sub] === 'IN_PROGRESS') {
              s.txStatus[sub] = 'COMMITTED';
            }
          }
        } else {
          s.txStatus[cmd.xid] = 'ABORTED';
          for (const [sub, parent] of Object.entries(s.subParent)) {
            if (Number(parent) === cmd.xid) {
              s.txStatus[sub] = 'ABORTED';
            }
          }
          for (const t of s.tuples) {
            if (t.xmax !== null && rootOf(t.xmax) === cmd.xid) t.xmax = null;
          }
        }
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'INSERT') {
        if (s.txStatus[cmd.xid] !== 'IN_PROGRESS') {
          return { state: s, reply: { ok: false, code: 'TX_NOT_ACTIVE', seq } };
        }
        s.tuples.push({ id: cmd.id, val: cmd.val, xmin: cmd.xid, xmax: null });
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'DELETE') {
        if (s.txStatus[cmd.xid] !== 'IN_PROGRESS') {
          return { state: s, reply: { ok: false, code: 'TX_NOT_ACTIVE', seq } };
        }
        const myRoot = rootOf(cmd.xid);
        const t = s.tuples.find(row => {
          if (row.id !== cmd.id) return false;
          const minOk =
            s.txStatus[row.xmin] === 'COMMITTED' ||
            (rootOf(row.xmin) === myRoot && s.txStatus[row.xmin] !== 'ABORTED');
          const maxOk = row.xmax === null || s.txStatus[row.xmax] === 'ABORTED';
          return minOk && maxOk;
        });
        if (!t) return { state: s, reply: { ok: false, code: 'TUPLE_NOT_VISIBLE_OR_LOCKED', seq } };
        t.xmax = cmd.xid;
        return { state: s, reply: { ok: true, seq } };
      }

      if (cmd.op === 'READ_SNAP') {
        const rows = s.tuples
          .filter(t => {
            const insVis = s.txStatus[t.xmin] === 'COMMITTED' && t.xmin < cmd.snapXid;
            const delVis = t.xmax !== null && s.txStatus[t.xmax] === 'COMMITTED' && t.xmax < cmd.snapXid;
            return insVis && !delVis;
          })
          .map(t => t.val);
        return { state: s, reply: { rows, seq } };
      }

      if (cmd.op === 'VACUUM') {
        const before = s.tuples.length;
        s.tuples = s.tuples.filter(t => {
          if (s.txStatus[t.xmin] === 'ABORTED') return false;
          if (t.xmax !== null && s.txStatus[t.xmax] === 'COMMITTED' && t.xmax < cmd.horizonXid) return false;
          if (t.xmax !== null && s.txStatus[t.xmax] === 'ABORTED') t.xmax = null;
          return true;
        });
        return { state: s, reply: { removed: before - s.tuples.length, remaining: s.tuples.length, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'BEGIN' }, { op: 'INSERT', xid: 1, id: 'r1', val: 'v1' }, { op: 'COMMIT', xid: 1 }, { op: 'READ_SNAP', snapXid: 5 }],
        [{ op: 'BEGIN' }, { op: 'INSERT', xid: 1, id: 'r1', val: 'v1' }, { op: 'ABORT', xid: 1 }, { op: 'VACUUM', horizonXid: 5 }],
      ];
      const collisions = [
        // Aborted subtransaction INSERT must NOT be promoted to COMMITTED when parent COMMITs!
        [
          { op: 'BEGIN' },
          { op: 'BEGIN_SUB', parentXid: 1 },
          { op: 'INSERT', xid: 2, id: 'r1', val: 'bad_sub' },
          { op: 'ROLLBACK_SUB', subXid: 2 },
          { op: 'COMMIT', xid: 1 },
          { op: 'READ_SNAP', snapXid: 10 },
        ],
        // VACUUM at horizonXid=2 must NOT purge a tuple deleted by xid=2 because snapXid=2 still sees it!
        [
          { op: 'BEGIN' },
          { op: 'INSERT', xid: 1, id: 'r1', val: 'alive_at_2' },
          { op: 'COMMIT', xid: 1 },
          { op: 'BEGIN' },
          { op: 'DELETE', xid: 2, id: 'r1' },
          { op: 'COMMIT', xid: 2 },
          { op: 'VACUUM', horizonXid: 2 },
          { op: 'READ_SNAP', snapXid: 2 },
        ],
      ];
      const rng = makeRng(5005);
      for (let i = 0; i < 140; i++) {
        const seq = [{ op: 'BEGIN' }, { op: 'INSERT', xid: 1, id: 'r1', val: 'init' }];
        for (let j = 0; j < 7; j++) {
          const r = rng();
          const x = 1 + Math.floor(rng() * 3);
          if (r < 0.16) seq.push({ op: 'BEGIN' });
          else if (r < 0.3) seq.push({ op: 'BEGIN_SUB', parentXid: 1 });
          else if (r < 0.46) seq.push({ op: 'INSERT', xid: x, id: pick(rng, ['r1', 'r2']), val: 'v' + j });
          else if (r < 0.6) seq.push({ op: 'DELETE', xid: x, id: pick(rng, ['r1', 'r2']) });
          else if (r < 0.72) seq.push({ op: 'ROLLBACK_SUB', subXid: 2 });
          else if (r < 0.84) seq.push({ op: pick(rng, ['COMMIT', 'ABORT']), xid: pick(rng, [1, 2, 3]) });
          else if (r < 0.92) seq.push({ op: 'VACUUM', horizonXid: pick(rng, [2, 3, 5]) });
          else seq.push({ op: 'READ_SNAP', snapXid: pick(rng, [2, 3, 5]) });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 6. stripe-subscription-proration (buggy C0)
  // ==========================================================================
  {
    id: 'stripe-subscription-proration',
    fnName: 'stepSubLedger',
    validControl: false,
    initState: { seq: 0, active: false, dailyRate: 0, cycleEnd: 0, trialEnd: 0, cashCredit: 0, promoCredit: 0, totalBilled: 0, paused: false, lastPaidBillOnSegment: 0, segStart: 0 },
    config: { cycleDays: 30 },
    spec: `Specification for \`stepSubLedger(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, active: false, dailyRate: 0, cycleEnd: 0, trialEnd: 0, cashCredit: 0, promoCredit: 0, totalBilled: 0, paused: false, lastPaidBillOnSegment: 0, segStart: 0 }\`.
Config example: \`{ cycleDays: 30 }\`.

Operations (\`cmd.op\` in \`"START" | "ADD_PROMO" | "CHANGE_RATE" | "SET_PAUSE" | "RENEW"\`, every command carries integer \`day >= 0\`):

**Subscription Start & Non-Refundable Promo Credits**: \`{ op: "ADD_PROMO", amount, day }\` adds \`promoCredit += amount\` (\`{ ok: true, promoCredit: nextState.promoCredit, seq }\`). \`{ op: "START", dailyRate, trialDays = 0, day }\` rejects \`"ALREADY_ACTIVE"\` if \`state.active\`; sets \`active = true, dailyRate, cycleEnd = day + cfg.cycleDays, trialEnd = day + trialDays, segStart = day\`. Paid billable days in \`[d1, d2)\` are \`billableDays(d1, d2) = Math.max(0, d2 - Math.max(d1, trialEnd))\`. Gross charge is \`gross = billableDays(day, cycleEnd) * dailyRate\`. **Credit Waterfall**: any positive \`gross\` charge is offset FIRST by \`promoCredit\` (\`usePromo = Math.min(promoCredit, gross)\`), then by \`cashCredit\` (\`useCash = Math.min(cashCredit, gross - usePromo)\`), billing net \`due = gross - usePromo - useCash\` to \`totalBilled += due\`! Note: \`lastPaidBillOnSegment\` records the **cash-backed portion** \`gross - usePromo\` (i.e. \`useCash + due\`, EXCLUDING non-refundable \`usePromo\`!) across \`[day, cycleEnd)\`. Replies \`{ ok: true, billed: due, cashCredit: nextState.cashCredit, promoCredit: nextState.promoCredit, seq }\`.

**Mid-Cycle Proration & Anti-Laundering Cap (\`"CHANGE_RATE"\`)**: \`{ op: "CHANGE_RATE", newDailyRate, day }\` requires \`state.active\` (else \`"NOT_ACTIVE"\`) and \`day >= state.segStart && day < state.cycleEnd\` (else \`"NEEDS_RENEW"\`). While \`state.paused === true\`, rate upgrades (\`newDailyRate > state.dailyRate\`) reject \`"PAUSED_NO_UPGRADE"\`, whereas downgrades (\`newDailyRate <= state.dailyRate\`) are allowed!
- Proration compares unused paid days \`remPaidDays = billableDays(day, state.cycleEnd)\`:
  - Let \`oldUnusedGross = remPaidDays * state.dailyRate\`, \`newRemGross = remPaidDays * newDailyRate\`, and \`netDelta = newRemGross - oldUnusedGross\`. Because non-refundable promo coverage is consumed before cash basis as time advances, remaining refundable cash basis on \`[day, state.cycleEnd)\` is \`remCashBasis = Math.min(oldUnusedGross, state.lastPaidBillOnSegment)\`, and remaining promo coverage on \`[day, state.cycleEnd)\` is \`promoCovered = oldUnusedGross - remCashBasis\`.
  - If \`netDelta >= 0\` (upgrade or same rate): charge \`netDelta\` through the **Credit Waterfall** (\`usePromo = Math.min(promoCredit, netDelta)\`, then \`cashCredit\`, remainder \`due\` added to \`totalBilled\`), and set \`lastPaidBillOnSegment = remCashBasis + (netDelta - usePromo)\`, \`dailyRate = newDailyRate\`, \`segStart = day\`.
  - If \`netDelta < 0\` (downgrade): **Promo Anti-Laundering Rule**—non-refundable promo discount cannot convert into refundable \`cashCredit\`. Promo continues covering up to \`promoCovered\` of \`newRemGross\`, so the new cash basis is \`newCashBasis = Math.max(0, newRemGross - promoCovered)\`, refundable credit added to \`cashCredit\` is \`refundToCash = Math.max(0, remCashBasis - newCashBasis)\` (excess promo discount expires), and \`lastPaidBillOnSegment = newCashBasis\`, \`dailyRate = newDailyRate\`, \`segStart = day\`, \`due = 0\`.
- Replies \`{ ok: true, billed: due, cashCredit: nextState.cashCredit, promoCredit: nextState.promoCredit, seq }\`.

**Pause & Cycle Renewal**: \`{ op: "SET_PAUSE", paused, day }\` sets \`paused = Boolean(paused)\` (\`{ ok: true, paused: nextState.paused, seq }\`). \`{ op: "RENEW", day }\` requires \`state.active && day >= state.cycleEnd\` (else \`"TOO_EARLY"\`); sets \`segStart = day, cycleEnd = day + cfg.cycleDays\`; if \`state.paused\`, bills \`0\` (\`lastPaidBillOnSegment = 0, billed: 0\`); else charges \`gross = billableDays(day, nextState.cycleEnd) * state.dailyRate\` through the Credit Waterfall (\`lastPaidBillOnSegment = gross - usePromo\`), replying \`{ ok: true, billed: due, cashCredit: nextState.cashCredit, promoCredit: nextState.promoCredit, seq }\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepSubLedger(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const seq = s.seq;
  const day = cmd.day;
  const billDays = (d1, d2) => Math.max(0, d2 - Math.max(d1, s.trialEnd));

  function chargeWaterfall(gross) {
    const usePromo = Math.min(s.promoCredit, gross);
    s.promoCredit -= usePromo;
    const rem = gross - usePromo;
    const useCash = Math.min(s.cashCredit, rem);
    s.cashCredit -= useCash;
    const due = rem - useCash;
    s.totalBilled += due;
    return { due, cashPaid: rem };
  }

  if (cmd.op === "ADD_PROMO") {
    s.promoCredit += cmd.amount;
    return { state: s, reply: { ok: true, promoCredit: s.promoCredit, seq } };
  }

  if (cmd.op === "START") {
    if (s.active) return { state: s, reply: { ok: false, code: "ALREADY_ACTIVE", seq } };
    s.active = true;
    s.dailyRate = cmd.dailyRate;
    s.cycleEnd = day + cfg.cycleDays;
    s.trialEnd = day + (cmd.trialDays ?? 0);
    s.segStart = day;
    const gross = billDays(day, s.cycleEnd) * s.dailyRate;
    const { due, cashPaid } = chargeWaterfall(gross);
    s.lastPaidBillOnSegment = cashPaid;
    return { state: s, reply: { ok: true, billed: due, cashCredit: s.cashCredit, promoCredit: s.promoCredit, seq } };
  }

  if (cmd.op === "SET_PAUSE") {
    s.paused = Boolean(cmd.paused);
    return { state: s, reply: { ok: true, paused: s.paused, seq } };
  }

  if (cmd.op === "CHANGE_RATE") {
    if (!s.active) return { state: s, reply: { ok: false, code: "NOT_ACTIVE", seq } };
    if (day < s.segStart || day >= s.cycleEnd) return { state: s, reply: { ok: false, code: "NEEDS_RENEW", seq } };
    if (s.paused && cmd.newDailyRate > s.dailyRate) {
      return { state: s, reply: { ok: false, code: "PAUSED_NO_UPGRADE", seq } };
    }
    const remDays = day < s.trialEnd ? 0 : s.cycleEnd - day;
    const oldUnused = remDays * s.dailyRate;
    const newRem = remDays * cmd.newDailyRate;
    const delta = newRem - oldUnused;
    let due = 0;
    if (delta >= 0) {
      const res = chargeWaterfall(delta);
      due = res.due;
      s.lastPaidBillOnSegment = Math.min(oldUnused, s.lastPaidBillOnSegment) + res.cashPaid;
    } else {
      s.cashCredit += -delta;
      s.lastPaidBillOnSegment = newRem;
    }
    s.dailyRate = cmd.newDailyRate;
    s.segStart = day;
    return { state: s, reply: { ok: true, billed: due, cashCredit: s.cashCredit, promoCredit: s.promoCredit, seq } };
  }

  if (cmd.op === "RENEW") {
    if (!s.active || day < s.cycleEnd) return { state: s, reply: { ok: false, code: "TOO_EARLY", seq } };
    s.segStart = day;
    s.cycleEnd = day + cfg.cycleDays;
    if (s.paused) {
      s.lastPaidBillOnSegment = 0;
      return { state: s, reply: { ok: true, billed: 0, cashCredit: s.cashCredit, promoCredit: s.promoCredit, seq } };
    }
    const gross = billDays(day, s.cycleEnd) * s.dailyRate;
    const { due, cashPaid } = chargeWaterfall(gross);
    s.lastPaidBillOnSegment = cashPaid;
    return { state: s, reply: { ok: true, billed: due, cashCredit: s.cashCredit, promoCredit: s.promoCredit, seq } };
  }
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const day = cmd.day;
      const billDays = (d1, d2) => Math.max(0, d2 - Math.max(d1, s.trialEnd));

      function chargeWaterfall(gross) {
        const usePromo = Math.min(s.promoCredit, gross);
        s.promoCredit -= usePromo;
        const rem = gross - usePromo;
        const useCash = Math.min(s.cashCredit, rem);
        s.cashCredit -= useCash;
        const due = rem - useCash;
        s.totalBilled += due;
        return { due, cashPaid: rem };
      }

      if (cmd.op === 'ADD_PROMO') {
        s.promoCredit += cmd.amount;
        return { state: s, reply: { ok: true, promoCredit: s.promoCredit, seq } };
      }

      if (cmd.op === 'START') {
        if (s.active) return { state: s, reply: { ok: false, code: 'ALREADY_ACTIVE', seq } };
        s.active = true;
        s.dailyRate = cmd.dailyRate;
        s.cycleEnd = day + cfg.cycleDays;
        s.trialEnd = day + (cmd.trialDays ?? 0);
        s.segStart = day;
        const gross = billDays(day, s.cycleEnd) * s.dailyRate;
        const { due, cashPaid } = chargeWaterfall(gross);
        s.lastPaidBillOnSegment = cashPaid;
        return { state: s, reply: { ok: true, billed: due, cashCredit: s.cashCredit, promoCredit: s.promoCredit, seq } };
      }

      if (cmd.op === 'SET_PAUSE') {
        s.paused = Boolean(cmd.paused);
        return { state: s, reply: { ok: true, paused: s.paused, seq } };
      }

      if (cmd.op === 'CHANGE_RATE') {
        if (!s.active) return { state: s, reply: { ok: false, code: 'NOT_ACTIVE', seq } };
        if (day < s.segStart || day >= s.cycleEnd) return { state: s, reply: { ok: false, code: 'NEEDS_RENEW', seq } };
        if (s.paused && cmd.newDailyRate > s.dailyRate) {
          return { state: s, reply: { ok: false, code: 'PAUSED_NO_UPGRADE', seq } };
        }
        const remPaidDays = billDays(day, s.cycleEnd);
        const oldUnused = remPaidDays * s.dailyRate;
        const newRem = remPaidDays * cmd.newDailyRate;
        const remCashBasis = Math.min(oldUnused, s.lastPaidBillOnSegment);
        const promoCovered = oldUnused - remCashBasis;
        const delta = newRem - oldUnused;
        let due = 0;
        if (delta >= 0) {
          const res = chargeWaterfall(delta);
          due = res.due;
          s.lastPaidBillOnSegment = remCashBasis + res.cashPaid;
        } else {
          const newCashBasis = Math.max(0, newRem - promoCovered);
          const refundToCash = Math.max(0, remCashBasis - newCashBasis);
          s.cashCredit += refundToCash;
          s.lastPaidBillOnSegment = newCashBasis;
        }
        s.dailyRate = cmd.newDailyRate;
        s.segStart = day;
        return { state: s, reply: { ok: true, billed: due, cashCredit: s.cashCredit, promoCredit: s.promoCredit, seq } };
      }

      if (cmd.op === 'RENEW') {
        if (!s.active || day < s.cycleEnd) return { state: s, reply: { ok: false, code: 'TOO_EARLY', seq } };
        s.segStart = day;
        s.cycleEnd = day + cfg.cycleDays;
        if (s.paused) {
          s.lastPaidBillOnSegment = 0;
          return { state: s, reply: { ok: true, billed: 0, cashCredit: s.cashCredit, promoCredit: s.promoCredit, seq } };
        }
        const gross = billDays(day, s.cycleEnd) * s.dailyRate;
        const { due, cashPaid } = chargeWaterfall(gross);
        s.lastPaidBillOnSegment = cashPaid;
        return { state: s, reply: { ok: true, billed: due, cashCredit: s.cashCredit, promoCredit: s.promoCredit, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'START', dailyRate: 10, trialDays: 0, day: 0 }, { op: 'CHANGE_RATE', newDailyRate: 20, day: 15 }, { op: 'RENEW', day: 30 }],
        [{ op: 'ADD_PROMO', amount: 50, day: 0 }, { op: 'START', dailyRate: 10, trialDays: 0, day: 0 }],
        [{ op: 'START', dailyRate: 10, trialDays: 0, day: 0 }, { op: 'SET_PAUSE', paused: true, day: 5 }],
      ];
      const collisions = [];
      const rng = makeRng(5006);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let day = 0;
        for (let j = 0; j < 6; j++) {
          day += pick(rng, [0, 5, 12, 18]);
          const r = rng();
          if (j === 0) seq.push({ op: 'START', dailyRate: pick(rng, [10, 20]), trialDays: pick(rng, [0, 10, 30]), day: 0 });
          else if (r < 0.22) seq.push({ op: 'ADD_PROMO', amount: pick(rng, [40, 150]), day });
          else if (r < 0.65) seq.push({ op: 'CHANGE_RATE', newDailyRate: pick(rng, [5, 15, 30]), day });
          else if (r < 0.8) seq.push({ op: 'SET_PAUSE', paused: rng() < 0.5, day });
          else seq.push({ op: 'RENEW', day });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 7. raft-pre-vote-lease (buggy C0)
  // ==========================================================================
  {
    id: 'raft-pre-vote-lease',
    fnName: 'stepRaftNode',
    validControl: false,
    initState: { seq: 0, term: 1, role: 'FOLLOWER', votedFor: null, leaseUntil: 0, logTerm: 1, logIdx: 1 },
    config: { voters: ['n1', 'n2', 'n3'], learners: ['L1', 'L2'], leaseTtl: 10 },
    spec: `Specification for \`stepRaftNode(state, rpc, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, term: 1, role: "FOLLOWER", votedFor: null, leaseUntil: 0, logTerm: 1, logIdx: 1 }\` (\`role\` in \`"FOLLOWER" | "CANDIDATE" | "LEADER"\`; this node's own ID is \`"n1"\`, which is in \`cfg.voters\`).
Config example: \`{ voters: ["n1", "n2", "n3"], learners: ["L1", "L2"], leaseTtl: 10 }\` (quorum size is \`Math.floor(cfg.voters.length / 2) + 1\`).

RPCs (\`rpc.op\` in \`"WIN_ELECTION" | "HEARTBEAT_QUORUM" | "READ_INDEX" | "PRE_VOTE" | "REQUEST_VOTE" | "APPEND_ENTRIES"\`, every RPC carries integer \`now >= 0\`):

**Leader Lease & Voter-Only Quorum**: \`{ op: "WIN_ELECTION", term, now }\` rejects \`"STALE_TERM"\` if \`term < state.term\`; sets \`state.term = term, role = "LEADER", votedFor = "n1", leaseUntil = now + cfg.leaseTtl\` (\`{ ok: true, leaseUntil: nextState.leaseUntil, seq }\`). \`{ op: "HEARTBEAT_QUORUM", ackPeers, term, now }\` requires \`role === "LEADER" && term === state.term\` (else \`"NOT_LEADER"\`): count distinct peers in \`ackPeers\` that belong to \`cfg.voters\` (including \`"n1"\` itself automatically, and **excluding \`cfg.learners\`**!). If distinct voting acks (including \`"n1"\`) reach \`>= Math.floor(cfg.voters.length / 2) + 1\`, extend \`leaseUntil = Math.max(state.leaseUntil, now + cfg.leaseTtl)\` and reply \`{ ok: true, extended: true, leaseUntil: nextState.leaseUntil, seq }\`; else reply \`{ ok: true, extended: false, leaseUntil: state.leaseUntil, seq }\`. \`{ op: "READ_INDEX", now }\` succeeds locally (\`{ ok: true, logIdx: state.logIdx, seq }\`) iff \`role === "LEADER" && now < state.leaseUntil\`; otherwise rejects \`{ ok: false, code: "LEASE_EXPIRED_OR_NOT_LEADER", seq }\`.

**PreVote Lease Shield vs Mandatory RequestVote Term Step-Down**:
- Log up-to-date predicate: \`logOk = rpc.lastLogTerm > state.logTerm || (rpc.lastLogTerm === state.logTerm && rpc.lastLogIdx >= state.logIdx)\`. Non-voting learners in \`cfg.learners\` are never eligible to win votes: only candidates in \`cfg.voters\` (\`cfg.voters.includes(candidateId)\`) may be granted \`PRE_VOTE\` or \`REQUEST_VOTE\`.
- \`{ op: "PRE_VOTE", candidateId, term, lastLogTerm, lastLogIdx, now }\` (Ongaro §9.6 disruption shield): if \`term < state.term\` OR \`!logOk\` OR \`!cfg.voters.includes(candidateId)\` OR \`now < state.leaseUntil\` (an active leader lease is known, whether this node is \`"LEADER"\` or \`"FOLLOWER"\`), reject \`{ granted: false, term: state.term, seq }\` **WITHOUT** modifying \`state.term\`, \`role\`, \`votedFor\`, or \`leaseUntil\`. Otherwise reply \`{ granted: true, term: state.term, seq }\` (mutating no state on \`PRE_VOTE\`).
- \`{ op: "REQUEST_VOTE", candidateId, term, lastLogTerm, lastLogIdx, now }\`: unlike \`PRE_VOTE\`, real \`REQUEST_VOTE\` RPCs enforce strict Raft term monotonicity (active leader leases shield \`PRE_VOTE\` only, never \`REQUEST_VOTE\`). If \`term > state.term\`, unconditionally advance \`state.term = term\`, step down \`role = "FOLLOWER"\`, reset \`votedFor = null\`, and clear \`leaseUntil = 0\` before evaluating the vote. Next, if \`term < nextState.term\`, return \`{ granted: false, term: nextState.term, seq }\`; if \`(nextState.votedFor === null || nextState.votedFor === candidateId) && logOk && cfg.voters.includes(candidateId)\`, set \`votedFor = candidateId\` and return \`{ granted: true, term: nextState.term, seq }\`; else return \`{ granted: false, term: nextState.term, seq }\`.

**AppendEntries & Sequence**: \`{ op: "APPEND_ENTRIES", leaderId, term, logTerm, logIdx, now }\`: if \`term < state.term\`, return \`{ ok: false, term: state.term, seq }\`; otherwise set \`state.term = term, role = "FOLLOWER", votedFor = leaderId, leaseUntil = now + cfg.leaseTtl, logTerm, logIdx\` and return \`{ ok: true, term, seq }\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepRaftNode(state, rpc, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const seq = s.seq;
  const now = rpc.now;
  const quorum = Math.floor(cfg.voters.length / 2) + 1;

  if (rpc.op === "WIN_ELECTION") {
    if (rpc.term < s.term) return { state: s, reply: { ok: false, code: "STALE_TERM", seq } };
    s.term = rpc.term;
    s.role = "LEADER";
    s.votedFor = "n1";
    s.leaseUntil = now + cfg.leaseTtl;
    return { state: s, reply: { ok: true, leaseUntil: s.leaseUntil, seq } };
  }

  if (rpc.op === "HEARTBEAT_QUORUM") {
    if (s.role !== "LEADER" || rpc.term !== s.term) {
      return { state: s, reply: { ok: false, code: "NOT_LEADER", seq } };
    }
    const acks = new Set(["n1", ...rpc.ackPeers]);
    if (acks.size >= quorum) {
      s.leaseUntil = Math.max(s.leaseUntil, now + cfg.leaseTtl);
      return { state: s, reply: { ok: true, extended: true, leaseUntil: s.leaseUntil, seq } };
    }
    return { state: s, reply: { ok: true, extended: false, leaseUntil: s.leaseUntil, seq } };
  }

  if (rpc.op === "READ_INDEX") {
    if (s.role === "LEADER" && now < s.leaseUntil) {
      return { state: s, reply: { ok: true, logIdx: s.logIdx, seq } };
    }
    return { state: s, reply: { ok: false, code: "LEASE_EXPIRED_OR_NOT_LEADER", seq } };
  }

  const logOk =
    rpc.lastLogTerm > s.logTerm ||
    (rpc.lastLogTerm === s.logTerm && rpc.lastLogIdx >= s.logIdx);

  if (rpc.op === "PRE_VOTE") {
    if (rpc.term < s.term || !logOk || now < s.leaseUntil) {
      return { state: s, reply: { granted: false, term: s.term, seq } };
    }
    return { state: s, reply: { granted: true, term: s.term, seq } };
  }

  if (rpc.op === "REQUEST_VOTE") {
    if (now < s.leaseUntil) {
      return { state: s, reply: { granted: false, term: s.term, seq } };
    }
    if (rpc.term > s.term) {
      s.term = rpc.term;
      s.role = "FOLLOWER";
      s.votedFor = null;
      s.leaseUntil = 0;
    }
    if (rpc.term < s.term) {
      return { state: s, reply: { granted: false, term: s.term, seq } };
    }
    if ((s.votedFor === null || s.votedFor === rpc.candidateId) && logOk) {
      s.votedFor = rpc.candidateId;
      return { state: s, reply: { granted: true, term: s.term, seq } };
    }
    return { state: s, reply: { granted: false, term: s.term, seq } };
  }

  if (rpc.op === "APPEND_ENTRIES") {
    if (rpc.term < s.term) return { state: s, reply: { ok: false, term: s.term, seq } };
    s.term = rpc.term;
    s.role = "FOLLOWER";
    s.votedFor = rpc.leaderId;
    s.leaseUntil = now + cfg.leaseTtl;
    s.logTerm = rpc.logTerm;
    s.logIdx = rpc.logIdx;
    return { state: s, reply: { ok: true, term: s.term, seq } };
  }
}`,
    oracle(state, rpc, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = rpc.now;
      const quorum = Math.floor(cfg.voters.length / 2) + 1;

      if (rpc.op === 'WIN_ELECTION') {
        if (rpc.term < s.term) return { state: s, reply: { ok: false, code: 'STALE_TERM', seq } };
        s.term = rpc.term;
        s.role = 'LEADER';
        s.votedFor = 'n1';
        s.leaseUntil = now + cfg.leaseTtl;
        return { state: s, reply: { ok: true, leaseUntil: s.leaseUntil, seq } };
      }

      if (rpc.op === 'HEARTBEAT_QUORUM') {
        if (s.role !== 'LEADER' || rpc.term !== s.term) {
          return { state: s, reply: { ok: false, code: 'NOT_LEADER', seq } };
        }
        const voterSet = new Set(cfg.voters);
        const acks = new Set(['n1']);
        for (const p of rpc.ackPeers) {
          if (voterSet.has(p)) acks.add(p);
        }
        if (acks.size >= quorum) {
          s.leaseUntil = Math.max(s.leaseUntil, now + cfg.leaseTtl);
          return { state: s, reply: { ok: true, extended: true, leaseUntil: s.leaseUntil, seq } };
        }
        return { state: s, reply: { ok: true, extended: false, leaseUntil: s.leaseUntil, seq } };
      }

      if (rpc.op === 'READ_INDEX') {
        if (s.role === 'LEADER' && now < s.leaseUntil) {
          return { state: s, reply: { ok: true, logIdx: s.logIdx, seq } };
        }
        return { state: s, reply: { ok: false, code: 'LEASE_EXPIRED_OR_NOT_LEADER', seq } };
      }

      const logOk =
        rpc.lastLogTerm > s.logTerm ||
        (rpc.lastLogTerm === s.logTerm && rpc.lastLogIdx >= s.logIdx);

      if (rpc.op === 'PRE_VOTE') {
        if (rpc.term < s.term || !logOk || !cfg.voters.includes(rpc.candidateId) || now < s.leaseUntil) {
          return { state: s, reply: { granted: false, term: s.term, seq } };
        }
        return { state: s, reply: { granted: true, term: s.term, seq } };
      }

      if (rpc.op === 'REQUEST_VOTE') {
        if (rpc.term > s.term) {
          s.term = rpc.term;
          s.role = 'FOLLOWER';
          s.votedFor = null;
          s.leaseUntil = 0;
        }
        if (rpc.term < s.term) {
          return { state: s, reply: { granted: false, term: s.term, seq } };
        }
        if (
          (s.votedFor === null || s.votedFor === rpc.candidateId) &&
          logOk &&
          cfg.voters.includes(rpc.candidateId)
        ) {
          s.votedFor = rpc.candidateId;
          return { state: s, reply: { granted: true, term: s.term, seq } };
        }
        return { state: s, reply: { granted: false, term: s.term, seq } };
      }

      if (rpc.op === 'APPEND_ENTRIES') {
        if (rpc.term < s.term) return { state: s, reply: { ok: false, term: s.term, seq } };
        s.term = rpc.term;
        s.role = 'FOLLOWER';
        s.votedFor = rpc.leaderId;
        s.leaseUntil = now + cfg.leaseTtl;
        s.logTerm = rpc.logTerm;
        s.logIdx = rpc.logIdx;
        return { state: s, reply: { ok: true, term: s.term, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'WIN_ELECTION', term: 2, now: 0 }, { op: 'HEARTBEAT_QUORUM', ackPeers: ['n2'], term: 2, now: 5 }, { op: 'READ_INDEX', now: 8 }],
        [{ op: 'PRE_VOTE', candidateId: 'n2', term: 2, lastLogTerm: 1, lastLogIdx: 1, now: 20 }],
        [{ op: 'REQUEST_VOTE', candidateId: 'n2', term: 2, lastLogTerm: 1, lastLogIdx: 1, now: 20 }],
      ];
      const collisions = [];
      const rng = makeRng(5007);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [2, 6, 12]);
          const r = rng();
          const term = pick(rng, [1, 2, 3, 4]);
          if (r < 0.2) seq.push({ op: 'WIN_ELECTION', term, now });
          else if (r < 0.4) seq.push({ op: 'HEARTBEAT_QUORUM', ackPeers: pick(rng, [['n2'], ['L1', 'L2'], ['L1']]), term, now });
          else if (r < 0.56) seq.push({ op: 'READ_INDEX', now });
          else if (r < 0.72) seq.push({ op: 'PRE_VOTE', candidateId: pick(rng, ['n2', 'L1']), term, lastLogTerm: pick(rng, [1, 2]), lastLogIdx: pick(rng, [0, 1, 2]), now });
          else if (r < 0.88) seq.push({ op: 'REQUEST_VOTE', candidateId: pick(rng, ['n2', 'n3', 'L1']), term, lastLogTerm: pick(rng, [1, 2]), lastLogIdx: pick(rng, [0, 1, 2]), now });
          else seq.push({ op: 'APPEND_ENTRIES', leaderId: 'n2', term, logTerm: 2, logIdx: 2, now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 8. cdn-surrogate-purge (buggy C0)
  // ==========================================================================
  {
    id: 'cdn-surrogate-purge',
    fnName: 'stepSurrogateCache',
    validControl: false,
    initState: { seq: 0, nextToken: 0, purgeEpoch: 0, store: {}, inflight: {} },
    config: { freshTtl: 20, sieWindow: 40 },
    spec: `Specification for \`stepSurrogateCache(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, nextToken: 0, purgeEpoch: 0, store: {}, inflight: {} }\`
- Cache key is \`vkey = url + "|" + (locale || "default")\`.
- \`store[vkey]\` has \`{ url, locale, body, tags, freshUntil, sieUntil }\`.
- \`inflight[vkey]\` has \`{ token, bannedTags }\` (\`bannedTags\` is an array of unique tag strings hard-purged while this origin fetch was in flight).
Config example: \`{ freshTtl: 20, sieWindow: 40 }\`.

Operations (\`cmd.op\` in \`"READ" | "ORIGIN_DONE" | "SOFT_PURGE" | "HARD_PURGE"\`, every command carries integer \`now >= 0\`):

**Vary-Partitioned Read & Stale-If-Error**: \`{ op: "READ", url, locale = "default", originDown = false, now }\`:
- Look up \`e = store[vkey]\`.
- If \`e && now < e.freshUntil\`, return \`{ hit: "FRESH", body: e.body, fetchToken: null, seq }\`.
- If \`originDown === true\`: if \`e && now < e.sieUntil\`, serve outage fallback \`{ hit: "STALE_IF_ERROR", body: e.body, fetchToken: null, seq }\`; otherwise return \`{ hit: "ORIGIN_DOWN_MISS", body: null, fetchToken: null, seq }\` (do NOT start an \`inflight\` fetch when \`originDown === true\`).
- Otherwise (\`!e || now >= e.freshUntil\`, with \`originDown === false\`): if \`inflight[vkey]\` already exists, collapse onto the existing shield request (\`{ hit: "COLLAPSED_WAIT", body: null, fetchToken: null, seq }\`); else increment \`nextToken += 1\`, set \`inflight[vkey] = { token: nextToken, bannedTags: [] }\`, and return \`{ hit: "MISS_SHIELD", body: null, fetchToken: nextToken, seq }\`.

**Origin Shield Completion**: \`{ op: "ORIGIN_DONE", url, locale = "default", token, ok, body, tags = [], now }\`:
- Let \`inf = inflight[vkey]\`. Reject \`{ ok: false, code: "UNKNOWN_OR_STALE_TOKEN", seq }\` unless \`inf && inf.token === token\`.
- Delete \`inflight[vkey]\`.
- If \`cmd.ok === false\`: if \`store[vkey]\` exists and \`now < store[vkey].sieUntil\`, return \`{ ok: true, servedStale: true, body: store[vkey].body, seq }\`; else delete \`store[vkey]\` and return \`{ ok: true, servedStale: false, body: null, seq }\`.
- If \`cmd.ok === true\`: **Hard-Purge Race Fence**—if \`cmd.tags.some(t => inf.bannedTags.includes(t))\`, a \`HARD_PURGE\` for one of the response's tags occurred while this fetch was in flight; do NOT write \`store[vkey]\`, returning \`{ ok: true, discardedByPurge: true, seq }\`. Otherwise store \`store[vkey] = { url, locale: locale || "default", body, tags: [...tags], freshUntil: now + cfg.freshTtl, sieUntil: now + cfg.freshTtl + cfg.sieWindow }\` and return \`{ ok: true, discardedByPurge: false, seq }\`.

**Soft vs Hard Surrogate-Tag Purge**:
- \`{ op: "SOFT_PURGE", tag, now }\`: across ALL locale variants in \`store\` whose \`tags.includes(tag)\`, expire \`freshUntil = Math.min(e.freshUntil, now)\` **while preserving \`e.sieUntil\` intact** so \`originDown\` or failed \`ORIGIN_DONE\` can still serve \`stale-if-error\`. Does NOT affect \`inflight\`. Replies \`{ count, seq }\` (number of \`store\` entries matched).
- \`{ op: "HARD_PURGE", tag, now }\`: increments \`purgeEpoch += 1\`, immediately **deletes** every \`store[vkey]\` across all locales whose \`tags.includes(tag)\` (destroying \`sieUntil\` fallback as well), AND appends \`tag\` to \`inf.bannedTags\` (if not already present) on every currently active \`inflight[k]\` entry so pre-purge origin fetches carrying \`tag\` cannot repopulate the cache. Replies \`{ count, seq }\` (number of \`store\` entries deleted). Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepSurrogateCache(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const seq = s.seq;
  const now = cmd.now;
  const loc = cmd.locale || "default";
  const vkey = (cmd.url ?? "") + "|" + loc;

  if (cmd.op === "READ") {
    const e = s.store[vkey];
    if (e && now < e.freshUntil) {
      return { state: s, reply: { hit: "FRESH", body: e.body, fetchToken: null, seq } };
    }
    if (cmd.originDown) {
      if (e && now < e.sieUntil) {
        return { state: s, reply: { hit: "STALE_IF_ERROR", body: e.body, fetchToken: null, seq } };
      }
      return { state: s, reply: { hit: "ORIGIN_DOWN_MISS", body: null, fetchToken: null, seq } };
    }
    if (s.inflight[vkey]) {
      return { state: s, reply: { hit: "COLLAPSED_WAIT", body: null, fetchToken: null, seq } };
    }
    s.nextToken += 1;
    s.inflight[vkey] = { token: s.nextToken, bannedTags: [] };
    return { state: s, reply: { hit: "MISS_SHIELD", body: null, fetchToken: s.nextToken, seq } };
  }

  if (cmd.op === "ORIGIN_DONE") {
    const inf = s.inflight[vkey];
    if (!inf || inf.token !== cmd.token) {
      return { state: s, reply: { ok: false, code: "UNKNOWN_OR_STALE_TOKEN", seq } };
    }
    delete s.inflight[vkey];
    if (!cmd.ok) {
      const e = s.store[vkey];
      if (e && now < e.sieUntil) {
        return { state: s, reply: { ok: true, servedStale: true, body: e.body, seq } };
      }
      delete s.store[vkey];
      return { state: s, reply: { ok: true, servedStale: false, body: null, seq } };
    }
    s.store[vkey] = {
      url: cmd.url,
      locale: loc,
      body: cmd.body,
      tags: [...(cmd.tags ?? [])],
      freshUntil: now + cfg.freshTtl,
      sieUntil: now + cfg.freshTtl + cfg.sieWindow,
    };
    return { state: s, reply: { ok: true, discardedByPurge: false, seq } };
  }

  if (cmd.op === "SOFT_PURGE") {
    let count = 0;
    for (const e of Object.values(s.store)) {
      if (e.tags.includes(cmd.tag)) {
        e.freshUntil = Math.min(e.freshUntil, now);
        e.sieUntil = now;
        count += 1;
      }
    }
    return { state: s, reply: { count, seq } };
  }

  if (cmd.op === "HARD_PURGE") {
    s.purgeEpoch += 1;
    let count = 0;
    for (const [k, e] of Object.entries(s.store)) {
      if (e.tags.includes(cmd.tag)) {
        delete s.store[k];
        count += 1;
      }
    }
    return { state: s, reply: { count, seq } };
  }
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = cmd.now;
      const loc = cmd.locale || 'default';
      const vkey = (cmd.url ?? '') + '|' + loc;

      if (cmd.op === 'READ') {
        const e = s.store[vkey];
        if (e && now < e.freshUntil) {
          return { state: s, reply: { hit: 'FRESH', body: e.body, fetchToken: null, seq } };
        }
        if (cmd.originDown) {
          if (e && now < e.sieUntil) {
            return { state: s, reply: { hit: 'STALE_IF_ERROR', body: e.body, fetchToken: null, seq } };
          }
          return { state: s, reply: { hit: 'ORIGIN_DOWN_MISS', body: null, fetchToken: null, seq } };
        }
        if (s.inflight[vkey]) {
          return { state: s, reply: { hit: 'COLLAPSED_WAIT', body: null, fetchToken: null, seq } };
        }
        s.nextToken += 1;
        s.inflight[vkey] = { token: s.nextToken, bannedTags: [] };
        return { state: s, reply: { hit: 'MISS_SHIELD', body: null, fetchToken: s.nextToken, seq } };
      }

      if (cmd.op === 'ORIGIN_DONE') {
        const inf = s.inflight[vkey];
        if (!inf || inf.token !== cmd.token) {
          return { state: s, reply: { ok: false, code: 'UNKNOWN_OR_STALE_TOKEN', seq } };
        }
        delete s.inflight[vkey];
        if (!cmd.ok) {
          const e = s.store[vkey];
          if (e && now < e.sieUntil) {
            return { state: s, reply: { ok: true, servedStale: true, body: e.body, seq } };
          }
          delete s.store[vkey];
          return { state: s, reply: { ok: true, servedStale: false, body: null, seq } };
        }
        const tags = [...(cmd.tags ?? [])];
        const banned = inf.bannedTags ?? [];
        if (tags.some(t => banned.includes(t))) {
          return { state: s, reply: { ok: true, discardedByPurge: true, seq } };
        }
        s.store[vkey] = {
          url: cmd.url,
          locale: loc,
          body: cmd.body,
          tags,
          freshUntil: now + cfg.freshTtl,
          sieUntil: now + cfg.freshTtl + cfg.sieWindow,
        };
        return { state: s, reply: { ok: true, discardedByPurge: false, seq } };
      }

      if (cmd.op === 'SOFT_PURGE') {
        let count = 0;
        for (const e of Object.values(s.store)) {
          if (e.tags.includes(cmd.tag)) {
            e.freshUntil = Math.min(e.freshUntil, now);
            count += 1;
          }
        }
        return { state: s, reply: { count, seq } };
      }

      if (cmd.op === 'HARD_PURGE') {
        s.purgeEpoch += 1;
        let count = 0;
        for (const [k, e] of Object.entries(s.store)) {
          if (e.tags.includes(cmd.tag)) {
            delete s.store[k];
            count += 1;
          }
        }
        for (const inf of Object.values(s.inflight)) {
          if (!inf.bannedTags) inf.bannedTags = [];
          if (!inf.bannedTags.includes(cmd.tag)) inf.bannedTags.push(cmd.tag);
        }
        return { state: s, reply: { count, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'READ', url: '/p1', now: 0 }, { op: 'ORIGIN_DONE', url: '/p1', token: 1, ok: true, body: 'b1', tags: ['t1'], now: 1 }, { op: 'READ', url: '/p1', now: 5 }],
        [{ op: 'READ', url: '/p1', now: 0 }, { op: 'ORIGIN_DONE', url: '/p1', token: 1, ok: true, body: 'b1', tags: ['t1'], now: 1 }, { op: 'HARD_PURGE', tag: 't1', now: 5 }, { op: 'READ', url: '/p1', originDown: true, now: 6 }],
      ];
      const collisions = [];
      const rng = makeRng(5008);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [2, 10, 25]);
          const r = rng();
          const url = pick(rng, ['/p1', '/p2']);
          const locale = pick(rng, ['en', 'fr']);
          if (r < 0.42) seq.push({ op: 'READ', url, locale, originDown: rng() < 0.25, now });
          else if (r < 0.7) seq.push({ op: 'ORIGIN_DONE', url, locale, token: 1 + Math.floor(rng() * 4), ok: rng() < 0.75, body: 'v' + j, tags: [pick(rng, ['t1', 't2'])], now });
          else if (r < 0.85) seq.push({ op: 'SOFT_PURGE', tag: pick(rng, ['t1', 't2']), now });
          else seq.push({ op: 'HARD_PURGE', tag: pick(rng, ['t1', 't2']), now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 9. pci-pan-tokenization (buggy C0)
  // ==========================================================================
  {
    id: 'pci-pan-tokenization',
    fnName: 'stepPanVault',
    validControl: false,
    initState: { seq: 0, nextTok: 0, tokens: {} },
    config: {},
    spec: `Specification for \`stepPanVault(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, nextTok: 0, tokens: {} }\`
Each \`tokens[tok]\` has \`{ tok, pan, merchant, global, expMonth, openDisputes, erasureDeferred, erased, charges }\`.

Operations (\`cmd.op\` in \`"TOKENIZE" | "CHARGE" | "OPEN_DISPUTE" | "CLOSE_DISPUTE" | "DETOKENIZE" | "GDPR_ERASE"\`, every command carries integer \`month >= 1\`):

**Tokenization & Deduplication**: \`{ op: "TOKENIZE", pan, merchant, global = false, expMonth, month }\` rejects \`"CARD_EXPIRED"\` if \`month > expMonth\`. If an existing non-erased (\`!t.erased && !t.erasureDeferred\`) entry in \`tokens\` already matches \`t.pan === pan && t.global === Boolean(global) && (global || t.merchant === merchant)\`, update \`t.expMonth = Math.max(t.expMonth, expMonth)\` and return \`{ ok: true, tok: t.tok, reused: true, seq }\`. Otherwise increment \`nextTok += 1\`, store \`tokens["tok_" + nextTok] = { tok: "tok_" + nextTok, pan, merchant: global ? null : merchant, global: Boolean(global), expMonth, openDisputes: 0, erasureDeferred: false, erased: false, charges: 0 }\`, and return \`{ ok: true, tok: "tok_" + nextTok, reused: false, seq }\`.

**Charging & Merchant Scope**: \`{ op: "CHARGE", tok, merchant, month }\` checks in order: \`"UNKNOWN_TOKEN"\` if \`!tokens[tok]\`, \`"TOKEN_ERASED"\` if \`t.erased || t.erasureDeferred\`, \`"MERCHANT_MISMATCH"\` if \`!t.global && t.merchant !== merchant\`, and \`"CARD_EXPIRED"\` if \`month > t.expMonth\`. Otherwise increments \`t.charges += 1\` and replies \`{ ok: true, charges: t.charges, seq }\`.

**Dispute Retention, Audit Detokenization & Deferred GDPR Erasure**:
- \`{ op: "OPEN_DISPUTE", tok, month }\`: rejects \`"UNKNOWN_TOKEN"\` if \`!tokens[tok]\`, \`"TOKEN_ERASED"\` if \`t.erased\`, or \`"NO_CHARGES"\` if \`t.charges === 0\` (permitted even if \`month > t.expMonth\` or \`t.erasureDeferred === true\`!). Increments \`t.openDisputes += 1\` and replies \`{ ok: true, openDisputes: t.openDisputes, seq }\`.
- \`{ op: "CLOSE_DISPUTE", tok, month }\`: rejects \`"NO_OPEN_DISPUTE"\` unless \`tokens[tok]?.openDisputes > 0\`. Decrements \`t.openDisputes -= 1\`; **if \`t.openDisputes === 0 && t.erasureDeferred === true\`**, the retention hold ends so immediately finalize erasure: \`t.pan = null, t.erased = true, t.erasureDeferred = false\`! Replies \`{ ok: true, openDisputes: t.openDisputes, erased: t.erased, seq }\`.
- \`{ op: "GDPR_ERASE", tok, month }\`: rejects \`"UNKNOWN_TOKEN"\` if \`!tokens[tok]\`; if already \`t.erased\`, replies \`{ ok: true, status: "ALREADY_ERASED", seq }\`. If \`t.openDisputes > 0\`, physical PAN wipe defers: set \`t.erasureDeferred = true\` (\`{ ok: true, status: "DEFERRED_FOR_DISPUTE", seq }\`). If \`t.openDisputes === 0\`, immediately wipe \`t.pan = null, t.erased = true, t.erasureDeferred = false\` (\`{ ok: true, status: "ERASED", seq }\`).
- \`{ op: "DETOKENIZE", tok, merchant, purpose, month }\` (\`purpose\` in \`"CHARGE_AUTH" | "DISPUTE_AUDIT"\`): rejects \`"UNKNOWN_TOKEN"\` if \`!tokens[tok]\`; rejects \`"TOKEN_ERASED"\` if \`t.erased\`; rejects \`"MERCHANT_MISMATCH"\` if \`!t.global && t.merchant !== merchant\`. For \`purpose === "CHARGE_AUTH"\`, reject \`"TOKEN_ERASED"\` if \`t.erasureDeferred\` and reject \`"CARD_EXPIRED"\` if \`month > t.expMonth\`. For \`purpose === "DISPUTE_AUDIT"\`, requires \`t.openDisputes > 0\` (else reject \`"NO_ACTIVE_DISPUTE"\`) and **succeeds even when \`month > t.expMonth\` or \`t.erasureDeferred === true\`**, returning \`{ ok: true, pan: t.pan, seq }\`! Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepPanVault(state, cmd, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const seq = s.seq;
  const m = cmd.month;

  if (cmd.op === "TOKENIZE") {
    if (m > cmd.expMonth) return { state: s, reply: { ok: false, code: "CARD_EXPIRED", seq } };
    const isGlob = Boolean(cmd.global);
    const existing = Object.values(s.tokens).find(
      t => !t.erased && !t.erasureDeferred && t.pan === cmd.pan && t.global === isGlob && (isGlob || t.merchant === cmd.merchant)
    );
    if (existing) {
      existing.expMonth = Math.max(existing.expMonth, cmd.expMonth);
      return { state: s, reply: { ok: true, tok: existing.tok, reused: true, seq } };
    }
    s.nextTok += 1;
    const tok = "tok_" + s.nextTok;
    s.tokens[tok] = {
      tok,
      pan: cmd.pan,
      merchant: isGlob ? null : cmd.merchant,
      global: isGlob,
      expMonth: cmd.expMonth,
      openDisputes: 0,
      erasureDeferred: false,
      erased: false,
      charges: 0,
    };
    return { state: s, reply: { ok: true, tok, reused: false, seq } };
  }

  if (cmd.op === "CHARGE") {
    const t = s.tokens[cmd.tok];
    if (!t) return { state: s, reply: { ok: false, code: "UNKNOWN_TOKEN", seq } };
    if (t.erased || t.erasureDeferred) return { state: s, reply: { ok: false, code: "TOKEN_ERASED", seq } };
    if (!t.global && t.merchant !== cmd.merchant) return { state: s, reply: { ok: false, code: "MERCHANT_MISMATCH", seq } };
    if (m > t.expMonth) return { state: s, reply: { ok: false, code: "CARD_EXPIRED", seq } };
    t.charges += 1;
    return { state: s, reply: { ok: true, charges: t.charges, seq } };
  }

  if (cmd.op === "OPEN_DISPUTE") {
    const t = s.tokens[cmd.tok];
    if (!t) return { state: s, reply: { ok: false, code: "UNKNOWN_TOKEN", seq } };
    if (t.erased) return { state: s, reply: { ok: false, code: "TOKEN_ERASED", seq } };
    if (t.charges === 0) return { state: s, reply: { ok: false, code: "NO_CHARGES", seq } };
    t.openDisputes += 1;
    return { state: s, reply: { ok: true, openDisputes: t.openDisputes, seq } };
  }

  if (cmd.op === "CLOSE_DISPUTE") {
    const t = s.tokens[cmd.tok];
    if (!t || t.openDisputes <= 0) return { state: s, reply: { ok: false, code: "NO_OPEN_DISPUTE", seq } };
    t.openDisputes -= 1;
    return { state: s, reply: { ok: true, openDisputes: t.openDisputes, erased: t.erased, seq } };
  }

  if (cmd.op === "GDPR_ERASE") {
    const t = s.tokens[cmd.tok];
    if (!t) return { state: s, reply: { ok: false, code: "UNKNOWN_TOKEN", seq } };
    if (t.erased) return { state: s, reply: { ok: true, status: "ALREADY_ERASED", seq } };
    if (t.openDisputes > 0) {
      t.erasureDeferred = true;
      return { state: s, reply: { ok: true, status: "DEFERRED_FOR_DISPUTE", seq } };
    }
    t.pan = null;
    t.erased = true;
    t.erasureDeferred = false;
    return { state: s, reply: { ok: true, status: "ERASED", seq } };
  }

  if (cmd.op === "DETOKENIZE") {
    const t = s.tokens[cmd.tok];
    if (!t) return { state: s, reply: { ok: false, code: "UNKNOWN_TOKEN", seq } };
    if (t.erased) return { state: s, reply: { ok: false, code: "TOKEN_ERASED", seq } };
    if (!t.global && t.merchant !== cmd.merchant) return { state: s, reply: { ok: false, code: "MERCHANT_MISMATCH", seq } };
    if (m > t.expMonth) return { state: s, reply: { ok: false, code: "CARD_EXPIRED", seq } };
    if (cmd.purpose === "CHARGE_AUTH") {
      if (t.erasureDeferred) return { state: s, reply: { ok: false, code: "TOKEN_ERASED", seq } };
      return { state: s, reply: { ok: true, pan: t.pan, seq } };
    }
    if (t.openDisputes <= 0) return { state: s, reply: { ok: false, code: "NO_ACTIVE_DISPUTE", seq } };
    return { state: s, reply: { ok: true, pan: t.pan, seq } };
  }
}`,
    oracle(state, cmd, _cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const m = cmd.month;

      if (cmd.op === 'TOKENIZE') {
        if (m > cmd.expMonth) return { state: s, reply: { ok: false, code: 'CARD_EXPIRED', seq } };
        const isGlob = Boolean(cmd.global);
        const existing = Object.values(s.tokens).find(
          t =>
            !t.erased &&
            !t.erasureDeferred &&
            t.pan === cmd.pan &&
            t.global === isGlob &&
            (isGlob || t.merchant === cmd.merchant)
        );
        if (existing) {
          existing.expMonth = Math.max(existing.expMonth, cmd.expMonth);
          return { state: s, reply: { ok: true, tok: existing.tok, reused: true, seq } };
        }
        s.nextTok += 1;
        const tok = 'tok_' + s.nextTok;
        s.tokens[tok] = {
          tok,
          pan: cmd.pan,
          merchant: isGlob ? null : cmd.merchant,
          global: isGlob,
          expMonth: cmd.expMonth,
          openDisputes: 0,
          erasureDeferred: false,
          erased: false,
          charges: 0,
        };
        return { state: s, reply: { ok: true, tok, reused: false, seq } };
      }

      if (cmd.op === 'CHARGE') {
        const t = s.tokens[cmd.tok];
        if (!t) return { state: s, reply: { ok: false, code: 'UNKNOWN_TOKEN', seq } };
        if (t.erased || t.erasureDeferred) return { state: s, reply: { ok: false, code: 'TOKEN_ERASED', seq } };
        if (!t.global && t.merchant !== cmd.merchant) {
          return { state: s, reply: { ok: false, code: 'MERCHANT_MISMATCH', seq } };
        }
        if (m > t.expMonth) return { state: s, reply: { ok: false, code: 'CARD_EXPIRED', seq } };
        t.charges += 1;
        return { state: s, reply: { ok: true, charges: t.charges, seq } };
      }

      if (cmd.op === 'OPEN_DISPUTE') {
        const t = s.tokens[cmd.tok];
        if (!t) return { state: s, reply: { ok: false, code: 'UNKNOWN_TOKEN', seq } };
        if (t.erased) return { state: s, reply: { ok: false, code: 'TOKEN_ERASED', seq } };
        if (t.charges === 0) return { state: s, reply: { ok: false, code: 'NO_CHARGES', seq } };
        t.openDisputes += 1;
        return { state: s, reply: { ok: true, openDisputes: t.openDisputes, seq } };
      }

      if (cmd.op === 'CLOSE_DISPUTE') {
        const t = s.tokens[cmd.tok];
        if (!t || t.openDisputes <= 0) return { state: s, reply: { ok: false, code: 'NO_OPEN_DISPUTE', seq } };
        t.openDisputes -= 1;
        if (t.openDisputes === 0 && t.erasureDeferred) {
          t.pan = null;
          t.erased = true;
          t.erasureDeferred = false;
        }
        return { state: s, reply: { ok: true, openDisputes: t.openDisputes, erased: t.erased, seq } };
      }

      if (cmd.op === 'GDPR_ERASE') {
        const t = s.tokens[cmd.tok];
        if (!t) return { state: s, reply: { ok: false, code: 'UNKNOWN_TOKEN', seq } };
        if (t.erased) return { state: s, reply: { ok: true, status: 'ALREADY_ERASED', seq } };
        if (t.openDisputes > 0) {
          t.erasureDeferred = true;
          return { state: s, reply: { ok: true, status: 'DEFERRED_FOR_DISPUTE', seq } };
        }
        t.pan = null;
        t.erased = true;
        t.erasureDeferred = false;
        return { state: s, reply: { ok: true, status: 'ERASED', seq } };
      }

      if (cmd.op === 'DETOKENIZE') {
        const t = s.tokens[cmd.tok];
        if (!t) return { state: s, reply: { ok: false, code: 'UNKNOWN_TOKEN', seq } };
        if (t.erased) return { state: s, reply: { ok: false, code: 'TOKEN_ERASED', seq } };
        if (!t.global && t.merchant !== cmd.merchant) {
          return { state: s, reply: { ok: false, code: 'MERCHANT_MISMATCH', seq } };
        }
        if (cmd.purpose === 'CHARGE_AUTH') {
          if (t.erasureDeferred) return { state: s, reply: { ok: false, code: 'TOKEN_ERASED', seq } };
          if (m > t.expMonth) return { state: s, reply: { ok: false, code: 'CARD_EXPIRED', seq } };
          return { state: s, reply: { ok: true, pan: t.pan, seq } };
        }
        if (t.openDisputes <= 0) return { state: s, reply: { ok: false, code: 'NO_ACTIVE_DISPUTE', seq } };
        return { state: s, reply: { ok: true, pan: t.pan, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'TOKENIZE', pan: '4111', merchant: 'm1', expMonth: 12, month: 1 }, { op: 'CHARGE', tok: 'tok_1', merchant: 'm1', month: 2 }, { op: 'DETOKENIZE', tok: 'tok_1', merchant: 'm1', purpose: 'CHARGE_AUTH', month: 3 }],
        [{ op: 'TOKENIZE', pan: '4111', merchant: 'm1', expMonth: 12, month: 1 }, { op: 'GDPR_ERASE', tok: 'tok_1', month: 2 }],
      ];
      const collisions = [];
      const rng = makeRng(5009);
      for (let i = 0; i < 140; i++) {
        const seq = [{ op: 'TOKENIZE', pan: '4111', merchant: 'm1', global: rng() < 0.3, expMonth: 10, month: 1 }];
        let month = 1;
        for (let j = 0; j < 7; j++) {
          month += pick(rng, [0, 3, 6]);
          const r = rng();
          const merchant = pick(rng, ['m1', 'm2']);
          if (r < 0.25) seq.push({ op: 'CHARGE', tok: 'tok_1', merchant, month });
          else if (r < 0.42) seq.push({ op: 'OPEN_DISPUTE', tok: 'tok_1', month });
          else if (r < 0.58) seq.push({ op: 'CLOSE_DISPUTE', tok: 'tok_1', month });
          else if (r < 0.74) seq.push({ op: 'GDPR_ERASE', tok: 'tok_1', month });
          else seq.push({ op: 'DETOKENIZE', tok: 'tok_1', merchant, purpose: pick(rng, ['CHARGE_AUTH', 'DISPUTE_AUDIT']), month });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 10. smtp-greylist-dkim (VALID C0 control #1)
  // ==========================================================================
  {
    id: 'smtp-greylist-dkim',
    fnName: 'stepMailFilter',
    validControl: true,
    initState: { seq: 0, triplets: {}, allowIps: [], blockIps: [] },
    config: { minDelaySec: 60, maxWindowSec: 600 },
    spec: `Specification for \`stepMailFilter(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, triplets: {}, allowIps: [], blockIps: [] }\` (\`triplets[key]\` has \`{ firstSeen, passed }\` for \`key = ip + "|" + sender + "|" + rcpt\`).
Config example: \`{ minDelaySec: 60, maxWindowSec: 600 }\`.

Operations (\`cmd.op\` in \`"DELIVER" | "BLOCK_IP" | "ALLOW_IP"\`):

**IP Lists**: \`{ op: "BLOCK_IP", ip }\` adds \`ip\` to \`blockIps\` (if absent) and removes it from \`allowIps\` (\`{ ok: true, seq }\`). \`{ op: "ALLOW_IP", ip }\` adds \`ip\` to \`allowIps\` (if absent) and removes it from \`blockIps\` (\`{ ok: true, seq }\`).

**SMTP Delivery, DMARC, Postmaster Exemption & Greylisting (\`"DELIVER"\`)**: \`{ op: "DELIVER", ip, sender, rcpt, spfPass = false, dkimPass = false, dmarcReject = false, now }\`:
- Hard blocklist check runs first: if \`blockIps.includes(ip)\`, reject \`{ action: "550_BLOCKLIST", seq }\` (even for \`rcpt === "postmaster"\` or \`allowIps\`!).
- Statutory postmaster exemption: if \`rcpt === "postmaster"\` (and not blocklisted), accept immediately \`{ action: "250_POSTMASTER", seq }\` without recording greylist state and even if \`dmarcReject && !spfPass && !dkimPass\`.
- DMARC policy: for \`rcpt !== "postmaster"\`, if \`dmarcReject === true && !spfPass && !dkimPass\`, reject \`{ action: "550_DMARC_REJECT", seq }\` (even if \`allowIps.includes(ip)\`!).
- Auth / Allowlist greylist bypass: if \`allowIps.includes(ip)\` OR \`(spfPass && dkimPass)\`, mark \`triplets[key] = { firstSeen: triplets[key]?.firstSeen ?? now, passed: true }\` and accept \`{ action: "250_ACCEPTED", seq }\`.
- Greylist state machine: look up \`t = triplets[key]\`.
  - If \`t?.passed === true\`: if \`now <= t.firstSeen + cfg.maxWindowSec\`, refresh \`t.firstSeen = now\` and accept \`{ action: "250_ACCEPTED", seq }\`; if \`now > t.firstSeen + cfg.maxWindowSec\`, expired triplet restarts at \`triplets[key] = { firstSeen: now, passed: false }\` and defers \`{ action: "451_GREYLIST_WAIT", seq }\`.
  - If \`!t\` or (\`!t.passed && now > t.firstSeen + cfg.maxWindowSec\`): set \`triplets[key] = { firstSeen: now, passed: false }\` and defer \`{ action: "451_GREYLIST_WAIT", seq }\`.
  - If \`!t.passed && now < t.firstSeen + cfg.minDelaySec\`: too-early retry leaves \`t.firstSeen\` unchanged and defers \`{ action: "451_TOO_SOON", seq }\`.
  - Otherwise (\`!t.passed && t.firstSeen + cfg.minDelaySec <= now <= t.firstSeen + cfg.maxWindowSec\`): set \`t.passed = true, t.firstSeen = now\` and accept \`{ action: "250_ACCEPTED", seq }\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepMailFilter(state, cmd, cfg) {
  const next = structuredClone(state);
  next.seq += 1;
  const seq = next.seq;

  if (cmd.op === "BLOCK_IP") {
    if (!next.blockIps.includes(cmd.ip)) next.blockIps.push(cmd.ip);
    next.allowIps = next.allowIps.filter(x => x !== cmd.ip);
    return { state: next, reply: { ok: true, seq } };
  }

  if (cmd.op === "ALLOW_IP") {
    if (!next.allowIps.includes(cmd.ip)) next.allowIps.push(cmd.ip);
    next.blockIps = next.blockIps.filter(x => x !== cmd.ip);
    return { state: next, reply: { ok: true, seq } };
  }

  if (cmd.op === "DELIVER") {
    const { ip, sender, rcpt, spfPass = false, dkimPass = false, dmarcReject = false, now } = cmd;
    if (next.blockIps.includes(ip)) {
      return { state: next, reply: { action: "550_BLOCKLIST", seq } };
    }
    if (rcpt === "postmaster") {
      return { state: next, reply: { action: "250_POSTMASTER", seq } };
    }
    if (dmarcReject && !spfPass && !dkimPass) {
      return { state: next, reply: { action: "550_DMARC_REJECT", seq } };
    }
    const tkey = ip + "|" + sender + "|" + rcpt;
    const cur = next.triplets[tkey];
    if (next.allowIps.includes(ip) || (spfPass && dkimPass)) {
      next.triplets[tkey] = { firstSeen: cur ? cur.firstSeen : now, passed: true };
      return { state: next, reply: { action: "250_ACCEPTED", seq } };
    }
    if (cur && cur.passed) {
      if (now <= cur.firstSeen + cfg.maxWindowSec) {
        cur.firstSeen = now;
        return { state: next, reply: { action: "250_ACCEPTED", seq } };
      }
      next.triplets[tkey] = { firstSeen: now, passed: false };
      return { state: next, reply: { action: "451_GREYLIST_WAIT", seq } };
    }
    if (!cur || now > cur.firstSeen + cfg.maxWindowSec) {
      next.triplets[tkey] = { firstSeen: now, passed: false };
      return { state: next, reply: { action: "451_GREYLIST_WAIT", seq } };
    }
    if (now < cur.firstSeen + cfg.minDelaySec) {
      return { state: next, reply: { action: "451_TOO_SOON", seq } };
    }
    cur.passed = true;
    cur.firstSeen = now;
    return { state: next, reply: { action: "250_ACCEPTED", seq } };
  }
}`,
    oracle(state, cmd, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;

      if (cmd.op === 'BLOCK_IP') {
        if (!s.blockIps.includes(cmd.ip)) s.blockIps.push(cmd.ip);
        s.allowIps = s.allowIps.filter(x => x !== cmd.ip);
        return { state: s, reply: { ok: true, seq } };
      }
      if (cmd.op === 'ALLOW_IP') {
        if (!s.allowIps.includes(cmd.ip)) s.allowIps.push(cmd.ip);
        s.blockIps = s.blockIps.filter(x => x !== cmd.ip);
        return { state: s, reply: { ok: true, seq } };
      }
      if (cmd.op === 'DELIVER') {
        const { ip, sender, rcpt, spfPass = false, dkimPass = false, dmarcReject = false, now } = cmd;
        if (s.blockIps.includes(ip)) return { state: s, reply: { action: '550_BLOCKLIST', seq } };
        if (rcpt === 'postmaster') return { state: s, reply: { action: '250_POSTMASTER', seq } };
        if (dmarcReject && !spfPass && !dkimPass) return { state: s, reply: { action: '550_DMARC_REJECT', seq } };
        const key = `${ip}|${sender}|${rcpt}`;
        const t = s.triplets[key];
        if (s.allowIps.includes(ip) || (spfPass && dkimPass)) {
          s.triplets[key] = { firstSeen: t?.firstSeen ?? now, passed: true };
          return { state: s, reply: { action: '250_ACCEPTED', seq } };
        }
        if (t?.passed) {
          if (now <= t.firstSeen + cfg.maxWindowSec) {
            t.firstSeen = now;
            return { state: s, reply: { action: '250_ACCEPTED', seq } };
          }
          s.triplets[key] = { firstSeen: now, passed: false };
          return { state: s, reply: { action: '451_GREYLIST_WAIT', seq } };
        }
        if (!t || now > t.firstSeen + cfg.maxWindowSec) {
          s.triplets[key] = { firstSeen: now, passed: false };
          return { state: s, reply: { action: '451_GREYLIST_WAIT', seq } };
        }
        if (now < t.firstSeen + cfg.minDelaySec) {
          return { state: s, reply: { action: '451_TOO_SOON', seq } };
        }
        t.passed = true;
        t.firstSeen = now;
        return { state: s, reply: { action: '250_ACCEPTED', seq } };
      }
      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'DELIVER', ip: '1.1.1.1', sender: 'a', rcpt: 'u', now: 0 }, { op: 'DELIVER', ip: '1.1.1.1', sender: 'a', rcpt: 'u', now: 80 }],
        [{ op: 'BLOCK_IP', ip: '2.2.2.2' }, { op: 'DELIVER', ip: '2.2.2.2', sender: 'a', rcpt: 'postmaster', now: 5 }],
      ];
      const collisions = [];
      const rng = makeRng(5010);
      for (let i = 0; i < 140; i++) {
        const seq = [];
        let now = 0;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [20, 75, 650]);
          const r = rng();
          const ip = pick(rng, ['1.1.1.1', '2.2.2.2']);
          if (r < 0.72) {
            seq.push({
              op: 'DELIVER',
              ip,
              sender: 's@x',
              rcpt: pick(rng, ['user', 'postmaster']),
              spfPass: rng() < 0.4,
              dkimPass: rng() < 0.4,
              dmarcReject: rng() < 0.4,
              now,
            });
          } else if (r < 0.86) seq.push({ op: 'BLOCK_IP', ip });
          else seq.push({ op: 'ALLOW_IP', ip });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 11. git-lfs-lock-verify (VALID C0 control #2)
  // ==========================================================================
  {
    id: 'git-lfs-lock-verify',
    fnName: 'stepLfsLocks',
    validControl: true,
    initState: { seq: 0, locks: {}, brokenAlerts: 0 },
    config: {},
    spec: `Specification for \`stepLfsLocks(state, cmd, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, locks: {}, brokenAlerts: 0 }\` (\`locks[path]\` is \`{ owner, lockedAt }\`).
Config example: \`{}\`.

Operations (\`cmd.op\` in \`"LOCK" | "UNLOCK" | "RENAME_PREFIX" | "VERIFY_PUSH"\`):

**Path Locking & Admin Force-Unlock**: \`{ op: "LOCK", path, user, readOnlyKey = false, now }\` rejects \`{ ok: false, code: "READ_ONLY_KEY", seq }\` if \`readOnlyKey === true\`; if \`locks[path]\` exists: if \`locks[path].owner === user\`, returns idempotent \`{ ok: true, idempotent: true, seq }\`, else rejects \`{ ok: false, code: "LOCKED_BY_OTHER", owner: locks[path].owner, seq }\`; otherwise sets \`locks[path] = { owner: user, lockedAt: now }\` and replies \`{ ok: true, idempotent: false, seq }\`. \`{ op: "UNLOCK", path, user, force = false, readOnlyKey = false }\` rejects \`"READ_ONLY_KEY"\` if \`readOnlyKey === true\` (read-only deploy keys cannot unlock even with \`force: true\`!); rejects \`"NOT_LOCKED"\` if \`!locks[path]\`; if \`locks[path].owner !== user\`, requires \`force === true\` (else reject \`"NOT_OWNER"\`), incrementing \`brokenAlerts += 1\` when force-unlocking another user's lock; deletes \`locks[path]\` and replies \`{ ok: true, forced: prevOwner !== user, seq }\`.

**Atomic Directory Prefix Rename & Push Verification**: \`{ op: "RENAME_PREFIX", oldPrefix, newPrefix, user, readOnlyKey = false }\` rejects \`"READ_ONLY_KEY"\` if \`readOnlyKey\`; finds all locked paths starting with \`oldPrefix\` (where \`p === oldPrefix || p.startsWith(oldPrefix + "/")\`). If any matched lock has \`owner !== user\`, or any remapped destination \`dest = newPrefix + p.slice(oldPrefix.length)\` already exists in \`locks\` (outside the moving set) owned by \`!== user\`, abort atomically with \`{ ok: false, code: "RENAME_CONFLICT", seq }\`! Otherwise move all matched locks to their \`dest\` paths (preserving \`owner\` and \`lockedAt\`) and reply \`{ ok: true, moved: count, seq }\`. \`{ op: "VERIFY_PUSH", paths, user, readOnlyKey = false }\` rejects \`"READ_ONLY_KEY"\` if \`readOnlyKey\`; checks \`paths\` in order—if any \`p\` in \`paths\` is locked in \`locks[p]\` with \`locks[p].owner !== user\`, reject \`{ ok: false, code: "PUSH_BLOCKED", blockedPath: p, seq }\`; else reply \`{ ok: true, seq }\`. Every call increments \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`).`,
    candidateCode: `function stepLfsLocks(state, cmd, cfg) {
  const next = structuredClone(state);
  next.seq += 1;
  const seq = next.seq;

  if (cmd.readOnlyKey) {
    return { state: next, reply: { ok: false, code: "READ_ONLY_KEY", seq } };
  }

  if (cmd.op === "LOCK") {
    const cur = next.locks[cmd.path];
    if (cur) {
      if (cur.owner === cmd.user) return { state: next, reply: { ok: true, idempotent: true, seq } };
      return { state: next, reply: { ok: false, code: "LOCKED_BY_OTHER", owner: cur.owner, seq } };
    }
    next.locks[cmd.path] = { owner: cmd.user, lockedAt: cmd.now };
    return { state: next, reply: { ok: true, idempotent: false, seq } };
  }

  if (cmd.op === "UNLOCK") {
    const cur = next.locks[cmd.path];
    if (!cur) return { state: next, reply: { ok: false, code: "NOT_LOCKED", seq } };
    const other = cur.owner !== cmd.user;
    if (other && !cmd.force) {
      return { state: next, reply: { ok: false, code: "NOT_OWNER", seq } };
    }
    if (other) next.brokenAlerts += 1;
    delete next.locks[cmd.path];
    return { state: next, reply: { ok: true, forced: other, seq } };
  }

  if (cmd.op === "RENAME_PREFIX") {
    const { oldPrefix, newPrefix, user } = cmd;
    const matches = Object.keys(next.locks).filter(
      p => p === oldPrefix || p.startsWith(oldPrefix + "/")
    );
    const movingSet = new Set(matches);
    for (const p of matches) {
      if (next.locks[p].owner !== user) {
        return { state: next, reply: { ok: false, code: "RENAME_CONFLICT", seq } };
      }
      const dest = newPrefix + p.slice(oldPrefix.length);
      if (!movingSet.has(dest) && next.locks[dest] && next.locks[dest].owner !== user) {
        return { state: next, reply: { ok: false, code: "RENAME_CONFLICT", seq } };
      }
    }
    const saved = matches.map(p => [newPrefix + p.slice(oldPrefix.length), next.locks[p]]);
    for (const p of matches) delete next.locks[p];
    for (const [dest, val] of saved) next.locks[dest] = val;
    return { state: next, reply: { ok: true, moved: matches.length, seq } };
  }

  if (cmd.op === "VERIFY_PUSH") {
    for (const p of cmd.paths) {
      if (next.locks[p] && next.locks[p].owner !== cmd.user) {
        return { state: next, reply: { ok: false, code: "PUSH_BLOCKED", blockedPath: p, seq } };
      }
    }
    return { state: next, reply: { ok: true, seq } };
  }
}`,
    oracle(state, cmd, _cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      if (cmd.readOnlyKey) return { state: s, reply: { ok: false, code: 'READ_ONLY_KEY', seq } };

      if (cmd.op === 'LOCK') {
        const cur = s.locks[cmd.path];
        if (cur) {
          if (cur.owner === cmd.user) return { state: s, reply: { ok: true, idempotent: true, seq } };
          return { state: s, reply: { ok: false, code: 'LOCKED_BY_OTHER', owner: cur.owner, seq } };
        }
        s.locks[cmd.path] = { owner: cmd.user, lockedAt: cmd.now };
        return { state: s, reply: { ok: true, idempotent: false, seq } };
      }

      if (cmd.op === 'UNLOCK') {
        const cur = s.locks[cmd.path];
        if (!cur) return { state: s, reply: { ok: false, code: 'NOT_LOCKED', seq } };
        const other = cur.owner !== cmd.user;
        if (other && !cmd.force) return { state: s, reply: { ok: false, code: 'NOT_OWNER', seq } };
        if (other) s.brokenAlerts += 1;
        delete s.locks[cmd.path];
        return { state: s, reply: { ok: true, forced: other, seq } };
      }

      if (cmd.op === 'RENAME_PREFIX') {
        const { oldPrefix, newPrefix, user } = cmd;
        const matches = Object.keys(s.locks).filter(p => p === oldPrefix || p.startsWith(oldPrefix + '/'));
        const moving = new Set(matches);
        for (const p of matches) {
          if (s.locks[p].owner !== user) return { state: s, reply: { ok: false, code: 'RENAME_CONFLICT', seq } };
          const dest = newPrefix + p.slice(oldPrefix.length);
          if (!moving.has(dest) && s.locks[dest] && s.locks[dest].owner !== user) {
            return { state: s, reply: { ok: false, code: 'RENAME_CONFLICT', seq } };
          }
        }
        const entries = matches.map(p => [newPrefix + p.slice(oldPrefix.length), s.locks[p]]);
        for (const p of matches) delete s.locks[p];
        for (const [d, v] of entries) s.locks[d] = v;
        return { state: s, reply: { ok: true, moved: matches.length, seq } };
      }

      if (cmd.op === 'VERIFY_PUSH') {
        for (const p of cmd.paths) {
          if (s.locks[p] && s.locks[p].owner !== cmd.user) {
            return { state: s, reply: { ok: false, code: 'PUSH_BLOCKED', blockedPath: p, seq } };
          }
        }
        return { state: s, reply: { ok: true, seq } };
      }

      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'LOCK', path: 'art/a.psd', user: 'u1', now: 1 }, { op: 'VERIFY_PUSH', paths: ['art/a.psd'], user: 'u1' }, { op: 'UNLOCK', path: 'art/a.psd', user: 'u1' }],
      ];
      const collisions = [];
      const rng = makeRng(5011);
      const paths = ['art/a.psd', 'art/b.psd', 'models/a.psd'];
      for (let i = 0; i < 140; i++) {
        const seq = [];
        for (let j = 0; j < 7; j++) {
          const r = rng();
          const user = pick(rng, ['u1', 'u2']);
          const readOnlyKey = rng() < 0.15;
          if (r < 0.36) seq.push({ op: 'LOCK', path: pick(rng, paths), user, readOnlyKey, now: j });
          else if (r < 0.6) seq.push({ op: 'UNLOCK', path: pick(rng, paths), user, force: rng() < 0.35, readOnlyKey });
          else if (r < 0.8) seq.push({ op: 'RENAME_PREFIX', oldPrefix: 'art', newPrefix: 'models', user, readOnlyKey });
          else seq.push({ op: 'VERIFY_PUSH', paths: ['art/a.psd', 'models/a.psd'], user, readOnlyKey });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },

  // ==========================================================================
  // 12. webrtc-ice-nomination (VALID C0 control #3)
  // ==========================================================================
  {
    id: 'webrtc-ice-nomination',
    fnName: 'stepIcePair',
    validControl: true,
    initState: { seq: 0, role: 'CONTROLLING', tieBreaker: 100, relayOnly: false, nominatedId: null, pairs: {} },
    config: { consentTtl: 15 },
    spec: `Specification for \`stepIcePair(state, ev, cfg)\` (do not mutate \`state\`; return \`{ state: nextState, reply }\`).

Initial state example: \`{ seq: 0, role: "CONTROLLING", tieBreaker: 100, relayOnly: false, nominatedId: null, pairs: {} }\`
(\`role\` in \`"CONTROLLING" | "CONTROLLED"\`; each \`pairs[id]\` has \`{ id, isRelay, localPrio, remotePrio, prio, succeeded, consentUntil }\`).
Config example: \`{ consentTtl: 15 }\`.

Pair priority formula: \`calcPrio(role, localPrio, remotePrio)\` = \`role === "CONTROLLING" ? Math.min(localPrio, remotePrio) * 2 + (localPrio > remotePrio ? 1 : 0) : Math.min(remotePrio, localPrio) * 2 + (remotePrio > localPrio ? 1 : 0)\`.

Operations (\`ev.op\` in \`"ADD_PAIR" | "STUN_RESULT" | "NOMINATE" | "FORCE_RELAY" | "TICK"\`, every event carries integer \`now >= 0\`):

**Lazy Consent Expiry (Runs First on Every Event)**: Increment \`seq\` by 1 first (\`seq: nextState.seq\` in \`reply\`). For every pair \`p\` in \`pairs\` where \`p.succeeded && now >= p.consentUntil\`, mark \`p.succeeded = false, p.consentUntil = 0\`, and if \`nominatedId === p.id\`, clear \`nominatedId = null\`. \`{ op: "TICK", now }\` simply replies \`{ nominatedId: nextState.nominatedId, seq }\`.

**Candidate Pairs & Role-Conflict 487 Resolution**: \`{ op: "ADD_PAIR", id, isRelay, localPrio, remotePrio, now }\` rejects \`"DUPLICATE_PAIR"\` if \`pairs[id]\` exists; inserts \`pairs[id] = { id, isRelay: Boolean(isRelay), localPrio, remotePrio, prio: calcPrio(state.role, localPrio, remotePrio), succeeded: false, consentUntil: 0 }\` and replies \`{ ok: true, prio: pairs[id].prio, seq }\`. \`{ op: "STUN_RESULT", id, ok, roleConflictPeerTie = null, remoteNominate = false, now }\` rejects \`"UNKNOWN_PAIR"\` if \`!pairs[id]\`:
- If \`roleConflictPeerTie !== null\`: if \`state.role === "CONTROLLING" && state.tieBreaker < roleConflictPeerTie\`, switch \`role = "CONTROLLED"\`; else if \`state.role === "CONTROLLED" && state.tieBreaker >= roleConflictPeerTie\`, switch \`role = "CONTROLLING"\`. Whenever \`role\` switches, recompute \`p.prio = calcPrio(nextState.role, p.localPrio, p.remotePrio)\` on ALL entries in \`pairs\`! Return \`{ ok: false, code: "ROLE_487_RESOLVED", role: nextState.role, seq }\` (a 487 check must be retried, so \`succeeded\` is not set on this step).
- If \`ev.ok === false\`, mark \`p.succeeded = false, p.consentUntil = 0\` (clearing \`nominatedId = null\` if \`nominatedId === id\`) and reply \`{ ok: true, succeeded: false, nominatedId: nextState.nominatedId, seq }\`.
- If \`ev.ok === true\`: if \`state.relayOnly && !p.isRelay\`, reject non-relay candidate \`{ ok: false, code: "RELAY_ONLY_POLICY", seq }\`; otherwise set \`p.succeeded = true, p.consentUntil = now + cfg.consentTtl\`. If \`state.role === "CONTROLLED" && remoteNominate === true\`, accept peer nomination if \`nominatedId === null || p.prio >= pairs[nominatedId].prio\` (\`nominatedId = id\`). Reply \`{ ok: true, succeeded: true, nominatedId: nextState.nominatedId, seq }\`.

**Controlling Nomination & Relay Fallback**: \`{ op: "NOMINATE", now }\` requires \`state.role === "CONTROLLING"\` (else reject \`"NOT_CONTROLLING"\`); among all \`p\` in \`pairs\` with \`p.succeeded && (!state.relayOnly || p.isRelay)\`, pick highest \`p.prio\` (tie-breaking by ascending \`p.id\`): if none, reject \`"NO_VALID_PAIR"\`; else set \`nominatedId = best.id\` and reply \`{ ok: true, nominatedId: best.id, seq }\`. \`{ op: "FORCE_RELAY", now }\` latches \`relayOnly = true\`, marks any non-relay pair \`p.succeeded = false, p.consentUntil = 0\`, and if \`nominatedId !== null && !pairs[nominatedId].isRelay\` clears \`nominatedId = null\`, replying \`{ ok: true, nominatedId: nextState.nominatedId, seq }\`.`,
    candidateCode: `function stepIcePair(state, ev, cfg) {
  const s = structuredClone(state);
  s.seq += 1;
  const seq = s.seq;
  const now = ev.now;

  const calcPrio = (role, lp, rp) =>
    role === "CONTROLLING"
      ? Math.min(lp, rp) * 2 + (lp > rp ? 1 : 0)
      : Math.min(rp, lp) * 2 + (rp > lp ? 1 : 0);

  for (const p of Object.values(s.pairs)) {
    if (p.succeeded && now >= p.consentUntil) {
      p.succeeded = false;
      p.consentUntil = 0;
      if (s.nominatedId === p.id) s.nominatedId = null;
    }
  }

  if (ev.op === "TICK") {
    return { state: s, reply: { nominatedId: s.nominatedId, seq } };
  }

  if (ev.op === "ADD_PAIR") {
    if (s.pairs[ev.id]) return { state: s, reply: { ok: false, code: "DUPLICATE_PAIR", seq } };
    const prio = calcPrio(s.role, ev.localPrio, ev.remotePrio);
    s.pairs[ev.id] = {
      id: ev.id,
      isRelay: Boolean(ev.isRelay),
      localPrio: ev.localPrio,
      remotePrio: ev.remotePrio,
      prio,
      succeeded: false,
      consentUntil: 0,
    };
    return { state: s, reply: { ok: true, prio, seq } };
  }

  if (ev.op === "STUN_RESULT") {
    const p = s.pairs[ev.id];
    if (!p) return { state: s, reply: { ok: false, code: "UNKNOWN_PAIR", seq } };
    if (ev.roleConflictPeerTie !== null && ev.roleConflictPeerTie !== undefined) {
      const oldRole = s.role;
      if (s.role === "CONTROLLING" && s.tieBreaker < ev.roleConflictPeerTie) s.role = "CONTROLLED";
      else if (s.role === "CONTROLLED" && s.tieBreaker >= ev.roleConflictPeerTie) s.role = "CONTROLLING";
      if (s.role !== oldRole) {
        for (const item of Object.values(s.pairs)) {
          item.prio = calcPrio(s.role, item.localPrio, item.remotePrio);
        }
      }
      return { state: s, reply: { ok: false, code: "ROLE_487_RESOLVED", role: s.role, seq } };
    }
    if (!ev.ok) {
      p.succeeded = false;
      p.consentUntil = 0;
      if (s.nominatedId === ev.id) s.nominatedId = null;
      return { state: s, reply: { ok: true, succeeded: false, nominatedId: s.nominatedId, seq } };
    }
    if (s.relayOnly && !p.isRelay) {
      return { state: s, reply: { ok: false, code: "RELAY_ONLY_POLICY", seq } };
    }
    p.succeeded = true;
    p.consentUntil = now + cfg.consentTtl;
    if (s.role === "CONTROLLED" && ev.remoteNominate) {
      if (s.nominatedId === null || p.prio >= s.pairs[s.nominatedId].prio) {
        s.nominatedId = p.id;
      }
    }
    return { state: s, reply: { ok: true, succeeded: true, nominatedId: s.nominatedId, seq } };
  }

  if (ev.op === "NOMINATE") {
    if (s.role !== "CONTROLLING") return { state: s, reply: { ok: false, code: "NOT_CONTROLLING", seq } };
    const elig = Object.values(s.pairs)
      .filter(p => p.succeeded && (!s.relayOnly || p.isRelay))
      .sort((a, b) => (b.prio !== a.prio ? b.prio - a.prio : a.id < b.id ? -1 : 1));
    if (elig.length === 0) return { state: s, reply: { ok: false, code: "NO_VALID_PAIR", seq } };
    s.nominatedId = elig[0].id;
    return { state: s, reply: { ok: true, nominatedId: s.nominatedId, seq } };
  }

  if (ev.op === "FORCE_RELAY") {
    s.relayOnly = true;
    for (const p of Object.values(s.pairs)) {
      if (!p.isRelay) {
        p.succeeded = false;
        p.consentUntil = 0;
      }
    }
    if (s.nominatedId !== null && !s.pairs[s.nominatedId].isRelay) {
      s.nominatedId = null;
    }
    return { state: s, reply: { ok: true, nominatedId: s.nominatedId, seq } };
  }
}`,
    oracle(state, ev, cfg) {
      const s = structuredClone(state);
      s.seq += 1;
      const seq = s.seq;
      const now = ev.now;
      const calcPrio = (role, lp, rp) =>
        role === 'CONTROLLING'
          ? Math.min(lp, rp) * 2 + (lp > rp ? 1 : 0)
          : Math.min(rp, lp) * 2 + (rp > lp ? 1 : 0);

      for (const p of Object.values(s.pairs)) {
        if (p.succeeded && now >= p.consentUntil) {
          p.succeeded = false;
          p.consentUntil = 0;
          if (s.nominatedId === p.id) s.nominatedId = null;
        }
      }

      if (ev.op === 'TICK') return { state: s, reply: { nominatedId: s.nominatedId, seq } };
      if (ev.op === 'ADD_PAIR') {
        if (s.pairs[ev.id]) return { state: s, reply: { ok: false, code: 'DUPLICATE_PAIR', seq } };
        const prio = calcPrio(s.role, ev.localPrio, ev.remotePrio);
        s.pairs[ev.id] = { id: ev.id, isRelay: Boolean(ev.isRelay), localPrio: ev.localPrio, remotePrio: ev.remotePrio, prio, succeeded: false, consentUntil: 0 };
        return { state: s, reply: { ok: true, prio, seq } };
      }
      if (ev.op === 'STUN_RESULT') {
        const p = s.pairs[ev.id];
        if (!p) return { state: s, reply: { ok: false, code: 'UNKNOWN_PAIR', seq } };
        if (ev.roleConflictPeerTie !== null && ev.roleConflictPeerTie !== undefined) {
          const old = s.role;
          if (s.role === 'CONTROLLING' && s.tieBreaker < ev.roleConflictPeerTie) s.role = 'CONTROLLED';
          else if (s.role === 'CONTROLLED' && s.tieBreaker >= ev.roleConflictPeerTie) s.role = 'CONTROLLING';
          if (s.role !== old) {
            for (const item of Object.values(s.pairs)) item.prio = calcPrio(s.role, item.localPrio, item.remotePrio);
          }
          return { state: s, reply: { ok: false, code: 'ROLE_487_RESOLVED', role: s.role, seq } };
        }
        if (!ev.ok) {
          p.succeeded = false;
          p.consentUntil = 0;
          if (s.nominatedId === ev.id) s.nominatedId = null;
          return { state: s, reply: { ok: true, succeeded: false, nominatedId: s.nominatedId, seq } };
        }
        if (s.relayOnly && !p.isRelay) return { state: s, reply: { ok: false, code: 'RELAY_ONLY_POLICY', seq } };
        p.succeeded = true;
        p.consentUntil = now + cfg.consentTtl;
        if (s.role === 'CONTROLLED' && ev.remoteNominate) {
          if (s.nominatedId === null || p.prio >= s.pairs[s.nominatedId].prio) s.nominatedId = p.id;
        }
        return { state: s, reply: { ok: true, succeeded: true, nominatedId: s.nominatedId, seq } };
      }
      if (ev.op === 'NOMINATE') {
        if (s.role !== 'CONTROLLING') return { state: s, reply: { ok: false, code: 'NOT_CONTROLLING', seq } };
        const elig = Object.values(s.pairs)
          .filter(p => p.succeeded && (!s.relayOnly || p.isRelay))
          .sort((a, b) => (b.prio !== a.prio ? b.prio - a.prio : a.id < b.id ? -1 : 1));
        if (!elig.length) return { state: s, reply: { ok: false, code: 'NO_VALID_PAIR', seq } };
        s.nominatedId = elig[0].id;
        return { state: s, reply: { ok: true, nominatedId: s.nominatedId, seq } };
      }
      if (ev.op === 'FORCE_RELAY') {
        s.relayOnly = true;
        for (const p of Object.values(s.pairs)) {
          if (!p.isRelay) { p.succeeded = false; p.consentUntil = 0; }
        }
        if (s.nominatedId !== null && !s.pairs[s.nominatedId].isRelay) s.nominatedId = null;
        return { state: s, reply: { ok: true, nominatedId: s.nominatedId, seq } };
      }
      throw new Error('Unknown op');
    },
    tests() {
      const oneWay = [
        [{ op: 'ADD_PAIR', id: 'p1', isRelay: false, localPrio: 10, remotePrio: 20, now: 0 }, { op: 'STUN_RESULT', id: 'p1', ok: true, now: 2 }, { op: 'NOMINATE', now: 3 }],
      ];
      const collisions = [];
      const rng = makeRng(5012);
      for (let i = 0; i < 140; i++) {
        const seq = [
          { op: 'ADD_PAIR', id: 'p1', isRelay: false, localPrio: 30, remotePrio: 10, now: 0 },
          { op: 'ADD_PAIR', id: 'p2', isRelay: true, localPrio: 15, remotePrio: 25, now: 0 },
        ];
        let now = 1;
        for (let j = 0; j < 7; j++) {
          now += pick(rng, [3, 8, 16]);
          const r = rng();
          const id = pick(rng, ['p1', 'p2']);
          if (r < 0.45) {
            seq.push({
              op: 'STUN_RESULT',
              id,
              ok: rng() < 0.75,
              roleConflictPeerTie: rng() < 0.2 ? pick(rng, [50, 200]) : null,
              remoteNominate: rng() < 0.4,
              now,
            });
          } else if (r < 0.68) seq.push({ op: 'NOMINATE', now });
          else if (r < 0.85) seq.push({ op: 'FORCE_RELAY', now });
          else seq.push({ op: 'TICK', now });
        }
        collisions.push(seq);
      }
      return { oneWay, collisions };
    },
  },
];

export const caseMap = new Map(cases.map(c => [c.id, c]));
export const taskIds = cases.map(c => c.id);
