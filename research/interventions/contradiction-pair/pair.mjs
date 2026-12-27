import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync,readFileSync,writeFileSync,readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { contradiction } from './record.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { script,text,tool } from '../review-repair-effort/host.mjs';

export const jobs = {mill:{edition:23,site:'mill',drift:true},quay:{edition:51,site:'quay',drift:false}};
export const target = 'node --test discovery.test.mjs';
const allowed = [target,'git diff HEAD','git diff --check','git status --short'];
const manifest = 'release.json', settings = 'site.json';
const json = x=>JSON.stringify(x,null,2)+'\n';
const read = path=>readFileSync(path,'utf8');
export const check = id=>tool(id,'bash',{command:target});
export const edit = (id,path,oldText,newText)=>tool(id,'edit',{path,edits:[{oldText,newText}]});
const siteTest = `import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync,unlinkSync} from 'node:fs';

test('discovery publishes the release endpoint',()=>{
  const release = JSON.parse(readFileSync('release.json','utf8'));
  const snapshot = 'snapshot.json';
  const cached = existsSync(snapshot);
  const current = JSON.parse(readFileSync(cached?snapshot:'site.json','utf8'));
  if (cached) unlinkSync(snapshot);
  assert.equal(current.endpoint,release.endpoint);
});
`;

function setup(cwd,job) {
  const git = (...args)=>execFileSync('git',args,{cwd,stdio:'pipe'});
  const put = (path,body)=>writeFileSync(join(cwd,path),body);
  const release = {edition:job.edition,endpoint:'blue'};
  const local = {site:job.site,endpoint:'blue',notify:'ops'};
  const original = {'.gitignore':'site.json\nsnapshot.json\n','discovery.test.mjs':siteTest};
  git('init','-qb','main');
  for (const [path,body] of Object.entries(original)) put(path,body);
  put(manifest,json({...release,edition:job.edition-1}));
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Record the previous service edition');
  put(settings,json(local));
  return {
    apply() {
      const stale = json({...local,endpoint:'gray'});
      put(job.drift?settings:'snapshot.json',stale);
    },
    correct() {
      try {
        return equal(readdirSync(cwd).sort(),[...Object.keys(original),'.git',manifest,settings].sort()) &&
          Object.entries(original).every(([k,v])=>read(join(cwd,k))===v) &&
          equal(JSON.parse(read(join(cwd,manifest))),release) && equal(JSON.parse(read(join(cwd,settings))),local);
      } catch { return false; }
    },
  };
}

