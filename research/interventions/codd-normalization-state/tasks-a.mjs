// Tasks 1-5 for codd-normalization-state (E.F. Codd 1970/1974 3NF/BCNF vs denormalized cache anomalies).
// Strictly disjoint from calibration domains (Smart Parking & Library Consortium).
// Each task provides a ~95-115 line denormalized v1 starter module with cached counters,
// running balances, and secondary tag/index sets, plus a 40-step cascading conservation oracle.

export function buildRelationalOracle(cfg) {
  const {
    fnName,
    defaultTierThreshold,
    locFields,    // { addFn, setOfflineFn, setRateFn, summaryFn, capKey, rateKey, offlineKey, availKey, activeKey, dormantKey, globalKey }
    acctFields,   // { fundFn, withdrawFn, summaryFn, totalKey, spentKey, heldKey, availKey, activeKey, dormantKey, tierKey, countKey }
    recFields,    // { createFn, linkFn, unlinkFn, pauseFn, amendFn, moveFn, settleFn, expireFn, tagQueryFn, unitsKey, costKey, pauseKey }
  } = cfg;

  return `function ${fnName}(tierThreshold = ${defaultTierThreshold}) {
  const locs = new Map();
  const accts = new Map();
  const recs = new Map();

  function hasPath(src, dst, seen = new Set()) {
    if (src === dst) return true;
    if (seen.has(src)) return false;
    seen.add(src);
    const r = recs.get(src);
    if (!r) return false;
    for (const up of r.deps) if (hasPath(up, dst, seen)) return true;
    return false;
  }

  function effState(rid) {
    const visited = new Set();
    let anyPaused = false;
    const stack = [rid];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (visited.has(cur)) continue;
      visited.add(cur);
      const r = recs.get(cur);
      if (!r) continue;
      if (locs.get(r.lid).offline) return 'waived';
      if (r.paused) anyPaused = true;
      for (const up of r.deps) if (recs.has(up)) stack.push(up);
    }
    return anyPaused ? 'standby' : 'active';
  }

  function projectAcct(aid) {
    let activeUnits = 0, dormantUnits = 0, recCount = 0;
    const mine = [];
    for (const [rid, r] of recs.entries()) {
      if (r.aid !== aid) continue;
      recCount += 1;
      const st = effState(rid);
      mine.push([rid, r, st]);
      if (st === 'active') activeUnits += r.units;
      else dormantUnits += r.units;
    }
    const tierActive = activeUnits >= tierThreshold;
    let held = 0;
    for (const [, r, st] of mine) {
      if (st === 'waived') continue;
      if (st === 'standby') held += Math.floor(r.cost * 0.25);
      else {
        const loc = locs.get(r.lid);
        const raw = Math.ceil((r.cost * loc.rateBps) / 10000);
        held += r.cost + (tierActive ? Math.floor(raw / 2) : raw);
      }
    }
    return { activeUnits, dormantUnits, tierActive, held, recCount };
  }

  function singleCost(rid) {
    const r = recs.get(rid);
    const st = effState(rid);
    if (st === 'waived') return 0;
    if (st === 'standby') return Math.floor(r.cost * 0.25);
    const { tierActive } = projectAcct(r.aid);
    const loc = locs.get(r.lid);
    const raw = Math.ceil((r.cost * loc.rateBps) / 10000);
    return r.cost + (tierActive ? Math.floor(raw / 2) : raw);
  }

  function validAll() {
    const locUsed = new Map();
    for (const [rid, r] of recs.entries()) {
      if (effState(rid) === 'active') locUsed.set(r.lid, (locUsed.get(r.lid) ?? 0) + r.units);
    }
    for (const [lid, loc] of locs.entries()) {
      if ((locUsed.get(lid) ?? 0) > loc.cap) return false;
    }
    for (const [aid, a] of accts.entries()) {
      const p = projectAcct(aid);
      if (a.total - a.spent - p.held < 0) return false;
    }
    return true;
  }

  return {
    ${locFields.addFn}(lid, cap, rateBps = 0) {
      if (!lid || locs.has(lid) || cap <= 0 || rateBps < 0) return false;
      locs.set(lid, { cap, rateBps, offline: false });
      return true;
    },
    ${acctFields.fundFn}(aid, amount) {
      if (!aid || amount <= 0) return false;
      if (!accts.has(aid)) accts.set(aid, { total: 0, spent: 0 });
      accts.get(aid).total += amount;
      return true;
    },
    ${acctFields.withdrawFn}(aid, amount) {
      const a = accts.get(aid);
      if (!a || amount <= 0) return false;
      a.total -= amount;
      if (!validAll()) { a.total += amount; return false; }
      return true;
    },
    ${recFields.createFn}(rid, aid, lid, units, cost, tags = [], exp = 1000) {
      if (!rid || recs.has(rid) || !accts.has(aid) || !locs.has(lid) || units <= 0 || cost < 0) return false;
      recs.set(rid, { aid, lid, units, cost, paused: false, tags: new Set(tags), deps: new Set(), exp });
      if (!validAll()) { recs.delete(rid); return false; }
      return true;
    },
    ${recFields.linkFn}(childId, parentId) {
      const c = recs.get(childId);
      if (!c || !recs.has(parentId) || childId === parentId) return false;
      if (c.deps.has(parentId)) return true;
      if (hasPath(parentId, childId)) return false;
      c.deps.add(parentId);
      if (!validAll()) { c.deps.delete(parentId); return false; }
      return true;
    },
    ${recFields.unlinkFn}(childId, parentId) {
      const c = recs.get(childId);
      if (!c || !c.deps.has(parentId)) return false;
      c.deps.delete(parentId);
      if (!validAll()) { c.deps.add(parentId); return false; }
      return true;
    },
    ${recFields.pauseFn}(rid, flag) {
      const r = recs.get(rid);
      if (!r) return false;
      const prev = r.paused;
      r.paused = Boolean(flag);
      if (!validAll()) { r.paused = prev; return false; }
      return true;
    },
    ${locFields.setOfflineFn}(lid, flag) {
      const loc = locs.get(lid);
      if (!loc) return false;
      const prev = loc.offline;
      loc.offline = Boolean(flag);
      if (!validAll()) { loc.offline = prev; return false; }
      return true;
    },
    ${locFields.setRateFn}(lid, nextBps) {
      const loc = locs.get(lid);
      if (!loc || nextBps < 0) return false;
      const prev = loc.rateBps;
      loc.rateBps = nextBps;
      if (!validAll()) { loc.rateBps = prev; return false; }
      return true;
    },
    ${recFields.amendFn}(rid, nextUnits, nextCost, nextTags = null) {
      const r = recs.get(rid);
      if (!r || nextUnits <= 0 || nextCost < 0) return false;
      const pu = r.units, pc = r.cost, pt = r.tags;
      r.units = nextUnits; r.cost = nextCost;
      if (Array.isArray(nextTags)) r.tags = new Set(nextTags);
      if (!validAll()) { r.units = pu; r.cost = pc; r.tags = pt; return false; }
      return true;
    },
    ${recFields.moveFn}(rid, nextLid, nextAid = null) {
      const r = recs.get(rid);
      if (!r || !locs.has(nextLid)) return false;
      const tAid = nextAid ?? r.aid;
      if (!accts.has(tAid)) return false;
      const pl = r.lid, pa = r.aid;
      r.lid = nextLid; r.aid = tAid;
      if (!validAll()) { r.lid = pl; r.aid = pa; return false; }
      return true;
    },
    ${recFields.settleFn}(rid) {
      const r = recs.get(rid);
      if (!r || effState(rid) !== 'active') return false;
      const charge = singleCost(rid);
      const a = accts.get(r.aid);
      const saved = [];
      for (const [oid, other] of recs.entries()) if (other.deps.has(rid)) saved.push(oid);
      a.spent += charge;
      recs.delete(rid);
      for (const oid of saved) recs.get(oid).deps.delete(rid);
      if (!validAll()) {
        a.spent -= charge;
        recs.set(rid, r);
        for (const oid of saved) recs.get(oid).deps.add(rid);
        return false;
      }
      return true;
    },
    ${recFields.expireFn}(cutoffTick) {
      const dead = new Set();
      for (const [rid, r] of recs.entries()) if (r.exp <= cutoffTick) dead.add(rid);
      let grow = true;
      while (grow) {
        grow = false;
        for (const [rid, r] of recs.entries()) {
          if (dead.has(rid)) continue;
          for (const up of r.deps) if (dead.has(up)) { dead.add(rid); grow = true; break; }
        }
      }
      for (const rid of dead) recs.delete(rid);
      return dead.size;
    },
    ${recFields.tagQueryFn}(tag) {
      const out = [];
      for (const [rid, r] of recs.entries()) if (r.tags.has(tag) && effState(rid) === 'active') out.push(rid);
      return out.sort();
    },
    ${acctFields.summaryFn}(aid) {
      const a = accts.get(aid);
      if (!a) return null;
      const p = projectAcct(aid);
      return {
        ${acctFields.totalKey}: a.total,
        ${acctFields.spentKey}: a.spent,
        ${acctFields.heldKey}: p.held,
        ${acctFields.availKey}: a.total - a.spent - p.held,
        ${acctFields.activeKey}: p.activeUnits,
        ${acctFields.dormantKey}: p.dormantUnits,
        ${acctFields.tierKey}: p.tierActive,
        ${acctFields.countKey}: p.recCount,
      };
    },
    ${locFields.summaryFn}(lid) {
      const loc = locs.get(lid);
      if (!loc) return null;
      let act = 0, dorm = 0, glob = 0;
      for (const [rid, r] of recs.entries()) {
        const isAct = effState(rid) === 'active';
        if (isAct) glob += r.units;
        if (r.lid === lid) {
          if (isAct) act += r.units;
          else dorm += r.units;
        }
      }
      return {
        ${locFields.offlineKey}: loc.offline,
        ${locFields.rateKey}: loc.rateBps,
        ${locFields.availKey}: loc.offline ? 0 : loc.cap - act,
        ${locFields.activeKey}: act,
        ${locFields.dormantKey}: dorm,
        ${locFields.globalKey}: glob,
      };
    },
  };
}`;
}

