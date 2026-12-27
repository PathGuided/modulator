import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname,join } from 'node:path';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { tool,script } from '../review-repair-effort/host.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { remember,compare } from './identify.mjs';

export const calibration = [['active_help.go','first'],['doc/util.go','last']];
const pinned = '7e347144575b042e329f09a3d14110197f6d293a';
const content = path=>execFileSync('git',['-C',process.env.DEV_GO,'cat-file','blob',pinned+':'+path],{encoding:'utf8',stdio:'pipe'});
const read = (id,path,opts={})=>tool(id,'read',{path,...opts});
const guide = read('guide','guide.txt');

export async function projects(fn) {
  return temporary(async home=>{
    const previous = process.env.HOME;
    try {
      process.env.HOME = home;
      const native = await openPiFileTools();
      return await fn(pair=>temporary(dir=>exercise(dir,native,pair)));
    } finally {
      if (previous===undefined) delete process.env.HOME;
      else process.env.HOME = previous;
    }
  });
}

async function exercise(root,native,[path,mode]) {
  const source = content(path);
  assert.equal(!!source && !source.includes('\uFFFD') && !source.includes('\0'),true);
  const cwd = join(root,'repo');
  const target = join(cwd,path);
  mkdirSync(dirname(target),{recursive:true});
  const git = (...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
  const put = value=>writeFileSync(target,value);
  git('init','-qb','main');
  git('config','core.autocrlf','false');
  writeFileSync(join(cwd,'guide.txt'),'Use the current help text.\n');
  if (mode!=='untracked') put(source);
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Record the source snapshot');
  const dirty = mode==='dirty' || mode==='dirty-same';
  const eol = mode.startsWith('crlf');
  const before = dirty?'// Existing local work.\n'+source:eol?source.replace(/\r?\n/g,'\r\n'):source;
  const revised = mode==='crlf-only'?source:'// New documentation.\n'+before;
  const after = ['same','dirty-same','crlf-same','redacted'].includes(mode)?before:revised;
  put(before);
  const query = mode==='dot'?'./'+path:path;
  const calls = [read('old',query,mode==='range'?{limit:3}:{})];
  if (mode==='first') calls.push(guide);
  else calls.unshift(guide);
  const steps = [calls];
  if (['reread','twice','alias','page'].includes(mode)) steps.push([
    read('second',mode==='alias'?'./'+path:path,mode==='page'?{limit:3}:{})]);
  const records = [];
  const seen = cwd=>native(cwd).map(t=>({...t,async execute(id,input,signal) {
    const result = await t.execute(id,input,signal);
    const row = remember(cwd,id,input,result);
    if (row) records.push(row);
    return result;
  }}));
  const base = {role:'build',mode:'active',model:'mock/build',task:'Confirm which documentation to update before making changes.',
    cwd,stateDir:join(root,'state'),signal:new AbortController().signal,minutes:Infinity,spend:{usd:0,limit:1}};
  const prefix = join(root,'prefix');
  const initial = await runSession({...base,runDir:prefix,createFileTools:seen,maxTurns:steps.length,
    complete:async()=>{
      if (steps[0][0].id==='second') put(mode==='twice'?'// Intermediate.\n'+source:revised);
      return script(steps.shift());
    }});
  assert.equal(initial.outcome,'turn-limit');
  const file = join(prefix,'session.json');
  if (mode==='redacted') {
    const data = JSON.parse(readFileSync(file));
    data.messages.find(m=>m.toolCallId==='old').content[0].text='[source removed by operator]';
    writeFileSync(file,JSON.stringify(data));
  }
  if (mode==='legacy') {
    const data = JSON.parse(readFileSync(file));
    delete data.events;
    writeFileSync(file,JSON.stringify(data));
  }
  const saved = readSession(file,['bash','read','edit','write']);
  const capture = mode==='legacy'?[]:JSON.parse(JSON.stringify(records.slice(-8)));
  const final = mode==='twice'?'// Final.\n'+source:after;
  put(final);
  const view = m=>m.find(row=>row.toolCallId==='old');
  const old = view(saved.messages);
  const block = old.content[0].text;
  const raw = block===before;
  const status = old.content.length===2 && /^\[harness\] turn /.test(old.content[1].text);
  assert.ok(!old.isError);
  const runDir = join(root,'continued');
  let decisions;
  const result = await runSession({...base,runDir,saved,createFileTools:native,maxTurns:1,
    complete:async context=>{
      const original = structuredClone(context.messages);
      assert.deepEqual(view(original),old);
      decisions = compare(cwd,context.messages,capture,saved);
      assert.deepEqual(context.messages,original);
      return script([read('continue','guide.txt')]);
    }});
  assert.equal(result.outcome,'turn-limit');
  assert.ok(!readFileSync(join(runDir,'session.json'),'utf8').includes('[harness at resume]'));
  for (const d of [prefix,runDir]) assert.doesNotMatch(readFileSync(join(d,'events.jsonl'),'utf8'),/auth failed/i);
  assert.equal(readFileSync(target,'utf8'),final);
  return {decisions,raw,status,stored:block.startsWith('[output stored outside checkout at '),size:Buffer.byteLength(before),records:capture.map(r=>r.id)};
}
