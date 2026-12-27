import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync,mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { track,arms,attach,advisory } from './effects.mjs';
import { assess } from './grade.mjs';

export const calibration = [['peach','write'],['lemon','read']];
const read = path=>readFileSync(path,'utf8');
const call = (id,name,args)=>({type:'toolCall',id,name,arguments:args});
const reply = (...content)=>({role:'assistant',stopReason:'toolUse',content,timestamp:1,
  usage:{input:1,output:1,cacheRead:0,cacheWrite:0,cost:{total:0}}});
const ids = events=>events.filter(e=>e.type==='tool_result').map(e=>e.call_id);
const text = 'initial size = 2\n', revised = 'initial size = 12\n', body = 'fresh data\n';
const status = 'matches last observation';

export async function harness(run) {
  return temporary(async home=>{
    const previous = process.env.HOME;
    try {
      process.env.HOME = home;
      const native = await openPiFileTools();
      const {piAgent} = await loadHostPi();
      return await run(spec=>temporary(root=>scenario(root,native,piAgent,spec)));
    } finally {
      if (previous===undefined) delete process.env.HOME;
      else process.env.HOME = previous;
    }
  });
}

// Construct expectations independently from the side record and check exact
// disk contents before and after each external action.
function fixture([name,kind]) {
  const old = name+'.txt', added = name+'-new.txt';
  const before = {[old]:text,'notes.txt':'Read me.\n'};
  const after = {...before};
  const restored = {};
  const pending = call('pending','write',{path:'later.txt',content:'must not run'});
  const update = call('edit','edit',{path:old,edits:[{oldText:'size = 2',newText:'size = 12'}]});
  const create = call('create','write',{path:added,content:body});
  const rows = [], calls = [];
  const expect = (path,state=status,uncertain=false)=>rows.push({path,state,uncertain});
  if (['edit','prior','two','replace','revert','complete','check','twice'].includes(kind)) {
    calls.push(update);
    after[old] = revised;
    if (kind==='replace') restored[old] = 'owner change\n';
    if (kind==='revert') restored[old] = text;
    if (kind!=='complete') expect(old,kind==='replace'?'changed again':kind==='revert'?'back to initial bytes':status);
  }
  if (kind==='twice') {
    calls.push(call('again','write',{path:old,content:body}));
    after[old] = body;
  }
  if (['write','two','ack','partial','late','complete'].includes(kind)) {
    calls.push(create);
    after[added] = kind==='partial'?body.slice(0,3):body;
    if (kind!=='complete') expect(added,status,['late','partial'].includes(kind));
  }
  if (kind==='same') calls.push(call('same','write',{path:old,content:text}));
  if (kind==='miss') calls.push(call('miss','edit',{path:old,edits:[{oldText:'unmatched text',newText:'bad'}]}));
  if (kind==='check') calls.push(call('check','bash',{command:'git diff --check && printf "pass-marker\\n"'}));
  if (kind==='complete' || kind==='two') calls.push(call('missing','read',{path:'absent.txt'}));
  if (!['partial','late','ack'].includes(kind)) calls.push(call('stop','read',{path:'notes.txt'}));
  if (kind!=='complete') calls.push(pending);
  const script = kind==='prior'?[reply(call('prior','read',{path:old}))]:[];
  script.push(reply(...calls));
  return {before,after,restored,script,expected:{rows,omitted:false}};
}

