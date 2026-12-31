// Deterministic $0 pre-benchmark system seam & full-profile lifecycle tests:
// 1. Direct regression coverage for the two runtime defects caught in the full-suite sweep
//    (`rothermel-verify` scoped directory/ignore pytest credit without positional args,
//     and `repair-repro-gate` piped `go test ./pkg | tail` package-failure recognition).
// 2. End-to-end `scripts/ab.mjs` <-> REAL `extensions/modulator.ts` seam test (via `fauxProvider`
//    with `allowModelNetwork: false`), exercising `v2-state/modulator-v2-scratch/<sid>/{workbench,artifacts}`,
//    offloaded large tool output reads, `f0.patch`, isolated review, `auditRunContamination`, and grading.
// 3. Full-profile multi-guard lifecycle composition tests for `deepseek/deepseek-flash` (marathoner)
//    and `openrouter-meta/meta/muse-ember-1.1` (sprinter) across build -> finish hold -> f0 snapshot ->
//    isolated review needs-fix -> repair repro/scope gates -> follow-up review pass.

import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadHostPi } from '../src/adapters/pi/host-pi.mjs';
import {
  classifyModuleVerificationScope,
  moduleCoveredByVerification,
} from '../src/adapters/pi/rothermel-verify.mjs';
import { createDiscoveredPathRadar } from '../src/adapters/pi/discovered-path-radar.mjs';
import { createRepairReproGate } from '../src/adapters/pi/repair-repro-gate.mjs';
import { createRecordStore } from '../src/packs/index.mjs';

const EXTENSION = fileURLToPath(new URL('../extensions/modulator.ts', import.meta.url));
const SKILLS_DIR = fileURLToPath(new URL('../pi-skills', import.meta.url));
const AB_SCRIPT = fileURLToPath(new URL('../scripts/ab.mjs', import.meta.url));
const HOST_PI_URL = new URL('../src/adapters/pi/host-pi.mjs', import.meta.url).href;

const { piAgent, piAi } = await loadHostPi();

function initGitRepo(dir, files = {}) {
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content, 'utf8');
  }
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
}

const offeredTools = (ctx) =>
  ctx.messages.flatMap((m) => m.toolsAdded ?? []).map((tool) => tool.name ?? tool).sort();
const isReviewerRequest = (ctx) =>
  offeredTools(ctx).length === 0 || offeredTools(ctx).includes('modulator_review_diff');
const messageText = (message) =>
  typeof message?.content === 'string'
    ? message.content
    : (message?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');

function createScriptedReviewerRouter(reviews) {
  let started = 0;
  const seenPrompts = [];
  const costs = new WeakMap();
  return {
    seenPrompts,
    route(faux, builderResponses) {
      let nextBuilder = 0;
      const handler = (ctx) => {
        if (isReviewerRequest(ctx)) {
          const first = !ctx.messages.some((m) => m.role === 'assistant');
          if (first) {
            started += 1;
            const userMsg = ctx.messages.find((m) => m.role === 'user');
            seenPrompts.push(messageText(userMsg));
          }
          costs.set(ctx, 0.0015);
          const reply = reviews[Math.min(started, reviews.length) - 1];
          return typeof reply === 'function' ? reply(ctx) : piAi.fauxAssistantMessage(JSON.stringify(reply));
        }
        if (nextBuilder >= builderResponses.length) {
          throw new Error(`Exhausted scripted builder responses at index ${nextBuilder}`);
        }
        costs.set(ctx, 0.002);
        return builderResponses[nextBuilder++](ctx);
      };
      faux.setResponses(Array(40).fill(handler));
      const price = (send) => (model, context, options) => {
        const source = send(model, context, options);
        const stream = piAi.createAssistantMessageEventStream();
        (async () => {
          for await (const ev of source) {
            const msg = ev.message ?? ev.error;
            if (msg && costs.has(context)) {
              msg.usage.cost = { ...msg.usage.cost, total: costs.get(context) };
            }
            stream.push(ev);
          }
          stream.end();
        })();
        return stream;
      };
      return {
        ...faux.provider,
        stream: price(faux.provider.stream),
        streamSimple: price(faux.provider.streamSimple),
      };
    },
  };
}

// node --test --test-name-pattern='scoped pytest selections' test/pre-benchmark-seams-and-lifecycle.test.mjs
test('scoped pytest selections leave excluded modules and siblings unverified', (t) => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'pi-pytest-scope-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  initGitRepo(cwd, {
    'a/app.py': '',
    'a/test_app.py': 'def test_one(): pass\n',
    'b/app.py': '',
    'b/test_app.py': 'def test_one(): pass\n',
    'b/test_other.py': 'def test_other(): pass\n',
  });
  const selected = classifyModuleVerificationScope('cd b && pytest test_app.py::test_one', cwd);
  assert.deepEqual(selected.filteredTargetPaths, ['b/test_app.py']);
  assert.deepEqual(selected.directories, []);

  for (const [command, expected] of [
    ['pytest --ignore=b', ['b/app.py']],
    ['cd b && pytest --ignore=test_app.py', ['a/app.py', 'b/app.py']],
    ['uv run --directory b pytest', ['a/app.py']],
    ['pytest b/test_app.py', ['a/app.py']],
  ]) {
    const radar = createDiscoveredPathRadar();
    radar.observeTestCommand({ cwd, command, passed: true });
    const result = radar.evaluate({ cwd, editedPaths: ['a/app.py', 'b/app.py'] });
    assert.deepEqual(result.unverifiedTargets.flatMap(target => target.files).sort(), expected, command);
  }
});

