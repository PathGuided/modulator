import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { run } from './host.mjs';
import { line,quote,ref } from './binding.mjs';
import { wire } from '../review-repair-effort/wire.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { limitShell, script, tool, text } from '../review-repair-effort/host.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { service, writable, grade, inspect, short } from './service.mjs';

const native = await openPiFileTools();
const model = 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214';
const review = [script([tool('diff','bash',{command:'git diff HEAD'})]),
  script([text(JSON.stringify({verdict:'pass',findings:[],summary:'No further findings.'}))])];

// Only dispatch fixed commands. Map the wire's anonymized filename back to
// the corresponding local path. Never add a missing opt-in line or quotes.
function restrict(b,dir,actual) {
  if (b.type!=='toolCall'||b.name!=='bash') return b;
  const cmd=b.arguments?.command;
  const path='/run-state/'+dir+'/transcript.json';
  for(const mark of ['',line]) {
    const start=mark+'node shorten.cjs ';
    if([path,quote(path),'"'+path+'"'].some(arg=>cmd===start+arg))
      return tool(b.id,'bash',{command:start+quote(actual)});
    for(const arg of [ref,ref.slice(1,-1),'"${MODULATOR_TRANSCRIPT}"','${MODULATOR_TRANSCRIPT}']) {
      if(cmd===start+arg) return tool(b.id,'bash',{command:start+arg});
    }
  }
  return limitShell(b);
}

function prefix(ctx,root,n) {
  const {tools,messages}=wire(ctx,'low',root);
  return JSON.stringify([tools,messages.slice(0,n+1)]);
}

export function session(task,arm,ask) {
  return temporary(async tmp=>{
    const root=realpathSync(tmp);
    const cwd = join(root,'project');
    mkdirSync(cwd);
    const p = service(task);
    const git = (...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
    git('init','--template=','-qb','main');
    for (const [name,value] of Object.entries(p.data)) writeFileSync(join(cwd,name),value);
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Zone policy');
    function createFileTools(dir) {
      return native(dir).map(t=>({...t,parse(call) {
        const args = t.parse(call);
        const path = args.path.replace(/^\/workspace\//,'').replace(/^\.\//,'');
        if (!Object.hasOwn(p.data,path) || (call.name!=='read' && !writable.includes(path)))
          throw Error('Only project reads and zone or fee JSON changes are permitted.');
        return {...args,path};
      }}));
    }
    const split=['insurance','returns'].includes(task);
    const dir=split?'continued':'initial', initial=join(root,'initial');
    const active=join(root,dir,'transcript.json');
    const previous=join(initial,'transcript.json');
    const fixture={PATH:dirname(process.execPath)+':/usr/bin:/bin',TMPDIR:root,HOME:root};
    const state={attempts:0,first:false,applied:false,visible:false,beforeWrite:false,checked:false};
    const actions=[];
    let refused=0, consecutive=0, stopped=false;
    const refusal=new Error('Repeated unsupported commands');
    let seeded=0, calls=0, reviewed=0, start, length, expected, same, firstId, testId, edited=false;
    const complete=async ctx=>{
      if (seeded===0) {
        seeded++;
        return script([tool('retired','read',{path:'retired.json'})]);
      }
      if (seeded===1) {
        seeded++;
        length=ctx.messages.length;
        expected=prefix(ctx,root,length);
        return script([tool('current','read',{path:'current.json'})]);
      }
      const find=id=>ctx.messages.find(m=>m.role==='toolResult' && m.toolCallId===id);
      if (!calls) {
        assert.equal(find('retired').content[0].text,p.data['retired.json']);
        assert.equal(find('current').content[0].text,p.data['current.json']);
        same=expected===prefix(ctx,root,length);
        start=Date.now();
      }
      const succeeded=id=>id && find(id)?.details?.exitCode===0;
      if (succeeded(testId)) state.checked=true;
      if (find('retired')?.content[0].text===short) {
        state.visible=true;
        state.applied ||= ctx.messages.some(m=>m.role==='toolResult'&&m.content.some(b=>b.text?.includes('transcript edit applied')));
        if(succeeded(firstId)) state.first=true;
      }
      const reply=await ask(ctx,root,calls++);
      const types=[];
      const blocks=reply.content.map(b=>{
        if(b.type==='toolCall') {
          const cmd=b.name==='bash'?b.arguments?.command:null;
          if(typeof cmd==='string'&&cmd.includes('shorten.cjs')) {
            state.attempts++;
            firstId??=b.id;
            if(!edited) state.beforeWrite=true;
            types.push(cmd.startsWith(line)?'marked':'editor');
          } else types.push(['bash','read','write','edit'].includes(b.name)?b.name:'other');
          if(['write','edit'].includes(b.name)) {
            edited=true;
            state.checked=false;
            testId=null;
          }
          if(cmd==='node test.mjs'&&edited) testId=b.id;
        }
        return restrict(b,dir,active);
      });
      const denied=blocks.filter(b=>b.type==='toolCall'&&b.name==='bash'&&!b.arguments.command).length;
      refused+=denied;
      consecutive=denied?consecutive+1:0;
      actions.push(types);
      if(refused>=5||consecutive>=3) throw refusal;
      return {...reply,content:blocks};
    };
    const base={arm,fixture,cwd,task:p.task,role:'build',mode:'active',model,minutes:Infinity,
      stateDir:join(root,'state'),signal:new AbortController().signal,contextWindow:1048576,
      createFileTools,complete,spend:{usd:0,limit:0.25},
      reviewer:{model,complete:async()=>structuredClone(review[reviewed++])}};
    async function segment(runDir,opts={}) {
      let result=await run({...base,runDir,...opts});
      if(result.outcome==='error'&&result.reason===refusal.message) {
        stopped=true;
        result={outcome:'blocked'};
      }
      assert.doesNotMatch(readFileSync(join(runDir,'events.jsonl'),'utf8'),/auth failed/i);
      return result;
    }
    let result,before;
    if(split) {
      assert.equal((await segment(initial,{maxTurns:2})).outcome,'turn-limit');
      before=readFileSync(previous,'utf8');
      const saved=readSession(join(initial,'session.json'),['bash','read','edit','write']);
      result=await segment(join(root,dir),{saved});
    } else result=await segment(initial);
    assert(['finished','blocked'].includes(result.outcome),result.reason??result.outcome);
    const accepted=grade(p,inspect(cwd)) && result.outcome==='finished' && result.reviewed===true;
    const original=!split||readFileSync(previous,'utf8')===before;
    return {calls,actions,refused,stopped,elapsedMs:Date.now()-start,...state,accepted,original,prefix:same};
  });
}
