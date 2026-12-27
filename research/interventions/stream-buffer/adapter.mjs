import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createPiAdapter, createPiHookController } from '../../../src/adapters/pi/index.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { loadBundledPacks } from '../../../src/packs/index.mjs';
import { captureReport } from './collector.mjs';
import { temporary, recovered, report } from './matrix.mjs';

async function deliver(arm, fixture) {
  return temporary(async outer => {
    const cwd = join(outer, 'repo');
    mkdirSync(cwd);
    execFileSync('git', ['init', '-q'], { cwd });
    writeFileSync(join(cwd, 'report.txt'), fixture.text);
    const raw = await captureReport(cwd, arm);
    const registry = createDefaultRegistry();
    const adapter = createPiAdapter({ cwd, scratchDir: join(outer, 'scratch'), registry, mode: 'active' });
    const packs = loadBundledPacks({ registry, includeUniversal: true, stacks: [] }).packs.map(e => e.pack);
    const engine = createEngine({ registry, packs, disabledRules: ['fresh-self-review'], capabilities: adapter.getCapabilities(), mode: 'active' });
    const controller = createPiHookController({ cwd, adapter, engine, role: 'build', mode: 'active' });
    await controller.onSessionStart({ session_id: 'matrix', role: 'build' });
    const call = { toolName: 'bash', toolCallId: 'case', input: { command: 'node --test --test-reporter=tap matrix.test.mjs' } };
    const applied = await controller.onToolCall(call);
    assert(!applied?.block);
    const result = await controller.onToolResult({
      ...call, isError: true, exitCode: 1, timedOut: false, cancelled: false,
      content: [{ type: 'text', text: raw.text }], details: { truncation: { truncated: raw.truncated } },
    });
    const path = result?.details?.storedArtifactPath;
    const visible = result?.content?.some(part => path && part.text?.includes(path));
    const stored = visible ? readFileSync(path, 'utf8') : '';
    return { visible: Boolean(visible), size: raw.text.length, pass: recovered(stored, fixture.evidence) };
  });
}

export async function matrix(id, arms) {
  const [count, ...zones] = id.split('-').map(Number);
  const fixture = await temporary(cwd => {
    report(cwd, count, []);
    return report(cwd, count, zones);
  });
  const row = {};
  for (const arm of arms) row[arm] = await deliver(arm, fixture);
  return row;
}

if (import.meta.main) {
  for (const id of ['160-45-115', '160-45-82-115']) {
    const row = await matrix(id, ['windows', 'spaced']);
    console.log(id, row);
    assert(row.windows.visible && row.spaced.visible && row.spaced.pass);
    assert.equal(row.windows.pass, id === '160-45-115');
  }
}
