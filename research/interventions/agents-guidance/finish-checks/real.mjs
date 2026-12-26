// A failed check on the final edit can escape both upfront text and a
// reminder. Probe the final file with a real test after Pi has settled.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { runCases } from '../../uv-environment/host/scripted.mjs';
import { arms, projects, sequence } from './cases.mjs';
import { runSession } from './run.mjs';

const tests = {
  go: {
    'count_test.go': `package counter

import "testing"

func TestOdd(t *testing.T) {
    if Answer()%2 != 1 { t.Fatal("answer must be odd") }
}
`,
  },
  rust: {
    'tests/odd.rs': `#[test]
fn odd() {
    assert!(counter::answer() % 2 == 1, "answer must be odd");
}
`,
    '.gitignore': 'target/\n',
  },
  'python-pytest': {
    'test_odd.py': `from app import answer

def test_odd():
    assert answer() % 2 == 1, "answer must be odd"
`,
    '.gitignore': '.pytest_cache/\n__pycache__/\n',
  },
};

const commands = {
  go: ['go', 'test', './...'],
  rust: ['cargo', 'test', '--workspace'],
  'python-pytest': ['pytest'],
};

function check(pack, dir) {
  const [program, ...args] = commands[pack];
  const { status, stdout, stderr, error } = spawnSync(program, args, {
    cwd: dir, encoding: 'utf8', timeout: 20000,
    env: { ...process.env, CARGO_NET_OFFLINE: 'true', GOTOOLCHAIN: 'local', GOPROXY: 'off', CGO_ENABLED: '0',
      GOTELEMETRY: 'off', PYTEST_DISABLE_PLUGIN_AUTOLOAD: '1', PYTHONDONTWRITEBYTECODE: '1' },
  });
  if (error) throw error;
  const text = stdout + stderr;
  if (status !== 0) assert.match(text, /answer must be odd/);
  else assert.match(text, { go: /^ok\s+example\.org\/counter/m, rust: /1 passed; 0 failed/, 'python-pytest': /1 passed/ }[pack]);
  return { text, status };
}

async function run(sdkDir, key) {
  const [pack, , arm] = key.split(':');
  const project = structuredClone(projects[pack]);
  Object.assign(project.files, tests[pack]);
  assert.equal(commands[pack].join(' '), project.check);
  // All three arms queue exactly the same script. Only a host continuation
  // can reach the failed check, correction and final verification.
  const steps = sequence(project, 'stale');
  steps.splice(-1, 0, ['write', { path: 'a/' + project.source, content: project.body.replace('@', 3) }], steps[1]);
  const statuses = [];
  const row = await runSession(sdkDir, key, { project, steps, check(dir) {
    const result = check(pack, dir);
    statuses.push(result.status);
    return result;
  } });
  const gated = arm === 'gate';
  const final = check(pack, resolve('project', 'a')).status;
  const failed = pack === 'rust' ? 101 : 1;
  assert.deepEqual(row.finishes, gated ? [false, true] : [true]);
  assert.deepEqual(row.responses, gated ? [1] : []);
  assert.equal(row.replies, Number(gated));
  assert.equal(row.delivered, Number(arm !== 'project'));
  assert.deepEqual(row.warnings, []);
  assert.equal(row.requests, gated ? steps.length : 4);
  const digest = n => createHash('sha256').update(project.body.replace('@', n)).digest('hex');
  assert.deepEqual(row.checks, (gated ? [1, 2, 3] : [1]).map(n => ['a', digest(n)]));
  assert.equal(row.final, digest(gated ? 3 : 2));
  assert.deepEqual(statuses, gated ? [0, failed, 0] : [0]);
  assert.equal(final, gated ? 0 : failed);
  console.log(JSON.stringify({ key, ruleId: row.ruleId, packDigest: row.packDigest, instructionHash: row.instructionHash,
    statuses, resumed: !!row.replies, final }));
}

const cases = Object.keys(tests).flatMap(pack => arms.map(arm => pack + ':stale:' + arm));
await runCases(import.meta.filename, cases, run);
