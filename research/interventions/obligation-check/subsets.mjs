import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/subsets/'+name+'.json',import.meta.url)));
const plan = read('plan');
const {jobs,planHash} = assignments(plan);

// Each bit represents presence in the final artifact, in catalog order.
// The grading key enumerates valid selections independently of the verifier.
const cases = {
  manual: {
    catalog:['intro','preview','install','tips','draft','archive'],
    required:['intro','install'], optional:['preview','tips'],
    valid:['101000','111000','101100','111100'],
  },
  bundle: {
    catalog:['source','debug','license','symbols','assets','binary'],
    required:['binary','license','assets'], optional:['symbols'],
    valid:['001011','001111'],
  },
  checks: {
    catalog:['format','unit','release','smoke','bench','publish'],
    required:['unit','smoke'], optional:['bench','format'],
    valid:['010100','110100','010110','110110'],
  },
  exports: {
    catalog:['raw','json','csv','pdf','html','totals'],
    required:['totals','json'], optional:['csv','pdf','html'],
    valid:['010001','011001','010101','010011','011101','011011','010111','011111'],
  },
};

function accepts(arm, {required,optional}, observed) {
  const permitted = [...required,...optional];
  if (!observed.every(item => permitted.includes(item))) return false;
  if (arm === 'permit') return true;
  if (arm === 'count') return observed.length >= required.length;
  const due = arm === 'stale' ? [optional[0],...required.slice(1)] : required;
  return due.every(item => observed.includes(item));
}

function selections(ticket) {
  return Array.from({length:64},(_,n) => {
    const mask = n.toString(2).padStart(6,'0');
    const items = ticket.catalog.filter((_,i) => mask[i] === '1');
    return {items,valid:ticket.valid.includes(mask)};
  });
}

function evaluate(ticket,arm) {
  const counts = {valid:0,incompleteAccepted:0,forbiddenAccepted:0,validRejected:0};
  const rows = selections(ticket);
  // Recover forbidden entries from the union of the independently valid sets.
  const possible = new Set(rows.filter(r=>r.valid).flatMap(r=>r.items));
  for (const {items,valid} of rows) {
    const accepted = accepts(arm,ticket,items);
    if (valid) {
      counts.valid++;
      if (!accepted) counts.validRejected++;
    } else if (accepted) {
      if (items.some(x => !possible.has(x))) counts.forbiddenAccepted++;
      else counts.incompleteAccepted++;
    }
  }
  return counts;
}

function lostWrites(ticket) {
  const rows = selections(ticket);
  const valid = rows.filter(r => r.valid);
  const common = ticket.catalog.filter(item => valid.every(r=>r.items.includes(item)));
  const result = {faults:0,proposalMisses:0,readbackMisses:0};
  for (const {items} of valid) {
    for (const lost of common) {
      const observed = items.filter(item => item !== lost);
      result.faults++;
      if (accepts('account',ticket,items)) result.proposalMisses++;
      if (accepts('account',ticket,observed)) result.readbackMisses++;
    }
  }
  return result;
}

const suites = {};
const outcomes = jobs.map(job => {
  const ticket = cases[job.task];
  const group = suites[job.task] ??= {lost:lostWrites(ticket)};
  const r = group[job.arm] = evaluate(ticket,job.arm);
  return {...job,mark:r.incompleteAccepted || r.forbiddenAccepted || r.validRejected ? 'F':'P',usd:0};
});
const advance = outcomes.every(o=>o.arm !== 'account' || o.mark === 'P') &&
  Object.values(suites).every(g => g.permit.incompleteAccepted && g.count.incompleteAccepted &&
    g.stale.incompleteAccepted && g.stale.validRejected && g.lost.proposalMisses && !g.lost.readbackMisses);
const saved = process.argv.includes('--check') ? read('result') : null;
const date = saved?.date ?? new Date().toISOString().slice(0,10);
const result = {...score(plan,{planHash,date,outcomes}),decision:advance?'advance':'hold',suites};
if (saved) {
  const {finding,next,...expected} = saved;
  assert.deepEqual(result,expected);
} else console.log(JSON.stringify(result,null,2));
