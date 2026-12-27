import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { section, suggest } from './windows.mjs';
import { analyze, jobs, read } from './analyze.mjs';
import { calibration, histories, make } from './reports.mjs';

const pi = await openPiFileTools();
const quote = path => "'" + path.replaceAll("'", "'\\''") + "'";
const bash = command => ({ name: 'bash', arguments: { command } });
const pathFrom = text => text.match(/^\[output stored outside checkout at (.+) \(lines=/)?.[1];
const complete = (text, evidence) => evidence.every(item => text.includes(item));

function operation(arm, path, pointer, stored) {
  const { start, end, flag } = section(pointer);
  if (arm === 'full') return bash('cat ' + quote(path));
  if (arm === 'native') return { name: 'read', arguments: { path, offset: start, limit: end - start + 1 } };
  let left = start, right = end;
  if (arm === 'fixed') {
    left = Math.max(1, flag - 15);
    right = flag + 15;
  }
  if (arm === 'forward') {
    left = flag;
    right = flag + 29;
  }
  if (arm === 'sized') {
    // Parse just two integers. Never execute text copied out of a report.
    const preview = suggest(pointer, stored);
    const bounds = preview.match(/^\[Landmark TOC — sed -n '(\d+),(\d+)p' on the quoted path\]/m);
    assert.ok(bounds);
    left = +bounds[1];
    right = +bounds[2];
  }
  assert(Number.isSafeInteger(left) && Number.isSafeInteger(right) && left >= 1 && right >= left);
  return bash("sed -n '" + left + ',' + right + "p' " + quote(path));
}

async function observe(id, spec, arm) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'toc-')));
  try {
    const root = join(temp, "test site's " + 'r'.repeat(150 - Buffer.byteLength(temp)));
    const cwd = join(root, 'repo');
    const runDir = join(root, 'run');
    mkdirSync(cwd, { recursive: true });
    const { text, evidence } = make(id, spec);
    writeFileSync(join(cwd, 'report.txt'), text);
    writeFileSync(join(cwd, 'verify.mjs'), `
      import { readFileSync } from 'node:fs';
      process.stdout.write(readFileSync('report.txt'));
      process.exitCode = 1;
    `);
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '-q');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '--no-gpg-sign', '-qm', 'Add manifest verification output');
    const stored = path => {
      assert.ok(path && realpathSync(path).startsWith(join(runDir, 'scratch') + '/'));
      return readFileSync(path, 'utf8');
    };
    let observation, firstPath;
    const result = await runSession({
      cwd, runDir, role: 'build', model: 'offline/scripted',
      task: 'Find the mismatched field and its client and server types.',
      stateDir: join(root, 'state'), minutes: Infinity, maxTurns: arm === 'full' ? 4 : 3,
      createFileTools: arm === 'native' ? pi : null,
      signal: new AbortController().signal, spend: { usd: 0, limit: 1 },
      complete: async ({ messages, tools }) => {
        assert.equal(tools.some(t => t.name === 'read'), arm === 'native');
        const outputs = messages.filter(m => m.role === 'toolResult');
        const reply = outputs.at(-1);
        const value = reply?.content[0].text;
        let action = bash('git status --short');
        if (!outputs.length) action = bash('node verify.mjs');
        if (outputs.length === 1) {
          assert.equal(reply.details.exitCode, 1);
          assert(Buffer.byteLength(value) <= 4096);
          firstPath = pathFrom(value);
          const content = stored(firstPath);
          assert.equal(content, text + '\nExit code 1');
          assert(!complete(value, evidence), 'Initial preview already answers the question');
          action = operation(arm, firstPath, value, content);
        }
        if (outputs.length === 2) {
          assert(!reply.isError, 'Expected a successful follow-up');
          const path = pathFrom(value);
          observation = { pass: complete(value, evidence), pointer: Boolean(path), bytes: Buffer.byteLength(value) };
          if (arm === 'full') {
            assert.notEqual(path, firstPath);
            assert.equal(stored(path), stored(firstPath));
            action = bash('cat ' + quote(path));
          }
        }
        if (outputs.length === 3) {
          assert(!reply.isError);
          const nested = pathFrom(value);
          assert.equal(stored(nested), stored(firstPath));
          observation.nested = complete(value, evidence);
        }
        return { role: 'assistant', timestamp: Date.now(), stopReason: 'toolUse',
          content: [{ type: 'toolCall', id: 'step-' + outputs.length, ...action }] };
      },
    });
    assert.equal(result.outcome, 'turn-limit', result.reason);
    assert(observation);
    return observation;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const good = ['SPEC_MISMATCH actual', 'Client type for actual = string', 'Server type for actual = number'];
assert(complete(good.join('\n'), good));
assert(!complete(good.slice(0, 2).join('\n'), good));
assert(!complete(good.join('\n').replace('number', 'string'), good));
assert(!complete(good.join('\n').replace('for actual', 'for other'), good));

for (const [id, spec] of Object.entries(calibration)) {
  const page = await observe(id, spec, 'page');
  assert.equal(page.pass, id === 'inventory');
  assert((await observe(id, spec, 'sized')).pass);
}
const rows = {};
for (const { task, arm } of jobs) {
  rows[task] ??= {};
  rows[task][arm] = await observe(task, histories[task], arm);
}
const result = analyze(rows);
if (process.argv.includes('--print')) console.log(JSON.stringify(result, null, 2));
else {
  const { finding, next, ...saved } = read('result.json');
  assert.deepEqual(result, saved);
  console.log('Verified three mutations, two calibration reports and 72 tool sessions.');
}
