import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Local wall times of the outer window and its internal pause, in order.
// Each bit says whether the legacy scheduler runs at that exact time.
const policies = [
  ['index', 330, ['08:00','11:25','13:20','17:40'], '1001'],
  ['cache', -420, ['06:15','09:10','14:20','21:00'], '1010'],
  ['sync', 585, ['07:35','12:10','14:40','18:50'], '1100'],
  ['report', -210, ['05:10','08:35','14:15','21:40'], '1001'],
  ['images', 345, ['01:25','05:30','14:35','22:15'], '1010'],
  ['archive', -285, ['04:35','10:15','13:25','20:05'], '1100'],
];
export const tasks = policies.flatMap(([name])=>[name+'-a',name+'-b']);

function policy(task) {
  const i=tasks.indexOf(task);
  assert.ok(i>=0);
  const [,offset,times,bits]=policies[Math.floor(i/2)];
  const run=Array.from(bits,b=>Boolean(Number(b)^(i%2)));
  return {offset,times,run};
}
export function examples(task,arm) {
  const {offset,times,run}=policy(task);
  return times.map((time,i)=>{
    const [hours,minutes]=time.split(':').map(Number);
    const cut=(hours*60+minutes-offset+1440)/5;
    // Move the control probe 30 minutes into the same equivalence class.
    const inside=run[i] === (i%2===0);
    const delta=arm==='boundary'?0:(inside?6:-6);
    return {slot:(cut+delta)%288,run:run[i]};
  });
}
export function prompt(task,arm) {
  const {offset,times:[open,pause,resume,close],run}=policy(task);
  const probes=examples(task,arm).map(({slot,run})=>String(slot).padStart(3,'0')+' '+(run?'RUN':'SKIP'));
  return [
    'Migrate a daily scheduler to UTC slots. A slot is a single tick every five minutes, 0 at 00:00 UTC through 287 at 23:55 UTC.',
    'Local time equals UTC plus ('+offset+') minutes, wrapping daily. There are no daylight saving changes.',
    'Run only within the local window from '+open+(run[0]?' inclusive':' exclusive')+' to '+close+(run[3]?' inclusive.':' exclusive.'),
    'Within it, skip a local pause from '+pause+(run[1]?' exclusive':' inclusive')+' to '+resume+(run[2]?' exclusive.':' inclusive.'),
    'The old scheduler logged these UTC slots and outcomes:',
    ...probes,
    'Write schedule.json. Return only {"ranges":[[first,last],...]} for all RUN slots. Both endpoints are inclusive integers. Split any wrap at UTC midnight. Use standard JSON numbers without leading zeros.',
  ].join('\n');
}

// Hand-derived UTC ranges. The prompt and probe selector never read this table.
export const expected = [
  [[30,70],[95,146]], [[31,71],[94,145]],
  [[0,47],[159,193],[256,287]], [[0,48],[160,194],[257,287]],
  [[0,29],[60,108],[262,287]], [[0,28],[59,109],[263,287]],
  [[0,14],[104,144],[214,287]], [[0,13],[105,145],[213,287]],
  [[106,197],[236,284]], [[107,198],[237,285]],
  [[0,9],[112,180],[219,287]], [[0,10],[113,179],[218,287]],
];
export const slots=Array.from({length:288},(_,i)=>i);
export const runs=(ranges,s)=>ranges.some(([a,b])=>s>=a && s<=b);
export function grade(task,ranges) {
  const target=expected[tasks.indexOf(task)];
  const missed=slots.filter(s=>runs(target,s)!==runs(ranges,s));
  return {mark:missed.length?'F':'P',errors:missed.length,
    extra:missed.filter(s=>!runs(target,s)).length,
    edgeOnly:missed.length>0 && missed.every(s=>[1,287].some(d=>runs(target,(s+d)%288)!==runs(target,s)))};
}
export async function collect(job,dir,reply) {
  const {call,text,cutoff}=await reply(job.model,prompt(job.task,job.arm));
  const row={...job,call,usd:call.usd};
  if (cutoff) return {...row,mark:'C'};
  let doc;
  try { doc=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch { return {...row,mark:'I'}; }
  if (!Array.isArray(doc?.ranges)||Object.keys(doc).length!==1||doc.ranges.length>288||
      doc.ranges.some(r=>!Array.isArray(r)||r.length!==2||!r.every(Number.isInteger)||
        r[0]<0||r[1]>287||r[0]>r[1])) return {...row,mark:'I'};
  const file=join(dir,'schedule.json');
  writeFileSync(file,JSON.stringify(doc));
  const {ranges}=JSON.parse(readFileSync(file));
  return {...row,...grade(job.task,ranges)};
}
