import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { selectArm } from './note.mjs';

// Swap only the resolver imported by pi-hooks in this process. Keep Pi gating,
// deduplication, wrapping, call tracking and turn-end steering intact.
const hooks = registerHooks({
  resolve(spec, ctx, next) {
    if (spec === './esm-linker-facts.mjs' && ctx.parentURL?.endsWith('/src/adapters/pi/pi-hooks.mjs')) {
      return { shortCircuit: true, url: new URL('./note.mjs', import.meta.url).href };
    }
    return next(spec, ctx);
  }
});
const { createPiAdapter, createPiHookController } = await import('../../../src/adapters/pi/index.mjs');
hooks.deregister();
const { createEngine } = await import('../../../src/core/index.mjs');
const { createDefaultRegistry } = await import('../../../src/detectors/index.mjs');

export function run(cwd, entry) {
  const child = spawnSync(process.execPath, [entry], { cwd, env: { HOME: cwd, TMPDIR: cwd }, encoding: 'utf8' });
  if (child.error) throw child.error;
  assert([0, 1].includes(child.status));
  return { command: 'node ' + entry, text: child.stderr + child.stdout, isError: !!child.status };
}

export async function workspace(files, visit) {
  const cwd = mkdtempSync(join(tmpdir(), 'link-evidence-'));
  try {
    mkdirSync(join(cwd, 'src'));
    for (const [file, source] of Object.entries(files)) writeFileSync(join(cwd, file), source + '\n');
    return await visit(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function replay(cwd, shell, arm, { mode = 'active', role = 'build', repeat = 1 } = {}) {
  const messages = [];
  selectArm(arm);
  const adapter = createPiAdapter({ mode, cwd, scratchDir: join(cwd, '.scratch') });
  const engine = createEngine({ packs: [], registry: createDefaultRegistry(), capabilities: adapter.getCapabilities() });
  const pi = createPiHookController({ adapter, cwd, role, engine, onUserSteer: m => messages.push(m) });
  await pi.onSessionStart({ session_id: 'linker', model: 'offline/deterministic' });
  await pi.onBeforeAgentStart({});
  const { command, text, isError } = shell;
  for (let i = 0; i < repeat; i++) {
    const call = { toolName: 'bash', toolCallId: 'c' + i, input: { command } };
    await pi.onTurnStart();
    await pi.onToolCall(call);
    await pi.onToolResult({ ...call, isError, details: { exitCode: Number(isError) }, content: [{ type: 'text', text }] });
    await pi.onTurnEnd();
  }
  return messages.filter(s => s.includes('Node ESM linker facts'));
}
