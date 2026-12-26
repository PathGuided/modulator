import assert from 'node:assert/strict';
import { isDeepStrictEqual as same } from 'node:util';
import { tasks,history,unsupported,apply } from './manifest.mjs';

for (const task of tasks) {
  const {before,after}=history(task);
  const fields=Object.fromEntries(Object.entries(after).filter(([k,v])=>!same(before[k],v)));
  assert.deepEqual(apply(before,'fields',{fields}),after);
  assert.deepEqual(apply(before,'merge',{merge:fields}),after);
  const add=[];
  for (const [field,value] of Object.entries(fields)) {
    const old=before[field];
    if (Array.isArray(old)) {
      for (const [i,v] of value.entries()) if (!old.includes(v)) add.push([field,value[i-1],v]);
    } else if (old && typeof old==='object') {
      for (const [key,v] of Object.entries(value)) if (!Object.hasOwn(old,key)) add.push([field,key,v]);
    }
  }
  assert.equal(same(apply(before,'choice',{add}),after),!unsupported.has(task),task);
  assert.deepEqual(before,history(task).before);
}
const original={files:['A'],scripts:{test:'old'}};
for (const add of [[['files','B','X']],[['scripts','test','new']],[['bin','key','path']],[['files','A','B'],['scripts','test','new']]]) {
  assert.equal(apply(original,'choice',{add}),null);
}
assert.deepEqual(original,{files:['A'],scripts:{test:'old'}});
console.log('Checked both general editors, eight expressible changes and four necessary fallbacks.');
