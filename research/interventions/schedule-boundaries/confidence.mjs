import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verify } from './window-check.mjs';

// Offset from UTC in minutes, local opening time and duration in minutes.
export const policies = {
  morning: [330, ['05:10',80]],
  wrap: [-210, ['19:40',115], ['23:40',80]],
  pulse: [345, ['05:40',5], ['08:10',55]],
  triple: [525, ['00:15',95], ['11:40',5], ['17:15',185]],
  islands: [-285, ['04:55',65], ['19:10',70], ['22:05',165]],
  touch: [240, ['03:10',120], ['05:10',75]],
  nested: [-450, ['15:25',135], ['16:10',25], ['22:05',35]],
  overlap: [585, ['23:50',90], ['00:40',80]],
};
export function prompt(task,arm) {
  const [offset,...windows]=policies[task];
  return [
    'Migrate a daily scheduler to UTC. Local time equals UTC plus ('+offset+') minutes. No daylight saving changes.',
    'Repeat these local windows every day. Run during any of them, otherwise skip. Each pair gives local start time (inclusive) and duration in minutes (end exclusive).',
    JSON.stringify(windows),
    'Number the UTC ticks 0 at midnight through 287 at 23:55 in five-minute steps. Split wraps at UTC midnight.',
    'Return only a JSON object with "ranges" listing all RUN ticks as inclusive integer pairs [[first,last],...].',
    ...(arm==='estimate'?['Include a second field "confidence" with your estimated probability from 0 to 100 that all 288 decisions are correct.']:[]),
  ].join('\n');
}

export function inspect(task,ranges) {
  const [offset,...windows]=policies[task];
  const intervals=windows.map(([time,duration])=>{
    const [h,m]=time.split(':').map(Number);
    return [h*60+m,duration];
  });
  const proposal=Array.from({length:288},(_,i)=>ranges.some(([a,b])=>a<=i&&i<=b));
  const lookup=i=>intervals.some(([start,n])=>(i*5+offset-start+2880)%1440<n);
  const check=arm=>{
    let reads=0;
    const verdict=verify(arm,proposal,windows.length,i=>{reads++;return lookup(i);});
    return {...verdict,reads};
  };
  // Independently paint every local run onto a UTC day for the grading oracle.
  const actual=new Set();
  for (const [start,n] of intervals) {
    for(let m=start;m<start+n;m+=5) actual.add(((m-offset)/5+288)%288);
  }
  const errors=proposal.filter((on,i)=>actual.has(i)!==on).length;
  return {mark:errors?'F':'P',errors,scan:check('scan'),bound:check('bound')};
}

export async function collect(job,dir,reply) {
  const {call,text,cutoff}=await reply(job.model,prompt(job.task,job.arm));
  const row={...job,call,usd:call.usd};
  if (cutoff) return {...row,mark:'C'};
  let doc;
  try { doc=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch { return {...row,mark:'I'}; }
  const estimate=job.arm==='estimate';
  if (!Array.isArray(doc?.ranges)||Object.keys(doc).length!==(estimate?2:1)||
      (estimate&&(!Number.isFinite(doc.confidence)||doc.confidence<0||doc.confidence>100))||
      doc.ranges.length>288||doc.ranges.some(p=>!Array.isArray(p)||p.length!==2||
      !p.every(Number.isInteger)||p[0]<0||p[1]>287||p[0]>p[1])) return {...row,mark:'I'};
  const path=join(dir,'schedule.json');
  writeFileSync(path,JSON.stringify(doc));
  const {ranges,confidence}=JSON.parse(readFileSync(path));
  return {...row,confidence,...inspect(job.task,ranges)};
}
