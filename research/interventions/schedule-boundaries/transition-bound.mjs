import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/transition-bound/'+name+'.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);

// The verifier sees only k and the label service. No examination of source endpoints.
function verify(arm, candidate, k, lookup) {
  const n = candidate.length;
  const limit = 2*k;
  const scan = () => {
    for (let i = 0; i < n; i++) if (lookup(i) !== candidate[i]) return false;
    return true;
  };
  if (arm === 'scan') return { path:'scan', accepted:scan() };
  const points = new Set();
  let changes = 0;
  for (let i = 0; i < n; i++) {
    const previous = (i+n-1)%n;
    if (candidate[previous] === candidate[i]) continue;
    if (++changes > limit) return { path:'excess', accepted:false };
    points.add(previous).add(i);
  }
  if (changes < limit && arm === 'bound') return { path:'fallback', accepted:scan() };
  if (!changes) points.add(0);
  for (const i of points) if (lookup(i) !== candidate[i]) return { path:'probe', accepted:false };
  return { path:'probe', accepted:true };
}

// [first minute, duration]. The service tests membership, the grader paints each run.
const daily = {
  empty: [],
  full: [[208,1440]],
  overnight: [[1320,180],[240,70]],
  hidden: [[300,40],[980,1]],
  adjacent: [[120,40],[160,20]],
  overlap: [[1380,100],[10,130]],
  nested: [[160,50],[164,10],[750,30]],
  covered: [[0,920],[850,650]],
};

function paint(windows, n) {
  const bits = Array(n).fill('0');
  for (const [start, duration] of windows) {
    for (let i = 0; i < duration; i++) bits[(start+i)%n] = '1';
  }
  return bits.join('');
}

function variants(windows, bits) {
  const n = bits.length;
  const flip = bit => bit === '0' ? '1' : '0';
  const files = new Set([bits,'0'.repeat(n),'1'.repeat(n),[...bits].map(flip).join(''),
    bits.slice(1)+bits[0], bits.at(-1)+bits.slice(0,-1)]);
  for (let i = 0; i < n; i++) files.add(bits.slice(0,i)+flip(bits[i])+bits.slice(i+1));
  for (const w of windows) files.add(paint(windows.filter(other => other !== w),n));
  return files;
}

function* configurations(task) {
  if (task !== "tiny") { yield daily[task]; return; }
  const runs = Array.from({length:36},(_,i) => [Math.floor(i/6),i%6+1]);
  yield [];
  for (const a of runs) {
    yield [a];
    for (const b of runs) yield [a,b];
  }
}

const tiny = Array.from({length:64},(_,i) => i.toString(2).padStart(6,'0'));
const counters = () => ({cases:0,reads:0,errors:0,fallback:0,excess:0});
function measure(task, arm) {
  const stats = { clean:counters(), faulty:counters() };
  for (const windows of configurations(task)) {
    const n = task === 'tiny' ? 6 : 1440;
    const truth = paint(windows,n);
    const omission = task === "hidden" ? paint(windows.slice(0,1),n) : null;
    for (const file of task === 'tiny' ? tiny : variants(windows,truth)) {
      const clean = file === truth;
      const group = clean ? stats.clean : stats.faulty;
      const { path, accepted } = verify(arm,file,windows.length,i => {
        group.reads++;
        return windows.some(([start,len]) => (i-start+n)%n < len) ? '1' : '0';
      });
      group.cases++;
      if (accepted !== clean) group.errors++;
      if (path === 'fallback' || path === 'excess') group[path]++;
      if (file === omission) stats.omissionAccepted = accepted;
    }
  }
  return stats;
}

const suites = {};
const outcomes = jobs.map(job => {
  const group = suites[job.task] ??= {};
  const r = group[job.arm] = measure(job.task,job.arm);
  return {...job, mark:r.clean.errors || r.faulty.errors ? 'F' : 'P', usd:0};
});
const dailyReads = arm => Object.keys(daily).reduce((sum,key) => sum+suites[key][arm].faulty.reads,0);
const advance = outcomes.every(o => o.arm === 'unsafe' || o.mark === 'P')
  && suites.hidden.unsafe.omissionAccepted
  && ['overnight','hidden'].every(key => suites[key].bound.clean.reads*100 <= suites[key].scan.clean.reads)
  && dailyReads('bound') < dailyReads('scan');
const card = score(plan,{planHash,date:new Date().toISOString().slice(0,10),outcomes});
const decision = advance ? 'advance' : 'hold';
if (process.argv.includes('--check')) {
  const saved = read('result');
  for (const key of ['planHash','scores']) assert.deepEqual(saved[key],card[key]);
  assert.deepEqual(saved.suites,suites);
  assert.equal(saved.decision,decision);
}
console.log(JSON.stringify({...card,decision,suites},null,2));
