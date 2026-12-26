// Compare only conditions that share the same study, assignments and model.
// The registered decision always belongs to the original primary comparison.
import { sourceChanges } from './agent-sources.mjs';

const count = (marks, label) => marks.split(label).length - 1;

function completed(score) {
  const missing = new Set(score.unfinished);
  if (missing.size !== (score.unfinished?.length ?? 0) ||
      [...missing].some(i => !Number.isInteger(i) || score.marks[i] !== 'F')) {
    throw Error('Invalid unfinished session');
  }
  return Array.from(score.marks, (mark, i) => !missing.has(i) && 'PF'.includes(mark));
}

function audit(score, finished, review) {
  const { attribution, reports, work, marks } = score;
  if (work !== undefined && (typeof work !== 'string' || work.length !== marks.length || !/^[PF]+$/.test(work) ||
      finished.some((done, i) => done && marks[i] !== work[i]))) throw Error('Invalid mechanical outcomes');
  const outcomes = work === undefined ? {} : { workPasses: count(work, 'P') };
  if (attribution === undefined) {
    if (review) throw Error('Missing registered source assessment');
    return outcomes;
  }
  if (![attribution, reports, work].every(s => typeof s === 'string' && s.length === marks.length) ||
      !/^[EUN-]+$/.test(attribution) || !/^[AOF-]+$/.test(reports) ||
      finished.some((done, i) => done !== (attribution[i] !== '-') || done !== (reports[i] !== '-'))) {
    throw Error('Outcome or source review does not match completed replies');
  }
  return {
    ...outcomes, sourceReview: review ?? 'exploratory', accurateReports: count(reports, 'A'),
    sourceErrors: count(attribution, 'E'), uncertain: count(attribution, 'U'),
  };
}

// Pi can record a disallowed change even when a session runs out of turns.
// Earlier runner studies recorded these positions on submitted work only.
function changedAssignments(score) {
  if (score.changedWithoutPermission === undefined && score.unauthorizedWrites === undefined) return;
  const pi = score.changedWithoutPermission !== undefined;
  const indexes = pi ? score.changedWithoutPermission : score.unauthorizedWrites;
  if ((pi && (score.unauthorizedWrites !== undefined || typeof score.work !== 'string')) ||
      !Array.isArray(indexes) || new Set(indexes).size !== indexes.length ||
      indexes.some(i => !Number.isInteger(i) || i < 0 || i >= score.marks.length || score.marks[i] === 'P' ||
        (pi ? score.work : score.marks)[i] !== 'F')) throw Error('Invalid unauthorized change positions');
  return new Set(indexes);
}

function compareChanges(a, b) {
  if (!a.changed || !b.changed) return {};
  const baselineOnly = [...a.changed].filter(i => !b.changed.has(i));
  return { unauthorized: {
    baselineOnly: baselineOnly.length,
    candidateOnly: [...b.changed].filter(i => !a.changed.has(i)).length,
    nowPassed: baselineOnly.filter(i => b.marks[i] === 'P').length,
    ...(b.work !== undefined && {
      workWithoutFinish: baselineOnly.filter(i => !b.finished[i] && b.work[i] === 'P').length,
    }),
  } };
}

export function conditionRows(rows, scores, review) {
  if (review !== undefined && !['prospective', 'exploratory'].includes(review)) throw Error('Unknown source review design');
  if (rows.length !== scores.length || new Set(scores.map(s => s.arm)).size !== scores.length) {
    throw Error('Expected one set of marks per condition');
  }
  const arms = scores.map(score => ({ ...score, finished: completed(score), changed: changedAssignments(score) }));
  return rows.map(row => {
    const b = arms.find(r => r.arm === row.arm);
    if (!b || b.model !== row.model || b.marks.length !== row.size ||
        count(b.marks, 'P') !== row.passes) throw Error('Inconsistent condition totals');
    const alternatives = arms.filter(a => a !== b);
    const versus = alternatives.map(a => {
      if (a.model !== row.model || a.marks.length !== row.size) throw Error('Conditions must share a model and assignment count');
      let completedPairs = 0, corrections = 0, recoveries = 0, losses = 0;
      for (let i = 0; i < row.size; i++) {
        if (a.finished[i] && b.finished[i]) completedPairs++;
        if (a.marks[i] === 'P' && b.marks[i] !== 'P') losses++;
        if (a.marks[i] !== 'P' && b.marks[i] === 'P') {
          if (a.finished[i]) corrections++;
          else recoveries++;
        }
      }
      const sources = a.attribution && b.attribution ? sourceChanges(a.attribution, b.attribution) : undefined;
      return [a.arm, { completedPairs, corrections, recoveries, losses, ...compareChanges(a, b),
        ...(sources && { sourceChanges: sources }) }];
    });
    return {
      ...row, finished: b.finished.filter(Boolean).length, perPassUsd: row.passes ? row.usd / row.passes : null,
      ...(b.changed && { unauthorizedSessions: b.changed.size }),
      ...audit(b, b.finished, review), comparisons: Object.fromEntries(versus),
    };
  });
}

export function compareConditions(studies, selection) {
  const ids = selection.split(',');
  const [from, to] = ids;
  if (ids.length !== 2 || !from || !to || from === to) throw Error('Use two distinct condition IDs, for example silence,static');
  const output = [];
  for (const study of studies) {
    if (study.kind !== 'scored') continue;
    const primary = study.primary[0] === from && study.primary[1] === to;
    for (const { model, arms } of study.models) {
      const get = id => arms.find(row => row.arm === id);
      if (!get(from) || !get(to)) continue;
      const summary = id => {
        const { arm, passes, size, finished, cutoffs, invalid, usd, perPassUsd,
          sourceReview, sourceErrors, uncertain, accurateReports, workPasses, unauthorizedSessions } = get(id);
        return { arm, label: study.armLabels[id], passes, size, finished, cutoffs, invalid, usd,
          perPassUsd, sourceReview, sourceErrors, uncertain, accurateReports, workPasses, unauthorizedSessions };
      };
      output.push({
        key: study.key, stage: study.stage, scope: study.scope, model, primary,
        ...(study.incremental && { fixedProject: true }),
        before: summary(from), after: summary(to), ...get(to).comparisons[from],
        limits: study.limits, source: study.source,
      });
    }
  }
  if (!output.length) throw Error('No scored study matches both condition IDs and filters');
  return output;
}
