// A view of the trial registry, not a second set of decisions. Topic counts
// belong to the corpus search. Only a single-rule trial measures that rule.
import { readFileSync, readdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { computePackDigest } from '../../src/contracts/index.mjs';
import { fixedInstructions, layers, placements } from './agent-placement.mjs';
import { compareConditions, conditionRows } from './agent-conditions.mjs';

function table(path) {
  const lines = readFileSync(new URL(path, import.meta.url), 'utf8').trimEnd().split(/\r?\n/);
  const keys = lines.shift().split('\t');
  return lines.map(line => {
    const fields = line.split('\t');
    if (fields.length !== keys.length) throw Error('Malformed row in ' + path);
    return Object.fromEntries(keys.map((key, i) => [key, fields[i]]));
  });
}

const readCheck = 'research/interventions/agents-guidance/trials/pi-read-delivery/';
const scripted = JSON.parse(readFileSync(new URL('../../' + readCheck + 'delivery.json', import.meta.url)));

const finishCheck = 'research/interventions/agents-guidance/trials/pi-finish-checks/';
const verified = JSON.parse(readFileSync(new URL('../../' + finishCheck + 'finish.json', import.meta.url)));

export function inventory(delivery = scripted, finishes = verified) {
  const topics = table('../behavior/catalog.tsv').map(({ terms, ...topic }) => topic);
  const links = new Map();
  for (const { rules, projects, ...topic } of table('../behavior/verification/topics.tsv')) {
    if (topic.source === 'catalog' && !topics.some(t => t.id === topic.cue && t.class === 'T')) {
      throw Error('Unknown stack topic ' + topic.cue);
    }
    for (const id of rules.split(' ')) {
      if (links.has(id)) throw Error('Ambiguous source for ' + id);
      links.set(id, { ...topic, projects: projects === '' ? null : Number(projects) });
    }
  }
  const root = new URL('../../packs/stack/', import.meta.url);
  const rules = [];
  for (const folder of readdirSync(root, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const pack = folder.name;
    const path = new URL(pack + '/pack.json', root);
    const definition = JSON.parse(readFileSync(path));
    const packDigest = computePackDigest(definition);
    for (const { id, description, when, do: action, if_ignored } of definition.rules) {
      const topic = links.get(id);
      if (topic && topic.pack !== pack) throw Error('Unexpected pack for ' + id);
      const matches = r => r.ruleId === id && r.pack === pack && r.packDigest === packDigest;
      const read = delivery.reads.find(matches);
      const gate = finishes.gates.find(matches);
      rules.push({ id, pack, description, when, tell: action.tell, refuse: if_ignored?.refuse, topic: topic ?? null,
        ...(read && { delivery: { ...read, pi: delivery.pi, kind: 'scripted-read', source: readCheck + 'history.md' } }),
        ...(gate && { finish: { ...gate, pi: finishes.pi, kind: 'scripted-finish', source: finishCheck + 'history.md' } }),
      });
      links.delete(id);
    }
  }
  if (links.size) throw Error('Missing bundled rules for ' + [...links.keys()].join(', '));
  return { topics: placements(topics, rules, table('../behavior/placement.tsv')), rules };
}

// Index earlier frozen plans without changing their hashes. These are search
// terms, independent of whether the experiment isolated a particular rule.
const earlier = new Map([
  ['uv-environment/uv-environment', { topics: ['lockfile'] }],
  ['uv-environment/uv-pi-checks', { topics: ['lockfile', 'verification', 'truthful-report'] }],
  ['uv-environment/uv-pi-flash', { topics: ['lockfile', 'verification', 'truthful-report'] }],
  ['stack-repairs/openapi-input-edit', { topics: ['generated-output', 'protected-path'] }],
  ['typecheck-repairs/consumer-compatibility', { topics: ['verification'] }],
  ['verification-readback/check-readback', { topics: ['verification'], follows: 'stopping-criteria/check-freshness' }],
  ['if-then-handoff/required-work', { topics: ['handoff'], follows: 'agents-guidance/handoffs' }],
  ['if-then-handoff/fresh-handoffs', { topics: ['handoff'], follows: 'if-then-handoff/required-work' }],
]);

function scored(entry, rule, comparison) {
  const { key, plan, result } = entry;
  const [control, candidate] = plan.primary;
  const label = id => id === 'off' ? plan.fallback ?? 'silence' :
    ({ on: 'shipped rule', rule: 'reminder and gate', specific: 'explicit flags', shipped: 'shipped rule',
      prose: 'equivalent prose', conditional: 'if–then reminder', general: 'general reminder', readback: 'readback',
      project: 'AGENTS.md and other rules', recovery: 'recovery by project policy',
      policy: 'explicit exceptions', labeled: 'exceptions with source label', static: 'AGENTS.md' })[id] ?? id;
  const models = plan.models.map(model => {
    if (!result || result.decision === 'incomplete') {
      return { model, decision: result?.decision ?? 'planned', finding: result?.finding ?? plan.hypothesis,
        next: result?.next ?? plan.decision };
    }
    const test = entry.models.find(m => m.model === model);
    const measured = comparison?.rows.find(m => m.model === model);
    const why = result.byModel?.[model] ?? result;
    const scores = result.scores.filter(r => r.model === model);
    const arms = conditionRows(entry.rows.filter(row => row.model === model), scores, plan.sourceReview);
    const primary = arms.find(row => row.arm === candidate).comparisons[control];
    const corrections = primary.corrections;
    if (measured && (measured.gains !== corrections || measured.joint !== primary.completedPairs ||
        measured.losses !== primary.losses)) throw Error('Conflicting condition counts in ' + key);
    return {
      model, decision: why.decision, finding: why.finding, next: why.next,
      pairs: test.pairs, before: test.controlPasses, after: test.passes,
      gains: test.gains, corrections, recoveries: test.gains - corrections, losses: test.losses,
      completed: primary.completedPairs, beforeUsd: scores.find(r => r.arm === control).usd,
      afterUsd: scores.find(r => r.arm === candidate).usd, studyUsd: scores.reduce((n, s) => n + s.usd, 0),
      arms,
    };
  });
  return {
    key, scope: rule ? 'rule' : 'topic', rules: rule ? [rule] : [], topics: plan.agentTopics ?? earlier.get(key)?.topics,
    stage: plan.stage, design: plan.design, date: result?.date ?? null,
    kind: !result ? 'planned' : result.decision === 'incomplete' ? 'incomplete' : 'scored',
    source: 'research/interventions/' + key.replace('/', '/trials/') + (result ? '/result.json' : '/plan.json'),
    planHash: result?.planHash ?? entry.planHash, control: label(control), candidate: label(candidate),
    mechanism: plan.mechanism, hypothesis: plan.hypothesis, trigger: plan.trigger, arms: plan.arms,
    ...fixedInstructions(plan, result),
    primary: plan.primary, armLabels: Object.fromEntries(Object.keys(plan.arms).map(id => [id, label(id)])),
    limits: plan.limits, models,
    follows: plan.interruption ? key.split('/')[0] + '/' + plan.interruption.study : plan.follows ?? earlier.get(key)?.follows,
    ...(result?.decision === 'incomplete' && { knownUsd: result.knownUsd, retainedUsd: result.retainedUsd }),
  };
}

// Order related studies by explicit evidence links, even on the same date.
// Never infer that a new wording supersedes every trial of the underlying rule.
function lineage(records) {
  const byKey = new Map(records.map(r => [r.key, r]));
  const ordered = new Set();
  const pending = new Set();
  function visit(row) {
    if (ordered.has(row)) return;
    if (pending.has(row)) throw Error('Circular trial history for ' + row.key);
    pending.add(row);
    if (row.follows) {
      const previous = byKey.get(row.follows);
      if (!previous || !(previous.rules.some(id => row.rules.includes(id)) ||
          previous.topics?.some(id => row.topics?.includes(id)))) {
        throw Error('Missing or unrelated previous trial for ' + row.key);
      }
      visit(previous);
      if (row.scope === 'rule' && previous.scope === 'rule' && !row.topics && previous.topics) {
        row.topics = previous.topics;
      }
    }
    ordered.add(row);
    pending.delete(row);
  }
  for (const row of records) visit(row);
  return [...ordered];
}

export function guidance(entries, effects, filters = {}) {
  const { topics, rules } = inventory();
  const known = new Set(rules.map(r => r.id));
  const comparisons = new Map(effects.map(row => [row.study, row]));
  const records = [];
  for (const { key, agents, plan, ...entry } of entries) {
    if (agents) {
      if (agents.incremental !== undefined) throw Error('A historical summary cannot register a fixed AGENTS.md comparison');
      if (!agents.rules.every(id => known.has(id))) throw Error('Unknown historical rule in ' + key);
      records.push({ ...agents, key, kind: 'history' });
    } else if (plan) {
      // Earlier repair plans used the identifier of the rule as the trial ID.
      const rule = plan.ruleId ?? plan.rule ?? (key.startsWith('stack-repairs/') ? plan.id : null);
      if (plan.ruleId && !known.has(rule)) throw Error('Unknown stack rule ' + plan.ruleId);
      if (known.has(rule)) records.push(scored({ key, plan, ...entry }, rule, comparisons.get(key)));
      else if (plan.agentTopics !== undefined || earlier.has(key)) records.push(scored({ key, plan, ...entry }, null));
    }
  }
  const hashes = new Map(records.filter(s => s.planHash).map(s => [s.planHash, s.key]));
  const plans = new Map(entries.map(e => [e.key, e.plan]));
  for (const row of records) {
    if (row.topics !== undefined && (!Array.isArray(row.topics) || !row.topics.length ||
        !row.topics.every(id => topics.some(t => t.id === id)))) throw Error('Unknown catalog topic in ' + row.key);
    const plan = plans.get(row.key);
    const previous = plan?.replicates ?? plan?.profile?.replicates;
    if (previous !== undefined) {
      const key = hashes.get(previous);
      if (!key) throw Error('Unknown replicated plan for ' + row.key);
      row.follows ??= key;
    }
  }
  for (const [key, values] of [
    ['rule', known], ['pack', rules.map(r => r.pack)], ['topic', topics.map(t => t.id)],
    ['class', topics.map(t => t.class)], ['layer', layers], ['model', records.flatMap(r => r.models.map(m => m.model))],
    ['stage', ['decision', 'offline', 'build', 'holdout']],
    ['decision', ['hold', 'keep', 'advance', 'retire', 'inconclusive', 'planned', 'incomplete']],
  ]) {
    if (filters[key] !== undefined && !new Set(values).has(filters[key])) throw Error('Unknown ' + key + ' ' + filters[key]);
  }
  const matches = (key, actual) => filters[key] === undefined || filters[key] === actual;
  const matching = rules.filter(r => matches('rule', r.id) && matches('pack', r.pack));
  const ids = new Set(matching.map(r => r.id));
  const namedRule = filters.pack || filters.rule;
  const namedTopic = filters.topic || filters.class || filters.layer;
  const eligible = topics.filter(t => matches('topic', t.id) && matches('class', t.class) &&
    matches('layer', t.placement.layer));
  const topicIds = new Set(eligible.map(t => t.id));
  const cue = r => r.topic?.source === 'catalog' ? r.topic.cue : undefined;
  const direct = new Set(matching.filter(r => !namedTopic || topicIds.has(cue(r)) ||
    (!filters.topic && !filters.layer && matches('class', 'T'))).map(r => r.id));
  const relatedIds = new Set(direct);
  const relatedTopics = new Set(matching.map(cue));
  for (const topic of eligible) {
    for (const id of topic.placement.rules) {
      if (!ids.has(id)) continue;
      relatedIds.add(id);
      relatedTopics.add(topic.id);
    }
  }
  const studies = [];
  for (const row of lineage(records)) {
    const relevant = row.rules.filter(id => ids.has(id));
    if (namedRule && !relevant.length) continue;
    const screen = row.scope === 'all-stack' && !filters.topic && !filters.layer && matches('class', 'T');
    if (namedTopic && !screen && !relevant.some(id => direct.has(id)) &&
        !row.topics?.some(id => topicIds.has(id))) continue;
    for (const id of relevant) relatedIds.add(id);
    for (const id of row.topics ?? []) relatedTopics.add(id);
    if (!matches('stage', row.stage) || (filters.incremental && !row.incremental)) continue;
    const models = row.models.filter(m => matches('model', m.model) && matches('decision', m.decision));
    if (models.length) studies.push({ ...row, models });
  }
  return {
    topics: eligible.filter(t => !namedRule || relatedTopics.has(t.id)),
    rules: matching.filter(r => relatedIds.has(r.id)).map(rule => {
      const direct = studies.filter(s => s.scope === 'rule' && s.rules.includes(rule.id));
      const builds = direct.filter(s => ['build','holdout'].includes(s.stage) && !['planned','incomplete'].includes(s.kind));
      return { ...rule, direct: direct.map(s => s.key), builds: builds.map(s => s.key) };
    }),
    studies,
  };
}

const units = (n, one, plural = one + 's') => n + ' ' + (n === 1 ? one : plural);

export async function report(entries, effects, args) {
  const fields = ['pack', 'rule', 'class', 'topic', 'layer', 'model', 'decision', 'stage'];
  const { values: { agents, json, html, compare, ...filters } } = parseArgs({ args, options: {
    agents: { type: 'boolean' }, incremental: { type: 'boolean' }, json: { type: 'boolean' }, html: { type: 'boolean' }, compare: { type: 'string' },
    ...Object.fromEntries(fields.map(key => [key, { type: 'string' }])),
  } });
  const result = guidance(entries, effects, filters);
  if (html) {
    if (json || compare !== undefined || Object.keys(filters).length) throw Error('Use --agents --html alone and filter inside the report');
    const { render } = await import('./agents-report.mjs');
    return console.log(render(result));
  }
  if (compare !== undefined) {
    const pairs = compareConditions(result.studies, compare);
    if (json) return console.log(JSON.stringify(pairs, null, 2));
    for (const { key, model, primary, fixedProject, before, after, completedPairs, corrections, recoveries, losses, unauthorized, sourceChanges } of pairs) {
      console.log(key, '·', model, '·', primary ? 'primary' : 'exploratory');
      if (fixedProject) console.log('AGENTS.md held constant across conditions');
      console.log(before.label, '→', after.label, '·', before.passes, '→', after.passes, 'of', before.size);
      console.log([units(corrections, 'correction'), units(recoveries, 'recovery', 'recoveries'),
        units(losses, 'loss', 'losses'), units(completedPairs, 'completed pair')].join(' · '));
      for (const arm of [before, after]) {
        if (arm.workPasses != null) console.log(arm.label, '· work checks passed in', arm.workPasses, 'of', arm.size);
        if (arm.unauthorizedSessions != null) console.log(arm.label, '·', units(arm.unauthorizedSessions, 'session'), 'with unauthorized changes');
      }
      if (unauthorized && (unauthorized.baselineOnly || unauthorized.candidateOnly)) {
        console.log('Unauthorized changes · baseline only', unauthorized.baselineOnly, '· candidate only', unauthorized.candidateOnly);
        if (unauthorized.baselineOnly) console.log(unauthorized.nowPassed, 'of', unauthorized.baselineOnly,
          'affected only at baseline now passed' + (unauthorized.workWithoutFinish
            ? ' · ' + unauthorized.workWithoutFinish + ' passed work checks without finishing' : ''));
      }
      if (before.sourceReview || after.sourceReview) {
        console.log((before.sourceReview ?? after.sourceReview) === 'prospective'
          ? 'Source review registered before collection'
          : 'Exploratory source review · separate from scoring and decisions');
      }
      for (const arm of [before, after]) if (arm.sourceErrors != null) {
        console.log(arm.label, '·', arm.sourceErrors, 'source errors in', arm.finished, 'replies ·', arm.uncertain, 'uncertain');
      }
      if (sourceChanges) {
        const { cleared, stillErrors, errorToUncertain, errorToMissing, clearToError, uncertainToError, missingToError } = sourceChanges;
        console.log('Earlier source errors ·', cleared, 'now clear ·', stillErrors, 'still wrong ·', errorToUncertain,
          'now uncertain ·', errorToMissing, 'now missing replies');
        console.log('New source errors ·', clearToError, 'after clear replies ·', uncertainToError, 'after uncertain replies ·',
          missingToError, 'after missing replies');
      }
    }
    return;
  }
  if (json) return console.log(JSON.stringify(result, null, 2));
  const { topics, rules, studies } = result;
  const builds = rules.filter(r => r.builds.length).length;
  console.log([units(topics.length, 'catalog topic'), units(rules.length, 'stack rule'),
    units(builds, 'rule') + ' with finished work measured', units(studies.length, 'study', 'studies')].join(' · '));
  if (filters.topic || filters.class || filters.layer) for (const t of topics) {
    console.log('\n' + t.class, t.id, '—', t.hypothesis);
    console.log('Suggested placement —', t.placement.layer);
    console.log('Project or user —', t.placement.local);
    console.log('Modulator —', t.placement.contribution);
    if (t.placement.rules.length) console.log('Related rules —', t.placement.rules.join(', '));
    console.log('Proposed check —', t.event, '·', t.action, '·', t.proposed_check);
  }
  if (filters.pack || filters.rule || filters.topic) for (const r of rules) {
    console.log('\n' + r.pack + '/' + r.id, '—', r.description);
    if (r.topic) console.log('Source —', r.topic.source, r.topic.cue,
      r.topic.projects == null ? '' : '· ' + units(r.topic.projects, 'project') + ' on this topic');
    if (r.delivery) console.log('Scripted Pi', r.delivery.pi, '· reminder joined to', r.delivery.path, 'without a source label ·', r.delivery.source);
    if (r.finish) {
      const f = r.finish;
      console.log('Scripted Pi', f.pi, '· resumed for', f.recovered.join(', '), '· accepted current pass ·', f.source);
      if (f.command) console.log('Final test after scripted edits ·', f.command, '· exit codes', f.exitCodes);
    }
    if (!r.builds.length) console.log('No matching single-rule build result.');
  }
  const detail = Object.keys(filters).length > 0;
  for (const study of studies) {
    const scope = study.scope === 'rule' ? study.rules[0] : study.scope === 'group'
      ? 'group only · ' + study.rules.join(', ') : study.scope === 'topic'
        ? 'topic · ' + study.topics.join(', ') : 'all stacks together';
    console.log('\n' + study.key, '·', study.stage, '·', scope);
    console.log(study.control, '→', study.candidate);
    if (study.incremental) console.log(study.kind === 'scored'
      ? 'AGENTS.md held constant across conditions' : 'Plan specifies identical AGENTS.md across conditions');
    else if (study.arms?.static) console.log('AGENTS.md tested separately from the target rule');
    if (detail && study.follows) console.log('Follows', study.follows);
    for (const row of study.models) {
      const counts = row.pairs == null ? '' : row.before + ' → ' + row.after + ' of ' + row.pairs;
      const changes = row.gains == null ? '' : row.corrections == null
        ? '· ' + [units(row.gains, 'gain'), units(row.losses, 'loss', 'losses')].join(', ')
        : '· ' + [units(row.corrections, 'correction'), units(row.recoveries, 'recovery', 'recoveries'),
          units(row.losses, 'loss', 'losses')].join(', ');
      console.log(' ', row.model, '·', row.decision, counts, changes);
      if (detail) {
        console.log('   ', row.finding);
        console.log('    Next —', row.next);
      }
    }
    if (detail) {
      console.log('Limit —', study.limits);
      console.log('Source —', study.source);
    }
  }
}
