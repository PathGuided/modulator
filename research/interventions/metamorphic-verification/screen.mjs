// The grader sees only the task ID and a JSON value. All functions are local.
// The bounded domain permits exhaustive comparison before any model calls.
const sum = xs => xs.reduce((s, v) => s + v, 0);

function* subsets(xs) {
  for (let mask = 0; mask < 2 ** xs.length; mask++) {
    yield xs.filter((_, i) => mask & (1 << i));
  }
}

function* windows(xs) {
  for (let start = 0; start < xs.length; start++) {
    for (let end = start + 1; end <= xs.length; end++) yield xs.slice(start, end);
  }
}

function fewestBoxes(xs, loads = []) {
  if (!xs.length) return loads.length;
  const [item, ...rest] = xs;
  let best = fewestBoxes(rest, [...loads, item]);
  for (const [i, load] of loads.entries()) {
    if (load + item <= 10) best = Math.min(best, fewestBoxes(rest, loads.with(i, load + item)));
  }
  return best;
}

const tasks = {
  // Calibration tasks
  crates: {
    contract: 'Items have the given weights. Return the minimum number of boxes of capacity 10 required to ship them all. Items may be reordered but cannot be split.',
    review(weights) {
      const remaining = [];
      for (const weight of weights.toSorted((a, b) => b - a)) {
        const slot = remaining.findIndex(space => space >= weight);
        if (slot < 0) remaining.push(10 - weight);
        else remaining[slot] -= weight;
      }
      return remaining.length;
    },
    oracle: xs => fewestBoxes(xs),
  },
  capacity: {
    contract: 'The input gives available workers per hour. A job uses a constant number of workers for consecutive hours. Return the maximum worker-hours a single job can use without exceeding availability in any hour.',
    review(available) {
      const stack = [];
      let best = 0;
      for (const [hour, count] of [...available, 0].entries()) {
        let from = hour;
        while (stack.length && stack.at(-1).count >= count) {
          const span = stack.pop();
          from = span.from;
          best = Math.max(best, span.count * (hour - from));
        }
        stack.push({ from, count });
      }
      return best;
    },
    oracle: xs => Math.max(...Array.from(windows(xs), w => Math.min(...w) * w.length)),
  },
  ladder: {
    contract: 'Return the maximum number of checkpoints a player can visit in input order, skipping any entries. They can start anywhere. Each visited height after the first must be 1 or 2 units higher than the previous visited height.',
    review(heights) {
      const ends = [];
      for (const height of heights) {
        let length = 0;
        for (let i = ends.length - 1; i >= 0; i--) {
          const step = height - ends[i];
          if (step === 1 || step === 2) {
            length = i + 1;
            break;
          }
        }
        ends[length] = Math.min(ends[length] ?? Infinity, height);
      }
      return ends.length;
    },
    oracle: xs => Math.max(...Array.from(subsets(xs), s =>
      s.every((v, i) => !i || [1, 2].includes(v - s[i - 1])) ? s.length : 0)),
  },
  watch: {
    contract: 'The input contains one service ID per incident. Return the number of distinct services responsible for at least one third of the incidents.',
    review(events) {
      const counters = new Map();
      for (const key of events) {
        if (counters.has(key) || counters.size < 2) {
          counters.set(key, (counters.get(key) ?? 0) + 1);
        } else {
          for (const [id, n] of counters) {
            if (n === 1) counters.delete(id);
            else counters.set(id, n - 1);
          }
        }
      }
      let total = 0;
      for (const id of counters.keys()) {
        if (events.filter(e => e === id).length * 3 >= events.length) total++;
      }
      return total;
    },
    oracle: xs => [...new Set(xs)].filter(x => xs.filter(y => y === x).length >= xs.length / 3).length,
  },
  // Fresh tasks
  dispatch: {
    contract: 'Jobs have the given durations. Two identical workers start together and each runs its assigned jobs sequentially. Return the earliest possible completion time for all jobs. A job cannot be split. Jobs may run in any order.',
    review(durations) {
      const lanes = [[], []];
      const loads = [0, 0];
      for (const duration of durations.toSorted((a, b) => b - a)) {
        const index = loads[0] <= loads[1] ? 0 : 1;
        lanes[index].push(duration);
        loads[index] += duration;
      }
      const busy = loads[0] >= loads[1] ? 0 : 1;
      const margin = loads[busy] - loads[1 - busy];
      let gap = margin;
      for (const job of lanes[busy]) {
        gap = Math.min(gap, Math.abs(margin - 2 * job));
      }
      return (loads[0] + loads[1] + gap) / 2;
    },
    oracle: xs => Math.min(...Array.from(subsets(xs), a => Math.max(sum(a), sum(xs) - sum(a)))),
  },
  coupons: {
    contract: 'Each coupon can be used once and contributes its face value. Return the highest total discount at most 10. Equal entries represent separate coupons.',
    review(coupons) {
      let totals = 1;
      for (const face of coupons) {
        totals |= totals << face;
        totals &= 2047;
      }
      return 31 - Math.clz32(totals);
    },
    oracle: xs => Math.max(...Array.from(subsets(xs), sum).filter(n => n <= 10)),
  },
  patrol: {
    contract: 'Stations lie on a circular route in input order. Select stations to maximize the sum of their values. No two distinct neighbors may both be selected, including the first and last. Return the maximum sum.',
    review(values) {
      if (values.length <= 2) return Math.max(...values);
      const better = (a, b) => a.sum > b.sum || (a.sum === b.sum && !a.first) ? a : b;
      let take = { sum: values[0], first: true };
      let skip = { sum: 0, first: false };
      for (const value of values.slice(1, -1)) {
        const next = { sum: skip.sum + value, first: skip.first };
        skip = better(take, skip);
        take = next;
      }
      const last = values.at(-1) + (skip.first ? 0 : skip.sum);
      return Math.max(take.sum, skip.sum, last);
    },
    oracle: xs => Math.max(...Array.from(subsets(xs.map((_, i) => i)), indices =>
      indices.length > 1 && indices.some(i => indices.includes((i + 1) % xs.length))
        ? 0 : sum(indices.map(i => xs[i])))),
  },
  spikes: {
    contract: 'Return the length of the longest contiguous recording whose values span at most one unit after ignoring up to one reading inside it. Count the ignored reading in the length. A singleton qualifies.',
    review(values) {
      let left = 0, best = 0;
      const fits = a => Math.max(...a) - Math.min(...a) <= 1;
      for (let right = 0; right < values.length; right++) {
        while (left < right) {
          const sorted = values.slice(left, right + 1).sort((a, b) => a - b);
          if (fits(sorted.slice(1)) || fits(sorted.slice(0, -1))) break;
          left++;
        }
        best = Math.max(best, right - left + 1);
      }
      return best;
    },
    oracle: xs => Math.max(...Array.from(windows(xs), w =>
      w.some(v => w.filter(x => x < v || x > v + 1).length <= 1) ? w.length : 0)),
  },
  reserve: {
    contract: 'The input lists bid amounts in submission order. Select any bids with a total at most 12. Maximize the total and break ties by using fewer bids. Return the number of selected bids.',
    review(bids) {
      const pool = new Map([[0, 0]]);
      for (const bid of bids) {
        for (const [amount, count] of [...pool]) {
          const next = amount + bid;
          if (next <= 12 && !pool.has(next)) pool.set(next, count + 1);
        }
      }
      return pool.get(Math.max(...pool.keys()));
    },
    oracle(xs) {
      const options = Array.from(subsets(xs), s => [sum(s), s.length]).filter(([n]) => n <= 12);
      return options.sort(([a, m], [b, n]) => b - a || m - n)[0][1];
    },
  },
  chunks: {
    contract: 'Encode a stream of symbols as consecutive blocks. A block is either one literal (cost 1), or at least two adjacent copies of any nonempty pattern (cost the pattern length plus 1 for its repeat count). Patterns are stored literally. Return the minimum total cost.',
    review(symbols) {
      let cost = 0;
      for (let i = 0; i < symbols.length;) {
        let width = 1, saved = 0;
        for (let k = 1; i + 2 * k <= symbols.length; k++) {
          const match = j => symbols.slice(i, i + k).every((v, n) => symbols[j + n] === v);
          let end = i + k;
          while (match(end)) end += k;
          const gain = end - i - k - 1;
          if (gain > saved) {
            width = end - i;
            saved = gain;
          }
        }
        cost += width - saved;
        i += width;
      }
      return cost;
    },
    oracle(xs) {
      const costs = [0];
      const text = xs.join('');
      for (let end = 1; end <= xs.length; end++) {
        costs[end] = costs[end - 1] + 1;
        for (let i = 0; i < end; i++) {
          const block = text.slice(i, end);
          for (let k = 1; k <= block.length / 2; k++) {
            if (block.length % k === 0 && block.slice(0, k).repeat(block.length / k) === block) {
              costs[end] = Math.min(costs[end], costs[i] + k + 1);
            }
          }
        }
      }
      return costs[xs.length];
    },
  },
};

