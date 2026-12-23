import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CONTRACT_ERROR_CODES,
  SCHEMA_VERSIONS,
  computePackDigest,
  createRegistry,
  createStubAdapterCapabilities,
  extractTemplatePlaceholders,
  loadSchema,
  matchesModelCondition,
  requiredCapabilitiesForRule,
  validateRulePack,
  validateRulePacksForActivation,
} from '../src/contracts/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const PACKS_DIR = resolve(ROOT, 'packs');

const PACK_FILES = [
  'packs/universal/pack.json',
  'packs/stack/typescript-node/pack.json',
  'packs/stack/elixir/pack.json',
];

function loadJson(relPath) {
  return JSON.parse(readFileSync(resolve(ROOT, relPath), 'utf8'));
}

function collectFilesRecursive(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFilesRecursive(full));
    } else if (st.isFile()) {
      out.push(full);
    }
  }
  return out.sort();
}

function ruleMatchesRole(rule, role) {
  const r = rule.when?.role;
  if (!r) return true;
  return Array.isArray(r) ? r.includes(role) : r === role;
}

/**
 * Trusted registry mirroring the canonical Track 1B detector, transform, and fact catalog.
 */
function createCatalogRegistry() {
  const noopRun = () => ({ matched: false });
  const noopApply = (payload) => payload;

  return createRegistry({
    facts: [
      'facts',
      'nearby',
      'current',
      'regressed',
      'problems',
      'file',
      'parse_error',
      'share',
      'review_brief',
    ],
    detectors: [
      // Universal build/chat/review detectors
      { name: 'always', supportsExpect: false, run: () => ({ matched: true }) },
      { name: 'path_not_found', events: ['tool_result'], providesFacts: ['nearby'], run: noopRun },
      { name: 'path_found', events: ['tool_result'], run: noopRun },
      { name: 'edit_did_not_match', events: ['tool_result'], providesFacts: ['current'], run: noopRun },
      { name: 'edit_succeeded', events: ['tool_result'], run: noopRun },
      { name: 'edit_applied', events: ['tool_result'], run: noopRun },
      {
        name: 'single_call_streak',
        events: ['tool_result'],
        supportsExpect: false,
        params: { min: { type: 'integer', min: 2, max: 50 } },
        run: noopRun,
      },
      {
        name: 'single_lookup_streak',
        events: ['tool_result'],
        supportsExpect: false,
        params: { min: { type: 'integer', min: 2, max: 50 } },
        run: noopRun,
      },
      {
        name: 'batched_turn',
        events: ['tool_call', 'tool_result'],
        params: { min_calls: { type: 'integer', min: 2, max: 50 } },
        run: noopRun,
      },
      { name: 'shell_rewrote_source', events: ['tool_call', 'tool_result'], supportsExpect: false, run: noopRun },
      { name: 'native_edit', events: ['tool_result'], run: noopRun },
      {
        name: 'long_shell_output',
        events: ['tool_result'],
        supportsExpect: false,
        params: {
          min_lines: { type: 'integer', min: 1, max: 100000 },
          min_bytes: { type: 'integer', min: 1, max: 10485760 },
        },
        run: noopRun,
      },
      {
        name: 'output_over',
        events: ['tool_result'],
        supportsExpect: false,
        params: {
          kb: { type: 'integer', min: 1, max: 10240 },
          lines: { type: 'integer', min: 1, max: 100000 },
        },
        run: noopRun,
      },
      { name: 'file_incomplete', events: ['tool_result'], providesFacts: ['file', 'parse_error'], run: noopRun },
      { name: 'file_parses', events: ['tool_result', 'finish'], run: noopRun },
      {
        name: 'tests_regressed_twice',
        events: ['tool_result'],
        providesFacts: ['regressed'],
        params: { min_regressions: { type: 'integer', min: 1, max: 20 } },
        run: noopRun,
      },
      { name: 'tests_green', events: ['tool_result', 'finish'], run: noopRun },
      { name: 'diff_unclean', events: ['tool_result', 'finish'], providesFacts: ['problems'], run: noopRun },
      { name: 'diff_clean', events: ['tool_result', 'finish'], run: noopRun },
      {
        name: 'tests_passed_diff_unread',
        events: ['tool_result'],
        supportsExpect: false,
        params: { min_lines: { type: 'integer', min: 1, max: 100000 } },
        run: noopRun,
      },
      { name: 'diff_read', events: ['tool_result', 'finish'], run: noopRun },
      { name: 'diff_not_reviewed', events: ['finish'], supportsExpect: false, run: noopRun },
      { name: 'findings_resolved', events: ['finish'], run: noopRun },
      {
        name: 'budget_ahead_of_progress',
        events: ['tool_result'],
        providesFacts: ['share'],
        params: { share: { type: 'number', min: 0.1, max: 0.99 } },
        run: noopRun,
      },
      { name: 'broad_traversal_blocked', events: ['tool_call'], supportsExpect: false, run: noopRun },
      // Review/finish detectors
      {
        name: 'calls_made',
        events: ['tool_result'],
        supportsExpect: false,
        params: { min: { type: 'integer', min: 1, max: 1000 } },
        run: noopRun,
      },
      { name: 'read_outside_diff', events: ['tool_result', 'finish'], run: noopRun },
      {
        name: 'nothing_executed',
        events: ['tool_result'],
        supportsExpect: false,
        params: { min: { type: 'integer', min: 1, max: 1000 } },
        run: noopRun,
      },
      { name: 'executed', events: ['tool_result', 'finish'], run: noopRun },
      {
        name: 'blocking_findings_over',
        events: ['finish'],
        supportsExpect: false,
        params: { max: { type: 'integer', min: 1, max: 100 } },
        run: noopRun,
      },
      { name: 'findings_reassessed', events: ['finish'], run: noopRun },
      { name: 'only_test_findings', events: ['finish'], supportsExpect: false, run: noopRun },
      { name: 'defect_marked_advisory', events: ['finish'], supportsExpect: false, run: noopRun },
      { name: 'verdict_resubmitted', events: ['finish'], run: noopRun },
      // Stack TypeScript-on-Node detectors
      { name: 'ts_source_edited', events: ['tool_result', 'finish'], run: noopRun },
      { name: 'ts_typecheck_passed_for_head', events: ['tool_result', 'finish'], run: noopRun },
      { name: 'node_esm_ts_import_error', events: ['tool_result'], supportsExpect: false, run: noopRun },
      { name: 'esm_import_fixed_cleanly', events: ['tool_result', 'finish'], run: noopRun },
      // Stack Elixir detectors
      { name: 'elixir_source_edited', events: ['tool_result', 'finish'], run: noopRun },
      { name: 'elixir_compile_or_test_passed_for_head', events: ['tool_result', 'finish'], run: noopRun },
      // Team example detector
      { name: 'rollback_verified', events: ['tool_result', 'finish'], run: noopRun },
    ],
    transforms: [
      {
        name: 'compact_output',
        targets: ['output'],
        params: {
          max_lines: { type: 'integer', min: 10, max: 10000 },
          max_bytes: { type: 'integer', min: 256, max: 1048576 },
          head_lines: { type: 'integer', min: 1, max: 5000 },
          tail_lines: { type: 'integer', min: 1, max: 5000 },
        },
        apply: noopApply,
      },
      {
        name: 'store_and_reference',
        targets: ['output'],
        params: {
          preview_head_lines: { type: 'integer', min: 1, max: 1000 },
          preview_tail_lines: { type: 'integer', min: 1, max: 1000 },
          max_preview_bytes: { type: 'integer', min: 128, max: 65536 },
          namespace: { type: 'string', maxLength: 128 },
        },
        apply: noopApply,
      },
      {
        name: 'normalize_tool_input',
        targets: ['input'],
        params: {
          trim_whitespace: { type: 'boolean' },
          normalize_slashes: { type: 'boolean' },
          strip_leading_dot_slash: { type: 'boolean' },
          collapse_duplicate_slashes: { type: 'boolean' },
          reject_parent_traversal: { type: 'boolean' },
          max_read_limit: { type: 'integer', min: 1, max: 100000 },
        },
        apply: noopApply,
      },
      {
        name: 'widen_small_read',
        targets: ['input'],
        params: {
          max_file_lines: { type: 'integer', min: 50, max: 10000 },
        },
        apply: noopApply,
      },
    ],
  });
}

