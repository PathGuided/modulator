import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { collectResults } from '../scripts/ab.mjs';

// node --test test/hangup.test.mjs
const posixOnly = { skip: process.platform === 'win32' && 'Windows cannot send SIGHUP', timeout: 30_000 };
const AB_SCRIPT = fileURLToPath(new URL('../scripts/ab.mjs', import.meta.url));
const SCREEN_SCRIPT = fileURLToPath(new URL('../scripts/screen-checkpoints.mjs', import.meta.url));
const HARNESS = new URL('../src/cli/harness.mjs', import.meta.url).href;

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'hangup-'));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  writeFileSync(join(repo, 'readme'), 'start');
  const pids = [];
  t.after(() => {
    for (const pid of pids) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* Stopped by the test. */ }
    }
    rmSync(root, { recursive: true, force: true });
  });
  return { root, repo, pids };
}

// The runner leads its own process group, like a job in an interactive shell.
function start({ root, pids }, terminal, args, options = {}) {
  const preload = terminal ? ['--import', 'data:text/javascript,process.stderr.isTTY=true'] : [];
  const child = spawn(process.execPath, [...preload, ...args], {
    cwd: root, detached: true, stdio: 'ignore', ...options,
    env: { ...process.env, TEST_DIR: root, ...options.env },
  });
  pids.push(child.pid);
  return { child, exited: once(child, 'exit') };
}

async function pidFrom(file, child) {
  for (;;) {
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (text.endsWith('\n')) return Number(text);
    assert.ok(child.exitCode === null && child.signalCode === null, 'the runner exited early');
    await delay(10);
  }
}

// A killed orphan can stay a zombie for a moment until PID 1 reaps it.
async function assertStopped(pid) {
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0); } catch { return; }
    await delay(20);
  }
  assert.fail('the command is still running');
}

function startAb(t, terminal, env = {}, fixture = setup(t), check) {
  const { root } = fixture;
  writeFileSync(join(root, 'tasks.json'), JSON.stringify({ tasks: [{
    name: 'task', repo: 'repo', prompt: 'x',
    check: check ?? 'cd "$TEST_DIR"; trap "touch cleaned; exit 1" INT TERM; echo $$ >> check; while [ ! -e finish-check ]; do sleep 0.05; done',
  }] }));
  writeFileSync(join(root, 'pi.mjs'), `#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
process.chdir(process.env.TEST_DIR);
const command = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
writeFileSync('command', command.pid + '\\n');
writeFileSync('pi', process.pid + '\\n');
setInterval(() => {
  if (!existsSync('finish-pi')) return;
  console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: 'Done.' } }));
  command.kill();
  process.exit();
}, 10);
`, { mode: 0o755 });
  const run = start(fixture, terminal, [
    AB_SCRIPT, 'run', '--tasks', 'tasks.json', '--model', 'test', '--arms', 'vanilla', '--pi', join(root, 'pi.mjs'), '--out', 'out',
  ], { env });
  return { ...fixture, ...run };
}

// node --test --test-name-pattern='terminal stops Pi' test/hangup.test.mjs
test('closing the terminal stops Pi and its command during an A/B run', posixOnly, async t => {
  const { root, pids, child, exited } = startAb(t, true);
  const pi = await pidFrom(join(root, 'pi'), child);
  const command = await pidFrom(join(root, 'command'), child);
  pids.push(pi, command);
  process.kill(-child.pid, 'SIGHUP');
  // The shell and the system can each send a hangup. The second one arrives
  // while the runner lists the processes to stop.
  await delay(10);
  try { process.kill(-child.pid, 'SIGHUP'); } catch { /* The runner already exited. */ }
  await exited;
  await assertStopped(pi);
  await assertStopped(command);
});

