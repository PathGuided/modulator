import './clear-settings.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { modelFamily } from '../src/config/model-family.mjs';
import {
  DEFAULT_WORKLOAD_THINKING_POLICIES,
  isFamilyPolicyEnabled,
  resolveFamilyPolicy,
  resolveWorkloadThinking,
} from '../src/config/family-policy.mjs';
import { extraCheckModel } from '../src/adapters/pi/spawn-review.mjs';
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
  assert.ok(Array.isArray(parsed.family_policy.workload_thinking));
  assert.ok(parsed.family_policy.workload_thinking.some((p) => p.workload === 'build' && p.rule === 'min=high'));
  assert.ok(parsed.family_policy.workload_thinking.some((p) => p.workload === 'review' && p.rule === 'min=low'));

  stdout = '';
  stderr = '';
  const textCode = await runCli(['explain', '--model', 'openrouter-tencent/tencent/hy4.1-flash'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(textCode, 0, stderr);
  assert.match(stdout, /Model family policy \(Hy\): build:min=high \(family:Hy\), review:min=low \(family:Hy\), second_look:min=low \(family:Hy\)/);

  stdout = '';
  stderr = '';
  const mistralCode = await runCli(['explain', '--model', 'openrouter-mistral-contributor/mistralai/mistral-5-nano'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(mistralCode, 0, stderr);
  assert.match(stdout, /Model family policy \(Mistral\): build:max=low \(family:Mistral\)/);

  stdout = '';
  stderr = '';
  const qwenCode = await runCli(['explain', '--model', 'qwen/qwen3-coder'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(qwenCode, 0, stderr);
  assert.match(stdout, /Model family policy \(Qwen\): none/);
});

test('resolveWorkloadThinking enforces default DeepSeek and Hy review floors while respecting explicit and env overrides', () => {
  assert.ok(DEFAULT_WORKLOAD_THINKING_POLICIES.length >= 2);

  // DeepSeek review/second_look lift from off -> low (PR #445: 12/12 at low vs 1/12 at none).
  const dsReviewOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'off', { env: {} });
  assert.equal(dsReviewOff.thinking, 'low');
  assert.equal(dsReviewOff.changed, true);
  assert.equal(dsReviewOff.source, 'family:DeepSeek');
  assert.equal(dsReviewOff.policyId, 'deepseek-review-min-low');

  // Already >= low stays untouched.
  const dsReviewHigh = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'high', { env: {} });
  assert.equal(dsReviewHigh.thinking, 'high');
  assert.equal(dsReviewHigh.changed, false);

  // Build workload on DeepSeek lifts from off -> low (M39 6-repo build curve), while high stays untouched and explicit :off wins.
  const dsBuildOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'build', 'off', { env: {} });
  assert.equal(dsBuildOff.thinking, 'low');
  assert.equal(dsBuildOff.changed, true);
  assert.equal(dsBuildOff.source, 'family:DeepSeek');
  assert.equal(dsBuildOff.policyId, 'deepseek-build-min-low');
  const dsBuildHigh = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'build', 'high', { env: {} });
  assert.equal(dsBuildHigh.thinking, 'high');
  assert.equal(dsBuildHigh.changed, false);
  const dsBuildExplicitOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'build', 'off', {
    env: {},
    explicitThinking: 'off',
  });
  assert.equal(dsBuildExplicitOff.thinking, 'off');
  assert.equal(dsBuildExplicitOff.source, 'explicit');

  // Hy build lifts from low/medium/off -> high (M36 6-repo build curve), while explicit :off wins.
  const hyBuildLow = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'low', { env: {} });
  assert.equal(hyBuildLow.thinking, 'high');
  assert.equal(hyBuildLow.changed, true);
  assert.equal(hyBuildLow.policyId, 'hy-build-min-high');
  const hyBuildExplicitOff = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'low', {
    env: {},
    explicitThinking: 'off',
  });
  assert.equal(hyBuildExplicitOff.thinking, 'off');
  assert.equal(hyBuildExplicitOff.source, 'explicit');

  // Mistral build caps high/medium -> low (M40 6-repo build curve), keeps minimal/low untouched, and explicit :high wins.
  const mistralBuildHigh = resolveWorkloadThinking('openrouter-mistral-contributor/mistralai/mistral-5-nano', 'build', 'high', { env: {} });
  assert.equal(mistralBuildHigh.thinking, 'low');
  assert.equal(mistralBuildHigh.changed, true);
  assert.equal(mistralBuildHigh.source, 'family:Mistral');
  assert.equal(mistralBuildHigh.policyId, 'mistral-build-max-low');
  const mistralBuildMinimal = resolveWorkloadThinking('openrouter-mistral-contributor/mistralai/mistral-5-nano', 'build', 'minimal', { env: {} });
  assert.equal(mistralBuildMinimal.thinking, 'minimal');
  assert.equal(mistralBuildMinimal.changed, false);
  const mistralBuildExplicitHigh = resolveWorkloadThinking('openrouter-mistral-contributor/mistralai/mistral-5-nano', 'build', 'high', {
    env: {},
    explicitThinking: 'high',
  });
  assert.equal(mistralBuildExplicitHigh.thinking, 'high');
  assert.equal(mistralBuildExplicitHigh.source, 'explicit');

  // Hy review/second_look lift from off -> low (PR #445: 11/12 at low vs 5/12 at none).
  const hySecondLookOff = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'second_look', 'off', { env: {} });
  assert.equal(hySecondLookOff.thinking, 'low');
  assert.equal(hySecondLookOff.changed, true);
  assert.equal(hySecondLookOff.policyId, 'hy-review-min-low');

  // Explicit :off suffix always wins over family floor.
  const explicitOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'off', {
    env: {},
    explicitThinking: 'off',
  });
  assert.equal(explicitOff.thinking, 'off');
  assert.equal(explicitOff.source, 'explicit');

  // Workload env override always wins over family defaults and global opt-out.
  const envRepair = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'repair', 'high', {
    env: { MODULATOR_FAMILY_POLICY: 'off', MODULATOR_REPAIR_THINKING: 'off' },
  });
  assert.equal(envRepair.thinking, 'off');
  assert.equal(envRepair.changed, true);
  assert.equal(envRepair.source, 'env:MODULATOR_REPAIR_THINKING');

  // Global opt-out disables automatic family workload thinking.
  const disabled = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'off', {
    env: { MODULATOR_FAMILY_POLICY: 'off' },
  });
  assert.equal(disabled.thinking, 'off');
  assert.equal(disabled.changed, false);
  assert.equal(disabled.source, 'disabled');

  // Missing currentThinking is not synthesized by min/max bounds (only by explicit target).
  const nullCurrent = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', null, { env: {} });
  assert.equal(nullCurrent.thinking, null);
  assert.equal(nullCurrent.changed, false);

  // Custom ceiling (max) and exact target policies behave as specified.
  const custom = [
    { id: 'hy-build-cap', families: ['Hy'], workloads: ['build'], max: 'low', summary: 'Cap Hy build', evidence: 'test' },
    { id: 'hy-repair-off', families: ['Hy'], workloads: ['repair'], target: 'off', summary: 'Hy repair off', evidence: 'test' },
  ];
  assert.equal(
    resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'high', { env: {}, registry: custom }).thinking,
    'low',
  );
  assert.equal(
    resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'off', { env: {}, registry: custom }).thinking,
    'off',
  );
  assert.equal(
    resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'repair', null, { env: {}, registry: custom }).thinking,
    'off',
  );
});