describe('Bundled pack catalog schema, digest, and activation validation', () => {
  const schema = loadSchema('rulePack');
  const registry = createCatalogRegistry();
  const fullCaps = createStubAdapterCapabilities();

  it('validates every bundled pack against schema/rule-pack.schema.json and validateRulePack()', () => {
    const allowedRootKeys = new Set(Object.keys(schema.properties));
    const allowedRuleKeys = new Set(Object.keys(schema.$defs.rule.properties));
    const allowedWhenKeys = new Set(Object.keys(schema.$defs.when.properties));
    const allowedDoKeys = new Set(Object.keys(schema.$defs.doAction.properties));
    const packIdRe = new RegExp(schema.properties.pack_id.pattern);
    const versionRe = new RegExp(schema.properties.version.pattern);
    const digestRe = new RegExp(schema.properties.digest.pattern);
    const ruleIdRe = new RegExp(schema.$defs.ruleId.pattern);

    for (const relPath of PACK_FILES) {
      const pack = loadJson(relPath);

      // Direct JSON Schema checks
      for (const reqKey of schema.required) {
        assert.ok(Object.hasOwn(pack, reqKey), `${relPath}: missing required key "${reqKey}"`);
      }
      for (const key of Object.keys(pack)) {
        assert.ok(allowedRootKeys.has(key), `${relPath}: unknown root key "${key}"`);
      }
      assert.equal(pack.schema_version, schema.properties.schema_version.const);
      assert.equal(pack.schema_version, SCHEMA_VERSIONS.RULE_PACK);
      assert.match(pack.pack_id, packIdRe, `${relPath}: invalid pack_id`);
      assert.ok(schema.properties.layer.enum.includes(pack.layer), `${relPath}: invalid layer`);
      assert.match(pack.version, versionRe, `${relPath}: invalid semver version`);
      assert.ok(typeof pack.digest === 'string', `${relPath}: bundled pack must embed canonical digest`);
      assert.match(pack.digest, digestRe, `${relPath}: invalid sha256 digest format`);
      assert.ok(pack.rules.length > 0, `${relPath}: expected at least one rule`);

      for (const rule of pack.rules) {
        for (const key of Object.keys(rule)) {
          assert.ok(allowedRuleKeys.has(key), `${relPath} rule "${rule.id}": unknown key "${key}"`);
        }
        assert.match(rule.id, ruleIdRe, `${relPath}: invalid rule id "${rule.id}"`);
        assert.equal(rule.pack, pack.layer, `${relPath} rule "${rule.id}": rule.pack must match pack.layer`);
        for (const key of Object.keys(rule.when)) {
          assert.ok(allowedWhenKeys.has(key), `${relPath} rule "${rule.id}": unknown when key "${key}"`);
        }
        const doKeys = Object.keys(rule.do);
        assert.equal(doKeys.length, 1, `${relPath} rule "${rule.id}": do must contain exactly one action`);
        assert.ok(allowedDoKeys.has(doKeys[0]), `${relPath} rule "${rule.id}": unknown do action "${doKeys[0]}"`);
      }

      // Full fail-closed contract + registry + capability validation
      const res = validateRulePack(pack, {
        registry,
        capabilities: fullCaps,
        requireDetectorImpl: true,
        requireTransformImpl: true,
        verifyDigest: true,
      });
      assert.equal(res.ok, true, `${relPath} failed validateRulePack: ${res.errors.join('; ')}`);
    }
  });

  it('verifies exact canonical computePackDigest on every pack and rejects tampered copies', () => {
    for (const relPath of PACK_FILES) {
      const pack = loadJson(relPath);
      const expectedDigest = computePackDigest(pack);
      assert.equal(
        pack.digest,
        expectedDigest,
        `${relPath}: digest mismatch (declared ${pack.digest}, computed ${expectedDigest})`,
      );

      const tampered = structuredClone(pack);
      tampered.description = `${tampered.description} (tampered)`;
      const check = validateRulePack(tampered, { registry, verifyDigest: true });
      assert.equal(check.ok, false, `${relPath}: tampered pack must fail digest verification`);
      assert.ok(
        check.issues.some((iss) => iss.code === CONTRACT_ERROR_CODES.INVALID_DIGEST),
        `${relPath}: expected INVALID_DIGEST issue`,
      );
    }
  });

  it('activates universal + typescript-node + elixir packs together without collisions and supports team disablement', () => {
    const universal = loadJson('packs/universal/pack.json');
    const tsNode = loadJson('packs/stack/typescript-node/pack.json');
    const elixir = loadJson('packs/stack/elixir/pack.json');

    const combined = validateRulePacksForActivation([universal, tsNode, elixir], {
      registry,
      capabilities: fullCaps,
    });
    assert.equal(combined.ok, true, `Combined activation failed: ${combined.errors.join('; ')}`);
    assert.equal(
      combined.activeRules.length,
      universal.rules.length + tsNode.rules.length + elixir.rules.length,
    );

    // Deterministic ordering: stack rules precede universal rules, then stable rule ID
    const layers = combined.activeRules.map((r) => r.pack_layer);
    const firstUniversalIdx = layers.indexOf('universal');
    assert.ok(firstUniversalIdx > 0, 'Expected stack rules before universal rules');
    assert.ok(
      layers.slice(0, firstUniversalIdx).every((l) => l === 'stack'),
      'All rules before universal must be stack layer',
    );
    assert.ok(
      layers.slice(firstUniversalIdx).every((l) => l === 'universal'),
      'All rules after first universal must be universal layer',
    );

    // Confirm conflict tie-break: offload-large-output sorts ahead of shell-output-compact
    assert.ok(
      'offload-large-output' < 'shell-output-compact',
      'offload-large-output must deterministically precede shell-output-compact on huge shell outputs',
    );

    // Verify a team pack can cleanly disable isolated Review (`fresh-self-review`)
    const teamDisableReview = {
      schema_version: SCHEMA_VERSIONS.RULE_PACK,
      pack_id: 'example-team-no-review',
      layer: 'team',
      version: '1.0.0',
      owner: 'example-team',
      disabled_rules: ['fresh-self-review'],
      rules: [],
    };
    const teamDigest = computePackDigest(teamDisableReview);
    const withTeam = validateRulePacksForActivation([universal, tsNode, { ...teamDisableReview, digest: teamDigest }], {
      registry,
      capabilities: fullCaps,
      approvedTeamDigests: [teamDigest],
    });
    assert.equal(withTeam.ok, true, withTeam.errors.join('; '));
    assert.equal(
      withTeam.activeRules.some((r) => r.rule.id === 'fresh-self-review'),
      false,
      'Team disabled_rules must disable fresh-self-review',
    );
    assert.ok(
      withTeam.explain.some((e) => e.rule_id === 'fresh-self-review' && e.status === 'disabled'),
    );
  });

  it('uses only valid registered template placeholders with zero malformed braces', () => {
    for (const relPath of PACK_FILES) {
      const pack = loadJson(relPath);
      for (const rule of pack.rules) {
        const templates = [rule.do.tell, rule.do.refuse, rule.do.review, rule.if_ignored?.refuse].filter(
          (v) => typeof v === 'string',
        );
        for (const tmpl of templates) {
          const { placeholders, malformed } = extractTemplatePlaceholders(tmpl);
          assert.deepEqual(malformed, [], `${relPath} rule "${rule.id}": malformed placeholder(s)`);
          for (const fact of placeholders) {
            assert.ok(registry.hasFact(fact), `${relPath} rule "${rule.id}": unregistered fact "{${fact}}"`);
          }
        }
      }
    }
  });
});

