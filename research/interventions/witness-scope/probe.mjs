import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureGitObservation } from '../../../src/adapters/pi/observations.mjs';
import { replayWitnesses } from '../../../src/adapters/pi/witness.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { history } from './cases.mjs';

const fixture = name => new URL('./fixtures/' + name + '.cjs', import.meta.url);
const native = await openPiFileTools();

function setup(root, request) {
  const cwd = join(root, 'repo'), bin = join(root, 'bin');
  mkdirSync(cwd);
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(bin, 'git'));
  for (const name of ['standard', 'strict', 'rush']) copyFileSync(fixture(name), join(bin, name + '.cjs'));
  copyFileSync(fixture('pi'), join(bin, 'pi'));
  chmodSync(join(bin, 'pi'), 0o755);
  process.env.PATH = [bin, '/usr/bin', '/bin'].join(':');
  assert.equal(execFileSync('which', ['pi'], { encoding: 'utf8' }).trim(), join(bin, 'pi'));
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '-qb', 'main');
  for (const name of ['shipping', 'prices']) copyFileSync(fixture(name), join(cwd, name + '.cjs'));
  for (const [key, data] of Object.entries({ profile: { minimum: 100, fee: 5 }, region: { rush: 9 }, request })) {
    writeFileSync(join(cwd, key + '.json'), JSON.stringify(data));
  }
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
  return cwd;
}

function observe(cwd) {
  const { git } = captureGitObservation(cwd);
  assert(git?.diff_sha256);
  const files = Object.fromEntries([...git.changed_files, ...git.untracked_files].map(name => {
    assert(['profile.json', 'region.json', 'season.json'].includes(name));
    return [name, readFileSync(join(cwd, name), 'utf8')];
  }));
  const prices = JSON.parse(execFileSync(process.execPath, ['prices.cjs'], { cwd, encoding: 'utf8' }));
  return { digest: git.diff_sha256, files, prices };
}

const text = text => ({ type: 'text', text });
function writes(files) {
  return Object.entries(files).map(([name, data]) => {
    assert(['profile', 'region', 'season'].includes(name));
    return { type: 'toolCall', name: 'write', arguments: { path: name + '.json', content: JSON.stringify(data) } };
  });
}

// Run one independently supplied trusted probe on the final revision. Never
// take a command, path or probe body from a transcript or a model response.
async function trusted(cwd, root, strict) {
  const folder = join(root, 'trusted', 'probes');
  mkdirSync(folder, { recursive: true });
  const probe = {
    runCmd: 'node first-probe.cjs', relDest: 'first-probe.cjs', path: join(folder, 'first-probe.cjs'),
    code: readFileSync(fixture(strict ? 'strict' : 'standard'), 'utf8'),
  };
  const result = await replayWitnesses({ witnesses: [probe] }, { root: cwd });
  assert(!result.skipped && !result.invalid);
  if (result.witnesses.length) {
    const { run } = result.witnesses[0];
    assert.equal(run.status, 'failed');
    assert.match(run.output, /AssertionError/);
  }
  return result.witnesses.length === 0;
}

export async function probe(spec) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'witness-scope-')));
  const path = process.env.PATH;
  try {
    const { initial, request, first, second, retry } = history(spec);
    const cwd = setup(root, request);
    const actions = [
      writes(initial), [text('Updated.')], writes(first), [text('First response.')],
      ...(retry ? [writes(retry), [text('Second response.')]] : []),
      writes(second), [text('Done.')],
    ].filter(a => a.length);
    let earlier, counter = 0;
    async function complete({ messages }) {
      const last = messages.at(-1);
      if (last.role === 'user' && typeof last.content === 'string' && last.content.startsWith('[modulator witness]') &&
          last.content.includes('rush rate failed')) earlier = observe(cwd);
      const content = actions.shift();
      assert(content, 'unexpected builder turn');
      const tool = content[0].type === 'toolCall';
      if (tool) for (const block of content) block.id = 'write-' + ++counter;
      return { role: 'assistant', content, timestamp: 0, stopReason: tool ? 'toolUse' : 'stop',
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } };
    }
    const result = await runSession({
      role: 'build', model: 'mock/builder', cwd, complete, createFileTools: native, stateDir: join(root, 'state'),
      task: 'Set shipping prices as in request.json. Check standard at minimum (zero) and one below (5 or 6). Express at minimum must equal rush. Edit only JSON rate settings.',
      witness: { models: [spec.strict ? 'mock/strict' : 'mock/standard', 'offline/rush'], replacesReview: true },
      signal: new AbortController().signal, spend: { usd: 0, limit: Infinity }, runDir: join(root, 'run'), minutes: Infinity,
    });
    assert.equal(result.outcome, 'finished', result.reason);
    assert.equal(actions.length, 0);
    const [a, b] = result.witness.checks;
    for (const check of [a, b]) {
      assert.equal(check.status, 'delivered', check.reason);
      assert.equal(check.witnesses.length, 1);
      assert.equal(check.witnesses[0].status, 'failed');
      assert(['passed', 'failing'].includes(check.outcome));
    }
    assert(earlier);
    assert(!existsSync(join(root, 'run', 'witness')));
    const final = observe(cwd);
    const revised = final.digest !== earlier.digest;
    const overlap = Object.entries(earlier.files).some(([name, value]) => value !== final.files[name]);
    const replayPassed = await trusted(cwd, root, spec.strict);
    assert.equal(captureGitObservation(cwd).git.diff_sha256, final.digest);
    return {
      earlierPrices: earlier.prices, finalPrices: final.prices, rush: request.rush,
      firstPassed: a.outcome === 'passed', secondPassed: b.outcome === 'passed',
      replays: [a.replays.length, b.replays.length], revised, overlap, replayPassed,
    };
  } finally {
    process.env.PATH = path;
    rmSync(root, { recursive: true, force: true });
  }
}