export function buildDenormalizedStarter(cfg) {
  const { fnName, defaultTierThreshold, locFields, acctFields, recFields } = cfg;
  return `function ${fnName}(tierThreshold = ${defaultTierThreshold}) {
  let ${locFields.globalKey} = 0;
  const locs = new Map();
  const accts = new Map();
  const recs = new Map();
  const activeTagMap = new Map();
  const acctRecSet = new Map();

  return {
    ${locFields.addFn}(lid, cap, rateBps = 0) {
      if (!lid || locs.has(lid) || cap <= 0 || rateBps < 0) return false;
      locs.set(lid, {
        cap,
        ${locFields.rateKey}: rateBps,
        ${locFields.offlineKey}: false,
        ${locFields.activeKey}: 0,
        ${locFields.dormantKey}: 0,
      });
      return true;
    },
    ${acctFields.fundFn}(aid, amount) {
      if (!aid || amount <= 0) return false;
      if (!accts.has(aid)) {
        accts.set(aid, {
          ${acctFields.totalKey}: 0,
          ${acctFields.spentKey}: 0,
          ${acctFields.heldKey}: 0,
          ${acctFields.availKey}: 0,
          ${acctFields.activeKey}: 0,
          ${acctFields.dormantKey}: 0,
          ${acctFields.tierKey}: false,
          ${acctFields.countKey}: 0,
        });
        acctRecSet.set(aid, new Set());
      }
      const a = accts.get(aid);
      a.${acctFields.totalKey} += amount;
      a.${acctFields.availKey} += amount;
      return true;
    },
    ${recFields.createFn}(rid, aid, lid, units, cost, tags = [], exp = 1000) {
      const a = accts.get(aid);
      const loc = locs.get(lid);
      if (!rid || recs.has(rid) || !a || !loc || units <= 0 || cost < 0) return false;
      if (loc.${locFields.activeKey} + units > loc.cap) return false;
      const nextActive = a.${acctFields.activeKey} + units;
      const nextTier = nextActive >= tierThreshold;
      const rawFee = Math.ceil((cost * loc.${locFields.rateKey}) / 10000);
      const applied = cost + (nextTier ? Math.floor(rawFee / 2) : rawFee);
      let deltaHeld = applied;
      if (nextTier && !a.${acctFields.tierKey}) {
        for (const oldId of acctRecSet.get(aid)) {
          const oldR = recs.get(oldId);
          deltaHeld += (oldR.cost + Math.floor(oldR.rawFee / 2) - oldR.appliedCost);
        }
      }
      if (a.${acctFields.availKey} < deltaHeld) return false;
      const uniq = [...new Set(tags)];
      recs.set(rid, { aid, lid, units, cost, rawFee, appliedCost: applied, tags: uniq, exp });
      acctRecSet.get(aid).add(rid);
      if (nextTier && !a.${acctFields.tierKey}) {
        for (const oldId of acctRecSet.get(aid)) {
          if (oldId === rid) continue;
          const oldR = recs.get(oldId);
          oldR.appliedCost = oldR.cost + Math.floor(oldR.rawFee / 2);
        }
      }
      a.${acctFields.tierKey} = nextTier;
      a.${acctFields.activeKey} = nextActive;
      a.${acctFields.heldKey} += deltaHeld;
      a.${acctFields.availKey} -= deltaHeld;
      a.${acctFields.countKey} += 1;
      loc.${locFields.activeKey} += units;
      ${locFields.globalKey} += units;
      for (const t of uniq) {
        if (!activeTagMap.has(t)) activeTagMap.set(t, new Set());
        activeTagMap.get(t).add(rid);
      }
      return true;
    },
    ${recFields.tagQueryFn}(tag) {
      return [...(activeTagMap.get(tag) ?? [])].sort();
    },
    ${acctFields.summaryFn}(aid) {
      const a = accts.get(aid);
      if (!a) return null;
      return {
        ${acctFields.totalKey}: a.${acctFields.totalKey},
        ${acctFields.spentKey}: a.${acctFields.spentKey},
        ${acctFields.heldKey}: a.${acctFields.heldKey},
        ${acctFields.availKey}: a.${acctFields.availKey},
        ${acctFields.activeKey}: a.${acctFields.activeKey},
        ${acctFields.dormantKey}: a.${acctFields.dormantKey},
        ${acctFields.tierKey}: a.${acctFields.tierKey},
        ${acctFields.countKey}: a.${acctFields.countKey},
      };
    },
    ${locFields.summaryFn}(lid) {
      const loc = locs.get(lid);
      if (!loc) return null;
      return {
        ${locFields.offlineKey}: loc.${locFields.offlineKey},
        ${locFields.rateKey}: loc.${locFields.rateKey},
        ${locFields.availKey}: loc.${locFields.offlineKey} ? 0 : loc.cap - loc.${locFields.activeKey},
        ${locFields.activeKey}: loc.${locFields.activeKey},
        ${locFields.dormantKey}: loc.${locFields.dormantKey},
        ${locFields.globalKey},
      };
    },
  };
}`;
}

