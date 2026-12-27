import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { wire } from '../review-repair-effort/wire.mjs';
import { hosts, handle, variable } from './host.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { call, step } from '../resume-read/host.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';

const native = await openPiFileTools();
const read = file => readFileSync(file,'utf8');
const quote = text => "'" + text.replaceAll("'", "'\\''") + "'";
const scrub = `const fs = require("node:fs");
const input = process.argv[2];
const messages = JSON.parse(fs.readFileSync(input));
const target = messages.find(m=>m.toolCallId==="catalog");
target.content[0].text = "[inspected]";
fs.writeFileSync(input,JSON.stringify(messages));
console.log("child-visible=" + Object.hasOwn(process.env,"MODULATOR_TRANSCRIPT"));
`;
export const calibration = { together:{ split:false, rows:64 }, separate:{ rows:64 } };
export const cases = {
  short:{ rows:12 }, long:{ rows:690 }, spaced:{ dir:'next phase' },
  apostrophe:{ dir:"Sam's build" }, unicode:{ dir:'recálculo' },
  changes:{ edit:true }, checked:{ verify:true }, plan:{ protocol:true },
  control:{ split:false }, controlEdit:{ split:false, edit:true },
};
export function grade(row) {
  return row.prefix && row.edited && row.current && row.integrity && row.clean && row.command ? 'P' : 'F';
}

function compare(a,b,root) {
  const s = view => {
    const { tools, messages } = wire(view,'low',root);
    return Buffer.from(JSON.stringify({ tools, messages:messages.slice(0,a.messages.length+1) }));
  };
  const x = s(a), y = s(b);
  let shared = 0;
  while (shared < x.length && x[shared] === y[shared]) shared++;
  return { prefix:shared===x.length, shared, bytes:x.length };
}

export function observe(task, arm, suite=cases) {
  const {split=true,rows=160,dir='next',edit=false,verify=false,protocol=false} = suite[task];
  const run = hosts[arm];
  return temporary(async root => {
    const cwd = join(root,'app');
    mkdirSync(cwd);
    const git = (...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
    git('init','-qb','main');
    const catalog = Array.from({length:rows},(_,i)=>({id:i,route:'zone-' + (i%15),active:i%2===0}));
    const settings = '{"enabled":false}';
    const files = {
      'catalog.json':JSON.stringify(catalog), 'settings.json':settings,
      'consumer.cjs':"exports.ready = () => require('./settings.json').enabled;",
      'test.cjs':"require('node:assert/strict').equal(typeof require('./consumer.cjs').ready(),'boolean');",
      'scrub.cjs':scrub,
    };
    for (const [path,text] of Object.entries(files)) writeFileSync(join(cwd,path),text);
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Service');
    const first = join(root,'first'), last = split ? join(root,dir) : first;
    const path = d => join(d,'transcript.json');
    const base = { role:'build', mode:'active', model:'offline/scripted', cwd, minutes:Infinity,
      stateDir:join(root,'state'), task:'Enable the routing service and check the consumer.',
      signal:new AbortController().signal, protocol, createFileTools:native, spend:{usd:0,limit:1} };
    const contexts = [];
    const complete = async ctx => {
      const turn = contexts.length;
      contexts.push(structuredClone(ctx));
      if (turn===0) return step(call('catalog','read',{path:'catalog.json'}),call('consumer','read',{path:'consumer.cjs'}));
      if (turn===1) {
        if (edit) return step(call('edit','edit',{path:'settings.json',edits:[{oldText:'false',newText:'true'}]}));
        if (verify) return step(call('check','bash',{command:'node test.cjs'}));
        return step(call('settings','read',{path:'settings.json'}));
      }
      if (turn===2) {
        const ref = suite[task].stale ? quote(path(first)) : arm==='stock' ? quote(path(last)) : handle;
        assert(ctx.systemPrompt.includes(arm==='stock' ? path(last) : handle));
        const command = suite[task].skip ? 'node test.cjs' : 'node scrub.cjs ' + ref;
        return step(call('scrub','bash',{command}));
      }
      assert.equal(turn,3);
      return step(call('final','bash',{command:'node test.cjs'}));
    };
    const start = await run({...base,runDir:first,complete,maxTurns:split?2:4});
    assert.equal(start.outcome,'turn-limit');
    let integrity = true;
    if (split) {
      const old = read(path(first));
      const saved = readSession(join(first,'session.json'),['bash','read','edit','write']);
      const end = await run({...base,runDir:last,complete,maxTurns:2,saved});
      assert.equal(end.outcome,'turn-limit');
      integrity = old===read(path(first));
    }
    assert.equal(contexts.length,4);
    const [,,resumed,next] = contexts;
    if (suite[task].changed) resumed.messages[0].content = "Do a different task";
    const scrubbed = next.messages.find(x=>x.toolCallId==='scrub');
    const output = scrubbed.content.map(b=>b.text).join('\n');
    const messages = JSON.parse(read(path(last)));
    const final = messages.find(m=>m.toolCallId==='final');
    const project = Object.entries(files).every(([p,x])=>read(join(cwd,p)) ===
      (edit && p==='settings.json'? x.replace('false','true'):x));
    const before = resumed.messages.find(m=>m.toolCallId==='catalog');
    assert(before && !before.isError);
    const edited = next.messages.find(m=>m.toolCallId==='catalog')?.content[0].text==='[inspected]';
    const current = messages.find(m=>m.toolCallId==='catalog')?.content[0].text==='[inspected]';
    return { ...compare(contexts[1],resumed,root), edited, current, integrity:integrity && project,
      clean:output.includes('child-visible=false') && !Object.hasOwn(process.env,variable),
      command: !scrubbed.isError && output.includes('edit applied') && final?.isError===false };
  });
}