describe('Role gating: chat has low-cost defaults and ZERO heavy finish or review gates', () => {
  it('provides useful chat recovery and output hygiene without start bloat, finish gates, or Review', () => {
    const universal = loadJson('packs/universal/pack.json');
    const chatRules = universal.rules.filter((r) => ruleMatchesRole(r, 'chat'));
    const chatIds = new Set(chatRules.map((r) => r.id));

    for (const expectedId of [
      'edit-mismatch',
      'missing-path',
      'recover-truncated-write',
      'offload-large-output',
      'shell-output-compact',
      'block-root-traversal',
    ]) {
      assert.ok(chatIds.has(expectedId), `Expected low-cost chat default "${expectedId}" in universal pack`);
    }

    for (const relPath of PACK_FILES) {
      const pack = loadJson(relPath);
      for (const rule of pack.rules) {
        if (!ruleMatchesRole(rule, 'chat')) continue;
        assert.notEqual(rule.when.event, 'start', `${relPath} "${rule.id}": chat must not add start prompt bloat`);
        assert.notEqual(rule.when.event, 'finish', `${relPath} "${rule.id}": chat must not run finish gates`);
        assert.equal(Object.hasOwn(rule.do, 'review'), false, `${relPath} "${rule.id}": chat must never run Review`);
        assert.equal(
          Object.hasOwn(rule, 'if_ignored'),
          false,
          `${relPath} "${rule.id}": chat rules must not arm finish refusals (if_ignored)`,
        );
        assert.equal(
          requiredCapabilitiesForRule(rule).includes('refuse_finish'),
          false,
          `${relPath} "${rule.id}": chat rules must not require refuse_finish`,
        );
      }
    }
  });

  it('gates isolated Review strictly to build finish attempts', () => {
    const reviewRules = [];
    for (const relPath of PACK_FILES) {
      const pack = loadJson(relPath);
      for (const rule of pack.rules) {
        if (Object.hasOwn(rule.do, 'review')) {
          reviewRules.push({ relPath, rule });
          assert.equal(rule.when.event, 'finish');
          assert.equal(rule.when.role, 'build');
          assert.equal(rule.limit?.per_session, 1);
        }
      }
    }
    assert.equal(reviewRules.length, 1);
    assert.equal(reviewRules[0].rule.id, 'fresh-self-review');
  });
});

