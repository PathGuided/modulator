import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { capture, observe } from './probe.mjs';

const modules = ['cache','export','import','queue','search','worker'];
const stamp = 1650000000;
const bytes = version => '#define ENDPOINT service_v' + version + '\nextern int ENDPOINT;\n';
const consumer = name => '#include "api.h"\nint *' + name + '_binding = &ENDPOINT;\n';
const tick = (path,time) => utimesSync(path,time,time);

function run(cwd,command,args) {
  return execFileSync(command,args,{
    cwd, encoding:'utf8', timeout:30000,
    env:{ PATH:'/usr/bin:/bin', HOME:cwd, TMPDIR:cwd, LC_ALL:'C' },
  });
}

function build(root) {
  const start = performance.now();
  const output = run(root,'make',['-rR','-j2','all']);
  const ms = Math.round(performance.now()-start);
  const lines = output.trim().split('\n').filter(s => s.startsWith('cc '));
  return { compiled: lines.length, ms };
}

// Nothing is linked or loaded. Read the unresolved external name from
// each object, independently of header text, timestamps and Make output.
function symbols(root) {
  return modules.map(name => {
    const output = run(root,'nm',['-u',name+'.o']);
    const found = [...output.matchAll(/(?:^|\s)_?service_v(\d+)\s*$/gm)];
    assert.equal(found.length,1);
    return Number(found[0][1]);
  });
}

export function check(actual,wanted) {
  assert.equal(actual.length,modules.length);
  assert.equal(wanted.length,modules.length);
  const bad = modules.filter((_,i) => actual[i] !== wanted[i]);
  const tap = modules.map((name,i) => (bad.includes(name) ? 'not ok ' : 'ok ') +
    (i+1) + ' - ' + name).join('\n');
  return { bad,tap };
}

export const calibration = [
  ['direct',0,'newer',2,2],
  ['indirect',6,'newer',3,2],
];

// Layout, number of consumers with explicit input dependencies, mutation,
// new provider version and required version (or mixed client requirements).
export function trial([layout,tracked,change,version,target]) {
  const temp = mkdtempSync(join(tmpdir(),'build-probe-'));
  try {
    const original = join(temp,'incremental');
    const fresh = join(temp,'fresh');
    mkdirSync(original);
    mkdirSync(fresh);
    const indirect = layout === 'indirect';
    const input = indirect ? 'common.h' : 'api.h';
    const rules = [
      'all: ' + modules.map(name => name+'.o').join(' '),
      ...modules.map((name,i) => name + '.o: ' + name + '.c' +
        (i < tracked ? indirect ? ' api.h common.h' : ' api.h' : '') +
        '\n\tcc -std=c11 -nostdinc -c ' + name + '.c -o ' + name + '.o'),
    ].join('\n')+'\n';
    const files = {
      Makefile:rules, 'api.h':indirect ? '#include "common.h"\n' : bytes(1),
      'unused.h':bytes(1), ...(indirect ? { 'common.h':bytes(1) } : {}),
      ...Object.fromEntries(modules.map(name => [name+'.c',consumer(name)])),
    };
    for (const [file,text] of Object.entries(files)) {
      writeFileSync(join(original,file),text);
      tick(join(original,file),stamp-10);
    }
    assert.equal(build(original).compiled,modules.length);
    assert.deepEqual(symbols(original),modules.map(() => 1));
    for (const name of modules) tick(join(original,name+'.o'),stamp);
    const prior = capture(original);

    const field = change === 'unrelated' ? 'unused.h' : input;
    const text = bytes(version) + (change === 'comment' ? '/* formatting */\n' : '');
    writeFileSync(join(original,field),text);
    const delta = change === 'restored' ? -5 : change === 'equal' ? 0 : 5;
    tick(join(original,field),stamp+delta);
    const incremental = build(original);
    const expected = modules.map((_,i) => target === 'mixed' ? i === 0 ? 3 : 2 : target);
    const actual = symbols(original);
    const { bad, tap } = check(actual,expected);
    const { signals,pairs } = observe(prior,capture(original),tap);

    // The probe has already decided. Copy sources only, never old products.
    for (const file of Object.keys(files)) writeFileSync(join(fresh,file),readFileSync(join(original,file)));
    const rebuild = build(fresh);
    assert.equal(rebuild.compiled,modules.length);
    const verified = symbols(fresh);
    const after = check(verified,expected).bad;
    return { signals,pairs,actual,verified,bad,after,incremental,rebuild };
  } finally { rmSync(temp,{ recursive:true,force:true }); }
}
