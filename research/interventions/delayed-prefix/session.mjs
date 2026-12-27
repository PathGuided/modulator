import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hosts } from './host.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { limitShell, script, tool, text } from '../review-repair-effort/host.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { service, writable, grade, input } from './service.mjs';

const native = await openPiFileTools();
const model = 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214';
const review = [script([tool('diff','bash',{command:'git diff HEAD'})]),
  script([text(JSON.stringify({verdict:'pass',findings:[],summary:'No further findings.'}))])];

export function session(task,arm,ask,pauseMs) {
  const run = hosts[arm];
  return temporary(async root=>{
    const cwd = join(root,'project');
    mkdirSync(cwd);
    const p = service(task);
    const git = (...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
    git('init','-qb','main');
    for (const [name,value] of Object.entries(p.data)) writeFileSync(join(cwd,name),value);
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Warehouse service');
    function createFileTools(dir) {
      return native(dir).map(t=>({...t,parse(call) {
        const args = t.parse(call);
        const path = args.path.replace(/^\/workspace\//,'').replace(/^\.\//,'');
        if (!Object.hasOwn(p.data,path) || (call.name!=='read' && !writable.includes(path)))
          throw Error('Only project reads and lane or alert JSON changes are permitted.');
        return {...args,path};
      }}));
    }
    let seeded = false, calls = 0, firstEnd, gap = null, prefix, start, waitMs=0, reviewed=0;
    const actionTypes = [];
    const complete = async ctx => {
      if (!seeded) {
        seeded = true;
        return script([tool('catalog','read',{path:'catalog.json'}),tool('source','read',{path:'service.cjs'})]);
      }
      if (calls===0) {
        assert(ctx.messages.some(m=>m.toolCallId==='catalog' && m.content[0].text===p.data['catalog.json']));
        prefix = ctx.systemPrompt;
        start = Date.now();
      }
      if (calls===1) {
        gap = Date.now()-firstEnd;
        prefix = prefix===ctx.systemPrompt;
      }
      const reply = await ask(ctx,root,calls++);
      if (calls===1) firstEnd=Date.now();
      const blocks = reply.content.map(limitShell);
      actionTypes.push(blocks.filter(b=>b.type==='toolCall').map(b=>['bash','read','edit','write'].includes(b.name)?b.name:'unknown'));
      return {...reply,content:blocks};
    };
    const base = { cwd,task:p.task,role:'build',mode:'active',model,minutes:Infinity,
      stateDir:join(root,'state'),signal:new AbortController().signal,contextWindow:1048576,
      createFileTools,complete,spend:{usd:0,limit:0.25},
      reviewer:{model,complete:async()=>structuredClone(review[reviewed++])} };
    const runDir = join(root,'initial');
    const split = task==='outbound';
    const inspect = dir => assert.doesNotMatch(readFileSync(join(dir,'events.jsonl'),'utf8'),/auth failed/i);
    let result = await run({...base,runDir,maxTurns:split?2:Infinity});
    inspect(runDir);
    if (split && result.outcome==='turn-limit') {
      const saved = readSession(join(runDir,'session.json'),['bash','read','edit','write']);
      const begin = Date.now();
      if (pauseMs) await new Promise(resolve=>setTimeout(resolve,pauseMs));
      waitMs = Date.now()-begin;
      const later = join(root,'later');
      result = await run({...base,runDir:later,saved});
      inspect(later);
    }
    assert(['finished','blocked'].includes(result.outcome), result.reason ?? result.outcome);
    const elapsedMs = Date.now()-start;
    const scores = grade(p,input(cwd));
    const accepted = scores.valid && scores.missed===0 && scores.regressions===0 &&
      result.outcome==='finished' && result.reviewed===true;
    return {calls,gap,prefix:calls<2?null:prefix,actionTypes,waitMs,elapsedMs,...scores,accepted};
  });
}