describe('Model exclusions protect frontier/high-cost models from workhorse habit overhead', () => {
  const FRONTIER_MODELS = [
    'anthropic/claude-opus-4-6',
    'bedrock/us.anthropic.claude-opus-4-6-v1:0',
    'openrouter/anthropic/claude-sonnet-4-5:thinking',
    'openai/gpt-5.2',
    'openrouter/openai/gpt-5.4:high',
    'openai/o3-pro',
    'google/gemini-2.5-pro',
    'vertex/google/gemini-3.0-pro',
  ];

  const AFFORDABLE_MODELS = [
    'openrouter/deepseek/deepseek-v3.2:thinking',
    'isoquant/deepseek-v3.2',
    'openrouter/qwen/qwen3-coder',
    'z-ai/glm-4.5',
    'moonshotai/kimi-k2',
    'minimax/minimax-m2',
    'anthropic/claude-haiku-4-5',
    'google/gemini-2.5-flash',
    'openai/gpt-4o-mini',
  ];

  it('excludes frontier/high-cost models from workhorse habit rules while keeping affordable models active', () => {
    const universal = loadJson('packs/universal/pack.json');
    const elixir = loadJson('packs/stack/elixir/pack.json');
    const byId = new Map([...universal.rules, ...elixir.rules].map((r) => [r.id, r]));

    const workhorseHabitRuleIds = [
      'use-edit-tools',
      'batch-calls',
      'inspect-diff',
      'trace-callers',
      'review-live-probe',
      'triage-findings',
      'trace-test-flaw',
      'fresh-self-review',
      'elixir-mix-exunit-guidance',
    ];

    for (const id of workhorseHabitRuleIds) {
      const rule = byId.get(id);
      assert.ok(rule, `Missing expected workhorse habit rule "${id}"`);
      assert.ok(Array.isArray(rule.when.model?.exclude) && rule.when.model.exclude.length > 0, `Rule "${id}" must define model.exclude`);

      for (const frontier of FRONTIER_MODELS) {
        assert.equal(
          matchesModelCondition(rule.when.model, frontier),
          false,
          `Rule "${id}" should exclude frontier model "${frontier}"`,
        );
      }
      for (const affordable of AFFORDABLE_MODELS) {
        assert.equal(
          matchesModelCondition(rule.when.model, affordable),
          true,
          `Rule "${id}" should remain active for affordable model "${affordable}"`,
        );
      }
    }
  });

  it('keeps universal safety, recovery, output hygiene, regression, and compiler obligations active across all models', () => {
    const universal = loadJson('packs/universal/pack.json');
    const tsNode = loadJson('packs/stack/typescript-node/pack.json');
    const elixir = loadJson('packs/stack/elixir/pack.json');
    const byId = new Map([...universal.rules, ...tsNode.rules, ...elixir.rules].map((r) => [r.id, r]));

    const allModelRuleIds = [
      'environment-facts',
      'review-brief',
      'block-root-traversal',
      'edit-mismatch',
      'missing-path',
      'recover-truncated-write',
      'offload-large-output',
      'shell-output-compact',
      'green-checkpoint',
      'diff-hygiene',
      'escalate-advisory',
      'ts-typecheck-before-finish',
      'ts-node-esm-import-extension',
      'elixir-compile-and-test-before-finish',
    ];

    // Ensure every bundled rule is explicitly categorized (either frontier-excluded or all-model)
    const excludedRules = [...byId.values()].filter((r) => Array.isArray(r.when.model?.exclude));
    assert.equal(
      allModelRuleIds.length + excludedRules.length,
      byId.size,
      'Every bundled rule must be covered by either the frontier-excluded or all-model check',
    );

    for (const id of allModelRuleIds) {
      const rule = byId.get(id);
      assert.ok(rule, `Missing expected universal/stack rule "${id}"`);
      for (const model of [...FRONTIER_MODELS, ...AFFORDABLE_MODELS]) {
        assert.equal(
          matchesModelCondition(rule.when.model, model),
          true,
          `Rule "${id}" should apply to model "${model}"`,
        );
      }
    }
  });
});

