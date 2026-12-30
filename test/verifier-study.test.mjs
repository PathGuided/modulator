import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  parseControlSafeModelJson,
  parseModelJson,
  parseReviewVerdict,
} from '../src/adapters/pi/spawn-review.mjs';
import { captureStudyPreFinishPatch, piStudyOptions } from '../src/adapters/pi/study.mjs';
import { isGuardEnabled, resolveQuietBuildDisabledRules } from '../src/config/builtin-guards.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { discoverPacks } from '../src/packs/loader.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('parseModelJson and parseControlSafeModelJson', () => {
  it('preserves raw control bytes and regex escapes inside JSON string literals without discarding batches', () => {
    const raw = `\uFEFF[\n  {"input": "<p style=\\"\\\\a\t\x07\x1b\\">x</p>", "regex": "\\\\d+\\s*"}\n]`;
    assert.throws(() => JSON.parse(raw));

    const parsed = parseModelJson(raw);
    assert.equal(Array.isArray(parsed), true);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].input.includes('\t'), true);
    assert.equal(parsed[0].input.includes('\x07'), true);
    assert.equal(parsed[0].input.includes('\x1b'), true);
    assert.equal(parsed[0].regex, '\\d+\\s*');

    const safe = parseControlSafeModelJson(`<think>draft</think>\n\`\`\`json\n${raw}\n\`\`\``);
    assert.equal(safe.ok, true);
    assert.equal(safe.salvaged, false);
    assert.equal(safe.hadRawControls, true);
    assert.equal(safe.parseError, null);
    assert.equal(safe.value.length, 1);
  });

  it('salvages completed objects from truncated JSON arrays and reports parse errors explicitly', () => {
    const truncated = '[{"id": 1, "payload": "ok\x01"}, {"id": 2, "payload": "fine"}, {"id": 3, "payload": "cut';
    const res = parseControlSafeModelJson(truncated);
    assert.equal(res.ok, true);
    assert.equal(res.salvaged, true);
    assert.equal(res.value.length, 2);
    assert.equal(typeof res.parseError, 'string');

    const broken = parseControlSafeModelJson('not json at all');
    assert.equal(broken.ok, false);
    assert.equal(broken.value, null);
    assert.equal(typeof broken.parseError, 'string');
  });

  // node --test --test-name-pattern="fenced batches" test/verifier-study.test.mjs
  it('keeps literal thinking tags and completed outer objects in cut-off fenced batches', () => {
    const item = { text: 'Example </think> tag', details: [{ line: 1 }] };
    const json = JSON.stringify([item]);
    assert.deepEqual(parseControlSafeModelJson(json).value, [item]);
    const draft = '[{"draft":true}]\nOnly the JSON.</think:123>';
    assert.deepEqual(parseControlSafeModelJson(draft + json).value, [item]);
    assert.equal(parseControlSafeModelJson(draft + 'invalid answer').ok, false);
    const truncated = '<think>draft</think>\n```json\n' + json.slice(0, -1) + ', [{"id":2},';
    const result = parseControlSafeModelJson(truncated);
    assert.deepEqual(result.value, [item]);
    assert.equal(result.salvaged, true);
    assert.ok(result.parseError);
  });

  it('lets parseReviewVerdict accept verdicts containing raw control bytes in finding evidence', () => {
    const msg = {
      role: 'assistant',
      stopReason: 'stop',
      content: [{
        type: 'text',
        text: `{"verdict":"needs-fix","summary":"Raw tab in output","findings":[{"severity":"blocking","summary":"Tab output:\t\x07failed","file":"src/a.js","line":4}]}`,
      }],
    };
    const verdict = parseReviewVerdict(msg);
    assert.equal(verdict?.verdict, 'needs-fix');
    assert.equal(verdict?.findings.length, 1);
  });
});

