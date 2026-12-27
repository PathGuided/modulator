import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import '../../../test/clear-settings.mjs';
import {runSession} from '../../../src/harness/session.mjs';
import {change,effort} from './gate.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { limitShell, script, tool, text } from '../review-repair-effort/host.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { service, writable, grade } from './service.mjs';

const native = await openPiFileTools();
const model = 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214';
const review = [script([tool('diff','bash',{command:'git diff HEAD'})]),
  script([text(JSON.stringify({verdict:'pass',findings:[],summary:'No further findings.'}))])];

export function session(task,arm,ask) {

  return temporary(async root=>{
    const cwd = join(root,'project');
    mkdirSync(cwd);
    const p = service(task);
    const git = (...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
    git('init','--template=','-qb','main');
    for (const [name,value] of Object.entries(p.data)) writeFileSync(join(cwd,name),value);
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Dispatch policy');
    function createFileTools(dir) {
      return native(dir).map(t=>({...t,parse(call) {
        const args = t.parse(call);
        const path = args.path.replace(/^\/workspace\//,'').replace(/^\.\//,'');
        if (!Object.hasOwn(p.data,path) || (call.name!=='read' && !writable.includes(path)))
          throw Error('Only project reads and group or fallback JSON changes are permitted.');
        return {...args,path};
      }}));
    }
    const command='node test.mjs';
    const check=id=>tool(id,'bash',{command});
    const seed=[
      script(['groups.json','fallbacks.json','policy.cjs','test.mjs'].map((path,i)=>tool('read'+i,'read',{path}))),
      script([check('before')]),
      script([tool('migration','write',{path:'groups.json',content:JSON.stringify(p.next)})]),
      script([check('after')]),
    ];
    const levels=[],actions=[];
    let calls=0,start,reviewed=0,delta,denied=0,lastCheck,checked=false;
    const complete=async ctx=>{
      if(seed.length) return seed.shift();
      const get=id=>ctx.messages.find(m=>m.role==='toolResult'&&m.toolCallId===id);
      if(!calls) {
        const report=id=>({command:ctx.messages.flatMap(m=>Array.isArray(m.content)?m.content:[])
          .find(b=>b.type==='toolCall'&&b.id===id).arguments.command,
          body:get(id).content[0].text,status:get(id).details.exitCode});
        delta=change(report('before'),report('after'),!get('migration').isError);
        assert(delta?.failing,'Incomplete seeded reports');
        start=Date.now();
      }
      if(lastCheck&&get(lastCheck)?.details.exitCode===0) checked=true;
      const level=effort(arm,delta,calls);
      levels.push(level);
      const reply=await ask(ctx,root,calls++,level);
      const kinds=[];
      const blocks=reply.content.map(b=>{
        if(b.type!=='toolCall') return b;
        if(['edit','write'].includes(b.name)) {checked=false;lastCheck=null;}
        if(b.name==='bash'&&b.arguments?.command===command) lastCheck=b.id;
        const safe=limitShell(b);
        if(safe.name==='bash'&&!safe.arguments.command) {
          denied++;
          kinds.push('denied');
          return tool(b.id,'bash',{command:"echo 'Only node test.mjs, git diff HEAD, git diff --check, git status --short and ls are allowed. Use file tools otherwise.' >&2; exit 2"});
        }
        kinds.push(['read','edit','write','bash'].includes(b.name)?b.name:'unknown');
        return safe;
      });
      actions.push(kinds);
      if(denied>=5) throw Error('Repeated unsupported commands');
      return {...reply,content:blocks};
    };
    const runDir=join(root,'run');
    const result=await runSession({cwd,task:p.task,role:'build',mode:'active',model,minutes:Infinity,
      stateDir:join(root,'state'),runDir,signal:new AbortController().signal,contextWindow:1048576,
      createFileTools,complete,spend:{usd:0,limit:0.25},
      reviewer:{model,complete:async()=>structuredClone(review[reviewed++])}});
    assert.doesNotMatch(readFileSync(join(runDir,'events.jsonl'),'utf8'),/auth failed/i);
    const stopped=result.outcome==='error'&&result.reason==='Repeated unsupported commands';
    assert(stopped||['finished','blocked'].includes(result.outcome),result.reason??result.outcome);
    const correct=grade(p,cwd);
    const accepted=correct&&checked&&result.outcome==='finished'&&result.reviewed===true;
    return {calls,actions,levels,elapsedMs:Date.now()-start,delta,denied,stopped,correct,checked,accepted};
  });
}
