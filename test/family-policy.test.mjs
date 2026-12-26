import './clear-settings.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { modelFamily } from '../src/config/model-family.mjs';
import { isFamilyPolicyEnabled, resolveFamilyPolicy } from '../src/config/family-policy.mjs';
import { runCli } from '../src/cli/modulator.mjs';

const SAMPLE_REGISTRY = Object.freeze([
  {
    id: 'hy-review-walkthrough',
    families: ['Hy', 'DeepSeek'],
    setting: 'review_diff_walkthrough',
    value: true,
    envOverride: ['PI_MODULATOR_REVIEW_WALKTHROUGH', 'MODULATOR_REVIEW_WALKTHROUGH'],
    summary: 'Require a concise pre-verdict diff walkthrough before JSON verdict.',
    evidence: 'PR #438',
  },
  {
    id: 'meta-daubert-gate',
    families: ['Meta'],
    setting: 'witness_daubert_gate',
    value: true,
    envOverride: ['PI_MODULATOR_WITNESS_DAUBERT'],
    summary: 'Filter witness probes through a C0-blinded spec admissibility gate.',
    evidence: 'PR #426',
  },
]);

test('modelFamily classifies all four pinned OpenRouter routes and standard provider prefixes', () => {
  assert.equal(modelFamily('openrouter-meta/meta/muse-ember-1.1'), 'Meta');
  assert.equal(modelFamily('openrouter-tencent/tencent/hy4.1-flash'), 'Hy');
  assert.equal(modelFamily('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214'), 'DeepSeek');
  assert.equal(modelFamily('openrouter-mistral-contributor/mistralai/mistral-5-nano'), 'Mistral');
  assert.equal(modelFamily('anthropic/claude-opus-5-6'), 'Claude');
  assert.equal(modelFamily(''), null);
  assert.equal(modelFamily(null), null);
});

test('resolveFamilyPolicy activates matching family policies automatically and respects opt-outs and env overrides', () => {
  const hy = resolveFamilyPolicy('openrouter-tencent/tencent/hy4.1-flash', { env: {}, registry: SAMPLE_REGISTRY });
  assert.equal(hy.family, 'Hy');
  assert.equal(hy.enabled, true);
  assert.deepEqual(hy.settings, { review_diff_walkthrough: true });
  assert.equal(hy.active.length, 1);
  assert.equal(hy.active[0].source, 'family:Hy');

  // Non-matching family receives nothing from Hy/DeepSeek/Meta policies.
  const mistral = resolveFamilyPolicy('openrouter-mistral-contributor/mistralai/mistral-5-nano', { env: {}, registry: SAMPLE_REGISTRY });
  assert.equal(mistral.family, 'Mistral');
  assert.deepEqual(mistral.settings, {});
  assert.deepEqual(mistral.active, []);

  // Global opt-out turns off automatic family policies.
  assert.equal(isFamilyPolicyEnabled({ MODULATOR_FAMILY_POLICY: 'off' }), false);
  const off = resolveFamilyPolicy('openrouter-tencent/tencent/hy4.1-flash', {
    env: { MODULATOR_FAMILY_POLICY: 'off' },
    registry: SAMPLE_REGISTRY,
  });
  assert.equal(off.enabled, false);
  assert.deepEqual(off.settings, {});

  // Explicit per-feature env overrides take precedence over both family defaults and global opt-out.
  const forcedOff = resolveFamilyPolicy('openrouter-tencent/tencent/hy4.1-flash', {
    env: { PI_MODULATOR_REVIEW_WALKTHROUGH: '0' },
    registry: SAMPLE_REGISTRY,
  });
  assert.equal(forcedOff.settings.review_diff_walkthrough, false);
  assert.equal(forcedOff.active.length, 0);

  const forcedOn = resolveFamilyPolicy('openrouter-mistral-contributor/mistralai/mistral-5-nano', {
    env: { MODULATOR_FAMILY_POLICY: 'off', PI_MODULATOR_REVIEW_WALKTHROUGH: '1' },
    registry: SAMPLE_REGISTRY,
  });
  assert.equal(forcedOn.settings.review_diff_walkthrough, true);
  assert.equal(forcedOn.active[0].source, 'env:PI_MODULATOR_REVIEW_WALKTHROUGH');
});

test('modulator explain --model reports resolved family policy in JSON and text output', async () => {
  let stdout = '';
  let stderr = '';
  const code = await runCli(['explain', '--model', 'openrouter-tencent/tencent/hy4.1-flash', '--json'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(code, 0, stderr);
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.family_policy.family, 'Hy');
  assert.equal(parsed.family_policy.enabled, true);

  stdout = '';
  stderr = '';
  const textCode = await runCli(['explain', '--model', 'openrouter-tencent/tencent/hy4.1-flash'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(textCode, 0, stderr);
  assert.match(stdout, /Model family policy \(Hy\): none/);
});
