import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPiAdapter, createPiHookController } from '../../../src/adapters/pi/index.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { testCaseName, testCheckKey } from '../../../src/shell-command.mjs';

const labels = ['mistralai/mistral-5-nano', 'deepseek/deepseek-v4.1-flash-1214'];
const valid = 'end > now';
const mutants = ['end >= now', 'true', 'now > end'];
const source = expression => 'export const live = (end, now) => ' + expression + ';\n';

function run(cwd, scenario, index) {
  const pkg = scenario.packages[index];
  const local = scenario.local?.[index];
  const args = ['--test', '--test-reporter=spec'];
  if (scenario.flags?.[index]) args.push('--test-concurrency=1');
  args.push(local ? 'expiry.test.mjs' : pkg + '/expiry.test.mjs');
  const command = (local ? 'cd ' + pkg + ' && ' : '') + 'node ' + args.join(' ');
  const child = spawnSync(process.execPath, args, { cwd: local ? join(cwd, pkg) : cwd, encoding: 'utf8' });
  if (child.error) throw child.error;
  const text = child.stdout + child.stderr;
  const passed = child.status === 0;
  assert.ok(child.status === 0 || child.status === 1);
  assert.match(text, passed ? /✔ /u : /✖ /u);
  return { command, passed, text };
}

function workspace(name, packages) {
  const cwd = mkdtempSync(join(tmpdir(), 'check-identity-'));
  for (const pkg of new Set(packages)) {
    mkdirSync(join(cwd, pkg));
    writeFileSync(join(cwd, pkg, 'expiry.mjs'), source(valid));
    writeFileSync(join(cwd, pkg, 'expiry.test.mjs'), [
      "import {test} from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import {live} from './expiry.mjs';",
      "test('" + name + "', () => {",
      '  assert.equal(live(2, 2), false);',
      '  assert.equal(live(1, 2), false);',
      '  assert.equal(live(3, 2), true);',
      '});',
    ].join('\n'));
  }
  return cwd;
}

// Each session has two checks and at most two edited attempts. Only one
// reminder is possible, so neither the cooldown nor the third-attempt rule fires.
async function session(scenario, model) {
  const cwd = workspace(scenario.name, scenario.packages);
  try {
    const adapter = createPiAdapter({ mode: 'active', cwd, scratchDir: join(cwd, '.scratch') });
    const engine = createEngine({ packs: [], registry: createDefaultRegistry(), capabilities: adapter.getCapabilities() });
    const runs = [], messages = [];
    const controller = createPiHookController({
      adapter, cwd, role: 'build', onUserSteer: message => messages.push(message),
      engine: { ...engine, evaluate(event) {
        if (event.type === 'tool_result' && event.tool === 'bash') runs.push(...event.observations.test_runs);
        return engine.evaluate(event);
      } },
    });
    await controller.onSessionStart({ model, session_id: 'check-identity' });
    await controller.onBeforeAgentStart({});
    let seq = 0;
    async function tool(toolName, input, text, isError = false) {
      const event = { toolName, input, toolCallId: 'c' + ++seq };
      await controller.onToolCall(event);
      await controller.onToolResult({ ...event, isError, details: { exitCode: isError ? 1 : 0 },
        content: [{ type: 'text', text }] });
    }
    for (const i of [0, 1]) {
      await controller.onTurnStart();
      const edit = scenario.repeat || i === 1;
      if (edit) {
        const path = scenario.packages[i] + '/expiry.mjs';
        const oldText = readFileSync(join(cwd, path), 'utf8'), newText = source(mutants[i]);
        writeFileSync(join(cwd, path), newText);
        await tool('edit', { path, oldText, newText }, 'ok');
      }
      const { command, text, passed } = run(cwd, scenario, i);
      assert.equal(passed, !edit);
      await tool('bash', { command }, text, !passed);
      await controller.onTurnEnd();
      assert.equal(runs.length, i + 1, command);
      assert.equal(runs[i].passed, passed, command);
      const observed = passed ? runs[i].passed_cases : runs[i].failed_cases;
      assert.deepEqual([...new Set(observed.map(testCaseName).filter(Boolean))], [scenario.name]);
    }
    assert.ok(messages.length <= 1);
    const stock = messages.length === 0 ? 'quiet' :
      messages[0].includes('[REGRESSED:') ? 'regressed' : 'repeated';
    if (messages.length) assert.match(messages[0], /Stuck-repair tabu ledger/);
    // Restrict the same decision to one command. No fixture paths or
    // expected verdicts enter this calculation.
    const key = r => JSON.stringify([testCheckKey(r.command),
      testCaseName((r.passed ? r.passed_cases : r.failed_cases)[0])]);
    const scoped = key(runs[0]) !== key(runs[1]) ? 'quiet' : runs[0].passed ? 'regressed' : 'repeated';
    return { stock, scoped };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function replay(scenario) {
  const [first, second] = await Promise.all(labels.map(model => session(scenario, model)));
  assert.deepEqual(first, second, 'both enabled policy labels must give identical decisions');
  return first;
}

export async function calibrate() {
  const cwd = workspace('expires at noon', ['calendar']);
  try {
    const probe = () => run(cwd, { packages: ['calendar'] }, 0).passed;
    assert.equal(probe(), true);
    for (const mutation of mutants) {
      writeFileSync(join(cwd, 'calendar/expiry.mjs'), source(mutation));
      assert.equal(probe(), false);
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  const cross = await replay({ name: 'session expires', packages: ['web', 'mail'] });
  const same = await replay({ name: 'key lifetime', packages: ['keys', 'keys'] });
  assert.equal(same.stock, 'regressed');
  assert.equal(cross.stock, 'regressed');
  return { cross, same };
}

if (import.meta.main) console.log(await calibrate());
