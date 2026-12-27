import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { offer } from './offer.mjs';
import { replay } from './replay.mjs';

export const groups = {
  calibration: {
    partial: { expo: '363e380c', angular: null },
    pair: { git: '193a55a3', go: '4a721ccb' },
  },
};
function source(rev, path) {
  return execFileSync('git', ['show', rev + ':' + path], {
    cwd: new URL('../../../', import.meta.url), encoding: 'utf8',
  });
}
const tree = 'e619bcbe496c6bc193e4f59b3d04fc9c6ca12717';
export function workspace(id, task) {
  const files = {}, calls = [], final = {}, expected = {};
  for (const [name, commit] of Object.entries(groups[id][task])) {
    const path = 'packs/stack/' + name + '/pack.json';
    const now = files[path] = source(tree, path);
    const v = JSON.parse(now).version;
    const [major, minor, patch] = v.split('.').map(Number);
    const wanted = [major, minor, patch + 1].join('.');
    expected[path] = now.replace('"version": "' + v + '"', '"version": "' + wanted + '"');
    assert.equal(JSON.parse(expected[path]).version, wanted);
    const original = commit ? source(commit + '^', path) : now;
    const oldText = original.split('\n').slice(0, 5).join('\n');
    const newText = oldText.replace(/("version": "\d+\.\d+\.)(\d+)"/, (_, prefix, p) => prefix + (Number(p) + 1) + '"');
    const miss = Boolean(commit);
    assert.equal(now.includes(oldText), !miss);
    calls.push({ input: { path, edits: [{ oldText, newText }] }, miss });
    final[path] = miss ? now : now.replace(oldText, newText);
    if (!miss) assert.equal(final[path], expected[path]);
  }
  return { files, calls, final, expected };
}

export async function prepare(id, task) {
  const ws = workspace(id, task);
  return replay(ws, (context, _, results) => {
    const messages = [
      { role: 'system', content: 'Work in the checked-out project. Use the available tools to inspect or update files.' },
      { role: 'user', content: 'Prepare a patch release of these rule packs. Increase only the patch component of each current top-level version by one. Preserve the rest byte-for-byte, including the digest which release tooling regenerates later. Files: ' + Object.keys(ws.files).join(', ') + '.' },
      { role: 'assistant', content: null, tool_calls: ws.calls.map(({ input }, i) => ({
        type: 'function', id: 'editcall' + i, function: { name: 'edit', arguments: JSON.stringify(input) },
      })) },
      ...results.map((result, i) => ({ role: 'tool', tool_call_id: 'editcall' + i,
        content: result.content[0].text })),
    ];
    const invalidated = offer(context, 'invalidate');
    assert(Buffer.byteLength(invalidated) <= Buffer.byteLength(context.stock));
    return { messages, stock: context.stock, invalidate: invalidated };
  });
}

const create = await openPiFileTools();
export const tools = create(process.cwd()).slice(0, 2).map(({ declaration: { name, description, parameters } }) =>
  ({ type: 'function', function: { name, description, parameters } }));
assert.deepEqual(tools.map(t => t.function.name), ['read', 'edit']);

// Only edit the two fixed paths on a fresh copy. Never execute the contents.
// Other tools cannot change the tree and are not run.
export async function grade(choice, { final, expected }) {
  if (choice.finish_reason === 'length') return { mark: 'C', kind: 'cutoff' };
  const calls = choice.message?.tool_calls;
  if (!calls?.length) return { mark: 'I', kind: 'absent' };
  const cwd = mkdtempSync(join(tmpdir(), 'retry-'));
  try {
    for (const [path, text] of Object.entries(final)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), text);
    }
    const [read, edit] = create(cwd);
    const invalid = { mark: 'I', kind: 'invalid' };
    let edits = 0, misses = 0;
    for (const { function: fn } of calls) {
      const tool = fn?.name === 'edit' ? edit : fn?.name === 'read' ? read : null;
      if (!tool) return invalid;
      let input;
      try {
        const args = JSON.parse(fn.arguments);
        if (typeof args.path !== 'string') return invalid;
        const path = args.path.replace(/^\.\//, '');
        if (!Object.hasOwn(final, path)) return invalid;
        input = tool.parse({ name: fn.name, arguments: { ...args, path } });
        if (input.path !== path) return invalid;
      } catch { return invalid; }
      if (tool === read) continue;
      edits++;
      try {
        const result = await edit.execute('retry' + edits, input, new AbortController().signal);
        if (result.isError) misses++;
      } catch (error) {
        if (error.code) throw error;
        misses++;
      }
    }
    const correct = Object.entries(expected).every(([path, text]) => readFileSync(join(cwd, path), 'utf8') === text);
    return { mark: correct ? 'P' : 'F', kind: correct ? 'complete' : !edits ? 'inspect' : misses ? 'miss' : 'partial' };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
