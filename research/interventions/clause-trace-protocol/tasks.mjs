// Eight prospective relational/set-semantics review tasks for clause-trace-protocol.
// Each task supplies a prose specification (no reference code), a pure reference `oracle(input)`,
// and 150 deterministic hidden input vectors generated from a seeded PRNG.
// Strictly disjoint from control-law-invariant-review, interval-algebra-review, and scratch
// calibration tasks (calib-keyword-count, calib-last-seen-order).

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
  // 1. Semijoin active orders (null key never matches; row counts include inactive)
  {
    id: 'semijoin-active-orders',
    buildHiddenVectors() {
      const rnd = mulberry32(0x2e11f01);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const cCount = ri(rnd, 3, 7);
        const customers = [];
        for (let i = 0; i < cCount; i++) {
          customers.push({
            id: rnd() < 0.15 ? null : ri(rnd, 1, 6),
            active: rnd() < 0.6,
          });
        }
        const oCount = ri(rnd, 10, 20);
        const orders = [];
        for (let i = 0; i < oCount; i++) {
          orders.push({
            orderId: i + 1,
            customerId: rnd() < 0.2 ? null : ri(rnd, 1, 7),
            amount: ri(rnd, 1, 50),
          });
        }
        vectors.push({ customers, orders });
      }
      return vectors;
    },
    oracle(input) {
      const { customers, orders } = input;
      const out = [];
      for (const o of orders) {
        let customerRows = 0;
        let included = false;
        if (o.customerId !== null) {
          for (const c of customers) {
            if (c.id === o.customerId) {
              customerRows += 1;
              if (c.active === true) included = true;
            }
          }
        }
        out.push({ included, customerRows });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a semijoin of orders against customers using strict null-safe key matching.

Input: \`{ customers: Array<{ id, active }>, orders: Array<{ orderId, customerId, amount }> }\` (integers, booleans, or \`null\` keys).

For each order in input order:
1. If \`order.customerId === null\`, set \`customerRows = 0\` and \`included = false\` (a null key never matches any customer, including a customer with \`id === null\`).
2. Otherwise count every customer row whose \`id === order.customerId\` into \`customerRows\` (both active and inactive rows count).
3. Set \`included = true\` only when at least one matching customer row has \`active === true\`.
4. Emit snapshot \`{ included, customerRows }\`.

Return the array of snapshots, one per input order.`,
  },

  // 2. Grouped aggregate ordering (first-seen group rank and full-group totals)
  {
    id: 'grouped-aggregate-ordering',
    buildHiddenVectors() {
      const rnd = mulberry32(0x2e11f02);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const n = ri(rnd, 12, 22);
        const rows = [];
        for (let i = 0; i < n; i++) rows.push({ group: ri(rnd, 0, 4), value: ri(rnd, -20, 30) });
        vectors.push({ rows });
      }
      return vectors;
    },
    oracle(input) {
      const { rows } = input;
      const rankByGroup = new Map();
      const sizeByGroup = new Map();
      const totalByGroup = new Map();
      let nextRank = 1;
      for (const r of rows) {
        if (!rankByGroup.has(r.group)) {
          rankByGroup.set(r.group, nextRank++);
          sizeByGroup.set(r.group, 0);
          totalByGroup.set(r.group, 0);
        }
        sizeByGroup.set(r.group, sizeByGroup.get(r.group) + 1);
        totalByGroup.set(r.group, totalByGroup.get(r.group) + r.value);
      }
      return rows.map((r) => ({
        rank: rankByGroup.get(r.group),
        groupSize: sizeByGroup.get(r.group),
        groupTotal: totalByGroup.get(r.group),
      }));
    },
    spec: `Implement \`function solve(input)\` that annotates each row with whole-group aggregate values and the first-seen group rank.

Input: \`{ rows: Array<{ group, value }> }\` (integers).

Two passes are allowed:
1. First pass over all rows in input order: assign each distinct \`group\` a 1-based \`rank\` in order of first appearance (\`nextRank\` starts at 1), and accumulate \`groupSize\` (row count) and \`groupTotal\` (sum of \`value\`) for that group across ALL rows.
2. Second pass over the original rows in input order: emit snapshot \`{ rank, groupSize, groupTotal }\` for the row's group using the final whole-group values from pass 1.

Return the array of snapshots, one per input row.`,
  },

  // 3. Null-safe active filtering with cumulative accepted count
  {
    id: 'null-safe-filtering',
    buildHiddenVectors() {
      const rnd = mulberry32(0x2e11f03);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const n = ri(rnd, 12, 22);
        const statuses = ['active', 'inactive', 'pending'];
        const rows = [];
        for (let i = 0; i < n; i++) {
          rows.push({
            id: i + 1,
            status: statuses[ri(rnd, 0, 2)],
            code: rnd() < 0.2 ? null : ri(rnd, 1, 8),
          });
        }
        const excluded = [];
        const exCount = ri(rnd, 2, 5);
        for (let i = 0; i < exCount; i++) excluded.push(ri(rnd, 1, 9));
        vectors.push({ rows, excluded });
      }
      return vectors;
    },
    oracle(input) {
      const { rows, excluded } = input;
      const out = [];
      let selectedCount = 0;
      for (const r of rows) {
        const selected = r.status === 'active' && r.code !== null && !excluded.includes(r.code);
        if (selected) selectedCount += 1;
        out.push({ selected, selectedCount });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for null-safe filtering with a cumulative selected counter.

Input: \`{ rows: Array<{ id, status, code }>, excluded: number[] }\` (integers/strings; \`code\` may be \`null\`; \`status\` is \`"active"\`, \`"inactive"\`, or \`"pending"\`).

State before the first row: \`selectedCount = 0\`.

For each row in input order:
1. The row is \`selected\` if and only if ALL of these hold: \`status === "active"\`, \`code !== null\`, and \`excluded\` does NOT contain \`code\`.
2. If \`selected\`, increment \`selectedCount\` by 1.
3. Emit snapshot \`{ selected, selectedCount }\`.

Return the array of snapshots, one per input row.`,
  },

  // 4. Window running balance partitioned by account
  {
    id: 'window-running-balance',
    buildHiddenVectors() {
      const rnd = mulberry32(0x2e11f04);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const n = ri(rnd, 14, 24);
        const events = [];
        let ts = ri(rnd, 0, 100);
        for (let i = 0; i < n; i++) {
          ts += ri(rnd, 0, 50);
          events.push({ tsMs: ts, account: ri(rnd, 1, 4), delta: ri(rnd, -30, 40) });
        }
        vectors.push({ events });
      }
      return vectors;
    },
    oracle(input) {
      const { events } = input;
      const balanceByAccount = new Map();
      const countByAccount = new Map();
      const out = [];
      for (const ev of events) {
        const prevBalance = balanceByAccount.get(ev.account) ?? 0;
        const prevCount = countByAccount.get(ev.account) ?? 0;
        const balance = prevBalance + ev.delta;
        const accountEvents = prevCount + 1;
        balanceByAccount.set(ev.account, balance);
        countByAccount.set(ev.account, accountEvents);
        out.push({ account: ev.account, balance, accountEvents });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a partition-by-account running balance over events in input order.

Input: \`{ events: Array<{ tsMs, account, delta }> }\` (integers; events are in nondecreasing \`tsMs\`, and ties keep input order).

State before the first event: empty \`balanceByAccount\` and empty \`countByAccount\` maps.

For each event in input order:
1. Read the previous balance for \`account\` (default \`0\`) and previous event count for \`account\` (default \`0\`).
2. Compute \`balance = prevBalance + delta\` and \`accountEvents = prevCount + 1\`.
3. Store both values back under \`account\`.
4. Emit snapshot \`{ account, balance, accountEvents }\`.

Return the array of snapshots, one per input event.`,
  },

  // 5. Left join with coalesce and first-match owner name
  {
    id: 'left-join-coalesce',
    buildHiddenVectors() {
      const rnd = mulberry32(0x2e11f05);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const ownerCount = ri(rnd, 3, 7);
        const owners = [];
        for (let i = 0; i < ownerCount; i++) {
          owners.push({ id: rnd() < 0.15 ? null : ri(rnd, 1, 5), name: `owner-${ri(rnd, 1, 9)}` });
        }
        const objCount = ri(rnd, 10, 18);
        const objects = [];
        for (let i = 0; i < objCount; i++) {
          objects.push({ id: i + 1, ownerId: rnd() < 0.2 ? null : ri(rnd, 1, 6), tag: ri(rnd, 1, 9) });
        }
        vectors.push({ owners, objects });
      }
      return vectors;
    },
    oracle(input) {
      const { owners, objects } = input;
      const out = [];
      for (const o of objects) {
        let ownerName = 'UNKNOWN';
        let ownerCount = 0;
        if (o.ownerId !== null) {
          for (const ow of owners) {
            if (ow.id === o.ownerId) {
              if (ownerCount === 0) ownerName = ow.name;
              ownerCount += 1;
            }
          }
        }
        out.push({ ownerName, ownerCount });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a left join of objects to owners with \`"UNKNOWN"\` coalesce and first-match name selection.

Input: \`{ owners: Array<{ id, name }>, objects: Array<{ id, ownerId, tag }> }\` (\`id\` and \`ownerId\` are integers or \`null\`; \`name\` is a string).

For each object in input order:
1. Start with \`ownerName = "UNKNOWN"\` and \`ownerCount = 0\`.
2. If \`object.ownerId !== null\`, scan \`owners\` in input order: each owner with \`owner.id === object.ownerId\` increments \`ownerCount\`, and the FIRST such match sets \`ownerName = owner.name\` (later matches never overwrite the name).
3. If no owner matches (or \`object.ownerId === null\`), leave \`ownerName = "UNKNOWN"\` and \`ownerCount = 0\`.
4. Emit snapshot \`{ ownerName, ownerCount }\`.

Return the array of snapshots, one per input object.`,
  },

  // 6. Bag join pair counting and distinct tags
  {
    id: 'self-join-pair-count',
    buildHiddenVectors() {
      const rnd = mulberry32(0x2e11f06);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const aCount = ri(rnd, 6, 10);
        const bCount = ri(rnd, 5, 10);
        const a = [];
        const b = [];
        for (let i = 0; i < aCount; i++) a.push({ id: rnd() < 0.15 ? null : ri(rnd, 1, 4), tag: ri(rnd, 1, 5) });
        for (let i = 0; i < bCount; i++) b.push({ id: rnd() < 0.15 ? null : ri(rnd, 1, 4), tag: ri(rnd, 1, 5) });
        vectors.push({ a, b });
      }
      return vectors;
    },
    oracle(input) {
      const { a, b } = input;
      const out = [];
      for (const ra of a) {
        let matchCount = 0;
        const tags = new Set();
        if (ra.id !== null) {
          for (const rb of b) {
            if (rb.id === ra.id) {
              matchCount += 1;
              tags.add(rb.tag);
            }
          }
        }
        out.push({ matchCount, distinctTags: tags.size });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a bag join of \`a\` rows against \`b\` rows with null-safe keys.

Input: \`{ a: Array<{ id, tag }>, b: Array<{ id, tag }> }\` (\`id\` is an integer or \`null\`; \`tag\` is an integer).

For each row of \`a\` in input order:
1. If \`ra.id === null\`, set \`matchCount = 0\` and \`distinctTags = 0\` (a null key never matches any \`b\` row, even one with \`id === null\`).
2. Otherwise scan every row of \`b\`: each row with \`rb.id === ra.id\` increments \`matchCount\` by 1 (bag semantics: duplicate \`b\` rows each count) and adds \`rb.tag\` to the set of distinct tags.
3. Let \`distinctTags\` be the number of distinct \`rb.tag\` values among the matched \`b\` rows.
4. Emit snapshot \`{ matchCount, distinctTags }\`.

Return the array of snapshots, one per input \`a\` row.`,
  },

  // 7. Set operations with dedup tracking
  {
    id: 'set-ops-dedup',
    buildHiddenVectors() {
      const rnd = mulberry32(0x2e11f07);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const aCount = ri(rnd, 8, 14);
        const bCount = ri(rnd, 5, 12);
        const a = [];
        const b = [];
        for (let i = 0; i < aCount; i++) a.push(ri(rnd, 1, 9));
        for (let i = 0; i < bCount; i++) b.push(ri(rnd, 1, 9));
        vectors.push({ a, b });
      }
      return vectors;
    },
    oracle(input) {
      const { a, b } = input;
      const bSet = new Set(b);
      const unionSet = new Set([...a, ...b]);
      const seen = new Set();
      const out = [];
      for (const x of a) {
        const firstSeen = !seen.has(x);
        seen.add(x);
        out.push({ firstSeen, inBoth: bSet.has(x), unionSize: unionSet.size });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` annotating each element of list \`a\` with set-operation facts about lists \`a\` and \`b\`.

Input: \`{ a: number[], b: number[] }\` (integers, duplicates allowed).

Precompute:
- \`bSet\` = the set of distinct values in \`b\`.
- \`unionSet\` = the set of distinct values in \`a\` or \`b\`.
- \`seen\` = an empty set before the first element of \`a\`.

For each value \`x\` of \`a\` in input order:
1. \`firstSeen = !seen.has(x)\`, then add \`x\` to \`seen\`.
2. \`inBoth = bSet.has(x)\`.
3. \`unionSize = unionSet.size\` (number of distinct values in the union, not the sum of list lengths).
4. Emit snapshot \`{ firstSeen, inBoth, unionSize }\`.

Return the array of snapshots, one per input element of \`a\`.`,
  },

  // 8. HAVING threshold with whole-group totals and first-row qualification timing
  {
    id: 'having-threshold-timing',
    buildHiddenVectors() {
      const rnd = mulberry32(0x2e11f08);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const n = ri(rnd, 12, 20);
        const repCount = ri(rnd, 3, 5);
        const sales = [];
        const totals = new Array(repCount + 1).fill(0);
        for (let i = 0; i < n; i++) {
          const rep = ri(rnd, 1, repCount);
          const amount = ri(rnd, 1, 40);
          totals[rep] += amount;
          sales.push({ rep, amount });
        }
        const threshold = rnd() < 0.5 ? totals[ri(rnd, 1, repCount)] : ri(rnd, 20, 120);
        const minCount = ri(rnd, 1, 3);
        vectors.push({ sales, threshold, minCount });
      }
      return vectors;
    },
    oracle(input) {
      const { sales, threshold, minCount } = input;
      const totalByRep = new Map();
      const countByRep = new Map();
      for (const r of sales) {
        totalByRep.set(r.rep, (totalByRep.get(r.rep) ?? 0) + r.amount);
        countByRep.set(r.rep, (countByRep.get(r.rep) ?? 0) + 1);
      }
      return sales.map((r) => {
        const total = totalByRep.get(r.rep);
        const count = countByRep.get(r.rep);
        const qualifies = total >= threshold && count >= minCount;
        return { rep: r.rep, total, qualifies };
      });
    },
    spec: `Implement \`function solve(input)\` annotating each sales row with its representative's final group total and whole-group HAVING qualification.

Input: \`{ sales: Array<{ rep, amount }>, threshold, minCount }\` (integers).

1. Aggregate across ALL rows before emitting any snapshot: for each \`rep\`, compute \`total\` (sum of \`amount\`) and \`count\` (number of rows).
2. For each row in input order, let \`total\` and \`count\` be that row's representative's FINAL whole-group values, and let \`qualifies = (total >= threshold && count >= minCount)\`.
3. Emit snapshot \`{ rep, total, qualifies }\`.

Return the array of snapshots, one per input row.`,
  },
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
