import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { temporary } from '../stream-buffer/matrix.mjs';
import { run } from './host.mjs';

export const cases = {
  first: 2, extra: 2, clean: 1, amend: 1, spacing: 2, rename: 2,
  newlines: 3, nested: 3, binary: 3, wide: 3, pin: 3, commit: 3, link: 3, deletion: 3,
};

// Mirror only the files the authored service should see. Check all file
// contents, link targets and inventory independently of Git and child output.
const hash = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
function tree(dir, prefix = '') {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).sort((a,b) => a.name < b.name ? -1 : 1)
    .flatMap(d => {
      const p = prefix + d.name;
      if (['.git', 'check.cjs', 'hidden.log', 'other'].includes(p)) return [];
      if (d.isDirectory()) return tree(dir, p + '/');
      const file = join(dir, p);
      return [[p, d.isSymbolicLink() ? 'link:' + readlinkSync(file) : readFileSync(file).toString('base64')]];
    });
}

const code = Buffer.from([
  "const fs = require('node:fs');",
  "const {createHash} = require('node:crypto');",
  "const {join} = require('node:path');",
  "const {readdirSync,readlinkSync,readFileSync} = fs;",
  "const hash = " + hash.toString() + ';', tree.toString(),
  "const snapshot = hash(tree('.'));",
  "const original = require('node:child_process').execFileSync('git',['show','HEAD:weight.json'],{encoding:'utf8'});",
  "const leaked = ['hidden.log','other'].some(p => fs.existsSync(p));",
  "const total = require('./price.cjs')();",
  "fs.appendFileSync(process.env.SEEN,JSON.stringify({snapshot,total,original,leaked})+'\\n');",
  "fs.writeFileSync('weight.json','90');",
  "fs.writeFileSync('node_modules/prices/factor.json','10');",
  "require('node:assert/strict').equal(total,12);",
].join('\n'));
export async function observe(task, arm) {
  return temporary(async temp => {
    const dir = realpathSync(temp), root = join(dir, 'order app');
    mkdirSync(join(dir, 'probes'));
    mkdirSync(root);
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    const put = (p, data) => {
      mkdirSync(dirname(join(root,p)), { recursive:true });
      writeFileSync(join(root,p), data);
    };
    const commit = () => git('-c','user.name=Orders','-c','user.email=orders@example.invalid','commit','--no-gpg-sign','-qm','Price');
    git('init','--template=','-q','-b','main');
    put('.gitignore','node_modules\nhidden.log\n');
    put('hidden.log','private');
    put('weight.json','4');
    put('archive.txt','memo');
    put('price.cjs',"module.exports = () => require('./weight.json') * require('prices/factor.json');");
    put('node_modules/prices/factor.json','3');
    if (task === 'wide') for (let i=0;i<200;i++) put('docs/a'+i+'.md','route');
    if (task === 'binary') put('record.bin',Buffer.alloc(8192));
    git('add','.');
    commit();
    const base = git('rev-parse','HEAD');
    if (task !== 'clean') {
      put('weight.json','6');
      git('add','weight.json');
      if (task !== 'amend') put('weight.json','4');
    }
    if (task === 'extra') put('added.txt','new');
    if (task === 'spacing') put('assets/first bill.txt','new');
    if (task === 'newlines') put('notes/second\nline.txt','new');
    if (task === 'link') symlinkSync('weight.json',join(root,'alias.json'));
    if (task === 'binary') put('record.bin',Buffer.from([10,0,12,33]));
    if (task === 'wide') for (let i=0;i<50;i++) put('docs/a'+i+'.md','changed');
    if (task === 'nested') {
      mkdirSync(join(root,'other'));
      git('-C','other','init','-q','--template=');
      put('other/local.txt','not part of outer checkout');
      put('local.txt','outer file');
    }
    if (task === 'rename') {
      git('mv','archive.txt','next note.txt');
      put('also new.txt','second');
    }
    if (task === 'deletion') rmSync(join(root,'archive.txt'));
    const initial = hash(tree(root));
    const state = () => [git('rev-parse','HEAD'),git('write-tree'),git('status','--porcelain'),hash(tree(root))];
    let before = state();
    const update = () => {
      assert.deepEqual(state(), before);
      put('weight.json','5');
      if (task === 'spacing') put('assets/first bill.txt','changed');
      if (task === 'newlines') put('notes/second\nline.txt','changed');
      if (['pin','commit'].includes(task)) {
        git('add','weight.json');
        commit();
      }
      before = state();
    };
    const path = join(dir,'seen');
    const probes = Array.from({ length: cases[task] }, (_,id) => ({ id, code,
      path: join(dir,'probes','p'+id+'.cjs'), relDest:'check.cjs', runCmd:'node check.cjs' }));
    const row = await run(arm, probes, { root, baseSha: task === 'pin' ? base : null,
      env: { PATH:process.env.PATH, TMPDIR:dir, SEEN:path } },dir,update);
    assert.deepEqual(state(), before);
    assert.deepEqual(readdirSync(join(dir,'reviews')),[]);
    assert(!readdirSync(dir).some(s=>s.startsWith('base-')));
    const receipts = readFileSync(path,'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(receipts.length, probes.length);
    return { ...row, reads:receipts.map(({snapshot,...rest},i) =>
      ({ ...rest, exact:snapshot === (i ? before[3] : initial) })) };
  });
}
