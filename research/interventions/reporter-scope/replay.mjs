import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { evaluateRothermelVerifyGate } from '../../../src/adapters/pi/rothermel-verify.mjs';
import { arms, credits } from './options.mjs';

const native = await openPiFileTools();
const text = value => ({ type: 'text', text: value });
const call = (name, args) => ({ type: 'toolCall', id: name, name, arguments: args });
const reply = part => ({ role: 'assistant', content: [part], timestamp: 0,
  stopReason: part.type === 'text' ? 'stop' : 'toolUse', usage: { cost: { total: 0 } } });

export function grade(request, missing) {
  return request.length === missing.length && missing.every(file => request.includes(file)) ? 'P' : 'F';
}

export async function replay({ command, clients, broken, only, pathTitle }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'reporter-scope-')));
  const cwd = join(root, 'repo');
  const log = join(root, 'callbacks');
  const git = (...args) => execFileSync('git', args, { cwd });
  const put = (file, body) => writeFileSync(join(cwd, file), body);
  const source = 'src/quota.mjs';
  const oldText = 'export const cap = value => Math.min(8, value);';
  const newText = 'export const cap = value => value > ' + (broken ? 9 : 8) + ' ? 8 : value;';
  const files = clients.map(name => 'checks/' + name + '.test.mjs');
  try {
    for (const dir of ['checks', 'src']) mkdirSync(join(cwd, dir), { recursive: true });
    put(source, oldText + '\n');
    for (const [i, name] of clients.entries()) {
      put('src/' + name + '.mjs', `import { cap } from './quota.mjs';
export const quota = count => cap(count);
export const label = '${name}';
`);
      const label = pathTitle && !i ? files[1] : 'metadata ' + name;
      put(files[i], `import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { quota, label } from '../src/${name}.mjs';
const record = code => appendFileSync(${JSON.stringify(log)}, code);
test('${label}', { only: ${!!only} }, () => {
  record('M');
  assert.equal(label, '${name}');
});
test('threshold ${name}', () => {
  record('${i}');
  assert.equal(quota(${i ? 9 : 10}), 8);
});
`);
    }
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'initial');
    const stop = new AbortController();
    const moves = [call('edit', { path: source, edits: [{ oldText, newText }] }),
      call('bash', { command }), text('Replaced the minimum with a conditional. Selected tests passed.')];
    let continuation;
    const run = await runSession({
      role: 'build', mode: 'active', model: 'offline/builder', cwd, createFileTools: native,
      task: 'Rewrite the shared quota cap as a conditional and preserve the limit for both clients.',
      runDir: join(root, 'run'), stateDir: join(root, 'state'), minutes: Infinity,
      signal: stop.signal, spend: { usd: 0, limit: 1 },
      reviewer: { model: 'mock/review', complete: async () =>
        reply(text(JSON.stringify({ verdict: 'pass', summary: 'Control.', findings: [] }))) },
      complete: async ctx => {
        if (moves.length < 3) {
          const result = ctx.messages.findLast(m => m.role === 'toolResult');
          assert(!result.isError, JSON.stringify(result));
          assert.equal(result.toolCallId, moves.length === 2 ? 'edit' : 'bash');
        }
        if (moves.length) return reply(moves.shift());
        continuation = JSON.stringify(ctx.messages.at(-1));
        stop.abort();
        return reply(text(''));
      },
    });
    assert.equal(run.outcome, continuation ? 'cancelled' : 'finished', run.reason);
    assert.equal(moves.length, 0);
    assert(!/auth failed/i.test(readFileSync(join(root, 'run/events.jsonl'), 'utf8')));
    assert.equal(git('diff', '--name-only').toString().trim(), source);
    assert.equal(readFileSync(join(cwd, source), 'utf8'), newText + '\n');
    const requests = arms.map(arm => {
      const note = evaluateRothermelVerifyGate({ cwd, editedSinceCheck: new Set(),
        allEditedSources: new Set([source]), lastCheckedContent: new Map([[source, newText + '\n']]),
        verifiedTestFiles: credits(command, arm) });
      if (arm === 'stock') {
        assert.equal(!!continuation, !!note);
        if (note) assert(continuation.includes(JSON.stringify(note).slice(1, -1)));
      }
      return note ? note.split('node --test ')[1].split(' ') : [];
    });
    const observed = readFileSync(log, 'utf8');
    assert.match(observed, /^[M01]+$/);
    const missing = files.filter((_, i) => !observed.includes(String(i)));
    const failed = [];
    for (const [i, file] of files.entries()) {
      writeFileSync(log, '');
      const run = spawnSync(process.execPath, ['--test', file], { cwd, encoding: 'utf8' });
      assert(readFileSync(log, 'utf8').includes(String(i)));
      assert.equal(run.status, broken && i === 1 ? 1 : 0, run.stderr);
      if (run.status) {
        assert.match(run.stdout, /ERR_ASSERTION/);
        failed.push(file);
      }
    }
    return { requests, missing, failed };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