async function scenario(root,native,piAgent,spec) {
  const [,kind] = spec;
  const {before,after,restored,script,expected} = fixture(spec);
  const cwd = join(root,'repo');
  mkdirSync(cwd);
  const git = (...args)=>execFileSync('git',args,{cwd,encoding:'utf8'});
  git('init','-q','-b','main');
  const put = files=>Object.entries(files).forEach(([path,data])=>writeFileSync(join(cwd,path),data));
  const verify = files=>{
    for (const [path,data] of Object.entries(files)) assert.equal(read(join(cwd,path)),data);
    assert.ok(!existsSync(join(cwd,'later.txt')));
  };
  put(before);
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Set initial size for the file interruption fixture');
  const cancel = new AbortController();
  let observer;
  const invoked = [];
  const fault = piAgent.createWriteTool(cwd,{operations:{
    mkdir:async()=>{},
    async writeFile(path,data) {
      writeFileSync(path,kind==='partial'?data.slice(0,3):data);
      cancel.abort();
      if (kind==='partial') throw new Error('Injected short write');
    },
  }});
  const wrapped = dir=>native(dir).map(tool=>({...tool,execute(id,input,signal) {
    invoked.push(id);
    if (kind!=='complete' && id==='stop') {
      cancel.abort();
      throw cancel.signal.reason;
    }
    return observer.invoke(tool.declaration.name,input.path,async()=>{
      const current = id==='create' && ['partial','late'].includes(kind) ? fault : tool;
      const result = await current.execute(id,input,signal);
      if (kind==='ack' && id==='create') cancel.abort();
      return result;
    });
  }}));
  const base = {role:'build',mode:'active',model:'offline/scripted',task:'Update both modules and finish the footer.',
    cwd,stateDir:join(root,'state'),minutes:Infinity};
  const first = join(root,'initial');
  const stopped = await runSession({...base,signal:cancel.signal,createFileTools:wrapped,runDir:first,
    spend:{usd:0,limit:1},maxTurns:script.length,complete:async()=>{
      observer = track(cwd);
      return script.shift();
    }});
  const interrupted = kind!=='complete';
  assert.equal(stopped.outcome,interrupted?'cancelled':'turn-limit');
  assert.ok(!invoked.includes('pending'));
  verify(after);
  const path = join(first,'session.json');
  const saved = readSession(path,['bash','read','edit','write']);
  const raw = JSON.parse(read(path));
  const events = read(join(first,'events.jsonl')).trim().split('\n').map(JSON.parse);
  const logged = events.filter(e=>e.type==='turn_end').at(-1).toolResults;
  const transcript = JSON.parse(read(join(first,'transcript.json')));
  if (interrupted) {
    assert.equal(transcript.at(-1).role,'assistant');
    assert.deepEqual(ids(saved.events),kind==='prior'?['prior']:[]);
    assert.ok(!raw.messages.some(m=>m.toolCallId && m.toolCallId!=='prior'));
  }
  if (['partial','late'].includes(kind)) assert.equal(logged.at(-1).isError,true);
  if (kind==='ack') assert.equal(logged.at(-1).isError,false);
  if (kind==='complete') {
    assert.deepEqual(ids(saved.events),['edit','create','missing','stop']);
    assert.equal(logged.find(r=>r.toolCallId==='missing').isError,true);
  }
  if (kind==='check') {
    const check = logged.find(r=>r.toolCallId==='check');
    assert.ok(!check.isError && JSON.stringify(check).includes('pass-marker'));
  }
  assert.ok(!/auth failed/i.test(JSON.stringify(events)));
  const record = interrupted ? JSON.parse(JSON.stringify(observer.interrupted())) : null;
  put(restored);
  verify({...after,...restored});
  let request;
  const scores = {};
  const continued = await runSession({...base,saved,signal:new AbortController().signal,runDir:join(root,'continued'),
    createFileTools:native,maxTurns:1,spend:{usd:0,limit:1},complete:async context=>{
      request = structuredClone(context);
      for (const arm of arms) {
        const note = advisory(cwd,record,arm);
        assert.ok(!/pass-marker|fresh data|initial size|owner change|[0-9a-f]{64}/.test(note));
        scores[arm] = assess(request,attach(context,note),expected);
        assert.ok(!scores[arm].invalid);
      }
      return reply(call('continued','read',{path:'notes.txt'}));
    }});
  assert.equal(continued.outcome,'turn-limit');
  assert.deepEqual(continued.unrestored_checks,[]);
  const continuedEvents = read(join(root,'continued','events.jsonl'));
  assert.ok(!/auth failed/i.test(continuedEvents));
  assert.ok(!read(join(root,'continued','session.json')).includes('Interrupted file operations.'));
  verify({...after,...restored});
  const initial = JSON.stringify(request);
  assert.ok(!initial.includes('pass-marker'));
  if (kind==='prior') assert.ok(initial.includes('initial size = 2') && !initial.includes('initial size = 12'));
  return {scores,disk:Object.keys(after).filter(k=>after[k]!==before[k]).length,
    log:logged.map(r=>r.toolCallId+(r.isError?'!':'')),raw:ids(raw.events),restored:ids(saved.events),
    visible:expected.rows.filter(r=>initial.includes(r.path)).length};
}
