import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CONTRACT_ERROR_CODES,
  SCHEMA_VERSIONS,
  computePackDigest,
  createRegistry,
  createStubAdapterCapabilities,
  extractTemplatePlaceholders,
  interpolateFacts,
  loadSchema,
  matchesModelCondition,
  requiredCapabilitiesForRule,
  validateRulePack,
  validateRulePacksForActivation,
} from '../src/contracts/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const PACKS_DIR = resolve(ROOT, 'packs');

const REQUIRED_PACKS = [
  'packs/universal/pack.json',
  'packs/stack/typescript-node/pack.json',
  'packs/stack/nextjs/pack.json',
  'packs/stack/expo/pack.json',
  'packs/stack/elixir/pack.json',
  'packs/stack/git/pack.json',
  'packs/stack/rust/pack.json',
  'packs/stack/flutter-strict/pack.json',
  'packs/stack/go/pack.json',
  'packs/stack/react/pack.json',
  'packs/stack/angular/pack.json',
  'packs/stack/vue/pack.json',
  'packs/stack/tailwind/pack.json',
  'packs/stack/convex/pack.json',
  'packs/stack/valdi/pack.json',
  'packs/stack/prisma/pack.json',
  'packs/stack/uv/pack.json',
  'packs/stack/pnpm/pack.json',
  'packs/stack/docker-compose/pack.json',
  'packs/stack/terraform/pack.json',
  'packs/stack/gradle/pack.json',
  'packs/stack/ruff/pack.json',
  'packs/stack/jetpack-compose/pack.json',
  'packs/stack/swiftui/pack.json',
  'packs/stack/flutter/pack.json',
  'packs/stack/django/pack.json',
  'packs/stack/rails/pack.json',
  'packs/stack/openapi/pack.json',
  'packs/stack/python-pytest/pack.json',
  'packs/stack/python-mypy/pack.json',
];

function loadJson(relPath) {
  return JSON.parse(readFileSync(resolve(ROOT, relPath), 'utf8'));
}

const catalogFiles = readdirSync(PACKS_DIR, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(ROOT, resolve(entry.parentPath, entry.name)).split(sep).join('/'))
  .sort();
const PACK_FILES = catalogFiles.filter((path) => path.endsWith('.json'));
const packs = PACK_FILES.map(loadJson);

function ruleMatchesRole(rule, role) {
  const r = rule.when?.role;
  if (!r) return true;
  return Array.isArray(r) ? r.includes(role) : r === role;
}