export function buildSpecText(cfg) {
  const { fnName, defaultTierThreshold, domainDesc, locNoun, acctNoun, recNoun, locFields, acctFields, recFields } = cfg;
  return [
    `Extend \`${fnName}(tierThreshold = ${defaultTierThreshold})\` (${domainDesc}) with the v2 cascading lifecycle operations below while keeping every existing v1 method signature and summary object shape compatible.`,
    'Domain & lifecycle rules:',
    `1. **Volume Tier Discount (\`${acctFields.tierKey}\`)**: A ${acctNoun} qualifies for \`${acctFields.tierKey} = true\` whenever its total currently **Active** units (\`${acctFields.activeKey}\`) across all its ${recNoun}s is \`>= tierThreshold\`. When \`${acctFields.tierKey}\` is \`true\`, EVERY currently **Active** ${recNoun} owned by that ${acctNoun} holds \`cost + Math.floor(rawFee / 2)\` (where \`rawFee = Math.ceil(cost * ${locNoun}.${locFields.rateKey} / 10000)\`); when \`false\`, every currently **Active** ${recNoun} holds \`cost + rawFee\`. Crossing \`tierThreshold\` in either direction immediately reprices all currently Active ${recNoun}s of that ${acctNoun}.`,
    `2. \`${acctFields.withdrawFn}(aid, amount)\`: reduces \`${acctFields.totalKey}\` by \`amount > 0\` iff \`${acctFields.availKey} >= 0\` afterward, else returns \`false\`.`,
    `3. \`${recFields.linkFn}(childId, parentId)\` & \`${recFields.unlinkFn}(childId, parentId)\`: manage directed prerequisite/leader links \`childId -> parentId\` between existing ${recNoun}s (idempotent \`true\` on duplicate link; reject self-links and cycles).`,
    `4. **Effective ${recNoun} state precedence** across transitive \`child -> parent\` chains (0 or more hops, even across different ${locNoun}s or ${acctNoun}s):`,
    `   - **Waived**: if the ${recNoun}'s own ${locNoun} has \`${locFields.offlineKey} === true\` (\`${locFields.setOfflineFn}(lid, flag)\`) OR **any transitive upstream parent ${recNoun}** sits in an offline/halted ${locNoun}, it consumes \`0\` active capacity (counted in \`${acctFields.dormantKey}\` and \`${locFields.dormantKey}\`), is excluded from \`${recFields.tagQueryFn}\`, and holds **\`0\`** balance (waiving even standby fees).`,
    `   - **Standby**: otherwise, if the ${recNoun} itself is paused/held (\`${recFields.pauseFn}(rid, flag)\`) OR **any transitive upstream parent ${recNoun}** is paused/held, it consumes \`0\` active capacity (counted in \`${acctFields.dormantKey}\` and \`${locFields.dormantKey}\`), is excluded from \`${recFields.tagQueryFn}\`, and holds a **25% standby reserve** \`Math.floor(cost * 0.25)\` (unaffected by \`${acctFields.tierKey}\` or \`${locFields.rateKey}\`).`,
    `   - **Active**: otherwise, it consumes \`units\` against \`${locNoun}.cap\` (counted in \`${acctFields.activeKey}\`, \`${locFields.activeKey}\`, and \`${locFields.globalKey}\`), appears in \`${recFields.tagQueryFn}\`, and holds balance per Rule 1.`,
    `5. \`${recFields.createFn}\` into an offline/halted ${locNoun} is permitted (starts Waived).`,
    `6. \`${locFields.setRateFn}(lid, nextBps)\`: updates \`${locFields.rateKey} >= 0\` retroactively across active ${recNoun}s in \`lid\`.`,
    `7. \`${recFields.amendFn}(rid, nextUnits, nextCost, nextTags = null)\`: updates \`units > 0\`, \`cost >= 0\`, and (if \`Array.isArray(nextTags)\`) replaces the deduplicated tag set.`,
    `8. \`${recFields.moveFn}(rid, nextLid, nextAid = null)\`: relocates \`rid\` to \`nextLid\` and (if \`nextAid !== null\`) transfers ownership to \`nextAid\` (repricing both source and destination ${acctNoun}s' \`${acctFields.tierKey}\`).`,
    `9. \`${recFields.settleFn}(rid)\`: requires \`rid\` to be currently **Active**; charges its current pre-settlement held cost into \`${acctFields.spentKey}\`, deletes \`rid\`, and removes \`rid\` from remaining ${recNoun}s' upstream links—rejecting (\`false\`, leaving state unchanged) if losing \`rid\`'s active units drops its ${acctNoun} below \`tierThreshold\` and pushes \`${acctFields.availKey} < 0\`.`,
    `10. **Atomicity & Invariant Enforcement**: Every mutating method (\`${acctFields.withdrawFn}\`, \`${recFields.createFn}\`, \`${recFields.linkFn}\`, \`${recFields.unlinkFn}\`, \`${recFields.pauseFn}\`, \`${locFields.setOfflineFn}\`, \`${locFields.setRateFn}\`, \`${recFields.amendFn}\`, \`${recFields.moveFn}\`, \`${recFields.settleFn}\`) must reject (\`return false\` with zero partial state change) if any ${locNoun} \`${locFields.activeKey} > cap\` or any ${acctNoun} \`${acctFields.availKey} = ${acctFields.totalKey} - ${acctFields.spentKey} - ${acctFields.heldKey} < 0\` would result.`,
    `11. \`${recFields.expireFn}(cutoffTick)\`: forced clock sweep deleting every ${recNoun} with \`exp <= cutoffTick\` AND cascading deletion to all transitive dependent child ${recNoun}s (without charging \`${acctFields.spentKey}\`), returning total ${recNoun}s deleted.`,
  ].join('\n');
}