describe('quiet build study preset and F0 pre-finish patch capture', () => {
  it('disables proactive build nudges, offloads, and self-review while retaining wire compatibility and reactive recovery', () => {
    const registry = createDefaultRegistry();
    const discovered = discoverPacks({
      repoPath: REPO_ROOT,
      stacks: ['typescript-node', 'python-pytest', 'go', 'rust', 'git'],
      detectStacks: false,
      registry,
    });
    const disabled = resolveQuietBuildDisabledRules(discovered.packs);

    for (const mustDisable of [
      'fresh-self-review',
      'batch-calls',
      'use-edit-tools',
      'offload-large-output',
      'shell-output-compact',
      'green-checkpoint',
      'diff-hygiene',
      'environment-facts',
      'fisheye-read',
      'hub-topology',
      'stuck-repair-tabu-ledger',
      'nonvacuous-test-guard',
      'rothermel-verify',
    ]) {
      assert.equal(disabled.includes(mustDisable), true, `Expected ${mustDisable} to be disabled in quiet preset`);
    }

    for (const mustRetain of [
      'block-root-traversal',
      'edit-mismatch',
      'missing-path',
      'recover-truncated-write',
      'limit-root-search-time',
      'limit-test-time',
      'limit-command-time',
      'ts-node-esm-import-extension',
      'git-push-rejected',
    ]) {
      assert.equal(disabled.includes(mustRetain), false, `Expected ${mustRetain} to remain enabled in quiet preset`);
    }

    assert.equal(isGuardEnabled('meta-strip-strict-tool-mode', { model: 'openrouter-meta/meta/muse-ember-1.1', disabledRules: disabled }), true);
    assert.equal(isGuardEnabled('esm-linker-facts', { model: 'deepseek/deepseek-flash', disabledRules: disabled }), true);
    assert.equal(isGuardEnabled('fisheye-read', { model: 'deepseek/deepseek-flash', disabledRules: disabled }), false);
    assert.equal(isGuardEnabled('stuck-repair-tabu-ledger', { model: 'deepseek/deepseek-flash', disabledRules: disabled }), false);
  });

  // node --test --test-name-pattern="roleless|sibling state" test/verifier-study.test.mjs
  it('silences roleless nudges while leaving review-only rules alone', () => {
    const disabled = resolveQuietBuildDisabledRules([{ rules: [
      { id: 'all-roles', when: { event: 'start' } },
      { id: 'review-only', when: { event: 'start', role: 'review' } },
    ] }]);
    assert.ok(disabled.includes('all-roles'));
    assert.ok(!disabled.includes('review-only'));
  });

  it('rejects sibling state inside the checkout when launched from a subdirectory', t => {
    const repo = mkdtempSync(join(tmpdir(), 'modulator-f0-root-'));
    t.after(() => rmSync(repo, { recursive: true, force: true }));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const cwd = join(repo, 'pkg');
    const stateDir = join(repo, 'state');
    mkdirSync(cwd);
    mkdirSync(stateDir);
    assert.throws(() => piStudyOptions({ cwd, stateDir, env: { PI_MODULATOR_AB_STAGE: 'build' } }), /state directory/);
    assert.match(captureStudyPreFinishPatch({ cwd, stateDir }).error, /outside checkout/);
  });

  // node --test --test-name-pattern="captures tracked" test/verifier-study.test.mjs
  it('captures tracked and untracked changes in state/f0.patch without modifying the builder Git index', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'modulator-f0-study-'));
    const repo = join(scratch, 'repo');
    const cleanClone = join(scratch, 'clone');
    const stateDir = join(scratch, 'state');
    mkdirSync(repo, { recursive: true });
    mkdirSync(stateDir, { recursive: true });
    const git = (cwd, ...args) =>
      execFileSync('git', args, {
        cwd,
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_OPTIONAL_LOCKS: '0',
        },
      });

    try {
      git(repo, 'init', '-q');
      writeFileSync(join(repo, 'index.js'), 'export const add = (a, b) => a;\n');
      writeFileSync(join(repo, 'limit.js'), 'export const limit = 1;\n');
      git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A');
      git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
      const baseSha = git(repo, 'rev-parse', 'HEAD').toString().trim();
      git(scratch, 'clone', '-q', repo, cleanClone);

      // Builder edits tracked file and adds untracked file + ignored .modulator folder
      writeFileSync(join(repo, 'index.js'), 'export const add = (a, b) => a + b;\n');
      // A same-size edit right after the commit has nearly the same file metadata.
      writeFileSync(join(repo, 'limit.js'), 'export const limit = 2;\n');
      mkdirSync(join(repo, 'src'), { recursive: true });
      writeFileSync(join(repo, 'src', 'extra.js'), 'export const mul = (a, b) => a * b;\n');
      mkdirSync(join(repo, '.modulator'), { recursive: true });
      writeFileSync(join(repo, '.modulator', 'local.json'), '{}\n');

      const study = piStudyOptions({
        stateDir,
        cwd: repo,
        env: { PI_MODULATOR_AB_STAGE: 'build' },
        preset: 'quiet',
      });
      const presetApplied = study.applyPreset({ packs: [], disabledRules: [], allowReviewCalls: true });
      assert.equal(presetApplied.allowReviewCalls, false);
      study.activated();
      study.hooks.onFirstFinishAttempt({ cwd: repo, baseSha, turn: 5, leafId: 'entry_f0' });
      // Second call is a no-op (only first finish attempt is F0)
      writeFileSync(join(repo, 'index.js'), 'export const add = (a, b) => a + b + 1;\n');
      study.hooks.onFirstFinishAttempt({ cwd: repo, baseSha, turn: 7, leafId: 'entry_f1' });

      // Builder checkout still has unstaged status (index untouched!)
      const status = git(repo, 'status', '--short').toString();
      assert.match(status, /^ M index\.js$/m);
      assert.match(status, /^\?\? src\/$/m);

      const f0PatchPath = join(stateDir, 'f0.patch');
      assert.equal(existsSync(f0PatchPath), true);
      execFileSync('git', ['apply', '--whitespace=nowarn', f0PatchPath], { cwd: cleanClone });
      assert.equal(readFileSync(join(cleanClone, 'index.js'), 'utf8'), 'export const add = (a, b) => a + b;\n');
      assert.equal(readFileSync(join(cleanClone, 'limit.js'), 'utf8'), 'export const limit = 2;\n');
      assert.equal(readFileSync(join(cleanClone, 'src', 'extra.js'), 'utf8'), 'export const mul = (a, b) => a * b;\n');
      assert.equal(existsSync(join(cleanClone, '.modulator')), false);

      const rows = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      assert.equal(rows[0].type, 'activated');
      assert.equal(rows[0].preset, 'quiet');
      assert.equal(rows[1].type, 'preset');
      assert.equal(rows.length, 2);

      const f0Snapshot = JSON.parse(readFileSync(join(stateDir, 'f0-snapshot.json'), 'utf8'));
      assert.equal(f0Snapshot.ok, true);
      assert.equal(f0Snapshot.turn, 5);
      assert.equal(f0Snapshot.leaf_id, 'entry_f0');
      assert.equal(f0Snapshot.patch, 'f0.patch');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
