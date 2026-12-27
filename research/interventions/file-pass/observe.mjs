import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startModulator } from '../../../src/harness/modulator.mjs';
import { buildProtocol } from '../../../src/harness/behavior-protocol.mjs';
import { notices } from './detect.mjs';

export const file = 'test/contract.test.mjs';
const task = [1, 2, 3].map(i => '- REQ-' + i + ': Handle a different input.').join('\n');
export async function observe({ title, filter, reporter, body = 'normal', path = file }) {
  assert.equal(process.versions.node, '24.9.0');
  assert(/^(?:spec|tap)$/.test(reporter) && /^[\w ().|^-]+$/.test(filter));
  assert(/^test\/[a-z-]+\.test\.mjs$/.test(path));
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'file-pass-')));
  try {
    const cwd = join(root, 'repo');
    mkdirSync(join(cwd, 'test'), { recursive: true });
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '-q');
    writeFileSync(join(cwd, 'policy.mjs'), 'export const limit = 2;\n');
    const check = 'assert.equal(limit, 3); writeFileSync("../ran", "yes");';
    writeFileSync(join(cwd, path), [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { writeFileSync } from "node:fs";',
      'import { limit } from "../policy.mjs";',
      body === 'top' ? 'assert.equal(limit, 3);' : '',
      'test(' + JSON.stringify(title) + ', () => { ' + check + ' });',
      'test("unrelated defaults", () => assert.equal(typeof limit, "number"));',
    ].join('\n'));
    git('add', '.');
    const tree = git('write-tree').toString().trim();
    git('update-ref', 'HEAD', git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
      'commit-tree', tree, '-m', 'Initialize the contract and its test').toString().trim());
    writeFileSync(join(cwd, 'policy.mjs'), 'export const limit = 3;\n');
    const { controller, events } = await startModulator({
      role: 'build', mode: 'active', cwd, repoPath: cwd, fileTools: true,
      model: 'mistralai/mistral-5-nano', sessionId: 'selector', stacks: [],
      stateDir: join(root, 'state'), scratchDir: join(root, 'scratch'),
      reviewDepth: 0, reviewRunner() { assert.fail(); }, onWarning: console.error,
    });
    const protocol = buildProtocol(task, cwd);
    const command = "node --test --test-reporter=" + reporter + " --test-name-pattern='" + filter + "' " + path;
    const event = { toolName: 'bash', toolCallId: 'verify', input: { command } };
    await controller.onTurnStart();
    assert(!(await controller.onToolCall(event))?.block);
    assert.equal(event.input.command, command);
    const before = protocol.before(command);
    const text = execFileSync(process.execPath, ['--test', '--test-reporter=' + reporter,
      '--test-name-pattern=' + filter, path], { cwd, encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined, NODE_TEST_CONTEXT: undefined, NODE_OPTIONS: undefined } });
    const change = await controller.onToolResult({ ...event, exitCode: 0, isError: false,
      cancelled: false, timedOut: false, content: [{ type: 'text', text }] });
    const result = events.at(-1);
    assert.equal(result.type, 'tool_result');
    assert.equal(result.command, command);
    assert.equal(result.exit_code, 0);
    protocol.after(command, before, result, { text, truncated: false });
    const credited = Boolean(protocol.assess('Checked TASK: ' + command).checks);
    const notes = notices(command, text);
    const delivery = change?.content?.map(b => b.text).join('\n') ?? text;
    assert.equal(notes.stock, /\[modulator: (?:vacuous-test-run|masked-test-exit-code)/.test(delivery));
    return { command, text, exit: result.exit_code, notes, credited,
      passed: result.observations.test_runs?.[0]?.passed === true, ran: existsSync(join(root, 'ran')) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
