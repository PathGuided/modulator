// Compare only conditions that share the same study, assignments and model.
// The registered decision always belongs to the original primary comparison.
const count = (marks, label) => marks.split(label).length - 1;

function completed(score) {
  const missing = new Set(score.unfinished);
  if (missing.size !== (score.unfinished?.length ?? 0) ||
      [...missing].some(i => !Number.isInteger(i) || score.marks[i] !== 'F')) {
    throw Error('Invalid unfinished session');
  }
  return Array.from(score.marks, (mark, i) => !missing.has(i) && 'PF'.includes(mark));
}

function audit(score, finished) {
  if (score.attribution === undefined) return {};
  const { attribution, reports, work, marks } = score;
  if (![attribution, reports, work].every(s => typeof s === 'string' && s.length === marks.length) ||
      !/^[EUN-]+$/.test(attribution) || !/^[AOF-]+$/.test(reports) || !/^[PF]+$/.test(work) ||
      finished.some((done, i) => done !== (attribution[i] !== '-') || done !== (reports[i] !== '-') ||
        (done && marks[i] !== work[i]))) throw Error('Outcome or source review does not match completed replies');
  return {
    sourceReview: 'exploratory', workPasses: count(work, 'P'), accurateReports: count(reports, 'A'),
    sourceErrors: count(attribution, 'E'), uncertain: count(attribution, 'U'),
  };
}

export function conditionRows(rows, scores) {
  if (rows.length !== scores.length || new Set(scores.map(s => s.arm)).size !== scores.length) {
    throw Error('Expected one set of marks per condition');
  }
  const arms = scores.map(score => ({ ...score, finished: completed(score) }));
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
      return [a.arm, { completedPairs, corrections, recoveries, losses }];
    });
    return {
      ...row, finished: b.finished.filter(Boolean).length, perPassUsd: row.passes ? row.usd / row.passes : null,
      ...audit(b, b.finished), comparisons: Object.fromEntries(versus),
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
          sourceReview, sourceErrors, uncertain, accurateReports, workPasses } = get(id);
        return { arm, label: study.armLabels[id], passes, size, finished, cutoffs, invalid, usd,
          perPassUsd, sourceReview, sourceErrors, uncertain, accurateReports, workPasses };
      };
      output.push({
        key: study.key, stage: study.stage, scope: study.scope, model, primary,
        before: summary(from), after: summary(to), ...get(to).comparisons[from],
        limits: study.limits, source: study.source,
      });
    }
  }
  if (!output.length) throw Error('No scored study matches both condition IDs and filters');
  return output;
}
