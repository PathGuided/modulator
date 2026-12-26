// Descriptive analysis of the registered run. No fresh timings.
import { readFileSync } from 'node:fs';
const read = name => JSON.parse(readFileSync(new URL('./'+name+'.json', import.meta.url)));
const { data } = read('result');
const { tasks, arms, repeats } = read('plan');
const profiles = Object.keys(read('windows').windows).length;
const valid = ['clean','early','late','omitted'];
const total = xs => xs.reduce((s,x) => s+x, 0);
const sorted = xs => [...xs].sort((x,y) => x-y);
const pool = (tasks,arm) => {
  const rows = tasks.map(t => data[t][arm]);
  const times = Array.from({length:repeats}, (_,i) => total(rows.map(r => r.us[i]))/rows.length);
  const queries = total(rows.map(r => r.queries));
  return {times,queries};
};

for (const task of [...tasks,'pooled']) {
  for (const arm of Object.keys(arms)) {
    const {times,queries} = pool(task==='pooled' ? valid : [task], arm);
    const sortedTimes = sorted(times);
    console.log(task, arm, 'queries', queries, 'min/median/max us',
      sortedTimes[0], sortedTimes[Math.floor(repeats/2)], sortedTimes.at(-1));
  }
}

const scan = pool(valid,'scan');
const bound = pool(valid,'bound');
const render = pool(valid,'render');
for (const [name,comparator] of Object.entries({scan,render})) {
  console.log('Blocks saving 20% vs',name,bound.times.filter((t,i)=>t<=0.8*comparator.times[i]).length);
}
// Solve B + M + qB * L <= 0.8 * (S + qS * L) for added delay L.
const margin = (0.8*scan.queries-bound.queries)/(valid.length*profiles);
for (const metadata of [0,10,100]) {
  const delays = bound.times.map((b,i) => Math.max(0,(b+metadata-0.8*scan.times[i])/margin));
  console.log('Added metadata us',metadata,'minimum added us/query for seven scan wins',sorted(delays)[6]);
}
