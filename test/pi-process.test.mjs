import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { spawnPi, stopPi } from '../src/adapters/pi/pi-process.mjs';

// node --test test/pi-process.test.mjs
test('Windows Pi launch preserves multiline arguments through an npm installation with spaces', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi prefix '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = { cwd: dir, env: { Path: '"' + dir + '"' }, stdio: ['ignore', 'pipe', 'inherit'] };
  const args = ['--model', 'provider/model', '-p', 'Read "my file" & report\n\nCheck a | b and 100%'];
  const shim = join(dir, 'pi.cmd');
  writeFileSync(shim, '@exit /b 1');
  assert.throws(() => spawnPi(shim, args, options, 'win32'), /Unsupported Pi batch wrapper/);

  const root = join(dir, 'node_modules', '@earendil-works', 'pi-coding-agent');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name: '@earendil-works/pi-coding-agent', bin: { pi: 'cli.mjs' },
  }));
  writeFileSync(join(root, 'cli.mjs'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  for (const bin of ['pi', shim]) {
    const child = spawnPi(bin, args, options, 'win32');
    let stdout = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    const [code] = await once(child, 'close');
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(stdout), args);
  }
});

// A killed orphan can stay a zombie for a moment until PID 1 reaps it.
async function assertStopped(pid, label) {
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0); } catch (error) {
      assert.equal(error.code, 'ESRCH');
      return;
    }
    await delay(20);
  }
  assert.fail(`${label} is still running`);
}

const isAlive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Keep every fixture alive beyond the test deadline so only shutdown or teardown stops it.
const stopTimeoutMs = 120_000;
const keepAlive = `setTimeout(() => {}, ${stopTimeoutMs + 30_000})`;

// Pi starts each command in a new process group. `background` is a command
// whose shell has already exited, so nothing links it to Pi by parent PID.
function fakePi(dir, exits) {
  const file = join(dir, 'pi.mjs');
  writeFileSync(file, `
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const idle = ${JSON.stringify(keepAlive)};
if (process.argv[2] === 'shell') {
  const child = spawn(process.execPath, ['-e', idle], { detached: process.argv[3] === 'nested', stdio: 'ignore' });
  child.unref();
  writeFileSync(process.argv[3] + '.tmp', JSON.stringify([process.pid, child.pid]));
  renameSync(process.argv[3] + '.tmp', process.argv[3]);
  if (process.argv[3] === 'nested') ${keepAlive};
} else {
  process.on('SIGTERM', () => {});
  const shell = name => spawn(process.execPath, [process.argv[1], 'shell', name], { detached: true, stdio: 'ignore' });
  const nested = ${exits} ? null : shell('nested');
  await once(shell('background'), 'exit');
  if (nested) {
    while (!existsSync('nested')) {
      if (nested.exitCode !== null || nested.signalCode !== null) process.exit(1);
      await delay(10);
    }
  }
  writeFileSync('ready.tmp', JSON.stringify([process.env.PI_LAUNCH_ID, process.env.PI_LAUNCH_GUARD]));
  renameSync('ready.tmp', 'ready');
  if (nested) ${keepAlive};
}
`);
  return file;
}

async function startFakePi(t, exits) {
  const dir = mkdtempSync(join(tmpdir(), 'pi-stop-'));
  const child = spawnPi(process.execPath, [fakePi(dir, exits)], { cwd: dir, detached: true, stdio: 'ignore' });
  const pids = {};
  t.after(() => {
    for (const pid of [child.pid, ...Object.values(pids)]) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* Stopped by the test. */ }
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const ready = join(dir, 'ready');
  const deadline = performance.now() + 30_000;
  while (!existsSync(ready)) {
    if (child.exitCode !== null || child.signalCode !== null) assert.fail('fake Pi exited before it was ready');
    if (performance.now() >= deadline) assert.fail('fake Pi did not start within 30 seconds');
    await delay(10);
  }
  if (!exits) [pids.shell, pids.nested] = JSON.parse(readFileSync(join(dir, 'nested'), 'utf8'));
  pids.background = JSON.parse(readFileSync(join(dir, 'background'), 'utf8'))[1];
  const [id, guard] = JSON.parse(readFileSync(ready, 'utf8'));
  return { child, pids, marker: 'PI_LAUNCH_ID=' + id, guard };
}

// node --test --test-name-pattern='stopPi' test/pi-process.test.mjs
const posixOnly = { skip: process.platform === 'win32' && 'Windows uses taskkill /T', timeout: stopTimeoutMs };

test('stopPi stops commands in other process groups and leaves unrelated processes running', posixOnly, async t => {
  const { child, pids, marker, guard } = await startFakePi(t, false);
  // A diagnostic command can mention the ID without belonging to the launch.
  const args = ['-e', keepAlive, marker];
  if (guard) args.push('PI_LAUNCH_GUARD=' + guard);
  const unrelated = spawn(process.execPath, args, {
    detached: true, stdio: 'ignore', env: { ...process.env, QUERY: 'search for ' + marker },
  });
  t.after(() => unrelated.kill('SIGKILL'));
  const other = await startFakePi(t, false);
  for (const pid of Object.values(pids)) assert.ok(isAlive(pid));

  const exited = once(child, 'exit');
  stopPi(child);
  await exited;
  for (const [label, pid] of Object.entries(pids)) await assertStopped(pid, label);
  for (const pid of [unrelated.pid, other.child.pid, ...Object.values(other.pids)]) assert.ok(isAlive(pid));
});

test('stopPi stops a background command after Pi has exited', posixOnly, async t => {
  const { child, pids } = await startFakePi(t, true);
  if (child.exitCode === null) await once(child, 'exit');
  assert.ok(isAlive(pids.background));
  stopPi(child);
  await assertStopped(pids.background, 'background');
});

test('stopPi does not signal its own process group when Pi shares it', posixOnly, async t => {
  // Runs in a group of its own, so a wrong signal cannot reach the test runner.
  const caller = spawn(process.execPath, ['--input-type=module', '-e', `
import { once } from 'node:events';
import { spawnPi, stopPi } from ${JSON.stringify(new URL('../src/adapters/pi/pi-process.mjs', import.meta.url).href)};
const child = spawnPi(process.execPath, ['-e', ${JSON.stringify(keepAlive)}], { stdio: 'ignore' });
await once(child, 'spawn');
stopPi(child);
const [, signal] = await once(child, 'exit');
process.exitCode = signal === 'SIGKILL' ? 0 : 1;
`], { detached: true, stdio: 'ignore' });
  t.after(() => caller.kill('SIGKILL'));
  assert.deepEqual(await once(caller, 'exit'), [0, null]);
});
