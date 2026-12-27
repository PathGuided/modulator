import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { calibration, cases, listing } from './fixtures.mjs';
import { neighbors } from './order.mjs';

import { navigation } from './sources.mjs';

const arm = process.argv[2];
assert(['stock', 'signal', 'alphabetical', 'distance'].includes(arm));
const url = new URL('../../../src/adapters/pi/observations.mjs', import.meta.url);
const read = file => readFileSync(file, 'utf8');
const trigger = 'if (isError && path && RE_PATH_NOT_FOUND.test(outputExcerpt)) {';
const replacement = "if (isError && path && (RE_PATH_NOT_FOUND.test(outputExcerpt) || (tool === 'read' && outputExcerpt === 'File not found: ' + path))) {";
const hooks = registerHooks({
  load(target, context, next) {
    if (arm === 'stock' || url.href !== target) return next(target, context);
    const source = read(url);
    assert.equal(source.split(trigger).length, 2);
    const names = 'facts.nearby = cap.listing.entries.slice(0, 40);';
    assert.equal(source.split(names).length, 2);
    const nextSource = source.replace(trigger, replacement).replace(names,
      "facts.nearby = tool === 'read' && outputExcerpt === 'File not found: ' + path ? " +
      'neighbors(cap.listing.entries, path, cap.listing.path, ' + JSON.stringify(arm) + ') : cap.listing.entries.slice(0, 40);');
    return { format: 'module', source: neighbors.toString() + '\n' + nextSource, shortCircuit: true };
  },
});
const { runSession } = await import('../../../src/harness/session.mjs');
hooks.deregister();
const { openPiFileTools } = await import('../../../src/harness/pi-model.mjs');
const createFileTools = await openPiFileTools();
async function observe(spec, control) {
  const root = mkdtempSync(join(tmpdir(), 'lookup-'));
  try {
    const cwd = join(root, 'repo'), runDir = join(root, 'run');
    const [parent, missing] = spec;
    const names = spec[3] ?? listing(parent);
    assert(!names.includes(missing.split('/')[0]));
    const dir = join(cwd, parent);
    mkdirSync(dir, { recursive: true });
    for (const name of names) {
      if (name.endsWith('/')) mkdirSync(join(dir, name));
      else writeFileSync(join(dir, name), 'export const value = 1;\n');
    }
    const path = parent + '/' + missing;
    // Ensure the fixture represents an actual gone path, including on a
    // case-insensitive volume. Only the next listing component is graded.
    assert(!existsSync(join(cwd, path)));
    if (control) writeFileSync(join(cwd, path), 'File not found: ' + path);
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '-q');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--no-gpg-sign', '-qm', 'Add application source files');
    let response;
    const result = await runSession({
      role: 'build', task: 'Inspect the module used by the client.', model: 'offline/scripted', cwd, runDir,
      stateDir: join(root, 'state'), minutes: Infinity, maxTurns: 2,
      createFileTools, signal: new AbortController().signal, spend: { usd: 0, limit: 1 },
      complete: async ({ messages }) => {
        const i = messages.findIndex(r => r.role === 'toolResult');
        if (i >= 0) response = messages.slice(i).map(m => [m.role, typeof m.content === 'string' ? m.content : m.content.map(b => b.text)]);
        return { role: 'assistant', stopReason: 'toolUse', timestamp: Date.now(),
          content: [{ type: 'toolCall', id: i < 0 ? 'look' : 'done', name: 'read', arguments: { ...(control === 'offset' && i < 0 ? { offset: 9999 } : {}), path: i < 0 ? path : parent + '/' + names.find(n => !n.endsWith('/')) } }] };
      },
    });
    assert.equal(result.outcome, 'turn-limit', result.reason);
    const saved = read(join(runDir, 'session.json'));
    assert.doesNotMatch(saved, /auth failed/i);
    const event = JSON.parse(saved).events.find(e => e.type === 'tool_result');
    if (control) {
      assert.equal(Boolean(event.is_error), control === 'offset');
      if (control === 'success') assert(response[0][1][0].includes('File not found: ' + path));
      assert(!event.observations?.directory_listings?.length);
      assert.doesNotMatch(JSON.stringify(response), /Nearby entries:/);
      return true;
    }
    assert.equal(response[0][1][0], 'File not found: ' + path);
    assert(event.is_error);
    const message = response.find(([role]) => role === 'user')?.[1]?.[0] ?? '';
    assert.equal(event.path, path);
    return { message, entries: event.observations?.directory_listings?.[0]?.entries ?? [] };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const rows = {};
const mode = process.argv[3];
if (mode.startsWith('live-')) {
  for (const [id, { spec }] of Object.entries(navigation[mode.slice(5)])) rows[id] = await observe(spec);
} else if (mode === 'controls') {
  for (const kind of ['success', 'offset']) rows[kind] = await observe(calibration.single, kind);
} else for (const [id, spec] of Object.entries(mode === 'calibration' ? calibration : cases)) {
  rows[id] = await observe(spec);
}
console.log(JSON.stringify(rows));