test('rothermel-verify, discovered-path-radar & repair-repro-gate regressions: scoped directory/ignore pytest without positional args and piped Go package failures', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pi-prebench-unit-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initGitRepo(root, {
    'a/pytest.ini': '',
    'a/test_alpha.py': 'def test_a(): pass\n',
    'b/pytest.ini': '',
    'b/app.py': 'x = 1\n',
    'b/other.py': 'y = 2\n',
    'b/test_app.py': 'def test_b(): pass\n',
    'b/test_other.py': 'def test_other(): pass\n',
    'tests/slow/test_heavy.py': 'def test_slow(): pass\n',
    'cart/price.go': 'package cart\nfunc Price() int { return 1 }\n',
  });

  // 1a. `cd b && pytest` credits `b/*` without crediting sibling `a/*` in both module scope and discovered-path-radar
  const subRun = classifyModuleVerificationScope('cd b && pytest', root);
  assert.equal(subRun.isTestRun, true);
  assert.equal(subRun.isFullSuite, false);
  const subVerified = new Set(subRun.directories);
  assert.equal(moduleCoveredByVerification('b/test_app.py', subVerified), true);
  assert.equal(moduleCoveredByVerification('a/test_alpha.py', subVerified), false);

  const radarSingleFile = createDiscoveredPathRadar();
  radarSingleFile.observePathAccess({ cwd: root, pathVal: 'b/app.py', isEdit: true });
  radarSingleFile.observeTestCommand({ cwd: root, command: 'pytest b/test_other.py', passed: true });
  assert.equal(radarSingleFile.evaluate({ cwd: root, editedPaths: ['b/app.py'] }).unverifiedTargets.length, 1);

  const radarWholeDir = createDiscoveredPathRadar();
  radarWholeDir.observePathAccess({ cwd: root, pathVal: 'b/app.py', isEdit: true });
  radarWholeDir.observeTestCommand({ cwd: root, command: 'cd b && pytest', passed: true });
  assert.deepEqual(radarWholeDir.evaluate({ cwd: root, editedPaths: ['b/app.py'] }).unverifiedTargets, []);

  // 1b. `pytest --ignore=tests/slow` from root credits non-ignored tests while leaving `tests/slow/*` uncredited
  const ignoreRun = classifyModuleVerificationScope('pytest --ignore=tests/slow', root);
  assert.equal(ignoreRun.isTestRun, true);
  assert.equal(ignoreRun.isFullSuite, false);
  const ignoreVerified = new Set(ignoreRun.directories);
  assert.equal(moduleCoveredByVerification('b/test_app.py', ignoreVerified), true);
  assert.equal(moduleCoveredByVerification('tests/slow/test_heavy.py', ignoreVerified), false);

  // 1c. Filtered `cd b && pytest -k smoke` still withholds directory coverage
  const filteredRun = classifyModuleVerificationScope('cd b && pytest -k smoke', root);
  assert.equal(filteredRun.isFullSuite, false);
  assert.deepEqual(filteredRun.directories, []);

  // 2a. Piped failing `go test ./cart | tail` printing `FAIL\texample/cart` credits the repair reproduction
  const gateFail = createRepairReproGate({ maxBlocksPerRound: 1 });
  gateFail.beginRepairRound(1);
  gateFail.observeCommandResult({
    cwd: root,
    command: 'go test ./cart | tail',
    exitCode: 0,
    isError: false,
    testPassed: false,
    outputText: 'FAIL\texample/cart\t0.004s',
  });
  assert.equal(gateFail.checkToolCall({ cwd: root, toolName: 'edit', pathVal: 'cart/price.go' }), null);
  assert.equal(gateFail.getCurrentRoundStats().failingProbes, 1);

  // 2b. A passing `go test ./cart` printing a stray stdout "FAIL" line before `ok\texample/cart\t0.003s` does NOT count as a failing repro
  const gatePass = createRepairReproGate({ maxBlocksPerRound: 1 });
  gatePass.beginRepairRound(1);
  gatePass.observeCommandResult({
    cwd: root,
    command: 'go test ./cart | tail',
    exitCode: 0,
    isError: false,
    testPassed: true,
    outputText: 'FAIL\nok\texample/cart\t0.003s',
  });
  assert.equal(gatePass.getCurrentRoundStats().failingProbes, 0);
  assert.equal(gatePass.getCurrentRoundStats().passingProbes, 1);
  assert.equal(Boolean(gatePass.checkToolCall({ cwd: root, toolName: 'edit', pathVal: 'cart/price.go' })?.block), true);
});

