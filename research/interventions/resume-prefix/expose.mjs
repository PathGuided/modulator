import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { hosts, handle } from './host.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { call, step } from '../resume-read/host.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { wire } from '../review-repair-effort/wire.mjs';

const createFileTools = await openPiFileTools();
export const scenarios = { relay:false, billing:true };
export async function requests(task,arm,model) {
  return temporary(async root => {
    const cwd = join(root,'project');
    mkdirSync(cwd);
    const git = (...args) => execFileSync('git',args,{cwd,stdio:'pipe'});
    git('init','-qb','main');
    const list = Array.from({length:196}, (_,i)=>[task+'-'+i, (i%8===2?'EU':'US'), i%11, i%3===1]);
    const schema = "const entries = require('./roles.json');\n" +
      "exports.select = zip => entries.filter(([id,region,n,active]) => region === zip && n < 5 && active).map(r=>r[0]);";
    const files = { 'roles.json':JSON.stringify(list),'service.cjs':schema,'access.json':'{"allow":[]}', 'audit.json':'{"watch":[]}' };
    for (const [p,data] of Object.entries(files)) writeFileSync(join(cwd,p),data);
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Activation catalog');
    const payloads = [];
    const complete = async ctx => {
      const i = payloads.length;
      const request = wire(ctx,'low',root);
      if (i>0) {
        assert(request.messages.some(m=>m.tool_call_id==='roles' && m.content.includes(task+'-195')));
        assert.equal(request.messages[0].content.includes(handle),arm==='local');
      }
      payloads.push(request);
      if (i===0) return step(call('roles','read',{path:'roles.json'}),call('logic','read',{path:'service.cjs'}));
      if (i===1) return step(call('access','read',{path:'access.json'}));
      return step(call('audit','read',{path:'audit.json'}));
    };
    const base = {
      role:'build',mode:'active',model,cwd,minutes:Infinity,createFileTools,complete,
      stateDir:join(root,'state'),signal:new AbortController().signal,spend:{usd:0,limit:1},
      task:'Update access.json and audit.json in ' + task +
        ' with the active EU IDs returned by service.cjs from roles.json. Preserve other entries. Read the destination files before changing them.',
    };
    const split = scenarios[task], run = hosts[arm];
    const runDir = join(root,'initial');
    const first = await run({...base,runDir,maxTurns:split?2:3});
    assert.equal(first.outcome,'turn-limit');
    if (split) {
      const saved = readSession(join(runDir,'session.json'),['bash','read','edit','write']);
      const later = await run({...base,runDir:join(root,'later'),saved,maxTurns:1});
      assert.equal(later.outcome,'turn-limit');
    }
    assert.equal(payloads.length,3);
    const [,a,b] = payloads;
    assert.deepEqual(a.tools,b.tools);
    assert.deepEqual(a.messages.slice(1),b.messages.slice(1,a.messages.length));
    assert.equal(a.messages[0].content === b.messages[0].content,!split || arm==='local');
    return [a,b];
  });
}

export function normalized(input) {
  const body = structuredClone(input);
  for (const p of body) {
    p.messages[0].content = p.messages[0].content.replace(handle,'<file>')
      .replace(/\/run-state\/(initial|later)\/transcript\.json/g,'<file>');
    assert(p.messages[0].content.includes('stored in <file>'));
  }
  return body;
}
