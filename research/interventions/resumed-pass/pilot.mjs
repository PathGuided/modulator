import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { writeFileSync,mkdirSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync,spawnSync } from 'node:child_process';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { text,tool,script } from '../review-repair-effort/host.mjs';

await temporary(async home=>{
  process.env.HOME = home;
  const createFileTools = await openPiFileTools();
  for (const ignored of [true,false]) await temporary(async root=>{
    const cwd = join(root,'repo'), runDir = join(root,'first');
    mkdirSync(cwd);
    const put = (name,body)=>writeFileSync(join(cwd,name),body);
    const git = (...args)=>execFileSync('git',args,{cwd});
    git('init','-qb','main');
    if (ignored) put('.gitignore','fee.json\n');
    put('fee.mjs',"import {readFileSync} from 'node:fs'; export const fee = () => JSON.parse(readFileSync('fee.json')).fee;\n");
    put('fee.test.mjs',"import {test} from 'node:test';import assert from 'node:assert/strict';import {fee} from './fee.mjs';test('fee in cents',()=>assert.equal(fee(),200));\n");
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Require the base fee');
    put('fee.json','{"fee":200}\n');
    put('fee.mjs',readFileSync(join(cwd,'fee.mjs'),'utf8')+'// fee in cents\n');
    const base={cwd,model:'mock/build',role:'build',mode:'active',task:'Keep the fee at 200 cents.',createFileTools,
      signal:new AbortController().signal,stateDir:join(root,'state'),spend:{usd:0,limit:1},minutes:Infinity};
    const check=id=>tool(id,'bash',{command:'node --test fee.test.mjs'});
    const see=id=>tool(id,'read',{path:'fee.json'});
    const initial=[see('before'),check('pass')];
    const first=await runSession({...base,runDir,maxTurns:initial.length,complete:async()=>script([initial.shift()])});
    const saved=readSession(join(runDir,'session.json'),['bash','read','edit','write']);
    put('fee.json','{"fee":300}\n');
    const steps=[see('after'),check('fail'),text('Done.'),text('Done.')];
    let reviews=0;
    const dir=join(root,'continued');
    const resumed=await runSession({...base,runDir:dir,saved,complete:async()=>script([steps.shift()]),
      reviewer:{model:'mock/review',complete:async()=>{reviews++;return script([text('{"verdict":"pass","summary":"OK","findings":[]}')]);}}});
    const events=JSON.parse(readFileSync(join(dir,'session.json'))).events;
    const runs=events.flatMap(e=>e.observations?.test_runs??[]);
    assert.equal(first.outcome,'turn-limit');
    assert.deepEqual(runs.map(r=>r.passed),[true,false]);
    assert.ok(runs.every(r=>r.revision_sha256));
    assert.equal(runs[0].revision_sha256===runs[1].revision_sha256,ignored);
    assert.equal(resumed.outcome,ignored?'finished':'blocked');
    if (!ignored) assert.match(resumed.reason,/green-checkpoint/);
    assert.equal(reviews,ignored?1:0);
    const rerun=spawnSync(process.execPath,['--test','fee.test.mjs'],{cwd}).status;
    assert.equal(rerun,1);
    console.log({ignored,outcome:first.outcome,finish:resumed.outcome,reviews,rerun});
  });
});
