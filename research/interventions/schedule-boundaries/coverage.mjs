// Exploratory follow-up only. These are checker tests, not model attempts.
import assert from 'node:assert/strict';
import { tasks,expected,examples,slots,runs } from './schedule.mjs';

const hit = (probes,fault) => probes.some(({slot,run})=>fault[slot]!==run);
const summary = {};
for (const [index,task] of tasks.entries()) {
  const clean=slots.map(s=>runs(expected[index],s));
  const step = (s,d)=> (s+d+288)%288;
  const cuts=slots.filter(s=>clean[s]!==clean[step(s,-1)]);
  assert.equal(cuts.length,4);
  const probes={
    interior:examples(task,'interior'),
    boundary:examples(task,'boundary'),
    both:[...examples(task,'interior'),...examples(task,'boundary')],
    paired:cuts.flatMap(cut=>[cut,step(cut,-1)]).map(slot=>({slot,run:clean[slot]})),
  };
  for (const suite of Object.values(probes)) assert.ok(!hit(suite,clean));

  function count(kind,fault) {
    const row=summary[kind]??={faults:0,interior:0,boundary:0,both:0,paired:0};
    row.faults++;
    for (const [name,suite] of Object.entries(probes)) if (hit(suite,fault)) row[name]++;
  }
  for (const cut of cuts) {
    for (const delta of [-12,-1,1,12]) {
      const fault=[...clean];
      for (let i=Math.min(0,delta);i<Math.max(0,delta);i++) {
        const slot=step(cut,i);
        fault[slot]=!clean[slot];
      }
      // Reject a fixture that moved the edge across another transition.
      const changes=slots.filter(s=>fault[s]!==fault[step(s,-1)]);
      assert.equal(changes.length,4);
      assert.ok(!changes.includes(cut)&&changes.includes(step(cut,delta)));
      count(Math.abs(delta)===1?'fiveMinutes':'oneHour',fault);
    }
  }
  // Also corrupt one decision anywhere, independently of the existing transitions.
  for (const slot of slots) {
    const fault=[...clean];
    fault[slot]=!fault[slot];
    count('arbitraryTick',fault);
  }
}
console.table(summary);
