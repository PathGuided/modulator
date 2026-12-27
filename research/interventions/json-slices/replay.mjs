import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPiAdapter, createPiHookController } from '../../../src/adapters/pi/index.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { loadBundledPacks } from '../../../src/packs/index.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
export const revision = 'd6cbb86d9de8c3acb3a62bc559f2bee7c65eb84f';
export const source = path => execFileSync('git', ['show', revision + ':' + path], { cwd: root, encoding: 'utf8' });
const create = await openPiFileTools();

// Verify a real cross-file cue before opening a pack or profile. For local
// JSON references the caller supplies no external file.
const refs = new Map();
export function reference(key) {
  assert.match(key, /^[a-zA-Z0-9_-]+$/);
  if (!refs.has(key)) {
    const rows = execFileSync('git', ['grep', '-nF', '-e', "'" + key + "'", '-e', '"' + key + '"',
      revision, '--', 'src/*.mjs', 'test/*.mjs'], { cwd: root, encoding: 'utf8' });
    const [, path, number] = rows.match(/^[^:]+:((?:src|test)\/[a-zA-Z0-9_./-]+\.mjs):(\d+):/);
    refs.set(key, { path, offset: Number(number), limit: 1 });
  }
  return refs.get(key);
}

export async function replay(path, visit, cue) {
  const text = source(path);
  const outer = mkdtempSync(join(tmpdir(), 'json-read-'));
  try {
    const cwd = join(outer, 'repo');
    assert.match(path, /^(?:schema|profiles|packs\/universal)\/[a-z0-9.-]+\.json$/);
    mkdirSync(join(cwd, dirname(path)), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd });
    writeFileSync(join(cwd, path), text);
    const registry = createDefaultRegistry();
    const adapter = createPiAdapter({ cwd, scratchDir: join(outer, 'scratch'), registry, mode: 'active' });
    const packs = loadBundledPacks({ registry, includeUniversal: true, stacks: [] }).packs.map(p => p.pack);
    const engine = createEngine({ registry, packs, disabledRules: ['fresh-self-review'], capabilities: adapter.getCapabilities(), mode: 'active' });
    const hooks = createPiHookController({ cwd, adapter, engine, role: 'build', mode: 'active' });
    const reader = create(cwd).find(tool => tool.declaration.name === 'read');
    await hooks.onSessionStart({ session_id: 'records', role: 'build' });
    let id = 0;
    async function read(args) {
      const input = reader.parse({ name: 'read', arguments: args });
      const call = { toolName: 'read', toolCallId: String(++id), input };
      const permit = await hooks.onToolCall(call);
      assert.ok(!permit?.block, permit?.reason);
      assert.deepEqual(input, args);
      const raw = await reader.execute(call.toolCallId, input);
      assert.ok(!raw.details?.truncation?.truncated);
      const delivered = await hooks.onToolResult({ ...call, ...raw, isError: false });
      const body = (delivered?.content ?? raw.content).map(part => part.text).join('\n');
      return { body, stored: delivered?.details?.storedArtifactPath };
    }

    if (cue) {
      const ref = reference(cue);
      const content = source(ref.path);
      mkdirSync(join(cwd, dirname(ref.path)), { recursive: true });
      writeFileSync(join(cwd, ref.path), content);
      const line = await read(ref);
      assert.ok(!line.stored && line.body.includes(cue));
    }
    const { body, stored } = await read({ path });
    assert.ok(stored && body.includes(stored), 'Expected a delivered pointer');
    assert.equal(readFileSync(stored, 'utf8'), text);
    const follow = async range => {
      const reply = await read({ path: stored, ...range });
      assert.equal(reply.stored, undefined, 'Artifact read was offloaded again');
      return reply.body;
    };
    return await visit({ text, body, stored, follow });
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}
