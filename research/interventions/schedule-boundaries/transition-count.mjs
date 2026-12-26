import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/transition-count/'+name+'.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);

// Only the local candidate is available to scan. The reference is a point reader.
function verify(arm, candidate, count, readTick) {
  const n = candidate.length;
  const points = new Set();
  let changes = 0;
  for (let i = 0; i < n; i++) {
    const previous = (i+n-1)%n;
    if (candidate[i] === candidate[previous]) continue;
    changes++;
    points.add(previous).add(i);
  }
  if (changes !== count) return 'count';
  if (!changes) points.add(0);
  const probes = arm === 'bracket' ? points :
    Array.from({length:points.size}, (_,i) => Math.floor(i*n/points.size));
  let correct = true;
  for (const i of probes) if (readTick(i) !== candidate[i]) correct = false;
  return correct ? 'accept' : 'mismatch';
}

// Generate trusted counts separately from the candidate's index loop.
const countChanges = s => (s+s[0]).match(/(?=01|10)/g)?.length ?? 0;
const bits = Array.from({length:256}, (_,i) => i.toString(2).padStart(8,'0'));
const daily = {
  constant: '0'.repeat(96),
  overnight: '1'.repeat(13)+'0'.repeat(66)+'1'.repeat(17),
  split: '0'.repeat(20)+'1'.repeat(16)+'0'.repeat(8)+'1'.repeat(24)+'0'.repeat(28),
  spikes: '10'.padEnd(30,'0')+'11'.padEnd(45,'0')+'1'.padEnd(21,'0'),
  alternating: '01'.repeat(48),
};
const flip = bit => bit === '1' ? '0' : '1';

function variants(s) {
  const values = new Set([s, [...s].map(flip).join('')]);
  for (let i = 0; i < s.length; i++) {
    values.add(s.slice(0,i)+flip(s[i])+s.slice(i+1));
    values.add(s.slice(i)+s.slice(0,i));
  }
  return values;
}

function measure(task, arm, trusted = true) {
  const result = {cases:0, countRejects:0, falseAccepts:0, falseRejects:0, reads:0, full:0, maxClean:0};
  for (const s of task === 'tiny' ? bits : [daily[task]]) {
    assert.equal(s.length, task === 'tiny' ? 8 : 96);
    const referenceCount = countChanges(s);
    for (const candidate of task === 'tiny' ? bits : variants(s)) {
      const count = trusted ? referenceCount : countChanges(candidate);
      let reads = 0;
      const verdict = verify(arm, candidate, count, i => { reads++; return s[i]; });
      result.cases++;
      result.reads += reads;
      result.full += s.length;
      if (verdict === 'count') result.countRejects++;
      if (s === candidate) {
        result.maxClean = Math.max(result.maxClean, reads);
        if (verdict !== 'accept') result.falseRejects++;
      } else if (verdict === 'accept') result.falseAccepts++;
    }
  }
  return result;
}

const exact = {};
const outcomes = jobs.map(job => {
  const group = exact[job.task] ??= {};
  const r = group[job.arm] = measure(job.task, job.arm);
  return {...job, mark:r.falseAccepts || r.falseRejects ? 'F' : 'P', usd:0};
});
for (const task of plan.tasks) {
  const group = exact[task];
  assert.equal(group.grid.reads, group.bracket.reads);
  assert.equal(group.grid.countRejects, group.bracket.countRejects);
  group.untrustedMisses = measure(task, 'bracket', false).falseAccepts;
}
const groups = Object.values(exact);
const advance = groups.every(g => !g.bracket.falseAccepts && !g.bracket.falseRejects)
  && groups.some(g => g.grid.falseAccepts)
  && Object.keys(daily).every(k => countChanges(daily[k]) > 6 || exact[k].bracket.maxClean <= 24);
const card = score(plan, {planHash,date:new Date().toISOString().slice(0,10),outcomes});
const decision = advance ? 'advance' : 'hold';
if (process.argv.includes('--check')) {
  const saved = read('result');
  for (const key of ['planHash','scores']) assert.deepEqual(saved[key],card[key]);
  assert.deepEqual(saved.exact,exact);
  assert.equal(saved.decision,decision);
}
console.log(JSON.stringify({...card,decision,exact},null,2));
