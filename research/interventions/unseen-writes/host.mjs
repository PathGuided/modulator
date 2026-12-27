import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporary } from '../stream-buffer/matrix.mjs';
import { script,tool } from '../review-repair-effort/host.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { parseSession,readSession } from '../../../src/harness/saved-session.mjs';

const read = path=>readFileSync(path,'utf8');
const save = (id,path,content)=>tool(id,'write',{path,content});
const see = (id,path)=>tool(id,'read',{path});
const outcome = (result,expected)=>assert.equal(result.outcome,expected,result.reason);
export const deny = 'The file may contain an unseen change. Read it before replacing it.';

export async function sessions(fn) {
  return temporary(async home=>{
    const prior = process.env.HOME;
    try {
      process.env.HOME = home;
      const native = await openPiFileTools();
      return await fn((spec,policies)=>temporary(root=>run(root,native,spec,policies)));
    } finally {
      if (prior===undefined) delete process.env.HOME;
      else process.env.HOME = prior;
    }
  });
}

async function run(root,native,spec,policies) {
  const {path,first,initial,mode,current,proposal,task} = spec;
  const dir = join(root,'repo');
  mkdirSync(dir);
  const git = (...args)=>execFileSync('git',args,{cwd:dir,stdio:'pipe'});
  git('init','-q','-b','main');
  const put = (name,data)=>writeFileSync(join(dir,name),data);
  const files = ()=>Object.fromEntries(readdirSync(dir).filter(k=>k!=='.git').map(k=>[k,read(join(dir,k))]));
  put('instructions.txt','Deployment settings belong to the site. Use the current project files.');
  if (initial!==undefined) put(path,initial);
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Seed the site defaults');
  const prefix = join(root,'first');
  const cancel = new AbortController();
  const base = {role:'build',mode:'active',model:'offline/scripted',task,cwd:dir,
    stateDir:join(root,'state'),minutes:Infinity,spend:{usd:0,limit:1}};
  const prior = mode==='complete';
  const source = mode==='other'?'index.json':path;
  const batch = [];
  if (mode==='edit') batch.push(tool('apply','edit',{path,edits:[{oldText:initial.trim(),newText:first.trim()}]}));
  else if (mode!=='readonly') batch.push(save('apply',source,first));
  batch.push(see('last','instructions.txt'));
  if (!prior) batch.push(save('pending','pending.txt','should never run'));
  const wrapped = cwd=>native(cwd).map(t=>({...t,async execute(id,args,signal) {
    if (id==='last' && !prior) {
      cancel.abort();
      throw cancel.signal.reason;
    }
    return t.execute(id,args,signal);
  }}));
  const stopped = await runSession({...base,createFileTools:wrapped,runDir:prefix,maxTurns:1,
    signal:cancel.signal,complete:async()=>script(batch)});
  outcome(stopped,prior?'turn-limit':'cancelled');
  if (mode!=='readonly') assert.equal(read(join(dir,source)),first);
  assert.ok(!existsSync(join(dir,'pending.txt')));
  const session = join(prefix,'session.json');
  const saved = readSession(session,['bash','read','edit','write']);
  const raw = JSON.parse(read(session));
  assert.deepEqual(parseSession(raw,['bash','read','edit','write']),saved);
  assert.ok(!/auth failed/i.test(read(join(prefix,'events.jsonl'))));
  if (!prior) {
    assert.equal(saved.messages.length,1);
    assert.ok(!saved.events.some(e=>e.type==='tool_result'));
  }
  const trace = raw.events.map(e=>[e.turn,e.type,e.tool,e.path,e.is_error,e.finish_status]);
  if (mode==='owner') put(path,current);
  const before = files();
  assert.equal(before[path],current);
  const results = {};
  let i = 0;
  for (const [arm,policy] of Object.entries(policies)) {
    put(path,before[path]);
    assert.deepEqual(files(),before);
    const folder = join(root,'continued-'+i++);
    let delivered,refused = false,invoked = 0,visible;
    const wrapped = cwd=>native(cwd).map(t=>({...t,async execute(id,args,signal) {
      if (id==='attempt') {
        assert.equal(args.path,path);
        invoked++;
        atWrite = files();
        if (policy({raw,saved,delivered,path:args.path,current:read(join(dir,path)),proposal:args.content})) {
          refused = true;
          throw Error(deny);
        }
      }
      return t.execute(id,args,signal);
    }}));
    let atWrite;
    const calls = [save('attempt',path,proposal)];
    const replies = [];
    if (mode==='same') calls.unshift(see('fresh',path));
    if (mode==='fresh') replies.push([see('fresh',path)]);
    if (spec.preflight) replies.push(spec.preflight);
    replies.push(calls);
    const result = await runSession({...base,saved:structuredClone(saved),createFileTools:wrapped,runDir:folder,
      maxTurns:replies.length,signal:new AbortController().signal,complete:async context=>{
        if (!delivered) visible = JSON.stringify(context).includes(path);
        if (spec.update && delivered) put(path,spec.update);
        delivered = structuredClone(context.messages);
        return script(replies.shift());
      }});
    outcome(result,'turn-limit');
    assert.equal(invoked,1);
    assert.deepEqual(result.unrestored_checks,[]);
    const log = read(join(folder,'events.jsonl'));
    assert.ok(!/auth failed/i.test(log));
    const toolResult = log.trim().split('\n').map(JSON.parse)
      .filter(e=>e.type==='turn_end').at(-1).toolResults.at(-1);
    assert.equal(toolResult.toolCallId,'attempt');
    assert.equal(Boolean(toolResult.isError),refused);
    if (refused) assert.ok(JSON.stringify(toolResult).includes(deny));
    const targetRead = delivered.find(m=>m.role==='toolResult' && m.toolCallId==='inspect');
    const blocks = targetRead?.content.length ?? 0;
    if (targetRead) {
      assert.equal(Boolean(targetRead.isError),mode==='failed');
      if (blocks>1) assert.match(targetRead.content.at(-1).text,/^\[harness\] turn /);
    }
    results[arm] = {refused,after:files(),visible,atWrite,blocks};
  }
  return {before,results,trace};
}