test('ab.mjs <-> real extensions/modulator.ts $0 E2E seam: p2-default-pack runs real workbench probes, offloaded large outputs, f0 snapshot, isolated review, and clean contamination audit', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pi-ab-real-ext-seam-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const starter = join(root, 'starter');
  initGitRepo(starter, {
    'package.json': JSON.stringify({ name: 'seam-starter', type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
    'src/clamp.mjs': 'export function clamp(v, lo, hi) {\n  return Math.min(Math.max(v, lo), hi);\n}\n',
    'test/clamp.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { clamp } from '../src/clamp.mjs';",
      "test('clamps within range', () => {",
      '  assert.equal(clamp(5, 0, 10), 5);',
      '  assert.equal(clamp(-2, 0, 10), 0);',
      '  assert.equal(clamp(15, 0, 10), 10);',
      '});',
      '',
    ].join('\n'),
  });

  // Real in-process Pi CLI driver using `fauxProvider` (`allowModelNetwork: false`) and the REAL `extensions/modulator.ts`!
  const fauxPiCli = join(root, 'faux-pi-cli.mjs');
  writeFileSync(
    fauxPiCli,
    `#!/usr/bin/env node
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHostPi } from ${JSON.stringify(HOST_PI_URL)};

const args = process.argv.slice(2);
const extensions = [];
const skills = [];
const flags = {};
let modelSpec = 'openrouter-meta/meta/muse-ember-1.1';
const ValueFlags = new Set([
  '--mode', '--tools', '-e', '--skill', '--model', '--thinking',
  '--modulator-engine', '--modulator-mode', '--modulator-stack',
  '--modulator-role', '--modulator-spec', '--modulator-profile',
  '--modulator-sha256', '--modulator-config',
]);
let prompt = '';
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-e') { extensions.push(args[++i]); continue; }
  if (a === '--skill') { skills.push(args[++i]); continue; }
  if (a === '--model') { modelSpec = args[++i]; continue; }
  if (a === '--modulator-no-review') { flags['modulator-no-review'] = true; continue; }
  if (a.startsWith('--modulator-') && ValueFlags.has(a)) {
    flags[a.slice(2)] = args[++i];
    continue;
  }
  if (ValueFlags.has(a)) { i++; continue; }
  if (a.startsWith('--')) continue;
  prompt = a;
}

const slash = modelSpec.indexOf('/');
const providerName = slash > 0 ? modelSpec.slice(0, slash) : 'openrouter-meta';
const modelId = slash > 0 ? modelSpec.slice(slash + 1) : modelSpec;

const { piAgent, piAi } = await loadHostPi();
const agentDir = mkdtempSync(join(tmpdir(), 'faux-pi-agent-'));

const offered = (ctx) => ctx.messages.flatMap((m) => m.toolsAdded ?? []).map((t) => t.name ?? t);
const isReviewer = (ctx) => offered(ctx).length === 0 || offered(ctx).includes('modulator_review_diff');
const lastText = (ctx) => JSON.stringify(ctx.messages.at(-1) ?? '');

function findWorkbenchDir() {
  const base = join(process.env.MODULATOR_STATE_DIR, 'modulator-v2-scratch');
  for (const ent of readdirSync(base, { withFileTypes: true })) {
    if (ent.isDirectory()) return join(base, ent.name, 'workbench');
  }
  throw new Error('workbench directory not provisioned under MODULATOR_STATE_DIR');
}

function findOffloadedArtifactPath(ctx) {
  const full = JSON.stringify(ctx.messages);
  const m = full.match(/(\\/[^"'\\\\\\s]+\\/modulator-v2-scratch\\/[^"'\\\\\\s]+\\/artifacts\\/[^"'\\\\\\s]+)/);
  return m ? m[1] : null;
}

let step = 0;
const faux = piAi.fauxProvider({ provider: providerName, models: [{ id: modelId, reasoning: true }] });
const costs = new WeakMap();
const handler = (ctx) => {
  if (isReviewer(ctx)) {
    costs.set(ctx, 0.0011);
    return piAi.fauxAssistantMessage(JSON.stringify({ verdict: 'pass', findings: [] }));
  }
  costs.set(ctx, 0.0015);
  step += 1;
  if (step === 1) {
    return piAi.fauxAssistantMessage([
      piAi.fauxToolCall('read', { path: 'src/clamp.mjs' }),
      piAi.fauxToolCall('read', { path: 'test/clamp.test.mjs' }),
    ], { stopReason: 'toolUse' });
  }
  if (step === 2) {
    return piAi.fauxAssistantMessage([
      piAi.fauxToolCall('modulator_artifact', {
        kind: 'matrix',
        payload: JSON.stringify({
          requirements: [
            { id: 'R1', clause: 'throw RangeError when lo > hi', edge_or_fault_cases: ['lo greater than hi throws RangeError'], planned_test_file: 'test/clamp.test.mjs', verification_command: 'npm test' },
            { id: 'R2', clause: 'preserve normal clamping within bounds', edge_or_fault_cases: ['clamps within range'], planned_test_file: 'test/clamp.test.mjs', verification_command: 'npm test' },
          ],
        }),
      }),
    ], { stopReason: 'toolUse' });
  }
  if (step === 3) {
    return piAi.fauxAssistantMessage([
      piAi.fauxToolCall('write', {
        path: 'src/clamp.mjs',
        content: 'export function clamp(v, lo, hi) {\\n  if (lo > hi) throw new RangeError("lo > hi");\\n  return Math.min(Math.max(v, lo), hi);\\n}\\n',
      }),
      piAi.fauxToolCall('write', {
        path: 'test/clamp.test.mjs',
        content: [
          "import test from 'node:test';",
          "import assert from 'node:assert/strict';",
          "import { clamp } from '../src/clamp.mjs';",
          "test('clamps within range', () => {",
          '  assert.equal(clamp(5, 0, 10), 5);',
          '  assert.equal(clamp(-2, 0, 10), 0);',
          '  assert.equal(clamp(15, 0, 10), 10);',
          '});',
          "test('lo greater than hi throws RangeError', () => {",
          '  assert.throws(() => clamp(5, 10, 0), RangeError);',
          '});',
          '',
        ].join('\\n'),
      }),
    ], { stopReason: 'toolUse' });
  }
  if (step === 4) {
    // Emit >70KB / >600 lines from bash to trigger offload-large-output into v2-state/.../artifacts!
    return piAi.fauxAssistantMessage([
      piAi.fauxToolCall('bash', {
        command: 'node -e "for (let i = 0; i < 900; i++) console.log(\\'LOG_LINE_\\' + i + \\'_\\' + \\'x\\'.repeat(90));"',
      }),
    ], { stopReason: 'toolUse' });
  }
  if (step === 5) {
    const wb = findWorkbenchDir();
    const artifact = findOffloadedArtifactPath(ctx);
    const calls = [
      piAi.fauxToolCall('write', {
        path: join(wb, 'probe.mjs'),
        content: "import assert from 'node:assert/strict';\\nassert.equal(1 + 1, 2);\\n",
      }),
    ];
    if (artifact) {
      calls.push(piAi.fauxToolCall('read', { path: artifact, offset: 1, limit: 20 }));
    }
    return piAi.fauxAssistantMessage(calls, { stopReason: 'toolUse' });
  }
  if (step === 6) {
    const wb = findWorkbenchDir();
    return piAi.fauxAssistantMessage([
      piAi.fauxToolCall('bash', { command: \`node "\${join(wb, 'probe.mjs')}" && npm test\` }),
    ], { stopReason: 'toolUse' });
  }
  if (step === 7) {
    return piAi.fauxAssistantMessage([
      piAi.fauxToolCall('modulator_complete_build', { summary: 'Added lo > hi RangeError check and tests.' }),
    ], { stopReason: 'toolUse' });
  }
  return piAi.fauxAssistantMessage('Completed.');
};
faux.setResponses(Array(20).fill(handler));
const price = (send) => (model, context, options) => {
  const source = send(model, context, options);
  const stream = piAi.createAssistantMessageEventStream();
  (async () => {
    for await (const ev of source) {
      const msg = ev.message ?? ev.error;
      if (msg && costs.has(context)) msg.usage.cost = { ...msg.usage.cost, total: costs.get(context) };
      stream.push(ev);
    }
    stream.end();
  })();
  return stream;
};

const modelRuntime = await piAgent.ModelRuntime.create({
  authPath: join(agentDir, 'auth.json'),
  modelsPath: null,
  allowModelNetwork: false,
});
modelRuntime.registerNativeProvider({
  ...faux.provider,
  stream: price(faux.provider.stream),
  streamSimple: price(faux.provider.streamSimple),
});

const resourceLoader = new piAgent.DefaultResourceLoader({
  cwd: process.cwd(),
  agentDir,
  noExtensions: true,
  noSkills: true,
  additionalExtensionPaths: extensions,
  additionalSkillPaths: skills,
});
await resourceLoader.reload();
if (resourceLoader.getExtensions().errors.length > 0) {
  console.error(resourceLoader.getExtensions().errors);
  process.exit(2);
}

const { session } = await piAgent.createAgentSession({
  cwd: process.cwd(),
  agentDir,
  modelRuntime,
  resourceLoader,
  model: modelRuntime.getModel(providerName, modelId),
  sessionManager: piAgent.SessionManager.inMemory(),
});
for (const [k, v] of Object.entries(flags)) session.extensionRunner.setFlagValue(k, v);
await session.bindExtensions({ mode: 'json' });
session.subscribe((ev) => {
  process.stdout.write(JSON.stringify(ev) + '\\n');
});
try {
  await session.prompt(prompt);
} finally {
  rmSync(agentDir, { recursive: true, force: true });
}
`,
    'utf8',
  );
  chmodSync(fauxPiCli, 0o755);

  const tasksFile = join(root, 'tasks.json');
  writeFileSync(
    tasksFile,
    JSON.stringify({
      tasks: [
        {
          name: 'seam-clamp',
          role: 'build',
          repo: './starter',
          prompt: 'Throw RangeError in src/clamp.mjs when lo > hi and add tests in test/clamp.test.mjs.',
          check: 'npm test',
        },
      ],
    }),
  );

  const outDir = join(root, 'out');
  execFileSync(
    process.execPath,
    [
      AB_SCRIPT,
      'run',
      '--tasks',
      tasksFile,
      '--model',
      'openrouter-meta/meta/muse-ember-1.1',
      '--engine',
      'v2',
      '--arms',
      'p2-default-pack',
      '--pi',
      fauxPiCli,
      '--out',
      outDir,
    ],
    { encoding: 'utf8' },
  );

  const runDir = join(outDir, 'seam-clamp', 'p2-default-pack-1');
  const result = JSON.parse(readFileSync(join(runDir, 'result.json'), 'utf8'));
  assert.equal(result.graderPassed, true);
  assert.equal(result.contaminationAudit.clean, true, JSON.stringify(result.contaminationAudit));
  assert.deepEqual(result.contaminationAudit.suspiciousCalls, []);
  assert.equal(result.pass, true);
  assert.equal(result.selfReview.outcome, 'reviewed');
  assert.ok(result.acted['offload-large-output'] >= 1, `expected offload-large-output in acted: ${JSON.stringify(result.acted)}`);
  assert.ok(existsSync(join(runDir, 'v2-state', 'f0.patch')));
  const abRows = readFileSync(join(runDir, 'v2-state', 'ab-build.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  assert.ok(abRows.some((r) => r.type === 'activated'));
  assert.ok(abRows.some((r) => r.type === 'review' && r.verdict === 'pass'));
  assert.ok(abRows.some((r) => r.type === 'finish' && r.accepted === true));
});

test('Full-profile DeepSeek marathoner lifecycle ($0): composes requirement-interaction-gate -> f0 snapshot -> review needs-fix -> repair-repro-before-edit -> rothermel repair scope hold -> independent follow-up review pass', async (t) => {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'pi-full-deepseek-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));

  const repo = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const agentDir = join(outer, 'agent');
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(agentDir, { recursive: true });

  const specPath = join(outer, 'spec.md');
  writeFileSync(
    specPath,
    [
      '# Quota Ledger Specification',
      '1. `deposit(units)` adds positive integer units to available balance.',
      '2. `withdraw(units)` deducts units from available balance without allowing overdraft.',
      '3. `snapshot()` records a monotonic checkpoint version counter and current balance.',
    ].join('\n'),
    'utf8',
  );

  initGitRepo(repo, {
    'package.json': JSON.stringify({ name: 'quota-ledger', type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
    'src/ledger.mjs': [
      'export function createLedger(initial = 10) {',
      '  let balance = initial;',
      '  return {',
      '    balance: () => balance,',
      '    deposit(units) { balance += units; return balance; },',
      '    withdraw(units) { balance -= units; return balance; },',
      '  };',
      '}',
      '',
    ].join('\n'),
    'test/ledger.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { createLedger } from '../src/ledger.mjs';",
      "test('initial balance matches constructor', () => {",
      '  const l = createLedger(10);',
      '  assert.equal(l.balance(), 10);',
      '});',
      '',
    ].join('\n'),
  });

  const prevEnv = {
    PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
    MODULATOR_STATE_DIR: process.env.MODULATOR_STATE_DIR,
    MODULATOR_USER_CONFIG: process.env.MODULATOR_USER_CONFIG,
    PI_MODULATOR_AB_STAGE: process.env.PI_MODULATOR_AB_STAGE,
  };
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.MODULATOR_STATE_DIR = stateDir;
  process.env.MODULATOR_USER_CONFIG = '';
  process.env.PI_MODULATOR_AB_STAGE = 'build';

  try {
    const reviewerRouter = createScriptedReviewerRouter([
      {
        verdict: 'needs-fix',
        findings: [
          {
            severity: 'blocking',
            path: 'src/ledger.mjs',
            line: 6,
            summary: 'withdraw(units) allows exceeding remaining balance without throwing when units > balance.',
            harm: 'Calling withdraw(20) on a ledger with balance 10 drives balance negative (-10), violating overdraft protection.',
            evidence: 'src/ledger.mjs:6: `withdraw(units) { balance -= units; return balance; }` subtracts unconditionally.',
          },
        ],
      },
      { verdict: 'pass', findings: [] },
    ]);

    const builderSteps = [
      // 1. Read spec and repo files
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('read', { path: specPath }),
            piAi.fauxToolCall('read', { path: 'src/ledger.mjs' }),
            piAi.fauxToolCall('read', { path: 'test/ledger.test.mjs' }),
          ],
          { stopReason: 'toolUse' },
        ),
      // 2. Record 3-requirement matrix with distinctive method names
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('modulator_artifact', {
              kind: 'matrix',
              payload: JSON.stringify({
                requirements: [
                  { id: 'R1', clause: 'deposit adds positive integer units to balance', edge_or_fault_cases: ['deposit adds units'], planned_test_file: 'test/ledger.test.mjs', verification_command: 'node --test test/ledger.test.mjs' },
                  { id: 'R2', clause: 'withdraw deducts units from balance', edge_or_fault_cases: ['withdraw deducts units'], planned_test_file: 'test/ledger.test.mjs', verification_command: 'node --test test/ledger.test.mjs' },
                  { id: 'R3', clause: 'snapshot records monotonic checkpoint version counter', edge_or_fault_cases: ['snapshot increments version'], planned_test_file: 'test/ledger.test.mjs', verification_command: 'node --test test/ledger.test.mjs' },
                ],
              }),
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      // 3. Implement snapshot, writing ONLY isolated single-operation unit tests first (so requirement-interaction-gate fires!)
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('write', {
              path: 'src/ledger.mjs',
              content: [
                'export function createLedger(initial = 10) {',
                '  let balance = initial;',
                '  let version = 0;',
                '  return {',
                '    deposit(units) { balance += units; return balance; },',
                '    withdraw(units) { balance -= units; return balance; },',
                '    snapshot() { version += 1; return { version }; },',
                '    balance: () => balance,',
                '  };',
                '}',
                '',
              ].join('\n'),
            }),
            piAi.fauxToolCall('write', {
              path: 'test/ledger.test.mjs',
              content: [
                "import test from 'node:test';",
                "import assert from 'node:assert/strict';",
                "import { createLedger } from '../src/ledger.mjs';",
                "test('initial balance matches constructor', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.balance(), 10);',
                '});',
                "test('deposit adds units', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.deposit(4), 14);',
                '});',
                "test('withdraw deducts units', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.withdraw(3), 7);',
                '});',
                "test('snapshot increments version', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.snapshot().version, 1);',
                '});',
                '',
              ].join('\n'),
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      // 4. Run full module test suite + record certification
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'node --test test/ledger.test.mjs' })], { stopReason: 'toolUse' }),
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('modulator_artifact', {
              kind: 'certification',
              payload: JSON.stringify({
                verified_requirements: [
                  { req_id: 'R1', status: 'verified', last_run_passed: true, last_run_command: 'node --test test/ledger.test.mjs', verified_cases: [{ case: 'deposit adds units', test_file: 'test/ledger.test.mjs', test_name: 'deposit adds units' }] },
                  { req_id: 'R2', status: 'verified', last_run_passed: true, last_run_command: 'node --test test/ledger.test.mjs', verified_cases: [{ case: 'withdraw deducts units', test_file: 'test/ledger.test.mjs', test_name: 'withdraw deducts units' }] },
                  { req_id: 'R3', status: 'verified', last_run_passed: true, last_run_command: 'node --test test/ledger.test.mjs', verified_cases: [{ case: 'snapshot increments version', test_file: 'test/ledger.test.mjs', test_name: 'snapshot increments version' }] },
                ],
                baseline_tests_intact: true,
              }),
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      // 5. First finish attempt -> held by `requirement-interaction-gate` (and snapshots f0.patch!)
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', { summary: 'Initial implementation' })], { stopReason: 'toolUse' }),
      // 6. Add cross-requirement lifecycle interaction test (deposit -> withdraw -> snapshot -> deposit -> snapshot!) + re-read spec
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('read', { path: specPath }),
            piAi.fauxToolCall('write', {
              path: 'test/ledger.test.mjs',
              content: [
                "import test from 'node:test';",
                "import assert from 'node:assert/strict';",
                "import { createLedger } from '../src/ledger.mjs';",
                "test('initial balance matches constructor', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.balance(), 10);',
                '});',
                "test('deposit adds units', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.deposit(4), 14);',
                '});',
                "test('withdraw deducts units', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.withdraw(3), 7);',
                '});',
                "test('snapshot increments version', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.snapshot().version, 1);',
                '});',
                "test('deposit withdraw and repeated snapshot lifecycle interaction', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.deposit(5), 15);',
                '  assert.equal(l.withdraw(4), 11);',
                '  assert.equal(l.snapshot().version, 1);',
                '  assert.equal(l.deposit(2), 13);',
                '  assert.equal(l.snapshot().version, 2);',
                '});',
                '',
              ].join('\n'),
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'node --test test/ledger.test.mjs' })], { stopReason: 'toolUse' }),
      // 7. Second finish attempt -> passes pre-review gates -> triggers Isolated Review #1 (`needs-fix`)!
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', { summary: 'Added interaction test' })], { stopReason: 'toolUse' }),
      // 8. In Repair Round 1: try editing `src/ledger.mjs` BEFORE reproducing -> blocked by `repair-repro-before-edit`!
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('edit', {
              path: 'src/ledger.mjs',
              edits: [
                {
                  oldText: 'withdraw(units) { balance -= units; return balance; },',
                  newText: 'withdraw(units) { if (units > balance) throw new RangeError("insufficient"); balance -= units; return balance; },',
                },
              ],
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      // 9. Run an executable failing reproduction probe first, then apply the fix + test, then run ONLY a narrowed `--test-name-pattern` filter!
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('bash', {
              command: 'node --input-type=module -e "import assert from \'node:assert/strict\'; import { createLedger } from \'./src/ledger.mjs\'; const l = createLedger(5); l.withdraw(9); assert.ok(l.balance() >= 0);"',
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('write', {
              path: 'src/ledger.mjs',
              content: [
                'export function createLedger(initial = 10) {',
                '  let balance = initial;',
                '  let version = 0;',
                '  return {',
                '    deposit(units) { balance += units; return balance; },',
                '    withdraw(units) {',
                '      if (units > balance) throw new RangeError("insufficient");',
                '      balance -= units;',
                '      return balance;',
                '    },',
                '    snapshot() { version += 1; return { version, balance }; },',
                '    balance: () => balance,',
                '  };',
                '}',
                '',
              ].join('\n'),
            }),
            piAi.fauxToolCall('write', {
              path: 'test/ledger.test.mjs',
              content: [
                "import test from 'node:test';",
                "import assert from 'node:assert/strict';",
                "import { createLedger } from '../src/ledger.mjs';",
                "test('initial balance matches constructor', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.balance(), 10);',
                '});',
                "test('deposit adds units', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.deposit(4), 14);',
                '});',
                "test('withdraw deducts units and rejects overdraft', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.withdraw(3), 7);',
                '  assert.throws(() => l.withdraw(9), RangeError);',
                '});',
                "test('snapshot increments version', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.snapshot().version, 1);',
                '});',
                "test('deposit withdraw and repeated snapshot lifecycle interaction', () => {",
                '  const l = createLedger(10);',
                '  assert.equal(l.deposit(5), 15);',
                '  assert.equal(l.withdraw(4), 11);',
                '  assert.equal(l.snapshot().version, 1);',
                '  assert.equal(l.deposit(2), 13);',
                '  assert.equal(l.snapshot().version, 2);',
                '});',
                '',
              ].join('\n'),
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      // 10. Run ONLY a narrowed `--test-name-pattern` test during repair -> `rothermel-verify` repair-scope hold must demand unfiltered rerun!
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('bash', {
              command: 'node --test --test-name-pattern="overdraft" test/ledger.test.mjs',
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      () =>
        piAi.fauxAssistantMessage(
          [piAi.fauxToolCall('modulator_complete_build', { summary: 'Fixed overdraft', fixed_findings: [1] })],
          { stopReason: 'toolUse' },
        ),
      // 11. Run unfiltered `node --test test/ledger.test.mjs`, re-certify, and complete build -> Review #2 (`pass`)!
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'node --test test/ledger.test.mjs' })], { stopReason: 'toolUse' }),
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('modulator_artifact', {
              kind: 'certification',
              payload: JSON.stringify({
                verified_requirements: [
                  { req_id: 'R1', status: 'verified', last_run_passed: true, last_run_command: 'node --test test/ledger.test.mjs', verified_cases: [{ case: 'deposit adds units', test_file: 'test/ledger.test.mjs', test_name: 'deposit adds units' }] },
                  { req_id: 'R2', status: 'verified', last_run_passed: true, last_run_command: 'node --test test/ledger.test.mjs', verified_cases: [{ case: 'withdraw deducts units', test_file: 'test/ledger.test.mjs', test_name: 'withdraw deducts units and rejects overdraft' }] },
                  { req_id: 'R3', status: 'verified', last_run_passed: true, last_run_command: 'node --test test/ledger.test.mjs', verified_cases: [{ case: 'snapshot increments version', test_file: 'test/ledger.test.mjs', test_name: 'snapshot increments version' }] },
                ],
                baseline_tests_intact: true,
              }),
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      () =>
        piAi.fauxAssistantMessage(
          [piAi.fauxToolCall('modulator_complete_build', { summary: 'Fixed overdraft and verified full suite', fixed_findings: [1] })],
          { stopReason: 'toolUse' },
        ),
      () => piAi.fauxAssistantMessage('All done.'),
    ];

    const faux = piAi.fauxProvider({ provider: 'deepseek', models: [{ id: 'deepseek-flash', reasoning: true }] });
    const pricedProvider = reviewerRouter.route(faux, builderSteps);

    const modelRuntime = await piAgent.ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'),
      modelsPath: null,
      allowModelNetwork: false,
    });
    modelRuntime.registerNativeProvider(pricedProvider);

    const resourceLoader = new piAgent.DefaultResourceLoader({
      cwd: repo,
      agentDir,
      noExtensions: true,
      noSkills: true,
      additionalExtensionPaths: [EXTENSION],
      additionalSkillPaths: [SKILLS_DIR],
    });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, []);

    const { session } = await piAgent.createAgentSession({
      cwd: repo,
      agentDir,
      modelRuntime,
      resourceLoader,
      model: modelRuntime.getModel('deepseek', 'deepseek-flash'),
      sessionManager: piAgent.SessionManager.inMemory(),
    });
    session.extensionRunner.setFlagValue('modulator-engine', 'v2');
    session.extensionRunner.setFlagValue('modulator-mode', 'active');
    session.extensionRunner.setFlagValue('modulator-role', 'build');
    session.extensionRunner.setFlagValue('modulator-spec', specPath);
    await session.bindExtensions({ mode: 'json' });

    const toolResults = [];
    const reminders = [];
    session.subscribe((ev) => {
      if (ev.type === 'message_end' && ev.message.role === 'toolResult') {
        const text = (ev.message.content ?? []).map((b) => b.text ?? '').join('\n');
        toolResults.push({ toolName: ev.message.toolName, isError: Boolean(ev.message.isError), text, details: ev.message.details ?? {} });
      } else if (ev.type === 'message_end' && ev.message.role === 'custom' && ev.message.customType === 'modulator-reminder') {
        const text = typeof ev.message.content === 'string'
          ? ev.message.content
          : (ev.message.content ?? []).map((b) => b.text ?? '').join('\n');
        reminders.push(text);
      }
    });

    await session.prompt('Implement freeze() and balance protections per spec.md.');

    const finishes = toolResults.filter((r) => r.toolName === 'modulator_complete_build');
    assert.equal(finishes.length, 4, finishes.map((f) => `${f.isError}:${f.text.slice(0, 120)}`).join('\n---\n'));

    // Finish 1: held by `requirement-interaction-gate`
    assert.equal(finishes[0].isError, true);
    assert.match(finishes[0].text, /requirement-interaction-gate/);
    assert.ok(existsSync(join(stateDir, 'f0.patch')), 'f0.patch must be captured on first finish attempt');

    // Finish 2: reached Isolated Review #1 -> `needs-fix`
    assert.equal(finishes[1].isError, true);
    assert.equal(finishes[1].details.reviewResult?.verdict, 'needs-fix');

    // Premature repair edit before reproduction triggered `repair-repro-before-edit` steer reminder
    assert.ok(
      reminders.some((t) => /\[repair-repro-before-edit\].*src\/ledger\.mjs/.test(t)),
      `expected repair-repro-before-edit steer reminder in: ${JSON.stringify(reminders)}`,
    );

    // Finish 3: held by `rothermel-verify` because `--test-name-pattern` narrowed the earlier full module run
    assert.equal(finishes[2].isError, true);
    assert.match(finishes[2].text, /Rothermel post-edit verification/);

    // Finish 4: accepted after full rerun + Independent Follow-up Review #2 (`pass`)
    assert.equal(finishes[3].isError, false);
    assert.equal(finishes[3].details.reviewResult?.verdict, 'pass');
    assert.equal(reviewerRouter.seenPrompts.length, 2);
    assert.match(reviewerRouter.seenPrompts[1], /independent follow-up audit after a repair round/);
    assert.doesNotMatch(reviewerRouter.seenPrompts[1], /allows exceeding remaining balance/);

    const records = createRecordStore({ stateDir, repoPath: repo }).readAll();
    assert.ok(records.length > 0);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('Full-profile Muse Ember 1.1 sprinter lifecycle ($0): composes reconstructed-verification-evidence hold -> workbench probe -> review needs-fix -> repair without marathoner repro block -> independent follow-up review pass', async (t) => {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'pi-full-ember-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));

  const repo = join(outer, 'repo');
  const stateDir = join(outer, 'state');
  const agentDir = join(outer, 'agent');
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(agentDir, { recursive: true });

  initGitRepo(repo, {
    'package.json': JSON.stringify({ name: 'ember-slug', type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
    'src/slug.mjs': 'export function toSlug(s) {\n  return String(s).trim().toLowerCase().replace(/\\s+/g, "-");\n}\n',
    'test/slug.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { toSlug } from '../src/slug.mjs';",
      "test('converts spaces to hyphens', () => {",
      '  assert.equal(toSlug("Hello World"), "hello-world");',
      '});',
      '',
    ].join('\n'),
  });

  const prevEnv = {
    PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
    MODULATOR_STATE_DIR: process.env.MODULATOR_STATE_DIR,
    MODULATOR_USER_CONFIG: process.env.MODULATOR_USER_CONFIG,
    PI_MODULATOR_AB_STAGE: process.env.PI_MODULATOR_AB_STAGE,
  };
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.MODULATOR_STATE_DIR = stateDir;
  process.env.MODULATOR_USER_CONFIG = '';
  process.env.PI_MODULATOR_AB_STAGE = 'build';

  try {
    const reviewerRouter = createScriptedReviewerRouter([
      {
        verdict: 'needs-fix',
        findings: [
          {
            severity: 'blocking',
            path: 'src/slug.mjs',
            line: 2,
            summary: 'toSlug leaves leading and trailing hyphens intact when punctuation sits at string boundaries.',
            harm: 'toSlug("---hello---") returns "-hello-" instead of stripping boundary hyphens.',
            evidence: 'src/slug.mjs:2: `replace(/[^a-z0-9]+/g, "-")` does not trim leading/trailing `-`.',
          },
        ],
      },
      { verdict: 'pass', findings: [] },
    ]);

    const findWorkbench = () => {
      const base = join(stateDir, 'modulator-v2-scratch');
      for (const ent of readdirSync(base, { withFileTypes: true })) {
        if (ent.isDirectory()) return join(base, ent.name, 'workbench');
      }
      throw new Error('Ember workbench directory was not provisioned');
    };

    const builderSteps = [
      // 1. Batched read
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('read', { path: 'src/slug.mjs' }),
            piAi.fauxToolCall('read', { path: 'test/slug.test.mjs' }),
          ],
          { stopReason: 'toolUse' },
        ),
      // 2. Record matrix with 2 distinct obligations (R1 spaces, R2 unicode diacritics)
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('modulator_artifact', {
              kind: 'matrix',
              payload: JSON.stringify({
                requirements: [
                  { id: 'R1', clause: 'convert spaces to lowercase hyphens', edge_or_fault_cases: ['converts spaces to hyphens'], planned_test_file: 'test/slug.test.mjs', verification_command: 'node --test test/slug.test.mjs' },
                  { id: 'R2', clause: 'strip unicode diacritics via NFKD normalization', edge_or_fault_cases: ['strips unicode diacritics accented characters'], planned_test_file: 'test/slug.test.mjs', verification_command: 'node --test test/slug.test.mjs' },
                ],
              }),
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      // 3. Edit production code + test R1 only (omitting R2's unicode diacritics obligation in the edited test file!)
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('write', {
              path: 'src/slug.mjs',
              content: 'export function toSlug(s) {\n  return String(s).normalize("NFKD").replace(/[\\u0300-\\u036f]/g, "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");\n}\n',
            }),
            piAi.fauxToolCall('write', {
              path: 'test/slug.test.mjs',
              content: [
                "import test from 'node:test';",
                "import assert from 'node:assert/strict';",
                "import { toSlug } from '../src/slug.mjs';",
                "test('converts spaces to hyphens', () => {",
                '  assert.equal(toSlug("Hello World"), "hello-world");',
                '  assert.equal(toSlug("Two   Spaces"), "two-spaces");',
                '});',
                '',
              ].join('\n'),
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'node --test test/slug.test.mjs' })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', { summary: 'Normalized diacritics' })], { stopReason: 'toolUse' }),
      // 4. Add repository test covering R2 + standalone workbench probe
      () => {
        const wb = findWorkbench();
        return piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('write', {
              path: 'test/slug.test.mjs',
              content: [
                "import test from 'node:test';",
                "import assert from 'node:assert/strict';",
                "import { toSlug } from '../src/slug.mjs';",
                "test('converts spaces to hyphens', () => {",
                '  assert.equal(toSlug("Hello World"), "hello-world");',
                '});',
                "test('strips unicode diacritics accented characters', () => {",
                '  assert.equal(toSlug("Café Crème"), "cafe-creme");',
                '});',
                '',
              ].join('\n'),
            }),
            piAi.fauxToolCall('write', {
              path: join(wb, 'probe.mjs'),
              content: "import assert from 'node:assert/strict';\nassert.ok(true);\n",
            }),
          ],
          { stopReason: 'toolUse' },
        );
      },
      () => {
        const wb = findWorkbench();
        return piAi.fauxAssistantMessage(
          [piAi.fauxToolCall('bash', { command: `node "${join(wb, 'probe.mjs')}" && node --test test/slug.test.mjs` })],
          { stopReason: 'toolUse' },
        );
      },
      // 5. Complete build -> Isolated Review #1 returns `needs-fix`
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_build', { summary: 'Verified unicode diacritics' })], { stopReason: 'toolUse' }),
      // 6. Sprinter does NOT have marathoner `repair-repro-before-edit`, so direct repair edit proceeds unblocked!
      () =>
        piAi.fauxAssistantMessage(
          [
            piAi.fauxToolCall('write', {
              path: 'src/slug.mjs',
              content: 'export function toSlug(s) {\n  return String(s).normalize("NFKD").replace(/[\\u0300-\\u036f]/g, "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");\n}\n',
            }),
            piAi.fauxToolCall('write', {
              path: 'test/slug.test.mjs',
              content: [
                "import test from 'node:test';",
                "import assert from 'node:assert/strict';",
                "import { toSlug } from '../src/slug.mjs';",
                "test('converts spaces to hyphens', () => {",
                '  assert.equal(toSlug("Hello World"), "hello-world");',
                '});',
                "test('strips unicode diacritics accented characters and trims boundary hyphens', () => {",
                '  assert.equal(toSlug("Café Crème"), "cafe-creme");',
                '  assert.equal(toSlug("---hello---"), "hello");',
                '});',
                '',
              ].join('\n'),
            }),
          ],
          { stopReason: 'toolUse' },
        ),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'node --test test/slug.test.mjs' })], { stopReason: 'toolUse' }),
      () =>
        piAi.fauxAssistantMessage(
          [piAi.fauxToolCall('modulator_complete_build', { summary: 'Trimmed boundary hyphens', fixed_findings: [1] })],
          { stopReason: 'toolUse' },
        ),
      () => piAi.fauxAssistantMessage('Completed.'),
    ];

    const faux = piAi.fauxProvider({ provider: 'openrouter-meta', models: [{ id: 'meta/muse-ember-1.1', reasoning: true }] });
    const pricedProvider = reviewerRouter.route(faux, builderSteps);

    const modelRuntime = await piAgent.ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'),
      modelsPath: null,
      allowModelNetwork: false,
    });
    modelRuntime.registerNativeProvider(pricedProvider);

    const resourceLoader = new piAgent.DefaultResourceLoader({
      cwd: repo,
      agentDir,
      noExtensions: true,
      noSkills: true,
      additionalExtensionPaths: [EXTENSION],
      additionalSkillPaths: [SKILLS_DIR],
    });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, []);

    const { session } = await piAgent.createAgentSession({
      cwd: repo,
      agentDir,
      modelRuntime,
      resourceLoader,
      model: modelRuntime.getModel('openrouter-meta', 'meta/muse-ember-1.1'),
      sessionManager: piAgent.SessionManager.inMemory(),
    });
    session.extensionRunner.setFlagValue('modulator-engine', 'v2');
    session.extensionRunner.setFlagValue('modulator-mode', 'active');
    session.extensionRunner.setFlagValue('modulator-role', 'build');
    await session.bindExtensions({ mode: 'json' });

    const toolResults = [];
    const reminders = [];
    session.subscribe((ev) => {
      if (ev.type === 'message_end' && ev.message.role === 'toolResult') {
        const text = (ev.message.content ?? []).map((b) => b.text ?? '').join('\n');
        toolResults.push({ toolName: ev.message.toolName, isError: Boolean(ev.message.isError), text, details: ev.message.details ?? {} });
      } else if (ev.type === 'message_end' && ev.message.role === 'custom' && ev.message.customType === 'modulator-reminder') {
        const text = typeof ev.message.content === 'string'
          ? ev.message.content
          : (ev.message.content ?? []).map((b) => b.text ?? '').join('\n');
        reminders.push(text);
      }
    });

    await session.prompt('Collapse consecutive punctuation into hyphens in toSlug().');

    const finishes = toolResults.filter((r) => r.toolName === 'modulator_complete_build');
    assert.equal(finishes.length, 3, finishes.map((f) => `${f.isError}:${f.text.slice(0, 120)}`).join('\n---\n'));

    // Finish 1: held by `reconstructed-verification-evidence` (`obligation-verification`)
    assert.equal(finishes[0].isError, true);
    assert.match(finishes[0].text, /obligation-verification/);

    // Finish 2: reached Isolated Review #1 -> `needs-fix`
    assert.equal(finishes[1].isError, true);
    assert.equal(finishes[1].details.reviewResult?.verdict, 'needs-fix');

    // Sprinter repair write was NOT nagged or blocked by marathoner `repair-repro-before-edit`
    assert.equal(toolResults.some((r) => r.toolName === 'write' && r.isError), false);
    assert.equal(reminders.some((t) => /repair-repro-before-edit/.test(t)), false);

    // Finish 3: accepted after Independent Follow-up Review #2 (`pass`)
    assert.equal(finishes[2].isError, false);
    assert.equal(finishes[2].details.reviewResult?.verdict, 'pass');
    assert.equal(reviewerRouter.seenPrompts.length, 2);
    assert.match(reviewerRouter.seenPrompts[1], /independent follow-up audit after a repair round/);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
