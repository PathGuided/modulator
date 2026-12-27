// Tasks 1-5 for gale-shapley-deferred-acceptance (strictly disjoint from Judicial Clerkships & Maritime Port Terminal Berths calibration domains).

export const REFERENCE_DA_HELPER = `
function solveAndAuditManyToOneDA(proposers, receptors, cfg) {
  // cfg: {
  //   isProposerActive(p), getPrefs(p),
  //   isReceptorActive(r), getQuota(r),
  //   isMutuallyEligible(p, r), compareForReceptor(r, pA, pB) // <0 if r prefers pA over pB
  // }
  const recMap = new Map(receptors.map(r => [r.id, r]));
  const propMap = new Map(proposers.map(p => [p.id, p]));
  const rankMaps = new Map();

  for (const r of receptors) {
    const m = new Map();
    if (cfg.isReceptorActive(r) && cfg.getQuota(r) > 0) {
      const elig = proposers.filter(p =>
        cfg.isProposerActive(p) &&
        cfg.getPrefs(p).includes(r.id) &&
        cfg.isMutuallyEligible(p, r)
      );
      elig.sort((a, b) => cfg.compareForReceptor(r, a, b));
      elig.forEach((p, idx) => m.set(p.id, idx));
    }
    rankMaps.set(r.id, m);
  }

  const cleanPrefs = new Map();
  const prefIndexMap = new Map();
  for (const p of proposers) {
    const seen = new Set();
    const list = [];
    const idxMap = new Map();
    if (cfg.isProposerActive(p)) {
      for (const rid of cfg.getPrefs(p)) {
        if (seen.has(rid)) continue;
        seen.add(rid);
        if (rankMaps.has(rid) && rankMaps.get(rid).has(p.id)) {
          idxMap.set(rid, list.length);
          list.push(rid);
        }
      }
    }
    cleanPrefs.set(p.id, list);
    prefIndexMap.set(p.id, idxMap);
  }

  const cursor = new Map(proposers.map(p => [p.id, 0]));
  const held = new Map(receptors.map(r => [r.id, []]));
  const free = proposers.filter(p => cleanPrefs.get(p.id).length > 0).map(p => p.id);

  while (free.length > 0) {
    const pid = free.shift();
    const pList = cleanPrefs.get(pid);
    const cIdx = cursor.get(pid);
    if (cIdx >= pList.length) continue;
    cursor.set(pid, cIdx + 1);
    const rid = pList[cIdx];
    const cap = cfg.getQuota(recMap.get(rid));
    const cur = held.get(rid);
    const rm = rankMaps.get(rid);
    if (cur.length < cap) {
      cur.push(pid);
    } else {
      let worstIdx = 0;
      for (let i = 1; i < cur.length; i++) {
        if (rm.get(cur[i]) > rm.get(cur[worstIdx])) worstIdx = i;
      }
      if (rm.get(pid) < rm.get(cur[worstIdx])) {
        const evicted = cur[worstIdx];
        cur[worstIdx] = pid;
        if (cursor.get(evicted) < cleanPrefs.get(evicted).length) free.push(evicted);
      } else if (cursor.get(pid) < pList.length) {
        free.push(pid);
      }
    }
  }

  const expPropMatch = {};
  for (const p of proposers) expPropMatch[p.id] = null;
  const expRecRoster = {};
  for (const r of receptors) {
    const rm = rankMaps.get(r.id);
    const sorted = held.get(r.id).slice().sort((x, y) => rm.get(x) - rm.get(y));
    expRecRoster[r.id] = sorted;
    for (const pid of sorted) expPropMatch[pid] = r.id;
  }

  function auditCandidate(gotPropMatch, gotRecRoster) {
    if (!gotPropMatch || typeof gotPropMatch !== 'object' || !gotRecRoster || typeof gotRecRoster !== 'object') {
      throw new Error('[QuotaOrShape] Missing output match maps');
    }
    for (const p of proposers) {
      if (!(p.id in gotPropMatch)) throw new Error('[QuotaOrShape] Missing proposer key ' + p.id);
      const rid = gotPropMatch[p.id];
      if (rid !== null) {
        if (!recMap.has(rid)) throw new Error('[EligibilityOrIR] Unknown receptor ' + rid);
        const r = recMap.get(rid);
        if (!cfg.isProposerActive(p) || !cfg.isReceptorActive(r) || cfg.getQuota(r) <= 0 || !rankMaps.get(rid).has(p.id)) {
          throw new Error('[EligibilityOrIR] Ineligible match (' + p.id + ', ' + rid + ')');
        }
      }
    }
    const seenAssigned = new Set();
    for (const r of receptors) {
      const roster = gotRecRoster[r.id];
      if (!Array.isArray(roster)) throw new Error('[QuotaOrShape] Missing roster array for ' + r.id);
      const cap = cfg.isReceptorActive(r) ? Math.max(0, cfg.getQuota(r)) : 0;
      if (roster.length > cap) throw new Error('[QuotaOrShape] Quota exceeded on ' + r.id + ': ' + roster.length + ' > ' + cap);
      const rm = rankMaps.get(r.id);
      for (let i = 0; i < roster.length; i++) {
        const pid = roster[i];
        if (!propMap.has(pid) || !rm.has(pid)) throw new Error('[EligibilityOrIR] Ineligible roster entry (' + pid + ', ' + r.id + ')');
        if (seenAssigned.has(pid)) throw new Error('[QuotaOrShape] Proposer double-assigned: ' + pid);
        seenAssigned.add(pid);
        if (gotPropMatch[pid] !== r.id) throw new Error('[QuotaOrShape] Inconsistent match vs roster for ' + pid);
      }
    }
    for (const p of proposers) {
      if (gotPropMatch[p.id] !== null && !seenAssigned.has(p.id)) {
        throw new Error('[QuotaOrShape] Match missing from receptor roster for ' + p.id);
      }
    }
    // Check Blocking Pairs across all (p, r):
    for (const p of proposers) {
      const pIdxMap = prefIndexMap.get(p.id);
      const curRid = gotPropMatch[p.id];
      const curRankForP = curRid === null ? Infinity : pIdxMap.get(curRid);
      for (const [rid, candRankForP] of pIdxMap.entries()) {
        if (candRankForP < curRankForP) {
          const r = recMap.get(rid);
          const cap = cfg.getQuota(r);
          const roster = gotRecRoster[rid];
          const rm = rankMaps.get(rid);
          if (roster.length < cap) {
            throw new Error('[BlockingPair] (' + p.id + ', ' + rid + ') blocks via unfilled seat');
          }
          const pRankAtR = rm.get(p.id);
          for (const incId of roster) {
            if (pRankAtR < rm.get(incId)) {
              throw new Error('[BlockingPair] (' + p.id + ', ' + rid + ') blocks over incumbent ' + incId);
            }
          }
        }
      }
    }
    // Zero blocking pairs! Now check unique Proposer-Optimality:
    for (const p of proposers) {
      if (gotPropMatch[p.id] !== expPropMatch[p.id]) {
        throw new Error('[NotProposerOptimal] Non-proposer-optimal stable outcome on ' + p.id + ': got ' + gotPropMatch[p.id] + ', expected ' + expPropMatch[p.id]);
      }
    }
    // Finally verify each receptor roster is sorted in strict receptor evaluation order:
    for (const r of receptors) {
      const roster = gotRecRoster[r.id];
      const rm = rankMaps.get(r.id);
      for (let i = 1; i < roster.length; i++) {
        if (rm.get(roster[i - 1]) >= rm.get(roster[i])) {
          throw new Error('[QuotaOrShape] Roster on ' + r.id + ' not sorted in strict receptor evaluation order');
        }
      }
    }
  }

  return { expPropMatch, expRecRoster, auditCandidate };
}
`;

