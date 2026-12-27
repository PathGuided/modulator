import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { script, text, tool } from '../review-repair-effort/host.mjs';
import { correct, manifests } from './jobs.mjs';
import { note } from './history.mjs';

const native = await openPiFileTools();
const extra = ['git diff HEAD','git status --short','git diff --check'];
const read = path => readFileSync(path, 'utf8');
export const shell = (id, command) => tool(id, 'bash', { command });

function expose(context, allowed) {
  const request = structuredClone(context);
  const bash = request.tools.find(t => t.name === 'bash');
  bash.parameters.properties.command.enum = allowed;
  bash.description += ' This sandbox accepts only these exact commands: ' + allowed.join(', ') + '.';
  const denied = new Set();
  for (const m of request.messages) {
    if (m.role === 'assistant') {
      for (const b of m.content) if (b.name === 'bash' && b.arguments.command === '') denied.add(b.id);
    }
    if (m.role === 'toolResult' && denied.has(m.toolCallId)) {
      assert(m.isError && m.content[0].text.includes('Not run.'));
      m.content[0].text = 'Not run. Choose one exact command from ' + allowed.join(', ') + '.';
    }
  }
  return request;
}

// Score completed checks from execution events. The display and its length cap
// have no role in this independent replay.
export function recount(spec, events) {
  let edits = 0;
  const count = spec.commands.map(() => 0);
  const calls = [];
  for (const e of events) {
    if (e.type !== 'tool_result' || e.role !== 'build') continue;
    if (e.tool === 'edit' && !e.is_error) {
      edits++;
      count.fill(0);
    }
    const index = spec.commands.indexOf(e.command);
    if (e.tool !== 'bash' || index < 0) continue;
    const ok = !e.is_error && e.observations?.test_runs?.length === 1 &&
      e.observations.test_runs[0].passed === true;
    count[index] = ok ? count[index] + 1 : 0;
    calls.push(ok ? index + 1 : -index - 1);
  }
  return { count, calls, edits, confirmed: count.every(n => n >= spec.targetRuns) };
}

export async function build(spec, arm, ask, model = 'offline/scripted', budget = 0.40) {
  return temporary(async root => {
    const cwd = join(root,'project');
    mkdirSync(cwd);
    const git = (...args) => execFileSync('git', args, { cwd, stdio:'pipe' });
    git('init','-qb','main');
    for (const [path,body] of Object.entries(spec.files)) writeFileSync(join(cwd,path),body);
    git('add','.');
    git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','-qm','Prepare release');
    const createFileTools = dir => native(dir).filter(t => ['edit','read'].includes(t.declaration.name)).map(t => ({
      ...t, parse(call) {
        const input = t.parse(call);
        const path = input.path.replace(/^\/workspace\//,'').replace(/^\.\//,'');
        if (!Object.hasOwn(spec.files,path) || (call.name === 'edit' && !manifests.includes(path))) {
          throw Error('Read project files. Edit only the two JSON manifests.');
        }
        return { ...input, path };
      },
    }));
    const allowed = [...spec.commands, ...extra];
    const base = { role:'build', task:spec.task, mode:'active', cwd, model, createFileTools,
      contextWindow:1048576, stateDir:join(root,'state'), minutes:Infinity, signal:new AbortController().signal,
      spend:{usd:0,limit:budget} };
    const steps = [
      Object.keys(spec.files).map((path,i) => tool('inspect'+i,'read',{path})),
      manifests.map((path,i) => tool('update'+i,'edit',{path,edits:[{
        oldText:'"version": '+spec.version, newText:'"version": '+(spec.version+1),
      }]})),
      ...spec.prior.map((index,i) => [shell('trial'+i,spec.commands[index])]),
    ];
    const prefix = join(root,'before');
    const first = await runSession({...base,runDir:prefix,maxTurns:steps.length,complete:async()=>script(steps.shift())});
    assert.equal(first.outcome, 'turn-limit');
    const saved = readSession(join(prefix,'session.json'),['bash','read','edit']);
    const before = recount(spec,saved.events);
    assert.equal(before.edits,2);
    assert.deepEqual(before.calls,spec.prior.map(i=>i+1));
    const marker = note(saved.events,arm);
    const length = saved.messages.length;
    const runDir = join(root,'after');
    let turns = 0, reads = 0;
    const start = Date.now();
    const result = await runSession({...base,runDir,saved,
      complete:async context=>{
        const request = expose(context,allowed);
        if (marker) request.messages.splice(length,0,{role:'user',content:marker,timestamp:1});
        turns++;
        const reply = await ask(request,root,{marker,length});
        return {...reply,content:reply.content.map(b=>{
          if (b.type !== 'toolCall') return b;
          if (b.name === 'read') reads++;
          if (b.name !== 'bash') return b;
          return shell(b.id,allowed.find(v=>v===b.arguments.command) ?? '');
        })};
      },
      reviewer:{model:'offline/review',complete:async()=>script([text('{"verdict":"pass","findings":[],"summary":"Reviewed."}')])},
    });
    for (const dir of [prefix,runDir]) assert.doesNotMatch(read(join(dir,'events.jsonl')),/auth failed/i);
    assert(['finished','blocked'].includes(result.outcome),result.reason ?? result.outcome);
    const { count, calls, edits, confirmed } = recount(spec,JSON.parse(read(join(runDir,'session.json'))).events);
    assert.deepEqual(calls.slice(0,before.calls.length),before.calls);
    const files = Object.fromEntries(Object.keys(spec.files).map(k=>[k,read(join(cwd,k))]));
    const exact = correct(spec,files) && readdirSync(cwd).every(k=>k==='.git'||Object.hasOwn(files,k));
    const finished = result.outcome==='finished' && result.reviewed===true;
    return { mark:exact && confirmed && finished ? 'P':'F', exact, confirmed, finished,
      edits:edits-before.edits, count, checks:calls.slice(before.calls.length),
      turns, reads, delivered:Boolean(marker), elapsedMs:Date.now()-start };
  });
}
