// The offline document uses the registry export verbatim. Its only links are
// to repository files. Trial, model and rule text always enters the DOM as text.
export function render(history) {
  const data = JSON.stringify(history).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>AGENTS.md trials · Modulator</title>
<style>${styles}</style>
<body>
<header>
  <h1>AGENTS.md trials</h1>
  <nav aria-label="Sections">
    <button value="rules">Rule index</button>
    <button value="all">Across stacks</button>
    <button value="topics">Source topics</button>
  </nav>
  <details id="guide">
    <summary>Reading guide</summary>
    <p>AGENTS.md mentions suggest what to test. Project counts describe interest in a topic. Several rules can share a topic.</p>
    <p>Decision trials check a choice. Build trials check submitted work. A group result covers all listed rules together. Related trials can reuse cases.</p>
    <p>Pass counts run from control to candidate on the same assignments. A gain can correct a completed mistake or recover a failed attempt. Unknown counts appear as a dash.</p>
    <p>Advance means the candidate qualified for further testing. Keep means the editors retained the change. Each decision applies to one comparison and model. Activation requires a separate review.</p>
    <p>This snapshot works offline. Source links open the main branch on GitHub.</p>
  </details>
</header>
<form role="search">
  <label>Search<input id="query" type="search" autocomplete="off"></label>
  <label>Stack<select id="stack"></select></label>
  <label>Model<select id="model"></select></label>
  <label>Outcome<select id="decision"></select></label>
  <label>Stage<select id="stage"></select></label>
  <label>Evidence<select id="scope"></select></label>
  <button type="reset">Clear filters</button>
</form>
<main>
  <aside aria-label="Index">
    <div id="total" role="status"></div>
    <div id="index"></div>
  </aside>
  <article aria-label="Details">
    <button id="back">← Back to index</button>
    <div id="record" tabindex="-1"></div>
  </article>
</main>
<noscript>Open this file in a browser with JavaScript enabled to explore the trial history.</noscript>
<script type="application/json" id="history">${data}</script>
<script>(${browse})(JSON.parse(document.getElementById('history').textContent))</script>
</body>
</html>`;
}

function browse({ topics, rules, studies }) {
  const $ = selector => document.querySelector(selector);
  const node = (tag, cls, ...children) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    n.append(...children.filter(c => c != null));
    return n;
  };
  const text = (...children) => node('span', '', ...children);
  const note = (...children) => node('small', '', ...children);
  const paragraph = (...children) => node('p', '', ...children);
  const heading = title => node('h3', '', title);
  const disclosure = (label, ...children) => node('details', '', node('summary', '', label), ...children);
  const button = (click, ...children) => {
    const b = node('button', '', ...children);
    b.onclick = click;
    return b;
  };
  function link(path, name) {
    if (!/^(?:research|packs\/stack)\/(?:[\w-]+\/)*[\w-]+\.(?:md|json|csv|tsv)(?:#[\w-]+)?$/.test(path)) return null;
    const a = node('a', '', name, ' ↗');
    a.href = 'https://github.com/PathGuided/modulator/blob/main/' + path;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = path;
    return a;
  }
  const count = (n, label, plural = label + 's') => n + ' ' + (n === 1 ? label : plural);
  const title = s => s.charAt(0).toUpperCase() + s.slice(1);
  const modelName = s => s.split('/').at(-1);
  const trialName = s => s.key.split('/').at(-1);
  const classes = { U: 'Universal candidate', T: 'Stack', O: 'Opinion', P: 'Project policy' };
  const topicSearch = topics.some(t => t.placement) ? 'Topic, layer or rule' : 'Topic or trial';
  const catalog = new Map(topics.map(t => [t.id, t]));
  const all = studies.filter(s => s.scope === 'all-stack');
  const groups = ['Build results', 'Decision trials', 'Other trials', 'Group only', 'No trial linked', 'Existing controls', 'Unmapped'];
  function coverage(rule, rows) {
    if (!rule.topic) return 'Unmapped';
    if (rule.topic.source === 'existing') return 'Existing controls';
    if (!rows.length) return 'No trial linked';
    const direct = rows.filter(s => s.scope === 'rule');
    if (!direct.length) return 'Group only';
    if (direct.some(s => rule.builds.includes(s.key))) return 'Build results';
    return direct.some(s => s.stage === 'decision') ? 'Decision trials' : 'Other trials';
  }
  const entries = rules.map(rule => ({
    rule, rows: studies.filter(s => s.rules.includes(rule.id)), stack: rule.topic?.technology || rule.pack,
  })).sort((a, b) => b.rule.builds.length - a.rule.builds.length ||
    b.rule.direct.length - a.rule.direct.length || a.stack.localeCompare(b.stack));
  const topicsIndex = topics.map(topic => {
    const source = entries.filter(e => e.rule.topic?.source === 'catalog' && e.rule.topic.cue === topic.id);
    const related = studies.filter(s => s.topics?.includes(topic.id));
    const rows = studies.filter(s => related.includes(s) || source.some(e => e.rows.includes(s)));
    const linked = entries.filter(e => source.includes(e) || related.some(s => e.rows.includes(s)) ||
      topic.placement?.rules.includes(e.rule.id));
    return { topic, group: classes[topic.class], stack: topic.technology, linked, rows };
  }).sort((a, b) => Object.keys(classes).indexOf(a.topic.class) - Object.keys(classes).indexOf(b.topic.class) ||
    b.rows.length - a.rows.length);
  const leads = entries.filter(e => ['catalog', 'extension'].includes(e.rule.topic?.source)).length;
  const controls = entries.filter(e => e.rule.topic?.source === 'existing').length;
  const routes = studies.flatMap(s => s.models);
  const form = $('form'), index = $('#index'), article = $('article'), record = $('#record');
  const { query, stack, model, stage, decision, scope } = form.elements;
  let view, selected, matches;

  function options(select, first, values, label = s => s) {
    select.replaceChildren(new Option(first, ''));
    for (const value of new Set(values)) if (value) select.add(new Option(label(value), value));
  }
  options(model, 'All models', routes.map(m => m.model), modelName);
  options(stage, 'All stages', studies.map(s => s.stage), title);
  options(decision, 'All outcomes', routes.map(m => m.decision), title);

  function openView(name, choose) {
    view = name;
    selected = choose;
    document.body.dataset.view = view;
    document.body.classList.remove('reading');
    for (const tab of document.querySelectorAll('nav button')) tab.setAttribute('aria-pressed', tab.value === view);
    query.placeholder = view === 'topics' ? topicSearch : 'Rule or trial';
    const rows = view === 'topics' ? topicsIndex : entries;
    const stacks = rows.flatMap(r => [r.stack, ...(r.linked || []).map(e => e.stack)]).filter(Boolean);
    options(stack, 'All stacks', stacks.sort((a, b) => a.localeCompare(b)));
    scope.parentElement.firstChild.nodeValue = view === 'topics' ? 'Topic class' : 'Evidence';
    if (view === 'topics') options(scope, 'All classes', topicsIndex.map(t => t.group));
    else options(scope, 'All evidence', groups.filter(g => entries.some(e => coverage(e.rule, e.rows) === g)));
    for (const field of [query, stack, scope]) field.parentElement.hidden = view === 'all';
    form.reset();
    if (choose) show(matches.find(e => e.rule === choose.rule), true, true);
  }

  // Model and outcome have to match the same row. A group result never
  // becomes an individual measurement when filtering down to one rule.
  function filtered(rows) {
    return rows.filter(s => !stage.value || s.stage === stage.value).map(s => ({
      ...s, models: s.models.filter(m => (!model.value || m.model === model.value) &&
        (!decision.value || m.decision === decision.value)),
    })).filter(s => s.models.length);
  }

  function refresh() {
    const words = query.value.toLowerCase().trim().split(/\s+/);
    const search = fields => {
      const haystack = fields.join(' ').toLowerCase();
      return words.every(w => haystack.includes(w));
    };
    const filtering = stage.value || model.value || decision.value;
    const list = view === 'topics' ? topicsIndex : entries;
    const empty = () => node('div', 'empty', heading('No matches'), paragraph('Try fewer filters or a different search.'));
    if (view === 'all') {
      const rows = filtered(all);
      record.replaceChildren(node('h2', '', 'Across stacks'),
        paragraph('These totals combine all stack rules. They cannot isolate the effect of one rule.'),
        rows.length ? historyPanel(rows) : all.length ? empty() : paragraph('This export has no all-stack comparison.'));
      return;
    }
    matches = [];
    for (const entry of list) {
      const { rule, topic } = entry;
      const linked = entry.linked?.filter(e => !stack.value || e.stack === stack.value);
      if (stack.value && entry.stack !== stack.value && !linked?.length) continue;
      const rows = filtered(entry.rows).filter(s => !topic || !stack.value ||
        linked.some(e => s.rules.includes(e.rule.id)));
      if (filtering && !rows.length) continue;
      const group = rule ? coverage(rule, rows) : entry.group;
      if (scope.value && group !== scope.value) continue;
      const placement = topic?.placement;
      const fields = rule ? [rule.id, rule.pack, rule.topic?.cue, rule.description, rule.tell, rule.refuse,
        rule.finish ? 'scripted finish check' : '', rule.finish?.command]
        : [topic.id, topic.hypothesis, topic.proposed_check, placement?.layer, placement?.local,
          placement?.contribution, ...(placement?.rules || []), ...linked.map(e => e.rule.id)];
      const trials = rows.flatMap(s => [s.key, s.control, s.candidate, s.hypothesis, s.mechanism,
        ...(s.topics || []), ...s.rules, ...s.models.flatMap(m => [m.finding, m.next])]);
      if (search([entry.stack, group, ...fields, ...trials])) matches.push({ ...entry, linked, group, visible: rows });
    }
    if (view === 'rules') matches.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group));
    const summary = view === 'topics' ? 'topics' : 'rules';
    $('#total').textContent = matches.length === list.length
      ? view === 'topics' ? count(topics.length, 'topic') : count(leads, 'lead') + ' · ' + count(controls, 'control')
      : matches.length + ' of ' + list.length + ' ' + summary;
    index.replaceChildren();
    if (!matches.length) {
      index.append(list.length ? empty() : paragraph('This export has no ' + summary + '.'));
      record.replaceChildren();
      return;
    }
    let group;
    for (const entry of matches) {
      if (entry.group !== group) {
        group = entry.group;
        index.append(heading(group), note(matches.filter(e => e.group === group).length));
      }
      const n = entry.visible.length;
      index.append(button(event => show(entry, true, event.detail === 0),
        node('strong', '', entry.topic?.id || entry.stack), n ? note(count(n, 'trial')) : null,
        text(entry.rule?.id || entry.topic.hypothesis)));
    }
    const exact = matches.find(item => (item.rule || item.topic).id === query.value.trim().toLowerCase());
    const current = matches.find(e => e.rule === selected?.rule && e.topic === selected?.topic);
    show(exact || current || matches[0], false);
  }

  function show(entry, read = true, focus = false) {
    selected = entry;
    const buttons = [...index.querySelectorAll('button')];
    for (const [i, b] of buttons.entries()) b.setAttribute('aria-current', matches[i] === entry);
    record.replaceChildren(...(entry.rule ? ruleDetails(entry) : topicDetails(entry)).filter(Boolean));
    if (stage.value || model.value || decision.value) record.append(button(() => {
      stage.value = model.value = decision.value = scope.value = '';
      refresh();
    }, 'Show full history'));
    article.scrollTop = 0;
    if (read && matchMedia('(max-width: 760px)').matches) {
      document.body.classList.add('reading');
      $('#back').focus();
      window.scrollTo(0, 0);
    } else if (focus) {
      record.focus({ preventScroll: true });
    } else if (!read && !matchMedia('(max-width: 760px)').matches) {
      buttons[matches.indexOf(entry)].scrollIntoView({ block: 'nearest' });
    }
  }

  const proposed = topic => note('Proposed check · ', topic.event, ' · ', topic.action);

  function ruleDetails({ rule, stack: technology, visible: chosen }) {
    const { topic, id, when, pack, delivery, finish } = rule;
    const origin = topic?.source === 'existing' ? 'Existing control'
      : topic?.source === 'catalog' ? 'AGENTS.md catalog' : topic ? 'AGENTS.md extension' : 'Origin unknown';
    const cue = topic?.source === 'catalog' && catalog.get(topic.cue);
    const match = topic?.projects == null ? '' : ' · ' + count(topic.projects, 'project') + ' on this topic';
    const finishCheck = finish && disclosure('Scripted finish check · Pi ' + finish.pi,
      paragraph('AGENTS.md stayed fixed. Pi resumed after a missing check, a stale pass or a pass from a sibling project. It accepted a current pass.'),
      finish.explicit ? paragraph('This check required explicit selection of the strict pack.') : null,
      finish.command ? paragraph('After the scripted regression, ', node('code', '', finish.command),
        ' failed with the project guidance and with a reminder. The completion check reopened the session for a scripted repair. The final test passed.') : null,
      paragraph('If the script stopped again without checking, Pi recorded incomplete verification. ',
        link(finish.source, 'Host evidence and limits')));
    const details = disclosure('Rule and trigger',
      note('Trigger'), paragraph([when.role, when.event, when.tool?.join(', '), when.detector].filter(Boolean).join(' · ')),
      note('Reminder'), paragraph(rule.tell), rule.refuse ? note('Refusal') : null, rule.refuse ? paragraph(rule.refuse) : null,
      delivery ? note('Scripted read · Pi ' + delivery.pi) : null,
      delivery ? paragraph('Pi joined this reminder to ', node('code', '', delivery.path),
        ' without a source label. Disabling the rule removed its text. ',
        delivery.otherReminders ? count(delivery.otherReminders, 'other reminder') + ' remained. ' : null,
        link(delivery.source, 'Offline check')) : null,
      topic ? note('Source topic') : null, topic ? paragraph(cue?.hypothesis || topic.cue) : null,
      cue ? proposed(cue) : null, cue ? paragraph(cue.proposed_check) : null,
      link('packs/stack/' + pack + '/pack.json', 'Pack definition'));
    const individual = chosen.filter(s => s.scope === 'rule');
    const message = !individual.length ? chosen.length
      ? 'Only group results are available here. They cannot establish the effect of this rule alone.'
      : 'No individual or group trial in this export names this rule.'
      : !individual.some(s => rule.builds.includes(s.key)) ? 'No matching single-rule build result.' : null;
    details.open = !chosen.length;
    return [
      node('div', 'meta', note(technology, ' / ', id), note(origin + match)),
      node('h2', '', rule.description),
      note('Stack rule · ', when.event, ' · ', rule.refuse ? 'Tell and hold completion if ignored' : 'Tell'),
      details, finishCheck, message ? paragraph(message) : null,
      chosen.length ? historyPanel(chosen) : null,
    ];
  }

  function topicDetails({ topic, linked, visible }) {
    const { placement } = topic;
    // Placement can reference rules outside the trial history, including non-stack rules.
    const ids = new Set([...(placement?.rules || []), ...linked.map(e => e.rule.id)]);
    const related = [];
    for (const id of ids) {
      const entry = entries.find(e => e.rule.id === id);
      if (!entry) related.push(text(id));
      else if (!stack.value || stack.value === entry.stack) related.push(button(() => openView('rules', entry), id, ' →'));
    }
    return [note([classes[topic.class], topic.technology, topic.id].filter(Boolean).join(' / ')),
      node('h2', '', topic.hypothesis), proposed(topic), paragraph(topic.proposed_check),
      placement ? heading('Suggested placement · ' + title(placement.layer)) : null,
      placement ? node('dl', 'placement',
        node('dt', '', 'Project or user'), node('dd', '', placement.local),
        node('dt', '', 'Modulator'), node('dd', '', placement.contribution)) : null,
      related.length ? node('div', 'related', note('Related rules'), ...related) : null,
      visible.length ? historyPanel(visible) : paragraph('No trial in this export is linked to this topic.'),
      link('research/behavior/catalog.tsv', 'Topic catalog')];
  }

  function outcome(m) {
    const status = node('strong', 'outcome', title(m.decision));
    status.dataset.decision = m.decision;
    return status;
  }
  function passes(m) {
    return m.pairs == null ? '—' : (m.before ?? '—') + ' → ' + (m.after ?? '—') + ' / ' + m.pairs;
  }

  function historyPanel(rows) {
    const panel = node('section', 'history');
    const detail = node('section', 'study');
    const routes = [...new Set(rows.flatMap(s => s.models.map(m => m.model)))];
    const key = query.value.trim().toLowerCase();
    const preferred = rows.find(s => s.key === key || trialName(s) === key) ||
      rows.findLast(s => s.scope === (view === 'topics' ? 'topic' : 'rule')) || rows.at(-1);
    const buttons = new Map();
    function choose(study, scroll = false) {
      for (const [s, b] of buttons) b.setAttribute('aria-pressed', s === study);
      detail.replaceChildren(...trialDetails(study, rows, choose).filter(Boolean));
      if (scroll) detail.scrollIntoView({ block: 'start' });
    }
    const header = node('div', 'row', node('div', '', heading('Trial history'), note('Control → candidate / pairs')),
      ...routes.map(m => note(modelName(m))));
    panel.append(header);
    for (const study of rows) {
      const scope = study.scope === 'group' || view === 'topics' ? title(study.scope) + ' · ' : '';
      const b = button(() => choose(study), text(trialName(study), note(scope + title(study.stage))));
      b.className = 'row';
      const results = study.models.map(m => [m.model, passes(m), m.decision].join(' '));
      b.setAttribute('aria-label', [trialName(study), scope + study.stage, ...results].join(', '));
      for (const route of routes) {
        const m = study.models.find(m => m.model === route);
        b.append(m ? text(note(modelName(route)), text(passes(m)), outcome(m)) : text(''));
      }
      buttons.set(study, b);
      panel.append(b);
    }
    choose(preferred);
    panel.append(detail);
    return panel;
  }

  function trialDetails(s, rows, choose) {
    const previous = rows.find(row => row.key === s.follows);
    const followUps = rows.filter(row => row.follows === s.key);
    const chain = (row, title) => button(() => choose(row, true), title + ' ' + trialName(row));
    const navigation = node('div', 'related',
      previous ? chain(previous, '← Previous') : s.follows ? note('Follows ' + s.follows) : null,
      ...followUps.map(row => chain(row, 'Follow-up →')));
    const sections = [
      node('div', 'meta', note(s.key), link(s.source, 'View source')),
      note([s.date || 'Undated', title(s.stage), s.design || s.kind].join(' · ')),
      s.scope === 'group' ? paragraph('Group totals for ', s.rules.join(', '), '.') : null,
      view === 'topics' && s.scope === 'rule' ? paragraph('Single-rule trial for ', s.rules[0], '.') : null,
      node('div', 'comparison', text(note('Control'), s.control), text('→'), text(note('Candidate'), s.candidate)),
    ];
    const keys = new Set([...Object.keys(s.arms || {}), ...s.models.flatMap(m => (m.arms || []).map(a => a.arm))]);
    if (s.incremental) {
      sections.push(paragraph(s.kind === 'scored' ? 'AGENTS.md stayed the same. ' : 'The plan specifies identical AGENTS.md. ',
        'Only one Modulator rule varies between ', node('code', '', s.incremental.base),
        ' and ', node('code', '', s.incremental.candidate), '.'));
      if (s.projectInstructions) sections.push(node('blockquote', 'instructions', s.projectInstructions));
    } else if (keys.has('static')) {
      sections.push(paragraph('AGENTS.md is a separate condition. ',
        'The added benefit of this rule with identical project instructions remains untested here.'));
    }
    if (s.mechanism || s.hypothesis || s.trigger) sections.push(disclosure('What changed',
      paragraph(s.mechanism), note('Hypothesis'), paragraph(s.hypothesis), note('Trigger'), paragraph(s.trigger)));
    const arms = conditions(s, keys);
    if (arms) sections.push(arms);
    const first = s.models[0];
    const shared = s.models.length > 1 && s.models.every(m => m.finding === first.finding && m.next === first.next);
    const narrative = m => node('div', '', paragraph(m.finding), paragraph(node('strong', '', 'Next step '), m.next));
    for (const m of s.models) {
      const metrics = m.pairs == null ? ['Pass counts unavailable']
        : m.gains == null ? ['Gains and losses unknown']
        : [m.corrections == null ? count(m.gains, 'gain') : count(m.corrections, 'correction'),
          m.recoveries == null ? null : count(m.recoveries, 'recovery', 'recoveries'),
          count(m.losses, 'loss', 'losses')];
      if (m.completed != null) metrics.push(count(m.completed, 'completed pair'));
      sections.push(node('section', 'finding',
        node('div', 'meta', heading(m.model), text(passes(m), outcome(m))),
        note(metrics.filter(Boolean).join(' · ')), shared ? null : narrative(m)));
    }
    if (shared) sections.push(heading('Shared finding'), narrative(first));
    sections.push(heading('Limits'), paragraph(s.limits), navigation);
    return sections;
  }

  function conditions(s, keys) {
    if (!keys.size) return;
    const table = node('table', '');
    table.append(node('thead', '', node('tr', '', ...['Condition', ...s.models.map(m => modelName(m.model))].map(h => node('th', '', h)))));
    const body = node('tbody', '');
    const messages = [];
    const labels = s.armLabels ?? {};
    const control = node('select', '');
    const rows = [];
    for (const key of keys) {
      const arms = s.models.map(m => m.arms?.find(a => a.arm === key));
      const label = arms.find(a => a?.label)?.label || (Object.hasOwn(labels, key) ? labels[key] : key);
      const message = s.arms?.[key];
      rows.push({ key, label, arms });
      control.add(new Option(label, key));
      if (typeof message === 'string') messages.push(note(label), paragraph(message || (s.incremental ? 'No message from the target rule' : 'No message')));
    }
    table.append(body);
    if (!s.models.some(m => m.arms?.length)) return disclosure('Planned wording', ...messages);
    if (s.primary) control.value = s.primary[0];
    const sourceReview = rows.flatMap(r => r.arms).find(a => a?.sourceReview)?.sourceReview;
    const hasChanges = rows.some(r => r.arms.some(a => a?.unauthorizedSessions != null));
    const showChanges = note();
    function changes(a, paired) {
      if (a.unauthorizedSessions == null) return null;
      const total = 'Unauthorized changes in ' + a.unauthorizedSessions + '/' + a.size;
      if (!paired || !(paired.baselineOnly || paired.candidateOnly)) return note(total);
      const { baselineOnly, candidateOnly, nowPassed, workWithoutFinish } = paired;
      return disclosure(total,
        baselineOnly ? note(count(baselineOnly, 'session'), ' had unauthorized changes only at baseline. ',
          nowPassed, ' of those passed here.') : null,
        workWithoutFinish ? note(workWithoutFinish, ' met work checks here but ended early.') : null,
        candidateOnly ? note(count(candidateOnly, 'session'), ' had unauthorized changes only here.') : null);
    }
    function sources(a, paired) {
      if (a.sourceErrors == null) return null;
      const total = count(a.sourceErrors, 'source error') + ' in ' + count(a.finished, 'reply', 'replies') +
        ' · ' + a.uncertain + ' uncertain';
      if (!paired) return note(total);
      const parts = terms => terms.filter(([n]) => n).map(([n, text]) => n + ' ' + text).join(' · ');
      const earlier = parts([[paired.cleared, 'now clear'], [paired.stillErrors, 'still wrong'],
        [paired.errorToUncertain, 'now uncertain'], [paired.errorToMissing, 'now missing replies']]);
      const added = parts([[paired.clearToError, 'after clear replies'], [paired.uncertainToError, 'after uncertain replies'],
        [paired.missingToError, 'after missing replies']]);
      if (!earlier && !added) return note(total);
      return disclosure(total, earlier ? note('Earlier errors · ', earlier) : null,
        added ? note('New errors · ', added) : note('No new source errors.'));
    }
    function scores(a) {
      if (a?.passes == null) return node('td', '', '—');
      const change = a.comparisons?.[control.value];
      const difference = change ? note(count(change.corrections, 'correction'), ' · ',
        count(change.recoveries, 'recovery', 'recoveries'), ' · ', count(change.losses, 'loss', 'losses')) : null;
      return node('td', '', node('strong', '', a.passes + ' / ' + a.size),
        a.perPassUsd != null ? text(' · $' + a.perPassUsd.toFixed(6) + '/pass') : null,
        difference, note(count(a.cutoffs, 'cutoff'), a.invalid ? ' · ' + a.invalid + ' invalid' : null,
          change ? ' · ' + count(change.completedPairs, 'completed pair') : null),
        a.workPasses != null ? note('Work checks passed in ', a.workPasses, '/', a.size) : null,
        changes(a, change?.unauthorized),
        sources(a, change?.sourceChanges));
    }
    function update() {
      const expand = rows.some(({ arms }) => arms.some(a => {
        const pair = a?.comparisons?.[control.value]?.unauthorized;
        return pair && (pair.baselineOnly || pair.candidateOnly);
      }));
      showChanges.textContent = 'Unauthorized changes count affected sessions once.' +
        (expand ? ' Expand a count to inspect differences from the baseline.' : '');
      body.replaceChildren(...rows.map(({ key, label, arms }) => node('tr', key === control.value ? 'baseline' : '',
        node('th', '', label, label === key ? null : note(key)), ...arms.map(scores))));
    }
    control.onchange = update;
    body.setAttribute('aria-live', 'polite');
    update();
    const details = disclosure('Passes across ' + count(keys.size, 'condition'),
      node('div', 'controls', node('label', '', 'Compare against', control),
        note('Changing the baseline explores the same assignments. Decisions below use the original comparison.')),
      table,
      hasChanges ? paragraph(showChanges) : null,
      sourceReview ? paragraph(sourceReview === 'prospective' ? 'Registered source review. ' :
        'Exploratory source review after scoring. Decisions stayed unchanged. ',
        'A source error means a finished reply credited instructions to a file that lacked them. ',
        'Clear means no such error or ambiguity, including replies without a citation. Expand a count to compare the same cases.') : null,
      messages.length ? disclosure('Exact wording', ...messages) : null);
    details.open = keys.has('static');
    return details;
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (view !== 'all' && matches.length) {
      show(selected, true, true);
    }
  };
  form.oninput = refresh;
  form.onreset = event => {
    event.preventDefault();
    for (const input of form.querySelectorAll('input, select')) input.value = '';
    refresh();
  };
  $('#back').onclick = () => {
    document.body.classList.remove('reading');
    index.querySelector('[aria-current=true]')?.focus();
  };
  article.onkeydown = event => {
    if (event.key === 'Escape' && view !== 'all') $('#back').click();
  };
  for (const tab of document.querySelectorAll('nav button')) tab.onclick = () => openView(tab.value);
  openView('rules');
}

const styles = `
* { box-sizing: border-box }
:root {
  --ink: #172522; --muted: #556662; --line: #d9dfdc;
  --accent: #075f52; --selected: #e3f2ed; --hover: #f1f6f4;
  color: var(--ink); font: 15px/1.46 -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
  font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
}
body { margin: auto; max-width: 1380px; padding: 0 3%; display: flex; flex-direction: column; height: 100vh; height: 100dvh }
button, input, select { font: inherit; color: inherit; background: white; border: 0; min-height: 44px }
button, summary, select { cursor: pointer }
button, a, summary { color: var(--accent); font-weight: 600; font-size: 14px }
button { text-align: left; padding: 0 6px }
button:hover, summary:hover { background: var(--hover) }
a { text-underline-offset: 3px; padding: 12px 0; display: inline-block }
a:hover { text-decoration-thickness: 2px }
:focus-visible { outline: 3px solid #2376af; outline-offset: -3px }
h1, h2, h3, p { margin: 0 }
h1 { font-size: 23px; letter-spacing: -.04em; white-space: nowrap }
h2 { font-size: clamp(21px, 2vw, 27px); line-height: 1.23; letter-spacing: -.024em; margin: 8px 0; text-wrap: pretty }
h3 { font-size: 15px; line-height: 1.35 }
p { margin: 5px 0 11px; max-width: 88ch }
small { font-size: 13px; color: var(--muted); font-weight: 450; display: block }
header, nav, form, .meta, .related { display: flex; align-items: center; gap: 12px }
header { padding: 8px 0 0; border-bottom: 1px solid var(--line); gap: 4%; flex-wrap: wrap }
header h1 { padding: 8px 0 14px }
nav button { color: var(--muted); border-bottom: 3px solid transparent; padding-bottom: 4px; min-height: 54px }
nav button[aria-pressed=true] { color: var(--accent); border-color: currentColor }
#guide { margin-left: auto; max-width: 100% }
#guide[open] { width: 100%; padding-bottom: 12px }
#guide p { font-size: 14px; max-width: 100ch }
summary { padding: 12px 0 }
summary::marker { font-size: .85em }
form { align-items: end; padding: 14px 0 18px; border-bottom: 1px solid var(--line) }
label { color: var(--muted); font-size: 13px; font-weight: 500; flex: 1; min-width: 0 }
label:first-child { flex: 1.85 }
label:nth-child(3), label:nth-child(6) { flex: 1.25 }
select, input { display: block; color: var(--ink); font-weight: 400; font-size: 14px; border: 1px solid #aebdb8; border-radius: 4px; padding: 0 8px; width: 100%; margin-top: 4px }
select { appearance: none; padding-right: 25px; height: 44px }
label:has(select) { position: relative }
label:has(select)::after { content: ''; width: 6px; height: 6px; position: absolute; right: 11px; bottom: 20px;
  border: solid var(--muted); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); pointer-events: none }
form button { white-space: nowrap }
main { flex: 1; display: grid; grid-template-columns: minmax(240px, 26%) minmax(0, 1fr); min-height: 0 }
article, aside { overflow: auto; scrollbar-width: thin; scrollbar-color: #c3d0cb transparent }
aside { border-right: 1px solid var(--line); padding: 17px 18px 40px 0 }
#total { color: var(--muted); font-size: 14px; padding-bottom: 2px }
#index { display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center }
#index h3, #index > small { padding: 18px 0 6px }
#index > button { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 2px 6px; grid-column: 1/-1; font-weight: 400;
  border-top: 1px solid var(--line); padding: 10px 10px 10px 13px; color: var(--ink) }
#index button span { grid-column: 1/-1; font-size: 13px; color: var(--muted) }
#index button[aria-current=true], .row[aria-pressed=true] { background: var(--selected); box-shadow: inset 3px 0 var(--accent) }
#index button[aria-current=true] strong { color: var(--accent) }
.empty { grid-column: 1/-1; margin: 22px 0 }
article { padding: 22px 0 80px clamp(24px, 3.4vw, 52px) }
#record { max-width: 970px }
#record > p { margin-top: 14px }
#record > h3 { margin-top: 24px }
.meta { justify-content: space-between; flex-wrap: wrap; gap: 0 8px }
.meta a { white-space: nowrap }
.meta small:first-child { color: var(--accent); font-weight: 600 }
.placement { display: grid; grid-template-columns: auto 1fr; gap: 8px 16px; margin: 10px 0 }
.placement dt { color: var(--muted); font-size: 13px; font-weight: 600; padding-top: 2px }
.placement dd { margin: 0; max-width: 78ch }
.related > span { font-size: 14px }
.history { margin: 9px 0 }
.row { display: grid; width: 100%; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 8px; align-items: center;
  border-bottom: 1px solid var(--line); padding: 7px 12px; color: var(--ink); font-size: 14px; font-weight: 450 }
.row > :first-child { font-weight: 600 }
.row > :not(:first-child) { display: flex; align-items: center; justify-content: start; gap: 2px 6px; flex-wrap: wrap }
.row > span:not(:first-child) small { display: none }
.row > span:first-child small { font-size: 12px }
.outcome { font-weight: 600; color: #80511c; font-size: 13px; margin-left: 6px }
[data-decision=advance], [data-decision=keep] { color: #006554 }
[data-decision=inconclusive], [data-decision=planned] { color: var(--muted) }
[data-decision=incomplete], [data-decision=retire] { color: #9c3e26 }
.study { padding-top: 8px }
.study > .meta:has(a) + small { margin-top: -6px }
.comparison { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 3%; align-items: start; padding: 15px 0 12px; font-size: 16px; font-weight: 600 }
.comparison > :nth-child(2) { color: var(--muted); padding-top: 18px }
.instructions { border-left: 3px solid var(--line); margin: 0 0 14px; padding-left: 12px; white-space: pre-wrap; font-size: 14px; max-width: 88ch }
.study > details { border-top: 1px solid var(--line) }
.study > details[open] { padding-bottom: 8px }
.finding { border-top: 1px solid var(--line); padding: 15px 0 7px }
.finding .meta span { font-size: 14px }
.finding > small { margin: 4px 0 9px }
.study p:has(strong) { color: #344943 }
.study p strong { margin-right: 5px; font-size: 14px }
.study > h3 { margin-top: 6px }
table { border-collapse: collapse; table-layout: fixed; width: 100%; font-size: 14px }
th, td { text-align: right; padding: 6px 8px; border-bottom: 1px solid var(--line) }
th:first-child { text-align: left }
thead th { font-size: 13px; color: var(--muted); font-weight: 500 }
.controls { display: grid; grid-template-columns: minmax(135px, 1fr) 2fr; align-items: center; gap: 6px 16px; margin-bottom: 12px }
.controls label { display: block }
.baseline { background: var(--selected) }
td > span { color: var(--muted); font-size: 13px }
td summary { padding: 6px 0; font-size: 13px }
td details[open] { margin-bottom: 6px }
table ~ p { font-size: 13px; color: var(--muted); margin-top: 10px }
.related { flex-wrap: wrap; gap: 0 8px }
#back, [data-view=all] aside { display: none }
[data-view=all] main { display: block; overflow: auto }
[data-view=all] article { padding-left: 0; max-width: 940px; margin: auto }
@media (max-width: 1050px) {
  form { display: grid; gap: 7px 12px; grid-template-columns: repeat(4, minmax(0, 1fr)) }
  form label:first-child { grid-column: span 2 }
  form button { justify-self: start }
  #guide { font-size: 13px }
  .row > :not(:first-child) { display: grid; justify-content: end; text-align: right }
  .row { gap: 5px }
  header { gap: 2% }
}
@media (max-width: 760px) {
  body { display: block; height: auto; padding: 0 16px }
  header { justify-content: space-between }
  header h1 { font-size: 20px; padding: 8px 0 }
  nav { order: 3; width: 100%; justify-content: space-between; gap: 0 }
  nav button { min-height: 44px; padding: 0 3px }
  #guide { margin: 0 }
  #guide[open] { order: 4 }
  form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 9px 0 12px }
  form label:first-child { grid-column: span 1 }
  input, select { padding: 0 4px; margin-top: 2px; font-size: 16px }
  select { padding-right: 21px }
  form button { grid-column: -2; justify-self: end }
  main { display: block }
  aside, article { padding: 12px 0 48px; border: 0; overflow: visible }
  .reading aside, .reading form, body:not(.reading):not([data-view=all]) article { display: none }
  .reading #back { display: block; margin: -8px 0 8px; padding: 0 }
  h2 { font-size: 21px }
  .placement { display: block }
  .placement dd { margin-bottom: 8px }
  .row { grid-auto-flow: row; grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 7px 9px; gap: 3px 7px }
  .row > :first-child { grid-column: 1/-1; display: flex; justify-content: space-between; gap: 5px }
  .row > :not(:first-child) { justify-content: start; text-align: left; gap: 1px }
  .history div.row > small, .row > span:not(:first-child):empty { display: none }
  .row > span:not(:first-child) small { display: block; font-size: 12px }
  .row .outcome { margin-left: 0 }
  #index button[aria-current=true] { background: inherit; box-shadow: none }
  .comparison { gap: 7px; font-size: 15px }
  .meta { row-gap: 4px }
  .study > .meta:has(a) + small { margin-top: 0 }
  .controls { grid-template-columns: 1fr }
  table { font-size: 13px }
  table:not(:has(th:nth-child(3))) th:first-child { width: 34% }
  table:has(th:nth-child(3)) tbody tr { display: grid; grid-template-columns: 1fr 1fr }
  table:has(th:nth-child(3)) tbody, table:has(th:nth-child(3)) thead { display: block }
  table:has(th:nth-child(3)) thead tr { display: grid; grid-template-columns: 1fr 1fr }
  table:has(th:nth-child(3)) thead th:first-child { display: none }
  table:has(th:nth-child(3)) tbody th { grid-column: 1 / -1; border-bottom: 0 }
  table:has(th:nth-child(3)) tbody th small { display: inline; margin-left: 7px }
  table:has(th:nth-child(3)) td, table:has(th:nth-child(3)) th { text-align: left }
  th, td { padding: 5px 3px }
}
@media (max-width: 370px) {
  body { padding: 0 10px }
  header h1 { font-size: 18px }
  nav button, summary { font-size: 13px }
  form { gap: 6px }
  input, select { font-size: 14px }
}`;