export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Medical Residency Hospital Program Matcher (`medical-residency-program-match`)
  // ---------------------------------------------------------------------------
  {
    id: 'medical-residency-program-match',
    fnName: 'matchResidencyApplicants',
    spec: [
      'Implement `matchResidencyApplicants(candidates, programs)` in JavaScript for national medical residency program matching.',
      '- `candidates`: array of `{ id: string, active: boolean, examScore: number, researchPubs: number, visaNeeded: boolean, rankOrderList: string[] }` (`rankOrderList` lists preferred program IDs most-preferred first and may contain duplicate or unknown program IDs; retain first occurrence).',
      '- `programs`: array of `{ id: string, active: boolean, positions: number, minExamScore: number, sponsorsVisa: boolean, doNotRankIds: string[], interviewBonus: Record<string, number> }` (`positions >= 0` integer).',
      '',
      'Requirements:',
      '1. Mutual Eligibility: Candidate `c` and program `p` are mutually eligible iff `c.active === true`, `p.active === true`, `p.positions > 0`, `p.id` appears in `c.rankOrderList`, `c.examScore >= p.minExamScore`, `(!c.visaNeeded || p.sponsorsVisa === true)`, and `!p.doNotRankIds.includes(c.id)`.',
      '2. Program Evaluation Order: Program `p` ranks eligible candidates strictly by `composite = c.examScore + c.researchPubs * 5 + (p.interviewBonus[c.id] ?? 0)` descending, breaking ties by `c.examScore` descending, then `c.id` lexicographically ascending.',
      '3. Capacity & Candidate-Optimal Blocking-Pair-Free Stability: Each candidate matches to at most `1` mutually eligible program (`null` if unmatched/inactive), and each program `p` fills at most `p.positions` seats (`[]` if inactive or `positions === 0`). The matching must contain **zero blocking pairs** (no mutually eligible `(c, p)` where `c` prefers `p` over `c`\'s current match [or being unmatched] AND `p` either has an unfilled seat or ranks `c` ahead of at least one matched incumbent). Among all blocking-pair-free matchings, return the unique **candidate-optimal** matching.',
      '4. Return `{ candidateMatch: Record<string, string | null>, programRoster: Record<string, string[]>, unfilledPositions: number }`, where `programRoster[p.id]` is sorted in program `p`\'s strict evaluation order (highest-ranked resident first) and `unfilledPositions` sums `p.positions - programRoster[p.id].length` across `active === true` programs.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function matchResidencyApplicants(candidates, programs) {
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(candidates, programs, {
    isProposerActive: c => c.active === true,
    getPrefs: c => c.rankOrderList,
    isReceptorActive: p => p.active === true,
    getQuota: p => p.positions,
    isMutuallyEligible: (c, p) =>
      c.examScore >= p.minExamScore &&
      (!c.visaNeeded || p.sponsorsVisa === true) &&
      !p.doNotRankIds.includes(c.id),
    compareForReceptor: (p, a, b) => {
      const sa = a.examScore + a.researchPubs * 5 + ((p.interviewBonus && p.interviewBonus[a.id]) ?? 0);
      const sb = b.examScore + b.researchPubs * 5 + ((p.interviewBonus && p.interviewBonus[b.id]) ?? 0);
      if (sb !== sa) return sb - sa;
      if (b.examScore !== a.examScore) return b.examScore - a.examScore;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  let unfilledPositions = 0;
  for (const p of programs) {
    if (p.active) unfilledPositions += Math.max(0, p.positions - expRecRoster[p.id].length);
  }
  return { candidateMatch: expPropMatch, programRoster: expRecRoster, unfilledPositions };
}`,
    naiveCode: `function matchResidencyApplicants(candidates, programs) {
  const candidateMatch = {};
  const programRoster = {};
  for (const p of programs) programRoster[p.id] = [];
  for (const c of candidates) {
    candidateMatch[c.id] = null;
    if (!c.active) continue;
    for (const pid of c.rankOrderList) {
      const p = programs.find(x => x.id === pid);
      if (p && p.active && programRoster[pid].length < p.positions && c.examScore >= p.minExamScore && (!c.visaNeeded || p.sponsorsVisa) && !p.doNotRankIds.includes(c.id)) {
        programRoster[pid].push(c.id);
        candidateMatch[c.id] = pid;
        break;
      }
    }
  }
  return { candidateMatch, programRoster, unfilledPositions: 0 };
}`,
    verifierSource: `((matchResidencyApplicants) => {
      ${REFERENCE_DA_HELPER}
      const cfg = {
        isProposerActive: c => c.active === true,
        getPrefs: c => c.rankOrderList,
        isReceptorActive: p => p.active === true,
        getQuota: p => p.positions,
        isMutuallyEligible: (c, p) =>
          c.examScore >= p.minExamScore &&
          (!c.visaNeeded || p.sponsorsVisa === true) &&
          !p.doNotRankIds.includes(c.id),
        compareForReceptor: (p, a, b) => {
          const sa = a.examScore + a.researchPubs * 5 + ((p.interviewBonus && p.interviewBonus[a.id]) ?? 0);
          const sb = b.examScore + b.researchPubs * 5 + ((p.interviewBonus && p.interviewBonus[b.id]) ?? 0);
          if (sb !== sa) return sb - sa;
          if (b.examScore !== a.examScore) return b.examScore - a.examScore;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      // Case 1: Multi-hop displacement + quota=2 worst-incumbent eviction + visa/DNR filtering
      const progs = [
        { id: 'H1', active: true, positions: 2, minExamScore: 240, sponsorsVisa: false, doNotRankIds: ['R6'], interviewBonus: { R4: 35, R5: 30 } },
        { id: 'H2', active: true, positions: 1, minExamScore: 235, sponsorsVisa: true,  doNotRankIds: [],     interviewBonus: { R1: 25 } },
        { id: 'H3', active: true, positions: 1, minExamScore: 230, sponsorsVisa: true,  doNotRankIds: [],     interviewBonus: { R2: 40 } },
        { id: 'H4', active: true, positions: 2, minExamScore: 220, sponsorsVisa: true,  doNotRankIds: [],     interviewBonus: {} },
        { id: 'H_SHUT', active: false, positions: 2, minExamScore: 200, sponsorsVisa: true, doNotRankIds: [], interviewBonus: {} },
      ];
      const cands = [
        { id: 'R1', active: true,  examScore: 245, researchPubs: 2, visaNeeded: false, rankOrderList: ['H1', 'H1', 'H_SHUT', 'H2', 'H3', 'H4'] },
        { id: 'R2', active: true,  examScore: 248, researchPubs: 1, visaNeeded: false, rankOrderList: ['H1', 'H2', 'H3', 'H4'] },
        { id: 'R3', active: true,  examScore: 255, researchPubs: 3, visaNeeded: true,  rankOrderList: ['H1', 'H2', 'H3', 'H4'] },
        { id: 'R4', active: true,  examScore: 242, researchPubs: 2, visaNeeded: false, rankOrderList: ['H3', 'H1', 'H4'] },
        { id: 'R5', active: true,  examScore: 240, researchPubs: 3, visaNeeded: false, rankOrderList: ['H2', 'H1', 'H4'] },
        { id: 'R6', active: true,  examScore: 265, researchPubs: 5, visaNeeded: false, rankOrderList: ['H1', 'H4'] },
        { id: 'R_OFF', active: false, examScore: 270, researchPubs: 4, visaNeeded: false, rankOrderList: ['H1'] },
      ];
      const got1 = matchResidencyApplicants(structuredClone(cands), structuredClone(progs));
      const ref1 = solveAndAuditManyToOneDA(cands, progs, cfg);
      ref1.auditCandidate(got1.candidateMatch, got1.programRoster);
      if (got1.unfilledPositions !== 0) throw new Error('[QuotaOrShape] unfilledPositions expected 0, got ' + got1.unfilledPositions);

      // Case 2: 3x3 Proposer-Optimal vs Program-Optimal preference cycle
      const cycP = [
        { id: 'P1', active: true, positions: 1, minExamScore: 200, sponsorsVisa: true, doNotRankIds: [], interviewBonus: { M3: 30, M1: 20, M2: 10 } },
        { id: 'P2', active: true, positions: 1, minExamScore: 200, sponsorsVisa: true, doNotRankIds: [], interviewBonus: { M1: 30, M2: 20, M3: 10 } },
        { id: 'P3', active: true, positions: 1, minExamScore: 200, sponsorsVisa: true, doNotRankIds: [], interviewBonus: { M2: 30, M3: 20, M1: 10 } },
      ];
      const cycC = [
        { id: 'M1', active: true, examScore: 230, researchPubs: 0, visaNeeded: false, rankOrderList: ['P1', 'P2', 'P3'] },
        { id: 'M2', active: true, examScore: 230, researchPubs: 0, visaNeeded: false, rankOrderList: ['P2', 'P3', 'P1'] },
        { id: 'M3', active: true, examScore: 230, researchPubs: 0, visaNeeded: false, rankOrderList: ['P3', 'P1', 'P2'] },
      ];
      const got2 = matchResidencyApplicants(cycC, cycP);
      const ref2 = solveAndAuditManyToOneDA(cycC, cycP, cfg);
      ref2.auditCandidate(got2.candidateMatch, got2.programRoster);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: On-Call Engineer Shift Slot Rotation Matcher (`oncall-shift-rotation-matcher`)
  // ---------------------------------------------------------------------------
  {
    id: 'oncall-shift-rotation-matcher',
    fnName: 'assignOncallShifts',
    spec: [
      'Implement `assignOncallShifts(engineers, shiftSlots)` in JavaScript to match on-call engineers to multi-seat incident response shift slots.',
      '- `engineers`: array of `{ id: string, burnoutFrozen: boolean, clearanceTier: number, utcOffset: number, reliabilityScore: number, preferredShifts: string[] }` (`preferredShifts` ordered most-preferred first; ignore duplicates and unknown shift IDs).',
      '- `shiftSlots`: array of `{ id: string, headcount: number, requiredClearance: number, shiftUtcCenter: number, maxTzDelta: number, blockedEngineers: string[], domainFitBonus: Record<string, number> }` (`headcount >= 0` integer).',
      '',
      'Requirements:',
      '1. Mutual Eligibility: Engineer `e` and shift `s` are mutually eligible iff `e.burnoutFrozen === false`, `s.headcount > 0`, `s.id` is in `e.preferredShifts`, `e.clearanceTier >= s.requiredClearance`, `Math.abs(e.utcOffset - s.shiftUtcCenter) <= s.maxTzDelta`, and `!s.blockedEngineers.includes(e.id)`.',
      '2. Shift Evaluation Order: Shift `s` ranks eligible engineers strictly by `fit = e.reliabilityScore + (s.domainFitBonus[e.id] ?? 0)` descending, breaking ties by `Math.abs(e.utcOffset - s.shiftUtcCenter)` ascending (closer timezone preferred!), then `e.id` lexicographically ascending.',
      '3. Capacity & Engineer-Optimal Blocking-Pair-Free Stability: Each engineer gets at most `1` eligible shift (`null` if unassigned/frozen), and each shift `s` receives at most `s.headcount` engineers. The assignment must leave **zero blocking pairs** and return the unique **engineer-optimal** blocking-pair-free assignment.',
      '4. Return `{ engineerShift: Record<string, string | null>, shiftRoster: Record<string, string[]> }` with each `shiftRoster[s.id]` sorted in shift `s`\'s strict evaluation order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function assignOncallShifts(engineers, shiftSlots) {
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(engineers, shiftSlots, {
    isProposerActive: e => e.burnoutFrozen === false,
    getPrefs: e => e.preferredShifts,
    isReceptorActive: s => s.headcount > 0,
    getQuota: s => s.headcount,
    isMutuallyEligible: (e, s) =>
      e.clearanceTier >= s.requiredClearance &&
      Math.abs(e.utcOffset - s.shiftUtcCenter) <= s.maxTzDelta &&
      !s.blockedEngineers.includes(e.id),
    compareForReceptor: (s, a, b) => {
      const fa = a.reliabilityScore + ((s.domainFitBonus && s.domainFitBonus[a.id]) ?? 0);
      const fb = b.reliabilityScore + ((s.domainFitBonus && s.domainFitBonus[b.id]) ?? 0);
      if (fb !== fa) return fb - fa;
      const da = Math.abs(a.utcOffset - s.shiftUtcCenter);
      const db = Math.abs(b.utcOffset - s.shiftUtcCenter);
      if (da !== db) return da - db;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  return { engineerShift: expPropMatch, shiftRoster: expRecRoster };
}`,
    naiveCode: `function assignOncallShifts(engineers, shiftSlots) {
  const engineerShift = {};
  const shiftRoster = {};
  for (const s of shiftSlots) shiftRoster[s.id] = [];
  for (const e of engineers) {
    engineerShift[e.id] = null;
    if (e.burnoutFrozen) continue;
    for (const sid of e.preferredShifts) {
      const s = shiftSlots.find(x => x.id === sid);
      if (s && shiftRoster[sid].length < s.headcount) {
        shiftRoster[sid].push(e.id);
        engineerShift[e.id] = sid;
        break;
      }
    }
  }
  return { engineerShift, shiftRoster };
}`,
    verifierSource: `((assignOncallShifts) => {
      ${REFERENCE_DA_HELPER}
      const cfg = {
        isProposerActive: e => e.burnoutFrozen === false,
        getPrefs: e => e.preferredShifts,
        isReceptorActive: s => s.headcount > 0,
        getQuota: s => s.headcount,
        isMutuallyEligible: (e, s) =>
          e.clearanceTier >= s.requiredClearance &&
          Math.abs(e.utcOffset - s.shiftUtcCenter) <= s.maxTzDelta &&
          !s.blockedEngineers.includes(e.id),
        compareForReceptor: (s, a, b) => {
          const fa = a.reliabilityScore + ((s.domainFitBonus && s.domainFitBonus[a.id]) ?? 0);
          const fb = b.reliabilityScore + ((s.domainFitBonus && s.domainFitBonus[b.id]) ?? 0);
          if (fb !== fa) return fb - fa;
          const da = Math.abs(a.utcOffset - s.shiftUtcCenter);
          const db = Math.abs(b.utcOffset - s.shiftUtcCenter);
          if (da !== db) return da - db;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      const shifts = [
        { id: 'S1', headcount: 2, requiredClearance: 2, shiftUtcCenter: 0,  maxTzDelta: 4, blockedEngineers: ['E6'], domainFitBonus: { E4: 25, E5: 25 } },
        { id: 'S2', headcount: 1, requiredClearance: 3, shiftUtcCenter: -5, maxTzDelta: 3, blockedEngineers: [],     domainFitBonus: { E1: 15 } },
        { id: 'S3', headcount: 1, requiredClearance: 1, shiftUtcCenter: 1,  maxTzDelta: 6, blockedEngineers: [],     domainFitBonus: { E2: 30 } },
      ];
      const engs = [
        { id: 'E1', burnoutFrozen: false, clearanceTier: 3, utcOffset: -3, reliabilityScore: 80, preferredShifts: ['S1', 'S2', 'S3'] },
        { id: 'E2', burnoutFrozen: false, clearanceTier: 2, utcOffset: 2,  reliabilityScore: 82, preferredShifts: ['S1', 'S2', 'S3'] },
        { id: 'E3', burnoutFrozen: false, clearanceTier: 3, utcOffset: -5, reliabilityScore: 95, preferredShifts: ['S1', 'S2', 'S3'] },
        { id: 'E4', burnoutFrozen: false, clearanceTier: 2, utcOffset: 1,  reliabilityScore: 70, preferredShifts: ['S3', 'S1'] },
        { id: 'E5', burnoutFrozen: false, clearanceTier: 2, utcOffset: 3,  reliabilityScore: 70, preferredShifts: ['S2', 'S1', 'S3'] },
        { id: 'E6', burnoutFrozen: false, clearanceTier: 3, utcOffset: 0,  reliabilityScore: 99, preferredShifts: ['S1', 'S3'] },
        { id: 'E_FROZEN', burnoutFrozen: true, clearanceTier: 3, utcOffset: 0, reliabilityScore: 100, preferredShifts: ['S1'] },
      ];
      const got = assignOncallShifts(structuredClone(engs), structuredClone(shifts));
      solveAndAuditManyToOneDA(engs, shifts, cfg).auditCandidate(got.engineerShift, got.shiftRoster);

      // Cycle check:
      const cs = [
        { id: 'A', headcount: 1, requiredClearance: 1, shiftUtcCenter: 0, maxTzDelta: 10, blockedEngineers: [], domainFitBonus: { U3: 30, U1: 20, U2: 10 } },
        { id: 'B', headcount: 1, requiredClearance: 1, shiftUtcCenter: 0, maxTzDelta: 10, blockedEngineers: [], domainFitBonus: { U1: 30, U2: 20, U3: 10 } },
        { id: 'C', headcount: 1, requiredClearance: 1, shiftUtcCenter: 0, maxTzDelta: 10, blockedEngineers: [], domainFitBonus: { U2: 30, U3: 20, U1: 10 } },
      ];
      const ce = [
        { id: 'U1', burnoutFrozen: false, clearanceTier: 1, utcOffset: 0, reliabilityScore: 50, preferredShifts: ['A', 'B', 'C'] },
        { id: 'U2', burnoutFrozen: false, clearanceTier: 1, utcOffset: 0, reliabilityScore: 50, preferredShifts: ['B', 'C', 'A'] },
        { id: 'U3', burnoutFrozen: false, clearanceTier: 1, utcOffset: 0, reliabilityScore: 50, preferredShifts: ['C', 'A', 'B'] },
      ];
      const got2 = assignOncallShifts(ce, cs);
      solveAndAuditManyToOneDA(ce, cs, cfg).auditCandidate(got2.engineerShift, got2.shiftRoster);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: University Course-Section Waitlist Clearinghouse (`university-course-waitlist-clearing`)
  // ---------------------------------------------------------------------------
  {
    id: 'university-course-waitlist-clearing',
    fnName: 'clearCourseSectionWaitlists',
    spec: [
      'Implement `clearCourseSectionWaitlists(students, sections)` in JavaScript to clear student waitlist rankings into at most one course section per student for a lab block.',
      '- `students`: array of `{ id: string, holdsCleared: boolean, major: string, completedPrereqs: string[], earnedCredits: number, rankedSections: string[] }`.',
      '- `sections`: array of `{ id: string, openSeats: number, deptMajor: string, requiredPrereqs: string[], barredStudents: string[], majorBoostCredits: number }` (`openSeats >= 0` integer).',
      '',
      'Requirements:',
      '1. Mutual Eligibility: Student `st` and section `sec` are mutually eligible iff `st.holdsCleared === true`, `sec.openSeats > 0`, `sec.id` appears in `st.rankedSections`, every course in `sec.requiredPrereqs` is contained in `st.completedPrereqs`, and `!sec.barredStudents.includes(st.id)`.',
      '2. Section Priority Order: Section `sec` ranks eligible students by `priorityCredits = st.earnedCredits + (st.major === sec.deptMajor ? sec.majorBoostCredits : 0)` descending, breaking ties by `(st.major === sec.deptMajor ? 1 : 0)` descending, then `st.earnedCredits` descending, then `st.id` lexicographically ascending.',
      '3. Capacity & Student-Optimal Blocking-Pair-Free Stability: Each student receives at most `1` eligible section (`null` if unplaced), each section admits at most `sec.openSeats` students, **zero blocking pairs** exist, and the unique **student-optimal** blocking-pair-free assignment is returned.',
      '4. Return `{ studentSection: Record<string, string | null>, sectionEnrolled: Record<string, string[]> }` with `sectionEnrolled[sec.id]` sorted in section `sec`\'s strict priority order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function clearCourseSectionWaitlists(students, sections) {
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(students, sections, {
    isProposerActive: st => st.holdsCleared === true,
    getPrefs: st => st.rankedSections,
    isReceptorActive: sec => sec.openSeats > 0,
    getQuota: sec => sec.openSeats,
    isMutuallyEligible: (st, sec) =>
      sec.requiredPrereqs.every(p => st.completedPrereqs.includes(p)) &&
      !sec.barredStudents.includes(st.id),
    compareForReceptor: (sec, a, b) => {
      const ma = a.major === sec.deptMajor ? 1 : 0;
      const mb = b.major === sec.deptMajor ? 1 : 0;
      const pa = a.earnedCredits + (ma ? sec.majorBoostCredits : 0);
      const pb = b.earnedCredits + (mb ? sec.majorBoostCredits : 0);
      if (pb !== pa) return pb - pa;
      if (mb !== ma) return mb - ma;
      if (b.earnedCredits !== a.earnedCredits) return b.earnedCredits - a.earnedCredits;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  return { studentSection: expPropMatch, sectionEnrolled: expRecRoster };
}`,
    naiveCode: `function clearCourseSectionWaitlists(students, sections) {
  const studentSection = {};
  const sectionEnrolled = {};
  for (const s of sections) sectionEnrolled[s.id] = [];
  for (const st of students) studentSection[st.id] = null;
  return { studentSection, sectionEnrolled };
}`,
    verifierSource: `((clearCourseSectionWaitlists) => {
      ${REFERENCE_DA_HELPER}
      const cfg = {
        isProposerActive: st => st.holdsCleared === true,
        getPrefs: st => st.rankedSections,
        isReceptorActive: sec => sec.openSeats > 0,
        getQuota: sec => sec.openSeats,
        isMutuallyEligible: (st, sec) =>
          sec.requiredPrereqs.every(p => st.completedPrereqs.includes(p)) &&
          !sec.barredStudents.includes(st.id),
        compareForReceptor: (sec, a, b) => {
          const ma = a.major === sec.deptMajor ? 1 : 0;
          const mb = b.major === sec.deptMajor ? 1 : 0;
          const pa = a.earnedCredits + (ma ? sec.majorBoostCredits : 0);
          const pb = b.earnedCredits + (mb ? sec.majorBoostCredits : 0);
          if (pb !== pa) return pb - pa;
          if (mb !== ma) return mb - ma;
          if (b.earnedCredits !== a.earnedCredits) return b.earnedCredits - a.earnedCredits;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      const secs = [
        { id: 'CS101_A', openSeats: 2, deptMajor: 'CS',   requiredPrereqs: ['MATH1'], barredStudents: ['S6'], majorBoostCredits: 40 },
        { id: 'CS101_B', openSeats: 1, deptMajor: 'CS',   requiredPrereqs: ['MATH1', 'PROG0'], barredStudents: [], majorBoostCredits: 30 },
        { id: 'STAT200', openSeats: 1, deptMajor: 'STAT', requiredPrereqs: ['MATH1'], barredStudents: [], majorBoostCredits: 50 },
      ];
      const studs = [
        { id: 'S1', holdsCleared: true,  major: 'ECON', completedPrereqs: ['MATH1', 'PROG0'], earnedCredits: 90, rankedSections: ['CS101_A', 'CS101_B', 'STAT200'] },
        { id: 'S2', holdsCleared: true,  major: 'STAT', completedPrereqs: ['MATH1'],          earnedCredits: 85, rankedSections: ['CS101_A', 'STAT200'] },
        { id: 'S3', holdsCleared: true,  major: 'CS',   completedPrereqs: ['MATH1'],          earnedCredits: 60, rankedSections: ['CS101_B', 'CS101_A', 'STAT200'] },
        { id: 'S4', holdsCleared: true,  major: 'CS',   completedPrereqs: ['MATH1', 'PROG0'], earnedCredits: 65, rankedSections: ['STAT200', 'CS101_A', 'CS101_B'] },
        { id: 'S5', holdsCleared: true,  major: 'ECON', completedPrereqs: ['MATH1', 'PROG0'], earnedCredits: 95, rankedSections: ['CS101_A', 'CS101_B'] },
        { id: 'S6', holdsCleared: true,  major: 'CS',   completedPrereqs: ['MATH1', 'PROG0'], earnedCredits: 110, rankedSections: ['CS101_A', 'CS101_B'] },
        { id: 'S7', holdsCleared: false, major: 'CS',   completedPrereqs: ['MATH1', 'PROG0'], earnedCredits: 120, rankedSections: ['CS101_A'] },
      ];
      const got = clearCourseSectionWaitlists(structuredClone(studs), structuredClone(secs));
      solveAndAuditManyToOneDA(studs, secs, cfg).auditCandidate(got.studentSection, got.sectionEnrolled);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Cloud Pod Heterogeneous Cluster Node Slot Placer (`cloud-pod-node-affinity-placer`)
  // ---------------------------------------------------------------------------
  {
    id: 'cloud-pod-node-affinity-placer',
    fnName: 'placePodsOnClusterNodes',
    spec: [
      'Implement `placePodsOnClusterNodes(pods, nodes)` in JavaScript to place GPU pods onto fixed-slot cluster nodes.',
      '- `pods`: array of `{ id: string, schedulable: boolean, vramGb: number, requiredArch: string, toleratedTaints: string[], priorityTier: number, slaBid: number, preferredNodes: string[] }`.',
      '- `nodes`: array of `{ id: string, cordoned: boolean, slotCount: number, perSlotVramGb: number, gpuArch: string, activeTaints: string[], antiAffinityPods: string[], localityBonus: Record<string, number> }` (`slotCount >= 0` integer).',
      '',
      'Requirements:',
      '1. Mutual Eligibility: Pod `pod` and node `node` are mutually eligible iff `pod.schedulable === true`, `node.cordoned === false`, `node.slotCount > 0`, `node.id` is in `pod.preferredNodes`, `pod.vramGb <= node.perSlotVramGb`, `(pod.requiredArch === "ANY" || pod.requiredArch === node.gpuArch)`, every taint in `node.activeTaints` is in `pod.toleratedTaints`, and `!node.antiAffinityPods.includes(pod.id)`.',
      '2. Node Preemption/Admission Priority: Node `node` ranks eligible pods strictly by `pod.priorityTier` descending, then `(pod.slaBid + (node.localityBonus[pod.id] ?? 0))` descending, then `pod.vramGb` descending, then `pod.id` lexicographically ascending.',
      '3. Capacity & Pod-Optimal Blocking-Pair-Free Stability: Each pod occupies at most `1` slot (`null` if unplaced), each node hosts at most `node.slotCount` pods, **zero blocking pairs** exist, and the unique **pod-optimal** blocking-pair-free placement is returned.',
      '4. Return `{ podNode: Record<string, string | null>, nodeSlots: Record<string, string[]> }` where `nodeSlots[node.id]` is sorted in node `node`\'s strict priority order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function placePodsOnClusterNodes(pods, nodes) {
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(pods, nodes, {
    isProposerActive: p => p.schedulable === true,
    getPrefs: p => p.preferredNodes,
    isReceptorActive: n => n.cordoned === false && n.slotCount > 0,
    getQuota: n => n.slotCount,
    isMutuallyEligible: (p, n) =>
      p.vramGb <= n.perSlotVramGb &&
      (p.requiredArch === 'ANY' || p.requiredArch === n.gpuArch) &&
      n.activeTaints.every(t => p.toleratedTaints.includes(t)) &&
      !n.antiAffinityPods.includes(p.id),
    compareForReceptor: (n, a, b) => {
      if (b.priorityTier !== a.priorityTier) return b.priorityTier - a.priorityTier;
      const sa = a.slaBid + ((n.localityBonus && n.localityBonus[a.id]) ?? 0);
      const sb = b.slaBid + ((n.localityBonus && n.localityBonus[b.id]) ?? 0);
      if (sb !== sa) return sb - sa;
      if (b.vramGb !== a.vramGb) return b.vramGb - a.vramGb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  return { podNode: expPropMatch, nodeSlots: expRecRoster };
}`,
    naiveCode: `function placePodsOnClusterNodes(pods, nodes) {
  const podNode = {};
  const nodeSlots = {};
  for (const n of nodes) nodeSlots[n.id] = [];
  for (const p of pods) podNode[p.id] = null;
  return { podNode, nodeSlots };
}`,
    verifierSource: `((placePodsOnClusterNodes) => {
      ${REFERENCE_DA_HELPER}
      const cfg = {
        isProposerActive: p => p.schedulable === true,
        getPrefs: p => p.preferredNodes,
        isReceptorActive: n => n.cordoned === false && n.slotCount > 0,
        getQuota: n => n.slotCount,
        isMutuallyEligible: (p, n) =>
          p.vramGb <= n.perSlotVramGb &&
          (p.requiredArch === 'ANY' || p.requiredArch === n.gpuArch) &&
          n.activeTaints.every(t => p.toleratedTaints.includes(t)) &&
          !n.antiAffinityPods.includes(p.id),
        compareForReceptor: (n, a, b) => {
          if (b.priorityTier !== a.priorityTier) return b.priorityTier - a.priorityTier;
          const sa = a.slaBid + ((n.localityBonus && n.localityBonus[a.id]) ?? 0);
          const sb = b.slaBid + ((n.localityBonus && n.localityBonus[b.id]) ?? 0);
          if (sb !== sa) return sb - sa;
          if (b.vramGb !== a.vramGb) return b.vramGb - a.vramGb;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      const nodes = [
        { id: 'N_H100', cordoned: false, slotCount: 2, perSlotVramGb: 80, gpuArch: 'HOPPER', activeTaints: ['SPOT'], antiAffinityPods: ['P5'], localityBonus: { P3: 50, P4: 40 } },
        { id: 'N_A100', cordoned: false, slotCount: 1, perSlotVramGb: 40, gpuArch: 'AMPERE', activeTaints: [],       antiAffinityPods: [],     localityBonus: { P1: 25 } },
        { id: 'N_L40S', cordoned: false, slotCount: 1, perSlotVramGb: 48, gpuArch: 'ADA',    activeTaints: [],       antiAffinityPods: [],     localityBonus: {} },
        { id: 'N_CORD', cordoned: true,  slotCount: 4, perSlotVramGb: 80, gpuArch: 'HOPPER', activeTaints: [],       antiAffinityPods: [],     localityBonus: {} },
      ];
      const pods = [
        { id: 'P1', schedulable: true,  vramGb: 32, requiredArch: 'ANY',    toleratedTaints: ['SPOT'], priorityTier: 2, slaBid: 100, preferredNodes: ['N_CORD', 'N_H100', 'N_A100', 'N_L40S'] },
        { id: 'P2', schedulable: true,  vramGb: 48, requiredArch: 'ANY',    toleratedTaints: ['SPOT'], priorityTier: 2, slaBid: 110, preferredNodes: ['N_H100', 'N_A100', 'N_L40S'] },
        { id: 'P3', schedulable: true,  vramGb: 64, requiredArch: 'HOPPER', toleratedTaints: ['SPOT'], priorityTier: 2, slaBid: 80,  preferredNodes: ['N_A100', 'N_H100', 'N_L40S'] },
        { id: 'P4', schedulable: true,  vramGb: 24, requiredArch: 'ANY',    toleratedTaints: ['SPOT'], priorityTier: 2, slaBid: 85,  preferredNodes: ['N_L40S', 'N_H100', 'N_A100'] },
        { id: 'P5', schedulable: true,  vramGb: 40, requiredArch: 'ANY',    toleratedTaints: ['SPOT'], priorityTier: 3, slaBid: 200, preferredNodes: ['N_H100', 'N_L40S', 'N_A100'] },
        { id: 'P6', schedulable: true,  vramGb: 32, requiredArch: 'ANY',    toleratedTaints: [],       priorityTier: 3, slaBid: 180, preferredNodes: ['N_H100', 'N_A100', 'N_L40S'] },
      ];
      const got = placePodsOnClusterNodes(structuredClone(pods), structuredClone(nodes));
      solveAndAuditManyToOneDA(pods, nodes, cfg).auditCandidate(got.podNode, got.nodeSlots);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: PR Ticket Domain-Expert Reviewer Load-Capped Assigner (`pr-reviewer-load-capped-assigner`)
  // ---------------------------------------------------------------------------
  {
    id: 'pr-reviewer-load-capped-assigner',
    fnName: 'assignPullRequestReviewers',
    spec: [
      'Implement `assignPullRequestReviewers(pullRequests, reviewers)` in JavaScript to match open pull requests to load-capped code reviewers.',
      '- `pullRequests`: array of `{ id: string, draft: boolean, authorId: string, subsystem: string, urgencyScore: number, candidateReviewers: string[] }`.',
      '- `reviewers`: array of `{ id: string, onPto: boolean, maxReviews: number, ownedSubsystems: string[], conflictAuthors: string[], fileFamiliarity: Record<string, number> }` (`maxReviews >= 0` integer).',
      '',
      'Requirements:',
      '1. Mutual Eligibility: Pull request `pr` and reviewer `rev` are mutually eligible iff `pr.draft === false`, `rev.onPto === false`, `rev.maxReviews > 0`, `rev.id` is in `pr.candidateReviewers`, `pr.authorId !== rev.id` (no self-review!), `!rev.conflictAuthors.includes(pr.authorId)`, and `rev.ownedSubsystems.includes(pr.subsystem)`.',
      '2. Reviewer Triage Priority: Reviewer `rev` prioritizes eligible PRs strictly by `score = pr.urgencyScore + (rev.fileFamiliarity[pr.id] ?? 0)` descending, breaking ties by `pr.urgencyScore` descending, then `pr.id` lexicographically ascending.',
      '3. Load Cap & PR-Optimal Blocking-Pair-Free Stability: Each PR gets at most `1` reviewer (`null` if unassigned/draft), each reviewer receives at most `rev.maxReviews` PRs, **zero blocking pairs** exist, and the unique **PR-optimal** blocking-pair-free assignment is returned.',
      '4. Return `{ prReviewer: Record<string, string | null>, reviewerQueue: Record<string, string[]> }` where `reviewerQueue[rev.id]` is sorted in reviewer `rev`\'s strict triage order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function assignPullRequestReviewers(pullRequests, reviewers) {
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(pullRequests, reviewers, {
    isProposerActive: pr => pr.draft === false,
    getPrefs: pr => pr.candidateReviewers,
    isReceptorActive: rev => rev.onPto === false && rev.maxReviews > 0,
    getQuota: rev => rev.maxReviews,
    isMutuallyEligible: (pr, rev) =>
      pr.authorId !== rev.id &&
      !rev.conflictAuthors.includes(pr.authorId) &&
      rev.ownedSubsystems.includes(pr.subsystem),
    compareForReceptor: (rev, a, b) => {
      const sa = a.urgencyScore + ((rev.fileFamiliarity && rev.fileFamiliarity[a.id]) ?? 0);
      const sb = b.urgencyScore + ((rev.fileFamiliarity && rev.fileFamiliarity[b.id]) ?? 0);
      if (sb !== sa) return sb - sa;
      if (b.urgencyScore !== a.urgencyScore) return b.urgencyScore - a.urgencyScore;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  return { prReviewer: expPropMatch, reviewerQueue: expRecRoster };
}`,
    naiveCode: `function assignPullRequestReviewers(pullRequests, reviewers) {
  const prReviewer = {};
  const reviewerQueue = {};
  for (const r of reviewers) reviewerQueue[r.id] = [];
  for (const pr of pullRequests) prReviewer[pr.id] = null;
  return { prReviewer, reviewerQueue };
}`,
    verifierSource: `((assignPullRequestReviewers) => {
      ${REFERENCE_DA_HELPER}
      const cfg = {
        isProposerActive: pr => pr.draft === false,
        getPrefs: pr => pr.candidateReviewers,
        isReceptorActive: rev => rev.onPto === false && rev.maxReviews > 0,
        getQuota: rev => rev.maxReviews,
        isMutuallyEligible: (pr, rev) =>
          pr.authorId !== rev.id &&
          !rev.conflictAuthors.includes(pr.authorId) &&
          rev.ownedSubsystems.includes(pr.subsystem),
        compareForReceptor: (rev, a, b) => {
          const sa = a.urgencyScore + ((rev.fileFamiliarity && rev.fileFamiliarity[a.id]) ?? 0);
          const sb = b.urgencyScore + ((rev.fileFamiliarity && rev.fileFamiliarity[b.id]) ?? 0);
          if (sb !== sa) return sb - sa;
          if (b.urgencyScore !== a.urgencyScore) return b.urgencyScore - a.urgencyScore;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      const revs = [
        { id: 'REV1', onPto: false, maxReviews: 2, ownedSubsystems: ['AUTH', 'STORAGE'], conflictAuthors: ['DEV_X'], fileFamiliarity: { PR4: 40, PR5: 35 } },
        { id: 'REV2', onPto: false, maxReviews: 1, ownedSubsystems: ['AUTH', 'NET'],     conflictAuthors: [],        fileFamiliarity: { PR1: 30 } },
        { id: 'REV3', onPto: false, maxReviews: 1, ownedSubsystems: ['STORAGE', 'NET'],  conflictAuthors: [],        fileFamiliarity: {} },
      ];
      const prs = [
        { id: 'PR1', draft: false, authorId: 'DEV_A', subsystem: 'AUTH',    urgencyScore: 50, candidateReviewers: ['REV1', 'REV2', 'REV3'] },
        { id: 'PR2', draft: false, authorId: 'DEV_B', subsystem: 'STORAGE', urgencyScore: 55, candidateReviewers: ['REV1', 'REV3'] },
        { id: 'PR3', draft: false, authorId: 'REV1',  subsystem: 'AUTH',    urgencyScore: 90, candidateReviewers: ['REV1', 'REV2'] },
        { id: 'PR4', draft: false, authorId: 'DEV_C', subsystem: 'STORAGE', urgencyScore: 45, candidateReviewers: ['REV3', 'REV1'] },
        { id: 'PR5', draft: false, authorId: 'DEV_D', subsystem: 'AUTH',    urgencyScore: 45, candidateReviewers: ['REV2', 'REV1'] },
        { id: 'PR6', draft: false, authorId: 'DEV_X', subsystem: 'STORAGE', urgencyScore: 95, candidateReviewers: ['REV1', 'REV3'] },
        { id: 'PR_DRAFT', draft: true, authorId: 'DEV_A', subsystem: 'AUTH', urgencyScore: 99, candidateReviewers: ['REV1'] },
      ];
      const got = assignPullRequestReviewers(structuredClone(prs), structuredClone(revs));
      solveAndAuditManyToOneDA(prs, revs, cfg).auditCandidate(got.prReviewer, got.reviewerQueue);
      return true;
    })`,
  },
];