test('extraCheckModel applies workload reasoning policies without exceeding high cap', () => {
  assert.deepEqual(
    extraCheckModel('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'off', { workload: 'second_look', env: {} }),
    { model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', thinking: 'low' },
  );
  assert.deepEqual(
    extraCheckModel('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214:off', 'high', { workload: 'second_look', env: {} }),
    { model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', thinking: 'off' },
  );
  assert.deepEqual(
    extraCheckModel('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'max', { workload: 'second_look', env: {} }),
    { model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', thinking: 'high' },
  );
  assert.deepEqual(
    extraCheckModel('openrouter-tencent/tencent/hy4.1-flash', 'high', {
      workload: 'witness',
      env: { MODULATOR_WITNESS_THINKING: 'low' },
    }),
    { model: 'openrouter-tencent/tencent/hy4.1-flash', thinking: 'low' },
  );
});

test('resolveWorkloadThinking handles all supported workloads and unknown workloads safely', () => {
  const unknown = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'other', 'off', { env: {} });
  assert.equal(unknown.thinking, 'off');
  assert.equal(unknown.changed, false);
  assert.equal(unknown.source, 'inherited');

  const reviewEnv = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'off', {
    env: { PI_MODULATOR_REVIEW_THINKING: 'high' },
  });
  assert.equal(reviewEnv.thinking, 'high');
  assert.equal(reviewEnv.changed, true);
  assert.equal(reviewEnv.source, 'env:PI_MODULATOR_REVIEW_THINKING');

  const explainWithEnv = resolveFamilyPolicy('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', {
    env: { MODULATOR_REPAIR_THINKING: 'off' },
  });
  assert.ok(explainWithEnv.workload_thinking.some((p) => p.workload === 'repair' && p.rule === 'target=off' && p.source === 'env:MODULATOR_REPAIR_THINKING'));
  assert.ok(explainWithEnv.workload_thinking.some((p) => p.workload === 'review' && p.rule === 'min=low'));
});