// node --test --test-name-pattern='detached A/B run' test/hangup.test.mjs
test('a detached A/B run survives hangups during Pi and during its check', posixOnly, async t => {
  const { root, pids, child, exited } = startAb(t, false);
  pids.push(await pidFrom(join(root, 'pi'), child), await pidFrom(join(root, 'command'), child));
  process.kill(-child.pid, 'SIGHUP');
  writeFileSync(join(root, 'finish-pi'), '');
  const check = await pidFrom(join(root, 'check'), child);
  pids.push(check);
  process.kill(-child.pid, 'SIGHUP');
  writeFileSync(join(root, 'finish-check'), '');
  assert.deepEqual(await exited, [0, null]);
  assert.equal(readFileSync(join(root, 'check'), 'utf8'), check + '\n', 'the grader ran exactly once');
  assert.deepEqual(collectResults(join(root, 'out')).map(result => result.pass), [true]);
});

// node --test --test-name-pattern='during a check' test/hangup.test.mjs
for (const [terminal, signal] of [[false, 'SIGINT'], [true, 'SIGTERM']]) {
  test(`${signal} during a check stops it and records no result ${terminal ? 'in a terminal' : 'when detached'}`, posixOnly, async t => {
    const { root, pids, child, exited } = startAb(t, terminal);
    writeFileSync(join(root, 'finish-pi'), '');
    const check = await pidFrom(join(root, 'check'), child);
    pids.push(check);
    // Only the runner gets the signal, so it has to stop the check itself.
    process.kill(child.pid, signal);
    assert.deepEqual(await exited, [1, null]);
    await assertStopped(check);
    assert.equal(existsSync(join(root, 'cleaned')), true, 'the check received the signal');
    assert.deepEqual(collectResults(join(root, 'out')), []);
  });
}

test('Ctrl+C during a check stops a child that outlives its shell', posixOnly, async t => {
  const { root, pids, child, exited } = startAb(t, true, {}, setup(t), `
    trap 'exit 1' INT TERM
    (trap '' INT TERM; exec sleep 30) &
    echo $! > "$TEST_DIR/grandchild"
    wait
  `);
  writeFileSync(join(root, 'finish-pi'), '');
  const grandchild = await pidFrom(join(root, 'grandchild'), child);
  pids.push(grandchild);
  process.kill(-child.pid, 'SIGINT');
  assert.deepEqual(await exited, [1, null]);
  await assertStopped(grandchild);
  assert.deepEqual(collectResults(join(root, 'out')), []);
});

// node --test --test-name-pattern='prints a lot' test/hangup.test.mjs
test('a check that prints a lot and leaves a server running still passes', { ...posixOnly, timeout: 120_000 }, async t => {
  // Allow for slow process scans and keep both children alive beyond the test deadline.
  const { root, pids, child, exited } = startAb(t, false, {}, setup(t), `
    sleep 150 &
    echo $! > "$TEST_DIR/server"
    node -e '
      const server = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 150000)"], {
        detached: true, stdio: "ignore",
      });
      require("node:fs").writeFileSync(process.env.TEST_DIR + "/detached-server", server.pid + "\\n");
      server.unref();
      process.stdout.write("x".repeat(3000000));
      process.stderr.write("last line");
    '
  `);
  writeFileSync(join(root, 'finish-pi'), '');
  const server = await pidFrom(join(root, 'server'), child);
  pids.push(server);
  const detachedServer = await pidFrom(join(root, 'detached-server'), child);
  pids.push(detachedServer);
  await exited;
  await assertStopped(server);
  await assertStopped(detachedServer);
  assert.deepEqual(collectResults(join(root, 'out')).map(result => result.pass), [true]);
  assert.match(readFileSync(join(root, 'out', 'task', 'vanilla-1', 'check.log'), 'utf8'), /last line$/);
});

// node --test --test-name-pattern='hangup during Git setup' test/hangup.test.mjs
test('a detached A/B run survives a hangup during Git setup', posixOnly, async t => {
  const fixture = setup(t);
  const { root, pids } = fixture;
  const hooks = join(root, 'hooks');
  mkdirSync(hooks);
  writeFileSync(join(hooks, 'pre-commit'), `#!/bin/sh
cd "$TEST_DIR" || exit 1
echo $$ >> setup
while [ ! -e finish-setup ]; do sleep 0.05; done
`, { mode: 0o755 });
  const { child, exited } = startAb(t, false, {
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: hooks,
  }, fixture);
  const hook = await pidFrom(join(root, 'setup'), child);
  pids.push(hook);
  process.kill(-child.pid, 'SIGHUP');
  writeFileSync(join(root, 'finish-setup'), '');
  writeFileSync(join(root, 'finish-pi'), '');
  writeFileSync(join(root, 'finish-check'), '');
  assert.deepEqual(await exited, [0, null]);
  assert.equal(readFileSync(join(root, 'setup'), 'utf8'), hook + '\n', 'setup ran exactly once');
});

