import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { studies } from './registry.mjs';
import { renderStatusMarkdown, shortModelName, summarizeStatus } from './status.mjs';

test('shortModelName normalizes pinned OpenRouter and canonical model identifiers', () => {
  assert.equal(shortModelName('meta/muse-ember-1.1'), 'Ember 1.1');
  assert.equal(shortModelName('openrouter-meta/meta/muse-ember-1.1'), 'Ember 1.1');
  assert.equal(shortModelName('tencent/hy4.1-flash'), 'HY4.1 Flash');
  assert.equal(shortModelName('deepseek/deepseek-v4.1-flash-1214'), 'DeepSeek V4.1');
  assert.equal(shortModelName('mistralai/mistral-5-nano'), 'Mistral 5 Nano');
  assert.equal(shortModelName('vendor/custom-model'), 'custom-model');
});

test('summarizeStatus buckets interventions, applies same-idea follows superseding, and deducts retainedUsd', () => {
  const fixture = [
    {
      key: 'alpha/pilot',
      title: '# Alpha pilot',
      status: 'per model',
      plan: { id: 'pilot', stage: 'build', design: 'prospective', models: ['meta/muse-ember-1.1'], hypothesis: 'h', decision: 'd' },
      result: {
        date: '2026-12-24',
        finding: 'Pilot advanced on Ember.',
        next: 'Replicate.',
        byModel: { 'meta/muse-ember-1.1': { decision: 'advance', finding: 'Pilot advanced.', next: 'Replicate.' } },
      },
      rows: [{ model: 'meta/muse-ember-1.1', arm: 'test', usd: 0.25 }],
      models: [{ model: 'meta/muse-ember-1.1', controlPasses: 4, passes: 8, pairs: 10 }],
    },
    {
      key: 'alpha/repeat',
      title: '# Alpha pilot',
      status: 'per model',
      plan: { id: 'repeat', stage: 'build', design: 'prospective', follows: 'alpha/pilot', models: ['meta/muse-ember-1.1'], hypothesis: 'h', decision: 'd' },
      result: {
        date: '2026-12-25',
        finding: 'Replication held on fresh tasks.',
        next: 'Keep held.',
        byModel: { 'meta/muse-ember-1.1': { decision: 'hold', finding: 'Replication held.', next: 'Keep held.' } },
      },
      rows: [{ model: 'meta/muse-ember-1.1', arm: 'test', usd: 0.30 }],
      models: [{ model: 'meta/muse-ember-1.1', controlPasses: 7, passes: 7, pairs: 10 }],
    },
    {
      key: 'beta/interrupted',
      title: '# Beta retry',
      status: 'incomplete',
      plan: { id: 'interrupted', stage: 'build', design: 'prospective', models: ['tencent/hy4.1-flash'], hypothesis: 'h', decision: 'd' },
      result: { date: '2026-12-25', decision: 'incomplete', knownUsd: 0.40, retainedUsd: 0.25, finding: 'Host sleep.', next: 'Retry.' },
      rows: [],
      models: [],
    },
    {
      key: 'beta/uninterrupted',
      title: '# Beta retry',
      status: 'per model',
      plan: { id: 'uninterrupted', stage: 'build', design: 'retrospective', interruption: { study: 'interrupted' }, models: ['tencent/hy4.1-flash'], hypothesis: 'h', decision: 'd' },
      result: {
        date: '2026-12-26',
        finding: 'See per-model findings for beta.',
        next: 'Advance.',
        byModel: { 'tencent/hy4.1-flash': { decision: 'advance', finding: 'Flash improved +3.', next: 'Ship.' } },
      },
      rows: [{ model: 'tencent/hy4.1-flash', arm: 'test', usd: 0.50 }],
      models: [{ model: 'tencent/hy4.1-flash', controlPasses: 5, passes: 8, pairs: 10 }],
    },
    {
      key: 'gamma/dead-end',
      title: '# Gamma idea',
      status: 'retire',
      plan: { id: 'dead-end', stage: 'decision', design: 'prospective', models: ['meta/muse-ember-1.1'], hypothesis: 'h', decision: 'd' },
      result: { date: '2026-12-25', decision: 'retire', finding: 'No gain over control.', next: 'Stop.' },
      rows: [{ model: 'meta/muse-ember-1.1', arm: 'test', usd: 0.05 }],
      models: [{ model: 'meta/muse-ember-1.1', controlPasses: 6, passes: 5, pairs: 10 }],
    },
    {
      key: 'delta',
      title: '# Delta proposal',
      status: 'no trials',
    },
  ];

  const summary = summarizeStatus(fixture);
  assert.equal(summary.totalInterventions, 4);
  assert.equal(summary.totalTrials, 5);
  assert.equal(summary.standingCounts.advancing, 1);
  assert.equal(summary.standingCounts.held, 1);
  assert.equal(summary.standingCounts.retired, 1);
  assert.equal(summary.standingCounts.proposed, 1);

  // Spend: alpha (0.25 + 0.30) + beta (0.40 + 0.50 - 0.25) + gamma (0.05) = 1.25
  assert.ok(Math.abs(summary.totalUsd - 1.25) < 1e-9, `expected 1.25, got ${summary.totalUsd}`);

  const alpha = summary.interventions.find(i => i.id === 'alpha');
  assert.equal(alpha.standing, 'held', 'same-idea replication should supersede earlier pilot advance');
  assert.equal(alpha.advanceTrials, 1);
  assert.equal(alpha.holdTrials, 1);

  const beta = summary.interventions.find(i => i.id === 'beta');
  assert.equal(beta.standing, 'advancing');
  assert.match(beta.summary, /HY4\.1 Flash: Flash improved \+3\./, 'generic finding should fall back to per-model takeaway');

  const md = renderStatusMarkdown(summary);
  assert.match(md, /# Research Status Index/);
  assert.match(md, /## Advancing \/ Showing Promise \(1\)/);
  assert.match(md, /## Held \/ Mixed \/ Needs Follow-Up \(1\)/);
  assert.match(md, /## Retired \/ Negative Results \(1\)/);
  assert.match(md, /\[beta\]\(interventions\/beta\/README\.md\)/);
  assert.match(md, /\$1\.25/);
});

// node --test --test-name-pattern='current standing' research/trials/status.test.mjs
test('current standing survives a pending repeat and reflects a later retirement', () => {
  const plan = { stage: 'build', models: ['a'] };
  const pilot = { key: 'idea/pilot', plan, result: { decision: 'advance' } };
  const repeat = { key: 'idea/repeat', plan: { ...plan, follows: pilot.key } };
  const standing = entries => summarizeStatus(entries).interventions[0].standing;

  assert.equal(standing([pilot, repeat]), 'advancing');
  const retired = { ...repeat, result: { decision: 'retire' } };
  assert.equal(standing([pilot, retired]), 'retired');
  assert.equal(standing([{ ...pilot, result: { decision: 'hold' } }, retired]), 'retired');

  const stopped = { ...repeat, result: { decision: 'incomplete', knownUsd: 0.10 } };
  assert.equal(standing([pilot, stopped]), 'advancing');
  const retained = { key: 'idea/retained', plan: { ...plan, interruption: { study: 'repeat' } },
    result: { decision: 'retire' } };
  assert.equal(standing([pilot, stopped, retained]), 'retired');
});

// node --test --test-name-pattern='replication scores' research/trials/status.test.mjs
test('replication scores retain historical pairs and count only new charges across replays', () => {
  const selected = new Set(['ruff-write-mode/ruff-independent', 'named-entry/package',
    'named-entry/ember', 'named-entry/flash', 'inventory-deferral/scope',
    'inventory-deferral/revisions', 'inventory-deferral/change']);
  const summary = summarizeStatus([...studies()].filter(entry => selected.has(entry.key)));
  const replication = summary.recentTrials.find(t => t.key === 'ruff-write-mode/ruff-independent');
  assert.deepEqual(replication.verdicts.map(v => [v.before, v.after, v.pairs]), [[39, 39, 40], [39, 39, 40]]);
  assert.ok(Math.abs(replication.usd - 0.168534596) < 1e-10);
  const spend = id => summary.interventions.find(i => i.id === id).totalUsd;
  // Known totals from the two intervention reports include reused calls once.
  assert.ok(Math.abs(spend('named-entry') - 0.0061256515) < 1e-10);
  assert.ok(Math.abs(spend('inventory-deferral') - 0.0195423709) < 1e-10);
  assert.ok(Math.abs(summary.totalUsd - 0.1942026184) < 1e-10);
  assert.equal(summary.unknownCharges, 1);
});

test('scored trials include unscored run costs and report missing charges separately', () => {
  const trial = [...studies()].find(entry => entry.key === 'factorial-grids/validator-repair-cheaper-models');
  const summary = summarizeStatus([trial]);
  // The 60 marks cost $2.4604. Twelve excluded runs cost another $0.27.
  assert.equal(summary.totalUsd, 2.7304);
  assert.equal(summary.unknownCharges, 6);
});

test('registry --status renders cleanly from the live intervention catalog', () => {
  const entries = [...studies()];
  const summary = summarizeStatus(entries);
  assert.ok(summary.totalInterventions >= 50);
  assert.ok(summary.totalTrials >= 100);
  const md = renderStatusMarkdown(summary);
  assert.match(md, /## How to read this index/);
  assert.match(md, /## Most Recent Trials/);

  const cli = fileURLToPath(new URL('./registry.mjs', import.meta.url));
  const jsonOut = JSON.parse(execFileSync(process.execPath, [cli, '--status', '--json'], { encoding: 'utf8' }));
  assert.equal(jsonOut.totalInterventions, summary.totalInterventions);
  assert.equal(jsonOut.totalTrials, summary.totalTrials);
});
