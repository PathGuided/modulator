import './clear-settings.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseYamlText, stringifyYaml } from '../src/config/yaml.mjs';

test('parseYamlText parses block and flow YAML, comments, BOM/CRLF, nested maps, and inline sequences', () => {
  const doc = `\uFEFF# Personal Modulator configuration\r
role: build\r
notices: false # quiet TUI\r
opinions:\r
  - minimal-changes\r
  - functional-js\r
disabled_rules:\r
- batch-calls\r
review_model: anthropic/claude-sonnet-4-6:low\r
witness_models: [self:low, "openai/gpt-5.4:medium"]\r
behavioral_profiles:\r
  - id: custom-ember\r
    pattern: ember-next\r
    traits:\r
      buildTempo: sprinter\r
      selfTestDiscipline: happy_path_prolific\r
`;
  const parsed = parseYamlText(doc);
  assert.deepEqual(parsed, {
    role: 'build',
    notices: false,
    opinions: ['minimal-changes', 'functional-js'],
    disabled_rules: ['batch-calls'],
    review_model: 'anthropic/claude-sonnet-4-6:low',
    witness_models: ['self:low', 'openai/gpt-5.4:medium'],
    behavioral_profiles: [
      {
        id: 'custom-ember',
        pattern: 'ember-next',
        traits: {
          buildTempo: 'sprinter',
          selfTestDiscipline: 'happy_path_prolific',
        },
      },
    ],
  });

  // Round-trip through stringifyYaml
  const emitted = stringifyYaml(parsed);
  assert.deepEqual(parseYamlText(emitted), parsed);
});

test('parseYamlText handles Windows paths, single/double quotes, empty collections, and JSON compatibility', () => {
  const win = parseYamlText([
    "behavioral_profiles: 'C:\\Users\\dev\\profiles''s.yaml'",
    'opinions: []',
    'budgets: { retries: { max_review_passes_per_session: 1 }, parent_task_limits: { max_spend_usd: 2.5 } }',
  ].join('\n'));
  assert.deepEqual(win, {
    behavioral_profiles: "C:\\Users\\dev\\profiles's.yaml",
    opinions: [],
    budgets: {
      retries: { max_review_passes_per_session: 1 },
      parent_task_limits: { max_spend_usd: 2.5 },
    },
  });
  assert.equal(parseYamlText('# comment only\n   \n'), null);
});

test('parseYamlText fails closed on tabs, duplicate keys, unclosed quotes, anchors, and empty text', () => {
  for (const bad of [
    '',
    '   ',
    'opinions:\n\t- minimal-changes\n',
    'role: chat\nrole: build\n',
    '{"review_shell": false, "review_shell": true}',
    '{"budgets": {"retries": {}, "retri\\u0065s": {}}}',
    'review_model: "unclosed\n',
    "review_model: 'unclosed\n",
    'role: &a build\nother: *a\n',
    'opinions: [a, ]\n  extra: 1\n',
  ]) {
    assert.throws(() => parseYamlText(bad), SyntaxError, JSON.stringify(bad));
  }
});
