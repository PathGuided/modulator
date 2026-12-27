import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { truth,grade } from './grade.mjs';

const read = file=>JSON.parse(readFileSync(new URL('./trials/views/'+file+'.json',import.meta.url)));
const plan = read('plan');
const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'4f8ec547cc1dc238d5da60722575b6b97df1aeec387bdce5bb809ba884b0c5d4');
const count = str=>[...str].reduce((s,v)=>s+Number(v),0);
const flags = arr=>arr.map(Number).join('');
const modes = plan.cases.map(([,mode])=>mode);
const passes = row=>[...row.marks].filter(m=>m==='P').length;
const wanted = modes.flatMap(mode=>truth(mode).needed).length;
const historical = modes.flatMap(mode=>truth(mode).older).length;
const assignment = x=>x==='old'?'a':'b';
const decode = str=>[...str].map(x=>x==='a'?'old':'second');
async function replay() {
  const {projects,calibration} = await import('./project.mjs');
  const {arms} = await import('./identify.mjs');
  assert.deepEqual(arms,Object.keys(plan.arms));
  const names = [...plan.cases,...calibration].map(([path])=>path);
  assert.equal(new Set(names).size,names.length);
  const data = await projects(async run=>{
    const rows = [];
    for (const pair of plan.cases) {
      const row = await run(pair);
      for (const ids of Object.values(row.decisions)) assert.ok(ids.every(id=>['old','second'].includes(id)));
      rows.push(row);
    }
    return rows;
  });
  const outcomes = jobs.map(job=>{
    const i = plan.tasks.indexOf(job.task);
    return {...job,usd:0,mark:grade(modes[i],data[i].decisions[job.arm]).mark};
  });
  const report = score(plan,{planHash,date:'2026-12-27',outcomes});
  for (const k of ['raw','status']) report[k] = flags(data.map(d=>d[k]));
  report.size = data.map(d=>d.size);
  for (const s of report.scores) {
    s.ids = data.map(d=>d.decisions[s.arm].map(assignment).join(''));
  }
  return report;
}

const output = process.argv.includes('--report');
const stored = output ? null : read('result');
const report = output || process.argv.includes('--replay') ? await replay() : stored;
const metrics = {};
for (const row of report.scores) {
  assert.equal(row.ids.length,modes.length);
  const results = row.ids.map((ids,i)=>{
    assert.match(ids,/^(a?b?|b)$/);
    return grade(modes[i],decode(ids));
  });
  assert.equal(row.marks,results.map(r=>r.mark).join(''));
  const totals = key=>count(results.map(r=>r[key]));
  const {extra,redundant,missing} = metrics[row.arm] = {
    extra:totals('extra'),redundant:totals('redundant'),missing:totals('missing'),
  };
  console.error(row.arm,row.marks,passes(row),'active',wanted-missing,'/',wanted,
    'older',redundant,'/',historical,'false',extra);
}
const [old,,latest,,event,receipt] = report.scores;
const gains = passes(event)-passes(old);
const lost = old.ids.some((ids,i)=>truth(modes[i]).needed.some(id=>
  decode(ids).includes(id) && !decode(event.ids[i]).includes(id)));
const decision = gains<=0 || metrics.event.extra?'retire':
  gains>=3 && passes(event)>passes(latest) && !metrics.event.redundant &&
  passes(event)>=passes(receipt) && !lost?'advance':'hold';
console.error('decision',decision);
if (output) console.log(JSON.stringify(report));
else {
  summarize(plan,stored);
  const {decision:verdict,finding,next,...evidence} = stored;
  assert.equal(verdict,decision);
  if (report!==stored) assert.deepEqual(report,evidence);
}
