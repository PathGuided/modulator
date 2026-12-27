// Tests for multi-adapter package subpath exports and `--adapter pi|dsh|opencode` CLI support.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  SCHEMA_VERSIONS,
  computePackDigest,
} from '../src/contracts/index.mjs';
import * as dshIndexModule from '../src/adapters/dsh/index.mjs';
import * as dshPluginModule from '../src/adapters/dsh/plugin.mjs';
import * as opencodeIndexModule from '../src/adapters/opencode/index.mjs';
import * as opencodePluginModule from '../src/adapters/opencode/plugin.mjs';
import { buildPiAdapterCapabilities } from '../src/adapters/pi/index.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI_PATH = join(REPO_ROOT, 'src', 'cli', 'modulator.mjs');
const UNIVERSAL_PACK = JSON.parse(
  readFileSync(join(REPO_ROOT, 'packs', 'universal', 'pack.json'), 'utf8'),
);

const ON_BY_DEFAULT = UNIVERSAL_PACK.rules.filter((rule) => rule.enabled !== false).length;

const OPENCODE_INCOMPATIBLE_UNIVERSAL_RULES = [
  'diff-hygiene',
  'escalate-advisory',
  'fresh-self-review',
  'green-checkpoint',
  'offload-large-output',
  'shell-output-compact',
  'trace-test-flaw',
  'triage-findings',
].sort();

function runCliProcess(args, { cwd = REPO_ROOT, env = {} } = {}) {
  const res = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      // An empty harness variable replaces the shared one, so remove the caller's variables instead of blanking them.
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(\w+_)?MODULATOR_/i.test(name))),
      MODULATOR_USER_CONFIG: '', // Not the developer's own.
      ...env,
    },
  });
  return {
    code: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

function makeTempWorkspace(prefix = 'pi-modulator-cli-adapters-') {
  const outer = mkdtempSync(join(tmpdir(), prefix));
  const repo = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  mkdirSync(repo, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  return {
    outer,
    repo,
    stateDir,
    cleanup() {
      rmSync(outer, { recursive: true, force: true });
    },
  };
}

function writeRepoConfig(repoPath, config) {
  const modDir = join(repoPath, '.modulator');
  mkdirSync(modDir, { recursive: true });
  writeFileSync(
    join(modDir, 'config.json'),
    `${JSON.stringify({ schema_version: 'pathguided-modulator-config/v2', ...config }, null, 2)}\n`,
  );
}

function makeSignedTeamPack(packId, rules, extra = {}) {
  const pack = {
    schema_version: SCHEMA_VERSIONS.RULE_PACK,
    pack_id: packId,
    layer: 'team',
    version: '0.1.0',
    owner: 'team',
    description: 'Adapter capability validation fixture.',
    rules,
    ...extra,
  };
  pack.digest = computePackDigest(pack);
  return pack;
}

test('package.json exports all four dsh and opencode adapter subpaths cleanly', async () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));

  // Preserve package metadata, primary `modulator` CLI + `pi-modulator` alias, and exports
  assert.equal(pkg.name, '@pathguided/modulator');
  assert.equal(pkg.license, 'Apache-2.0');
  assert.equal(pkg.bin.modulator, './src/cli/modulator.mjs');
  assert.equal(pkg.bin['pi-modulator'], './src/cli/modulator.mjs');
  assert.deepEqual(pkg.pi, {
    extensions: ['./extensions/modulator.ts'],
    skills: ['./skills'],
  });
  assert.ok(Array.isArray(pkg.files) && pkg.files.includes('src') && pkg.files.includes('extensions'));
  assert.equal(pkg.exports['.'], './extensions/modulator.ts');
  assert.equal(pkg.exports['./adapters/pi'], './src/adapters/pi/index.mjs');
  assert.equal(pkg.exports['./cli'], './src/cli/modulator.mjs');

  // Verify the four new subpath export declarations
  assert.equal(pkg.exports['./adapters/dsh'], './src/adapters/dsh/index.mjs');
  assert.equal(pkg.exports['./adapters/dsh/plugin'], './src/adapters/dsh/plugin.mjs');
  assert.equal(pkg.exports['./adapters/opencode'], './src/adapters/opencode/index.mjs');
  assert.equal(pkg.exports['./adapters/opencode/plugin'], './src/adapters/opencode/plugin.mjs');

  // Verify all four subpath imports resolve cleanly through Node package exports
  const dsh = await import('@pathguided/modulator/adapters/dsh');
  assert.equal(typeof dsh.buildDshAdapterCapabilities, 'function');
  assert.equal(typeof dsh.createDshAdapter, 'function');
  assert.equal(typeof dsh.apply, 'function');
  assert.equal(dsh.buildDshAdapterCapabilities, dshIndexModule.buildDshAdapterCapabilities);

  const dshPlugin = await import('@pathguided/modulator/adapters/dsh/plugin');
  assert.equal(typeof dshPlugin.apply, 'function');
  assert.equal(dshPlugin.name, 'modulator');
  assert.deepEqual(dshPlugin.inject, ['systemPrompt', 'tools']);
  assert.equal(dshPlugin.apply, dshPluginModule.apply);

  const opencode = await import('@pathguided/modulator/adapters/opencode');
  assert.equal(typeof opencode.buildOpenCodeAdapterCapabilities, 'function');
  assert.equal(typeof opencode.createOpenCodeAdapter, 'function');
  assert.equal(typeof opencode.PiModulatorPlugin, 'function');
  assert.equal(typeof opencode.ModulatorPlugin, 'function');
  assert.equal(
    opencode.buildOpenCodeAdapterCapabilities,
    opencodeIndexModule.buildOpenCodeAdapterCapabilities,
  );

  // OpenCode plugin entrypoint must export strictly ['PiModulatorPlugin', 'default']
  // because OpenCode invokes every exported function in a plugin module.
  const opencodePlugin = await import('@pathguided/modulator/adapters/opencode/plugin');
  assert.deepEqual(Object.keys(opencodePlugin).sort(), ['PiModulatorPlugin', 'default']);
  assert.equal(typeof opencodePlugin.PiModulatorPlugin, 'function');
  assert.equal(opencodePlugin.default, opencodePlugin.PiModulatorPlugin);
  assert.equal(opencodePlugin.PiModulatorPlugin, opencodePluginModule.PiModulatorPlugin);

  // `opencode plugin` reads these entries. 1.x takes `server` and 2.x takes `setup` from the same object.
  const { default: server } = await import('@pathguided/modulator/server');
  assert.deepEqual([typeof server.id, typeof server.server, typeof server.setup], ['string', 'function', 'function']);
  const { default: tui } = await import('@pathguided/modulator/tui');
  assert.deepEqual([typeof tui.id, typeof tui.setup], ['string', 'function']);
});

