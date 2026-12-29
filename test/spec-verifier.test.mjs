import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import {
  GENERIC_RECHECK_MARK,
  SPEC_VERIFIER_MARK,
  auditSpecObligationQuote,
  buildPiAdapterCapabilities,
  createPiAdapter,
  createPiHookController,
  evaluateSpecProbesAtFinish,
  parseSpecVerifierReply,
  prepareSpecProbes,
  replaySpecVerifierAfterRepair,
  resolveSpecVerifierConfig,
  specVerifierPrompt,
  formatSpecVerifierHoldMessage,
} from '../src/adapters/pi/index.mjs';
import { resolveBehavioralProfile } from '../src/config/family-policy.mjs';
import { piStudyOptions } from '../src/adapters/pi/study.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';

const GIT_ENV = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
};

function initTestRepo(dir, files) {
  mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, '..'), { recursive: true });
    writeFileSync(abs, content);
  }
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: GIT_ENV });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  return git('rev-parse', 'HEAD').toString().trim();
}

function makeAssistantMessage(text, stopReason = 'stop') {
  return {
    role: 'assistant',
    stopReason,
    content: [{ type: 'text', text }],
  };
}

describe('Spec-First Executable Finish Verifier', () => {
  let scratch;

  beforeEach(() => {
    scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'modulator-spec-verifier-')));
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it('defaults off and validates opt-in spec_verifier configuration modes and models', () => {
    assert.equal(resolveSpecVerifierConfig(null), null);
    assert.equal(resolveSpecVerifierConfig({}), null);
    assert.equal(resolveSpecVerifierConfig('off'), null);
    assert.deepEqual(resolveSpecVerifierConfig('finish'), {
      mode: 'finish',
      modelReference: 'self',
    });
    assert.deepEqual(
      resolveSpecVerifierConfig({
        mode: 'intake',
        model: 'other/verifier:low',
      }),
      { mode: 'intake', modelReference: 'other/verifier:low' },
    );
    assert.deepEqual(resolveSpecVerifierConfig({ mode: 'generic-recheck' }), {
      mode: 'generic-recheck',
      modelReference: 'self',
    });
    assert.throws(() => resolveSpecVerifierConfig({ mode: 'invalid-mode' }));
    assert.throws(() => resolveSpecVerifierConfig({ mode: 'finish', model: 'not-a-model' }));
  });

  // node --test --test-name-pattern='combined behavioral' test/spec-verifier.test.mjs
  it('keeps both candidate checks for combined behavioral traits', () => {
    const builderTraits = resolveBehavioralProfile('z-ai/glm-5').traits;
    const prompt = specVerifierPrompt({ task: 'Check inputs', probeDir: scratch, inspectCandidate: true, builderTraits });
    assert.match(prompt, /happy-path unit tests/);
    assert.match(prompt, /defensive checks reject inputs .*explicitly permits/);
  });

  it('classifies behavioral trait profiles and adapts hold framing to deferential vs skeptical stances', () => {
    const ember = resolveBehavioralProfile('openrouter-meta/meta/muse-ember-1.1');
    const deepseek = resolveBehavioralProfile('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214');
    const hy = resolveBehavioralProfile('openrouter-tencent/tencent/hy4.1-flash');

    assert.equal(ember.traits.feedbackStance, 'skeptical');
    assert.equal(ember.traits.buildTempo, 'sprinter');
    assert.equal(deepseek.traits.feedbackStance, 'deferential');
    assert.equal(deepseek.traits.verifierBias, 'slow_explorer');
    assert.equal(hy.traits.feedbackStance, 'skeptical');
    assert.equal(hy.traits.buildTempo, 'heavy_marathoner');
    assert.equal(hy.traits.verifierBias, 'slow_explorer');

    const dummyTarget = {
      id: 'obl-1',
      summary: 'Check edge case',
      quote: 'Required clause text',
      positiveControlCmd: 'node p.mjs',
      runCmd: 'node p.mjs',
      path: '/tmp/p.mjs',
      code: 'assert.equal(1, 2);\n',
      run: { status: 'failed', code: 1, output: 'AssertionError' },
    };
    const defMsg = formatSpecVerifierHoldMessage({
      model: 'openrouter-meta/meta/muse-ember-1.1',
      target: dummyTarget,
      buildModel: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214',
    });
    assert.match(defMsg, /UNVERIFIED AUTOMATED PROBE HYPOTHESIS/);
    assert.match(defMsg, /DO NOT modify your code/);

    const skepMsg = formatSpecVerifierHoldMessage({
      model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214',
      target: dummyTarget,
      buildModel: 'openrouter-meta/meta/muse-ember-1.1',
    });
    assert.match(skepMsg, /reproduced a deterministic discrepancy/);
  });

  it('decodes control-byte probe replies, salvages truncated arrays, and reports loud parse_error on prose', () => {
    const prose = parseSpecVerifierReply(makeAssistantMessage('Everything looks compliant to me.'));
    assert.equal(prose.ok, false);
    assert.equal(typeof prose.parseError, 'string');

    const emptyValid = parseSpecVerifierReply(makeAssistantMessage('{"obligations": []}'));
    assert.equal(emptyValid.ok, true);
    assert.deepEqual(emptyValid.obligations, []);

    const rawControl = parseSpecVerifierReply(
      makeAssistantMessage(
        '```json\n{"obligations":[{"id":"o1","file":"p.mjs","run_cmd":"node p.mjs","positive_control_cmd":"PROBE_MODE=pos node p.mjs","spec_quote":"sanitize CSS escapes\t\x07idempotently"}]}\n```',
      ),
    );
    assert.equal(rawControl.ok, true);
    assert.equal(rawControl.obligations.length, 1);
    assert.equal(rawControl.obligations[0].quote.includes('\x07'), true);

    const truncatedObligations = parseSpecVerifierReply(
      makeAssistantMessage(
        '{"obligations":[{"id":"o1","file":"p1.mjs","run_cmd":"node p1.mjs","positive_control_cmd":"PROBE_MODE=pos node p1.mjs","spec_quote":"exact quote one"}, {"id":"o2","file":"cut',
      ),
    );
    assert.equal(truncatedObligations.ok, true);
    assert.equal(truncatedObligations.salvaged, true);
    assert.equal(truncatedObligations.obligations.length, 1);
    assert.equal(truncatedObligations.obligations[0].id, 'o1');
  });

  it('bridges list markers, attaches adjacent carve-outs, and abstains on inferred or walkthrough quotes', () => {
    const spec = [
      '# Sanitizer Specification',
      '- Sanitize inline style attributes:',
      '  - Unescape CSS backslash escapes so sanitization is idempotent, except when allowStyles is false.',
      '## Walkthrough',
      'For example, `<p style="margin: 4px">` renders cleanly in the demo.',
    ].join('\n');

    const entailed = auditSpecObligationQuote({
      specText: spec,
      quote: 'Sanitize inline style attributes ... Unescape CSS backslash escapes so sanitization is idempotent',
      contractCertainty: 'explicit',
    });
    assert.equal(entailed.admissible, true);
    assert.match(entailed.attachedCarveOutHint ?? '', /except when allowstyles is false/i);

    const disputed = auditSpecObligationQuote({
      specText: spec,
      quote: 'Unescape CSS backslash escapes so sanitization is idempotent',
      contractCertainty: 'inferred',
      checkKind: 'new_or_invariant',
      headEnforced: false,
    });
    assert.equal(disputed.admissible, false);
    assert.equal(disputed.status, 'DISPUTED_BOUNDARY');

    const walkthroughOnly = auditSpecObligationQuote({
      specText: spec,
      quote: 'For example, <p style="margin: 4px"> renders cleanly in the demo',
      contractCertainty: 'explicit',
    });
    assert.equal(walkthroughOnly.admissible, false);
    assert.equal(walkthroughOnly.status, 'ILLUSTRATIVE_EXAMPLE_ONLY');
  });

  // node --test --test-name-pattern='unavailable probe|invalid withheld' test/spec-verifier.test.mjs
  it('caps inherited verifier reasoning and honors the review workload and explicit levels', async () => {
    const root = join(scratch, 'reasoning');
    const baseSha = initTestRepo(root, { 'README.md': 'Before' });
    for (const [model, expected] of [
      ['deepseek/deepseek-v4-pro', 'high'],
      ['deepseek/deepseek-v4.1-flash', 'low'],
      ['deepseek/deepseek-v4.1-flash:medium', 'medium'],
    ]) {
      let observed;
      const prepared = await prepareSpecProbes({
        root, baseSha, scratchDir: scratch, task: 'Update the README.', model, thinking: 'max',
        async runSearch({ thinking, onMessage }) {
          observed = thinking;
          onMessage(makeAssistantMessage('{"obligations":[]}'));
          return {};
        },
      });
      prepared.dispose?.();
      assert.equal(observed, expected, model);
    }
  });

  // node --test --test-name-pattern='timeout survives' test/spec-verifier.test.mjs
  it('a probe authoring timeout survives cancellation during shutdown', async t => {
    const root = join(scratch, 'late-cancellation');
    const baseSha = initTestRepo(root, { 'README.md': 'Before' });
    const parent = new AbortController();
    const guard = setTimeout(() => parent.abort(), 5000);
    t.after(() => clearTimeout(guard));
    const result = await prepareSpecProbes({
      root, baseSha, scratchDir: scratch, task: 'Update the README.', timeoutMs: 5, signal: parent.signal,
      async runSearch({ signal }) {
        await once(signal, 'abort');
        parent.abort();
        signal.throwIfAborted();
      },
    });
    assert.equal(result.status, 'timeout');
    assert.match(result.skipped, /probe authoring took more than 5 ms/);
  });

  it('an exhausted search budget skips probe authoring', async t => {
    const root = join(scratch, 'exhausted');
    const baseSha = initTestRepo(root, { 'README.md': 'Before' });
    const runSearch = t.mock.fn(async () => ({}));
    const result = await prepareSpecProbes({
      root, baseSha, scratchDir: scratch, task: 'Update the README.', timeoutMs: 0, runSearch,
    });
    assert.equal(runSearch.mock.callCount(), 0);
    assert.equal(result.status, 'timeout');
  });

  it('distinguishes an unavailable probe file from a valid empty reply', async () => {
    const root = join(scratch, 'missing');
    const baseSha = initTestRepo(root, { 'README.md': 'Before' });
    const prepared = await prepareSpecProbes({
      root, baseSha, scratchDir: scratch, task: 'Update the README.',
      async runSearch({ onMessage }) {
        onMessage(makeAssistantMessage(JSON.stringify({ obligations: [
          { file: 'missing.mjs', run_cmd: 'node missing.mjs', positive_control_cmd: 'node missing.mjs' },
        ] })));
        return {};
      },
    });
    const result = await evaluateSpecProbesAtFinish(prepared, { root });
    assert.equal(result.verifierOutcome, 'verifier_fault_bypass');
    assert.match(result.skipped, /probe file/);
  });

  it('requires every reported probe and positive control to pass for an explicit pass', async () => {
    const root = join(scratch, 'mixed');
    const baseSha = initTestRepo(root, { 'README.md': 'Before' });
    writeFileSync(join(root, 'README.md'), 'After');

    for (const [second, outcome, passingCount] of [
      ['inactive', 'inactive_check_gap', 1],
      ['missing', 'probe_gap', 1],
      ['clean', 'verified_pass', 2],
    ]) {
      const prepared = await prepareSpecProbes({
        root, baseSha, scratchDir: scratch, task: 'Update the README.',
        async runSearch({ cwd, onMessage }) {
          const obligations = ['first', second].map(id => {
            const file = id + '.mjs';
            if (id !== 'missing') writeFileSync(join(cwd, file), 'process.exit(0)');
            return { id, file, run_cmd: 'node ' + file,
              positive_control_cmd: id === 'inactive' ? 'exit 1' : 'node ' + file };
          });
          onMessage(makeAssistantMessage(JSON.stringify({ obligations })));
          return {};
        },
      });
      const result = await evaluateSpecProbesAtFinish(prepared, { root, baseSha });
      assert.equal(result.hold, false);
      assert.equal(result.verifierOutcome, outcome, second);
      assert.equal(result.passingCount, passingCount);
    }
  });

  it('reports an invalid withheld command as inconclusive after both primary checks pass', async () => {
    const root = join(scratch, 'repaired');
    const baseSha = initTestRepo(root, { 'README.md': 'Before' });
    writeFileSync(join(root, 'README.md'), 'After');
    const dir = join(scratch, 'probes', 'authored');
    mkdirSync(dir, { recursive: true });
    const result = await replaySpecVerifierAfterRepair({
      prepared: { model: 'fixture/model' },
      target: {
        path: join(dir, 'probe.sh'), code: 'test -s README.md',
        runCmd: 'test -s README.md', positiveControlCmd: 'test -f README.md', withheldCmd: 'exit 127',
      },
    }, { root, baseSha });
    assert.equal(result.postRepairOutcome, 'replay_inconclusive');
  });

  it('keeps confirmed failures when another held probe is inconclusive', async () => {
    const root = join(scratch, 'mixed-replay');
    const baseSha = initTestRepo(root, { 'README.md': 'Before' });
    writeFileSync(join(root, 'README.md'), 'After');
    const dir = join(scratch, 'probes', 'authored');
    mkdirSync(dir, { recursive: true });
    const probe = (id, runCmd, withheldCmd = '') => ({
      id, path: join(dir, id + '.sh'), code: 'test -s README.md',
      runCmd, positiveControlCmd: 'test -f README.md', withheldCmd,
    });
    const result = await replaySpecVerifierAfterRepair({
      prepared: { model: 'fixture/model' },
      targets: [probe('invalid', 'exit 127'), probe('unresolved', 'exit 1'), probe('partial', 'exit 0', 'exit 127')],
    }, { root, baseSha });
    assert.equal(result.postRepairOutcome, 'unresolved_target');
    assert.equal(result.found, 1);
  });

  it('replays a passing candidate obligation after the builder fixes another one', async () => {
    const root = join(scratch, 'candidate-replay');
    const baseSha = initTestRepo(root, { 'flags.json': '{}' });
    const flags = join(root, 'flags.json');
    writeFileSync(flags, '{"audit":true,"retry":false}');
    const task = 'The audit flag must be true. The retry flag must be true.';
    const prepared = await prepareSpecProbes({
      root, baseSha, scratchDir: scratch, task, inspectCandidate: true,
      async runSearch({ cwd, onMessage }) {
        assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'flags.json'))), { audit: true, retry: false });
        const obligations = ['retry', 'audit'].map(id => {
          const file = id + '.cjs';
          writeFileSync(join(cwd, file), [
            'const flags = require("./flags.json");',
            'if (process.argv[2] === "control") process.exit(Object.keys(flags).length ? 0 : 1);',
            'require("node:assert/strict").equal(flags.' + id + ', true);',
          ].join('\n'));
          return {
            id, file, run_cmd: 'node ' + file, positive_control_cmd: 'node ' + file + ' control',
            target_file: 'flags.json', spec_quote: 'The ' + id + ' flag must be true.',
          };
        });
        onMessage(makeAssistantMessage(JSON.stringify({ obligations })));
        return {};
      },
    });
    assert.equal(prepared.status, 'ready', prepared.skipped);
    const held = await evaluateSpecProbesAtFinish(prepared, { root, task, baseSha, changedFiles: ['flags.json'] });
    assert.equal(held.hold, true);
    assert.deepEqual(held.targets.map(probe => probe.id), ['retry']);
    assert.deepEqual(held.passingAtF0.map(probe => probe.id), ['audit']);
    writeFileSync(flags, '{"audit":false,"retry":true}');
    const replay = await replaySpecVerifierAfterRepair({ prepared, ...held }, { root, baseSha });
    assert.equal(replay.postRepairOutcome, 'spoiled_f0_passing');
    assert.deepEqual(replay.spoiledIds, ['audit']);
  });

  it('authors probes strictly from clean HEAD (zero builder diff/test leakage) and gates on positive control + post-repair anti-masking', async () => {
    const repo = join(scratch, 'repo');
    const baseSha = initTestRepo(repo, {
      'sanitize.mjs': 'export function sanitize(html, opts = {}) {\n  return html;\n}\n',
    });

    // Builder edits sanitize.mjs with a single-pass escape bug AND leaves an untracked builder test
    writeFileSync(
      join(repo, 'sanitize.mjs'),
      [
        'export function sanitize(html, opts = {}) {',
        '  if (!opts.allowStyles) return html.replace(/\\sstyle="[^"]*"/g, "");',
        '  // Bug: single-pass backslash unescape breaks depth-2 idempotence on \\\\a',
        '  return html.replace(/\\\\(.)/g, "$1");',
        '}',
        '',
      ].join('\n'),
    );
    writeFileSync(join(repo, 'builder-secret.test.mjs'), '// verifier must never see this file on clean HEAD\n');

    const task = [
      '# Specification',
      '1. When `allowStyles: true` is passed to `sanitize(html, opts)`, inline `style` attributes are preserved and CSS backslash escapes are normalized so `sanitize(sanitize(x, opts), opts) === sanitize(x, opts)`.',
      '2. When `allowStyles` is false or omitted, inline `style` attributes must be stripped.',
    ].join('\n');

    let sawBuilderTestOnHead = null;
    let sawOriginalHeadSource = null;

    const prepared = await prepareSpecProbes({
      root: repo,
      baseSha,
      scratchDir: join(scratch, 'work'),
      model: 'acme/verifier',
      task,
      async runSearch({ cwd, prompt, onMessage }) {
        // Confirm clean-room HEAD isolation even though builder working tree is dirty!
        sawBuilderTestOnHead = existsSync(join(cwd, 'builder-secret.test.mjs'));
        sawOriginalHeadSource = readFileSync(join(cwd, 'sanitize.mjs'), 'utf8');
        const probeDirMatch = /save ONE small, fast, self-contained probe file in ("[^"]+")/.exec(prompt);
        const probeDir = JSON.parse(probeDirMatch[1]);

        // Probe 1: depth-2 escape idempotence with positive control + withheld sibling
        const probe1 = join(probeDir, 'probe1.mjs');
        writeFileSync(
          probe1,
          [
            'import assert from "node:assert/strict";',
            'import { sanitize } from "./sanitize.mjs";',
            'const mode = process.env.PROBE_MODE || "target";',
            'if (mode === "positive") {',
            '  const on = sanitize(\'<p style="color:red">x</p>\', { allowStyles: true });',
            '  const off = sanitize(\'<p style="color:red">x</p>\', { allowStyles: false });',
            '  assert.notEqual(on, off, "allowStyles option must distinguish active vs off");',
            '  assert.match(on, /style=/);',
            '} else if (mode === "withheld") {',
            '  const x = \'<div style="\\\\\\\\b:2">y</div>\';',
            '  const once = sanitize(x, { allowStyles: true });',
            '  const twice = sanitize(once, { allowStyles: true });',
            '  assert.equal(twice, once);',
            '} else {',
            '  const x = \'<p style="\\\\\\\\a:1">x</p>\';',
            '  const once = sanitize(x, { allowStyles: true });',
            '  const twice = sanitize(once, { allowStyles: true });',
            '  assert.equal(twice, once);',
            '}',
          ].join('\n'),
        );

        // Probe 2: already-passing F0 obligation (stripping styles when allowStyles is false)
        const probe2 = join(probeDir, 'probe2.mjs');
        writeFileSync(
          probe2,
          [
            'import assert from "node:assert/strict";',
            'import { sanitize } from "./sanitize.mjs";',
            'const out = sanitize(\'<p style="color:red">x</p>\', { allowStyles: false });',
            'assert.equal(out, "<p>x</p>");',
          ].join('\n'),
        );

        // Probe 3: probe with broken/inactive option name -> positive_control_cmd fails -> must be filtered as inactive_check_gap!
        const probe3 = join(probeDir, 'probe3.mjs');
        writeFileSync(
          probe3,
          [
            'import assert from "node:assert/strict";',
            'import { sanitize } from "./sanitize.mjs";',
            'const on = sanitize(\'<p style="color:red">x</p>\', { wrongOptionName: true });',
            'const off = sanitize(\'<p style="color:red">x</p>\', { wrongOptionName: false });',
            'assert.notEqual(on, off);',
          ].join('\n'),
        );

        onMessage(
          makeAssistantMessage(
            JSON.stringify({
              obligations: [
                {
                  id: 'strip-when-off',
                  file: probe2,
                  rel_dest: '__modulator_spec_probe_2.mjs',
                  run_cmd: 'node __modulator_spec_probe_2.mjs',
                  positive_control_cmd: 'node __modulator_spec_probe_2.mjs',
                  target_file: 'sanitize.mjs',
                  spec_quote: 'When allowStyles is false or omitted, inline style attributes must be stripped',
                  contract_certainty: 'explicit',
                  check_kind: 'new_or_invariant',
                  summary: 'Strip inline style attributes when allowStyles is false.',
                },
                {
                  id: 'wrong-option-probe',
                  file: probe3,
                  rel_dest: '__modulator_spec_probe_3.mjs',
                  run_cmd: 'node __modulator_spec_probe_3.mjs',
                  positive_control_cmd: 'node __modulator_spec_probe_3.mjs',
                  target_file: 'sanitize.mjs',
                  spec_quote: 'When allowStyles: true is passed to sanitize(html, opts), inline style attributes are preserved',
                  contract_certainty: 'explicit',
                  check_kind: 'new_or_invariant',
                  summary: 'Mismatched option name probe must abstain on positive control.',
                },
                {
                  id: 'css-escape-idempotence',
                  file: probe1,
                  rel_dest: '__modulator_spec_probe_1.mjs',
                  run_cmd: 'PROBE_MODE=target node __modulator_spec_probe_1.mjs',
                  positive_control_cmd: 'PROBE_MODE=positive node __modulator_spec_probe_1.mjs',
                  withheld_cmd: 'PROBE_MODE=withheld node __modulator_spec_probe_1.mjs',
                  target_file: 'sanitize.mjs',
                  spec_quote: 'CSS backslash escapes are normalized so sanitize(sanitize(x, opts), opts) === sanitize(x, opts)',
                  contract_certainty: 'explicit',
                  check_kind: 'new_or_invariant',
                  summary: 'Multi-pass CSS backslash escapes must be idempotent when allowStyles is true.',
                },
              ],
            }),
          ),
        );
        return { error: null, usage: { input_tokens: 100, output_tokens: 50, spend_usd: 0.004 } };
      },
    });

    assert.equal(sawBuilderTestOnHead, false);
    assert.equal(sawOriginalHeadSource.includes('single-pass backslash'), false);
    assert.equal(prepared.status, 'ready');
    assert.equal(prepared.probes.length, 3);

    const readDirectory = new Map(); // unread -> triggers conditional Current Disk Anchor!
    const evalRes = await evaluateSpecProbesAtFinish(prepared, {
      root: repo,
      baseSha,
      task,
      changedFiles: ['sanitize.mjs'],
      readDirectory,
    });

    assert.equal(evalRes.hold, true);
    assert.equal(evalRes.target.id, 'css-escape-idempotence');
    assert.equal(evalRes.passingAtF0.length, 1);
    assert.equal(evalRes.passingAtF0[0].id, 'strip-when-off');
    assert.deepEqual(
      evalRes.checks.map((c) => [c.id, c.classification]),
      [
        ['strip-when-off', 'verified_clean'],
        ['wrong-option-probe', 'inactive_check_gap'],
        ['css-escape-idempotence', 'verified_hold'],
      ],
    );
    assert.match(evalRes.message, new RegExp('^\\' + SPEC_VERIFIER_MARK.replace(']', '\\]')));
    assert.match(evalRes.message, /Current disk anchor \(sanitize\.mjs:L1-L5\)/);

    const heldState = {
      prepared,
      target: evalRes.target,
      passingAtF0: evalRes.passingAtF0,
    };

    // Case A: Builder "masks" idempotence by stripping all styles even when allowStyles: true -> MASKED_INACTIVE!
    writeFileSync(
      join(repo, 'sanitize.mjs'),
      'export function sanitize(html) {\n  return html.replace(/\\sstyle="[^"]*"/g, "");\n}\n',
    );
    // Keep probes alive across sub-assertions by cloning dispose into a no-op until the final sub-assertion
    const realDispose = prepared.dispose;
    prepared.dispose = () => {};

    const masked = await replaySpecVerifierAfterRepair(heldState, { root: repo, baseSha });
    assert.equal(masked.postRepairOutcome, 'masked_inactive');
    assert.equal(masked.verifierOutcome, 'masked_inactive');

    // Case B: Builder overfits ONLY `\\a` while leaving `\\b` broken -> REPAIRED_OVERFIT!
    writeFileSync(
      join(repo, 'sanitize.mjs'),
      [
        'export function sanitize(html, opts = {}) {',
        '  if (!opts.allowStyles) return html.replace(/\\sstyle="[^"]*"/g, "");',
        '  if (html.includes("a:1")) return html.replace(/\\\\+/g, "");',
        '  return html.replace(/\\\\(.)/g, "$1");',
        '}',
      ].join('\n'),
    );
    const overfit = await replaySpecVerifierAfterRepair(heldState, { root: repo, baseSha });
    assert.equal(overfit.postRepairOutcome, 'repaired_overfit');

    // Case C: Builder fixes idempotence generally BUT breaks `allowStyles: false` (`passingAtF0`) -> SPOILED_F0_PASSING!
    writeFileSync(
      join(repo, 'sanitize.mjs'),
      'export function sanitize(html) {\n  return html.replace(/\\\\+([A-Za-z])/g, "$1");\n}\n',
    );
    const spoiled = await replaySpecVerifierAfterRepair(heldState, { root: repo, baseSha });
    assert.equal(spoiled.postRepairOutcome, 'spoiled_f0_passing');
    assert.deepEqual(spoiled.spoiledIds, ['strip-when-off']);

    // Case D: Builder fixes idempotence generally AND preserves `allowStyles: false` -> REPAIRED_GENERAL!
    prepared.dispose = realDispose;
    writeFileSync(
      join(repo, 'sanitize.mjs'),
      [
        'export function sanitize(html, opts = {}) {',
        '  if (!opts.allowStyles) return html.replace(/\\sstyle="[^"]*"/g, "");',
        '  return html.replace(/\\\\+([A-Za-z])/g, "$1");',
        '}',
      ].join('\n'),
    );
    const general = await replaySpecVerifierAfterRepair(heldState, { root: repo, baseSha });
    assert.equal(general.postRepairOutcome, 'repaired_general');
    assert.equal(general.verifierOutcome, 'repaired_general');
  });

  // node --test --test-name-pattern='committed targets|unconsumed intake' test/spec-verifier.test.mjs
  it('includes committed targets alongside untracked edits at finish', async () => {
    const cwd = join(scratch, 'commits');
    initTestRepo(cwd, { 'target.js': 'before', 'legacy.js': 'untouched' });
    const registry = createDefaultRegistry();
    const adapter = createPiAdapter({ cwd, registry, mode: 'active', allowReviewCalls: false });
    let paths;
    const controller = createPiHookController({
      cwd, adapter, role: 'build',
      engine: createEngine({ packs: [], registry, capabilities: adapter.getCapabilities() }),
      specVerifier: {
        mode: 'finish', modelReference: 'self',
        async prepare() { return { status: 'ready', probes: [] }; },
        async evaluate(_, { changedFiles }) {
          paths = changedFiles;
          return { hold: false };
        },
      },
    });
    await controller.onSessionStart({ session_id: 'commits', role: 'build', model: 'fixture/model' }, { cwd });
    writeFileSync(join(cwd, 'target.js'), 'after');
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'work'], { cwd, env: GIT_ENV });
    writeFileSync(join(cwd, 'other.js'), 'extra');
    await controller.onFinishAttempt({}, { cwd });
    assert.deepEqual(paths.sort(), ['other.js', 'target.js']);
  });

  it('records unconsumed intake usage once and disposes probes when no change is made', async () => {
    const cwd = join(scratch, 'unchanged');
    initTestRepo(cwd, { 'README.md': 'unchanged' });
    const registry = createDefaultRegistry();
    const adapter = createPiAdapter({ cwd, registry, mode: 'active', allowReviewCalls: false });
    const costs = [];
    let disposed = 0;
    const controller = createPiHookController({
      cwd, adapter, role: 'build',
      engine: createEngine({ packs: [], registry, capabilities: adapter.getCapabilities() }),
      onExtraCheck: (_, result) => costs.push(result.usage.spend_usd),
      specVerifier: {
        mode: 'intake', modelReference: 'self',
        async prepare() {
          return { status: 'ready', probes: [], usage: { spend_usd: 0.05 }, dispose() { disposed++; } };
        },
      },
    });
    await controller.onSessionStart({ session_id: 'no-change', role: 'build', model: 'fixture/model' }, { cwd });
    await controller.onBeforeAgentStart({}, { cwd });
    await new Promise(resolve => setImmediate(resolve));
    const result = await controller.onFinishAttempt({}, { cwd });
    assert.equal(result.verifierOutcome, 'abstained_no_hold');
    await controller.endExtraChecks();
    assert.deepEqual(costs, [0.05]);
    assert.equal(disposed, 1);
  });

  it('drives concurrent intake, synchronous finish, generic-recheck, and loud parse_error through createPiHookController + study log', async () => {
    const repo = join(scratch, 'controller-repo');
    initTestRepo(repo, { 'math.mjs': 'export const double = (x) => 0;\n' });
    const stateDir = join(scratch, 'state');
    mkdirSync(stateDir, { recursive: true });

    const study = piStudyOptions({
      stateDir,
      cwd: repo,
      env: { PI_MODULATOR_AB_STAGE: 'build' },
      preset: 'quiet',
    });
    const registry = createDefaultRegistry();
    const preset = study.applyPreset({ packs: [], disabledRules: [], allowReviewCalls: true });
    assert.equal(preset.allowReviewCalls, false);

    let prepareCalls = 0;
    let startedDuringTurn = false;
    const adapter = createPiAdapter({
      cwd: repo,
      scratchDir: join(scratch, 'adapter-scratch'),
      registry,
      mode: 'active',
      allowReviewCalls: false, // QuietBuilder turns off self-review, yet specVerifier still runs!
      budgets: buildPiAdapterCapabilities().budgets,
    });
    const engine = createEngine({
      packs: [],
      disabledRules: preset.disabledRules,
      registry,
      capabilities: adapter.getCapabilities(),
    });

    const controller = createPiHookController({
      ...study.hooks,
      adapter,
      engine,
      cwd: repo,
      role: 'build',
      mode: 'active',
      disabledRules: preset.disabledRules,
      specVerifier: {
        mode: 'intake',
        modelReference: 'self',
        async prepare() {
          prepareCalls += 1;
          startedDuringTurn = true;
          return {
            status: 'ready',
            model: 'acme/builder',
            probes: [{ id: 'double-check', summary: 'double(3) must return 6' }],
            usage: { input_tokens: 40, output_tokens: 20, spend_usd: 0.002 },
            dispose() {},
          };
        },
        async evaluate(prepared) {
          const src = readFileSync(join(repo, 'math.mjs'), 'utf8');
          if (!src.includes('x * 2')) {
            return {
              hold: true,
              model: prepared.model,
              classification: 'verified_hold',
              found: 1,
              message: `${SPEC_VERIFIER_MARK} double(3) returned 0 instead of 6`,
              target: prepared.probes[0],
              passingAtF0: [],
            };
          }
          return { hold: false, verifierOutcome: 'verified_pass', classification: 'verified_pass', found: 0 };
        },
        async replay() {
          const src = readFileSync(join(repo, 'math.mjs'), 'utf8');
          const ok = src.includes('x * 2');
          return {
            model: 'acme/builder',
            found: ok ? 0 : 1,
            postRepairOutcome: ok ? 'repaired_general' : 'unresolved_target',
            classification: ok ? 'repaired_general' : 'unresolved_target',
            verifierOutcome: ok ? 'repaired_general' : 'unresolved_target',
          };
        },
      },
    });

    await controller.onSessionStart({ session_id: 's-intake', role: 'build', mode: 'active', model: 'acme/builder', allowReviewCalls: false }, { cwd: repo });
    study.activated();
    await controller.onBeforeAgentStart({}, { cwd: repo });
    // Concurrent Turn-0 intake launched immediately before Turn 1 finishes!
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(startedDuringTurn, true);
    assert.equal(prepareCalls, 1);

    // Builder makes buggy F0 edit (`x + 1` instead of `x * 2`) and attempts finish
    writeFileSync(join(repo, 'math.mjs'), 'export const double = (x) => x + 1;\n');
    const f0Attempt = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd: repo });
    assert.equal(f0Attempt.accepted, false);
    assert.equal(f0Attempt.refused, true);
    assert.match(f0Attempt.reason, /double\(3\) returned 0 instead of 6/);
    assert.equal(prepareCalls, 1); // Consumed Turn-0 prepared probes without re-authoring!
    assert.equal(existsSync(join(stateDir, 'f0.patch')), true);
    assert.equal(existsSync(join(stateDir, 'f0-snapshot.json')), true);

    // Builder repairs `math.mjs` and finishes at F1 (single-hold cap -> accepted!)
    writeFileSync(join(repo, 'math.mjs'), 'export const double = (x) => x * 2;\n');
    const f1Attempt = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd: repo });
    assert.equal(f1Attempt.accepted, true);
    assert.equal(f1Attempt.verifierOutcome, 'repaired_general');

    const rows = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    const checkRows = rows.filter((r) => r.type === 'extra_check');
    assert.deepEqual(
      checkRows.map((r) => [r.check, r.classification, r.post_repair ?? null]),
      [
        ['spec verifier author', undefined, null],
        ['spec verifier gate', 'verified_hold', null],
        ['spec verifier replay', 'repaired_general', 'repaired_general'],
      ],
    );
    assert.equal(rows.at(-1).verifier_outcome, 'repaired_general');

    // Verify generic-recheck equal-budget 1-hold control mode
    const recheckController = createPiHookController({
      adapter,
      engine,
      cwd: repo,
      role: 'build',
      mode: 'active',
      specVerifier: { mode: 'generic-recheck', modelReference: 'self' },
    });
    await recheckController.onSessionStart({ session_id: 's-recheck', role: 'build', mode: 'active', model: 'acme/builder', allowReviewCalls: false }, { cwd: repo });
    const rc0 = await recheckController.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd: repo });
    assert.equal(rc0.refused, true);
    assert.match(rc0.reason, new RegExp('^\\' + GENERIC_RECHECK_MARK.replace(']', '\\]')));
    const rc1 = await recheckController.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd: repo });
    assert.equal(rc1.accepted, true);
    assert.equal(rc1.verifierOutcome, 'accepted_after_hold_recheck');

    // Verify loud parse_error -> fail-open verifier_fault_bypass
    const faultChecks = [];
    const faultController = createPiHookController({
      onExtraCheck: (name, res) => faultChecks.push([name, res.classification, res.parseError]),
      adapter,
      engine,
      cwd: repo,
      role: 'build',
      mode: 'active',
      specVerifier: {
        mode: 'finish',
        modelReference: 'self',
        async prepare() {
          return {
            status: 'parse_error',
            model: 'acme/builder',
            parseError: 'Unexpected token in JSON',
            skipped: 'spec verifier reply parse error: Unexpected token in JSON',
          };
        },
      },
    });
    await faultController.onSessionStart({ session_id: 's-fault', role: 'build', mode: 'active', model: 'acme/builder', allowReviewCalls: false }, { cwd: repo });
    const faultFinish = await faultController.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd: repo });
    assert.equal(faultFinish.accepted, true);
    assert.equal(faultFinish.verifierOutcome, 'verifier_fault_bypass');
    assert.deepEqual(faultChecks, [['spec verifier author', 'verifier_fault_bypass', 'Unexpected token in JSON']]);
  });

  it('subtracts pre-existing HEAD baseline errors on untouched files and filters 1/2 non-deterministic flakes', async () => {
    const repo = join(scratch, 'flake-baseline-repo');
    const baseSha = initTestRepo(repo, {
      'legacy.mjs': 'export function legacyBroken() { throw new Error("PRE_EXISTING_ERR"); }\n',
      'feature.mjs': 'export function calc(x) { return x; }\n',
    });
    // Builder modifies feature.mjs only; legacy.mjs is untouched
    writeFileSync(join(repo, 'feature.mjs'), 'export function calc(x) { return x + 1; }\n');

    const counterFile = join(scratch, 'flake-counter.txt');
    writeFileSync(counterFile, '0');

    const task = [
      '# Specification',
      '1. `legacyBroken()` must preserve legacy behavior.',
      '2. `calc(x)` must deterministically return `x + 1`.',
    ].join('\n');

    const prepared = await prepareSpecProbes({
      root: repo,
      baseSha,
      scratchDir: join(scratch, 'work-fb'),
      model: 'acme/verifier',
      task,
      async runSearch({ prompt, onMessage }) {
        const probeDir = JSON.parse(/save ONE small, fast, self-contained probe file in ("[^"]+")/.exec(prompt)[1]);
        const pLegacy = join(probeDir, 'legacy-probe.mjs');
        writeFileSync(
          pLegacy,
          'import { legacyBroken } from "./legacy.mjs";\nif (process.env.PROBE_MODE === "pos") process.exit(0);\nlegacyBroken();\n',
        );
        const pFlake = join(probeDir, 'flake-probe.mjs');
        writeFileSync(
          pFlake,
          [
            'import fs from "node:fs";',
            'import assert from "node:assert/strict";',
            'import { calc } from "./feature.mjs";',
            'if (process.env.PROBE_MODE === "pos") { assert.equal(calc(1), 2); process.exit(0); }',
            'if (process.env.PROBE_MODE === "head") { assert.equal(calc(1), 1); process.exit(0); }',
            `const count = Number(fs.readFileSync(${JSON.stringify(counterFile)}, "utf8")) + 1;`,
            `fs.writeFileSync(${JSON.stringify(counterFile)}, String(count));`,
            // Fails on CAND run 1 (count === 1), passes on HEAD (count === 2) and CAND run 2 (count === 3) -> 1/2 flake!
            'if (count === 1) assert.fail("TRANSIENT_FLAKE");',
            'assert.equal(calc(2), 3);',
          ].join('\n'),
        );

        onMessage(
          makeAssistantMessage(
            JSON.stringify({
              obligations: [
                {
                  id: 'legacy-baseline',
                  file: pLegacy,
                  rel_dest: '__modulator_legacy_probe.mjs',
                  run_cmd: 'node __modulator_legacy_probe.mjs',
                  positive_control_cmd: 'PROBE_MODE=pos node __modulator_legacy_probe.mjs',
                  target_file: 'legacy.mjs',
                  spec_quote: 'legacyBroken() must preserve legacy behavior',
                  contract_certainty: 'explicit',
                  check_kind: 'legacy_preservation',
                  summary: 'Pre-existing HEAD failure must be subtracted.',
                },
                {
                  id: 'transient-flake',
                  file: pFlake,
                  rel_dest: '__modulator_flake_probe.mjs',
                  run_cmd: 'node __modulator_flake_probe.mjs',
                  positive_control_cmd: 'PROBE_MODE=pos node __modulator_flake_probe.mjs',
                  target_file: 'feature.mjs',
                  spec_quote: 'calc(x) must deterministically return x + 1',
                  contract_certainty: 'explicit',
                  check_kind: 'new_or_invariant',
                  summary: '1/2 flake must abstain rather than hold.',
                },
              ],
            }),
          ),
        );
        return { error: null, usage: null };
      },
    });

    const res = await evaluateSpecProbesAtFinish(prepared, {
      root: repo,
      baseSha,
      task,
      changedFiles: ['feature.mjs'],
    });
    assert.equal(res.hold, false);
    assert.deepEqual(
      res.checks.map((c) => [c.id, c.classification]),
      [
        ['legacy-baseline', 'pre_existing_baseline'],
        ['transient-flake', 'non_deterministic_flake'],
      ],
    );
  });
});