// The contracts can be tested before the runtime registry lands. This fixture
// only describes the catalog's dependencies and cannot simulate rule execution.
function createCatalogFixture() {
  const unavailable = () => assert.fail('Catalog fixture only supports validation');
  const integer = (min, max) => ({ type: 'integer', min, max });
  const result = ['tool_result'];
  const finish = ['finish'];
  const both = ['tool_result', 'finish'];
  const trigger = (name, events, params) => ({ name, events, params, supportsExpect: false, run: unavailable });
  const expectation = (name, events) => ({ name, events, supportsExpect: true, run: unavailable });

  return createRegistry({
    facts: ['facts', 'nearby', 'current', 'regressed', 'regressed_check', 'problems', 'file', 'parse_error', 'review_brief', 'framework_version', 'unchecked_files'],
    detectors: [
      trigger('always'),
      trigger('broad_traversal_blocked', ['tool_call']),
      trigger('path_not_found', result),
      trigger('edit_did_not_match', result),
      trigger('file_incomplete', result),
      trigger('output_over', result, { kb: integer(1, 10240), lines: integer(1, 100000) }),
      trigger('long_shell_output', result, { min_lines: integer(1, 100000), min_bytes: integer(1, 10485760) }),
      trigger('shell_rewrote_source', ['tool_call', 'tool_result']),
      trigger('single_call_streak', result, { min: integer(2, 50) }),
      trigger('tests_regressed_twice', result),
      trigger('diff_unclean', both),
      trigger('tests_passed_diff_unread', result, { min_lines: integer(1, 100000) }),
      trigger('calls_made', result, { min: integer(1, 1000) }),
      trigger('nothing_executed', result, { min: integer(1, 1000) }),
      trigger('blocking_findings_over', finish, { max: integer(1, 100) }),
      trigger('only_test_findings', finish),
      trigger('edits_unchecked', finish),
      trigger('defect_marked_advisory', finish),
      trigger('diff_not_reviewed', finish),
      trigger('framework_source', result, {
        framework: { type: 'enum', values: ['nextjs', 'expo'], required: true }, major: integer(1, 9999),
      }),
      trigger('ts_source_edited', both),
      trigger('node_esm_ts_import_error', result),
      trigger('elixir_source_edited', both),
      expectation('path_found', result),
      trigger('file_access_succeeded', result),
      expectation('edit_succeeded', result),
      expectation('file_parses', both),
      expectation('native_edit', result),
      expectation('batched_turn', ['tool_call', 'tool_result']),
      expectation('tests_green', both),
      expectation('diff_clean', both),
      expectation('diff_read', both),
      expectation('read_outside_diff', both),
      expectation('executed', both),
      expectation('findings_reassessed', finish),
      expectation('verdict_resubmitted', finish),
      expectation('findings_resolved', finish),
      expectation('ts_typecheck_passed_for_head', both),
      expectation('esm_import_fixed_cleanly', both),
      expectation('elixir_compile_or_test_passed_for_head', both),
    ],
    transforms: [
      {
        name: 'compact_output',
        targets: ['output'],
        params: { max_lines: integer(10, 10000), max_bytes: integer(512, 1048576) },
        apply: unavailable,
      },
      { name: 'store_and_reference', targets: ['output'], apply: unavailable },
    ],
  });
}

const registry = existsSync(new URL('../src/detectors/', import.meta.url))
  ? (await import('../src/detectors/index.mjs')).createDefaultRegistry()
  : createCatalogFixture();

