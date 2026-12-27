import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPiAdapter } from '../../../src/adapters/pi/index.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { controllers } from './controllers.mjs';

const suites = {
  price: ['amount * units', 'amount', 'check(40, 3), 120'],
  label: ['amount.trim()', 'amount', "check(' AC '), 'AC'"],
  quota: ['amount <= units', 'amount < units', 'check(3, 3), true'],
};
const source = expr => `export const check = (amount, units) => ${expr};\n`;

function setup(cwd) {
  for (const [name, [good, , assertion]] of Object.entries(suites)) {
    writeFileSync(join(cwd, name + '.mjs'), source(good));
    writeFileSync(join(cwd, name + '.test.mjs'), `
      import {test} from 'node:test';
      import assert from 'node:assert/strict';
      import {check} from './${name}.mjs';
      test('${name}', () => assert.equal(${assertion}));
    `);
  }
}

// Each step is one Pi turn. +x makes a correct edit, -x introduces a defect.
// !x simulates an external file change with no successful edit event.
// A plain suite name runs that suite. The edits and checks use real files.
export async function replay({ steps, model, arm }) {
  const cwd = mkdtempSync(join(tmpdir(), 'suite-edit-'));
  try {
    setup(cwd);
    const adapter = createPiAdapter({ mode: 'active', cwd, scratchDir: join(cwd, '.scratch') });
    const engine = createEngine({ packs: [], registry: createDefaultRegistry(), capabilities: adapter.getCapabilities() });
    const notes = [], observed = [];
    const controller = controllers[arm]({
      adapter, cwd, role: 'build',
      onUserSteer: note => notes.push(note),
      engine: { ...engine, evaluate(event) {
        if (event.type === 'tool_result' && event.tool === 'bash') observed.push(...event.observations.test_runs);
        return engine.evaluate(event);
      } },
    });
    await controller.onSessionStart({ model, session_id: 'interleaved' });
    await controller.onBeforeAgentStart({});
    let seq = 0;
    async function tool(toolName, input, execute) {
      const event = { toolName, input, toolCallId: 'tool-' + ++seq };
      await controller.onToolCall(event);
      const { text, exitCode } = execute();
      await controller.onToolResult({ ...event, isError: exitCode !== 0, details: { exitCode },
        content: [{ type: 'text', text }] });
    }
    const broken = new Set();
    const deliveries = [];
    for (const [i, step] of steps.entries()) {
      const action = step.match(/^[-+!]/)?.[0];
      const name = action ? step.slice(1) : step;
      const [good, bad] = suites[name];
      const path = name + '.mjs';
      const file = join(cwd, path);
      if (action === '!') {
        writeFileSync(file, source(bad));
        broken.add(name);
        continue;
      }
      await controller.onTurnStart();
      if (action) {
        if (action === '-') broken.add(name);
        else broken.delete(name);
        const oldText = readFileSync(file, 'utf8');
        const newText = source(action === '-' ? bad : good) + '// revision ' + i + '\n';
        await tool('edit', { path, oldText, newText }, () => {
          writeFileSync(file, newText);
          return { text: 'ok', exitCode: 0 };
        });
      } else {
        const args = ['--test', '--test-reporter=spec', name + '.test.mjs'];
        const before = observed.length;
        await tool('bash', { command: 'node ' + args.join(' ') }, () => {
          const run = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
          if (run.error) throw run.error;
          assert.equal(run.status, Number(broken.has(name)), run.stderr + run.stdout);
          return { text: run.stdout + run.stderr, exitCode: run.status };
        });
        assert.equal(observed.length, before + 1);
        assert.equal(observed.at(-1).passed, !broken.has(name));
      }
      await controller.onTurnEnd();
      for (const note of notes.splice(0)) deliveries.push({ at: i, note });
    }
    return deliveries;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
