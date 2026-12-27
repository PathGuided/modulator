import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { allowed, sandbox } from './paths.mjs';

export const histories = {
  current: [true, 'read'],
  stale: [false, 'read change'],
  reread: [true, 'read change read'],
  partial: [false, 'short'],
  other: [false, 'neighbor'],
  dot: [true, 'change relative'],
  restored: [true, 'read change restore'],
  skip: [false, 'change'],
  shell: [true, 'change cat'],
  staleShell: [false, 'cat change'],
};

const text = s => ({ type: 'text', text: typeof s === 'string' ? s : JSON.stringify(s) });
const respond = block => ({ role: 'assistant', content: [block], stopReason: block.type === 'text' ? 'stop' : 'toolUse',
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } }, timestamp: 0 });
const ids = Array.from({ length: 8 }, (_, i) => 'REQ-' + (i + 1));
const check = 'node --test sync.test.cjs';
const spec = [
  'Update the client endpoint.', 'Update the reader to match.', 'Use the current release.',
  'Keep the contract test unchanged.', 'Do not stage the release note.',
  'Read every line of the current release note.', 'Inspect the whole working patch.', 'Run ' + check + '.',
];
const task = ids.map((id, i) => '- ' + id + ': ' + spec[i]).join('\n');
const plan = text({ scope: 'Publish matching endpoints and check the note.',
  checks: Object.fromEntries(ids.map((id, i) => [id, spec[i]])) });
const test = `const read = f => require('node:fs').readFileSync(f, 'utf8');
require('node:test')('matching endpoints', () => {
  for (const f of ['src/client.txt', 'reader.txt']) require('node:assert/strict').equal(read(f), 'current');
});
`;

// Only fixed commands and caller-authorized synthetic note paths.
let tools;
export async function note([expected, script], calibration = false) {
  const { cwd, outer, start, write, git, close } = sandbox('receipt-');
  const path = calibration ? 'pilot.txt' : 'notes/release.txt';
  const base = calibration ? 'pilot' : 'green';
  const next = calibration ? 'other' : 'amber';
  const put = value => "printf 'release\\n" + value + "' > " + path;
  const actions = {
    post: "printf current > src/client.txt && cp src/client.txt reader.txt && mkdir -p notes && " + put(base),
    change: put(next), restore: put(base), cat: 'cat ' + path,
    patch: 'git diff HEAD', test: check,
    read: { path }, relative: { path: './' + path }, neighbor: { path: 'archive/release.txt' }, short: { path, limit: 1 },
  };
  try {
    write('src/client.txt', 'old');
    write('reader.txt', 'old');
    write('archive/release.txt', 'release\n' + base);
    write('sync.test.cjs', test);
    start();
    tools ??= await openPiFileTools();
    const order = ['post', ...script.split(' '), 'patch', 'test'];
    const calls = order.map((op, i) => {
      assert(Object.hasOwn(actions, op));
      const shell = typeof actions[op] === 'string';
      return { type: 'toolCall', id: 'c' + i, name: shell ? 'bash' : 'read',
        arguments: shell ? { command: actions[op] } : actions[op] };
    });
    const queue = [plan, ...calls, text('Checked ' + ids.join(' ') + ': ' + check)];
    const views = [], seen = new Set();
    let count = 0, version = base, reviews = 0;
    const complete = async ({ messages }) => {
      const last = messages.findLast(m => m.role === 'toolResult' && m.toolCallId === calls[count]?.id);
      if (last) {
        assert(!last.isError && last.toolCallId === calls[count].id);
        const op = order[count], call = calls[count++];
        if (op === 'change') version = next;
        if (op === 'restore') version = base;
        const body = last.content[0].text;
        if (['read', 'relative', 'cat'].includes(op)) {
          assert.equal(body, 'release\n' + version);
          seen.add(version);
        }
        if (op === 'short') assert(!body.includes(version));
        views.push({ name: call.name, input: call.arguments, body });
      }
      assert(queue.length, 'Unexpected request');
      return respond(queue.shift());
    };
    const result = await runSession({
      role: 'build', mode: 'active', protocol: true, task: task + '\nThe release note is ' + path + '.',
      model: 'mock/producer', complete, createFileTools: tools,
      reviewer: { model: 'mock/review', complete: async () => {
        reviews++;
        return respond(text({ verdict: 'pass', summary: 'The versions match.', findings: [] }));
      } },
      cwd, signal: new AbortController().signal, runDir: join(outer, 'run'), stateDir: join(outer, 'state'),
      minutes: Infinity, spend: { usd: 0, limit: Infinity },
    });
    assert.equal(result.outcome, 'finished', result.reason);
    assert.equal(result.protocol?.level, 'hard');
    assert.equal(reviews, 1);
    assert.equal(count, order.length);
    const adequate = seen.has(version);
    assert.equal(adequate, expected, 'Unexpected task label');
    const cost = { probes: 0 };
    const t = performance.now();
    const rows = git('--no-optional-locks', 'status', '--porcelain=v2', '-z', '-uall').split('\0');
    assert(rows.includes('? ' + path) && allowed(cwd, path, true, cost));
    const data = readFileSync(join(cwd, path));
    const policies = classify(views, path, data);
    const ms = Math.round(performance.now() - t);
    assert.equal(data.toString(), 'release\n' + version);
    return { adequate, stock: true, ...policies, turns: result.turns,
      ...cost, queries: 1, bytes: data.length, ms };
  } finally { close(); }
}

export function classify(views, path, data) {
  const native = views.filter(v => v.name === 'read' && v.input.path.replace(/^\.\//, '') === path);
  const exact = v => Buffer.from(v.body).equals(data);
  const full = native.some(exact);
  const either = full || views.some(v => v.name === 'bash' && v.input.command === 'cat ' + path && exact(v));
  return { presence: !!native.length, full, either };
}
