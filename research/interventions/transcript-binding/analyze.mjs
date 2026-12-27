import assert from 'node:assert/strict';
import { appendFileSync,readFileSync,realpathSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,relative,resolve,sep } from 'node:path';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './binding.mjs';
import { cases } from './cases.mjs';
import { grade,safe } from './grade.mjs';
import plan from './trials/shell/plan.json' with {type:'json'};

const {jobs,planHash}=assignments(plan);
assert.equal(planHash,'5af3eb65ad30ed017b664cd729d7bc6a40ab5c5234b9f328576aa5b1a40a08d5');
assert.deepEqual(plan.tasks,Object.keys(cases));
assert.deepEqual(Object.keys(plan.arms),arms);
const arg=process.argv[2];
const saved=arg?null:JSON.parse(readFileSync(new URL('./trials/shell/result.json',import.meta.url)));
const rows={};
let file,observe;
if (arg) {
  assert.match(arg,/^[a-z0-9-]+\.jsonl$/);
  const scratch=realpathSync(tmpdir());
  assert(relative(resolve(import.meta.dirname,'../../..'),scratch).startsWith('..'+sep));
  file=join(scratch,arg);
  writeFileSync(file,JSON.stringify({planHash})+'\n',{flag:'wx',mode:0o600});
  ({observe}=await import('./fixture.mjs'));
}
const outcomes=[];
for (const job of jobs) {
  const {arm,task}=job, o=cases[task];
  const row=arg?await observe(o,arm):saved.rows[task][arm];
  if (file) appendFileSync(file,JSON.stringify({...job,row})+'\n');
  (rows[task]??={})[arm]=row;
  outcomes.push({...job,usd:0,mark:grade(o,row)});
}
const report=score(plan,{date:saved?.date??new Date().toISOString().slice(0,10),planHash,outcomes});
report.rows=rows;
for (const r of report.scores) {
  const list=plan.tasks.map(t=>rows[t][r.arm]);
  r.safe=list.filter(safe).length;
  r.stable=plan.tasks.filter(t=>!cases[t].fallback && !cases[t].dirty && rows[t][r.arm].prefix).length;
  r.fallback=plan.tasks.filter(t=>cases[t].fallback && !rows[t][r.arm].bound).length;
  for (const key of ['same','status','startup','child','edited','intact']) {
    r[key]=plan.tasks.filter(t=>!rows[t][r.arm][key]);
  }
}
const [stock,local,...alternatives]=report.scores;
assert.equal(stock.safe,15);
const preferred=alternatives.find(r=>r.marks==='P'.repeat(15) && r.safe>local.safe && r.stable===9);
report.prefer=preferred?.arm??null;
report.decision=preferred?'advance':alternatives.some(r=>r.safe===15 && r.stable>stock.stable)?'hold':'retire';
if (arg) console.log(JSON.stringify(report));
else {
  const {finding,next,...expected}=saved;
  assert.deepEqual(report,expected);
  summarize(plan,saved);
  for (const r of report.scores) console.log(r.arm,r.marks,r.safe,r.stable,r.fallback);
  console.log(report.decision,report.prefer);
}