describe('Bundled pack catalog schema, digest, and activation validation', () => {
  const schema = loadSchema('rulePack');
  const fullCaps = createStubAdapterCapabilities();

  // node --test --test-name-pattern='npm archive' test/pack-catalog.test.mjs
  it('includes the bundled rules in the npm archive', () => {
    const [archive] = JSON.parse(execSync('npm pack --dry-run --ignore-scripts --offline --json', {
      cwd: ROOT,
      encoding: 'utf8',
    }));
    const published = new Set(archive.files.map((file) => file.path));
    for (const path of PACK_FILES) assert.ok(published.has(path), path);
  });

  it('validates every bundled pack against schema/rule-pack.schema.json and validateRulePack()', () => {
    for (const required of REQUIRED_PACKS) {
      assert.ok(PACK_FILES.includes(required), 'Missing bundled pack ' + required);
    }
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

      // Check registry signatures and adapter capabilities.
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

  it('activates all bundled packs together without collisions and supports team disablement', () => {
    const combined = validateRulePacksForActivation(packs, { registry, capabilities: fullCaps });
    assert.equal(combined.ok, true, combined.errors.join('; '));
    const active = combined.activeRules.map(({ rule }) => rule.id);
    const off = packs.flatMap((pack) => pack.rules).map(({ id }) => id).filter((id) => !active.includes(id));
    assert.deepEqual(off, ['verify-after-edit', 'inspect-diff'], 'the only bundled rules that are off by default');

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
    const withTeam = validateRulePacksForActivation([...packs, { ...teamDisableReview, digest: teamDigest }], {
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

  // node --test --test-name-pattern='offload before compaction' test/pack-catalog.test.mjs
  it('activates offload before compaction and only requests compaction above its limits', () => {
    const combined = validateRulePacksForActivation(packs, { registry, capabilities: fullCaps });
    assert.ok(combined.ok, combined.errors.join('; '));
    const outputRules = combined.activeRules
      .map(({ rule }) => rule)
      .filter(({ when, do: action }) =>
        when.event === 'tool_result' && action.change && (!when.tool || when.tool.includes('bash')),
      );
    assert.deepEqual(
      outputRules.map(({ id, when, do: { change } }) => [id, when.detector, change.transform ?? change]),
      [
        ['offload-large-output', 'output_over', 'store_and_reference'],
        ['shell-output-compact', 'long_shell_output', 'compact_output'],
      ],
    );

    const [offload, compact] = outputRules;
    const { max_bytes, max_lines } = compact.do.change.params;
    assert.equal(compact.when.params.min_bytes, max_bytes + 1);
    assert.equal(compact.when.params.min_lines, max_lines + 1);
    assert.ok(compact.when.params.min_bytes < offload.when.params.kb * 1024);
    assert.ok(compact.when.params.min_lines < offload.when.params.lines);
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
        if (rule.if_ignored) {
          // Finish events may have none of the facts from the original tool result.
          // The engine keeps only those that the trigger detector supplied.
          const provided = registry.getDetector(rule.when.detector)?.providesFacts ?? [];
          const { missingFacts } = interpolateFacts(rule.if_ignored.refuse, {});
          assert.deepEqual(missingFacts.filter((fact) => !provided.includes(fact)), [], rule.id);
        }
      }
    }
  });
});

describe('Role gating for chat, build, and review', () => {
  // node --test --test-name-pattern='broad lookups' test/pack-catalog.test.mjs
  it('refuses broad lookups for every supported lookup tool across roles', () => {
    const universal = loadJson('packs/universal/pack.json');
    const guard = universal.rules.find((rule) => rule.id === 'block-root-traversal');
    assert.equal(guard.when.event, 'tool_call');
    assert.equal(guard.when.detector, 'broad_traversal_blocked');
    assert.ok(guard.do.refuse);
    for (const role of ['chat', 'build', 'review']) assert.ok(ruleMatchesRole(guard, role), role);
    for (const tool of ['find', 'ls', 'grep']) assert.ok(guard.when.tool.includes(tool), tool);
  });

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
          assert.equal(rule.limit?.per_session, 2);
        }
      }
    }
    assert.equal(reviewRules.length, 1);
    assert.equal(reviewRules[0].rule.id, 'fresh-self-review');
  });

  it('scopes offload-large-output to shell and search tools so explicit file reads stay intact', () => {
    const universal = loadJson('packs/universal/pack.json');
    const rule = universal.rules.find((r) => r.id === 'offload-large-output');
    assert.ok(rule, 'universal pack must contain offload-large-output');
    assert.deepEqual(rule.when.tool, ['bash', 'grep', 'find', 'ls']);
  });

  it('excludes muse-ember from use-edit-tools and disables the truncated write cooldown', () => {
    const universal = loadJson('packs/universal/pack.json');
    const useEdit = universal.rules.find((r) => r.id === 'use-edit-tools');
    assert.equal(matchesModelCondition(useEdit.when.model, 'openrouter-meta/meta/muse-ember-1.1'), false);
    const truncated = universal.rules.find((r) => r.id === 'recover-truncated-write');
    assert.equal(truncated.limit.cooldown_turns, 0);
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
    'anthropic/claude-fable-5-2',
    'amazon-bedrock/jp.anthropic.claude-opus-5-5',
    'openai/gpt-6.3-astra',
    'amazon-bedrock/us.openai.gpt-6.2-sol',
    'openrouter/openai/gpt-astra-latest',
    'google/gemini-4-argon',
    'google/gemini-4-carbon',
    'google/gemini-4-neon',
    'google/gemini-pro-latest',
    'openai/gpt-5-2025-08-07',
    'openai/gpt-5-pro',
    'openai/gpt-5-minimal',
    'openai/gpt-5.1-codex-mini',
    'openai/gpt-5.4-mini',
    'openai/gpt-6-sol',
    'openrouter/openai/gpt-6-luna-pro',
    'openai/o4-mini',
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
    'deepseek/deepseek-flash',
    'amazon-bedrock/jp.anthropic.claude-haiku-5-5',
    'google/gemini-4-hydrogen',
    'google/gemini-flash-latest',
    'amazon-bedrock/openai.gpt-oss-120b-1:0',
    'openai/gpt-5-mini',
    'openai/gpt-5-nano-2025-08-07',
    'openai/gpt-6-luna',
    'openai-codex/gpt-6-luna',
    'openrouter/openai/gpt-6-luna:batch',
    'vercel-ai-gateway/openai/gpt-6-luna-fast',
    'amazon-bedrock/us.openai.gpt-6-luna',
  ];

  const byId = new Map(packs.flatMap((pack) => pack.rules.map((rule) => [rule.id, rule])));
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

  it('excludes frontier/high-cost models from workhorse habit rules while keeping affordable models active', () => {
    for (const id of workhorseHabitRuleIds) {
      const rule = byId.get(id);
      assert.ok(rule, `Missing expected workhorse habit rule "${id}"`);
      // Trait-conditioned exclusions where a rule is known to regress or add drag on a behavioral archetype.
      const own = id === 'batch-calls'
        ? { exclude_traits: [{ directiveStyle: ['formal_algorithmic'] }, { buildTempo: ['sprinter'] }] }
        : id === 'trace-test-flaw'
          ? { exclude_traits: { directiveStyle: ['formal_algorithmic'] } }
          : id === 'use-edit-tools'
            ? { exclude_traits: { feedbackStance: 'skeptical', buildTempo: 'sprinter' } }
            : {};
      assert.deepEqual(rule.when.model, { exclude_group: 'frontier', ...own }, `Rule "${id}" must use the shared frontier group`);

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
    const allModelRuleIds = [
      'prefer-functional-js',
      'prefer-class-typescript',
      'prefer-functional-ui',
      'prefer-minimal-changes',
      'prefer-test-first',
      'prefer-defensive-boundaries',
      'environment-facts',
      'review-brief',
      'block-root-traversal',
      'git-history',
      'git-mixed-index',
      'git-unmerged',
      'git-stage-review',
      'git-clean-preview',
      'git-push-rejected',
      'edit-mismatch',
      'missing-path',
      'recover-truncated-write',
      'offload-large-output',
      'shell-output-compact',
      'green-checkpoint',
      'diff-hygiene',
      'escalate-advisory',
      'limit-root-search-time',
      'limit-test-time',
      'limit-command-time',
      'django-migration-conflict',
      'rails-pending-migration',
      'rails-irreversible',
      'flutter-async-context',
      'pnpm-workspace-root',
      'pnpm-frozen-install',
      'uv-lock-stale',
      'compose-stopped-service',
      'terraform-stale-plan',
      'terraform-state-lock',
      'prisma-failed-migration',
      'prisma-shadow-database',
      'expo-dependency-mismatch',
      'next-client-hook',
      'pytest-empty-selection',
      'mypy-untyped-import',
      'go-module-drift',
      'verify-after-edit',
      'nextjs-api-reference',
      'next-boundary',
      'next-client-server',
      'typescript-safety',
      'rust-error',
      'rust-lock-drift',
      'expo-api-reference',
      'expo-native-dependency',
      'ts-typecheck-before-finish',
      'ts-node-esm-import-extension',
      'elixir-compile-and-test-before-finish',
      'elixir-lock-mismatch',
      'elixir-test-path',
      'rust-check-before-finish',
      'flutter-check-before-finish',
      'go-check-before-finish',
      'go-generate',
      'go-generated-edit',
      'react-hooks',
      'angular-components',
      'vue-api',
      'tailwind-v3-entry',
      'tailwind-v4-entry',
      'tailwind-v4-compat',
      'tailwind-config-removed',
      'convex-docs',
      'valdi-api',
      'react-hook-order',
      'react-async-effect',
      'angular-import-scope',
      'vue-prop-mutation',
      'convex-arguments',
      'valdi-react-hook',
      'prisma-client',
      'prisma-output-edit',
      'python-env',
      'pnpm-choice',
      'docker-compose',
      'terraform-plan',
      'uv-lock-edit',
      'pnpm-manager-change',
      'compose-port-binding',
      'terraform-address',
      'gradle-wrapper',
      'gradle-wrapper-checksum',
      'ruff-write-mode',
      'ruff-package-export',
      'compose-api',
      'compose-state',
      'swift-ui',
      'swift-observed-object',
      'flutter-check',
      'flutter-generated',
      'django-schema',
      'django-removal',
      'rails-migration',
      'rails-removal',
      'rails-snapshot-edit',
      'openapi-binding-edit',
      'openapi-input-edit',
      'python-pytest-before-finish',
      'python-mypy-before-finish',
    ];

    assert.deepEqual(
      [...byId.keys()].sort(),
      [...workhorseHabitRuleIds, ...allModelRuleIds].sort(),
      'Each bundled rule must have an explicit model policy',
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
    assert.deepEqual(typecheck.when.tool, ['edit', 'write', 'bash']);
    assert.equal(typecheck.when.path, undefined);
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
    assert.deepEqual(compileAndTest.when.tool, ['edit', 'write', 'bash']);
    assert.equal(compileAndTest.when.path, undefined);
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
      re: /(?<![a-z0-9])(pg17|postgres(?:ql)?|pg_catalog|pg_class|pg_attribute|pg_regress|psql|initdb|sysver|system_time|for\s+system_time|temporal\s+table)(?![a-z0-9])/i,
    },
    {
      label: 'SQLite hint',
      re: /(?<![a-z0-9])(sqlite3?|libsqlite)(?![a-z0-9])/i,
    },
    {
      label: 'Benchmark / holdout / evaluation repo reference',
      re: /(?<![a-z0-9])(spec[\s_-]?gym|benchmark|holdout|grader|sindresorhus|honojs|ajv-validator|got|hono|ajv)(?![a-z0-9])/i,
    },
    {
      label: 'v0.1 spec harness or model-profile benchmark hint',
      re: /(?<![a-z0-9])(junior_protocol|modulator_complete_build|modulator_complete_review|candidate\.patch|req-\d+|deepseek-official-v2|deepseek-isoquant-v2|gpt-6-luna|lenient-reviewer|disposable\s+copies|mutant)(?![a-z0-9])/i,
    },
    {
      label: 'Hardcoded machine/user path or external repository URL',
      re: /(\/Users\/|\/home\/|\b[A-Z]:\\(?![nrt"'\\])|github\.com\/)/,
    },
  ];

  function findHints(path, raw) {
    const parts = [raw];
    if (path.endsWith('.json')) {
      JSON.parse(raw, (key, value) => {
        parts.push(key);
        if (typeof value === 'string') parts.push(value);
        return value;
      });
    }
    const text = parts.join('\n');
    const violations = [];
    for (const { label, re } of FORBIDDEN_PATTERNS) {
      const match = text.match(re);
      if (match) violations.push(label + ' (' + JSON.stringify(match[0]) + ')');
    }
    return violations;
  }

  // node --test --test-name-pattern='decoded JSON' test/pack-catalog.test.mjs
  it('detects hints in identifiers and decoded JSON without matching unrelated substrings', () => {
    for (const raw of ['"pg17_fixture"', '"sqlite_master"', '"postgre\\u0073ql"']) {
      assert.ok(findHints('pack.json', raw).length > 0, raw);
    }
    assert.deepEqual(findHints('pack.json', '"forgotten"'), []);
  });

  it('contains zero benchmark, scenario, PG17, SQLite, or eval-repo hint strings anywhere in packs/', () => {
    const violations = [];
    for (const rel of catalogFiles) {
      const text = readFileSync(resolve(ROOT, rel), 'utf8');
      for (const hint of findHints(rel, text)) violations.push(rel + ' matched forbidden ' + hint);
    }

    assert.deepEqual(violations, [], `Anti-contamination lint violations:\n- ${violations.join('\n- ')}`);
  });
});
