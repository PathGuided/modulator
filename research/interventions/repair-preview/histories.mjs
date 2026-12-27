import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { policies } from './previews.mjs';

const native = await openPiFileTools();
const file = 'rates.json';
const label = 'uses the overnight fee';
const encode = x => JSON.stringify(x, null, 2) + '\n';
const line = (s, n) => s.split('\n')[n];
function make(kind, i) {
  const old = 2111 + 10 * i, next = old + 5;
  const name = kind === 'wide' ? 'additional_'.repeat(9) + 'fee' : 'fee';
  const before = { region: 'outer', rate: { [name]: old, limit: 850 }, size: 8, unit: 'cents' };
  const after = structuredClone(before);
  after.rate[name] = next;
  let a = encode(before), b = encode(after);
  let pair = { oldText: line(a, 3), newText: line(b, 3) };
  const other = { oldText: line(a, 5), newText: line(a, 5).replace('8', '9') };
  const tag = { oldText: line(a, 1), newText: line(a, 1).replace('outer', 'coast') };
  let edits = [pair];
  switch (kind) {
    case 'exact': break;
    case 'wide': break;
    case 'head': edits = [{ oldText: a.slice(a.indexOf(pair.oldText)), newText: b.slice(b.indexOf(pair.newText)) }]; break;
    case 'tail': edits = [{ oldText: a.slice(0, a.indexOf(pair.oldText)) + pair.oldText,
      newText: b.slice(0, b.indexOf(pair.newText)) + pair.newText }]; break;
    case 'wrapped': edits = [{ oldText: a, newText: b }]; break;
    case 'space': edits = [{ oldText: a, newText: b.replace('  "region"', '    "region"') }]; break;
    case 'also': edits = [{ oldText: a, newText: b.replace('outer', 'coast') }]; break;
    case 'first': edits = [pair, other]; break;
    case 'second': edits = [tag, pair]; break;
    case 'third': edits = [tag, other, pair]; break;
    case 'long-second': edits = [tag, { oldText: a.split('\n').slice(2, 6).join('\n'),
      newText: b.split('\n').slice(2, 6).join('\n') }]; break;
    default: throw Error('Unknown edit');
  }
  for (const edit of edits) assert(a.includes(edit.oldText));
  return { a, old, next, name, edits };
}

export function trial(kind, i, passing = false) {
  return temporary(async cwd => {
    const x = make(kind, i);
    const put = (p, text) => writeFileSync(join(cwd, p), text);
    put(file, x.a);
    put('bill.mjs', `import data from './rates.json' with { type: 'json' };
export const overnight = () => data.rate[${JSON.stringify(x.name)}];`);
    put('bill.test.mjs', `import { overnight } from './bill.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
test('${label}', () => assert.equal(overnight(), ${passing ? x.next : x.next + 1}));`);
    put('catalog.txt', 'overnight contract\n'.repeat(400));
    const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    git('init', '-qb', 'main');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Rates');
    const messages = [{ role: 'user', content: 'Correct the overnight billing rate.' }];
    const step = (call, result) => messages.push({ role: 'assistant', content: [call] },
      { ...result, role: 'toolResult', toolName: call.name, toolCallId: call.id });
    const edit = native(cwd).find(t => t.declaration.name === 'edit');
    const call = { type: 'toolCall', name: 'edit', arguments: { path: file, edits: x.edits }, id: 'patch' };
    const result = await edit.execute(call.id, edit.parse(call), new AbortController().signal);
    assert(!result.isError);
    step(call, result);
    assert.equal(JSON.parse(readFileSync(join(cwd, file), 'utf8')).rate[x.name], x.next);
    for (const [id, command] of [['verify', 'node --test --test-reporter=tap bill.test.mjs'], ['tail', 'cat catalog.txt']]) {
      const { status, stdout, stderr } = spawnSync('bash', ['-c', command], { cwd, encoding: 'utf8' });
      assert.equal(status, Number(!passing && id === 'verify'));
      if (status) assert.match(stdout, /not ok 1 - uses the overnight fee/);
      step({ type: 'toolCall', id, name: 'bash', arguments: { command } },
        { isError: !!status, details: { exitCode: status }, content: [{ type: 'text', text: stdout + stderr }] });
    }
    return { messages, old: String(x.old), next: String(x.next), passing };
  });
}

export function preview(history, arm, window = 4000) {
  const { messages } = history;
  const { inserted } = policies[arm].compact(messages, { window });
  const record = inserted[0];
  const ledger = policies[arm].savedLedger(record);
  return ledger?.attempts ?? [];
}

export function grade(expected, attempts) {
  if (expected.passing) return attempts.length ? 'F' : 'P';
  if (attempts.length !== 1) return 'F';
  const [before, after = ''] = attempts[0].split(' -> + ');
  return before.includes(file) && before.includes(expected.old) &&
    after.includes(expected.next) && after.includes('FAILED: ' + label) ? 'P' : 'F';
}
