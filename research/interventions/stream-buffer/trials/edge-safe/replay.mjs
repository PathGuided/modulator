import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { report, temporary } from '../../matrix.mjs';

const root = new URL('../../../../../', import.meta.url);
const hash = text => createHash('sha256').update(text).digest('hex');
const read = path => readFileSync(path, 'utf8');

// Isolate each module graph in a fresh process. Replay the same decoded
// bytes with the original shell, controller and transforms or the candidate.
async function worker(arm, code) {
  const hooks = arm === 'stock' && registerHooks({
    load(url, context, next) {
      if (!url.startsWith(root.href + 'src/')) return next(url, context);
      const source = execFileSync('git', ['show', 'dd92b8dffc49196cc5f365890012dbdb0299967b:' + url.slice(root.href.length)],
        { cwd: root, encoding: 'utf8' });
      return { format: 'module', source, shortCircuit: true };
    },
  });
  const { runSession } = await import('../../../../../src/harness/session.mjs');
  if (hooks) hooks.deregister();
  await temporary(async base => {
    base = realpathSync(base);
    const cwd = join(base, 'repo');
    const runDir = join(base, 'run');
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'report.txt'), read(0));
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '-q');
    git('add', 'report.txt');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Test report');
    let pointer;
    const result = await runSession({
      role: 'build', task: 'Inspect a test report.', cwd, runDir, stateDir: join(base, 'state'),
      model: 'offline/scripted', signal: new AbortController().signal, spend: { usd: 0, limit: 1 },
      minutes: Infinity, maxTurns: 2, complete: async ({ messages }) => {
        const response = messages.find(m => m.role === 'toolResult');
        if (response) {
          assert.equal(response.details.exitCode, code);
          pointer = response.content[0].text;
        }
        const command = response ? 'git status --short' : 'cat report.txt; exit ' + code;
        return { role: 'assistant', stopReason: 'toolUse', timestamp: Date.now(),
          content: [{ type: 'toolCall', id: response ? 'end' : 'show', name: 'bash', arguments: { command } }] };
      },
    });
    assert.equal(result.outcome, 'turn-limit', result.reason);
    const session = read(join(runDir, 'session.json'));
    assert.doesNotMatch(session + read(join(runDir, 'events.jsonl')), /auth failed/i);
    const event = JSON.parse(session).events.find(e => e.type === 'tool_result');
    const path = pointer.match(/^\[output stored outside checkout at (.+) \(lines=/)?.[1];
    assert.ok(path?.startsWith(runDir + '/scratch/'));
    const stored = read(path);
    assert.ok(pointer.includes('sha256=' + hash(stored).slice(0, 12)));
    assert.ok(pointer.includes('exit_code=' + code));
    assert.ok(Buffer.byteLength(pointer) <= 4096);
    console.log(JSON.stringify({ pointer, stored, bytes: event.output_bytes, excerpt: event.output_excerpt }));
  });
}

if (import.meta.main) await worker(process.argv[2], Number(process.argv[3]));

export function compare(text, code) {
  const replay = arm => JSON.parse(execFileSync(process.execPath, ['replay.mjs', arm, String(code)], {
    cwd: new URL('.', import.meta.url), input: text, encoding: 'utf8',
    env: { ...process.env, PI_MODULATOR_INLINE_FAILURES: arm === 'retained' ? '1' : '0' },
  }));
  const stock = replay('stock'), retained = replay('retained');
  // Unscored post-trial safety check for the storage-only default. It must
  // save exactly the tested artifact and keep the entire original TOC.
  const storedOnly = replay('stored-only');
  assert.equal(storedOnly.stored, retained.stored);
  assert.deepEqual(storedOnly.pointer.split('\n').slice(2), stock.pointer.split('\n').slice(2));
  assert.equal(retained.bytes, stock.bytes);
  assert.equal(retained.excerpt, stock.excerpt);
  assert.ok(retained.stored.startsWith(stock.stored));
  assert.ok(Buffer.byteLength(retained.stored) - Buffer.byteLength(stock.stored) <= 8400);
  if (code === 0 || text.length <= 65536) assert.equal(retained.stored, stock.stored);
  const preview = stock.pointer.slice(stock.pointer.indexOf('[compacted:'));
  assert.ok(preview.startsWith('[compacted:') && retained.pointer.endsWith(preview), 'changed compacted lines');
  for (const flag of stock.pointer.split('\n').filter(line => line.includes('[flags='))) {
    assert.ok(retained.pointer.includes(flag), 'lost flagged landmark');
  }
  return { stock, retained };
}

export function grade(fixture, delivered) {
  const { text, evidence } = fixture;
  if (!evidence.length) return !delivered.includes('[harness retained earlier failure');
  const blocks = delivered.replace(/^\[L\d+\] /gm, '').split(/^not ok \d+ - /m).slice(1);
  return blocks.some(block => {
    const name = block.split('\n')[0];
    const body = block.split(/\n(?:# Subtest:|\[\d+ characters omitted)/)[0];
    return evidence[0].some(([target, expected, actual]) =>
      name === target && body.includes('matrix.test.mjs:6:7') &&
      body.includes('\n  ' + expected + '\n') && body.includes('\n  ' + actual + '\n') && text.includes(name));
  });
}

export async function matrix(id) {
  const [count, zone] = id.split('-').map(Number);
  const fixture = await temporary(cwd => {
    const clean = report(cwd, count, []);
    return zone === undefined ? clean : report(cwd, count, [zone]);
  });
  assert.ok(grade(fixture, fixture.text));
  const pair = compare(fixture.text, fixture.evidence.length ? 1 : 0);
  const row = {};
  for (const [arm, { stored, pointer }] of Object.entries(pair)) {
    row[arm] = { stored: grade(fixture, stored), visible: grade(fixture, pointer) };
  }
  return row;
}
