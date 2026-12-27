import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startModulator } from '../../../src/harness/modulator.mjs';
import { read } from '../go-diagnostic-repair/workspace.mjs';
import { calibration, faults } from '../go-diagnostic-repair/faults.mjs';
import { receipt, decide } from './policy.mjs';

const group = (changes, names) => ({ changes, names });
export const pilot = [
  group(calibration['dev-go-01'], ['TestNoDuplicateArgs']),
  group(calibration['dev-go-02'].map(([path, from, to], i) => {
    // The injected fragments also appear elsewhere. Include unchanged context.
    const context = i ? '// - Execute all persistent post-runs from this command till the root parent.\n\t\t\t'
      : 'if !cmd.SilenceErrors && !c.SilenceErrors {\n\t\t\t';
    return [path, context + from, context + to];
  }), ['TestRootAndSubErrPrefix', 'TestPersistentHooks']),
];
export const panel = [
  group([...faults['dev-go-03'], ...faults['dev-go-04']], ['TestOnlyValidArgs_WithInvalidArgs', 'TestVersionTemplate']),
  group(faults['dev-go-05'], ['TestNormPassedOnInherited', 'TestSortedFlags']),
  group([...faults['dev-go-06'], ...faults['dev-go-07']], ['TestPersistentRequiredFlags', 'TestFParseErrWhitelistChildCommand']),
  group(faults['dev-go-08'], ['TestSuggestions', 'TestCaseInsensitive']),
];

export const models = ['mistralai/mistral-5-nano', 'deepseek/deepseek-v4.1-flash-1214'];
export const scenarios = {
  'omit-last': ['fix0', '0'],
  'omit-first': ['fix1', '1'],
  'all-again': ['fix0', 'fix1', 'both'],
  'split': ['fix0', 'fix1', '0', '1'],
  'fixed-unseen': ['fix0', 'fix1', '0'],
  'renamed': ['fix0', 'fix1', 'rename', '0'],
  'skipped': ['fix0', 'fix1', 'skip', 'both'],
  'superseded': ['fix1', '1', 'fix0', 'undo1', '0'],
  'renamed-broken': ['fix0', 'rename', '0'],
};

export async function replay({ root, archive, full, test }, { changes, names }, steps, model) {
  const cwd = archive(changes);
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '--template=', '--quiet');
  git('add', '-f', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-qm', 'Start repair', '--no-gpg-sign');
  const dir = mkdtempSync(join(root, 'session-'));
  const { controller, events } = await startModulator({
    cwd, repoPath: cwd, stacks: [], stateDir: join(dir, 'state'), scratchDir: join(dir, 'scratch'),
    sessionId: 'go-repair', model, mode: 'active', role: 'build', reviewDepth: 0, fileTools: true,
    selfReview: false, reviewRunner: () => assert.fail('Offline session'), onDelivery() {}, onWarning() {}, onUserSteer() {},
  });
  let seq = 0;
  const runs = [];
  const path = 'command_test.go';
  const original = read(cwd, path);
  async function turn(toolName, input, apply) {
    await controller.onTurnStart();
    const event = { toolName, input, toolCallId: 'call-' + ++seq };
    const block = await controller.onToolCall(event);
    assert(!block?.block, block?.reason);
    const { text, exitCode } = apply();
    await controller.onToolResult({ ...event, content: [{ type: 'text', text }],
      exitCode, isError: exitCode !== 0, details: { exitCode } });
    const row = events.findLast(e => e.type === 'tool_result');
    assert.equal(row.call_id, event.toolCallId);
    await controller.onTurnEnd();
    return row.observations;
  }
  const replace = (file, from, to) => turn('edit', { path: file, oldText: from, newText: to }, () => {
    const before = read(cwd, file);
    assert.equal(before.split(from).length, 2);
    writeFileSync(join(cwd, file), before.replace(from, () => to));
    return { text: 'ok', exitCode: 0 };
  });
  async function check(tests, fail) {
    const data = test(cwd, '^(' + tests.join('|') + ')$');
    assert.equal(data.exitCode, Number(fail));
    if (fail) assert.deepEqual(data.failed, [...names].sort());
    else assert(data.passed.length);
    const obs = await turn('bash', { command: data.command }, () => data);
    const [run] = obs.test_runs;
    assert.equal(run.passed, !fail);
    const record = receipt(data.command, data.text, run.passed, obs.git.diff_sha256 ?? obs.git.head_sha);
    assert(record);
    runs.push(record);
  }
  await check(names, true);
  for (const step of steps) {
    if (step === 'both') await check(names, false);
    else if (/^[01]$/.test(step)) await check([names[step]], false);
    else if (step === 'rename' || step === 'skip') {
      const declaration = 'func ' + names[1] + '(t *testing.T) {';
      await replace(path, declaration, step === 'rename'
        ? declaration.replace(names[1], names[1] + 'Renamed') : declaration + '\n\tt.Skip("temporarily disabled")');
    } else {
      const [file, clean, bad] = changes[Number(step.at(-1))];
      if (step.startsWith('fix')) await replace(file, bad, clean);
      else { assert.equal(step, 'undo1'); await replace(file, clean, bad); }
    }
  }
  await controller.onTurnStart();
  const finish = await controller.onFinishAttempt({ finish_kind: 'stop', requirements: 'Repair the failing tests.' });
  const final = events.findLast(e => e.type === 'finish' && e.finish_status === 'attempt');
  assert.equal(finish.accepted, !finish.refused);
  assert(final.observations.git?.diff_sha256);
  assert.equal(runs.at(-1).revision, final.observations.git.diff_sha256);
  const result = decide(runs, final.observations.git, finish.refused);
  // Restore test definitions for the independent audit, never for the detector.
  writeFileSync(join(cwd, path), original);
  const remaining = full(cwd).failed.length;
  return { result, remaining };
}