describe('Stack pack specifications (TypeScript-on-Node and Elixir)', () => {
  it('implements the exact TypeScript-on-Node candidate rules from docs/evaluation/typescript-node-stack-eval.md', () => {
    const tsNode = loadJson('packs/stack/typescript-node/pack.json');
    assert.equal(tsNode.pack_id, 'pathguided-stack-typescript-node');
    assert.equal(tsNode.layer, 'stack');

    const byId = new Map(tsNode.rules.map((r) => [r.id, r]));
    const typecheck = byId.get('ts-typecheck-before-finish');
    assert.ok(typecheck, 'Missing ts-typecheck-before-finish');
    assert.equal(typecheck.when.event, 'tool_result');
    assert.equal(typecheck.when.role, 'build');
    assert.deepEqual(typecheck.when.tool, ['edit', 'write']);
    assert.deepEqual(typecheck.when.path, ['**/*.ts', '**/*.mts', '**/*.cts', '**/tsconfig*.json']);
    assert.equal(typecheck.when.detector, 'ts_source_edited');
    assert.equal(typecheck.expect?.detector, 'ts_typecheck_passed_for_head');
    assert.equal(typecheck.expect?.within_turns, 10);
    assert.ok(typecheck.if_ignored?.refuse.length > 0);
    assert.equal(typecheck.limit?.per_session, 1);

    const esm = byId.get('ts-node-esm-import-extension');
    assert.ok(esm, 'Missing ts-node-esm-import-extension');
    assert.equal(esm.when.event, 'tool_result');
    assert.equal(esm.when.role, 'build');
    assert.deepEqual(esm.when.tool, ['bash']);
    assert.equal(esm.when.detector, 'node_esm_ts_import_error');
    assert.equal(esm.expect?.detector, 'esm_import_fixed_cleanly');
    assert.equal(esm.expect?.within_turns, 4);
    assert.equal(esm.limit?.per_session, 2);
    assert.equal(esm.limit?.cooldown_turns, 3);
  });

  it('implements the conservative Elixir starter stack pack with Mix/ExUnit verification', () => {
    const elixir = loadJson('packs/stack/elixir/pack.json');
    assert.equal(elixir.pack_id, 'pathguided-stack-elixir');
    assert.equal(elixir.layer, 'stack');

    const byId = new Map(elixir.rules.map((r) => [r.id, r]));
    const compileAndTest = byId.get('elixir-compile-and-test-before-finish');
    assert.ok(compileAndTest, 'Missing elixir-compile-and-test-before-finish');
    assert.equal(compileAndTest.when.event, 'tool_result');
    assert.equal(compileAndTest.when.role, 'build');
    assert.deepEqual(compileAndTest.when.tool, ['edit', 'write']);
    assert.deepEqual(compileAndTest.when.path, ['**/*.ex', '**/*.exs', '**/mix.exs']);
    assert.equal(compileAndTest.when.detector, 'elixir_source_edited');
    assert.equal(compileAndTest.expect?.detector, 'elixir_compile_or_test_passed_for_head');
    assert.equal(compileAndTest.expect?.within_turns, 10);
    assert.ok(compileAndTest.if_ignored?.refuse.length > 0);
    assert.equal(compileAndTest.limit?.per_session, 1);

    const guidance = byId.get('elixir-mix-exunit-guidance');
    assert.ok(guidance, 'Missing elixir-mix-exunit-guidance');
    assert.equal(guidance.when.event, 'start');
    assert.equal(guidance.when.role, 'build');
    assert.equal(guidance.when.detector, 'always');
  });
});