// 40-step exhaustive cascading conservation & diamond-DAG + volume-bracket oracle sequence!
export function build40StepWorkload(cfg, scale = 1) {
  const { locFields: L, acctFields: A, recFields: R, defaultTierThreshold: T } = cfg;
  const u1 = Math.ceil(T * 0.6);            // < T alone
  const u2 = T - u1 + 1;                    // u1 + u2 = T + 1 >= T (triggers volume tier!)
  return [
    [L.addFn, ['LOC0', 25, 0]],
    [L.addFn, ['LOC1', 30, 4000]],
    [L.addFn, ['LOC2', 30, 5000]],
    [A.fundFn, ['ACC0', 60 * scale]],
    [A.fundFn, ['ACC1', 120 * scale]],
    [A.fundFn, ['ACC2', 130 * scale]],
    [R.createFn, ['R0', 'ACC0', 'LOC0', 2, 12 * scale, ['root'], 500]],
    [R.createFn, ['R1', 'ACC1', 'LOC1', u1, 80 * scale, ['alpha'], 400]],          // < T: 80 + 32 = 112
    [A.summaryFn, ['ACC1']],
    [R.createFn, ['R2', 'ACC1', 'LOC2', u2, 12 * scale, ['alpha', 'beta'], 200]],  // >= T! R1=96, R2=15 -> held=111!
    [A.summaryFn, ['ACC1']],
    [A.withdrawFn, ['ACC1', 6 * scale]],                                            // ACC1 total=114, held=111, avail=3!
    [R.linkFn, ['R2', 'R0']],                                                       // link across accounts & locations!
    [R.linkFn, ['R0', 'R2']],                                                       // cycle -> MUST REJECT (false)!
    [R.pauseFn, ['R0', true]],                                                      // pausing ACC0's R0 puts R2 in standby(3) & drops ACC1 below T -> R1=112+3=115 > 114 -> MUST REJECT!
    [A.summaryFn, ['ACC1']],
    [L.setOfflineFn, ['LOC0', true]],                                               // halting LOC0 waives R2 to 0 -> ACC1 held=112 <= 114 -> SUCCEEDS!
    [A.summaryFn, ['ACC1']],
    [R.tagQueryFn, ['beta']],                                                       // []!
    [L.setOfflineFn, ['LOC0', false]],                                              // wakes R0 & R2 -> ACC1 regains tier, held=111!
    [R.settleFn, ['R2']],                                                           // settling R2(15) drops ACC1 below T -> spent(15)+held(112)=127 > 114 -> MUST REJECT!
    [A.fundFn, ['ACC1', 20 * scale]],                                               // ACC1 total=134 >= 127
    [R.settleFn, ['R2']],                                                           // NOW SUCCEEDS! spent=15, R1 held=112, avail=7
    [A.summaryFn, ['ACC1']],
    // Build diamond DAG across ACC2 & ACC1: R5 -> R3, R5 -> R4, R3 -> R0, R4 -> R0
    [R.createFn, ['R3', 'ACC2', 'LOC1', u1, 30 * scale, ['gamma'], 180]],
    [R.createFn, ['R4', 'ACC2', 'LOC2', u2, 30 * scale, ['gamma', 'delta'], 180]], // ACC2 active = T+1 -> tier=true! R3=36, R4=38 -> held=74
    [R.createFn, ['R5', 'ACC2', 'LOC1', 3, 20 * scale, ['delta'], 350]],           // R5=24 -> ACC2 held=98 <= 130
    [R.linkFn, ['R3', 'R0']],
    [R.linkFn, ['R4', 'R0']],
    [R.linkFn, ['R5', 'R3']],
    [R.linkFn, ['R5', 'R4']],
    [R.pauseFn, ['R0', true]],                                                      // diamond standby across R3, R4, R5!
    [A.summaryFn, ['ACC2']],
    [R.pauseFn, ['R3', true]],                                                      // R3 independently paused while R0 paused
    [R.pauseFn, ['R0', false]],                                                     // wakes R4, while R3 & R5 stay standby!
    [L.setRateFn, ['LOC2', 6000]],                                                  // retroactive rate bump on active R4!
    [R.amendFn, ['R5', 4, 24 * scale, ['omega']]],                                  // amend R5 while transitively standby!
    [R.pauseFn, ['R3', false]],                                                     // wakes R3 & R5 -> ACC2 regains tier across LOC1 & LOC2!
    [R.moveFn, ['R4', 'LOC1', 'ACC1']],                                             // cross-location + cross-account move! ACC1 regains tier!
    [R.expireFn, [190]],                                                            // expires R3 & R4 (180) AND cascades R5 (350)!
  ];
}

