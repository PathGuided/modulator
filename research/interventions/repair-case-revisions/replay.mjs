import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createPiAdapter } from '../../../src/adapters/pi/index.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { controllers } from './controllers.mjs';

export async function replay({ arm, model }, turns) {
  const cwd = mkdtempSync(join(tmpdir(), 'case-replay-'));
  try {
    const adapter = createPiAdapter({ mode: 'active', cwd, scratchDir: join(cwd, '.scratch') });
    const engine = createEngine({ packs: [], registry: createDefaultRegistry(), capabilities: adapter.getCapabilities() });
    const delivered = [];
    let turn = 0;
    let seq = 0;
    const hook = controllers[arm]({
      adapter, engine, cwd, role: 'build',
      onUserSteer(note) {
        if (note.includes('Stuck-repair tabu ledger')) delivered.push({ turn, note });
      },
    });
    await hook.onSessionStart({ model, session_id: 'case-replay' });
    await hook.onBeforeAgentStart({});
    for (const events of turns) {
      turn++;
      await hook.onTurnStart();
      for (const event of events) {
        const call = { toolCallId: String(++seq), toolName: event.toolName, input: event.input };
        await hook.onToolCall(call);
        await hook.onToolResult({ ...call, ...event.result });
      }
      await hook.onTurnEnd();
    }
    return delivered;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// One real command or edit per turn. The probes run once and every policy
// receives the same bytes. The hook never executes a recorded command.
export function fixture({ steps, config = false }) {
  const cwd = mkdtempSync(join(tmpdir(), 'case-fixture-'));
  const file = (path, text) => writeFileSync(join(cwd, path), text);
  const implementation = expr => 'export const take = (n, max) => ' + expr + ';\n';
  try {
    file('limit', '5');
    for (const pkg of ['shop', 'bulk', 'audit', 'rail', 'sea']) {
      mkdirSync(join(cwd, pkg));
      file(pkg + '/limit', '2');
      file(pkg + '/take.mjs', implementation('Math.max(0, Math.min(n, max))'));
      file(pkg + '/take.test.mjs', `
        import { test } from 'node:test';
        import assert from 'node:assert/strict';
        import { readFileSync } from 'node:fs';
        import { take } from './take.mjs';
        const max = Number(process.env.ORDER_LIMIT ?? ${config ? "readFileSync('limit', 'utf8')" : '5'});
        test('${pkg === 'audit' ? 'audit limit' : 'order limit'}', () => {
          assert.equal(take(-1, max), 0);
          assert.equal(take(max, max), max);
          assert.equal(take(max + 1, max), max);
        });
      `);
    }
    return steps.flatMap((step, i) => {
      if (step.pkg) {
        const path = step.pkg + '/take.mjs';
        const content = implementation(step.expr) + '// ' + i;
        file(path, content);
        if (step.external) return [];
        return [[{ toolName: 'write', input: { path, content }, result: { content: [], isError: false } }]];
      }
      const { command, exit } = step;
      const run = spawnSync('/bin/sh', ['-c', command], {
        cwd, encoding: 'utf8', env: { PATH: dirname(process.execPath) + ':/usr/bin:/bin' },
      });
      if (run.error) throw run.error;
      const text = run.stdout + run.stderr;
      assert.equal(run.status, exit, text);
      if (exit) assert.match(text, /AssertionError|ERR_ASSERTION/);
      return [[{ toolName: 'bash', input: { command }, result: {
        isError: exit !== 0, details: { exitCode: exit }, content: [{ type: 'text', text }],
      } }]];
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
