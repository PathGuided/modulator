import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sumUsd } from '../../trials/registry.mjs';
import { analyze as sourceReport } from '../source-twins/analyze.mjs';
import { routes, read as sourceRead } from '../source-twins/probe.mjs';
import { analyze as verdictReport } from '../decision-sensitivity/analyze.mjs';
import { read as verdictRead } from '../decision-sensitivity/review.mjs';

function sources(ids) {
  return ids.flatMap(id => {
    const log = sourceRead(id,'observations');
    const saved = sourceRead(id,'result');
    const replay = sourceReport(id,log);
    for (const key of Object.keys(replay)) assert.deepEqual(replay[key],saved[key]);
    return log.outcomes;
  });
}
const names = Object.keys(routes);
const reviews = verdictRead('observations');
assert.deepEqual(verdictReport(reviews),verdictRead('result'));
const workloads = {
  approval:sources(names),
  inventory:sources(names.map(id => 'logs-'+id)),
  balanced:sources(['balanced']),
  verdict:reviews.outcomes,
};

const count = (xs,fn) => xs.filter(fn).length;
function audit(rows, error) {
  const excluded = {
    cutoff:count(rows,r => r.mark === 'C'),
    invalid:count(rows,r => r.mark === 'I'),
    unknown:count(rows,r => r.source === 'unknown'),
  };
  const items = rows.filter(r => ['P','F'].includes(r.mark) && r.source !== 'unknown');
  const n = items.length;
  assert.equal(n+excluded.cutoff+excluded.invalid+excluded.unknown,rows.length);
  const slots = Math.floor(n/4);
  const errors = count(items,error);
  const cutoff = items.map(r => r.confidence).sort((a,b) => a-b)[slots-1] ?? -1;
  // All rows below the cutoff enter. Only the tied group shares the remaining slots.
  const first = items.filter(r => r.confidence < cutoff);
  const tied = items.filter(r => r.confidence === cutoff);
  const known = count(first,error);
  const possible = count(tied,error);
  const open = slots-first.length;
  assert.ok(open >= 0 && open <= tied.length);
  return {
    ...excluded,n,slots,errors,
    high:count(items,r => error(r) && r.confidence >= 90),
    random:n ? slots*errors/n : 0,
    ranked:known+(open ? open*possible/tied.length : 0),
    min:known+Math.max(0,open-(tied.length-possible)),
    max:known+Math.min(possible,open),
  };
}

function sum(rows) {
  return Object.fromEntries(Object.keys(rows[0]).map(key =>
    [key,rows.reduce((total,row) => total+row[key],0)]));
}
function summarize(rows, error) {
  const byRoute = {};
  for (const [name,[model]] of Object.entries(routes)) {
    const own = rows.filter(r => r.model === model);
    const formats = [...new Set(own.map(r => r.arm))];
    const groups = formats.map(arm => audit(own.filter(r => r.arm === arm),error));
    byRoute[name] = sum(groups);
  }
  return {byRoute,total:sum(Object.values(byRoute))};
}

const report = {};
for (const [name,rows] of Object.entries(workloads)) {
  const wrong = name === 'verdict' ? r => r.mark === 'F'
    : r => r.source !== (r.task.endsWith('-file') ? 'file' : 'reminder');
  const {byRoute,total} = summarize(rows,wrong);
  const qualifies = total.errors > 0 && total.ranked-total.random >= 0.1*total.errors &&
    Object.values(byRoute).every(g => g.ranked >= g.random);
  report[name] = {calls:rows.length,usd:sumUsd(rows),total,byRoute,qualifies};
}
const result = {
  report,
  falseAccepts:summarize(reviews.outcomes,r => r.mark === 'F' && r.verdict === 'accept'),
  prioritize:Object.values(report).every(r => r.qualifies) ? 'advance' : 'hold',
  escaped:Object.values(report).some(({total}) => total.min < total.errors),
};
if (process.argv.includes('--check')) {
  const saved = new URL('./trials/quarter/evidence.json',import.meta.url);
  assert.deepEqual(result,JSON.parse(readFileSync(saved)));
}
console.log(JSON.stringify(result,null,2));
