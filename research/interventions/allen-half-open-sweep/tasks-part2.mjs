// Part 2 of 2: Remaining 5 mixed-convention temporal/interval canonicalization tasks for allen-half-open-sweep.
import { mulberry32 } from './tasks-part1.mjs';

function cacheCases(builder) {
  let cached = null;
  return () => {
    if (!cached) cached = builder();
    return cached;
  };
}

export const TASKS_PART2 = [
  // 6. sla-business-hours-elapsed
  {
    id: 'sla-business-hours-elapsed',
    fnName: 'computeSlaElapsedMinutes',
    spec: `Given \`input = { openedAtMin, resolvedAtMin, dailyBusinessHalfOpen, holidaysInclusive, pausesHalfOpen, emergencyWindowsHalfOpen, slaLimitMin }\` (integer UTC minutes where day \`d = Math.floor(t / 1440)\` spans \`[d * 1440, (d + 1) * 1440)\` and weekday index \`((d % 7) + 7) % 7\` has \`0..4 = Mon..Fri\` and \`5..6 = Sat..Sun\`; do not mutate \`input\`):

- If \`openedAtMin >= resolvedAtMin\`, \`businessElapsedMin = 0\`, \`breached = (0 > slaLimitMin)\`, \`billableSegments = []\`, and \`breachMinuteTimestamp = null\`.
- Over the ticket lifetime \`[openedAtMin, resolvedAtMin)\`, an instant \`t\` counts toward the SLA clock **iff BOTH**:
  1. \`t\` is **NOT** inside any customer-wait pause interval \`[pStart, pEnd)\` in \`pausesHalfOpen || []\` (ignore pauses with \`pStart >= pEnd\`; pauses always freeze the SLA clock, even during emergency windows!), **AND**
  2. **EITHER** \`t\` lies inside at least one 24/7 incident override window \`[eStart, eEnd)\` in \`emergencyWindowsHalfOpen || []\` (which forces the SLA clock ON even on weekends, holidays, or outside daily business hours, provided not paused!), **OR** all three standard business conditions hold:
     - \`t\`'s day \`d\` is a weekday (\`((d % 7) + 7) % 7 <= 4\`),
     - \`d\` is **not** inside any **inclusive** holiday day range \`[hStartDay, hEndDay]\` in \`holidaysInclusive || []\` (ignore \`hStartDay > hEndDay\`), and
     - \`t\`'s minute-of-day \`t - d * 1440\` lies inside \`dailyBusinessHalfOpen = [openMod, closeMod)\` (\`0 <= openMod, closeMod <= 1440\`; empty if \`openMod >= closeMod\`).

Return \`{ businessElapsedMin, breached, breachMinuteTimestamp, billableSegments }\`:
- \`billableSegments\`: coalesced half-open \`{ startMin, endMin }\` intervals within \`[openedAtMin, resolvedAtMin)\` where the SLA clock is running (\`prev.endMin === next.startMin\` coalesced),
- \`businessElapsedMin\`: total running SLA minutes across \`billableSegments\`,
- \`breached\`: \`businessElapsedMin > slaLimitMin\` (**strictly greater**; if accumulated SLA minutes equal \`slaLimitMin\`, it is **not** breached!),
- \`breachMinuteTimestamp\`: if \`breached === true\`, the exact integer minute timestamp \`t\` at which cumulative running SLA time **first exceeds \`slaLimitMin\`** (i.e., the start of the \`(slaLimitMin + 1)\`-th running minute — so for \`slaLimitMin = 0\` and first running segment \`[500, 560)\`, the 1st running minute is \`[500, 501)\`, so \`breachMinuteTimestamp = 500\`; for \`slaLimitMin = 10\` and running segments \`[100, 106)\` + \`[200, 220)\`, 6 minutes run on \`[100, 106)\`, minutes 7..10 run on \`[200, 204)\`, and the 11th minute starts at \`204\`, so \`breachMinuteTimestamp = 204\`!); or \`null\` if \`breached === false\`.`,
    oracle(input) {
      const t0 = input.openedAtMin, t1 = input.resolvedAtMin;
      if (t0 >= t1) {
        return {
          businessElapsedMin: 0,
          breached: 0 > input.slaLimitMin,
          breachMinuteTimestamp: 0 > input.slaLimitMin ? t0 : null,
          billableSegments: [],
        };
      }
      const [openMod, closeMod] = input.dailyBusinessHalfOpen;
      const coords = new Set([t0, t1]);
      const pauses = [], emerg = [], stdBiz = [];
      for (const [a, b] of input.pausesHalfOpen || []) {
        const lo = Math.max(t0, a), hi = Math.min(t1, b);
        if (lo < hi) { pauses.push([lo, hi]); coords.add(lo); coords.add(hi); }
      }
      for (const [a, b] of input.emergencyWindowsHalfOpen || []) {
        const lo = Math.max(t0, a), hi = Math.min(t1, b);
        if (lo < hi) { emerg.push([lo, hi]); coords.add(lo); coords.add(hi); }
      }
      const hols = (input.holidaysInclusive || []).filter(([a, b]) => a <= b);
      const dStart = Math.floor(t0 / 1440), dEnd = Math.floor((t1 - 1) / 1440);
      if (openMod < closeMod) {
        for (let d = dStart; d <= dEnd; d++) {
          const wd = ((d % 7) + 7) % 7;
          if (wd > 4) continue;
          if (hols.some(([ha, hb]) => ha <= d && d <= hb)) continue;
          const lo = Math.max(t0, d * 1440 + openMod), hi = Math.min(t1, d * 1440 + closeMod);
          if (lo < hi) { stdBiz.push([lo, hi]); coords.add(lo); coords.add(hi); }
        }
      }
      const xs = [...coords].sort((a, b) => a - b);
      const billableSegments = [];
      for (let i = 0; i + 1 < xs.length; i++) {
        const a = xs[i], b = xs[i + 1];
        const paused = pauses.some(([l, h]) => l <= a && b <= h);
        if (paused) continue;
        const on = emerg.some(([l, h]) => l <= a && b <= h) || stdBiz.some(([l, h]) => l <= a && b <= h);
        if (on) {
          const p = billableSegments[billableSegments.length - 1];
          if (p && p.endMin === a) p.endMin = b;
          else billableSegments.push({ startMin: a, endMin: b });
        }
      }
      let acc = 0, breachTs = null;
      const limit = input.slaLimitMin;
      for (const seg of billableSegments) {
        const dur = seg.endMin - seg.startMin;
        if (breachTs === null && acc + dur > limit) {
          const needBefore = Math.max(0, limit - acc);
          breachTs = seg.startMin + needBefore;
        }
        acc += dur;
      }
      return {
        businessElapsedMin: acc,
        breached: acc > limit,
        breachMinuteTimestamp: acc > limit ? breachTs : null,
        billableSegments,
      };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb206);
      for (let t = 0; t < 80; t++) {
        const openedAtMin = Math.floor(rng() * 8000) - 2880;
        const resolvedAtMin = openedAtMin + Math.floor(rng() * 6000) - 100;
        const openMod = 540, closeMod = rng() < 0.1 ? 540 : 1020;
        const holidaysInclusive = Array.from({ length: 3 }, () => {
          const d = Math.floor(openedAtMin / 1440) + Math.floor(rng() * 6);
          return [d, d + Math.floor(rng() * 2) - 1];
        });
        const pausesHalfOpen = Array.from({ length: 4 }, () => {
          const s = openedAtMin + Math.floor(rng() * 5000);
          return [s, s + Math.floor(rng() * 600) - 50];
        });
        const emergencyWindowsHalfOpen = Array.from({ length: 2 }, () => {
          const s = openedAtMin + Math.floor(rng() * 5000);
          return [s, s + Math.floor(rng() * 400) - 40];
        });
        cases.push({
          name: 'rnd_' + t,
          input: {
            openedAtMin,
            resolvedAtMin,
            dailyBusinessHalfOpen: [openMod, closeMod],
            holidaysInclusive,
            pausesHalfOpen,
            emergencyWindowsHalfOpen,
            slaLimitMin: Math.floor(rng() * 800),
          },
        });
      }
      return cases;
    }),
    referenceCode: `
function computeSlaElapsedMinutes(input) {
  const t0 = input.openedAtMin, t1 = input.resolvedAtMin;
  if (t0 >= t1) return { businessElapsedMin: 0, breached: 0 > input.slaLimitMin, breachMinuteTimestamp: 0 > input.slaLimitMin ? t0 : null, billableSegments: [] };
  const [openMod, closeMod] = input.dailyBusinessHalfOpen;
  const coords = new Set([t0, t1]), pauses = [], emerg = [], stdBiz = [];
  for (const [a, b] of input.pausesHalfOpen || []) { const lo = Math.max(t0, a), hi = Math.min(t1, b); if (lo < hi) { pauses.push([lo, hi]); coords.add(lo); coords.add(hi); } }
  for (const [a, b] of input.emergencyWindowsHalfOpen || []) { const lo = Math.max(t0, a), hi = Math.min(t1, b); if (lo < hi) { emerg.push([lo, hi]); coords.add(lo); coords.add(hi); } }
  const hols = (input.holidaysInclusive || []).filter(([a, b]) => a <= b);
  const d0 = Math.floor(t0 / 1440), d1 = Math.floor((t1 - 1) / 1440);
  if (openMod < closeMod) {
    for (let d = d0; d <= d1; d++) {
      if (((d % 7) + 7) % 7 > 4 || hols.some(([ha, hb]) => ha <= d && d <= hb)) continue;
      const lo = Math.max(t0, d * 1440 + openMod), hi = Math.min(t1, d * 1440 + closeMod);
      if (lo < hi) { stdBiz.push([lo, hi]); coords.add(lo); coords.add(hi); }
    }
  }
  const xs = [...coords].sort((a, b) => a - b), billableSegments = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i], b = xs[i + 1];
    if (pauses.some(([l, h]) => l <= a && b <= h)) continue;
    if (emerg.some(([l, h]) => l <= a && b <= h) || stdBiz.some(([l, h]) => l <= a && b <= h)) {
      const p = billableSegments[billableSegments.length - 1];
      if (p && p.endMin === a) p.endMin = b;
      else billableSegments.push({ startMin: a, endMin: b });
    }
  }
  let acc = 0, breachTs = null;
  for (const seg of billableSegments) {
    const dur = seg.endMin - seg.startMin;
    if (breachTs === null && acc + dur > input.slaLimitMin) breachTs = seg.startMin + Math.max(0, input.slaLimitMin - acc);
    acc += dur;
  }
  return { businessElapsedMin: acc, breached: acc > input.slaLimitMin, breachMinuteTimestamp: acc > input.slaLimitMin ? breachTs : null, billableSegments };
}
`,
  },

  // 7. cidr-integer-firewall-compiler
  {
    id: 'cidr-integer-firewall-compiler',
    fnName: 'compileRangeFirewall',
    spec: `Given \`input = { spaceInclusive, rules, probes }\` compiling an ordered first-match ACL firewall over **inclusive** 32-bit unsigned integer addresses \`spaceInclusive = [minIp, maxIp]\` (\`0 <= minIp <= maxIp <= 4294967295\`; do not mutate \`input\`):

- \`rules\`: ordered array of \`{ action: "ALLOW" | "DENY", lo: number, hi: number, zone?: string, exclusiveHi?: boolean }\`:
  - If \`exclusiveHi === true\`, the rule covers **half-open** \`[lo, hi)\` (empty if \`lo >= hi\`).
  - If \`exclusiveHi\` is \`false\` or omitted, the rule covers **inclusive** \`[lo, hi]\` (empty if \`lo > hi\`, including single-IP host rules where \`lo === hi\`!).
  - Rules are clipped to \`[minIp, maxIp]\`.
  - **First-match ACL semantics (iptables order):** At any integer address \`x\` in \`[minIp, maxIp]\`, the **first** non-empty rule in \`input.rules\` (lowest array index) covering \`x\` determines \`x\`'s disposition! If no rule in \`input.rules\` covers \`x\`, \`x\` falls through to implicit default \`"DENY"\`.
  - Note: An early \`"DENY"\` rule inside a later wider \`"ALLOW"\` rule splits that \`"ALLOW"\` rule into separate left and right allowed fragments, and two consecutive/overlapping \`"ALLOW"\` rules with the **same \`zone\`** coalesce when adjacent!

Return \`{ allowedInclusive, totalAllowedIps, shadowedRuleIndices, probeZones }\`:
- \`allowedInclusive\`: maximal coalesced **inclusive** \`{ lo, hi, zone }\` segments within \`[minIp, maxIp]\` where effective action is \`"ALLOW"\` (coalescing \`prev.hi + 1 === next.lo && prev.zone === next.zone\`),
- \`totalAllowedIps\`: exact integer count of allowed addresses across \`[minIp, maxIp]\` (each inclusive \`[lo, hi]\` contributes \`hi - lo + 1\`),
- \`shadowedRuleIndices\`: sorted ascending 0-based indices of rules in \`input.rules\` that are **non-empty inside \`[minIp, maxIp]\`** yet match **zero** addresses in \`[minIp, maxIp]\` because 100% of their clipped address span was already matched by earlier rules (\`idx' < idx\`)! (Rules that are already empty or lie completely outside \`[minIp, maxIp]\` are NOT counted as shadowed.)
- \`probeZones\`: for each integer \`ip\` in \`input.probes || []\`, the winning \`zone\` string if \`minIp <= ip <= maxIp\` and allowed, else \`null\`.`,
    oracle(input) {
      const [minIp, maxIp] = input.spaceInclusive;
      const S0 = minIp, S1 = maxIp + 1;
      const coords = new Set([S0, S1]);
      const normRules = [];
      (input.rules || []).forEach((r, idx) => {
        const rawLo = r.lo, rawHi = r.exclusiveHi ? r.hi : r.hi + 1;
        if (rawLo >= rawHi) return;
        const lo = Math.max(S0, rawLo), hi = Math.min(S1, rawHi);
        if (lo < hi) {
          normRules.push({ idx, action: r.action, zone: r.zone || 'default', lo, hi, wonAny: false });
          coords.add(lo); coords.add(hi);
        }
      });
      const xs = [...coords].sort((a, b) => a - b);
      const allowedInclusive = [];
      let totalAllowedIps = 0;
      for (let i = 0; i + 1 < xs.length; i++) {
        const a = xs[i], b = xs[i + 1];
        const win = normRules.find(r => r.lo <= a && b <= r.hi);
        if (win) {
          win.wonAny = true;
          if (win.action === 'ALLOW') {
            totalAllowedIps += b - a;
            const p = allowedInclusive[allowedInclusive.length - 1];
            if (p && p.hi + 1 === a && p.zone === win.zone) p.hi = b - 1;
            else allowedInclusive.push({ lo: a, hi: b - 1, zone: win.zone });
          }
        }
      }
      const shadowedRuleIndices = normRules.filter(r => !r.wonAny).map(r => r.idx).sort((a, b) => a - b);
      const probeZones = (input.probes || []).map(ip => {
        if (ip < minIp || ip > maxIp) return null;
        for (const s of allowedInclusive) if (s.lo <= ip && ip <= s.hi) return s.zone;
        return null;
      });
      return { allowedInclusive, totalAllowedIps, shadowedRuleIndices, probeZones };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb207);
      const zones = ['dmz', 'corp', 'guest'];
      for (let t = 0; t < 80; t++) {
        const minIp = Math.floor(rng() * 500);
        const maxIp = minIp + Math.floor(rng() * 4000000000);
        const span = maxIp - minIp;
        const rules = Array.from({ length: 10 }, () => {
          const a = minIp - 50 + Math.floor(rng() * (Math.min(span, 2000) + 100));
          const w = Math.floor(rng() * 600) - 30;
          return {
            action: rng() < 0.55 ? 'ALLOW' : 'DENY',
            lo: a,
            hi: a + w,
            zone: zones[Math.floor(rng() * 3)],
            exclusiveHi: rng() < 0.35,
          };
        });
        // Also test near 2^32 boundary!
        if (t % 4 === 0) {
          rules.push({ action: 'ALLOW', lo: 4294967290, hi: 4294967295, zone: 'dmz' });
        }
        const probes = Array.from({ length: 8 }, () => minIp - 5 + Math.floor(rng() * 1500));
        cases.push({ name: 'rnd_' + t, input: { spaceInclusive: [minIp, Math.max(minIp, Math.min(4294967295, maxIp))], rules, probes } });
      }
      return cases;
    }),
    referenceCode: `
function compileRangeFirewall(input) {
  const [minIp, maxIp] = input.spaceInclusive;
  const S0 = minIp, S1 = maxIp + 1, coords = new Set([S0, S1]), normRules = [];
  (input.rules || []).forEach((r, idx) => {
    const rawLo = r.lo, rawHi = r.exclusiveHi ? r.hi : r.hi + 1;
    if (rawLo >= rawHi) return;
    const lo = Math.max(S0, rawLo), hi = Math.min(S1, rawHi);
    if (lo < hi) { normRules.push({ idx, action: r.action, zone: r.zone || 'default', lo, hi, wonAny: false }); coords.add(lo); coords.add(hi); }
  });
  const xs = [...coords].sort((a, b) => a - b), allowedInclusive = [];
  let totalAllowedIps = 0;
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i], b = xs[i + 1];
    const win = normRules.find(r => r.lo <= a && b <= r.hi);
    if (win) {
      win.wonAny = true;
      if (win.action === 'ALLOW') {
        totalAllowedIps += b - a;
        const p = allowedInclusive[allowedInclusive.length - 1];
        if (p && p.hi + 1 === a && p.zone === win.zone) p.hi = b - 1;
        else allowedInclusive.push({ lo: a, hi: b - 1, zone: win.zone });
      }
    }
  }
  const shadowedRuleIndices = normRules.filter(r => !r.wonAny).map(r => r.idx).sort((a, b) => a - b);
  const probeZones = (input.probes || []).map(ip => {
    if (ip < minIp || ip > maxIp) return null;
    for (const s of allowedInclusive) if (s.lo <= ip && ip <= s.hi) return s.zone;
    return null;
  });
  return { allowedInclusive, totalAllowedIps, shadowedRuleIndices, probeZones };
}
`,
  },

  // 8. promo-eligibility-milestone-overlap
  {
    id: 'promo-eligibility-milestone-overlap',
    fnName: 'evaluatePromoWindows',
    spec: `Given \`input = { windowHalfOpen, campaigns, flashCouponsInclusive, maxStackPct, checkoutPoints }\` over integer second timestamps (do not mutate \`input\`):

- \`windowHalfOpen = [wStart, wEnd)\`: evaluation horizon (if \`wStart >= wEnd\`, \`discountTimeline = []\` and \`peakWindows = []\`, though \`checkoutDiscounts\` is STILL evaluated against unclipped campaigns/coupons!).
- \`campaigns\`: array of \`{ id: string, startTs: number, endTs: number, pct: number, exclusive?: boolean }\` representing **half-open** \`[startTs, endTs)\` promotions (\`1 <= pct <= 100\` integer; ignore \`startTs >= endTs\`).
- \`flashCouponsInclusive\`: array of \`{ id: string, fromTs: number, toTs: number, pct: number, exclusive?: boolean }\` representing **inclusive** integer second promotions \`[fromTs, toTs]\` (including single-second milestone drops \`fromTs === toTs\`, which are active across \`[fromTs, fromTs + 1)\`; ignore \`fromTs > toTs\`).
- **Deduplication by \`id\`:** If the same promotion \`id\` is active via multiple overlapping entries at second \`t\`, only the single entry for that \`id\` with the **highest \`pct\`** (and \`exclusive = true\` if **any** active entry for that \`id\` at \`t\` has \`exclusive: true\`) participates!
- **Exclusive vs Stacking Discount Rule at second \`t\`:**
  - Compare two opciones at \`t\`:
    1. \`bestExclusivePct\`: maximum \`pct\` among deduplicated active promotions at \`t\` with \`exclusive === true\` (\`0\` if none).
    2. \`stackedPct\`: \`Math.min(maxStackPct, sum of pct across all deduplicated active promotions at t with exclusive === false)\` (\`0\` if none).
  - Effective discount at \`t\` is \`effectivePct(t) = Math.max(bestExclusivePct, stackedPct)\` (an exclusive promo CANNOT stack with non-exclusive promos, so the customer receives whichever of the single best exclusive promo or the capped non-exclusive stack gives the higher discount!).

Return \`{ discountTimeline, maxDiscountPct, peakWindows, checkoutDiscounts }\`:
- \`discountTimeline\`: coalesced half-open \`{ startTs, endTs, pct }\` partition of **strictly positive** discount intervals (\`pct > 0\`; omit \`pct === 0\` spans!) within \`[wStart, wEnd)\` (\`prev.endTs === next.startTs && prev.pct === next.pct\` coalesced),
- \`maxDiscountPct\`: highest \`pct\` reached anywhere inside \`[wStart, wEnd)\` (\`0\` if \`discountTimeline\` is empty),
- \`peakWindows\`: subset of \`discountTimeline\` segments having \`pct === maxDiscountPct\` (\`[]\` if \`maxDiscountPct === 0\`),
- \`checkoutDiscounts\`: for each integer timestamp \`ts\` in \`input.checkoutPoints || []\`, \`effectivePct(ts)\` evaluated on the unclipped promotions at \`ts\`.`,
    oracle(input) {
      const all = [];
      for (const c of input.campaigns || []) {
        if (c.startTs < c.endTs && c.pct > 0) all.push({ id: c.id, lo: c.startTs, hi: c.endTs, pct: c.pct, exc: Boolean(c.exclusive) });
      }
      for (const f of input.flashCouponsInclusive || []) {
        if (f.fromTs <= f.toTs && f.pct > 0) all.push({ id: f.id, lo: f.fromTs, hi: f.toTs + 1, pct: f.pct, exc: Boolean(f.exclusive) });
      }
      const evalCell = (a, b) => {
        const byId = new Map();
        for (const p of all) {
          if (p.lo <= a && b <= p.hi) {
            const cur = byId.get(p.id);
            if (!cur) byId.set(p.id, { pct: p.pct, exc: p.exc });
            else {
              if (p.pct > cur.pct) cur.pct = p.pct;
              if (p.exc) cur.exc = true;
            }
          }
        }
        let bestExc = 0, sumStack = 0;
        for (const v of byId.values()) {
          if (v.exc) { if (v.pct > bestExc) bestExc = v.pct; }
          else sumStack += v.pct;
        }
        return Math.max(bestExc, Math.min(input.maxStackPct, sumStack));
      };

      const [ws, we] = input.windowHalfOpen;
      const discountTimeline = [];
      let maxDiscountPct = 0;
      if (ws < we) {
        const coords = new Set([ws, we]);
        for (const p of all) {
          const lo = Math.max(ws, p.lo), hi = Math.min(we, p.hi);
          if (lo < hi) { coords.add(lo); coords.add(hi); }
        }
        const xs = [...coords].sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i++) {
          const a = xs[i], b = xs[i + 1];
          const pct = evalCell(a, b);
          if (pct > 0) {
            if (pct > maxDiscountPct) maxDiscountPct = pct;
            const prev = discountTimeline[discountTimeline.length - 1];
            if (prev && prev.endTs === a && prev.pct === pct) prev.endTs = b;
            else discountTimeline.push({ startTs: a, endTs: b, pct });
          }
        }
      }
      const peakWindows = maxDiscountPct > 0 ? discountTimeline.filter(s => s.pct === maxDiscountPct) : [];
      const checkoutDiscounts = (input.checkoutPoints || []).map(ts => evalCell(ts, ts + 1));
      return { discountTimeline, maxDiscountPct, peakWindows, checkoutDiscounts };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb208);
      const ids = ['P1', 'P2', 'P3', 'P4'];
      for (let t = 0; t < 80; t++) {
        const ws = Math.floor(rng() * 100) - 20;
        const we = ws + Math.floor(rng() * 200) - 10;
        const campaigns = Array.from({ length: 6 }, () => {
          const s = ws - 15 + Math.floor(rng() * 230);
          return { id: ids[Math.floor(rng() * 4)], startTs: s, endTs: s + Math.floor(rng() * 70) - 10, pct: 5 * (1 + Math.floor(rng() * 8)), exclusive: rng() < 0.3 };
        });
        const flashCouponsInclusive = Array.from({ length: 5 }, () => {
          const s = ws - 10 + Math.floor(rng() * 220);
          return { id: ids[Math.floor(rng() * 4)], fromTs: s, toTs: s + Math.floor(rng() * 10) - 2, pct: 5 * (1 + Math.floor(rng() * 10)), exclusive: rng() < 0.35 };
        });
        const checkoutPoints = Array.from({ length: 8 }, () => ws - 10 + Math.floor(rng() * 220));
        cases.push({ name: 'rnd_' + t, input: { windowHalfOpen: [ws, we], campaigns, flashCouponsInclusive, maxStackPct: 35 + Math.floor(rng() * 30), checkoutPoints } });
      }
      return cases;
    }),
    referenceCode: `
function evaluatePromoWindows(input) {
  const all = [];
  for (const c of input.campaigns || []) if (c.startTs < c.endTs && c.pct > 0) all.push({ id: c.id, lo: c.startTs, hi: c.endTs, pct: c.pct, exc: Boolean(c.exclusive) });
  for (const f of input.flashCouponsInclusive || []) if (f.fromTs <= f.toTs && f.pct > 0) all.push({ id: f.id, lo: f.fromTs, hi: f.toTs + 1, pct: f.pct, exc: Boolean(f.exclusive) });
  const evalCell = (a, b) => {
    const byId = new Map();
    for (const p of all) {
      if (p.lo <= a && b <= p.hi) {
        const cur = byId.get(p.id);
        if (!cur) byId.set(p.id, { pct: p.pct, exc: p.exc });
        else { if (p.pct > cur.pct) cur.pct = p.pct; if (p.exc) cur.exc = true; }
      }
    }
    let bestExc = 0, sumStack = 0;
    for (const v of byId.values()) if (v.exc) { if (v.pct > bestExc) bestExc = v.pct; } else sumStack += v.pct;
    return Math.max(bestExc, Math.min(input.maxStackPct, sumStack));
  };
  const [ws, we] = input.windowHalfOpen, discountTimeline = [];
  let maxDiscountPct = 0;
  if (ws < we) {
    const coords = new Set([ws, we]);
    for (const p of all) { const lo = Math.max(ws, p.lo), hi = Math.min(we, p.hi); if (lo < hi) { coords.add(lo); coords.add(hi); } }
    const xs = [...coords].sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i++) {
      const a = xs[i], b = xs[i + 1], pct = evalCell(a, b);
      if (pct > 0) {
        if (pct > maxDiscountPct) maxDiscountPct = pct;
        const prev = discountTimeline[discountTimeline.length - 1];
        if (prev && prev.endTs === a && prev.pct === pct) prev.endTs = b;
        else discountTimeline.push({ startTs: a, endTs: b, pct });
      }
    }
  }
  return {
    discountTimeline,
    maxDiscountPct,
    peakWindows: maxDiscountPct > 0 ? discountTimeline.filter(s => s.pct === maxDiscountPct) : [],
    checkoutDiscounts: (input.checkoutPoints || []).map(ts => evalCell(ts, ts + 1)),
  };
}
`,
  },

  // 9. turnaround-buffer-gate-resolver
  {
    id: 'turnaround-buffer-gate-resolver',
    fnName: 'resolveTurnaroundConflicts',
    spec: `Given \`input = { gateWindowHalfOpen, closuresInclusive, flights }\` assigning flights to a single airport gate over integer minutes (do not mutate \`input\`):

- \`gateWindowHalfOpen = [gOpen, gClose)\`: gate operating window (if \`gOpen >= gClose\`, all flights are rejected).
- \`closuresInclusive\`: array of \`[cStartMin, cEndMin]\` **inclusive** maintenance minutes (\`cStartMin <= cEndMin\`; minute \`m\` blocks \`[m, m + 1)\`, so inclusive \`[100, 109]\` blocks half-open \`[100, 110)\`; ignore \`cStartMin > cEndMin\`).
- \`flights\`: array of \`{ flightId: string, arrivalMin: number, departureMin: number, turnaroundMin: number, priority: number }\` (\`turnaroundMin >= 0\` integer):
  - Any flight with \`arrivalMin >= departureMin\` is invalid and immediately rejected with \`reason: "INVALID_SPAN"\`.
  - A valid flight's **aircraft core** is \`[arrivalMin, departureMin)\` and its **full gate footprint** (including mandatory post-departure cleaning/turnaround) is \`[arrivalMin, departureMin + turnaroundMin)\`.
  - **Gate window & closure rules:** The **aircraft core** \`[arrivalMin, departureMin)\` must lie **100% inside \`[gOpen, gClose)\`** (otherwise rejected with \`"OUTSIDE_WINDOW"\`), AND the **full gate footprint** \`[arrivalMin, departureMin + turnaroundMin)\` must **not** overlap any maintenance closure in \`closuresInclusive\` (note: turnaround buffer IS allowed to extend past \`gClose\`, e.g., cleaning after the gate closes for arrivals, **provided** it does not overlap a \`closuresInclusive\` window! If the full footprint overlaps a closure, reject with \`"CLOSURE_CONFLICT"\`).
- **Priority Greedy Assignment Order:**
  - Evaluate candidate flights in **descending \`priority\`**, tie-breaking by **earliest \`arrivalMin\`**, then **smallest UTF-16 \`flightId\`**!
  - Check \`"INVALID_SPAN"\` first, then \`"OUTSIDE_WINDOW"\`, then \`"CLOSURE_CONFLICT"\`.
  - Next check \`"TURNAROUND_CONFLICT"\`: if the candidate's **full gate footprint** \`[arrivalMin, departureMin + turnaroundMin)\` overlaps the **full gate footprint** of any already-accepted flight, reject with \`"TURNAROUND_CONFLICT"\` (touching footprints \`prev.departureMin + prev.turnaroundMin === next.arrivalMin\` do **NOT** conflict!); otherwise accept!

Return \`{ assignedFlightIds, rejections, idleGateWindows }\`:
- \`assignedFlightIds\`: accepted \`flightId\`s sorted chronologically by ascending \`arrivalMin\` (tie-break \`flightId\`),
- \`rejections\`: rejected flights sorted by ascending \`flightId\` as \`{ flightId, reason }\`,
- \`idleGateWindows\`: maximal coalesced half-open \`{ startMin, endMin }\` intervals inside \`[gOpen, gClose)\` that are disjoint from all \`closuresInclusive\` AND disjoint from all accepted flights' **full gate footprints**.`,
    oracle(input) {
      const [gOpen, gClose] = input.gateWindowHalfOpen;
      const closures = [];
      for (const [a, b] of input.closuresInclusive || []) {
        if (a <= b) closures.push([a, b + 1]);
      }
      const candidates = [...(input.flights || [])].sort(
        (x, y) => (y.priority - x.priority) || (x.arrivalMin - y.arrivalMin) || (x.flightId < y.flightId ? -1 : x.flightId > y.flightId ? 1 : 0),
      );
      const accepted = [];
      const rejections = [];
      for (const f of candidates) {
        if (f.arrivalMin >= f.departureMin) {
          rejections.push({ flightId: f.flightId, reason: 'INVALID_SPAN' });
          continue;
        }
        if (gOpen >= gClose || f.arrivalMin < gOpen || f.departureMin > gClose) {
          rejections.push({ flightId: f.flightId, reason: 'OUTSIDE_WINDOW' });
          continue;
        }
        const fLo = f.arrivalMin, fHi = f.departureMin + (f.turnaroundMin || 0);
        if (closures.some(([cl, ch]) => Math.max(cl, fLo) < Math.min(ch, fHi))) {
          rejections.push({ flightId: f.flightId, reason: 'CLOSURE_CONFLICT' });
          continue;
        }
        if (accepted.some(ac => Math.max(ac.fLo, fLo) < Math.min(ac.fHi, fHi))) {
          rejections.push({ flightId: f.flightId, reason: 'TURNAROUND_CONFLICT' });
          continue;
        }
        accepted.push({ flightId: f.flightId, arr: f.arrivalMin, fLo, fHi });
      }
      accepted.sort((a, b) => (a.arr - b.arr) || (a.flightId < b.flightId ? -1 : a.flightId > b.flightId ? 1 : 0));
      rejections.sort((a, b) => (a.flightId < b.flightId ? -1 : a.flightId > b.flightId ? 1 : 0));

      const idleGateWindows = [];
      if (gOpen < gClose) {
        const coords = new Set([gOpen, gClose]);
        for (const [cl, ch] of closures) {
          const lo = Math.max(gOpen, cl), hi = Math.min(gClose, ch);
          if (lo < hi) { coords.add(lo); coords.add(hi); }
        }
        for (const ac of accepted) {
          const lo = Math.max(gOpen, ac.fLo), hi = Math.min(gClose, ac.fHi);
          if (lo < hi) { coords.add(lo); coords.add(hi); }
        }
        const xs = [...coords].sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i++) {
          const a = xs[i], b = xs[i + 1];
          const blk = closures.some(([cl, ch]) => cl <= a && b <= ch) || accepted.some(ac => ac.fLo <= a && b <= ac.fHi);
          if (!blk) {
            const p = idleGateWindows[idleGateWindows.length - 1];
            if (p && p.endMin === a) p.endMin = b;
            else idleGateWindows.push({ startMin: a, endMin: b });
          }
        }
      }
      return { assignedFlightIds: accepted.map(a => a.flightId), rejections, idleGateWindows };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb209);
      for (let t = 0; t < 80; t++) {
        const gOpen = Math.floor(rng() * 300);
        const gClose = gOpen + Math.floor(rng() * 800) - 40;
        const closuresInclusive = Array.from({ length: 3 }, () => {
          const s = gOpen - 30 + Math.floor(rng() * 860);
          return [s, s + Math.floor(rng() * 80) - 15];
        });
        const flights = Array.from({ length: 9 }, (_, i) => {
          const arr = gOpen - 30 + Math.floor(rng() * 840);
          return {
            flightId: 'FL' + String(i).padStart(2, '0'),
            arrivalMin: arr,
            departureMin: arr + Math.floor(rng() * 140) - 15,
            turnaroundMin: Math.floor(rng() * 35),
            priority: Math.floor(rng() * 5),
          };
        });
        cases.push({ name: 'rnd_' + t, input: { gateWindowHalfOpen: [gOpen, gClose], closuresInclusive, flights } });
      }
      return cases;
    }),
    referenceCode: `
function resolveTurnaroundConflicts(input) {
  const [gOpen, gClose] = input.gateWindowHalfOpen, closures = [];
  for (const [a, b] of input.closuresInclusive || []) if (a <= b) closures.push([a, b + 1]);
  const candidates = [...(input.flights || [])].sort(
    (x, y) => (y.priority - x.priority) || (x.arrivalMin - y.arrivalMin) || (x.flightId < y.flightId ? -1 : x.flightId > y.flightId ? 1 : 0),
  );
  const accepted = [], rejections = [];
  for (const f of candidates) {
    if (f.arrivalMin >= f.departureMin) { rejections.push({ flightId: f.flightId, reason: 'INVALID_SPAN' }); continue; }
    if (gOpen >= gClose || f.arrivalMin < gOpen || f.departureMin > gClose) { rejections.push({ flightId: f.flightId, reason: 'OUTSIDE_WINDOW' }); continue; }
    const fLo = f.arrivalMin, fHi = f.departureMin + (f.turnaroundMin || 0);
    if (closures.some(([cl, ch]) => Math.max(cl, fLo) < Math.min(ch, fHi))) { rejections.push({ flightId: f.flightId, reason: 'CLOSURE_CONFLICT' }); continue; }
    if (accepted.some(ac => Math.max(ac.fLo, fLo) < Math.min(ac.fHi, fHi))) { rejections.push({ flightId: f.flightId, reason: 'TURNAROUND_CONFLICT' }); continue; }
    accepted.push({ flightId: f.flightId, arr: f.arrivalMin, fLo, fHi });
  }
  accepted.sort((a, b) => (a.arr - b.arr) || (a.flightId < b.flightId ? -1 : a.flightId > b.flightId ? 1 : 0));
  rejections.sort((a, b) => (a.flightId < b.flightId ? -1 : a.flightId > b.flightId ? 1 : 0));
  const idleGateWindows = [];
  if (gOpen < gClose) {
    const coords = new Set([gOpen, gClose]);
    for (const [cl, ch] of closures) { const lo = Math.max(gOpen, cl), hi = Math.min(gClose, ch); if (lo < hi) { coords.add(lo); coords.add(hi); } }
    for (const ac of accepted) { const lo = Math.max(gOpen, ac.fLo), hi = Math.min(gClose, ac.fHi); if (lo < hi) { coords.add(lo); coords.add(hi); } }
    const xs = [...coords].sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i++) {
      const a = xs[i], b = xs[i + 1];
      if (!closures.some(([cl, ch]) => cl <= a && b <= ch) && !accepted.some(ac => ac.fLo <= a && b <= ac.fHi)) {
        const p = idleGateWindows[idleGateWindows.length - 1];
        if (p && p.endMin === a) p.endMin = b;
        else idleGateWindows.push({ startMin: a, endMin: b });
      }
    }
  }
  return { assignedFlightIds: accepted.map(a => a.flightId), rejections, idleGateWindows };
}
`,
  },

  // 10. timeline-ripple-splice-cutter
  {
    id: 'timeline-ripple-splice-cutter',
    fnName: 'applyTimelineEdits',
    spec: `Given \`input = { clips, cutsHalfOpen, muteInclusiveTimelineFrames }\` editing a sequential video timeline over 0-indexed integer frames (do not mutate \`input\`):

1. **Initial Timeline Placement (from inclusive source frames):**
   - Each entry in \`input.clips || []\` has \`{ clipId: string, sourceIn: number, sourceOut: number }\` representing **inclusive** source frame numbers \`[sourceIn, sourceOut]\` (skip entries with \`sourceIn > sourceOut\`; note \`sourceIn === sourceOut\` is a valid 1-frame clip!).
   - Valid clips are placed back-to-back starting at timeline frame \`0\`: a clip of \`len = sourceOut - sourceIn + 1\` frames occupies half-open timeline frames \`[cursor, cursor + len)\`, advancing \`cursor += len\` (timeline frame \`cursor + k\` maps to \`sourceIn + k\`). Let \`initialTotalFrames = cursor\`.
2. **Simultaneous Timeline Cuts & Mutes (both indexed against the INITIAL timeline \`[0, initialTotalFrames)\` BEFORE ripple compaction!):**
   - \`cutsHalfOpen\`: array of \`[cutStart, cutEnd)\` **half-open** timeline frame ranges (\`cutStart < cutEnd\`; ignore \`cutStart >= cutEnd\`). Every initial timeline frame inside the union of \`cutsHalfOpen\` is **deleted**.
   - \`muteInclusiveTimelineFrames\`: array of \`[mStart, mEnd]\` **inclusive** initial timeline frame ranges (\`mStart <= mEnd\`; ignore \`mStart > mEnd\`). Any surviving (uncut) initial timeline frame inside \`muteInclusiveTimelineFrames\` has \`muted = true\`, else \`muted = false\`.
3. **Ripple Compaction & Contiguous-Source Coalescing:**
   - Pack all surviving (uncut) frames in chronological order onto the new timeline starting at frame \`0\` with zero gaps!
   - Coalesce two adjacent surviving segments on the new compacted timeline **iff ALL THREE hold**:
     1. Same \`clipId\` (\`prev.clipId === next.clipId\`),
     2. Same \`muted\` flag (\`prev.muted === next.muted\`), AND
     3. **Contiguous source frames** (\`prev.sourceOut + 1 === next.sourceIn\` — if a cut removed frames from the middle of a clip, the left and right halves have a jump in source frame numbers \`prev.sourceOut + 1 < next.sourceIn\` and **must NOT** be merged into one clip record!).
4. Return \`{ initialTotalFrames, finalTotalFrames, removedFrames, timeline }\` where each element of \`timeline\` is \`{ timelineStart, timelineEnd, clipId, sourceIn, sourceOut, muted }\` (\`[timelineStart, timelineEnd)\` half-open on the new compacted timeline, \`[sourceIn, sourceOut]\` **inclusive** source frames, with \`timelineEnd - timelineStart === sourceOut - sourceIn + 1\`).`,
    oracle(input) {
      let cursor = 0;
      const placed = [];
      for (const c of input.clips || []) {
        if (c.sourceIn <= c.sourceOut) {
          const len = c.sourceOut - c.sourceIn + 1;
          placed.push({ tLo: cursor, tHi: cursor + len, clipId: c.clipId, srcBase: c.sourceIn });
          cursor += len;
        }
      }
      const initialTotalFrames = cursor;
      if (initialTotalFrames === 0) {
        return { initialTotalFrames: 0, finalTotalFrames: 0, removedFrames: 0, timeline: [] };
      }
      const coords = new Set([0, initialTotalFrames]);
      for (const p of placed) { coords.add(p.tLo); coords.add(p.tHi); }
      const cuts = [], mutes = [];
      for (const [a, b] of input.cutsHalfOpen || []) {
        if (a < b) {
          const lo = Math.max(0, a), hi = Math.min(initialTotalFrames, b);
          if (lo < hi) { cuts.push([lo, hi]); coords.add(lo); coords.add(hi); }
        }
      }
      for (const [a, b] of input.muteInclusiveTimelineFrames || []) {
        if (a <= b) {
          const lo = Math.max(0, a), hi = Math.min(initialTotalFrames, b + 1);
          if (lo < hi) { mutes.push([lo, hi]); coords.add(lo); coords.add(hi); }
        }
      }
      const xs = [...coords].sort((a, b) => a - b);
      const timeline = [];
      let newCursor = 0;
      for (let i = 0; i + 1 < xs.length; i++) {
        const a = xs[i], b = xs[i + 1], len = b - a;
        if (cuts.some(([l, h]) => l <= a && b <= h)) continue;
        const pl = placed.find(p => p.tLo <= a && b <= p.tHi);
        const muted = mutes.some(([l, h]) => l <= a && b <= h);
        const sIn = pl.srcBase + (a - pl.tLo);
        const sOut = sIn + len - 1;
        const prev = timeline[timeline.length - 1];
        if (prev && prev.clipId === pl.clipId && prev.muted === muted && prev.sourceOut + 1 === sIn) {
          prev.timelineEnd = newCursor + len;
          prev.sourceOut = sOut;
        } else {
          timeline.push({
            timelineStart: newCursor,
            timelineEnd: newCursor + len,
            clipId: pl.clipId,
            sourceIn: sIn,
            sourceOut: sOut,
            muted,
          });
        }
        newCursor += len;
      }
      return {
        initialTotalFrames,
        finalTotalFrames: newCursor,
        removedFrames: initialTotalFrames - newCursor,
        timeline,
      };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb20a);
      const cids = ['camA', 'camB', 'broll'];
      for (let t = 0; t < 80; t++) {
        const clips = Array.from({ length: 6 }, () => {
          const s = Math.floor(rng() * 500);
          return { clipId: cids[Math.floor(rng() * 3)], sourceIn: s, sourceOut: s + Math.floor(rng() * 120) - 10 };
        });
        // Also test pre-contiguous duplicate clipId fragments that become adjacent after cutting an intervening clip!
        if (t % 3 === 0) {
          clips.splice(1, 0, { clipId: 'camA', sourceIn: 100, sourceOut: 149 });
          clips.splice(3, 0, { clipId: 'camA', sourceIn: 150, sourceOut: 199 });
        }
        const cutsHalfOpen = Array.from({ length: 5 }, () => {
          const s = Math.floor(rng() * 600) - 30;
          return [s, s + Math.floor(rng() * 150) - 15];
        });
        const muteInclusiveTimelineFrames = Array.from({ length: 3 }, () => {
          const s = Math.floor(rng() * 600) - 20;
          return [s, s + Math.floor(rng() * 100) - 10];
        });
        cases.push({ name: 'rnd_' + t, input: { clips, cutsHalfOpen, muteInclusiveTimelineFrames } });
      }
      return cases;
    }),
    referenceCode: `
function applyTimelineEdits(input) {
  let cursor = 0;
  const placed = [];
  for (const c of input.clips || []) {
    if (c.sourceIn <= c.sourceOut) {
      const len = c.sourceOut - c.sourceIn + 1;
      placed.push({ tLo: cursor, tHi: cursor + len, clipId: c.clipId, srcBase: c.sourceIn });
      cursor += len;
    }
  }
  const initialTotalFrames = cursor;
  if (initialTotalFrames === 0) return { initialTotalFrames: 0, finalTotalFrames: 0, removedFrames: 0, timeline: [] };
  const coords = new Set([0, initialTotalFrames]), cuts = [], mutes = [];
  for (const p of placed) { coords.add(p.tLo); coords.add(p.tHi); }
  for (const [a, b] of input.cutsHalfOpen || []) if (a < b) { const lo = Math.max(0, a), hi = Math.min(initialTotalFrames, b); if (lo < hi) { cuts.push([lo, hi]); coords.add(lo); coords.add(hi); } }
  for (const [a, b] of input.muteInclusiveTimelineFrames || []) if (a <= b) { const lo = Math.max(0, a), hi = Math.min(initialTotalFrames, b + 1); if (lo < hi) { mutes.push([lo, hi]); coords.add(lo); coords.add(hi); } }
  const xs = [...coords].sort((a, b) => a - b), timeline = [];
  let newCursor = 0;
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i], b = xs[i + 1], len = b - a;
    if (cuts.some(([l, h]) => l <= a && b <= h)) continue;
    const pl = placed.find(p => p.tLo <= a && b <= p.tHi);
    const muted = mutes.some(([l, h]) => l <= a && b <= h);
    const sIn = pl.srcBase + (a - pl.tLo), sOut = sIn + len - 1;
    const prev = timeline[timeline.length - 1];
    if (prev && prev.clipId === pl.clipId && prev.muted === muted && prev.sourceOut + 1 === sIn) {
      prev.timelineEnd = newCursor + len;
      prev.sourceOut = sOut;
    } else {
      timeline.push({ timelineStart: newCursor, timelineEnd: newCursor + len, clipId: pl.clipId, sourceIn: sIn, sourceOut: sOut, muted });
    }
    newCursor += len;
  }
  return { initialTotalFrames, finalTotalFrames: newCursor, removedFrames: initialTotalFrames - newCursor, timeline };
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
