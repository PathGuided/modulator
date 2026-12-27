import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSession } from '../../../src/harness/session.mjs';
import { readSession,reminderKey } from '../../../src/harness/saved-session.mjs';
import { changedFiles,worktreeHunks } from '../../../src/harness/compaction.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { text,tool,script } from '../review-repair-effort/host.mjs';
import { command, service } from './service.mjs';

const ext = new URL('../check-boundary/excerpts.mjs',import.meta.url);
const raw = execFileSync('git',['show','6b7f40d35d78d770f1d86cffd6f8c124328c83aa:research/interventions/check-boundary/excerpts.mjs'],
  {cwd:fileURLToPath(new URL('../../../',ext)),encoding:'utf8'});
assert.equal(createHash('sha256').update(raw).digest('hex'),'3228e8b7d51490800ab3ef6988bde8fdab3168d972741c5382b007cc27e18260');
const resolved = raw.replaceAll('import.meta.url',JSON.stringify(ext.href))
  .replace(/from '(\.\.\/\.\.\/\.\.\/src\/[^']+)'/g,(_,rel)=>"from '"+new URL(rel,ext).href+"'");
const {record} = await import('data:text/javascript;base64,'+Buffer.from(resolved).toString('base64'));
export const arms = ['stock','marker','named'];
const create = await openPiFileTools();

export async function prepare(id) {
  return temporary(async dir=>{
    const s=service(id), root=realpathSync(dir), cwd=join(root,'project'), window=8000;
    mkdirSync(cwd);
    const git=(...args)=>execFileSync('git',args,{cwd});
    git('init','--template=','-q','-b','main');
    for (const [name,body] of Object.entries(s.files)) writeFileSync(join(cwd,name),body);
    git('add','.');
    git('-c','user.name=Service','-c','user.email=service@example.invalid','commit','--no-gpg-sign','-qm','service');
    const before=[], after=[];
    const task=s.request+' Files: '+s.paths.join(', ')+'. Only change '+s.writable.join(' and ')+'.';
    const segment = async (name,steps,saved)=>{
      const runDir=join(root,name);
      let i=0,compact=false;
      const complete=async ({messages})=>{
        if (typeof messages.at(-1).content==='string' && messages.at(-1).content.includes('Write a note to yourself')) {
          before.push(messages.slice(0,-1));
          compact=true;
          return script([]);
        }
        if (compact) {
          after.push(messages.slice());
          compact=false;
        }
        const reply=script([steps[i++]]);
        reply.usage.input=i===steps.length-1?6500:100;
        return reply;
      };
      const r=await runSession({role:'build',model:'mock/service',task,mode:'active',cwd,runDir,saved,
        stateDir:join(root,'state'),maxTurns:steps.length,signal:new AbortController().signal,spend:{usd:0,limit:1},
        contextWindow:window,minutes:4,createFileTools:create,complete});
      assert.equal(r.outcome,'turn-limit',r.reason);
      return readSession(join(runDir,'session.json'),['bash','edit','read']);
    };
    const saved = await segment('prior',[
      tool('original','read',{path:s.first}),
      tool('initial','edit',{path:s.first,edits:[{oldText:s.oldText,newText:s.newText}]}),
      tool('suite','bash',{command}),
      tool('latest','read',{path:s.first}),
    ]);
    assert(saved.messages.some(m=>m.toolCallId==='suite' && m.details.exitCode===1 && m.content[0].text.includes(s.name)));
    assert(!saved.messages.some(m=>m.toolCallId==='initial'));
    await segment('continue',[tool('consumer','read',{path:s.second}),tool('next','read',{path:s.first})],saved);
    assert.equal(after.length,2);
    for (const name of s.paths) assert.equal(readFileSync(join(cwd,name),'utf8'),s.seeded[name]);
    const {reminderCalls}=JSON.parse(readFileSync(join(root,'continue','session.json')));
    const reminders=new WeakMap();
    for (const [i,m] of before[1].entries()) {
      const key=reminderKey(m,before[1][i-1]);
      if (key && reminderCalls?.[key]) reminders.set(m,{call_ids:reminderCalls[key]});
    }
    const options={window,reminders,changed:changedFiles(cwd),hunks:worktreeHunks(cwd)};
    const variants={};
    for (const arm of arms) {
      const messages=structuredClone(after[1]);
      messages[1].content=record({before,after,options},arm).map(text);
      const labelled=messages[1].content.filter(b=>b.text.startsWith('[bash] '+command));
      assert.equal(labelled.length,1);
      const line=labelled[0].text;
      assert(line.includes('exit code 1'));
      assert.equal(line.includes(s.name),arm==='named' || (arm==='marker' && id==='returns'));
      assert.equal(line.includes('# TODO'),id==='dispatch' && arm==='marker');
      assert(!JSON.stringify(messages).includes(root));
      variants[arm]=messages;
    }
    return variants;
  });
}
