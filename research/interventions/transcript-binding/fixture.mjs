import assert from 'node:assert/strict';
import { execFileSync,spawnSync } from 'node:child_process';
import { mkdirSync,readFileSync,realpathSync,writeFileSync } from 'node:fs';
import { dirname,join } from 'node:path';
import { call,step } from '../resume-read/host.mjs';
import { wire } from '../review-repair-effort/wire.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { run } from './host.mjs';
import { line,quote,ref } from './binding.mjs';

const native=await openPiFileTools();
const read=p=>readFileSync(p,'utf8');
const audit=`
const fs=require('node:fs');
const tag=process.env.MODULATOR_TRANSCRIPT;
const state=tag===undefined?'absent':tag==='existing'?'caller':'unexpected';
fs.appendFileSync('../seen',JSON.stringify([process.argv[1].split('/').pop(),state])+'\\n');`;
const editor=audit+`
const {resolve,basename,dirname}=require('node:path');
const file=resolve(process.argv[2]);
if (basename(file)!=='transcript.json' || dirname(dirname(file))!==resolve('..')) process.exit(2);
const history=JSON.parse(fs.readFileSync(file));
history.find(m=>m.toolCallId==='first').content[0].text='[shortened]';
fs.writeFileSync(file,JSON.stringify(history));
console.log('rewritten');`;

function prefix(a,b,root) {
  function view(x) {
    const {messages,tools}=wire(x,'low',root);
    return JSON.stringify({messages:messages.slice(0,a.messages.length+1),tools});
  }
  return view(a)===view(b);
}
export async function observe(o,arm) {
  const {split=true,folder='continued',dirty=false,env,command='node check.cjs'}=o;
  return temporary(async dir=>{
    const root=realpathSync(dir),cwd=join(root,'project');
    mkdirSync(cwd);
    const git=(...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
    git('init','-q','--template=','-b','main');
    const project={
      'routes.json':'{"north":"A","south":"B"}', 'policy.json':'{"active":false}',
      'check.cjs':audit+"\nconsole.log(require('./routes.json').north);",
      'startup.cjs':audit,'edit.cjs':editor,
    };
    for (const [name,body] of Object.entries(project)) writeFileSync(join(cwd,name),body);
    git('add','.');
    git('-c','user.name=Test','-c','user.email=fixture@example.invalid','commit','-qm','routes');
    const fixture={PATH:dirname(process.execPath)+':/usr/bin:/bin',TMPDIR:root,HOME:root};
    if (env==='caller') fixture.MODULATOR_TRANSCRIPT='existing';
    if (env==='automatic') fixture.SHELLOPTS='allexport';
    if (env==='startup'||env==='immutable') {
      fixture.BASH_ENV=join(root,'init');
      writeFileSync(fixture.BASH_ENV,'node startup.cjs\n'+
        (env==='immutable'?'readonly MODULATOR_TRANSCRIPT=existing\n':''));
    }
    const seen=join(root,'seen');
    const reference=spawnSync('bash',['-c',command],{cwd,env:fixture,encoding:'utf8'});
    assert(!reference.error && reference.stderr==='');
    const baseline=read(seen).trim().split('\n').map(JSON.parse);
    writeFileSync(seen,'');
    const original=join(root,'start'),active=split?join(root,folder):original;
    const file=run=>join(run,'transcript.json');
    const contexts=[];
    let bound;
    const complete=async context=>{
      const i=contexts.length;
      contexts.push(structuredClone(context));
      if (i===0) return step(call('first','read',{path:'routes.json'}));
      if (i===1) return dirty ? step(call('update','edit',{path:'policy.json',edits:[{oldText:'false',newText:'true'}]}))
        : step(call('inspect','read',{path:'policy.json'}));
      if (i===2) {
        bound=context.systemPrompt.includes(ref);
        assert(bound || context.systemPrompt.includes(file(active)));
        const mark=context.systemPrompt.includes(line.trim())?line:'';
        const edit=mark+(o.editor??'')+'node edit.cjs '+(bound?ref:quote(file(active)));
        return step(call('ordinary','bash',{command}),call('rewrite','bash',{command:edit}));
      }
      assert.equal(i,3);
      return step(call('follow','read',{path:'policy.json'}));
    };
    async function segment(runDir,maxTurns,saved) {
      const outcome=await run({arm,fixture,role:'build',mode:'active',model:'mock/routes',
        cwd,runDir,complete,saved,maxTurns,minutes:4,stateDir:join(root,'state'),
        task:'Activate the policy and check both routes.',signal:new AbortController().signal,
        createFileTools:native,spend:{usd:0,limit:1}});
      assert.equal(outcome.outcome,'turn-limit',outcome.reason);
    }
    await segment(original,split?2:4);
    const before=read(file(original));
    if (split) await segment(active,2,readSession(join(original,'session.json'),['read','edit','write','bash']));
    const current=JSON.parse(read(file(active)));
    const get=(ms,id)=>ms.find(m=>m.toolCallId===id);
    const visible=contexts[3].messages;
    const result=get(visible,'ordinary'),rewrite=get(visible,'rewrite');
    const output=result.content[0].text.trim().replace(/\n+Exit code \d+$/,'');
    const status=result.details.exitCode===reference.status;
    const observed=read(seen).trim().split('\n').map(JSON.parse);
    const startup=observed.filter(([name])=>name==='startup.cjs');
    const child=observed.filter(([name])=>name!=='startup.cjs');
    const expected=baseline.find(([name])=>name==='check.cjs')[1];
    assert.equal(expected,env==='caller'?'caller':'absent');
    const intact=Object.entries(project).every(([p,body])=>read(join(cwd,p))===
      (dirty&&p==='policy.json'?body.replace('false','true'):body));
    return {
      bound,prefix:prefix(contexts[1],contexts[2],root),status,
      same:output===reference.stdout.trim(),
      startup:startup.length===(fixture.BASH_ENV?2:0) && startup.every(([,state])=>state===expected),
      child:child.length===2 && child.every(([,state])=>state===expected),
      edited:!rewrite.isError && rewrite.content.some(b=>b.text.includes('edit applied')) &&
        [visible,current].every(ms=>get(ms,'first').content[0].text==='[shortened]'),
      intact:intact && (!split || read(file(original))===before),
    };
  });
}
