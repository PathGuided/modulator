import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname,join } from 'node:path';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { script,tool,text } from '../review-repair-effort/host.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { capture,receipt,place,isolate } from './source.mjs';

export const companion = ['7d7e6814','src/adapters/project-coverage.mjs',6];

export async function projects(fn) {
  return temporary(async home=>{
    const previous = process.env.HOME;
    try {
      process.env.HOME = home;
      const native = await openPiFileTools();
      return await fn(pair=>temporary(root=>review(root,native,pair)));
    } finally {
      if (previous===undefined) delete process.env.HOME;
      else process.env.HOME=previous;
    }
  });
}
export function prepare(cwd,files) {
  mkdirSync(cwd);
  const git = (...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
  git('init','-qb','main');
  git('config','core.autocrlf','false');
  const put = (path,data)=>{
    mkdirSync(dirname(join(cwd,path)),{recursive:true});
    writeFileSync(join(cwd,path),data);
  };
  for (const [path,body] of Object.entries(files)) put(path,body);
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Set the tracked source baseline');
  return put;
}
async function review(root,native,pair) {
  const {base,entry,current,path,line} = isolate(pair);
  const cwd = join(root,'project');
  const other = isolate(companion);
  const put = prepare(cwd,{[path]:base,[other.path]:other.base});
  put(path,entry);
  const start = capture(cwd);
  put(path,base);
  put(other.path,other.entry);
  const record = receipt(cwd,start);
  assert.ok(record.endsWith('\n'+path+':'+line));
  let turn = 0, observed;
  const runDir = join(root,'review');
  const result = await runSession({role:'review',model:'mock/review',reviewDepth:1,mode:'active',
    task:'Review changes to the project.\n\n'+record,cwd,stateDir:join(root,'state'),runDir,
    signal:new AbortController().signal,minutes:Infinity,spend:{usd:0,limit:1},contextWindow:1048576,
    createFileTools:dir=>native(dir).filter(t=>t.declaration.name==='read'),
    complete:async context=>{
      turn++;
      if (turn===1) return script([tool('inspect','read',{path})]);
      assert.equal(turn,2);
      const messages = context.messages;
      const prior = structuredClone(messages);
      const read = messages.find(m=>m.toolCallId==='inspect');
      assert.ok(read && !read.isError);
      const visible = read.content[0].text;
      const quote = place(messages,record,'quote');
      assert.deepEqual(messages,prior);
      const suffix = quote.messages.find(m=>m.toolCallId==='inspect').content.at(-1).text;
      const reported = quote.sent?JSON.parse(suffix.slice(record.length+2)):null;
      observed = {path,line,disk:readFileSync(join(cwd,path),'utf8'),original:current,raw:visible===base,visible,reported};
      return script([text('{"verdict":"pass","findings":[],"summary":"Reviewed."}')]);
    }});
  assert.equal(result.outcome,'pass',result.reason);
  assert.equal(readFileSync(join(cwd,path),'utf8'),base);
  assert.doesNotMatch(readFileSync(join(runDir,'events.jsonl'),'utf8'),/auth failed/i);
  return observed;
}
