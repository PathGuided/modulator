// Read aggregate-only histories without manufacturing task marks. These
// comparisons can inform the next experiment, never profile eligibility.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const text = value => typeof value === 'string' && value.trim().length > 0;
const count = n => Number.isSafeInteger(n) && n >= 0;
const counts = ['pairs', 'before', 'after', 'gains', 'losses'];
const decisions = new Set(['advance', 'hold', 'retire', 'keep', 'inconclusive']);

export function validateCounts(row) {
  const { pairs, before, after, gains, losses } = row;
  if (!counts.some(k => Object.hasOwn(row, k))) return;
  if (![pairs, before, after].every(count) || !pairs || before > pairs || after > pairs) {
    throw Error('Expected pass counts for the same number of pairs');
  }
  if (gains === undefined && losses === undefined) return;
  if (![gains, losses].every(count) || before + gains - losses !== after ||
      gains > pairs - before || losses > before) throw Error('Inconsistent paired gains or losses');
}

// The published scorecard has simple, comma-free fields. Reject changed
// formatting rather than guessing at identities or silently shifting columns.
export function replicationRows(csv) {
  if (csv.includes('"')) throw Error('Unexpected quoting in the replication scorecard');
  const [header, ...rows] = csv.trimEnd().split(/\r?\n/).map(line => line.split(','));
  if (new Set(header).size !== header.length || !rows.length) throw Error('Invalid replication header or empty data');
  return rows.map(values => {
    if (values.length !== header.length) throw Error('Invalid replication column count');
    return Object.fromEntries(header.map((key, i) => [key, values[i]]));
  });
}

function aggregate(row, summary) {
  if (counts.some(k => Object.hasOwn(summary, k))) throw Error('Use the scorecard as the only source of counts');
  const number = key => {
    if (!/^\d+(\.\d+)?$/.test(row[key]) || !Number.isFinite(+row[key])) throw Error('Missing scorecard value ' + key);
    return +row[key];
  };
  const pairs = number('pairs');
  const corrections = number('corrections');
  const recoveries = number('other_gains');
  const completed = number('completed_pairs');
  const losses = number('losses');
  const submittedLosses = number('completed_losses');
  if (![corrections, recoveries, completed, submittedLosses].every(count) ||
      number('projects') * number('repeats') !== pairs ||
      corrections + submittedLosses > completed || submittedLosses > losses ||
      recoveries + losses - submittedLosses > pairs - completed) throw Error('Inconsistent completed pairs');
  if (!['yes', 'no'].includes(row.pass_screen) ||
      summary.decision !== (row.pass_screen === 'yes' ? 'advance' : 'hold')) throw Error('Decision disagrees with scorecard');
  return {
    ...summary, pairs, before: number('baseline_passes'), after: number('candidate_passes'),
    gains: corrections + recoveries, corrections, recoveries, losses, completed,
    beforeUsd: number('baseline_usd'), afterUsd: number('candidate_usd'), studyUsd: number('all_arm_usd'),
  };
}

export function historyRecord(note, scorecard = []) {
  const { stage, scope, source, rules, models, aggregate: study } = note;
  if (![note.control, note.candidate, note.limits, source].every(text) ||
      !['build', 'decision', 'offline'].includes(stage) ||
      !Array.isArray(rules) || !rules.every(text) || new Set(rules).size !== rules.length ||
      !(scope === 'rule' && rules.length === 1 || scope === 'group' && rules.length > 1 ||
        scope === 'all-stack' && !rules.length || scope === 'topic' && !rules.length && note.topics?.length) ||
      !Array.isArray(models) || !models.length || new Set(models.map(r => r.model)).size !== models.length) {
    throw Error('Invalid AGENTS.md comparison scope, source or models');
  }
  if (!/^research\/[\w/-]+\.md(?:#[\w-]+)?$/.test(source) ||
      !existsSync(new URL('../../' + source.split('#')[0], import.meta.url))) throw Error('Unknown research source');
  const rows = study === undefined ? [] : scorecard.filter(row => row.study === study);
  if (study !== undefined && (stage !== 'build' || scope !== 'rule' || rows.length !== models.length ||
      rows.some(r => r.rule !== rules[0]) || new Set(rows.map(r => r.model)).size !== rows.length ||
      new Set(rows.map(r => [r.plan_sha256, r.suite_sha256, r.control, r.candidate, r.pairs].join('/'))).size !== 1)) {
    throw Error('Expected one consistent replication row for each model');
  }
  const results = models.map(summary => {
    if (![summary.model, summary.finding, summary.next].every(text) || !decisions.has(summary.decision)) {
      throw Error('Expected a model, decision, finding and next step');
    }
    const row = rows.find(r => r.model === summary.model);
    if (study !== undefined && !row) throw Error('Unknown replication model');
    const result = row ? aggregate(row, summary) : summary;
    validateCounts(result);
    return result;
  });
  return { ...note, models: results, ...(rows.length ? { planHash: rows[0].plan_sha256, design: rows[0].design } : {}) };
}

export function readAgentHistory(dir, key, checkDate) {
  const path = join(dir, 'agents.json');
  if (!existsSync(path)) return {};
  try {
    if (!existsSync(join(dir, 'history.md'))) throw Error('Scored studies must use their plan and result');
    const note = JSON.parse(readFileSync(path, 'utf8'));
    if (note.date !== null) checkDate(note.date);
    const csv = new URL('stack-replications.csv', import.meta.url);
    return { agents: historyRecord(note, note.aggregate ? replicationRows(readFileSync(csv, 'utf8')) : []) };
  } catch (error) {
    throw Error(key + '/agents.json — ' + error.message, { cause: error });
  }
}
