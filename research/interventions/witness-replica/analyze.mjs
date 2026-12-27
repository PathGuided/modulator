import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { grade } from './grade.mjs';
import plan from './trials/linked/plan.json' with { type:'json' };

const {jobs, planHash} = assignments(plan);
assert.equal(planHash,'bb9a895a58f42537ca19a8f60b94ad4a702a0abce9eddcb3e0a4b7871b46bc43');
const [mode, path] = process.argv.slice(2);
assert([undefined,'--measure','--replay'].includes(mode));
const saved = mode==='--measure' ? null : JSON.parse(readFileSync(new URL('./trials/linked/result.json',import.meta.url)));
const date = saved?.date ?? new Date().toISOString().slice(0,10);
let log;
if (!saved) {
  log = join(realpathSync(dirname(resolve(path))),basename(path));
  assert(relative(realpathSync(resolve(import.meta.dirname,'../../..')), log).startsWith('..'+sep));
  writeFileSync(log, JSON.stringify({date,planHash})+'\n',{flag:'wx',mode:0o600});
}
const block = jobs.filter(j => j.repeat===1);
const first = [...new Set(block.map(j=>j.task))].flatMap(t=>block.filter(j=>j.task===t));
const order = first.concat(first.toReversed().map(j=>({...j,repeat:2})));
const rows = [], outcomes = [];
const observe = mode && (await import('./fixture.mjs')).observe;
for (const [i, job] of order.entries()) {
  const {task,arm} = job;
  const row = mode ? await observe(task,arm) : saved.rows[i];
  if (log) appendFileSync(log,JSON.stringify({...job,...row})+'\n');
  if (mode==='--replay') {
    row.elapsedMs = saved.rows[i].elapsedMs;
    row.updateMs = saved.rows[i].updateMs;
    assert.deepEqual(row,saved.rows[i]);
  }
  assert(Number.isFinite(row.elapsedMs) && row.elapsedMs>0);
  assert.equal(row.fetched+row.hits,3);
  assert.equal(row.hits, arm==='both' ? (task==='move'?1:2) : 0);
  rows.push(row);
  outcomes.push({...job,mark:grade(task,row),elapsedMs:row.elapsedMs,usd:0});
}
const report = score(plan,{date,planHash,outcomes});
report.rows = rows;
function ratio(control) {
  const ratios = outcomes.filter(r=>r.arm==='both').map(r=>
    r.elapsedMs/outcomes.find(c=>c.arm===control && c.task===r.task && c.repeat===r.repeat).elapsedMs
  ).sort((a,b)=>a-b);
  assert.equal(ratios.length,16);
  return (ratios[7]+ratios[8])/2;
}
for (const s of report.scores) {
  const samples = rows.filter((_,i)=>order[i].arm===s.arm);
  s.queries = samples.reduce((v,row)=>v+row.queries,0);
  s.fetches = samples.reduce((v,row)=>v+row.fetched,0);
  s.blocks = [1,2].map(b=>outcomes.filter(r=>r.arm===s.arm && r.repeat===b).reduce((v,r)=>v+r.elapsedMs,0));
}
const [stock,project,both] = report.scores;
assert.equal(stock.marks,'P'.repeat(16));
report.ratios = {stock:ratio('stock'),project:ratio('project')};
const faster = both.queries*2<=stock.queries && both.blocks.every((v,i)=>v<stock.blocks[i]) &&
  report.ratios.stock<=0.85 && report.ratios.project<=0.90;
report.decision = both.marks.includes('F')?'retire':faster && !project.marks.includes('F')?'advance':'hold';
if (saved) {
  const {finding,next,...expected} = saved;
  assert.deepEqual(report,expected);
  summarize(plan,saved);
  for (const r of report.scores) console.log(r.arm,r.marks,r.blocks,r.queries,r.fetches);
  console.log(report.decision,report.ratios);
} else console.log(JSON.stringify(report));
