import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { arms, wrap, factor } from './schema.mjs';

const { piAgent } = await loadHostPi();
assert.equal(piAgent.VERSION, '1.10.0');
const literal = (await openPiFileTools())(process.cwd()).find(t => t.declaration.name === 'edit');
const tools = Object.fromEntries(arms.map(arm => [arm, wrap(literal, arm)]));
export const bytes = value => Buffer.byteLength(JSON.stringify(value));
export const sizes = Object.fromEntries(arms.map(arm => [arm, bytes(tools[arm].declaration)]));

export function requests(args) {
  const result = { stock: args, terse: args, factor: factor(args) };
  for (const arm of arms) {
    const parsed = tools[arm].parse({ id: 'trace', name: 'edit', arguments: result[arm] });
    assert.deepEqual(parsed, args);
  }
  return result;
}

export async function apply(source, args, arm) {
  const { path } = args;
  const input = tools[arm].parse({ name: 'edit', arguments: args });
  let output;
  const check = file => assert.equal(file, resolve(path));
  const tool = piAgent.createEditTool(process.cwd(), { operations: {
    access: check,
    readFile(file) { check(file); return Buffer.from(source); },
    writeFile(file, text) { check(file); assert.equal(output, undefined); output = text; },
  } });
  try {
    const reply = await tool.execute('case', input);
    assert(!reply.isError && typeof output === 'string');
    return { output, response: bytes(reply.content) };
  } catch (e) {
    if (!/^(Could not find |Found \d+ occurrences |No changes made |edits\[\d+\] and edits\[\d+\] overlap|Overlapping edits)/i.test(e.message)) throw e;
    assert.equal(output, undefined);
    return { output: null, response: bytes([{ type: 'text', text: e.message }]) };
  }
}

const git = (...args) => execFileSync('git', args, {
  cwd: new URL('../../../', import.meta.url), encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
});

function hunks(patch) {
  const edits = [];
  for (const section of patch.split(/^@@ .*@@.*\n/gm).slice(1)) {
    const rows = section.split('\n').slice(0, -1);
    assert(rows.every(r => /^[ +\-]/.test(r)));
    const text = sign => rows.filter(r => r[0] !== sign).map(r => r.slice(1) + '\n').join('');
    edits.push({ oldText: text('+'), newText: text('-') });
  }
  assert(edits.length);
  return edits;
}

// Strip complete shared lines greedily while the remaining literal target
// occurs once. Insertions always retain a nonempty exact anchor.
function trim(source, edit) {
  const { before, remove, insert, after } = factor({ edits: [edit] }).edits[0];
  let left = before, right = after;
  const unique = s => s && source.includes(s) && source.indexOf(s) === source.lastIndexOf(s);
  while (left && unique(left.slice(left.indexOf('\n') + 1) + remove + right)) left = left.slice(left.indexOf('\n') + 1);
  while (right) {
    const less = right.slice(0, right.lastIndexOf('\n', right.length - 2) + 1);
    if (less === right || !unique(left + remove + less)) break;
    right = less;
  }
  return { oldText: left + remove + right, newText: left + insert + right };
}

export function files(commit) {
  assert.match(commit, /^[a-f0-9]{8}$/);
  const list = git('diff', '--name-only', '--diff-filter=M', '--no-renames', commit + '^', commit,
    '--', 'src', 'test').trim().split('\n').filter(p => p.endsWith('.mjs'));
  assert(list.length >= 2);
  return list.map(path => {
    const source = git('show', commit + '^:' + path);
    const expected = git('show', commit + ':' + path);
    for (const text of [source, expected]) assert(text.endsWith('\n') && !/[\r\0]/.test(text));
    const diff = n => hunks(git('diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '-U' + n,
      commit + '^', commit, '--', path));
    const one = diff(1);
    return { source, expected, path, one, three: diff(3), minimal: one.map(edit => trim(source, edit)) };
  });
}

export const grade = (actual, target) => actual === target ? 'P' : 'F';
