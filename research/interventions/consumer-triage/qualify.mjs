import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {check} from '../typecheck-repairs/compiler.mjs';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
import {projects} from './fixtures.mjs';

const visible = {};
for (const t of projects) {
  // Smoke tests run only on fixed, trusted fixture inputs.
  const dir = mkdtempSync(join(tmpdir(),'consumer-'));
  try {
    mkdirSync(join(dir,'src'));
    for (const [file,content] of Object.entries(t.files)) writeFileSync(join(dir,file),content);
    execFileSync(process.execPath,['--test','smoke.test.mjs'],{cwd:dir,timeout:10000,stdio:'pipe'});
  } finally {rmSync(dir,{recursive:true,force:true})}
  const {diagnostics,typeOnly} = check(t.files);
  assert.ok(typeOnly);
  visible[t.id] = diagnostics.map(d=>d.text);
  const initial = audit(t,t.files);
  assert.equal(initial.project,!diagnostics.length,t.id);
  assert.equal(initial.project && initial.consumers,t.healthy,t.id);
  if (!t.healthy) {
    assert.deepEqual(audit(t,{...t.files,...t.reference}),{typeOnly:true,project:true,consumers:true},t.id);
  }
}
assert.equal(Object.keys(visible).length,28);
assert.equal(Object.values(visible).filter(v=>v.length).length,12);
if (process.argv.includes('--print')) console.log(JSON.stringify(visible,null,2));
else assert.deepEqual(visible,JSON.parse(readFileSync(new URL('./diagnostics.json',import.meta.url))));
