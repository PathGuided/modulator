import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync,readFileSync,realpathSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { text } from '../review-repair-effort/host.mjs';
import { command, service, grade } from './service.mjs';

const create = await openPiFileTools();
const declaration={name:'bash',description:'Run the fixed service check. The only allowed command is '+command+'.',
  parameters:{type:'object',properties:{command:{type:'string',enum:[command]}},required:['command'],additionalProperties:false}};

export function test(cwd) {
  const p=spawnSync(process.execPath,['--test','--test-reporter=tap','acceptance.test.cjs'],{
    cwd,encoding:'utf8',env:{PATH:process.env.PATH,HOME:cwd,TMPDIR:cwd},timeout:30000,maxBuffer:256*1024});
  assert(!p.error && [0,1].includes(p.status),'Trusted test failed to execute');
  return {exit:p.status,output:(p.stdout+p.stderr).replaceAll(cwd,'/workspace')};
}

export async function session(id,seed,complete) {
  return temporary(async dir=>{
    const root=realpathSync(dir),cwd=join(root,'project'),s=service(id);
    mkdirSync(cwd);
    for (const [name,body] of Object.entries({...s.files,...s.seeded})) writeFileSync(join(cwd,name),body);
    const data=()=>Object.fromEntries(s.paths.map(p=>[p,readFileSync(join(cwd,p),'utf8')]));
    const native=create(cwd).filter(t=>['read','edit'].includes(t.declaration.name));
    const tools=[...native.map(t=>t.declaration),declaration];
    const systemPrompt='Continue the requested service update in /workspace. Read and edit the listed JSON files with relative paths. The only available shell command is '+command+'. Report completion when ready.';
    const messages=structuredClone(seed);
    const actions=[], seen=new Set();
    let turns=0, stalled=0, first=null, prior=0, checks=0;
    const start=Date.now();
    for (;;) {
      const reply=await complete({systemPrompt,tools,messages},root);
      turns++;
      const calls=reply.content.filter(c=>c.type==='toolCall');
      if (!calls.length) break;
      messages.push(reply);
      let changed=false,progress=false;
      for (const call of calls) {
        const send=(kind,output,error=false)=>{
          messages.push({role:'toolResult',toolName:call.name,toolCallId:call.id,content:[text(output)],isError:error});
          actions.push([turns,kind]);
          if (kind!=='invalid' && !seen.has(output)) progress=true;
          seen.add(output);
        };
        const invalid=()=>send('invalid','Use only the listed JSON paths and the fixed check. Edits must match the existing text.',true);
        if (call.name==='bash' && call.arguments?.command===command) {
          const run=test(cwd);
          checks++;
          if (first===null && !changed) prior++;
          send(run.exit?'red':'green',run.output+'\nExit code '+run.exit,Boolean(run.exit));
          continue;
        }
        const item=native.find(t=>t.declaration.name===call.name);
        let input;
        try { input=item.parse(call); } catch { invalid(); continue; }
        const path=input.path.replace(/^\/workspace\//,'').replace(/^\.\//,'');
        if (!s.paths.includes(path) || call.name==='edit' && !s.writable.includes(path)) { invalid(); continue; }
        const before=data()[path];
        let result;
        try { result=await item.execute(call.id,{...input,path},new AbortController().signal); }
        catch (error) {
          if (/auth failed/i.test(error.message)) throw error;
          invalid(); continue;
        }
        if (call.name==='edit' && before!==data()[path]) changed=progress=true;
        send(call.name,result.content.map(b=>b.text).join('\n'));
      }
      if (changed && first===null) first=grade(id,data());
      stalled=progress?0:stalled+1;
      if (stalled===3) break;
    }
    const elapsedMs=Date.now()-start;
    assert(!/auth failed/i.test(JSON.stringify(messages)));
    const accepted=grade(id,data());
    if (accepted) assert.equal(test(cwd).exit,0);
    const mark=stalled===3?'I':accepted && first && prior===0?'P':'F';
    return {turns,elapsedMs,actions,first,accepted,prior,checks,mark};
  });
}