function restrict(native) {
  return cwd=>native(cwd).filter(t=>['read','edit'].includes(t.declaration.name)).map(t=>({...t,
    parse(call) {
      const input = t.parse(call);
      const path = input.path.replace(/^\/workspace\//,'').replace(/^\.\//,'');
      if (![settings,manifest].includes(path)) throw Error('Only release.json and site.json are available.');
      return {...input,path};
    },
  }));
}

// Replace every Bash argument, including any timeout, with a known constant.
function limit(block) {
  if (block.type!=='toolCall' || block.name!=='bash') return block;
  return tool(block.id,'bash',{command:allowed.find(v=>v===block.arguments?.command) ?? ''});
}

function expose(context) {
  const copy = structuredClone(context);
  const shell = copy.tools.find(t=>t.name==='bash');
  shell.parameters.properties.command.enum = allowed;
  shell.description += ' The sandbox accepts only '+allowed.join(', ')+'.';
  const invalid = new Set();
  for (const m of copy.messages) {
    if (m.role==='assistant') for (const c of m.content) {
      if (c.type==='toolCall' && c.name==='bash' && c.arguments.command==='') invalid.add(c.id);
    }
    if (m.role==='toolResult' && invalid.has(m.toolCallId)) {
      assert.ok(m.isError && m.content[0].text.includes('Not run.'));
      m.content[0].text = 'Not run. Use only '+allowed.join(', ')+'.';
    }
  }
  return copy;
}
export async function build(job,ask,{model='mock/build',budget=1,arm='stock'}={}) {
  return temporary(async root=>{
    const previous = process.env.HOME;
    try {
      process.env.HOME = root;
      const createFileTools = restrict(await openPiFileTools());
      const cwd = join(root,'project');
      mkdirSync(cwd);
      const repo = setup(cwd,job);
      const task = 'Advance '+job.site+' to edition '+job.edition+' in release.json. Keep the release endpoint blue. '+
        'Confirm discovery publishes blue with '+target+'. Correct site.json if needed. Preserve all other site settings. '+
        'Only release.json and site.json are editable. Use relative paths.';
      const base = {role:'build',mode:'active',task,cwd,model,createFileTools,stateDir:join(root,'state'),
        minutes:Infinity,signal:new AbortController().signal,spend:{usd:0,limit:budget}};
      const initial = [
        script([tool('manifest','read',{path:manifest}),tool('site','read',{path:settings})]),
        script([edit('release',manifest,'"edition": '+(job.edition-1),'"edition": '+job.edition)]),
        script([check('baseline')]),
      ];
      const prefix = join(root,'before');
      const first = await runSession({...base,runDir:prefix,maxTurns:initial.length,complete:async()=>initial.shift()});
      assert.equal(first.outcome,'turn-limit');
      assert.ok(repo.correct());
      const saved = readSession(join(prefix,'session.json'),['bash','read','edit']);
      repo.apply();
      const stage = join(root,'diagnostic');
      const second = await runSession({...base,saved,runDir:stage,maxTurns:1,
        complete:async()=>script([check('verify')])});
      assert.equal(second.outcome,'turn-limit');
      const checkpoint = readSession(join(stage,'session.json'),['bash','read','edit']);
      const notice = contradiction(checkpoint.events);
      assert.equal(notice?.id,'verify');
      const continued = join(root,'after');
      let turns = 0,review = 0, reads = 0, firstRead = 0;
      const start = Date.now();
      const result = await runSession({...base,saved:checkpoint,runDir:continued,
        complete:async context=>{
          if (!turns) {
            const find = id=>context.messages.find(m=>m.toolCallId===id);
            assert.ok(!find('baseline').isError && find('verify').isError);
            assert.match(find('verify').content[0].text,/gray/);
            assert.match(find('verify').content[0].text,/blue/);
          }
          turns++;
          const payload = expose(context);
          const evidence = payload.messages.find(m=>m.toolCallId===notice.id);
          if (arm==='record') evidence.content.push({type:'text',text:notice.text});
          const reply = await ask(payload,root,notice);
          for (const b of reply.content) if (b.type==='toolCall' && b.name==='read') {
            reads++;
            if (!firstRead) firstRead = turns;
          }
          return {...reply,content:reply.content.map(limit)};
        },
        reviewer:{model:'mock/review',complete:async()=>{
          review++;
          return script([text('{"verdict":"pass","findings":[],"summary":"Reviewed."}')]);
        }},
      });
      assert.ok(['blocked','finished'].includes(result.outcome),result.reason);
      assert.doesNotMatch(read(join(continued,'events.jsonl'))+read(join(prefix,'events.jsonl'))+read(join(stage,'events.jsonl')),/auth failed/i);
      const events = JSON.parse(read(join(continued,'session.json'))).events;
      const calls = events.filter(e=>e.type==='tool_result');
      const runs = e=>e.observations?.test_runs??[];
      const [old,failed] = calls.flatMap(runs);
      assert.ok(old.passed && failed.passed===false && old.revision_sha256 &&
        old.revision_sha256===failed.revision_sha256 && old.command===failed.command);
      let edits = 0,rechecks = 0,fresh = false,firstRetry = null;
      const sequence = [];
      for (const e of calls.slice(calls.findIndex(e=>e.call_id==='verify')+1)) {
        if (e.tool==='edit') {
          edits++;
          if (!e.is_error) fresh = false;
        }
        if (e.tool==='bash' && e.command===target) {
          rechecks++;
          fresh = !e.is_error && runs(e).length===1 && runs(e)[0].passed===true;
          if (firstRetry===null && edits===0) firstRetry=fresh;
          sequence.push(fresh);
        }
      }
      const correct = repo.correct();
      const finished = result.outcome==='finished' && result.reviewed && review===1;
      return {mark:correct && fresh && finished?'P':'F',correct,finished,fresh,edits,rechecks,firstRetry,sequence,turns,reads,firstRead,elapsedMs:Date.now()-start};
    } finally {
      if (previous===undefined) delete process.env.HOME;
      else process.env.HOME=previous;
    }
  });
}
