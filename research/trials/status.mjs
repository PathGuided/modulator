// Offline status index across all interventions and trials in the registry.

function sumUsd(rows) {
  let total = 0, correction = 0;
  for (const { usd } of rows) {
    const charge = usd - correction;
    const next = total + charge;
    correction = (next - total) - charge;
    total = next;
  }
  return total;
}

const STAGE_ORDER = { offline: 1, decision: 2, build: 3, holdout: 4 };
const STAGE_LABELS = { offline: 'offline', decision: 'decision', build: 'build', holdout: 'holdout' };

const SHORT_MODELS = new Map([
  ['meta/muse-ember-1.1', 'Ember 1.1'],
  ['openrouter-meta/meta/muse-ember-1.1', 'Ember 1.1'],
  ['tencent/hy4.1-flash', 'HY4.1 Flash'],
  ['openrouter-tencent/tencent/hy4.1-flash', 'HY4.1 Flash'],
  ['deepseek/deepseek-v4.1-flash-1214', 'DeepSeek V4.1'],
  ['openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'DeepSeek V4.1'],
  ['mistralai/mistral-5-nano', 'Mistral 5 Nano'],
  ['openrouter-mistral-contributor/mistralai/mistral-5-nano', 'Mistral 5 Nano'],
]);

export function shortModelName(model) {
  if (SHORT_MODELS.has(model)) return SHORT_MODELS.get(model);
  const parts = String(model).split('/');
  return parts[parts.length - 1];
}

function cleanHeading(line) {
  return String(line ?? '').replace(/^#+\s*/, '').trim();
}

function escapeCell(text) {
  return String(text ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function firstSentence(text, maxLen = 150) {
  const clean = escapeCell(text);
  if (!clean) return '—';
  const match = clean.match(/^(.+?[.!?])(?:\s|$)/);
  const sentence = match && match[1].length >= 24 ? match[1] : clean;
  if (sentence.length <= maxLen) return sentence;
  return sentence.slice(0, maxLen - 1).trimEnd() + '…';
}

function formatUsd(usd) {
  if (!Number.isFinite(usd)) return '—';
  if (usd <= 0) return '$0.00';
  if (usd < 0.01) return '$' + usd.toFixed(4);
  return '$' + usd.toFixed(2);
}

function normalizeDecision(decision) {
  if (decision === 'advance' || decision === 'keep') return 'advance';
  if (decision === 'hold' || decision === 'inconclusive') return 'hold';
  if (decision === 'retire') return 'retire';
  if (decision === 'planned') return 'planned';
  if (decision === 'incomplete') return 'incomplete';
  return 'note';
}

function extractTrial(entry, byKey) {
  const slash = entry.key.indexOf('/');
  const idea = slash === -1 ? entry.key : entry.key.slice(0, slash);
  const trialId = slash === -1 ? null : entry.key.slice(slash + 1);
  const title = cleanHeading(entry.title);

  if (entry.status === 'no trials') {
    return { idea, trialId: null, key: entry.key, title, kind: 'no_trials', stage: null, date: null, usd: 0, verdicts: [], finding: '', next: '', follows: null, source: `interventions/${idea}/README.md` };
  }

  if (entry.status === 'retrospective note') {
    const a = entry.agents;
    const verdicts = (a?.models ?? []).map(m => ({
      model: m.model,
      shortModel: shortModelName(m.model),
      before: m.before,
      after: m.after,
      pairs: m.pairs,
      raw: m.decision,
      decision: normalizeDecision(m.decision),
      finding: m.finding ?? '',
      next: m.next ?? '',
    }));
    const costs = (a?.models ?? []).filter(m => Number.isFinite(m.studyUsd));
    const finding = verdicts[0]?.finding || cleanHeading(entry.note);
    return {
      idea,
      trialId,
      key: entry.key,
      title,
      kind: verdicts.length ? 'history_scored' : 'note',
      stage: a?.stage ?? null,
      date: a?.date ?? null,
      usd: costs.length ? sumUsd(costs.map(m => ({ usd: m.studyUsd }))) : null,
      verdicts,
      finding,
      next: verdicts[0]?.next ?? '',
      follows: a?.follows ?? null,
      source: `interventions/${idea}/trials/${trialId}/history.md`,
    };
  }

  const plan = entry.plan;
  const result = entry.result;
  const follows = plan.interruption ? `${idea}/${plan.interruption.study}` : (plan.follows ?? null);

  if (!result) {
    return {
      idea,
      trialId,
      key: entry.key,
      title,
      kind: 'planned',
      stage: plan.stage,
      date: null,
      usd: 0,
      verdicts: plan.models.map(model => ({ model, shortModel: shortModelName(model), raw: 'planned', decision: 'planned', finding: plan.hypothesis, next: plan.decision })),
      finding: plan.hypothesis,
      next: plan.decision,
      follows,
      source: `interventions/${idea}/trials/${trialId}/plan.json`,
    };
  }

  if (result.decision === 'incomplete') {
    // The named-entry report records one failed request only in its finding.
    const unknownCharges = result.unknownCharges ?? (entry.key === 'named-entry/package' ? 1 : 0);
    return {
      idea,
      trialId,
      key: entry.key,
      title,
      kind: 'incomplete',
      stage: plan.stage,
      date: result.date ?? null,
      usd: result.knownUsd,
      unknownCharges,
      verdicts: plan.models.map(model => ({ model, shortModel: shortModelName(model), raw: 'incomplete', decision: 'incomplete', finding: result.finding, next: result.next })),
      finding: result.finding,
      next: result.next,
      follows,
      source: `interventions/${idea}/trials/${trialId}/result.json`,
    };
  }

  // Attribute retained calls to the original run. Replays can include those
  // calls in multiple arms, so prefer their explicit incremental charge.
  const stopped = plan.interruption && byKey.get(follows)?.result;
  let usd = result.newUsd ?? Math.max(0, sumUsd(entry.rows ?? []) - (stopped?.retainedUsd ?? 0));
  // This older retrospective predates interruption metadata. Its complete
  // block is already in the package receipts (named-entry/analyze.mjs).
  if (entry.key === 'named-entry/ember' && byKey.get('named-entry/package')?.result) usd = 0;
  const verdicts = plan.models.map(model => {
    const row = result.byModel?.[model];
    const assessed = entry.models?.find(m => m.model === model);
    const raw = row?.decision ?? result.decision;
    return {
      model,
      shortModel: shortModelName(model),
      raw,
      decision: normalizeDecision(raw),
      finding: row?.finding ?? result.finding,
      next: row?.next ?? result.next,
      before: assessed?.controlPasses,
      after: assessed?.passes,
      pairs: assessed?.pairs,
    };
  });

  return {
    idea,
    trialId,
    key: entry.key,
    title,
    kind: 'scored',
    stage: plan.stage,
    date: result.date ?? null,
    usd,
    unknownCharges: result.unknownCharges ?? 0,
    verdicts,
    finding: result.finding,
    next: result.next,
    follows,
    source: `interventions/${idea}/trials/${trialId}/result.json`,
  };
}

function pickTrialTakeaway(trial) {
  const generic = /^see per-model/i;
  if (trial.finding && !generic.test(trial.finding.trim())) return trial.finding;
  const specific = trial.verdicts.find(v => v.finding && !generic.test(v.finding.trim()));
  return specific ? `${specific.shortModel}: ${specific.finding}` : trial.finding;
}

function highestStage(stages) {
  let best = null;
  let bestRank = 0;
  for (const s of stages) {
    const rank = STAGE_ORDER[s] ?? 0;
    if (rank > bestRank) {
      best = s;
      bestRank = rank;
    }
  }
  return best;
}

export function summarizeStatus(entries) {
  const byKey = new Map(entries.map(entry => [entry.key, entry]));
  const trials = entries.map(entry => extractTrial(entry, byKey));

  // Only scored results displace verdicts. Follow the chain through any
  // interrupted replication once its retained comparison has a result.
  const previous = new Map(trials.map(t => [t.key, t.follows]));
  const supersededBySameIdea = new Set();
  for (const t of trials) {
    if (t.kind !== 'scored' && t.kind !== 'history_scored') continue;
    let key = t.follows;
    while (key?.startsWith(t.idea + '/') && !supersededBySameIdea.has(key)) {
      supersededBySameIdea.add(key);
      key = previous.get(key);
    }
  }

  const byIdea = new Map();
  for (const t of trials) {
    if (!byIdea.has(t.idea)) byIdea.set(t.idea, []);
    byIdea.get(t.idea).push(t);
  }

  const interventions = [];
  for (const [id, group] of [...byIdea.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const title = group[0].title;
    const realTrials = group.filter(t => t.kind !== 'no_trials');
    const activeTrials = realTrials.filter(t => !supersededBySameIdea.has(t.key));
    const scoredTrials = realTrials.filter(t => t.kind === 'scored' || t.kind === 'history_scored');
    const activeScored = activeTrials.filter(t => t.kind === 'scored' || t.kind === 'history_scored');
    const pendingTrials = activeTrials.filter(t => t.kind === 'planned' || t.kind === 'incomplete');

    const dates = realTrials.map(t => t.date).filter(Boolean).sort();
    const latestDate = dates.length ? dates[dates.length - 1] : null;
    const stage = highestStage(realTrials.map(t => t.stage).filter(Boolean));
    const totalUsd = sumUsd(realTrials.filter(t => t.usd !== null));

    // Trial-level counts across all scored trials.
    let advanceTrials = 0;
    let holdTrials = 0;
    let retireTrials = 0;
    for (const t of scoredTrials) {
      const ds = new Set(t.verdicts.map(v => v.decision));
      if (ds.has('advance')) advanceTrials++;
      else if (ds.has('hold')) holdTrials++;
      else if (ds.has('retire')) retireTrials++;
    }

    // Aggregate per-model latest standing across active (non-superseded) scored trials.
    // Order chronologically so a newer trial for the same model overrides older ones
    // only when explicitly superseded or within the same model's latest non-superseded set.
    const modelDecisions = new Map();
    const sortedActive = [...activeScored].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.key.localeCompare(b.key));
    for (const t of sortedActive) {
      for (const v of t.verdicts) {
        const set = modelDecisions.get(v.shortModel) ?? new Set();
        set.add(v.decision);
        modelDecisions.set(v.shortModel, set);
      }
    }

    const activeDecisions = new Set(sortedActive.flatMap(t => t.verdicts.map(v => v.decision)));
    let standing;
    if (realTrials.length === 0) {
      standing = 'proposed';
    } else if (activeDecisions.has('advance')) {
      standing = 'advancing';
    } else if (pendingTrials.length > 0 && scoredTrials.length === 0) {
      standing = 'in_progress';
    } else if (activeDecisions.has('hold')) {
      standing = 'held';
    } else if (activeDecisions.has('retire')) {
      standing = 'retired';
    } else {
      standing = 'notes';
    }

    // Pick the most informative representative trial for the 1-line summary.
    const sortedForSummary = [...realTrials].sort((a, b) => {
      const aActive = !supersededBySameIdea.has(a.key) ? 1 : 0;
      const bActive = !supersededBySameIdea.has(b.key) ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      const aScored = a.kind === 'scored' || a.kind === 'history_scored' ? 1 : 0;
      const bScored = b.kind === 'scored' || b.kind === 'history_scored' ? 1 : 0;
      if (aScored !== bScored) return bScored - aScored;
      const aAdv = a.verdicts.some(v => v.decision === 'advance') ? 1 : 0;
      const bAdv = b.verdicts.some(v => v.decision === 'advance') ? 1 : 0;
      if (aAdv !== bAdv) return bAdv - aAdv;
      const dateCmp = (b.date ?? '').localeCompare(a.date ?? '');
      if (dateCmp !== 0) return dateCmp;
      return (STAGE_ORDER[b.stage] ?? 0) - (STAGE_ORDER[a.stage] ?? 0);
    });
    const highlight = sortedForSummary[0];

    const modelSummary = [...modelDecisions.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, ds]) => {
        const list = [...ds].sort();
        const badge = list.includes('advance') && list.length > 1
          ? `advance + ${list.filter(d => d !== 'advance').join('/')}`
          : list.join('/');
        return `${name}: ${badge}`;
      })
      .join('; ');

    interventions.push({
      id,
      title,
      standing,
      highestStage: stage,
      trialCount: realTrials.length,
      scoredCount: scoredTrials.length,
      advanceTrials,
      holdTrials,
      retireTrials,
      pendingCount: pendingTrials.length,
      latestDate,
      totalUsd,
      modelSummary: modelSummary || (pendingTrials.length ? 'in progress' : '—'),
      summary: highlight ? firstSentence(pickTrialTakeaway(highlight)) : 'No trials logged yet.',
      readmePath: `interventions/${id}/README.md`,
    });
  }

  const stageCounts = { offline: 0, decision: 0, build: 0, holdout: 0, untyped: 0 };
  const realAll = trials.filter(t => t.kind !== 'no_trials');
  for (const t of realAll) {
    if (t.stage && Object.hasOwn(stageCounts, t.stage)) stageCounts[t.stage]++;
    else stageCounts.untyped++;
  }

  const standingCounts = { advancing: 0, in_progress: 0, held: 0, retired: 0, proposed: 0, notes: 0 };
  for (const item of interventions) standingCounts[item.standing]++;

  const recentTrials = realAll
    .filter(t => t.date && (t.kind === 'scored' || t.kind === 'history_scored' || t.kind === 'incomplete'))
    .sort((a, b) => b.date.localeCompare(a.date) || (STAGE_ORDER[b.stage] ?? 0) - (STAGE_ORDER[a.stage] ?? 0) || a.key.localeCompare(b.key))
    .slice(0, 20);

  return {
    totalInterventions: interventions.length,
    totalTrials: realAll.length,
    totalUsd: sumUsd(realAll.filter(t => t.usd !== null)),
    unknownCharges: realAll.reduce((n, t) => n + (t.unknownCharges ?? 0), 0),
    standingCounts,
    stageCounts,
    interventions,
    recentTrials,
  };
}

function sortGroup(items) {
  return [...items].sort((a, b) => {
    const stageDiff = (STAGE_ORDER[b.highestStage] ?? 0) - (STAGE_ORDER[a.highestStage] ?? 0);
    if (stageDiff !== 0) return stageDiff;
    const dateDiff = (b.latestDate ?? '').localeCompare(a.latestDate ?? '');
    if (dateDiff !== 0) return dateDiff;
    return a.id.localeCompare(b.id);
  });
}

function renderInterventionTable(items, includeCounts = true) {
  if (!items.length) return '_None._\n';
  const lines = [];
  if (includeCounts) {
    lines.push('| Intervention | Stage | Trials (Adv / Hold / Ret) | Model Standings | Latest | Takeaway |');
    lines.push('| --- | --- | :---: | --- | :---: | --- |');
    for (const item of sortGroup(items)) {
      const link = `[${item.id}](${item.readmePath})`;
      const stage = item.highestStage ? STAGE_LABELS[item.highestStage] : '—';
      const counts = `${item.trialCount} (${item.advanceTrials}/${item.holdTrials}/${item.retireTrials})`;
      lines.push(`| ${link} | ${stage} | ${counts} | ${escapeCell(item.modelSummary)} | ${item.latestDate ?? '—'} | ${escapeCell(item.summary)} |`);
    }
  } else {
    lines.push('| Intervention | Trials | Latest | Description / Note |');
    lines.push('| --- | :---: | :---: | --- |');
    for (const item of sortGroup(items)) {
      const link = `[${item.id}](${item.readmePath})`;
      lines.push(`| ${link} | ${item.trialCount} | ${item.latestDate ?? '—'} | ${escapeCell(item.title)} — ${escapeCell(item.summary)} |`);
    }
  }
  return lines.join('\n') + '\n';
}

export function renderStatusMarkdown(summary) {
  const { totalInterventions, totalTrials, totalUsd, standingCounts, stageCounts, interventions, recentTrials } = summary;

  const advancing = interventions.filter(i => i.standing === 'advancing');
  const inProgress = interventions.filter(i => i.standing === 'in_progress');
  const held = interventions.filter(i => i.standing === 'held');
  const retired = interventions.filter(i => i.standing === 'retired');
  const proposedOrNotes = interventions.filter(i => i.standing === 'proposed' || i.standing === 'notes');

  const lines = [
    '# Research Status Index',
    '',
    '> Auto-generated offline from [`research/interventions/`](interventions/README.md) via `node research/trials/registry.mjs --status --write`.',
    '',
    '## How to read this index',
    '',
    '- **Intervention** — one candidate change to an agent’s working conditions (one folder in `research/interventions/<idea>/`).',
    '- **Trial** — one concrete experiment testing that intervention (`trials/<trial-id>/`) with a fixed plan hash, tasks, models, and decision rule. One intervention can accumulate many trials across stages and replications.',
    '- **Stages** — `offline` (deterministic replay/simulation) → `decision` (isolated choice probe) → `build` (full coding sessions on dev benchmarks) → `holdout` (independent sealed evaluation before default runtime promotion).',
    '- **Verdicts (per model)** — `advance` (cleared the pre-registered bar for the next stage), `hold` (mixed, inconclusive, or a follow-up replication did not repeat a pilot gain), `retire` (no gain over control or harmful; kept so dead ends are not repeated). A scored follow-up supersedes the earlier result it explicitly `follows` in the same intervention. Pending trials leave the last scored verdict in place.',
    '',
    '## At a glance',
    '',
    '| Category | Count | Notes |',
    '| --- | ---: | --- |',
    `| **Total interventions** | **${totalInterventions}** | Distinct mechanisms in \`research/interventions/\` |`,
    `| Advancing / showing promise | ${standingCounts.advancing} | At least one non-superseded \`advance\` or \`keep\` verdict |`,
    `| Held / mixed / needs follow-up | ${standingCounts.held} | Current hold or inconclusive verdict without a current advance |`,
    `| Retired (negative results) | ${standingCounts.retired} | All current verdicts are \`retire\` |`,
    `| Planned / incomplete only | ${standingCounts.in_progress} | Active queue without scored trials yet |`,
    `| Proposed / baseline notes only | ${standingCounts.proposed + standingCounts.notes} | ${standingCounts.proposed} with no trials yet, ${standingCounts.notes} retrospective notes |`,
    `| **Total logged trials** | **${totalTrials}** | ${stageCounts.offline} offline · ${stageCounts.decision} decision · ${stageCounts.build} build · ${stageCounts.holdout} holdout · ${stageCounts.untyped} notes |`,
    `| **Recorded trial spend** | **${formatUsd(totalUsd)}** | Recorded charges including historical scorecards, net of retained calls. Excludes ${summary.unknownCharges} reported unknown charges and histories without cost data. |`,
    '',
    `## Advancing / Showing Promise (${advancing.length})`,
    '',
    'Interventions with at least one current `advance` (or `keep`) verdict. Sorted by highest stage reached (`build` before `decision` before `offline`), then most recent date.',
    '',
    renderInterventionTable(advancing).trimEnd(),
    '',
  ];

  if (inProgress.length) {
    lines.push(`## Planned / In Progress (${inProgress.length})`, '', renderInterventionTable(inProgress).trimEnd(), '');
  }

  lines.push(
    `## Held / Mixed / Needs Follow-Up (${held.length})`,
    '',
    'Interventions whose scored trials are held, inconclusive, or where a follow-up replication did not repeat an earlier pilot win.',
    '',
    renderInterventionTable(held).trimEnd(),
    '',
    `## Retired / Negative Results (${retired.length})`,
    '',
    'Ideas that did not beat control or caused regressions. Preserved here so future work does not repeat them.',
    '',
    renderInterventionTable(retired).trimEnd(),
    '',
    `## Proposed & Baseline Notes (${proposedOrNotes.length})`,
    '',
    renderInterventionTable(proposedOrNotes, false).trimEnd(),
    '',
    `## Most Recent Trials (Latest ${recentTrials.length})`,
    '',
    'Spend shows new recorded charges. Retained calls count toward the original run. A dash means no cost was recorded.',
    '',
    '| Date | Trial | Stage | Outcomes | Spend | Finding |',
    '| :---: | --- | --- | --- | ---: | --- |',
  );

  for (const t of recentTrials) {
    const label = `[${t.key}](${t.source})`;
    const stage = t.stage ? STAGE_LABELS[t.stage] : '—';
    const outcomes = t.verdicts.length
      ? t.verdicts.map(v => {
          const score = v.pairs ? ` (${v.before}→${v.after}/${v.pairs})` : '';
          return `${v.shortModel}: ${v.raw}${score}`;
        }).join('; ')
      : t.kind;
    lines.push(`| ${t.date} | ${label} | ${stage} | ${escapeCell(outcomes)} | ${formatUsd(t.usd)} | ${escapeCell(firstSentence(pickTrialTakeaway(t), 120))} |`);
  }

  lines.push('');
  return lines.join('\n');
}
