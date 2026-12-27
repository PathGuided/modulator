import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { changedFiles, isRecord, worktreeHunks } from '../../../src/harness/compaction.mjs';
import { readSession, reminderKey } from '../../../src/harness/saved-session.mjs';

const tools = await openPiFileTools();
const window = 8000;
const prompt = 'Apply the new carry-on limits in both terminals. Verify each affected consumer.';
export const calibration = ['gate','bundle'];
export const command = (site, reporter='tap') => 'node --test --test-reporter='+reporter+' '+site+'.test.mjs';
const edit = (site, old, next) => ({name:'edit',arguments:{path:site+'.json',
  edits:[{oldText:'"limit":'+old,newText:'"limit":'+next}]}});
const read = path => ({name:'read',arguments:{path}});
const bash = command => ({name:'bash',arguments:{command}});

export async function history(task) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'boundary-')));
  try {
    const cwd = join(dir,'site');
    mkdirSync(cwd);
    const put = (name,content) => writeFileSync(join(cwd,name),content);
    const git = (...args) => execFileSync('git',args,{cwd, encoding:'utf8'});
    git('init','-q','--template=','-b','main');
    put('diagnostics.txt','not ok 4 - stale report copied from support\n' + 'note\n'.repeat(130));
    put('rules.md','Check the upper boundary in both terminals.');
    put('routes.tsv',Array.from({length:350},(_,i)=>'gate\t'+i+'\tdomestic').join('\n'));
    put('allow.cjs', "module.exports = (site,n) => n <= require('./'+site+'.json').limit;");
    const primary = task==='gate'?'north':task==='bundle'?'south':'east';
    const sibling = 'west';
    const label = site => (task==='twins'?'terminal':site)+' accepts the carry-on limit';
    for (const site of [primary,sibling]) {
      put(site+'.json','{"limit":4}\n');
      const load = task==='loader' ? "console.log('scan '.repeat(500)); await import('./missing.mjs');" : '';
      const todo = task==='todo' ? "test.todo('accepts oversized bags',()=>assert.fail());" : '';
      put(site+'.test.mjs',`
import test from 'node:test';
import assert from 'node:assert/strict';
import allowed from './allow.cjs';
${load}
test('accepts a small bag',()=>{
  console.log('loading permits: ' + 'route '.repeat(420));
  assert.ok(allowed('${site}',1));
});
${todo}
test('${label(site)}',()=>assert.ok(allowed('${site}',6)));
`);
    }
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--no-gpg-sign','-qm','terminals');

    let id = 0;
    const call = input => ({...input,id:'step'+(++id),type:'toolCall'});
    const reporter = task==='spec'?'spec':'tap';
    const verify = bash(command(primary,reporter));
    const change = edit(primary,4,task==='pass'?6:5);
    const together = ['bundle','same'].includes(task);
    const initial = [[read('rules.md')],...(together?[[change,verify]]:[[change],[verify]]),[read('rules.md')]];
    const tail = [];
    if (task==='redo') tail.push([edit(primary,5,6)],[verify]);
    if (['twins','second'].includes(task)) tail.push([bash(command(sibling))]);
    if (task==='noise') tail.push([bash('cat diagnostics.txt && false')]);
    if (task==='pressure') {
      for (let i=0;i<12;i++) {
        put('map'+i+'.txt','zone '+i+'\n'+'site '.repeat(88));
        tail.push([read('map'+i+'.txt')]);
      }
    }
    tail.push([read('routes.tsv')],[read('rules.md')]);
    const before=[], after=[];
    async function build(batch, name, saved) {
      const runDir=join(dir,name);
      let i = 0, justShortened = false;
      const complete = async ({messages}) => {
        const reply = (content, input=100) => ({role:'assistant',timestamp:Date.now(),content,
          stopReason:content[0]?.type==='toolCall'?'toolUse':'stop',usage:{input,output:10,cacheRead:0,cacheWrite:0,cost:{total:0}}});
        if (typeof messages.at(-1).content==='string' && messages.at(-1).content.includes('Write a note to yourself')) {
          before.push(messages.slice(0,-1));
          justShortened = true;
          return reply([]);
        }
        if (justShortened) {
          after.push(messages.slice());
          justShortened = false;
        }
        const trigger = i===batch.length-2;
        return reply(batch[i++].map(call),trigger?6500:100);
      };
      const result = await runSession({role:'build',model:'mock/terminal',mode:'active',contextWindow:window,
        task:prompt,complete,cwd,runDir,saved,maxTurns:batch.length,createFileTools:tools,
        stateDir:join(dir,'state'),spend:{limit:1,usd:0},minutes:4,signal:new AbortController().signal});
      assert.equal(result.outcome,'turn-limit',result.reason);
      return readSession(join(runDir,'session.json'),['read','edit','bash']);
    }
    const first = await build(initial,'build');
    assert.equal(before.length,1);
    assert(isRecord(first.messages[1]));
    assert.equal(first.messages.some(m=>m.toolName==='edit'),together);
    assert(first.messages.some(m=>m.toolName==='bash'));
    const saved = await build(tail,'continued',first);
    assert.equal(before.length,2);
    assert.equal(after.length,2);
    assert.deepEqual(saved.messages[1].content,after[1][1].content);
    const toolsIn = messages => messages.filter(m=>m.role==='toolResult');
    assert(before.every(ms=>toolsIn(ms).filter(m=>m.toolName!=='bash').every(m=>!m.isError)));
    // Match shorten() when the build generated a Modulator reminder.
    const {reminderCalls} = JSON.parse(readFileSync(join(dir,'continued','session.json'),'utf8'));
    const reminders = new WeakMap();
    for (const [i,message] of before[1].entries()) {
      const key = reminderKey(message,before[1][i-1]);
      if (key && reminderCalls?.[key]) reminders.set(message,{call_ids:reminderCalls[key]});
    }
    return {before,after,options:{window,reminders,changed:changedFiles(cwd),hunks:worktreeHunks(cwd)}};
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