test('pi-modulator explain --adapter pi|dsh|opencode reports capabilities and the bundled rules each host cannot run', (t) => {
  const ws = makeTempWorkspace('pi-modulator-explain-adapters-');
  t.after(ws.cleanup);

  const baseArgs = ['--repo', ws.repo, '--state-dir', ws.stateDir];

  // 1. Default adapter (omitted) and explicit --adapter pi both activate every universal rule that is on by default
  const defaultExplain = runCliProcess(['explain', ...baseArgs, '--json']);
  assert.equal(defaultExplain.code, 0, defaultExplain.stderr);
  const defaultJson = JSON.parse(defaultExplain.stdout);
  assert.equal(defaultJson.ok, true);
  assert.equal(defaultJson.adapter.id, 'pi');
  assert.deepEqual(defaultJson.adapter.capabilities, buildPiAdapterCapabilities().capabilities);
  assert.equal(defaultJson.issues.length, 0);
  assert.equal(defaultJson.explain.summary.active, ON_BY_DEFAULT);

  const piExplain = runCliProcess(['explain', '--adapter', 'pi', ...baseArgs, '--json']);
  assert.equal(piExplain.code, 0, piExplain.stderr);
  const piJson = JSON.parse(piExplain.stdout);
  assert.deepEqual(piJson.adapter, defaultJson.adapter);
  assert.equal(piJson.explain.summary.active, ON_BY_DEFAULT);

  const piText = runCliProcess(['explain', '--adapter', 'pi', ...baseArgs]);
  assert.equal(piText.code, 0, piText.stderr);
  assert.match(piText.stdout, /Adapter: pi \(Pi Coding Agent Adapter\)/);
  assert.match(piText.stdout, /Capabilities: supported=\[.*isolated_review.*\] unsupported=\[none\]/);

  // 2. dsh and OpenCode start with the bundled pack and no list. The rules they cannot run are off, with the reason.
  // A list written when activation still required one gives the same active rules.
  for (const [adapter, build, name, unsupported] of [
    ['dsh', dshIndexModule.buildDshAdapterCapabilities, /Adapter: dsh \(DeepSeek Harness/, []],
    ['opencode', opencodeIndexModule.buildOpenCodeAdapterCapabilities, /Adapter: opencode \(OpenCode Adapter\)/, OPENCODE_INCOMPATIBLE_UNIVERSAL_RULES],
    ['opencode2', opencodeIndexModule.buildOpenCode2AdapterCapabilities, /Adapter: opencode2 \(OpenCode 2 Adapter\)/,
      ['fresh-self-review']],
  ]) {
    const explain = (disabled_rules) => {
      writeRepoConfig(ws.repo, { disabled_rules });
      const res = runCliProcess(['explain', '--adapter', adapter, ...baseArgs, '--json']);
      assert.equal(res.code, 0, res.stderr);
      return JSON.parse(res.stdout);
    };
    const json = explain([]);
    assert.equal(json.ok, true);
    assert.equal(json.adapter.id, adapter);
    assert.deepEqual(json.adapter.capabilities, build().capabilities);
    assert.equal(json.issues.length, 0);
    assert.equal(json.explain.summary.rejected, 0);
    assert.equal(json.explain.summary.active, ON_BY_DEFAULT - unsupported.length - 3);
    const byAdapter = (report) => report.grouped.disabled.filter((r) => r.disabled_by === 'adapter');
    assert.deepEqual(
      byAdapter(json.explain).filter((r) => /does not support/.test(r.reason)).map((r) => r.rule_id).sort(),
      unsupported,
    );

    const text = runCliProcess(['explain', '--adapter', adapter, ...baseArgs]).stdout;
    assert.match(text, name);
    if (unsupported.includes('fresh-self-review')) {
      assert.match(byAdapter(json.explain).find((r) => r.rule_id === 'fresh-self-review').reason, /isolated_review/);
      assert.match(text, /unsupported=\[.*isolated_review.*\]/);
      assert.match(text, /fresh-self-review .*\(by adapter\): the adapter does not support isolated_review/);
    }

    const listed = explain(unsupported).explain;
    assert.deepEqual(listed.grouped.active, json.explain.grouped.active);
    assert.deepEqual(byAdapter(listed).map((r) => r.rule_id).sort(), ['limit-command-time', 'limit-root-search-time', 'limit-test-time']);
  }
});

// node --test --test-name-pattern='names the rules it leaves out' test/cli-adapters.test.mjs
test('each headless plugin names the rules it leaves out in one stderr line, unless the user disabled them', async (t) => {
  const ws = makeTempWorkspace('modulator-startup-line-');
  t.after(ws.cleanup);
  writeFileSync(join(ws.repo, 'tsconfig.json'), '{}');
  const out = t.mock.method(process.stdout, 'write', () => true);
  const err = t.mock.method(process.stderr, 'write', () => true);
  const written = (mock) => mock.mock.calls.map(({ arguments: [text] }) => text).join('');
  const setEnv = (name, value) => {
    const before = process.env[name];
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  };
  // The OpenCode entry point reads the real environment.
  for (const name of Object.keys(process.env).filter((key) => /^(\w+_)?MODULATOR_/i.test(key))) setEnv(name, undefined);
  setEnv('MODULATOR_STATE_DIR', ws.stateDir);
  setEnv('MODULATOR_USER_CONFIG', '');

  const start = {
    dsh: () => {
      const result = dshPluginModule.apply({ on: () => () => {}, effect() {} }, { cwd: ws.repo });
      t.after(() => result.dispose());
      assert.equal(result.ok, true);
    },
    opencode: async () => {
      const hooks = await opencodePluginModule.default({ directory: ws.repo });
      assert.equal(typeof hooks['tool.execute.after'], 'function');
    },
  };
  for (const [adapter, line, list] of [
    ['dsh', /^$/, []], // It can run every bundled rule that it does not replace itself.
    ['opencode', /^modulator: OpenCode cannot run these rules, so they are off: diff-hygiene, escalate-advisory, fresh-self-review, green-checkpoint, offload-large-output, shell-output-compact, trace-test-flaw, triage-findings, ts-typecheck-before-finish\. See .*\n$/,
      [...OPENCODE_INCOMPATIBLE_UNIVERSAL_RULES, 'ts-typecheck-before-finish']],
  ]) {
    err.mock.resetCalls();
    await start[adapter]();
    const notice = written(err);
    setEnv('MODULATOR_DISABLE_RULES', list.join(','));
    err.mock.resetCalls();
    await start[adapter]();
    const withList = written(err);
    setEnv('MODULATOR_DISABLE_RULES', undefined);
    assert.match(notice, line);
    assert.equal(withList, '', adapter);
  }
  assert.equal(written(out), '', 'stdout can carry JSON');
});

test('headless explain checks root policy before applying model conditions', (t) => {
  const ws = makeTempWorkspace();
  t.after(ws.cleanup);
  execFileSync('git', ['init', '--quiet', ws.repo]);
  const cwd = join(ws.repo, 'src');
  mkdirSync(cwd);
  // A team pack can ask for a bundled rule by its ID. The bundled default does not excuse that request.
  const review = UNIVERSAL_PACK.rules.find((rule) => rule.id === 'fresh-self-review');
  const team = makeSignedTeamPack('team-review', [{ ...review, pack: 'team' }]);
  mkdirSync(join(ws.repo, '.modulator'), { recursive: true });
  writeFileSync(join(ws.repo, '.modulator', 'pack.json'), JSON.stringify(team));
  const approve = runCliProcess(['trust', 'approve', '--repo', ws.repo, '--state-dir', ws.stateDir]);
  assert.equal(approve.code, 0, approve.stderr);
  for (const adapter of ['opencode']) {
    const explain = () => runCliProcess([
      'explain', '--adapter', adapter, '--model', 'claude-sonnet-4', '--state-dir', ws.stateDir, '--json',
    ], { cwd });
    writeRepoConfig(ws.repo, { disabled_rules: [] });
    const blocked = explain();
    assert.equal(blocked.code, 1, blocked.stderr);
    const failed = JSON.parse(blocked.stdout);
    assert.deepEqual(failed.issues.map(i => i.rule_id), ['fresh-self-review']);
    assert.equal(failed.explain.summary.active, 0);
    writeRepoConfig(ws.repo, { disabled_rules: ['fresh-self-review'] });
    const compatible = explain();
    assert.equal(compatible.code, 0, compatible.stderr);
    const report = JSON.parse(compatible.stdout).explain;
    assert.ok(report.grouped.disabled.some(r => r.disabled_by === 'model_condition'));
    assert.ok(report.summary.active > 0);
  }
});

test('pi-modulator rule validate enforces adapter capability profiles for pi, dsh, and opencode', (t) => {
  const ws = makeTempWorkspace('pi-modulator-validate-adapters-');
  t.after(ws.cleanup);

  // Pack 1: rule requiring `refuse_finish` via if_ignored.refuse
  const refuseFinishPackPath = join(ws.outer, 'refuse-finish-pack.json');
  writeFileSync(
    refuseFinishPackPath,
    `${JSON.stringify(
      makeSignedTeamPack('team-finish-gate', [
        {
          id: 'migration-rollback-gate',
          pack: 'team',
          description: 'Require rollback verification before finishing a SQL migration.',
          when: {
            event: 'tool_result',
            role: 'build',
            tool: ['edit', 'write'],
            path: 'db/migrations/**',
            detector: 'edit_applied',
          },
          do: {
            tell: 'Verify rollback for this migration in a disposable test database.',
          },
          expect: {
            detector: 'rollback_verified',
            within_turns: 5,
          },
          if_ignored: {
            refuse: 'Provide a passing rollback verification before finishing.',
          },
          limit: { per_session: 1 },
        },
      ]),
      null,
      2,
    )}\n`,
  );

  // Accepted on pi (default and explicit) and dsh
  for (const adapterArgs of [[], ['--adapter', 'pi'], ['--adapter', 'dsh']]) {
    const res = runCliProcess(['rule', 'validate', refuseFinishPackPath, ...adapterArgs, '--json']);
    assert.equal(res.code, 0, `${adapterArgs.join(' ')}: ${res.stderr}\n${res.stdout}`);
    const json = JSON.parse(res.stdout);
    assert.equal(json.ok, true);
    assert.equal(json.adapter.id, adapterArgs[1] ?? 'pi');
    assert.equal(json.checks.schema_and_registry, true);
    assert.equal(json.checks.adapter_capabilities, true);
    assert.deepEqual(json.rule_diagnostics[0].missing_capabilities, []);
    assert.deepEqual(json.rule_diagnostics[0].required_capabilities.sort(), ['refuse_finish', 'tell']);
  }

  // Rejected on opencode with exact rule-level missing-capability diagnostic
  const ocRefuseRes = runCliProcess([
    'rule', 'validate', refuseFinishPackPath, '--adapter', 'opencode', '--json',
  ]);
  assert.equal(ocRefuseRes.code, 1);
  const ocRefuseJson = JSON.parse(ocRefuseRes.stdout);
  assert.equal(ocRefuseJson.ok, false);
  assert.equal(ocRefuseJson.adapter.id, 'opencode');
  assert.equal(ocRefuseJson.checks.schema_and_registry, true);
  assert.equal(ocRefuseJson.checks.adapter_capabilities, false);
  assert.equal(ocRefuseJson.rule_diagnostics[0].rule_id, 'migration-rollback-gate');
  assert.equal(ocRefuseJson.rule_diagnostics[0].ok, false);
  assert.deepEqual(ocRefuseJson.rule_diagnostics[0].missing_capabilities, ['refuse_finish']);
  assert.ok(
    ocRefuseJson.rule_diagnostics[0].issues.some(
      (i) => i.code === 'UNSUPPORTED_CAPABILITY' && i.capability === 'refuse_finish',
    ),
  );
  assert.ok(
    ocRefuseJson.issues.some(
      (i) => i.code === 'UNSUPPORTED_CAPABILITY' && i.rule_id === 'migration-rollback-gate',
    ),
  );

  const ocRefuseText = runCliProcess([
    'rule', 'validate', refuseFinishPackPath, '--adapter', 'opencode',
  ]);
  assert.equal(ocRefuseText.code, 1);
  assert.match(ocRefuseText.stdout, /INVALID: team-finish-gate/);
  assert.match(ocRefuseText.stdout, /adapter: opencode \(OpenCode Adapter\)/);
  assert.match(ocRefuseText.stderr, /migration-rollback-gate/);
  assert.match(ocRefuseText.stderr, /refuse_finish/);

  // Pack 2: rule requiring `isolated_review`
  const isolatedReviewPackPath = join(ws.outer, 'isolated-review-pack.json');
  writeFileSync(
    isolatedReviewPackPath,
    `${JSON.stringify(
      makeSignedTeamPack('team-isolated-review', [
        {
          id: 'team-self-review',
          pack: 'team',
          description: 'Run an isolated review pass on build finish when the diff is unreviewed.',
          when: {
            event: 'finish',
            role: 'build',
            detector: 'diff_not_reviewed',
          },
          do: {
            review: '{review_brief}',
          },
          expect: {
            detector: 'findings_resolved',
          },
          limit: { per_session: 1 },
        },
      ]),
      null,
      2,
    )}\n`,
  );

  // Accepted on pi and dsh
  for (const adapter of ['pi', 'dsh']) {
    const accepted = runCliProcess([
      'rule', 'validate', isolatedReviewPackPath, '--adapter', adapter, '--json',
    ]);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(JSON.parse(accepted.stdout).ok, true);
  }

  // A witness replaces the default Claude reviewer in an active build.
  const witness = runCliProcess(['rule', 'validate', isolatedReviewPackPath, '--adapter', 'claude-code', '--repo', ws.repo, '--json'], {
    env: { CLAUDE_MODULATOR_ROLE: 'build', CLAUDE_MODULATOR_REVIEW_CMD: 'claude', CLAUDE_MODULATOR_WITNESS: 'self', CLAUDE_MODULATOR_WITNESS_RUNNER: 'pi' },
  });
  assert.equal(witness.code, 1, witness.stderr);
  assert.deepEqual(JSON.parse(witness.stdout).rule_diagnostics[0].missing_capabilities, ['isolated_review']);

  // Rejected on opencode
  for (const adapter of ['opencode']) {
    const res = runCliProcess([
      'rule', 'validate', isolatedReviewPackPath, '--adapter', adapter, '--json',
    ]);
    assert.equal(res.code, 1, `expected ${adapter} to reject isolated_review`);
    const json = JSON.parse(res.stdout);
    assert.equal(json.ok, false);
    assert.equal(json.adapter.id, adapter);
    assert.equal(json.checks.schema_and_registry, true);
    assert.equal(json.checks.adapter_capabilities, false);
    assert.equal(json.rule_diagnostics[0].rule_id, 'team-self-review');
    assert.equal(json.rule_diagnostics[0].ok, false);
    assert.deepEqual(json.rule_diagnostics[0].missing_capabilities, ['isolated_review']);
    assert.ok(
      json.rule_diagnostics[0].issues.some(
        (i) => i.code === 'UNSUPPORTED_CAPABILITY' && i.capability === 'isolated_review',
      ),
    );
  }

  const review = JSON.parse(readFileSync(isolatedReviewPackPath, 'utf8')).rules[0];
  const disabledPack = makeSignedTeamPack('team-isolated-review', [
    { ...review, enabled: false },
    { ...review, id: 'other-review' },
  ], { disabled_rules: ['other-review'] });
  writeFileSync(isolatedReviewPackPath, JSON.stringify(disabledPack));
  const disabled = runCliProcess(['rule', 'validate', isolatedReviewPackPath, '--adapter', 'opencode', '--json']);
  assert.equal(disabled.code, 0, disabled.stderr);
  const report = JSON.parse(disabled.stdout);
  assert.equal(report.checks.adapter_capabilities, true);
  assert.equal(report.rule_diagnostics.length, 2);
  for (const diagnostic of report.rule_diagnostics) {
    assert.equal(diagnostic.disabled, true);
    assert.deepEqual(diagnostic.required_capabilities, ['isolated_review']);
    assert.deepEqual(diagnostic.missing_capabilities, ['isolated_review']);
    assert.equal(diagnostic.ok, true);
  }
});

test('unknown --adapter value fails closed with nonzero exit and --help documents --adapter', (t) => {
  const ws = makeTempWorkspace('pi-modulator-unknown-adapter-');
  t.after(ws.cleanup);

  const samplePackPath = join(REPO_ROOT, 'packs', 'universal', 'pack.json');

  for (const args of [
    ['explain', '--adapter', 'foo', '--repo', ws.repo, '--state-dir', ws.stateDir],
    ['explain', '--adapter', 'foo', '--repo', ws.repo, '--state-dir', ws.stateDir, '--json'],
    ['rule', 'validate', samplePackPath, '--adapter', 'foo'],
    ['rule', 'validate', samplePackPath, '--adapter', 'foo', '--json'],
    ['explain', '--adapter', 'toString', '--repo', ws.repo, '--state-dir', ws.stateDir],
  ]) {
    const res = runCliProcess(args);
    assert.equal(res.code, 2, `expected usage error for: ${args.join(' ')}`);
    assert.match(res.stderr, /Unknown --adapter/);
    assert.match(res.stderr, /pi, dsh, opencode/);
  }

  // Commands that do not accept --adapter reject it cleanly
  const badCmdRes = runCliProcess(['detectors', '--adapter', 'pi']);
  assert.equal(badCmdRes.code, 2);
  assert.match(badCmdRes.stderr, /Invalid option for detectors: --adapter/);

  // --help documents --adapter on both explain and rule validate
  const helpRes = runCliProcess(['--help']);
  assert.equal(helpRes.code, 0);
  assert.match(helpRes.stdout, /--adapter <pi\|dsh\|opencode\|opencode2\|hermes\|claude-code\|codex\|agy\|kilo\|omp\|cursor\|cline\|strix>/);
});

test('explain --adapter claude-code turns the review on only with a reviewer', (t) => {
  const ws = makeTempWorkspace('modulator-explain-claude-');
  t.after(ws.cleanup);
  const explain = (env, ...args) => {
    const res = runCliProcess(['explain', '--adapter', 'claude-code', ...args, '--repo', ws.repo, '--state-dir', ws.stateDir, '--json'], { env });
    assert.equal(res.code, 0, res.stderr);
    const { adapter, explain: { grouped } } = JSON.parse(res.stdout);
    return { review: adapter.capabilities.isolated_review, active: grouped.active.map((r) => r.rule_id) };
  };
  const plain = explain({});
  assert.equal(plain.review, false);
  assert.ok(plain.active.includes('green-checkpoint') && !plain.active.includes('fresh-self-review') && !plain.active.includes('batch-calls'));
  assert.ok(explain({ CLAUDE_MODULATOR_REVIEW_MODEL: 'sonnet' }).active.includes('fresh-self-review'));
  assert.ok(explain({ CLAUDE_MODULATOR_REVIEW_MODEL: 'sonnet' }, '--model', 'claude-opus-4-6').active.includes('fresh-self-review'));
  const second = explain({ CLAUDE_MODULATOR_SECOND_LOOK: 'opus' });
  assert.ok(second.active.includes('second-look') && !second.active.includes('fresh-self-review'));
});

test('explain reports the host reviewer command that overrides the saved model', (t) => {
  const ws = makeTempWorkspace('modulator-explain-review-command-');
  t.after(ws.cleanup);
  const userConfig = join(ws.stateDir, 'user.json');
  mkdirSync(ws.stateDir, { recursive: true });
  writeFileSync(userConfig, JSON.stringify({ review_model: 'anthropic/sonnet' }));
  const res = runCliProcess(['explain', '--adapter', 'claude-code', '--repo', ws.repo, '--state-dir', ws.stateDir, '--json'], {
    env: { MODULATOR_ROLE: 'build', MODULATOR_USER_CONFIG: userConfig, CLAUDE_MODULATOR_REVIEW_CMD: 'custom-review' },
  });
  assert.equal(res.code, 0, res.stderr);
  const { settings } = JSON.parse(res.stdout);
  assert.equal(settings.models.review, 'custom-review');
  assert.equal(settings.sources.models.review, 'CLAUDE_MODULATOR_REVIEW_CMD');
});

// node --test --test-name-pattern='explain --adapter codex' test/cli-adapters.test.mjs
test('explain --adapter codex excludes defaults but checks explicit replacements', (t) => {
  const ws = makeTempWorkspace('modulator-explain-codex-');
  t.after(ws.cleanup);
  const explain = () => runCliProcess(['explain', '--adapter', 'codex', '--repo', ws.repo, '--state-dir', ws.stateDir, '--json']);
  const res = explain();
  assert.equal(res.code, 0, res.stderr);
  const active = JSON.parse(res.stdout).explain.grouped.active.map((r) => r.rule_id);
  assert.ok(active.includes('green-checkpoint') && !active.includes('batch-calls') && !active.includes('use-edit-tools'));

  const timeout = UNIVERSAL_PACK.rules.find(rule => rule.id === 'limit-command-time');
  const team = makeSignedTeamPack('team-timeout', [{ ...timeout, pack: 'team' }]);
  writeRepoConfig(ws.repo, {});
  writeFileSync(join(ws.repo, '.modulator', 'pack.json'), JSON.stringify(team));
  const approve = runCliProcess(['trust', 'approve', '--repo', ws.repo, '--state-dir', ws.stateDir]);
  assert.equal(approve.code, 0, approve.stderr);
  const blocked = explain();
  assert.equal(blocked.code, 1, blocked.stderr);
  assert.deepEqual(JSON.parse(blocked.stdout).issues.map(issue => issue.rule_id), ['limit-command-time']);
  writeRepoConfig(ws.repo, { disabled_rules: ['limit-command-time'] });
  assert.equal(explain().code, 0);
});

test('harness-neutral MODULATOR_* environment variables and defaultStateDir legacy fallback work across adapters and CLI', (t) => {
  const ws = makeTempWorkspace('modulator-neutral-env-');
  t.after(ws.cleanup);

  const sharedEnv = {
    MODULATOR_ROLE: 'build',
    MODULATOR_MODE: 'silent',
    MODULATOR_STACK: 'typescript-node',
    MODULATOR_DISABLE_RULES: 'fresh-self-review',
    MODULATOR_STATE_DIR: ws.stateDir,
  };

  const dshCfg = dshPluginModule.resolveDshPluginConfig({ cwd: ws.repo }, sharedEnv);
  assert.equal(dshCfg.role, 'build');
  assert.equal(dshCfg.explicitMode, 'silent');
  assert.deepEqual(dshCfg.stacks, ['typescript-node']);
  assert.deepEqual(dshCfg.disabledRules, ['fresh-self-review']);
  assert.equal(dshCfg.stateDir, ws.stateDir);

  // Harness-specific DSH_MODULATOR_* overrides shared MODULATOR_*
  const dshOverride = dshPluginModule.resolveDshPluginConfig(
    { cwd: ws.repo },
    { ...sharedEnv, DSH_MODULATOR_ROLE: 'review' },
  );
  assert.equal(dshOverride.role, 'review');

  const ocCfg = opencodeIndexModule.resolveOpenCodePluginConfig({ directory: ws.repo }, {}, sharedEnv);
  assert.equal(ocCfg.role, 'build');
  assert.equal(ocCfg.mode, 'silent');
  assert.deepEqual(ocCfg.stacks, ['typescript-node']);
  assert.deepEqual(ocCfg.disabledRules, ['fresh-self-review']);
  assert.equal(ocCfg.stateDir, ws.stateDir);

  const ocOverride = opencodeIndexModule.resolveOpenCodePluginConfig(
    { directory: ws.repo },
    {},
    { ...sharedEnv, OPENCODE_MODULATOR_ROLE: 'review' },
  );
  assert.equal(ocOverride.role, 'review');

  // CLI honors MODULATOR_STATE_DIR and fresh XDG_STATE_HOME defaults to `<xdg>/modulator`
  // while falling back to an existing `<xdg>/pi-modulator` directory when `<xdg>/modulator` is absent.
  const xdgFresh = join(ws.outer, 'xdg-fresh');
  mkdirSync(xdgFresh, { recursive: true });
  const freshFlow = runCliProcess(['records', 'data-flow', '--repo', ws.repo, '--json'], {
    env: { XDG_STATE_HOME: xdgFresh, MODULATOR_STATE_DIR: '', PI_MODULATOR_STATE_DIR: '' },
  });
  assert.equal(freshFlow.code, 0, freshFlow.stderr);
  assert.equal(JSON.parse(freshFlow.stdout).local_storage.state_dir, join(xdgFresh, 'modulator'));

  const xdgLegacy = join(ws.outer, 'xdg-legacy');
  mkdirSync(join(xdgLegacy, 'pi-modulator'), { recursive: true });
  const legacyFlow = runCliProcess(['records', 'data-flow', '--repo', ws.repo, '--json'], {
    env: { XDG_STATE_HOME: xdgLegacy, MODULATOR_STATE_DIR: '', PI_MODULATOR_STATE_DIR: '' },
  });
  assert.equal(legacyFlow.code, 0, legacyFlow.stderr);
  assert.equal(JSON.parse(legacyFlow.stdout).local_storage.state_dir, join(xdgLegacy, 'pi-modulator'));
});

// node --test --test-name-pattern='same storage as Pi' test/cli-adapters.test.mjs
test('trust and records commands use the same storage as Pi when both variables are set', (t) => {
  const ws = makeTempWorkspace('modulator-cli-storage-');
  t.after(ws.cleanup);
  mkdirSync(join(ws.repo, '.modulator'));
  writeFileSync(join(ws.repo, '.modulator', 'pack.json'), JSON.stringify(makeSignedTeamPack('team-pack', [])));
  const at = (name) => join(ws.outer, name);
  const storage = (env, ...flags) => {
    const flow = runCliProcess(['records', 'data-flow', '--repo', ws.repo, '--json', ...flags], { env });
    const trust = runCliProcess(['trust', 'check', '--repo', ws.repo, '--json', ...flags], { env });
    const { state_dir, records_dir } = JSON.parse(flow.stdout).local_storage;
    return [state_dir, records_dir, JSON.parse(trust.stdout).store_path];
  };
  const shared = {
    MODULATOR_STATE_DIR: at('shared'), MODULATOR_RECORDS_DIR: at('shared-records'), MODULATOR_TRUST_STORE: at('shared.json'),
  };
  const pi = {
    PI_MODULATOR_STATE_DIR: at('pi'), PI_MODULATOR_RECORDS_DIR: at('pi-records'), PI_MODULATOR_TRUST_STORE: at('pi.json'),
  };
  const piPaths = [at('pi'), at('pi-records'), at('pi.json')];

  assert.deepEqual(storage({ ...shared, ...pi }), piPaths);
  assert.deepEqual(storage(pi), piPaths);
  assert.deepEqual(storage(shared), [at('shared'), at('shared-records'), at('shared.json')]);
  assert.equal(storage({ ...shared, ...pi }, '--state-dir', at('flag'))[0], at('flag'));
  // Pi treats an empty variable of its own as a request for the default folder.
  assert.deepEqual(
    storage({ ...shared, PI_MODULATOR_STATE_DIR: '', PI_MODULATOR_RECORDS_DIR: '', PI_MODULATOR_TRUST_STORE: '', XDG_STATE_HOME: at('xdg') }),
    [at('xdg/modulator'), at('xdg/modulator/records'), at('xdg/modulator/trust-store.json')],
  );
});

// node --test --test-name-pattern='variables of its adapter' test/cli-adapters.test.mjs
test('explain reads the variables of its adapter for stacks, disabled rules and approvals', (t) => {
  const ws = makeTempWorkspace('modulator-cli-explain-env-');
  t.after(ws.cleanup);
  // The harness list keeps every adapter able to activate; the variables add to it.
  // Lists written while `inspect-diff` was on by default still name it.
  writeRepoConfig(ws.repo, { disabled_rules: [...OPENCODE_INCOMPATIBLE_UNIVERSAL_RULES, 'inspect-diff'] });
  writeFileSync(join(ws.repo, '.modulator', 'pack.json'), JSON.stringify(makeSignedTeamPack('team-pack', [])));
  const stores = { shared: join(ws.outer, 'shared'), pi: join(ws.outer, 'pi') };
  const approve = runCliProcess(['trust', 'approve', '--repo', ws.repo, '--state-dir', stores.shared]);
  assert.equal(approve.code, 0, approve.stderr);
  assert.ok(approve.stdout.includes(join(stores.shared, 'trust-store.json')), 'approve names the file it changed');

  const explain = (adapter, env, ...flags) => {
    const res = runCliProcess(['explain', '--adapter', adapter, '--repo', ws.repo, '--json', ...flags], { env });
    const { grouped, packs } = JSON.parse(res.stdout).explain;
    return {
      stacks: packs.filter((p) => p.layer === 'stack').map((p) => p.pack_id.replace('pathguided-stack-', '')),
      disabled: Object.fromEntries(grouped.disabled.map((r) => [r.rule_id, r.disabled_by])),
      approved: packs.find((p) => p.pack_id === 'team-pack')?.status,
    };
  };

  for (const adapter of ['pi', 'dsh', 'opencode', 'opencode2', 'hermes', 'claude-code', 'codex', 'agy', 'kilo', 'omp', 'cursor', 'cline', 'strix']) {
    const own = `${{ opencode2: 'OPENCODE', 'claude-code': 'CLAUDE' }[adapter] ?? adapter.toUpperCase()}_MODULATOR`;
    const shared = { MODULATOR_STACK: 'elixir', MODULATOR_DISABLE_RULES: 'missing-path', MODULATOR_STATE_DIR: stores.shared };
    const other = {
      ...(adapter === 'pi' ? {} : { PI_MODULATOR_STACK: 'typescript-node', PI_MODULATOR_STATE_DIR: stores.pi, PI_MODULATOR_TRUST_STORE: stores.pi }),
      DSH_MODULATOR_DISABLE_RULES: 'edit-mismatch', OPENCODE_MODULATOR_DISABLE_RULES: 'edit-mismatch',
    };
    delete other[`${own}_DISABLE_RULES`];

    const fromShared = explain(adapter, { ...shared, ...other });
    assert.deepEqual(fromShared.stacks, ['elixir'], adapter);
    assert.equal(fromShared.disabled['missing-path'], 'MODULATOR_DISABLE_RULES');
    assert.equal(fromShared.disabled['edit-mismatch'], undefined, 'another harness variable does not apply');
    assert.equal(fromShared.disabled['inspect-diff'], '.modulator/config.json');
    assert.equal(fromShared.approved, 'loaded');

    const fromOwn = explain(adapter, {
      ...shared, [`${own}_STACK`]: 'typescript-node', [`${own}_DISABLE_RULES`]: 'edit-mismatch', [`${own}_STATE_DIR`]: stores.pi,
    });
    assert.deepEqual(fromOwn.stacks, ['typescript-node'], adapter);
    assert.equal(fromOwn.disabled['edit-mismatch'], `${own}_DISABLE_RULES`);
    assert.equal(fromOwn.disabled['missing-path'], 'MODULATOR_DISABLE_RULES', 'the shared list still applies');
    assert.equal(fromOwn.approved, 'skipped_unapproved');

    assert.deepEqual(explain(adapter, shared, '--stack', 'typescript-node').stacks, ['typescript-node'], 'the flag replaces the variable');
  }
});

// node --test --test-name-pattern='loads the packs that match' test/cli-adapters.test.mjs
test('each adapter loads the packs that match the project and stays strict about named packs', async (t) => {
  const ws = makeTempWorkspace('modulator-detect-stacks-');
  t.after(ws.cleanup);
  writeFileSync(join(ws.repo, 'mix.exs'), '');
  writeFileSync(join(ws.repo, 'tsconfig.json'), '{}');
  const both = ['pathguided-stack-elixir', 'pathguided-stack-typescript-node'];
  const stackPacks = (resolution) => resolution.packs.filter((p) => p.layer === 'stack').map((p) => p.pack_id).sort();
  const activeIds = (resolution) => resolution.activeRules.map(({ rule }) => rule.id);

  const env = { MODULATOR_USER_CONFIG: '', MODULATOR_ROLE: 'build', MODULATOR_STATE_DIR: ws.stateDir, MODULATOR_DISABLE_RULES: OPENCODE_INCOMPATIBLE_UNIVERSAL_RULES.join(',') };
  const openCode = (extra = {}, options = {}) =>
    opencodeIndexModule.createOpenCodePluginRuntime({ directory: ws.repo }, options, { ...env, ...extra });
  const oc = (await openCode()).resolution;
  assert.deepEqual(stackPacks(oc), both);
  assert.ok(activeIds(oc).includes('elixir-mix-exunit-guidance') && activeIds(oc).includes('ts-node-esm-import-extension'));
  assert.ok(!activeIds(oc).includes('ts-typecheck-before-finish') && !activeIds(oc).includes('elixir-compile-and-test-before-finish'));
  await assert.rejects(openCode({ MODULATOR_STACK: 'elixir' }), /elixir-compile-and-test-before-finish.*refuse_finish/);
  assert.deepEqual(stackPacks((await openCode({ MODULATOR_STACK: 'none' })).resolution), []);
  assert.deepEqual(stackPacks((await openCode({}, { stacks: [] })).resolution), []);

  const dsh = (extra = {}, options = {}) => {
    const attached = dshPluginModule.attachDshModulator({ on: () => () => {}, effect() {} }, { cwd: ws.repo, env: { ...env, ...extra }, ...options });
    t.after(() => attached.dispose());
    return attached.resolution;
  };
  assert.deepEqual(stackPacks(dsh()), both);
  assert.ok(activeIds(dsh()).includes('ts-typecheck-before-finish'));
  assert.deepEqual(stackPacks(dsh({ MODULATOR_STACK: 'none' })), []);
  assert.deepEqual(stackPacks(dsh({}, { stacks: [] })), []);
  const elixir = JSON.parse(readFileSync(join(REPO_ROOT, 'packs', 'stack', 'elixir', 'pack.json'), 'utf8'));
  assert.deepEqual(stackPacks(dsh({}, { extraPacks: [elixir] })), ['pathguided-stack-elixir']);

  for (const adapter of ['pi', 'dsh', 'opencode']) {
    const explain = (...flags) => runCliProcess(['explain', '--adapter', adapter, '--repo', ws.repo, ...flags], { env });
    const found = explain('--json');
    assert.equal(found.code, 0, found.stderr);
    assert.deepEqual(JSON.parse(found.stdout).explain.packs.flatMap((p) => p.detected_from ?? []), ['tsconfig.json', 'mix.exs']);
    assert.deepEqual(stackPacks(JSON.parse(explain('--json', '--stack', 'none').stdout).explain), []);
  }
});
