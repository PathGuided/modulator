import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';

const read = file => readFileSync(file,'utf8');
const call = (id,name,args)=>({type:'toolCall',id,name,arguments:args});
const peek = id=>call(id,'read',{path:'notes.txt'});
const reply = (...content)=>({role:'assistant',stopReason:'toolUse',content,timestamp:1,
  usage:{input:1,output:1,cacheRead:0,cacheWrite:0,cost:{total:0}}});
const batch = [
  call('created','write',{path:'entry.mjs',content:'export const id = 701;\n'}),
  call('updated','edit',{path:'config.mjs',edits:[{oldText:'size = 2',newText:'size = 12'}]}),
  call('missing','read',{path:'absent.txt'}),
  peek('interrupt'),
  call('last','write',{path:'footer.txt',content:'done\n'}),
];
const resultIds = rows=>rows.filter(r=>r.type==='tool_result').map(r=>r.call_id);
const tools = ['bash','read','edit','write'];
async function inspect(native,mode,prior) {
  return temporary(async root=>{
    const cwd = join(root,'repo');
    mkdirSync(cwd);
    const git = (...args)=>execFileSync('git',args,{cwd,encoding:'utf8'});
    git('init','-q','-b','main');
    writeFileSync(join(cwd,'notes.txt'),'Initial state.\n');
    writeFileSync(join(cwd,'config.mjs'),'export const size = 2;\n');
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Set initial size for the file interruption fixture');
    const cancel = new AbortController();
    const invoke = [];
    const wrapped = dir=>native(dir).map(tool=>({...tool,async execute(id,input,signal) {
      invoke.push(id);
      if (mode==='read' && id==='interrupt') {
        cancel.abort();
        throw cancel.signal.reason;
      }
      const result = await tool.execute(id,input,signal);
      if (mode==='ack' && id==='created') cancel.abort();
      return result;
    }}));
    const base = {role:'build',mode:'active',model:'offline/scripted',task:'Update both modules and finish the footer.',
      cwd,stateDir:join(root,'state'),minutes:Infinity};
    const first = join(root,'initial');
    const script = [...(prior?[reply(peek('earlier'))]:[]),reply(...batch)];
    const stopped = await runSession({...base,complete:async()=>script.shift(),signal:cancel.signal,
      createFileTools:wrapped,runDir:first,spend:{usd:0,limit:1},maxTurns:script.length});
    const path = join(first,'session.json');
    const saved = readSession(path,tools);
    const raw = JSON.parse(read(path));
    const events = read(join(first,'events.jsonl')).trim().split('\n').map(JSON.parse);
    const logged = events.filter(e=>e.type==='turn_end').at(-1).toolResults;
    const transcript = JSON.parse(read(join(first,'transcript.json')));
    let request;
    const continued = await runSession({...base,saved,signal:new AbortController().signal,runDir:join(root,'continued'),
      createFileTools:native,maxTurns:1,spend:{usd:0,limit:1},complete:async context=>{
        request = structuredClone(context);
        return reply(peek('continued'));
      }});
    const tracking = ['entry.mjs','config.mjs','footer.txt'];
    const visible = tracking.filter(p=>JSON.stringify(request).includes(p));
    const disk = [read(join(cwd,'entry.mjs')).includes('701'),read(join(cwd,'config.mjs')).includes('12'),existsSync(join(cwd,'footer.txt'))];
    const row = {mode,prior,stop:stopped.outcome,finish:continued.outcome,disk,invoke,
      log:logged.map(r=>r.toolCallId+(r.isError?'!':'')),transcript:transcript.at(-1).role,
      saved:raw.messages.map(m=>m.role),rawIds:resultIds(raw.events),restoredIds:resultIds(saved.events),
      continuedRoles:request.messages.map(m=>m.role),visible,unrestored:continued.unrestored_checks};
    console.log(JSON.stringify(row));
    return row;
  });
}
await temporary(async home=>{
  process.env.HOME = home;
  const native = await openPiFileTools();
  for (const mode of ['complete','read','ack']) {
    for (const prior of [false,true]) await inspect(native,mode,prior);
  }
});
