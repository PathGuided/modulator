// Eight prospective integer-arithmetic temporal interval tasks for interval-algebra-review.
// Each task supplies a prose specification (no reference code), a pure reference `oracle(input)`,
// and 150 deterministic hidden input vectors generated from a seeded PRNG.
// Strictly disjoint from control-law-invariant-review tasks and from scratch calibration
// (calib-half-open-merge, calib-window-sweep).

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

const ri = (rnd, lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

export const TASKS = [
  // 1. Sliding half-open rate window
  {
    id: 'sliding-window-limiter',
    buildHiddenVectors() {
      const rnd = mulberry32(0x1a11f01);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const windowMs = ri(rnd, 2, 8) * 100;
        const limit = ri(rnd, 1, 4);
        const n = ri(rnd, 20, 30);
        const events = [];
        let t = ri(rnd, 0, windowMs);
        const step = [windowMs, Math.floor(windowMs / 2), 1, -1];
        for (let i = 0; i < n; i++) {
          if (i > 0) {
            if (rnd() < 0.45) t += windowMs;
            else t += ri(rnd, 0, windowMs * 2);
          }
          events.push({ tsMs: t });
        }
        vectors.push({ windowMs, limit, events });
      }
      return vectors;
    },
    oracle(input) {
      const { windowMs, limit, events } = input;
      let history = [];
      const out = [];
      for (const ev of events) {
        const low = ev.tsMs - windowMs;
        history = history.filter((h) => h >= low && h < ev.tsMs);
        const inWindow = history.length;
        const accepted = inWindow < limit;
        if (accepted) history.push(ev.tsMs);
        out.push({ inWindow, accepted });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a sliding-window rate limiter using the half-open time window \`[tsMs - windowMs, tsMs)\`.

Input: \`{ windowMs, limit, events: Array<{ tsMs }> }\` (integers; events in nondecreasing \`tsMs\`).

State before the first event: an empty array \`history\` of accepted event timestamps.

For each event in order:
1. Recompute the window as \`history = history.filter(h => h >= tsMs - windowMs && h < tsMs)\` (the lower endpoint is inclusive, the current upper endpoint is exclusive).
2. Let \`inWindow = history.length\` and \`accepted = inWindow < limit\`.
3. If \`accepted\`, append \`tsMs\` to \`history\`.
4. Emit snapshot \`{ inWindow, accepted }\`.

Return the array of snapshots, one per input event.`,
  },

  // 2. Interval merge progress using half-open [start, end)
  {
    id: 'interval-merge-progress',
    buildHiddenVectors() {
      const rnd = mulberry32(0x1a11f02);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const n = ri(rnd, 14, 24);
        const intervals = [];
        let start = ri(rnd, 0, 20);
        for (let i = 0; i < n; i++) {
          const len = ri(rnd, 1, 8);
          const end = start + len;
          intervals.push({ start, end });
          const gap = rnd() < 0.45 ? 0 : ri(rnd, -4, 6);
          start = Math.max(start, end + gap);
        }
        vectors.push({ intervals });
      }
      return vectors;
    },
    oracle(input) {
      const { intervals } = input;
      let groupStart = null;
      let groupEnd = null;
      let group = 0;
      const out = [];
      for (const { start, end } of intervals) {
        if (group === 0) {
          groupStart = start;
          groupEnd = end;
          group = 1;
        } else if (start <= groupEnd) {
          groupEnd = Math.max(groupEnd, end);
        } else {
          group += 1;
          groupStart = start;
          groupEnd = end;
        }
        out.push({ groupStart, groupEnd, group });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a progress tracker that merges half-open intervals \`[start, end)\` as they arrive in sorted order.

Input: \`{ intervals: Array<{ start, end }> }\` (integer \`start < end\`; intervals are ordered by nondecreasing \`start\`).

State before the first interval: \`groupStart = null\`, \`groupEnd = null\`, \`group = 0\`.

For each interval in order:
1. If \`group === 0\`, set \`groupStart = start\`, \`groupEnd = end\`, and \`group = 1\`.
2. Otherwise, if \`start <= groupEnd\` (overlapping OR touching half-open intervals), set \`groupEnd = Math.max(groupEnd, end)\` and keep \`groupStart\` and \`group\` unchanged.
3. Otherwise (\`start > groupEnd\`), increment \`group\` by 1 and set \`groupStart = start\`, \`groupEnd = end\`.
4. Emit snapshot \`{ groupStart, groupEnd, group }\`.

Return the array of snapshots, one per input interval.`,
  },

  // 3. Shift coverage sweep with half-open [start, end)
  {
    id: 'shift-coverage-sweep',
    buildHiddenVectors() {
      const rnd = mulberry32(0x1a11f03);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const m = ri(rnd, 2, 6);
        const shifts = [];
        for (let i = 0; i < m; i++) {
          const startMs = ri(rnd, 0, 20) * 100;
          const endMs = startMs + ri(rnd, 1, 8) * 100;
          shifts.push({ startMs, endMs });
        }
        const q = ri(rnd, 18, 28);
        const checks = [];
        for (let i = 0; i < q; i++) {
          const pick = rnd();
          let tsMs;
          if (pick < 0.4) tsMs = shifts[ri(rnd, 0, shifts.length - 1)].endMs;
          else if (pick < 0.7) tsMs = shifts[ri(rnd, 0, shifts.length - 1)].startMs;
          else tsMs = ri(rnd, 0, 32) * 100;
          checks.push({ tsMs });
        }
        vectors.push({ shifts, checks });
      }
      return vectors;
    },
    oracle(input) {
      const { shifts, checks } = input;
      const out = [];
      for (const { tsMs } of checks) {
        let active = 0;
        for (const sh of shifts) {
          if (sh.startMs <= tsMs && tsMs < sh.endMs) active += 1;
        }
        out.push({ active });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for an on-call coverage sweep over half-open shifts \`[startMs, endMs)\`.

Input: \`{ shifts: Array<{ startMs, endMs }>, checks: Array<{ tsMs }> }\` (integers with \`startMs < endMs\`).

For each check, compute the number of shifts that cover the instant using the half-open rule \`startMs <= tsMs && tsMs < endMs\` (the start endpoint is inclusive; the end endpoint is exclusive). Emit snapshot \`{ active }\` for each check in input order.

Return the array of snapshots, one per check.`,
  },

  // 4. SLA gap intervals (variable-length output array)
  {
    id: 'sla-gap-intervals',
    buildHiddenVectors() {
      const rnd = mulberry32(0x1a11f04);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const horizonStart = 0;
        const horizonEnd = ri(rnd, 8, 20);
        const m = ri(rnd, 4, 9);
        const uptime = [];
        let cursor = ri(rnd, 0, 2);
        for (let i = 0; i < m && cursor < horizonEnd; i++) {
          const start = cursor + (rnd() < 0.4 ? 0 : ri(rnd, 0, 2));
          const end = Math.min(horizonEnd, start + ri(rnd, 1, 5));
          if (end > start) uptime.push({ start, end });
          cursor = end + (rnd() < 0.4 ? 0 : ri(rnd, 1, 3));
        }
        if (rnd() < 0.4) {
          uptime.push({ start: horizonEnd - ri(rnd, 1, 3), end: horizonEnd });
          uptime.sort((a, b) => a.start - b.start || a.end - b.end);
        }
        vectors.push({ horizonStart, horizonEnd, uptime });
      }
      return vectors;
    },
    oracle(input) {
      const { horizonStart, horizonEnd, uptime } = input;
      const sorted = [...uptime].sort((a, b) => a.start - b.start || a.end - b.end);
      const gaps = [];
      let cursor = horizonStart;
      for (const { start, end } of sorted) {
        const s = Math.max(start, horizonStart);
        const e = Math.min(end, horizonEnd);
        if (e <= s) continue;
        if (s <= cursor) {
          cursor = Math.max(cursor, e);
        } else {
          gaps.push({ start: cursor, end: s });
          cursor = e;
        }
      }
      if (cursor < horizonEnd) gaps.push({ start: cursor, end: horizonEnd });
      return gaps;
    },
    spec: `Implement \`function solve(input)\` returning the non-empty uncovered gaps of \`[horizonStart, horizonEnd)\` after applying half-open uptime intervals.

Input: \`{ horizonStart, horizonEnd, uptime: Array<{ start, end }> }\` (integers with \`horizonStart < horizonEnd\`; \`uptime\` is not guaranteed sorted).

Algorithm:
1. Sort a copy of \`uptime\` by nondecreasing \`start\`, then nondecreasing \`end\`.
2. Set \`cursor = horizonStart\`. For each interval, clip it as \`s = Math.max(start, horizonStart)\` and \`e = Math.min(end, horizonEnd)\`; skip it when \`e <= s\`.
3. If \`s <= cursor\`, set \`cursor = Math.max(cursor, e)\` (adjacent coverage extends the covered prefix). Otherwise push gap \`{ start: cursor, end: s }\` and set \`cursor = e\`.
4. After all intervals, if \`cursor < horizonEnd\`, push gap \`{ start: cursor, end: horizonEnd }\` (never push a zero-length gap).
5. Return the gaps array in ascending order.

Example: horizon \`[0, 10)\` with uptime \`[{start:0,end:4},{start:4,end:10}]\` returns \`[]\`.`,
  },

  // 5. Billing window proration under half-open days
  {
    id: 'billing-window-proration',
    buildHiddenVectors() {
      const rnd = mulberry32(0x1a11f05);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const periodStartDay = ri(rnd, 0, 10);
        const periodEndDay = periodStartDay + ri(rnd, 6, 20);
        const startRate = ri(rnd, 1, 9);
        const m = ri(rnd, 6, 10);
        const days = [];
        for (let i = 0; i < m; i++) days.push(ri(rnd, periodStartDay, periodEndDay));
        days.sort((a, b) => a - b);
        const changes = days.map((day) => ({ day, rate: ri(rnd, 1, 12) }));
        vectors.push({ periodStartDay, periodEndDay, startRate, changes });
      }
      return vectors;
    },
    oracle(input) {
      const { periodStartDay, periodEndDay, startRate, changes } = input;
      let rate = startRate;
      let segStart = periodStartDay;
      let total = 0;
      const out = [];
      for (const { day, rate: newRate } of changes) {
        const clampedDay = Math.min(periodEndDay, Math.max(periodStartDay, day));
        const days = Math.max(0, clampedDay - segStart);
        total += days * rate;
        const usedRate = rate;
        rate = newRate;
        segStart = clampedDay;
        out.push({ days, usedRate, total });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for billing-window proration over half-open day boundaries \`[day, day + 1)\`.

Input: \`{ periodStartDay, periodEndDay, startRate, changes: Array<{ day, rate }> }\` (integers; changes are in nondecreasing \`day\`; each change takes effect at the start of \`day\`, so the previous rate applies to days \`[segStart, day)\`).

State before the first change: \`rate = startRate\`, \`segStart = periodStartDay\`, \`total = 0\`.

For each change in order:
1. \`clampedDay = Math.min(periodEndDay, Math.max(periodStartDay, day))\`.
2. \`days = Math.max(0, clampedDay - segStart)\`.
3. \`usedRate = rate\`; \`total += days * usedRate\`; \`rate = newRate\`; \`segStart = clampedDay\`.
4. Emit snapshot \`{ days, usedRate, total }\`.

Return the array of snapshots, one per change.`,
  },

  // 6. Reservation hold expiry (half-open activity)
  {
    id: 'reservation-hold-expiry',
    buildHiddenVectors() {
      const rnd = mulberry32(0x1a11f06);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const h = ri(rnd, 3, 6);
        const holds = [];
        for (let i = 0; i < h; i++) {
          const startMs = ri(rnd, 0, 12) * 100;
          const endMs = startMs + ri(rnd, 1, 8) * 100;
          holds.push({ id: i + 1, startMs, endMs });
        }
        const n = ri(rnd, 18, 28);
        const events = [];
        for (let i = 0; i < n; i++) {
          const pick = rnd();
          let tsMs;
          if (pick < 0.35) tsMs = holds[ri(rnd, 0, holds.length - 1)].endMs;
          else if (pick < 0.6) tsMs = holds[ri(rnd, 0, holds.length - 1)].startMs;
          else tsMs = ri(rnd, 0, 22) * 100;
          const type = rnd() < 0.25 ? 'CANCEL' : 'QUERY';
          const id = holds[ri(rnd, 0, holds.length - 1)].id;
          events.push({ tsMs, type, id });
        }
        events.sort((a, b) => a.tsMs - b.tsMs);
        vectors.push({ holds, events });
      }
      return vectors;
    },
    oracle(input) {
      const { holds, events } = input;
      const cancelled = new Set();
      const out = [];
      for (const ev of events) {
        const ts = ev.tsMs;
        if (ev.type === 'CANCEL') {
          const hold = holds.find((h) => h.id === ev.id);
          if (hold && hold.startMs <= ts && ts < hold.endMs && !cancelled.has(hold.id)) {
            cancelled.add(hold.id);
          }
        }
        let activeCount = 0;
        let expiredCount = 0;
        for (const h of holds) {
          if (cancelled.has(h.id)) continue;
          if (h.startMs <= ts && ts < h.endMs) activeCount += 1;
          if (h.endMs <= ts) expiredCount += 1;
        }
        out.push({ activeCount, expiredCount, cancelledCount: cancelled.size });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a reservation hold ledger where holds occupy half-open intervals \`[startMs, endMs)\`.

Input: \`{ holds: Array<{ id, startMs, endMs }>, events: Array<{ tsMs, type, id }> }\` (integers; events are in nondecreasing \`tsMs\`; \`type\` is \`"QUERY"\` or \`"CANCEL"\`).

State before the first event: \`cancelled = new Set()\`.

For each event at \`tsMs\`:
1. If \`type === "CANCEL"\`: find the hold with matching \`id\`. It is cancelled only when the hold currently satisfies \`startMs <= tsMs && tsMs < endMs\` and its id is not already in \`cancelled\`; then add its id to \`cancelled\`. Otherwise ignore the event.
2. Count across all holds, skipping any id in \`cancelled\`:
   - \`activeCount\` counts holds with \`startMs <= tsMs && tsMs < endMs\`;
   - \`expiredCount\` counts holds with \`endMs <= tsMs\`.
3. Emit snapshot \`{ activeCount, expiredCount, cancelledCount: cancelled.size }\`.

Return the array of snapshots, one per input event.`,
  },

  // 7. Coverage difference days across half-open periods
  {
    id: 'coverage-diff-days',
    buildHiddenVectors() {
      const rnd = mulberry32(0x1a11f07);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const aCount = ri(rnd, 3, 7);
        const bCount = ri(rnd, 4, 8);
        const aPeriods = [];
        const bPeriods = [];
        let cursor = ri(rnd, 0, 5);
        for (let i = 0; i < bCount; i++) {
          const startDay = cursor + ri(rnd, 0, 2);
          const endDay = startDay + ri(rnd, 1, 8);
          bPeriods.push({ startDay, endDay });
          cursor = endDay;
        }
        for (let i = 0; i < aCount; i++) {
          const startDay = ri(rnd, 0, 30);
          const endDay = startDay + ri(rnd, 1, 12);
          aPeriods.push({ startDay, endDay });
        }
        vectors.push({ aPeriods, bPeriods });
      }
      return vectors;
    },
    oracle(input) {
      const { aPeriods, bPeriods } = input;
      const out = [];
      for (const a of aPeriods) {
        let covered = 0;
        for (const b of bPeriods) {
          const s = Math.max(a.startDay, b.startDay);
          const e = Math.min(a.endDay, b.endDay);
          if (e > s) covered += e - s;
        }
        const total = a.endDay - a.startDay;
        out.push({ coveredDays: covered, uncoveredDays: total - covered });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` returning how many half-open days of each \`a\` period are covered by the sorted, disjoint half-open \`b\` periods.

Input: \`{ aPeriods: Array<{ startDay, endDay }>, bPeriods: Array<{ startDay, endDay }> }\` (integers with \`startDay < endDay\`; \`bPeriods\` are sorted by nondecreasing \`startDay\` and mutually disjoint).

For each \`a\` period in input order:
1. Set \`covered = 0\`. For each \`b\` period, compute \`s = Math.max(a.startDay, b.startDay)\` and \`e = Math.min(a.endDay, b.endDay)\`; when \`e > s\`, add \`e - s\` to \`covered\`.
2. Let \`total = a.endDay - a.startDay\`.
3. Emit snapshot \`{ coveredDays: covered, uncoveredDays: total - covered }\`.

Return the array of snapshots, one per \`a\` period.`,
  },

  // 8. Sweep-line endpoint order (remove ends before adding starts)
  {
    id: 'sweep-line-endpoint-order',
    buildHiddenVectors() {
      const rnd = mulberry32(0x1a11f08);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const m = ri(rnd, 3, 7);
        const intervals = [];
        for (let i = 0; i < m; i++) {
          const startMs = ri(rnd, 0, 12) * 100;
          const endMs = startMs + ri(rnd, 1, 7) * 100;
          intervals.push({ startMs, endMs });
        }
        const q = ri(rnd, 16, 26);
        const queryTimes = [];
        let t = 0;
        for (let i = 0; i < q; i++) {
          const pick = rnd();
          if (pick < 0.35) t += 100;
          else if (pick < 0.5) t = intervals[ri(rnd, 0, intervals.length - 1)].endMs;
          else if (pick < 0.65) t = intervals[ri(rnd, 0, intervals.length - 1)].startMs;
          else t += ri(rnd, 0, 200);
          queryTimes.push(t);
        }
        queryTimes.sort((a, b) => a - b);
        vectors.push({ intervals, queryTimes });
      }
      return vectors;
    },
    oracle(input) {
      const { intervals, queryTimes } = input;
      const started = new Set();
      const ended = new Set();
      const out = [];
      for (const ts of queryTimes) {
        let removed = 0;
        for (let i = 0; i < intervals.length; i++) {
          const iv = intervals[i];
          if (!ended.has(i) && iv.endMs <= ts) {
            ended.add(i);
            removed += 1;
          }
        }
        let added = 0;
        for (let i = 0; i < intervals.length; i++) {
          const iv = intervals[i];
          if (!started.has(i) && iv.startMs <= ts) {
            started.add(i);
            added += 1;
          }
        }
        let active = 0;
        for (let i = 0; i < intervals.length; i++) {
          if (started.has(i) && !ended.has(i)) active += 1;
        }
        out.push({ removed, added, active });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a sweep-line endpoint tracker over half-open intervals \`[startMs, endMs)\`.

Input: \`{ intervals: Array<{ startMs, endMs }>, queryTimes: number[] }\` (integers with \`startMs < endMs\`; \`queryTimes\` are in nondecreasing order).

Maintain two sets of interval indexes: \`started\` and \`ended\`, both empty before the first query. For each query time \`ts\` in order:
1. Remove endpoints first: for each interval index \`i\` not in \`ended\` with \`endMs <= ts\`, add \`i\` to \`ended\` and increment \`removed\` (initialize \`removed = 0\` for this query).
2. Add start endpoints second: for each interval index \`i\` not in \`started\` with \`startMs <= ts\`, add \`i\` to \`started\` and increment \`added\` (initialize \`added = 0\` for this query).
3. \`active\` is the number of interval indexes in \`started\` and not in \`ended\`.
4. Emit snapshot \`{ removed, added, active }\`.

Return the array of snapshots, one per query time.`,
  },
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
