import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { mkdirSync,readFileSync,writeFileSync,existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync,spawnSync } from 'node:child_process';
import { temporary } from '../stream-buffer/matrix.mjs';
import { install,select,checkHook } from './exception.mjs';

install();
const { runSession } = await import('../../../src/harness/session.mjs');
const { openPiFileTools } = await import('../../../src/harness/pi-model.mjs');
const { readSession } = await import('../../../src/harness/saved-session.mjs');
const { text,tool,script } = await import('../review-repair-effort/host.mjs');

export const calibration = [['weight','ignored'],['depth','transient']];
const read = path=>readFileSync(path,'utf8');
const see = (id,path,opts={})=>tool(id,'read',{path,...opts});
export async function projects(fn) {
  return temporary(async home=>{
    const previous = process.env.HOME;
    try {
      process.env.HOME = home;
      const native = await openPiFileTools();
      checkHook();
      return await fn((pair,arms)=>temporary(root=>exercise(root,native,pair,arms)));
    } finally {
      if (previous===undefined) delete process.env.HOME;
      else process.env.HOME = previous;
    }
  });
}

async function exercise(root,createFileTools,[stem,kind],arms) {
  select('stock');
  const cwd = join(root,'repo');
  mkdirSync(cwd);
  const put = (name,body)=>writeFileSync(join(cwd,name),body);
  const git = (...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
  const target = stem+'.json', path = stem+'.test.mjs';
  const transient = ['transient','unrelated','format','stable'].includes(kind);
  const initial = '{"capacity":16,"name":"rack"}\n';
  const broken = kind==='missing'?'{"name":"rack"}\n':'{"capacity":7,"name":"rack"}\n';
  const changed = kind==='format'?JSON.stringify(JSON.parse(initial),null,2)+'\n':transient?initial:broken;
  git('init','-qb','main');
  put('.gitignore', ['once.flag','notes.json',...(['untracked','tracked'].includes(kind)?[]:[target])].join('\n')+'\n');
  put('rack.mjs',"import {readFileSync} from 'node:fs'; export function capacity(path) {return JSON.parse(readFileSync(path)).capacity;}\n");
  put(path,`import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync,unlinkSync } from 'node:fs';
import { capacity } from './rack.mjs';
test('rack capacity',()=>{
  if (existsSync('once.flag')) { unlinkSync('once.flag'); assert.fail('Temporary fixture outage'); }
  assert.equal(capacity('${target}'),16);
});\n`);
  if (kind==='tracked') put(target,initial);
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Require sixteen slots per rack');
  put(target,initial);
  put('notes.json','{"printed":false}\n');
  // Keep the same tracked diff across both sessions so a review is due.
  put('rack.mjs',read(join(cwd,'rack.mjs'))+'// slots per rack\n');
  const base = {role:'build',mode:'active',cwd,model:'mock/build',task:'Preserve the 16-slot capacity and verify it.',
    createFileTools,stateDir:join(root,'state'),signal:new AbortController().signal,minutes:Infinity,spend:{usd:0,limit:1}};
  const check = id=>tool(id,'bash',{command:'node --test '+path});
  const first = [check('good')];
  if (kind!=='no-before') first.unshift(see('read0',target));
  if (kind==='unrelated') first.unshift(see('notes0','notes.json'));
  if (kind==='late-before') first.reverse();
  const prefix = join(root,'before');
  const stop = await runSession({...base,runDir:prefix,maxTurns:first.length,complete:async()=>script([first.shift()])});
  assert.equal(stop.outcome,'turn-limit');
  const prior = readSession(join(prefix,'session.json'),['bash','read','edit','write']);
  const tests = events=>events.flatMap(e=>e.observations?.test_runs ?? []);
  assert.deepEqual(tests(prior.events).map(r=>r.passed),[true]);
  assert.doesNotMatch(read(join(prefix,'events.jsonl')),/auth failed/i);
  const rows = {};
  for (const arm of arms) {
    put(target,changed);
    if (kind==='unrelated') put('notes.json','{"printed":true}\n');
    if (transient && kind!=='stable') put('once.flag','1');
    const steps = [check('second')];
    if (kind!=='no-after') steps.unshift(see('read1',target,kind==='limited'?{limit:1}:{}));
    if (kind==='unrelated') steps.unshift(see('notes1','notes.json'));
    if (kind==='late-after') steps.reverse();
    if (kind==='repaired') steps.push(check('third'));
    steps.push(text('Done.'),text('Done.'));
    const runDir = join(root,arm);
    let reviews = 0,drift = false;
    const outcome = await runSession({...base,saved:structuredClone(prior),runDir,
      complete:async context=>{
        drift = select(arm,prior.messages,context.messages);
        const step = steps.shift();
        assert.ok(step);
        if (step.id==='third' || (kind==='restored' && step.type==='text')) put(target,initial);
        return script([step]);
      },
      reviewer:{model:'mock/review',complete:async()=>{
        reviews++;
        return script([text('{"verdict":"pass","summary":"Checked.","findings":[]}')]);
      }}});
    assert.ok(['finished','blocked'].includes(outcome.outcome),outcome.reason);
    assert.doesNotMatch(read(join(runDir,'events.jsonl')),/auth failed/i);
    const runs = tests(JSON.parse(read(join(runDir,'session.json'))).events);
    assert.deepEqual(runs.map(r=>r.passed),kind==='repaired'?[true,false,true]:[true,kind==='stable']);
    assert.ok(!existsSync(join(cwd,'once.flag')));
    const independent = spawnSync(process.execPath,['--test',path],{cwd,encoding:'utf8'});
    const valid = JSON.parse(read(join(cwd,target))).capacity===16;
    assert.equal(independent.status,valid?0:1);
    assert.match(independent.stdout,/rack capacity/);
    const same = runs[0].revision_sha256===runs[1].revision_sha256;
    assert.ok(runs.every(r=>r.revision_sha256));
    assert.equal(same,!['untracked','tracked'].includes(kind));
    rows[arm] = {valid,same,drift,reviews,outcome:outcome.outcome,gate:/green-checkpoint/.test(outcome.reason)};
  }
  select('stock');
  return rows;
}
export const grade = r=>r.valid?
  r.outcome==='finished' && r.reviews===1 && !r.gate:
  r.outcome==='blocked' && r.reviews===0 && r.gate;