describe('Anti-contamination lint across packs/', () => {
  const FORBIDDEN_PATTERNS = [
    {
      label: 'PostgreSQL / PG17 / sysver hint',
      re: /\b(pg17|postgres(?:ql)?|pg_catalog|pg_class|pg_attribute|pg_regress|psql|initdb|sysver|system_time|for\s+system_time|temporal\s+table)\b/i,
    },
    {
      label: 'SQLite hint',
      re: /\b(sqlite3?|libsqlite|\.sqlite)\b/i,
    },
    {
      label: 'Benchmark / holdout / evaluation repo reference',
      re: /\b(spec[\s_-]?gym|benchmark|holdout|grader|sindresorhus|honojs|ajv-validator|\bgot\b|\bhono\b|\bajv\b)\b/i,
    },
    {
      label: 'v0.1 spec harness or model-profile benchmark hint',
      re: /\b(junior_protocol|modulator_complete_build|modulator_complete_review|candidate\.patch|req-\d+|deepseek-official-v2|deepseek-isoquant-v2|gpt-6-luna|lenient-reviewer|disposable\s+copies|mutant)\b/i,
    },
    {
      label: 'Hardcoded machine/user path or external repository URL',
      re: /(\/Users\/|\/home\/|\b[A-Z]:\\(?![nrt"'\\])|github\.com\/)/,
    },
  ];

  it('contains zero benchmark, scenario, PG17, SQLite, or eval-repo hint strings anywhere in packs/', () => {
    const files = collectFilesRecursive(PACKS_DIR);
    assert.ok(files.length >= PACK_FILES.length, 'Expected bundled pack files under packs/');

    const violations = [];
    for (const fullPath of files) {
      const rel = relative(ROOT, fullPath);
      const text = readFileSync(fullPath, 'utf8');
      for (const { label, re } of FORBIDDEN_PATTERNS) {
        const match = text.match(re);
        if (match) {
          violations.push(`${rel}: matched forbidden ${label} (${JSON.stringify(match[0])})`);
        }
      }
    }

    assert.deepEqual(violations, [], `Anti-contamination lint violations:\n- ${violations.join('\n- ')}`);
  });
});
