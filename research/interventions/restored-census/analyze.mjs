import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms,judge,labels } from './grade.mjs';

const read = file=>JSON.parse(readFileSync(new URL('./trials/quotes/'+file+'.json',import.meta.url)));
const plan = read('plan');
const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'a864247ae30c6591f31ad860d53e68dc7cb2effdbe7091ef4bbd0b46e51d9dd6');
assert.deepEqual(Object.keys(plan.arms),arms);
const flags = list=>list.map(Number).join('');
const count = s=>[...s].filter(x=>x==='1').length;
async function replay() {
  const {projects,companion} = await import('./review.mjs');
  const {calibration} = await import('./source.mjs');
  const names = [...calibration,companion,...plan.cases].map(x=>x[1]);
  assert.equal(names.length,new Set(names).size);
  const rows = await projects(async run=>{
    const data = [];
    for (const spec of plan.cases) {
      const r = await run(spec);
      const values = labels(r);
      const marks = Object.fromEntries(arms.map(a=>[a,judge(r,values[a])]));
      data.push({marks,raw:r.raw,stored:r.visible.startsWith('[output stored outside checkout at ')});
    }
    return data;
  });
  const outcomes = jobs.map(job=>({...job,mark:rows[plan.tasks.indexOf(job.task)].marks[job.arm].mark,usd:0}));
  const report = score(plan,{planHash,date:'2026-12-27',outcomes});
  report.raw = flags(rows.map(r=>r.raw));
  report.stored = flags(rows.map(r=>r.stored));
  report.available = flags(rows.map(r=>r.marks.published.available));
  for (const s of report.scores) {
    for (const k of ['exact','wrong']) s[k] = flags(rows.map(r=>r.marks[s.arm][k]));
  }
  return report;
}

const output = process.argv.includes('--report');
const stored = output ? null : read('result');
const report = output || process.argv.includes('--replay') ? await replay() : stored;
for (const row of report.scores) {
  const forced = [...row.marks].map((_,i)=>row.wrong[i]==='1' ||
    (row.exact[i]==='0' && report.available[i]==='1')?'F':'P').join('');
  assert.equal(forced,row.marks);
  console.error(row.arm,row.marks,'correct quotes',count(row.exact),'wrong',count(row.wrong));
}
const [published,,marker,head] = report.scores;
const meets = row=>count(published.wrong)>=2 && !count(row.wrong) && row.exact===published.exact;
const decision = !count(published.wrong)?'retire':meets(head)?'advance':'hold';
console.error('decision',decision,'marker clears threshold',meets(marker));
if (output) console.log(JSON.stringify(report));
else {
  summarize(plan,stored);
  const {decision:verdict,finding,next,...evidence} = stored;
  assert.equal(verdict,decision);
  if (report!==stored) assert.deepEqual(report,evidence);
}
