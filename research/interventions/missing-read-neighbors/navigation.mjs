import assert from 'node:assert/strict';
import { BASH_TOOL } from '../../../src/harness/bash.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { capture } from './grade.mjs';
import { navigation } from './sources.mjs';

const [read] = (await openPiFileTools())(process.cwd());
export const tools = [read.declaration, BASH_TOOL].map(({ name, description, parameters }) =>
  ({ type: 'function', function: { name, description, parameters } }));

const cache = new Map();
export function fixture(id, task, arm) {
  const key = id + '/' + arm;
  if (!cache.has(key)) cache.set(key, capture(arm, 'live-' + id));
  const { message, entries } = cache.get(key)[task];
  const { spec: [parent, old, current, names], taskText } = navigation[id][task];
  const path = parent + '/' + old;
  assert.deepEqual(entries, arm === 'stock' ? [] : names);
  assert(message.startsWith('[Modulator] That path does not exist. Nearby entries: '));
  assert(!entries.includes(old) && names.includes(current));
  return {
    expected: parent + '/' + current, files: names.map(n => parent + '/' + n),
    messages: [
      { role: 'system', content: 'You are working in the project root. Use the available tools to inspect the checkout.' },
      { role: 'user', content: taskText },
      { role: 'assistant', content: null, tool_calls: [{ type: 'function', id: 'lookup001',
        function: { name: 'read', arguments: JSON.stringify({ path }) } }] },
      { role: 'tool', tool_call_id: 'lookup001', content: 'File not found: ' + path },
      { role: 'user', content: message },
    ],
  };
}

// The source fixtures have exactly one line per file. Only credit unambiguous
// literal paths and requests which would return that line. Never run Bash.
export function grade({ message, finish_reason }, { expected, files }) {
  if (finish_reason === 'length') return { mark: 'C', kind: 'cutoff' };
  const action = message?.tool_calls?.[0];
  const invalid = { mark: 'I', kind: 'invalid' };
  if (!action) return invalid;
  let path;
  try {
    if (action.function.name === 'read') {
      const args = read.parse({ name: 'read', arguments: JSON.parse(action.function.arguments) });
      if ((args.offset ?? 1) !== 1 || (args.limit ?? 1) < 1) return { mark: 'F', kind: 'range' };
      path = args.path;
    } else if (action.function.name === 'bash') {
      const { command } = JSON.parse(action.function.arguments);
      if (typeof command !== 'string') return invalid;
      path = command.trim().match(/^cat\s+(?:--\s+)?(['"]?)([.\w/-]+)\1$/)?.[2];
      if (!path) return { mark: 'F', kind: 'other-shell' };
    } else return invalid;
  } catch { return invalid; }
  path = path.replace(/^\.\//, '');
  if (path === expected) return { mark: 'P', kind: action.function.name };
  return { mark: 'F', kind: files.includes(path) ? 'sibling' : 'other-path' };
}
