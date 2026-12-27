import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './excerpts.mjs';
import { compare,grade } from './evidence.mjs';
import plan from './trials/split/plan.json' with {type:'json'};

const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'fb93252d44ca1197f84e4d4d88f8615ebb329868705e01c1225bb35e6fab0150');
assert.deepEqual(Object.keys(plan.arms),arms);
const run = process.argv.includes('--run');
const saved = run ? null : JSON.parse(readFileSync(new URL('./trials/split/result.json',import.meta.url)));
const records = saved?.records ?? {};
if (run) {
  const {history} = await import('./history.mjs');
  for (const task of new Set(jobs.map(j=>j.task))) {
    const trace = await history(task);
    const rows = compare(trace);
    console.error(task,arms.map(a=>grade(task,rows[a])).join(''));
    records[task] = rows;
  }
}
const outcomes = jobs.map(j=>({...j,usd:0,mark:grade(j.task,records[j.task][j.arm])}));
const report = score(plan,{planHash,outcomes,date:saved?.date??new Date().toISOString().slice(0,10)});
report.records = records;
for (const s of report.scores) {
  const rows = plan.tasks.map(t=>records[t][s.arm]);
  s.added = rows.reduce((sum,r)=>sum+r.added,0);
  s.displaced = rows.filter(r=>!r.sameSteps).length;
  s.noise = rows.flatMap(r=>r.bash).filter(([cmd,exit,text])=>text && (!exit || cmd.startsWith('cat '))).length +
    Number(Boolean(records.loader[s.arm].bash[0]?.[2]));
}
const [stock,prefix,marker,named] = report.scores;
const gains = (a,b) => [...a.marks].filter((m,i)=>m==='P' && b.marks[i]==='F').length;
const better = gains(named,stock);
const enough = better>=3 && gains(named,prefix)>0 && gains(named,marker)>0 &&
  !gains(stock,named) && !named.noise && !named.displaced;
report.decision = enough?'advance':better?'hold':'retire';
if (run) console.log(JSON.stringify(report));
else {
  const {finding,next,...expected} = saved;
  assert.deepEqual(report,expected);
  summarize(plan,saved);
  for (const r of report.scores) console.log(r.arm,r.marks,r.added,r.displaced,r.noise);
  console.log(report.decision);
}
