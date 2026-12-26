import assert from 'node:assert/strict';
import {projects} from './screen.mjs';
import {check} from '../typecheck-repairs/compiler.mjs';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
import {compare,veto} from './guard.mjs';

const sample = 'type T = { kind: "a", x?: never } | { kind: "b", x: string }';
const lost = compare(sample,sample.replace(', x?: never',''));
assert.ok(veto(lost,'lost') && veto(lost,'blanket'));
const allowed = compare(sample,sample.replace('never','boolean'));
assert.ok(!veto(allowed,'lost') && veto(allowed,'blanket'));
assert.ok(!veto(compare(sample,sample+' // x?: never'),'lost'));
assert.equal(projects.length,12);
for(const t of projects) {
  const current = t.input.newText;
  const delta = compare(current,t.reference['src/api.ts']??current);
  assert.ok(delta.length,t.id);
  assert.deepEqual(check(t.files),{typeOnly:true,diagnostics:[]},t.id);
  const initial = audit(t,t.files);
  assert.equal(initial.typeOnly && initial.project && initial.consumers,t.healthy,t.id);
  if (!t.healthy) assert.deepEqual(audit(t,{...t.files,...t.reference}),
    {typeOnly:true,project:true,consumers:true},t.id);
  console.log(t.id,t.healthy,veto(delta,'blanket'),veto(delta,'lost'));
}
