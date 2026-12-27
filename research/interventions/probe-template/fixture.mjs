import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporary } from '../stream-buffer/matrix.mjs';
import { replay } from './host.mjs';

// First probe's side effect, batch size, condition.
export const fixtures = {
  quiet: ['none', 2], dirty: ['source', 2],
  single: ['index', 1], pair: ['cache', 2], pairRed: ['source', 2, 'red'],
  tracked: ['source', 3], install: ['dep', 3], staging: ['index', 3],
  config: ['config', 3], links: ['link', 3], newFile: ['new', 3],
  packed: ['dep', 3, 'wide'], broken: ['none', 3, 'red'], change: ['none', 3, 'drift'],
};
const writes = {
  none: '',
  cache: "fs.writeFileSync('prior.log','ran');",
  source: "fs.writeFileSync('rate.json','40');",
  dep: "fs.writeFileSync('node_modules/freight/tax.json','30');",
  index: "fs.writeFileSync('notes','other'); git('add','notes'); fs.writeFileSync('notes','clean');",
  config: "git('config','local.probe','wrote');",
  link: "fs.writeFileSync('alias.json','21');",
  new: "fs.writeFileSync('extra.json','50');",
};
function proof(path, i, write) {
  const code = Buffer.from([
    "const fs = require('node:fs');",
    "const git = (...args) => require('node:child_process').execFileSync('git',args,{encoding:'utf8'}).trimEnd();",
    "const value = require('./invoice.cjs')();",
    "const cached = git('diff','--cached','--name-only');",
    "const diff = git('diff','--name-only','HEAD');",
    "const config = git('config','--local','--get-regexp','^(core|local)\\..*');",
    "const residue = fs.existsSync('prior.log') || fs.existsSync('private.env') || config.includes('local.probe');",
    "fs.appendFileSync(process.env.RECEIPT, JSON.stringify({ value, cached, diff, residue }) + '\\n');",
    writes[write],
    "require('node:assert/strict').equal(value, 12);",
  ].join('\n'));
  return { path: join(path, 'probes', 'check-' + i + '.cjs'), id: i, code,
    runCmd: 'node check.cjs', relDest: 'check.cjs' };
}

export function observe(id, arm) {
  return temporary(async directory => {
    const base = realpathSync(directory);
    const [write, count, mode] = fixtures[id];
    const root = join(base, 'builder');
    const receipt = join(base, 'observations');
    mkdirSync(join(base, 'probes'));
    mkdirSync(root);
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
    const put = (name, data) => writeFileSync(join(root, name), data);
    git('init', '-q', '--template=', '-b', 'main');
    put('.gitignore', 'node_modules\nprivate.env\n');
    put('notes', 'clean');
    put('invoice.cjs', "module.exports = () => require('./alias.json') + require('./extra.json') + require('freight/tax.json');");
    put('rate.json', '2');
    symlinkSync('rate.json', join(root, 'alias.json'));
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Invoice');
    put('rate.json', mode === 'red' ? '7' : '4');
    git('add', 'rate.json');
    put('extra.json', '5');
    put('private.env', 'absent from copy');
    mkdirSync(join(root, 'node_modules/freight'), { recursive: true });
    put('node_modules/freight/tax.json', '3');
    if (mode === 'wide') for (let n = 0; n < 512; n++) put('node_modules/freight/' + n + '.json', '0');
    const snapshot = () => [git('status', '--porcelain'), git('write-tree'), git('config', '--local', '--list'),
      ...['rate.json', 'notes', 'node_modules/freight/tax.json'].map(p => readFileSync(join(root, p), 'utf8'))];
    const before = snapshot();
    const probes = Array.from({ length: count }, (_, i) => proof(base, i, i === 0 ? write : 'none'));
    const result = await replay(arm, probes, {
      root, env: { PATH: process.env.PATH, RECEIPT: receipt, TMPDIR: base },
    }, () => { if (mode === 'drift') put('extra.json', '6'); });
    assert.deepEqual(snapshot(), before);
    assert.equal(readFileSync(join(root, 'extra.json'), 'utf8'), mode === 'drift' ? '6' : '5');
    assert.deepEqual(readdirSync(join(base, 'reviews')), []);
    const reads = readFileSync(receipt, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(reads.length, count);
    return { ...result, reads };
  });
}
