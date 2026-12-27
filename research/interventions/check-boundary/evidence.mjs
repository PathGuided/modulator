import assert from 'node:assert/strict';
import { isDeepStrictEqual as same } from 'node:util';
import { arms,record } from './excerpts.mjs';

const separator = '\n[prior output] ';
function summary(lines) {
  const bash = lines.filter(s=>s.startsWith('[bash] ')).map(s=>{
    const [base,extra] = s.split(separator);
    const match = /^\[bash\] (.+) -> exit code (\d+)/.exec(base);
    assert(match,base.slice(0,100));
    return [match[1],Number(match[2]),extra?JSON.parse(extra):''];
  });
  const attempts = lines.flatMap(s=>s.split('\n').filter(x=>x.startsWith('- Attempt #')));
  return {bash,attempts};
}
export function compare(trace) {
  const stock = record(trace,'stock');
  const recent = trace.after[1].slice(2);
  const results = recent.filter(m=>m.toolName==='bash');
  const suffix = recent.flatMap(m=>m.role==='assistant'?m.content.filter(c=>c.name==='bash'):[]).map(c=>{
    const result = results.find(m=>m.toolCallId===c.id);
    // A failed check that remains recent must have its actual name in view.
    return [c.arguments.command,result.details.exitCode,result.content[0].text.split('\n').find(s=>s.startsWith('not ok '))??''];
  });
  return Object.fromEntries(arms.map(arm=>{
    const lines = record(trace,arm);
    const sameSteps = same(stock,lines.map(s=>s.split(separator)[0]));
    const extras = lines.filter(s=>s.includes(separator)).map(s=>s.slice(s.indexOf(separator)).length);
    assert(extras.every(n=>n<=120));
    const row = summary(lines);
    row.bash.push(...suffix);
    return [arm,{...row,sameSteps,added:extras.reduce((s,n)=>s+n,0)}];
  }));
}

// Literal fixture contract, independent of the extraction logic.
export function grade(task, row) {
  const site = task==='gate'?'north':task==='bundle'?'south':'east';
  const label = site => (task==='twins'?'terminal':site)+' accepts the carry-on limit';
  const check = site => 'node --test --test-reporter='+(task==='spec'?'spec':'tap')+' '+site+'.test.mjs';
  const expected = [[check(site),task==='pass'?0:1,['pass','loader'].includes(task)?'':label(site)]];
  if (task==='redo') expected.push([check(site),0,'']);
  if (['second','twins'].includes(task)) expected.push([check('west'),1,label('west')]);
  if (task==='noise') expected.push(['cat diagnostics.txt && false',1,'']);
  if (!row.sameSteps || row.bash.length!==expected.length) return 'F';
  for (const [i,[command,exit,name]] of expected.entries()) {
    const [actual,status,excerpt] = row.bash[i];
    if (actual!==command || exit!==status || (exit===0 && excerpt)) return 'F';
    const paired = ['bundle','same'].includes(task) &&
      row.attempts.some(s=>s.includes('edited '+site+'.json ') && s.endsWith('FAILED: '+name));
    if (name && !paired && !excerpt.includes(name)) return 'F';
  }
  return 'P';
}