// node --test --test-name-pattern='unattended harness' test/hangup.test.mjs
for (const [terminal, outcome] of [[true, 'cancelled'], [false, 'blocked']]) {
  test(`a hangup ${terminal ? 'stops' : 'does not stop'} the unattended harness ${terminal ? 'in a terminal' : 'when detached'}`, posixOnly, async t => {
    const fixture = setup(t);
    const { root, repo, pids } = fixture;
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'start'], { cwd: repo });
    writeFileSync(join(root, 'spec.md'), 'Change nothing.');
    writeFileSync(join(root, 'run.mjs'), `
import { writeFileSync } from 'node:fs';
import { main } from ${JSON.stringify(HARNESS)};
const command = 'cd "$TEST_DIR"; echo $$ > command; while [ ! -e finish ]; do sleep 0.05; done';
const replies = [
  { type: 'toolCall', id: '1', name: 'bash', arguments: { command } },
  { type: 'text', text: 'Nothing to do.' },
];
const complete = async () => {
  const block = replies.shift();
  return {
    role: 'assistant', content: [block], stopReason: block.type === 'toolCall' ? 'toolUse' : 'stop', timestamp: 0,
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
  };
};
process.stdout.write = text => writeFileSync(process.env.TEST_DIR + '/result.json', text);
await main(['build', process.env.TEST_DIR + '/spec.md', '--mode', 'off'], {
  openModel: async () => ({ label: 'mock/workhorse', priced: true, complete }),
});
`);
    const { child, exited } = start(fixture, terminal, [join(root, 'run.mjs')], {
      cwd: repo, env: { MODULATOR_STATE_DIR: join(root, 'state') },
    });
    const command = await pidFrom(join(root, 'command'), child);
    pids.push(command);
    process.kill(-child.pid, 'SIGHUP');
    if (!terminal) writeFileSync(join(root, 'finish'), '');
    assert.deepEqual(await exited, [0, null]);
    assert.equal(JSON.parse(readFileSync(join(root, 'result.json'), 'utf8')).outcome, outcome);
    await assertStopped(command);
  });
}

// node --test --test-name-pattern='detached harness setup' test/hangup.test.mjs
test('detached harness setup survives hangups during checkout discovery and review cloning', posixOnly, async t => {
  const fixture = setup(t);
  const { root, repo, pids } = fixture;
  const git = (...args) => execFileSync('git', args, { cwd: repo });
  git('init', '-q');
  for (const text of ['before', 'after']) {
    writeFileSync(join(repo, 'readme'), text);
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', text);
  }
  // Pause each Git operation once, then hand its original arguments to the installed Git.
  writeFileSync(join(root, 'git'), `#!/bin/sh
case "$1 $2" in
  "rev-parse --show-toplevel"|"clone -q")
    echo $$ >> "$TEST_DIR/$1"
    while [ ! -e "$TEST_DIR/continue-$1" ]; do sleep 0.05; done
    ;;
esac
PATH="$ORIGINAL_PATH" exec git "$@"
`, { mode: 0o755 });
  writeFileSync(join(root, 'review.mjs'), `
import { main } from ${JSON.stringify(HARNESS)};
process.exitCode = await main(['review', 'HEAD~1..HEAD', '--mode', 'off'], {
  openModel: async () => ({ label: 'mock/workhorse', priced: true, complete: async () => ({
    role: 'assistant', stopReason: 'stop', timestamp: 0,
    content: [{ type: 'text', text: '{"verdict":"pass","summary":"OK","findings":[]}' }],
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
  }) }),
});
`);
  const { child, exited } = start(fixture, false, [join(root, 'review.mjs')], {
    cwd: repo, env: { MODULATOR_STATE_DIR: join(root, 'state'), PATH: root + ':' + process.env.PATH, ORIGINAL_PATH: process.env.PATH },
  });
  for (const phase of ['rev-parse', 'clone']) {
    pids.push(await pidFrom(join(root, phase), child));
    process.kill(-child.pid, 'SIGHUP');
    writeFileSync(join(root, 'continue-' + phase), '');
  }
  assert.deepEqual(await exited, [0, null]);
});

