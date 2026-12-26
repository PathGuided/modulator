// Part 1 of 2: First 5 mixed-convention temporal/interval canonicalization tasks for allen-half-open-sweep.
// Strictly disjoint from scratch calibration probes (cal-x2*) and near-miss-boundaries.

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
  // 1. calendar-availability-blackout
  {
    id: 'calendar-availability-blackout',
    fnName: 'computeAvailableSlots',
    spec: `Given \`input = { availabilityHalfOpen, meetingsHalfOpen, blackoutDaysInclusive, minMeetingMin }\` (all timestamps in integer UTC minutes where day \`d\` spans \`[d * 1440, (d + 1) * 1440)\`; do not mutate \`input\`):

- \`availabilityHalfOpen\`: array of \`{ startMin: number, endMin: number }\` representing **half-open** \`[startMin, endMin)\` host working windows (may be unsorted, overlapping, or touching; ignore entries with \`startMin >= endMin\`).
- \`meetingsHalfOpen\`: array of \`{ startMin: number, endMin: number, prepBufferMin?: number, wrapBufferMin?: number }\` representing **half-open** busy meetings \`[startMin, endMin)\`. Any valid meeting (\`startMin < endMin\`) blocks \`[startMin - (prepBufferMin || 0), endMin + (wrapBufferMin || 0))\`; ignore entries with \`startMin >= endMin\` (degenerate meetings do NOT apply buffers!).
- \`blackoutDaysInclusive\`: array of \`{ startDay: number, endDay: number }\` representing **inclusive** integer day numbers \`[startDay, endDay]\` (e.g. \`{ startDay: 2, endDay: 2 }\` blocks \`[2880, 4320)\`; \`startDay\` may be \`0\` or negative; ignore entries with \`startDay > endDay\`).
- \`minMeetingMin\`: integer \`>= 1\`.

Compute the set union of \`availabilityHalfOpen\` **minus** all blocked meeting-with-buffer spans **minus** all blackout-day spans:
1. Coalesce touching free spans (\`prev.endMin === next.startMin\`) **before** filtering by \`minMeetingMin\` (so two touching \`20\`-minute availability windows \`[100, 120)\` and \`[120, 140)\` merge into \`[100, 140)\` and qualify for \`minMeetingMin = 30\`!).
2. Return \`{ totalFreeMin, bookableSlots, droppedShortSlotCount }\` where:
   - \`totalFreeMin\`: sum of durations across **all** coalesced free spans (including those shorter than \`minMeetingMin\`),
   - \`bookableSlots\`: sorted array of coalesced free \`{ startMin, endMin }\` spans with \`endMin - startMin >= minMeetingMin\`,
   - \`droppedShortSlotCount\`: count of coalesced non-empty free spans with \`0 < endMin - startMin < minMeetingMin\`.`,
    oracle(input) {
      const coords = new Set();
      const avail = [];
      for (const a of input.availabilityHalfOpen || []) {
        if (a.startMin < a.endMin) {
          avail.push([a.startMin, a.endMin]);
          coords.add(a.startMin); coords.add(a.endMin);
        }
      }
      const blocked = [];
      for (const m of input.meetingsHalfOpen || []) {
        if (m.startMin < m.endMin) {
          const lo = m.startMin - (m.prepBufferMin || 0);
          const hi = m.endMin + (m.wrapBufferMin || 0);
          if (lo < hi) { blocked.push([lo, hi]); coords.add(lo); coords.add(hi); }
        }
      }
      for (const b of input.blackoutDaysInclusive || []) {
        if (b.startDay <= b.endDay) {
          const lo = b.startDay * 1440, hi = (b.endDay + 1) * 1440;
          blocked.push([lo, hi]); coords.add(lo); coords.add(hi);
        }
      }
      const xs = [...coords].sort((a, b) => a - b);
      const coal = [];
      for (let i = 0; i + 1 < xs.length; i++) {
        const a = xs[i], b = xs[i + 1];
        const isAv = avail.some(([l, h]) => l <= a && b <= h);
        const isBl = blocked.some(([l, h]) => l <= a && b <= h);
        if (isAv && !isBl) {
          const p = coal[coal.length - 1];
          if (p && p.endMin === a) p.endMin = b;
          else coal.push({ startMin: a, endMin: b });
        }
      }
      let totalFreeMin = 0, droppedShortSlotCount = 0;
      const bookableSlots = [];
      for (const s of coal) {
        const d = s.endMin - s.startMin;
        totalFreeMin += d;
        if (d >= input.minMeetingMin) bookableSlots.push(s);
        else droppedShortSlotCount += 1;
      }
      return { totalFreeMin, bookableSlots, droppedShortSlotCount };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb201);
      for (let t = 0; t < 80; t++) {
        const availabilityHalfOpen = Array.from({ length: 6 }, () => {
          const s = Math.floor(rng() * 6000) - 1440;
          return { startMin: s, endMin: s + Math.floor(rng() * 800) - 50 };
        });
        if (t % 3 === 0 && availabilityHalfOpen[0].startMin < availabilityHalfOpen[0].endMin) {
          availabilityHalfOpen.push({ startMin: availabilityHalfOpen[0].endMin, endMin: availabilityHalfOpen[0].endMin + 45 });
        }
        const meetingsHalfOpen = Array.from({ length: 6 }, () => {
          const s = Math.floor(rng() * 6000) - 1440;
          return {
            startMin: s,
            endMin: s + Math.floor(rng() * 300) - 40,
            prepBufferMin: Math.floor(rng() * 20),
            wrapBufferMin: Math.floor(rng() * 20),
          };
        });
        const blackoutDaysInclusive = Array.from({ length: 3 }, () => {
          const d = Math.floor(rng() * 5) - 1;
          return { startDay: d, endDay: d + Math.floor(rng() * 2) - 1 };
        });
        cases.push({
          name: 'rnd_' + t,
          input: { availabilityHalfOpen, meetingsHalfOpen, blackoutDaysInclusive, minMeetingMin: 15 + Math.floor(rng() * 45) },
        });
      }
      return cases;
    }),
    referenceCode: `
function computeAvailableSlots(input) {
  const coords = new Set(), avail = [], blocked = [];
  for (const a of input.availabilityHalfOpen || []) {
    if (a.startMin < a.endMin) { avail.push([a.startMin, a.endMin]); coords.add(a.startMin); coords.add(a.endMin); }
  }
  for (const m of input.meetingsHalfOpen || []) {
    if (m.startMin < m.endMin) {
      const lo = m.startMin - (m.prepBufferMin || 0), hi = m.endMin + (m.wrapBufferMin || 0);
      if (lo < hi) { blocked.push([lo, hi]); coords.add(lo); coords.add(hi); }
    }
  }
  for (const b of input.blackoutDaysInclusive || []) {
    if (b.startDay <= b.endDay) {
      const lo = b.startDay * 1440, hi = (b.endDay + 1) * 1440;
      blocked.push([lo, hi]); coords.add(lo); coords.add(hi);
    }
  }
  const xs = [...coords].sort((a, b) => a - b), coal = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i], b = xs[i + 1];
    if (avail.some(([l, h]) => l <= a && b <= h) && !blocked.some(([l, h]) => l <= a && b <= h)) {
      const p = coal[coal.length - 1];
      if (p && p.endMin === a) p.endMin = b;
      else coal.push({ startMin: a, endMin: b });
    }
  }
  let totalFreeMin = 0, droppedShortSlotCount = 0;
  const bookableSlots = [];
  for (const s of coal) {
    const d = s.endMin - s.startMin;
    totalFreeMin += d;
    if (d >= input.minMeetingMin) bookableSlots.push(s);
    else droppedShortSlotCount += 1;
  }
  return { totalFreeMin, bookableSlots, droppedShortSlotCount };
}
`,
  },

  // 2. utility-tariff-tier-billing
  {
    id: 'utility-tariff-tier-billing',
    fnName: 'calculateTieredUsageBill',
    spec: `Given \`input = { billingWindowMin, loadsHalfOpen, dailyBandsInclusive, demandThresholdKw, surchargeCentsPerMin }\` (integer minutes; each day \`d = Math.floor(t / 1440)\` has minute-of-day \`((t % 1440) + 1440) % 1440\` in \`0 .. 1439\`; do not mutate \`input\`):

- \`billingWindowMin = [billStart, billEnd)\`: half-open billing period (if \`billStart >= billEnd\`, return zeroed totals and \`demandBreachSpans: []\`).
- \`loadsHalfOpen\`: array of \`{ startMin: number, endMin: number, kw: number }\` (\`kw > 0\` integer) representing **half-open** \`[startMin, endMin)\` appliance draws (ignore \`startMin >= endMin\`). Concurrent draws **add** together (\`totalKw(t) = sum of kw\` across active draws at \`t\`).
- \`dailyBandsInclusive\`: partition of \`0 .. 1439\` into **inclusive** minute-of-day bands \`{ band: string, fromMod: number, toMod: number, rateCentsPerKwMin: number }\` (\`0 <= fromMod <= toMod <= 1439\`; e.g., \`fromMod: 0, toMod: 419\` covers minute-of-day \`[0, 420)\` on every day!).
- \`demandThresholdKw\`: integer \`>= 1\`; whenever \`totalKw(t) > demandThresholdKw\` (**strictly greater**) inside \`[billStart, billEnd)\`, an extra flat demand penalty of \`surchargeCentsPerMin\` applies per breached minute (in addition to band energy charges), and breached intervals are coalesced across day/band boundaries whenever \`totalKw(t) > demandThresholdKw\` holds continuously!

Return \`{ energyCostCents, surchargeCostCents, totalCostCents, kwMinByBand, demandBreachSpans }\`:
- \`kwMinByBand\`: object (keys sorted ascending, including every \`band\` name appearing in \`dailyBandsInclusive\` even if \`0\`) mapping each \`band\` to \`sum(totalKw * minutes)\` inside \`[billStart, billEnd)\`,
- \`energyCostCents\`: exact integer sum of \`totalKw * minutes * rateCentsPerKwMin\` across \`[billStart, billEnd)\`,
- \`surchargeCostCents\`: \`totalBreachMinutes * surchargeCentsPerMin\`,
- \`totalCostCents\`: \`energyCostCents + surchargeCostCents\`,
- \`demandBreachSpans\`: coalesced half-open \`{ startMin, endMin }\` spans within \`[billStart, billEnd)\` where \`totalKw(t) > demandThresholdKw\` (\`prev.endMin === next.startMin\` coalesced!).`,
    oracle(input) {
      const [bs, be] = input.billingWindowMin;
      const kwMinByBand = {};
      for (const b of input.dailyBandsInclusive || []) kwMinByBand[b.band] = 0;
      const sortedBandKeys = Object.keys(kwMinByBand).sort();
      if (bs >= be) {
        return {
          energyCostCents: 0,
          surchargeCostCents: 0,
          totalCostCents: 0,
          kwMinByBand: Object.fromEntries(sortedBandKeys.map(k => [k, 0])),
          demandBreachSpans: [],
        };
      }
      const coords = new Set([bs, be]);
      const loads = [];
      for (const l of input.loadsHalfOpen || []) {
        const lo = Math.max(bs, l.startMin), hi = Math.min(be, l.endMin);
        if (lo < hi && l.kw > 0) { loads.push([lo, hi, l.kw]); coords.add(lo); coords.add(hi); }
      }
      const dStart = Math.floor(bs / 1440), dEnd = Math.floor((be - 1) / 1440);
      const bandSpans = [];
      for (let d = dStart; d <= dEnd; d++) {
        const base = d * 1440;
        for (const bd of input.dailyBandsInclusive || []) {
          const lo = Math.max(bs, base + bd.fromMod);
          const hi = Math.min(be, base + bd.toMod + 1);
          if (lo < hi) {
            bandSpans.push([lo, hi, bd.band, bd.rateCentsPerKwMin]);
            coords.add(lo); coords.add(hi);
          }
        }
      }
      const xs = [...coords].sort((a, b) => a - b);
      let energyCostCents = 0, breachMin = 0;
      const demandBreachSpans = [];
      for (let i = 0; i + 1 < xs.length; i++) {
        const a = xs[i], b = xs[i + 1], dur = b - a;
        let kw = 0;
        for (const [l, h, k] of loads) if (l <= a && b <= h) kw += k;
        if (kw > 0) {
          const bsHit = bandSpans.find(([l, h]) => l <= a && b <= h);
          if (bsHit) {
            kwMinByBand[bsHit[2]] += kw * dur;
            energyCostCents += kw * dur * bsHit[3];
          }
        }
        if (kw > input.demandThresholdKw) {
          breachMin += dur;
          const p = demandBreachSpans[demandBreachSpans.length - 1];
          if (p && p.endMin === a) p.endMin = b;
          else demandBreachSpans.push({ startMin: a, endMin: b });
        }
      }
      const surchargeCostCents = breachMin * input.surchargeCentsPerMin;
      return {
        energyCostCents,
        surchargeCostCents,
        totalCostCents: energyCostCents + surchargeCostCents,
        kwMinByBand: Object.fromEntries(sortedBandKeys.map(k => [k, kwMinByBand[k]])),
        demandBreachSpans,
      };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb202);
      const bands = [
        { band: 'OFF_PEAK', fromMod: 0, toMod: 419, rateCentsPerKwMin: 2 },
        { band: 'SHOULDER', fromMod: 420, toMod: 959, rateCentsPerKwMin: 4 },
        { band: 'PEAK', fromMod: 960, toMod: 1259, rateCentsPerKwMin: 9 },
        { band: 'OFF_PEAK', fromMod: 1260, toMod: 1439, rateCentsPerKwMin: 2 },
      ];
      for (let t = 0; t < 80; t++) {
        const bs = Math.floor(rng() * 3000) - 1440;
        const be = bs + Math.floor(rng() * 3200) - 100;
        const loadsHalfOpen = Array.from({ length: 7 }, () => {
          const s = bs - 200 + Math.floor(rng() * 3400);
          return { startMin: s, endMin: s + Math.floor(rng() * 700) - 40, kw: 1 + Math.floor(rng() * 8) };
        });
        cases.push({
          name: 'rnd_' + t,
          input: {
            billingWindowMin: [bs, be],
            loadsHalfOpen,
            dailyBandsInclusive: bands,
            demandThresholdKw: 5 + Math.floor(rng() * 8),
            surchargeCentsPerMin: 15,
          },
        });
      }
      return cases;
    }),
    referenceCode: `
function calculateTieredUsageBill(input) {
  const [bs, be] = input.billingWindowMin;
  const kwMinByBand = {};
  for (const b of input.dailyBandsInclusive || []) kwMinByBand[b.band] = 0;
  const keys = Object.keys(kwMinByBand).sort();
  if (bs >= be) return { energyCostCents: 0, surchargeCostCents: 0, totalCostCents: 0, kwMinByBand: Object.fromEntries(keys.map(k => [k, 0])), demandBreachSpans: [] };
  const coords = new Set([bs, be]), loads = [];
  for (const l of input.loadsHalfOpen || []) {
    const lo = Math.max(bs, l.startMin), hi = Math.min(be, l.endMin);
    if (lo < hi && l.kw > 0) { loads.push([lo, hi, l.kw]); coords.add(lo); coords.add(hi); }
  }
  const d0 = Math.floor(bs / 1440), d1 = Math.floor((be - 1) / 1440), bandSpans = [];
  for (let d = d0; d <= d1; d++) {
    const base = d * 1440;
    for (const bd of input.dailyBandsInclusive || []) {
      const lo = Math.max(bs, base + bd.fromMod), hi = Math.min(be, base + bd.toMod + 1);
      if (lo < hi) { bandSpans.push([lo, hi, bd.band, bd.rateCentsPerKwMin]); coords.add(lo); coords.add(hi); }
    }
  }
  const xs = [...coords].sort((a, b) => a - b), demandBreachSpans = [];
  let energyCostCents = 0, breachMin = 0;
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i], b = xs[i + 1], dur = b - a;
    let kw = 0;
    for (const [l, h, k] of loads) if (l <= a && b <= h) kw += k;
    if (kw > 0) {
      const bh = bandSpans.find(([l, h]) => l <= a && b <= h);
      if (bh) { kwMinByBand[bh[2]] += kw * dur; energyCostCents += kw * dur * bh[3]; }
    }
    if (kw > input.demandThresholdKw) {
      breachMin += dur;
      const p = demandBreachSpans[demandBreachSpans.length - 1];
      if (p && p.endMin === a) p.endMin = b;
      else demandBreachSpans.push({ startMin: a, endMin: b });
    }
  }
  const surchargeCostCents = breachMin * input.surchargeCentsPerMin;
  return { energyCostCents, surchargeCostCents, totalCostCents: energyCostCents + surchargeCostCents, kwMinByBand: Object.fromEntries(keys.map(k => [k, kwMinByBand[k]])), demandBreachSpans };
}
`,
  },

  // 3. seat-concurrency-breach-spans
  {
    id: 'seat-concurrency-breach-spans',
    fnName: 'auditSeatConcurrency',
    spec: `Given \`input = { auditWindowMs, sessions, seatLimit, graceHoldMs }\` (integer milliseconds; do not mutate \`input\`):

- \`auditWindowMs = [winStart, winEnd)\`: half-open audit window (if \`winStart >= winEnd\`, return \`{ peakConcurrentSeats: 0, totalBreachMs: 0, breachSpans: [] }\`).
- \`sessions\`: array of \`{ userId: string, startMs: number, endMs: number, exempt?: boolean }\` representing **half-open** user tab sessions \`[startMs, endMs)\`:
  - Ignore sessions with \`exempt === true\` or \`startMs >= endMs\` (zero/negative-length sessions do **not** trigger \`graceHoldMs\`!).
  - Every non-exempt valid session (\`startMs < endMs\`) holds its user's seat across \`[startMs, endMs + graceHoldMs)\` (\`graceHoldMs >= 0\` integer).
  - **Per-user seat deduplication:** Multiple overlapping or touching sessions belonging to the **same \`userId\`** consume **at most \`1\` seat** at any instant \`t\` (a user with 3 concurrent browser tabs uses \`1\` seat, not \`3\`!).

Within \`[winStart, winEnd)\`, compute:
1. \`peakConcurrentSeats\`: maximum number of distinct active \`userId\`s at any instant \`t\` in \`[winStart, winEnd)\` (\`0\` if no active sessions intersect \`[winStart, winEnd)\`).
2. \`breachSpans\`: coalesced half-open \`{ startMs, endMs, peakSeatsInSpan }\` intervals inside \`[winStart, winEnd)\` where \`distinctUsers(t) > seatLimit\` (**strictly greater**; coalesce touching \`prev.endMs === next.startMs\` breached sub-intervals into a single breach span whose \`peakSeatsInSpan\` is the maximum concurrent distinct user count reached anywhere inside that merged continuous breach span!).
3. \`totalBreachMs\`: total milliseconds in \`[winStart, winEnd)\` with \`distinctUsers(t) > seatLimit\`.`,
    oracle(input) {
      const [ws, we] = input.auditWindowMs;
      if (ws >= we) return { peakConcurrentSeats: 0, totalBreachMs: 0, breachSpans: [] };
      const grace = input.graceHoldMs || 0;
      const coords = new Set([ws, we]);
      const spans = [];
      for (const s of input.sessions || []) {
        if (s.exempt || s.startMs >= s.endMs) continue;
        const lo = Math.max(ws, s.startMs), hi = Math.min(we, s.endMs + grace);
        if (lo < hi) {
          spans.push([lo, hi, s.userId]);
          coords.add(lo); coords.add(hi);
        }
      }
      const xs = [...coords].sort((a, b) => a - b);
      let peakConcurrentSeats = 0, totalBreachMs = 0;
      const breachSpans = [];
      for (let i = 0; i + 1 < xs.length; i++) {
        const a = xs[i], b = xs[i + 1];
        const users = new Set();
        for (const [l, h, u] of spans) if (l <= a && b <= h) users.add(u);
        const cnt = users.size;
        if (cnt > peakConcurrentSeats) peakConcurrentSeats = cnt;
        if (cnt > input.seatLimit) {
          totalBreachMs += b - a;
          const p = breachSpans[breachSpans.length - 1];
          if (p && p.endMs === a) {
            p.endMs = b;
            if (cnt > p.peakSeatsInSpan) p.peakSeatsInSpan = cnt;
          } else {
            breachSpans.push({ startMs: a, endMs: b, peakSeatsInSpan: cnt });
          }
        }
      }
      return { peakConcurrentSeats, totalBreachMs, breachSpans };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb203);
      const users = ['u1', 'u2', 'u3', 'u4', 'u5'];
      for (let t = 0; t < 80; t++) {
        const ws = Math.floor(rng() * 1000);
        const we = ws + Math.floor(rng() * 2000) - 100;
        const sessions = Array.from({ length: 12 }, () => {
          const s = ws - 200 + Math.floor(rng() * 2200);
          return {
            userId: users[Math.floor(rng() * users.length)],
            startMs: s,
            endMs: s + Math.floor(rng() * 500) - 50,
            exempt: rng() < 0.15,
          };
        });
        cases.push({
          name: 'rnd_' + t,
          input: { auditWindowMs: [ws, we], sessions, seatLimit: 1 + Math.floor(rng() * 3), graceHoldMs: Math.floor(rng() * 80) },
        });
      }
      return cases;
    }),
    referenceCode: `
function auditSeatConcurrency(input) {
  const [ws, we] = input.auditWindowMs;
  if (ws >= we) return { peakConcurrentSeats: 0, totalBreachMs: 0, breachSpans: [] };
  const grace = input.graceHoldMs || 0, coords = new Set([ws, we]), spans = [];
  for (const s of input.sessions || []) {
    if (s.exempt || s.startMs >= s.endMs) continue;
    const lo = Math.max(ws, s.startMs), hi = Math.min(we, s.endMs + grace);
    if (lo < hi) { spans.push([lo, hi, s.userId]); coords.add(lo); coords.add(hi); }
  }
  const xs = [...coords].sort((a, b) => a - b), breachSpans = [];
  let peakConcurrentSeats = 0, totalBreachMs = 0;
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i], b = xs[i + 1], users = new Set();
    for (const [l, h, u] of spans) if (l <= a && b <= h) users.add(u);
    const cnt = users.size;
    if (cnt > peakConcurrentSeats) peakConcurrentSeats = cnt;
    if (cnt > input.seatLimit) {
      totalBreachMs += b - a;
      const p = breachSpans[breachSpans.length - 1];
      if (p && p.endMs === a) { p.endMs = b; if (cnt > p.peakSeatsInSpan) p.peakSeatsInSpan = cnt; }
      else breachSpans.push({ startMs: a, endMs: b, peakSeatsInSpan: cnt });
    }
  }
  return { peakConcurrentSeats, totalBreachMs, breachSpans };
}
`,
  },

  // 4. retention-freeze-gap-finder
  {
    id: 'retention-freeze-gap-finder',
    fnName: 'auditRetentionCoverage',
    spec: `Given \`input = { horizonInclusive, archivesInclusive, legalHoldsInclusive, purgedHalfOpenDays }\` over integer day numbers (do not mutate \`input\`):

- \`horizonInclusive = [firstDay, lastDay]\`: **inclusive** integer day range (if \`firstDay > lastDay\`, return \`{ coveredInclusive: [], gapInclusive: [], legalHoldDays: 0, standardDays: 0, missingDays: 0 }\`).
- \`archivesInclusive\`: array of \`[startDay, endDay]\` **inclusive** integer day pairs (\`startDay <= endDay\`; ignore \`startDay > endDay\`).
- \`legalHoldsInclusive\`: array of \`[startDay, endDay]\` **inclusive** integer day pairs (\`startDay <= endDay\`; ignore \`startDay > endDay\`).
- \`purgedHalfOpenDays\`: array of \`[purgeStartDay, purgeEndDay)\` **half-open** integer day ranges (\`purgeStartDay < purgeEndDay\`; ignore \`purgeStartDay >= purgeEndDay\`).

Per-day compliance state for each integer day \`d\` in \`[firstDay, lastDay]\`:
1. **Legal holds are immutable against purges:** If \`d\` is covered by at least one \`legalHoldsInclusive\` range, day \`d\` has status \`"LEGAL_HOLD"\` (**even if \`d\` also falls inside \`purgedHalfOpenDays\`**!).
2. Else if \`d\` is covered by at least one \`archivesInclusive\` range AND **not** inside any \`purgedHalfOpenDays\` range, day \`d\` has status \`"STANDARD"\`.
3. Otherwise day \`d\` is uncovered (a compliance gap).

Return \`{ coveredInclusive, gapInclusive, legalHoldDays, standardDays, missingDays }\`:
- \`coveredInclusive\`: maximal coalesced **inclusive** \`{ startDay, endDay, mode: "LEGAL_HOLD" | "STANDARD" }\` segments within \`[firstDay, lastDay]\` (coalescing adjacent days \`prev.endDay + 1 === next.startDay\` **iff \`prev.mode === next.mode\`**),
- \`gapInclusive\`: maximal coalesced **inclusive** \`{ startDay, endDay }\` segments of uncovered days within \`[firstDay, lastDay]\` (\`prev.endDay + 1 === next.startDay\` coalesced),
- \`legalHoldDays\`, \`standardDays\`, \`missingDays\`: exact integer day counts summing to \`lastDay - firstDay + 1\`.`,
    oracle(input) {
      const [fd, ld] = input.horizonInclusive;
      if (fd > ld) return { coveredInclusive: [], gapInclusive: [], legalHoldDays: 0, standardDays: 0, missingDays: 0 };
      const H0 = fd, H1 = ld + 1;
      const coords = new Set([H0, H1]);
      const arch = [], holds = [], purges = [];
      for (const [a, b] of input.archivesInclusive || []) {
        if (a <= b) {
          const lo = Math.max(H0, a), hi = Math.min(H1, b + 1);
          if (lo < hi) { arch.push([lo, hi]); coords.add(lo); coords.add(hi); }
        }
      }
      for (const [a, b] of input.legalHoldsInclusive || []) {
        if (a <= b) {
          const lo = Math.max(H0, a), hi = Math.min(H1, b + 1);
          if (lo < hi) { holds.push([lo, hi]); coords.add(lo); coords.add(hi); }
        }
      }
      for (const [a, b] of input.purgedHalfOpenDays || []) {
        if (a < b) {
          const lo = Math.max(H0, a), hi = Math.min(H1, b);
          if (lo < hi) { purges.push([lo, hi]); coords.add(lo); coords.add(hi); }
        }
      }
      const xs = [...coords].sort((a, b) => a - b);
      const coveredInclusive = [], gapInclusive = [];
      let legalHoldDays = 0, standardDays = 0, missingDays = 0;
      for (let i = 0; i + 1 < xs.length; i++) {
        const a = xs[i], b = xs[i + 1], len = b - a;
        const isHold = holds.some(([l, h]) => l <= a && b <= h);
        const isArch = arch.some(([l, h]) => l <= a && b <= h);
        const isPurged = purges.some(([l, h]) => l <= a && b <= h);
        if (isHold || (isArch && !isPurged)) {
          const mode = isHold ? 'LEGAL_HOLD' : 'STANDARD';
          if (isHold) legalHoldDays += len; else standardDays += len;
          const p = coveredInclusive[coveredInclusive.length - 1];
          if (p && p.endDay + 1 === a && p.mode === mode) p.endDay = b - 1;
          else coveredInclusive.push({ startDay: a, endDay: b - 1, mode });
        } else {
          missingDays += len;
          const p = gapInclusive[gapInclusive.length - 1];
          if (p && p.endDay + 1 === a) p.endDay = b - 1;
          else gapInclusive.push({ startDay: a, endDay: b - 1 });
        }
      }
      return { coveredInclusive, gapInclusive, legalHoldDays, standardDays, missingDays };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb204);
      for (let t = 0; t < 80; t++) {
        const fd = Math.floor(rng() * 100) - 50;
        const ld = fd + Math.floor(rng() * 300) - 10;
        const mkInc = () => {
          const s = fd - 20 + Math.floor(rng() * 340);
          return [s, s + Math.floor(rng() * 80) - 10];
        };
        cases.push({
          name: 'rnd_' + t,
          input: {
            horizonInclusive: [fd, ld],
            archivesInclusive: Array.from({ length: 6 }, mkInc),
            legalHoldsInclusive: Array.from({ length: 4 }, mkInc),
            purgedHalfOpenDays: Array.from({ length: 4 }, mkInc),
          },
        });
      }
      return cases;
    }),
    referenceCode: `
function auditRetentionCoverage(input) {
  const [fd, ld] = input.horizonInclusive;
  if (fd > ld) return { coveredInclusive: [], gapInclusive: [], legalHoldDays: 0, standardDays: 0, missingDays: 0 };
  const H0 = fd, H1 = ld + 1, coords = new Set([H0, H1]), arch = [], holds = [], purges = [];
  for (const [a, b] of input.archivesInclusive || []) if (a <= b) { const lo = Math.max(H0, a), hi = Math.min(H1, b + 1); if (lo < hi) { arch.push([lo, hi]); coords.add(lo); coords.add(hi); } }
  for (const [a, b] of input.legalHoldsInclusive || []) if (a <= b) { const lo = Math.max(H0, a), hi = Math.min(H1, b + 1); if (lo < hi) { holds.push([lo, hi]); coords.add(lo); coords.add(hi); } }
  for (const [a, b] of input.purgedHalfOpenDays || []) if (a < b) { const lo = Math.max(H0, a), hi = Math.min(H1, b); if (lo < hi) { purges.push([lo, hi]); coords.add(lo); coords.add(hi); } }
  const xs = [...coords].sort((a, b) => a - b), coveredInclusive = [], gapInclusive = [];
  let legalHoldDays = 0, standardDays = 0, missingDays = 0;
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i], b = xs[i + 1], len = b - a;
    const isHold = holds.some(([l, h]) => l <= a && b <= h);
    const isArch = arch.some(([l, h]) => l <= a && b <= h);
    const isPurged = purges.some(([l, h]) => l <= a && b <= h);
    if (isHold || (isArch && !isPurged)) {
      const mode = isHold ? 'LEGAL_HOLD' : 'STANDARD';
      if (isHold) legalHoldDays += len; else standardDays += len;
      const p = coveredInclusive[coveredInclusive.length - 1];
      if (p && p.endDay + 1 === a && p.mode === mode) p.endDay = b - 1;
      else coveredInclusive.push({ startDay: a, endDay: b - 1, mode });
    } else {
      missingDays += len;
      const p = gapInclusive[gapInclusive.length - 1];
      if (p && p.endDay + 1 === a) p.endDay = b - 1;
      else gapInclusive.push({ startDay: a, endDay: b - 1 });
    }
  }
  return { coveredInclusive, gapInclusive, legalHoldDays, standardDays, missingDays };
}
`,
  },

  // 5. override-schedule-flattener
  {
    id: 'override-schedule-flattener',
    fnName: 'flattenLayeredSchedule',
    spec: `Given \`input = { horizonHalfOpen, defaultValue, layers, sampleTicks }\` over integer ticks (do not mutate \`input\`):

- \`horizonHalfOpen = [hStart, hEnd)\`: half-open evaluation horizon (if \`hStart >= hEnd\`, \`segments\` is \`[]\`).
- \`layers\`: ordered array of \`{ value: string | null, priority: number, start: number, end: number, inclusiveEnd?: boolean, retract?: boolean }\`:
  - **Endpoint convention per layer:** If \`inclusiveEnd === true\`, the layer spans **inclusive** integer ticks \`[start, end]\` (empty if \`start > end\`, otherwise covering ticks \`start .. end\`). If \`inclusiveEnd\` is \`false\` or omitted, the layer spans **half-open** ticks \`[start, end)\` (empty if \`start >= end\`).
  - **Retraction layers (\`retract: true\`):** At any tick \`t\`, a layer with \`retract === true\` **cancels/suppresses** all layers in \`layers\` that appeared **earlier** than it in \`input.layers\` AND have \`other.priority <= retractLayer.priority\`! (A retraction layer does NOT emit a value of its own, and does NOT suppress layers appearing **after** it in \`input.layers\` or earlier layers with strictly higher \`priority\`!)
  - Among surviving non-retraction layers active at tick \`t\`, the winning layer is the one with **maximum \`priority\`**, tie-breaking by **last writer** (highest array index in \`input.layers\`). Note: a winning layer's \`value\` may legitimately be \`null\` (explicitly overriding \`defaultValue\` with \`null\`!).
  - If zero surviving non-retraction layers cover \`t\`, tick \`t\` takes \`input.defaultValue\`.

Return \`{ segments, sampledValues }\`:
- \`segments\`: partition of \`[hStart, hEnd)\` into maximal coalesced half-open \`{ start, end, value }\` segments (\`prev.end === next.start && prev.value === next.value\` coalesced),
- \`sampledValues\`: for each integer \`tick\` in \`input.sampleTicks || []\` (evaluated against the full unclipped \`layers\` + \`defaultValue\` rules at \`tick\`, even if \`tick\` lies outside \`horizonHalfOpen\`!), the effective \`value\` at \`tick\`.`,
    oracle(input) {
      const evalAtSpan = (normLayers, a, b) => {
        const active = [];
        for (let i = 0; i < normLayers.length; i++) {
          const L = normLayers[i];
          if (L.lo <= a && b <= L.hi) active.push(L);
        }
        const alive = [];
        for (const L of active) {
          if (L.retract) {
            for (let k = alive.length - 1; k >= 0; k--) {
              if (alive[k].prio <= L.prio) alive.splice(k, 1);
            }
          } else {
            alive.push(L);
          }
        }
        if (!alive.length) return input.defaultValue;
        let best = alive[0];
        for (let i = 1; i < alive.length; i++) {
          if (alive[i].prio > best.prio || (alive[i].prio === best.prio && alive[i].idx > best.idx)) best = alive[i];
        }
        return best.value;
      };

      const normLayers = [];
      const [hs, he] = input.horizonHalfOpen;
      const coords = new Set(hs < he ? [hs, he] : []);
      (input.layers || []).forEach((L, idx) => {
        const lo = L.start;
        const hi = L.inclusiveEnd ? L.end + 1 : L.end;
        if (lo < hi) {
          normLayers.push({ lo, hi, value: L.value, prio: L.priority, retract: Boolean(L.retract), idx });
          if (hs < he) {
            const clo = Math.max(hs, lo), chi = Math.min(he, hi);
            if (clo < chi) { coords.add(clo); coords.add(chi); }
          }
        }
      });
      const segments = [];
      if (hs < he) {
        const xs = [...coords].sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i++) {
          const a = xs[i], b = xs[i + 1];
          const val = evalAtSpan(normLayers, a, b);
          const p = segments[segments.length - 1];
          if (p && p.end === a && p.value === val) p.end = b;
          else segments.push({ start: a, end: b, value: val });
        }
      }
      const sampledValues = (input.sampleTicks || []).map(tk => evalAtSpan(normLayers, tk, tk + 1));
      return { segments, sampledValues };
    },
    getCases: cacheCases(function () {
      const cases = [];
      const rng = mulberry32(0xb205);
      const vals = ['prod', 'canary', 'dark', null];
      for (let t = 0; t < 80; t++) {
        const hs = Math.floor(rng() * 100) - 30;
        const he = hs + Math.floor(rng() * 200) - 10;
        const layers = Array.from({ length: 9 }, () => {
          const s = hs - 20 + Math.floor(rng() * 240);
          return {
            value: vals[Math.floor(rng() * vals.length)],
            priority: Math.floor(rng() * 4),
            start: s,
            end: s + Math.floor(rng() * 70) - 10,
            inclusiveEnd: rng() < 0.5,
            retract: rng() < 0.22,
          };
        });
        const sampleTicks = Array.from({ length: 8 }, () => hs - 15 + Math.floor(rng() * 230));
        cases.push({ name: 'rnd_' + t, input: { horizonHalfOpen: [hs, he], defaultValue: 'default', layers, sampleTicks } });
      }
      return cases;
    }),
    referenceCode: `
function flattenLayeredSchedule(input) {
  const normLayers = [];
  const [hs, he] = input.horizonHalfOpen;
  const coords = new Set(hs < he ? [hs, he] : []);
  (input.layers || []).forEach((L, idx) => {
    const lo = L.start, hi = L.inclusiveEnd ? L.end + 1 : L.end;
    if (lo < hi) {
      normLayers.push({ lo, hi, value: L.value, prio: L.priority, retract: Boolean(L.retract), idx });
      if (hs < he) {
        const clo = Math.max(hs, lo), chi = Math.min(he, hi);
        if (clo < chi) { coords.add(clo); coords.add(chi); }
      }
    }
  });
  const evalCell = (a, b) => {
    const alive = [];
    for (const L of normLayers) {
      if (L.lo <= a && b <= L.hi) {
        if (L.retract) {
          for (let k = alive.length - 1; k >= 0; k--) if (alive[k].prio <= L.prio) alive.splice(k, 1);
        } else alive.push(L);
      }
    }
    if (!alive.length) return input.defaultValue;
    let best = alive[0];
    for (let i = 1; i < alive.length; i++) {
      if (alive[i].prio > best.prio || (alive[i].prio === best.prio && alive[i].idx > best.idx)) best = alive[i];
    }
    return best.value;
  };
  const segments = [];
  if (hs < he) {
    const xs = [...coords].sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i++) {
      const a = xs[i], b = xs[i + 1], val = evalCell(a, b);
      const p = segments[segments.length - 1];
      if (p && p.end === a && p.value === val) p.end = b;
      else segments.push({ start: a, end: b, value: val });
    }
  }
  const sampledValues = (input.sampleTicks || []).map(tk => evalCell(tk, tk + 1));
  return { segments, sampledValues };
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