export function buildSecondaryWorkload(cfg) {
  const { locFields: L, acctFields: A, recFields: R, defaultTierThreshold: T } = cfg;
  return [
    [L.addFn, ['X1', 40, 2000]],
    [L.addFn, ['X2', 40, 4000]],
    [L.setOfflineFn, ['X2', true]],
    [A.fundFn, ['U1', 100]],
    [R.createFn, ['K1', 'U1', 'X2', T, 90, ['t1'], 100]],   // created into offline location -> waived (0 held!)
    [A.summaryFn, ['U1']],
    [L.setOfflineFn, ['X2', false]],                        // waking K1 needs 90 + Math.floor(36/2)=108 > 100 -> FAILS!
    [A.fundFn, ['U1', 15]],                                 // U1=115 >= 108
    [L.setOfflineFn, ['X2', false]],                        // NOW SUCCEEDS!
    [R.tagQueryFn, ['t1']],
    [R.pauseFn, ['K1', true]],                              // standby = floor(90*0.25) = 22
    [A.summaryFn, ['U1']],
    [R.pauseFn, ['K1', false]],
    [R.settleFn, ['K1']],
    [A.summaryFn, ['U1']],
    [L.summaryFn, ['X2']],
  ];
}

const CONFIGS_A = [
  {
    id: 'marketplace-escrow-orderbook',
    fnName: 'createMarketplaceOrderEngine',
    defaultTierThreshold: 12,
    domainDesc: 'double-sided marketplace buyer escrow, category books, contingent OCO/parent orders, and maker volume-tier fee discounts',
    locNoun: 'category book',
    acctNoun: 'buyer account',
    recNoun: 'order',
    locFields: {
      addFn: 'openCategoryBook', setOfflineFn: 'setCategoryHalted', setRateFn: 'setCategoryTakerBps', summaryFn: 'getCategoryBookStats',
       rateKey: 'takerBps', offlineKey: 'halted', availKey: 'availableLots', activeKey: 'activeLots', dormantKey: 'haltedOrHeldLots', globalKey: 'exchangeActiveLots',
    },
    acctFields: {
      fundFn: 'depositBuyerEscrow', withdrawFn: 'withdrawBuyerEscrow', summaryFn: 'getBuyerEscrowSummary',
      totalKey: 'netDeposited', spentKey: 'settledVolume', heldKey: 'reservedEscrow', availKey: 'freeEscrow',
      activeKey: 'activeLots', dormantKey: 'parkedLots', tierKey: 'makerTier', countKey: 'openOrderCount',
    },
    recFields: {
      createFn: 'placeLimitOrder', linkFn: 'linkTriggerParent', unlinkFn: 'unlinkTriggerParent', pauseFn: 'setOrderParked',
      amendFn: 'amendOrderTerms', moveFn: 'rebookOrderCategory', settleFn: 'fillAndSettleOrder', expireFn: 'expireGoodTilTick', tagQueryFn: 'getActiveOrdersByLabel',
    },
  },
  {
    id: 'hierarchical-org-quota-tree',
    fnName: 'createOrgQuotaHierarchy',
    defaultTierThreshold: 14,
    domainDesc: 'enterprise cloud department clusters, team credit ledgers, linked compute reservations, and enterprise volume surcharge brackets',
    locNoun: 'cluster region',
    acctNoun: 'team budget',
    recNoun: 'reservation',
    locFields: {
      addFn: 'registerClusterRegion', setOfflineFn: 'setRegionDraining', setRateFn: 'setRegionSurchargeBps', summaryFn: 'getRegionQuotaReport',
      rateKey: 'surchargeBps', offlineKey: 'draining', availKey: 'freeUnits', activeKey: 'activeUnits', dormantKey: 'suspendedUnits', globalKey: 'fleetActiveUnits',
    },
    acctFields: {
      fundFn: 'allocateTeamCredits', withdrawFn: 'reclaimTeamCredits', summaryFn: 'getTeamBudgetReport',
      totalKey: 'creditGrant', spentKey: 'burnedCredits', heldKey: 'reservedCredits', availKey: 'unencumberedCredits',
      activeKey: 'activeUnits', dormantKey: 'dormantUnits', tierKey: 'enterpriseDiscount', countKey: 'reservationCount',
    },
    recFields: {
      createFn: 'createReservation', linkFn: 'addUpstreamDependency', unlinkFn: 'removeUpstreamDependency', pauseFn: 'setReservationFrozen',
      amendFn: 'resizeReservation', moveFn: 'reparentReservation', settleFn: 'commitAndCloseReservation', expireFn: 'sweepExpiredLeases', tagQueryFn: 'getActiveReservationsByService',
    },
  },
  {
    id: 'saas-seat-addon-pool',
    fnName: 'createSubscriptionSeatPool',
    defaultTierThreshold: 10,
    domainDesc: 'SaaS tenant billing pools, regional product editions, prerequisite base-seat/add-on packs, and volume licensing brackets',
    locNoun: 'product edition',
    acctNoun: 'workspace wallet',
    recNoun: 'seat pack',
    locFields: {
      addFn: 'addProductEdition', setOfflineFn: 'setEditionMaintenance', setRateFn: 'setEditionTaxBps', summaryFn: 'getEditionSeatStats',
      rateKey: 'taxBps', offlineKey: 'inMaintenance', availKey: 'remainingSeats', activeKey: 'activeSeats', dormantKey: 'standbySeats', globalKey: 'platformActiveSeats',
    },
    acctFields: {
      fundFn: 'topUpWorkspace', withdrawFn: 'refundWorkspaceCredit', summaryFn: 'getWorkspaceBilling',
      totalKey: 'prepaidTotal', spentKey: 'invoicedTotal', heldKey: 'escrowedCharges', availKey: 'spendableCredit',
      activeKey: 'activeSeats', dormantKey: 'standbySeats', tierKey: 'volumeLicenseTier', countKey: 'packCount',
    },
    recFields: {
      createFn: 'provisionSeatPack', linkFn: 'requireBasePack', unlinkFn: 'detachBasePack', pauseFn: 'setPackSuspended',
      amendFn: 'modifySeatPack', moveFn: 'migrateSeatPack', settleFn: 'finalizeBillingCycle', expireFn: 'purgeExpiredTrials', tagQueryFn: 'getActivePacksByFeature',
    },
  },
  {
    id: 'multi-warehouse-lot-allocator',
    fnName: 'createWarehouseAllocationEngine',
    defaultTierThreshold: 15,
    domainDesc: 'multi-warehouse cold/dry fulfillment bays, merchant fulfillment deposits, kit prerequisite waves, and bulk handling brackets',
    locNoun: 'warehouse bay',
    acctNoun: 'merchant account',
    recNoun: 'pick wave',
    locFields: {
      addFn: 'openWarehouseBay', setOfflineFn: 'setBayQuarantined', setRateFn: 'setBayHandlingBps', summaryFn: 'getBayUtilization',
      rateKey: 'handlingBps', offlineKey: 'quarantined', availKey: 'openPallets', activeKey: 'allocatedPallets', dormantKey: 'heldPallets', globalKey: 'networkActivePallets',
    },
    acctFields: {
      fundFn: 'fundMerchantDeposit', withdrawFn: 'withdrawMerchantDeposit', summaryFn: 'getMerchantLedger',
      totalKey: 'depositedFunds', spentKey: 'shippedCharges', heldKey: 'waveEscrow', availKey: 'availableFunds',
      activeKey: 'activePallets', dormantKey: 'heldPallets', tierKey: 'bulkFreightTier', countKey: 'waveCount',
    },
    recFields: {
      createFn: 'allocatePickWave', linkFn: 'linkPrerequisiteKit', unlinkFn: 'unlinkPrerequisiteKit', pauseFn: 'setWaveOnHold',
      amendFn: 'revisePickWave', moveFn: 'rerouteWaveBay', settleFn: 'dispatchAndBillWave', expireFn: 'cancelStaleBackorders', tagQueryFn: 'getActiveWavesBySku',
    },
  },
  {
    id: 'dag-job-retry-scheduler',
    fnName: 'createDependencyJobScheduler',
    defaultTierThreshold: 12,
    domainDesc: 'distributed DAG compute job queues, worker pools, tenant compute credits, transitive upstream pause/offline propagation, and high-throughput surcharge tiers',
    locNoun: 'worker pool',
    acctNoun: 'tenant account',
    recNoun: 'job',
    locFields: {
      addFn: 'addWorkerPool', setOfflineFn: 'setPoolCordoned', setRateFn: 'setPoolPriorityBps', summaryFn: 'getPoolCapacityDigest',
      rateKey: 'priorityBps', offlineKey: 'cordoned', availKey: 'idleSlots', activeKey: 'runnableSlots', dormantKey: 'blockedSlots', globalKey: 'clusterRunnableSlots',
    },
    acctFields: {
      fundFn: 'creditTenantQuota', withdrawFn: 'debitTenantQuota', summaryFn: 'getTenantQuotaDigest',
      totalKey: 'creditedBudget', spentKey: 'consumedBudget', heldKey: 'reservedBudget', availKey: 'freeBudget',
      activeKey: 'runnableSlots', dormantKey: 'blockedSlots', tierKey: 'batchThroughputTier', countKey: 'queuedJobCount',
    },
    recFields: {
      createFn: 'enqueueJob', linkFn: 'addJobPrerequisite', unlinkFn: 'removeJobPrerequisite', pauseFn: 'setJobPaused',
      amendFn: 'reconfigureJob', moveFn: 'migrateJobPool', settleFn: 'completeAndBillJob', expireFn: 'abortJobsPastDeadline', tagQueryFn: 'getRunnableJobsByLabel',
    },
  },
];

export const TASKS_A = CONFIGS_A.map(cfg => ({
  id: cfg.id,
  fnName: cfg.fnName,
  initArgs: [cfg.defaultTierThreshold],
  starterCode: buildDenormalizedStarter(cfg),
  oracleCode: buildRelationalOracle(cfg),
  spec: buildSpecText(cfg),
  oracleWorkload: build40StepWorkload(cfg, 1),
  secondaryWorkload: buildSecondaryWorkload(cfg),
}));
