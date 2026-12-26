import assert from 'node:assert/strict';
import {apply,projects,grade} from './screen.mjs';
import {check} from '../typecheck-repairs/compiler.mjs';

assert.equal(apply('aaa','edit','["aa","b"]'),undefined);
assert.equal(apply('aaa','edit','["x","b"]'),undefined);
assert.equal(apply('abc','edit','["b","$&"]'),'a$&c');
assert.equal(apply('abc','keep','KEEP'),'abc');
assert.equal(apply('abc','full','KEEP'),undefined);
assert.equal(apply('abc','edit','{}'),undefined);
assert.equal(new Set(projects.map(t=>t.id)).size,12);
assert.equal(projects.filter(t=>t.healthy).length,6);
for (const t of projects) {
  assert.deepEqual(check(t.files),{typeOnly:true,diagnostics:[]},t.id);
  const initial = grade(t.id,'keep','KEEP',false);
  assert.equal(initial.mark,t.healthy?'P':'F',t.id);
  assert.equal(initial.unchanged,true);
  const correct = t.reference['src/api.ts'] ?? t.input.newText;
  const patch = JSON.stringify([t.input.newText,correct]);
  assert.equal(grade(t.id,'edit',patch,false).mark,'P',t.id);
  assert.equal(grade(t.id,'full',correct,false).mark,'P',t.id);
  assert.equal(grade(t.id,'edit',patch,true).mark,'C');
}
console.log('12 drafts and their reference edits checked');
