#!/usr/bin/env node
// Score a micro-randomized reminder study offline. `rows` reads the decision points of Pi study
// sessions; `score` compares the arms. See micro-randomized.md.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hasInterruptingReason } from '../../src/core/state.mjs';

const jsonl = file => readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));

/**
 * Decision points of one builder session. `log` holds the study log rows; `records` every version
 * of the records. A point's outcome is 1 when the rule's expectation was first met inside its
 * window, also when a later trigger replaced the open expectation. It is null when the outcome
 * cannot be read: the session ended inside the window, the expectation was met in the turn of the
 * reminder itself, or a timeout, cancellation or missing observation interrupted the window.
 */
export function decisionPoints(log, records) {
  const draws = log.filter(row => row.type === 'micro');
  const session = draws[0]?.session_id;
  const latest = new Map(records.filter(r => r.role === 'build' && (!session || r.session_id === session))
    .map(r => [r.record_id, r]));
  const all = [...latest.values()];
  const lastTurn = Math.max(...all.map(r => r.opportunity.turn), ...log.map(row => row.turn ?? 0));
  const sent = {};
  return draws.map(({ rule_id: rule, arm, turn, seq }) => {
    const sameRule = all.filter(r => r.opportunity.rule_id === rule);
    const record = sameRule.find(r => r.opportunity.seq === seq);
    if (!record) throw new Error(`No record for ${rule} at seq ${seq}`);
    const window = record.response.expected_within_turns;
    if (!Number.isSafeInteger(window) || window < 1) {
      throw new Error(`Expected positive expected_within_turns for ${rule} at seq ${seq}`);
    }
    const end = turn + window;
    const inWindow = sameRule.filter(r => r.opportunity.turn >= turn && r.opportunity.turn <= end);
    // Superseded and interrupted expectations can both be incomplete. Only the latter lose evidence.
    const unreadable = end > lastTurn || inWindow.some(({ trace, response }) => {
      if (response.observed_at_turn === turn) return true;
      // A cooldown record can remain open beyond this draw's deadline. Older records lack timing.
      if (hasInterruptingReason(trace)) return (response.interrupted_at_turn ?? turn) <= end;
      return response.status === 'unknown';
    });
    const met = sameRule.some(({ response: { observed_at_turn: at } }) => at > turn && at <= end);
    const prior = sent[rule] ?? 0;
    if (record.decision.status === 'selected') sent[rule] = prior + 1;
    return { rule, arm, turn, prior, y: unreadable ? null : met ? 1 : 0 };
  });
}

/** Rows of every session folder that holds `state/ab-build.jsonl` and `state/records/`. */
export function sessionRows(dirs) {
  return dirs.flatMap((dir) => {
    const log = jsonl(join(dir, 'state', 'ab-build.jsonl'));
    const recordsDir = join(dir, 'state', 'records');
    const records = readdirSync(recordsDir).filter(name => name.endsWith('.jsonl')).flatMap(name => jsonl(join(recordsDir, name)));
    return decisionPoints(log, records).map(row => ({ session: dir.split('/').filter(Boolean).at(-1), ...row }));
  });
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const rate = rows => (rows.length ? rows.reduce((sum, row) => sum + row.y, 0) / rows.length : NaN);

/**
 * Compare `arm` with `base` over the decision points of those two arms. The p-value re-draws
 * the arm at every point, as the study did, and keeps the outcomes: it is valid under the
 * hypothesis of no effect at any point, whatever the correlation inside a session. The interval
 * treats sessions as the independent unit.
 */
export function compare(rows, base, arm, { draws = 10000, seed = 1 } = {}) {
  const used = rows.filter(row => row.y !== null && (row.arm === base || row.arm === arm));
  const split = list => [list.filter(row => row.arm === arm), list.filter(row => row.arm === base)];
  const [treated, control] = split(used);
  const difference = rate(treated) - rate(control);
  const random = mulberry32(seed);
  let extreme = 0;
  for (let i = 0; i < draws; i++) {
    let n1 = 0; let y1 = 0; let y0 = 0;
    for (const row of used) if (random() < 0.5) { n1++; y1 += row.y; } else y0 += row.y;
    const drawn = y1 / n1 - y0 / (used.length - n1);
    if (!(Math.abs(drawn) < Math.abs(difference) - 1e-12)) extreme++;
  }
  // Sandwich variance of the difference in rates, one cluster per session.
  const sessions = [...new Set(used.map(row => row.session))];
  const n = sessions.length;
  const spread = sessions.reduce((sum, session) => {
    const [t, c] = split(used.filter(row => row.session === session));
    const e = t.reduce((s, row) => s + row.y - rate(treated), 0) / treated.length
      - c.reduce((s, row) => s + row.y - rate(control), 0) / control.length;
    return sum + e * e;
  }, 0);
  const half = 1.96 * Math.sqrt((n / (n - 1)) * spread);
  return {
    base, arm, points: [control.length, treated.length], sessions: n,
    rates: [rate(control), rate(treated)], difference, interval: [difference - half, difference + half],
    p: (extreme + 1) / (draws + 1),
  };
}

/** Counts and rates per arm, and every arm against `base`. */
export function score(rows, base) {
  const arms = [...new Set(rows.map(row => row.arm))];
  return {
    arms: arms.map((arm) => {
      const mine = rows.filter(row => row.arm === arm);
      const seen = mine.filter(row => row.y !== null);
      return { arm, points: mine.length, unfinished: mine.length - seen.length, met: seen.filter(row => row.y).length, rate: rate(seen) };
    }),
    versus: arms.filter(arm => arm !== base).map(arm => compare(rows, base, arm)),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'rows') {
    for (const row of sessionRows(args)) console.log(JSON.stringify(row));
  } else if (command === 'score' && args.length >= 3) {
    const [file, rule, base] = args;
    console.log(JSON.stringify(score(jsonl(file).filter(row => row.rule === rule), base), null, 2));
  } else {
    console.error('Usage: micro.mjs rows <session dir>... | micro.mjs score <rows.jsonl> <rule id> <base arm>');
    process.exit(2);
  }
}
