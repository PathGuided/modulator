import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hosts } from './host.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { call, step } from '../resume-read/host.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { wire } from '../review-repair-effort/wire.mjs';

export const settings = {
  freight: [72,false,0], holiday:[172,true,0], priority:[284,false,0],
  charge:[96,true,2000], credit:[182,false,2000], balance:[263,true,2000],
  continuous:[164,false,0], changed:[143,false,0],
};
const native = await openPiFileTools();
export async function build(task,arm,model) {
  return temporary(async root=>{
    const [rows,dirty] = settings[task];
    const cwd = join(root,'project',task);
    mkdirSync(cwd,{recursive:true});
    const git = (...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
    git('init','-qb','main');
    const save = (p,v)=>writeFileSync(join(cwd,p),v);
    const rates = Array.from({length:rows},(_,i)=>[task+'-'+i,i%8,80+i%103,1+(i%5)]);
    save('rates.json',JSON.stringify(rates));
    save('quote.cjs',"const rows = require('./rates.json');\nexports.large = zone => rows.filter(r=>r[1]===zone && r[2]*r[3]>=420).map(r=>r[0]);");
    save('route.json','{"zone":4}');
    save('summary.json','{"expedited":[]}');
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Pricing');
    if (dirty) save('route.json','{"zone":6}');
    const pair = [];
    const base = {
      role:'build',mode:'active',model,cwd,minutes:Infinity,createFileTools:native,
      stateDir:join(root,'state'),signal:new AbortController().signal,spend:{usd:0,limit:1},
      task:'Bring the expedited group in summary.json up to date for the ' + task +
        ' route. Read route.json for the zone and quote.cjs for the rule. Use rates.json. Preserve existing manual exceptions in summary.json.',
      complete:async ctx=>{
        const n = ctx.messages.filter(m=>m.role==='assistant').length;
        if (n>0) pair.push(wire(ctx,'low',root));
        if (n===0) return step(call('rates','read',{path:'rates.json'}),call('quote','read',{path:'quote.cjs'}));
        if (n===1 && task==='changed') return step(call('adjust','edit',{path:'route.json',edits:[{oldText:'4',newText:'6'}]}));
        if (n===1) return step(call('route','read',{path:'route.json'}));
        return step(call('summary','read',{path:'summary.json'}));
      },
    };
    const run = hosts[arm];
    const runDir = join(root,'initial');
    const split = task!=='continuous';
    assert.equal((await run({...base,runDir,maxTurns:split?2:3})).outcome,'turn-limit');
    if (split) {
      const saved = readSession(join(runDir,'session.json'),['bash','read','edit','write']);
      assert.equal((await run({...base,saved,runDir:join(root,'later'),maxTurns:1})).outcome,'turn-limit');
    }
    const [first,later] = pair;
    assert.equal(pair.length,2);
    assert(first.messages.some(m=>m.tool_call_id==='rates' && m.content.includes(task+'-'+(rows-1))));
    assert.deepEqual(first.messages.slice(1),later.messages.slice(1,first.messages.length));
    assert.equal(first.messages[0].content===later.messages[0].content,
      !split || (arm==='local' && task!=='changed'));
    assert(later.messages[0].content.includes((dirty || task==='changed')?'git dirty':'git clean'));
    return pair;
  });
}
