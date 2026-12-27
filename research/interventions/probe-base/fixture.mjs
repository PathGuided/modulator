import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporary } from '../stream-buffer/matrix.mjs';
import { run } from './host.mjs';

// Changes at probe two. The worker should always see the current delivery
// window. A fixed review base stays fixed even if the builder commits.
export const cases = {
  calm: [2, 'none'], tune: [2, 'delay'],
  single: [1, 'none'], pair: [2, 'new'], pairFix: [2, 'fix'],
  steady: [3, 'none'], tracked: [3, 'delay'], local: [3, 'new'],
  installed: [3, 'dependency'], corrected: [3, 'fix'], committed: [3, 'commit'],
  pinned: [3, 'pin'], files: [3, 'many'], objects: [3, 'binary'],
};
function proof(dir, id) {
  const code = [
    "const fs = require('node:fs');",
    "const git = (...args) => require('node:child_process').execFileSync('git',args,{encoding:'utf8'}).trim();",
    "const minutes = require('./job.cjs')();",
    "const original = Number(git('show', 'HEAD:delay.json'));",
    "const config = git('config','--local','--list').includes('local.stamp');",
    "const index = git('diff','--cached','--name-only');",
    "const receipt = { minutes, original, config, index };",
    "fs.appendFileSync(process.env.OBSERVED, JSON.stringify(receipt) + '\\n');",
    // Observe isolation even on a check that ends with a failing assertion.
    "git('config','local.stamp','present');",
    "fs.writeFileSync('delay.json','60'); git('add','delay.json');",
    "fs.writeFileSync('node_modules/timer/margin.json','50');",
    "require('node:assert/strict').equal(minutes,30);",
  ].join('\n');
  return { path: join(dir, 'probes', 'job-' + id + '.cjs'), id, code: Buffer.from(code),
    relDest: 'test-job.cjs', runCmd: 'node test-job.cjs' };
}

export async function observe(task, arm) {
  return temporary(async tmp => {
    const dir = realpathSync(tmp);
    const [n, mode] = cases[task];
    const root = join(dir, 'service');
    const path = join(dir, 'reads');
    mkdirSync(join(dir, 'probes'));
    mkdirSync(join(root, 'node_modules/timer'), { recursive: true });
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    const commit = () => git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      'commit', '-qm', 'Timer', '--no-gpg-sign');
    const put = (name, data) => writeFileSync(join(root, name), data);
    const dep = 'node_modules/timer/margin.json';
    git('init', '-q', '--template=', '-b', 'main');
    put('job.cjs', "module.exports = () => require('./delay.json') + require('./window.json') + require('timer/margin.json');");
    put('.gitignore', 'node_modules\n');
    put(dep, '3');
    put('delay.json', '10');
    if (mode === 'many') for (let i = 0; i < 250; i++) put('note-' + i, 'Delivery route ' + i);
    if (mode === 'binary') {
      const bytes = Buffer.alloc(2 ** 20);
      let state = 42;
      for (let i = 0; i < bytes.length; i++) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        bytes[i] = state >>> 24;
      }
      put('sample.dat', bytes);
    }
    git('add', '.');
    commit();
    const head = git('rev-parse', 'HEAD');
    put('delay.json', '20');
    git('add', 'delay.json');
    put('window.json', mode === 'fix' ? '9' : '7');
    const snapshot = () => [git('rev-parse', 'HEAD'), git('write-tree'), git('config', '--local', '--list'),
      git('status', '--porcelain'), ...['delay.json', 'window.json', dep].map(p => readFileSync(join(root, p), 'utf8'))];
    let before = snapshot();
    const update = () => {
      assert.deepEqual(snapshot(), before);
      if (mode === 'delay') put('delay.json', '22');
      if (mode === 'new') put('window.json', '9');
      if (mode === 'fix') put('window.json', '7');
      if (mode === 'dependency') put(dep, '5');
      if (mode === 'commit' || mode === 'pin') commit();
      before = snapshot();
    };
    const probes = Array.from({ length: n }, (_, i) => proof(dir, i));
    const row = await run(arm, probes, {
      root, baseSha: mode === 'pin' ? head : null, env: { PATH: process.env.PATH, OBSERVED: path, TMPDIR: dir },
    }, dir, update);
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(readdirSync(join(dir, 'reviews')), []);
    assert(!readdirSync(dir).some(s => s.startsWith('base-')));
    const reads = readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(reads.length, n);
    return { ...row, reads };
  });
}