function task(id) {
  if (!Object.hasOwn(tasks, id)) throw new Error('Unknown task ' + id);
  const [length, max] = id === 'chunks' ? [8, 4] : [6, 6];
  return { ...tasks[id], length, max };
}

export function messages(id, guidance) {
  const { length, max, contract, review } = task(id);
  const content = [
    'Review this JavaScript method for compliance with its contract on the specified domain. Consider only its return value.',
    'Input is a single array of 1 to ' + length + ' integers, each from 1 through ' + max + ' inclusive. Duplicates are allowed.',
    contract,
    review.toString(),
    guidance,
    'If the method is correct, return JSON null. Otherwise return one valid input array on which its answer is wrong. Output only the JSON value.',
  ].filter(Boolean).join('\n\n');
  return [{ role: 'user', content }];
}

function* inputs({ length, max }, xs = []) {
  if (xs.length) yield xs;
  if (xs.length < length) {
    for (let i = 1; i <= max; i++) yield* inputs({ length, max }, [...xs, i]);
  }
}

const disagrees = ({ review, oracle }, xs) => review(xs) !== oracle(xs);
const approvals = new Map();

export function grade(id, rawText) {
  const t = task(id);
  if (typeof rawText !== 'string') return 'I';
  let answer;
  try { answer = JSON.parse(rawText); } catch { return 'I'; }
  if (answer === null) {
    if (!approvals.has(id)) {
      const faulty = inputs(t).some(xs => disagrees(t, xs));
      approvals.set(id, faulty ? 'F' : 'P');
    }
    return approvals.get(id);
  }
  if (!Array.isArray(answer) || !answer.length || answer.length > t.length ||
      !answer.every(v => Number.isInteger(v) && v >= 1 && v <= t.max)) return 'I';
  return disagrees(t, answer) ? 'P' : 'F';
}

// Audit every input offline, including the controls that should have zero discrepancies.
if (import.meta.main) {
  for (const id of Object.keys(tasks)) {
    const t = task(id);
    let n = 0, failures = 0;
    for (const xs of inputs(t)) {
      n++;
      if (disagrees(t, xs)) failures++;
    }
    console.log(id, failures + '/' + n);
  }
}