// Without a spend cap, only the cancellation can keep the next arm from starting.
function startScreen(t, runner, terminal, timeoutMs, options = {}) {
  const fixture = setup(t);
  const { root } = fixture;
  writeFileSync(join(root, 'checkpoints.json'), JSON.stringify({ rule_id: 'batch-calls', checkpoints: [{ checkpoint_id: 'one' }] }));
  const command = join(root, 'command.sh');
  writeFileSync(command, '#!/bin/sh\n[ "$1" = warm-up ] && exit\necho $$ >> "$TEST_DIR/commands"\nexec sleep 30\n', { mode: 0o755 });
  // macOS checks a new script at its first start, which can take longer than a short time limit.
  execFileSync(command, ['warm-up']);
  const run = start(fixture, terminal, [
    SCREEN_SCRIPT, '--checkpoints', 'checkpoints.json', '--out-json', 'report.json',
    ...(runner === 'pi'
      ? ['--runner', 'pi', '--pi-path', command, '--timeout-ms', timeoutMs]
      : ['--runner-cmd', command, '--runner-timeout-ms', timeoutMs]),
  ], options);
  return {
    ...fixture, ...run,
    launched: () => readFileSync(join(root, 'commands'), 'utf8').trim().split('\n').map(Number),
    report: () => JSON.parse(readFileSync(join(root, 'report.json'), 'utf8')),
  };
}

// node --test --test-name-pattern='checkpoint screening' test/hangup.test.mjs
test('checkpoint screening preserves cancellation when stdout closes', posixOnly, async t => {
  const { root, pids, child, exited, report } = startScreen(t, 'command', true, '20000', {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  pids.push(await pidFrom(join(root, 'commands'), child));
  child.stdout.destroy();
  process.kill(-child.pid, 'SIGHUP');
  assert.deepEqual(await exited, [130, null]);
  assert.equal(report().execution.cancelled, true);
});

for (const runner of ['pi', 'command']) {
  for (const signal of ['SIGINT', 'SIGHUP']) {
    test(`${signal} cancels checkpoint screening with the ${runner} runner`, posixOnly, async t => {
      const { root, pids, child, exited, launched, report } = startScreen(t, runner, true, '20000');
      const pid = await pidFrom(join(root, 'commands'), child);
      pids.push(pid);
      process.kill(-child.pid, signal);
      await exited;
      await assertStopped(pid);
      assert.deepEqual(launched(), [pid], 'the second arm must not start');
      const { passed, execution, checkpoints: [{ enabled, disabled }] } = report();
      assert.equal(passed, false);
      assert.equal(execution.cancelled, true);
      assert.equal(execution.cumulative_spend_usd, null, 'the stopped request may have been charged');
      assert.deepEqual([enabled.status, disabled.status], ['unknown', 'unknown']);
      assert.deepEqual([enabled.spend_usd, disabled.spend_usd], [null, 0]);
      assert.equal(child.exitCode, 130);
    });
  }

  test(`detached checkpoint screening keeps the ${runner} runner's time limit after a hangup`, posixOnly, async t => {
    const { root, pids, child, exited, launched, report } = startScreen(t, runner, false, '1000');
    pids.push(await pidFrom(join(root, 'commands'), child));
    process.kill(-child.pid, 'SIGHUP');
    assert.deepEqual(await exited, [0, null]);
    pids.push(...launched());
    assert.equal(launched().length, 2);
    const { execution, checkpoints: [{ enabled, disabled }] } = report();
    assert.equal(execution.cancelled, false);
    assert.deepEqual([enabled.detail, disabled.detail], ['Continuation timed out', 'Continuation timed out']);
    for (const pid of launched()) await assertStopped(pid);
  });
}
