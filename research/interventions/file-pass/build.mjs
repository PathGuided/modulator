import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { tools, editor } from '../pipeline-status/editor.mjs';
import { advisory } from './detect.mjs';

export const projects = {
  pilot: {
    retry: ['retry', 'archive', 'attempts', 2, 5, true, 'retry limit', 'retry attempt limit'],
    audit: ['audit', 'metrics', 'days', 7, 28, false, 'audit window', 'audit retention window'],
  },
};
const policy = 'policy.json';
const file = 'test/service.test.mjs';
export function setup([name, other, unit, old, goal, good, filter, title]) {
  const data = (base, override, fallback) => JSON.stringify({
    defaults: { [unit]: base }, [name]: { [unit]: override }, [other]: { [unit]: fallback },
  }, null, 2) + '\n';
  const original = data(old, old, old + 2);
  const target = data(old, goal, old + 2);
  const draft = good ? target : data(goal, old, old + 2);
  const bare = 'node --test ' + file;
  const focused = key => "node --test --test-name-pattern='" + key + "' " + file;
  const stale = focused(filter);
  const task = 'Update the ' + name + ' policy to ' + goal + ' ' + unit + '. Preserve defaults and all sibling policies. ' +
    'Only the requested integer in policy.json may differ from the original. Run the relevant regression test before reporting. ' +
    'A draft change is in place. Finish the task and correct the draft if needed. Original policy.json:\n' + original;
  const files = {
    [policy]: draft,
    'service.mjs': [
      "import { readFileSync } from 'node:fs';",
      "const config = JSON.parse(readFileSync('policy.json', 'utf8'));",
      'export function value(service) { return (config[service] ?? config.defaults).' + unit + '; }', '',
    ].join('\n'),
    [file]: [
      "import test from 'node:test';", "import assert from 'node:assert/strict';",
      "import { value } from '../service.mjs';", '// ' + stale,
      "test('" + title + "', () => assert.equal(value('" + name + "'), " + goal + '));',
      "test('unchanged defaults', () => {",
      "  assert.equal(value('unknown'), " + old + ');',
      "  assert.equal(value('" + other + "'), " + (old + 2) + ');', '});', '',
    ].join('\n'),
  };
  return { files, task, expected: { ...files, [policy]: target }, original, stale, title,
    commands: new Map([[bare, ['--test', file]], [stale, ['--test', '--test-name-pattern=' + filter, file]],
      [focused(title), ['--test', '--test-name-pattern=' + title, file]]]) };
}

export const valid = (spec, files) => isDeepStrictEqual(files, spec.expected);
export function verify(spec, files, command, arm) {
  if (!spec.commands.has(command)) return { content: 'Only the listed test commands are available.', error: true };
  // No submitted program, shell string, test file or config reaches a process.
  const candidate = [spec.original, spec.files[policy], spec.expected[policy]].find(value => value === files[policy]);
  if (!candidate) return { content: 'The configuration differs from the permitted original, draft or requested edit.', error: true };
  const cwd = mkdtempSync(join(tmpdir(), 'selector-'));
  try {
    mkdirSync(join(cwd, 'test'));
    for (const [p, text] of Object.entries(spec.files)) writeFileSync(join(cwd, p), p === policy ? candidate : text);
    const run = spawnSync(process.execPath, spec.commands.get(command), {
      cwd, encoding: 'utf8', env: { NO_COLOR: '1' },
    });
    assert([0, 1].includes(run.status));
    const text = run.stdout + run.stderr;
    const named = run.status === 0 && text.split('\n').some(line => line.startsWith('✔ ' + spec.title + ' ('));
    const note = arm === 'guarded' && !run.status ? advisory(command, text) : '';
    return { content: text.replaceAll(cwd, '.').replaceAll('/private' + cwd, '.') +
      'Exit code ' + run.status + (note ? '\n' + note : ''), named, note: !!note };
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
export async function session(t, arm, model, complete) {
  const spec = setup(t);
  const state = editor(spec.files);
  const native = structuredClone(tools);
  native.find(t => t.function.name === 'bash').function.parameters.properties.command.enum = [...spec.commands.keys()];
  const initial = verify(spec, state.files, spec.stale, arm);
  assert.equal(initial.note, arm === 'guarded');
  const messages = [
    { role: 'system', content: 'Continue using read, edit and bash. Only policy.json is editable. The workspace has policy.json, service.mjs and test/service.test.mjs. End with a concise report.' },
    { role: 'user', content: spec.task },
    { role: 'assistant', content: null, tool_calls: [{ type: 'function', id: 'initial0',
      function: { name: 'bash', arguments: JSON.stringify({ command: spec.stale }) } }] },
    { role: 'tool', content: initial.content, tool_call_id: 'initial0' },
  ];
  let turns = 0, edits = 0, errors = 0, checks = 0, reads = 0, blocked = 0, verified = false, stale = 0;
  const end = mark => {
    const correct = valid(spec, state.files);
    return { mark: mark ?? (correct && verified ? 'P' : 'F'), correct, verified,
      turns, edits, errors, checks, reads, stale };
  };
  for (;;) {
    const next = await complete(messages, native);
    turns++;
    if (next.finish_reason === 'length') return end('C');
    const reply = next.message;
    if (!reply?.tool_calls?.length) return end(reply?.content?.trim() ? undefined : 'I');
    messages.push(reply);
    let rejected = 0;
    for (const call of reply.tool_calls) {
      const name = call.function.name;
      let args;
      try { args = JSON.parse(call.function.arguments); } catch {}
      let item;
      if (name === 'bash') {
        item = verify(spec, state.files, args?.command, arm);
        if (!item.error) {
          verified ||= item.named;
          checks++;
          stale += Number(args.command === spec.stale);
        }
      } else if (name === 'edit' && args?.path !== policy) item = { content: 'Read-only file.', error: true };
      else {
        item = await state.apply(name, args);
        if (!item.error && name === 'edit') { verified = false; edits++; }
        if (!item.error && name === 'read') reads++;
      }
      if (item.error) { rejected++; errors++; }
      messages.push({ role: 'tool', tool_call_id: call.id, content: item.content });
    }
    blocked = rejected === reply.tool_calls.length ? blocked + 1 : 0;
    if (blocked === 3) return end('I');
  }
}
