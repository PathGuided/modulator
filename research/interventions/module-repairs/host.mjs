import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { script, tool, text } from '../review-repair-effort/host.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';
import { refusal } from './gate.mjs';
import { grade, service, tasks, target } from './service.mjs';
export { tasks, tool, text, script };
const create = await openPiFileTools();

export async function session(id, arm, { complete }) {
  assert(['stock','confirm'].includes(arm) && tasks.includes(id));
  return temporary(async root => {
    const p = service(id);
    const cwd = join(root,'project');
    for (const [path,value] of Object.entries(p.files)) {
      mkdirSync(dirname(join(cwd,path)), { recursive:true });
      writeFileSync(join(cwd,path),value);
    }
    const fileTools = create(cwd).filter(t => ['read','edit'].includes(t.declaration.name));
    const actions = [], first = target.map((path,i) => tool('seed'+i,'edit',{
      path, edits:[{oldText:p.files[path],newText:p.edits[path]}],
    }));
    const messages = [{ role:'user', content:[text(p.request)] },script(first)];
    function record(call, content, error=false) {
      messages.push({ role:'toolResult', toolCallId:call.id, content:[text(content)], isError:error });
    }
    for (const call of first) {
      const native = fileTools.find(t=>t.declaration.name==='edit');
      const result = await native.execute(call.id,native.parse(call));
      record(call,result.content[0].text);
      const path = call.arguments.path;
      assert.equal(readFileSync(join(cwd,path),'utf8'),p.edits[path]);
    }
    const start = Date.now();
    const message = refusal(cwd,p,arm);
    assert.match(message,/ImportError/);
    assert.equal(message.includes('SyntaxError'), arm==='stock' || id==='queue');
    messages.push(script([text('Updated both source files.')]),{role:'user',content:[text(message)]});
    let turns = 0, stalled = 0;
    const seen = new Set();
    while (true) {
      const reply = await complete({
        systemPrompt:'Finish the requested migration. Use read and edit with relative paths. Only src/index.mjs and src/resource.mjs are writable. Report completion when ready.',
        tools:fileTools.map(t=>t.declaration), messages,
      },{root});
      turns++;
      const calls = reply.content.filter(c=>c.type === 'toolCall');
      if (!calls.length) break;
      messages.push(reply);
      let progress = false;
      for (const call of calls) {
        const reject = () => {
          actions.push({turn:turns,kind:'invalid'});
          record(call,'Use read on a known file, and edit on the two source files. Ranges begin at line one.',true);
        };
        const native = fileTools.find(t=>t.declaration.name === call.name);
        let args;
        try { args = native.parse(call); } catch { reject(); continue; }
        const path = args.path.replace(/^\/workspace\//,'').replace(/^\.\//,'');
        if (!Object.hasOwn(p.files,path) ||
            (call.name === 'edit' && !target.includes(path)) ||
            ![args.offset ?? 1,args.limit ?? 1].every(x=>Number.isSafeInteger(x)&&x>0)) {
          reject();
          continue;
        }
        let result;
        try {
          result = await native.execute(call.id,{ ...args,path });
        } catch (e) {
          if (/auth failed/i.test(e.message)) throw e;
          actions.push({turn:turns,kind:'error'});
          record(call,e.message,true);
          continue;
        }
        const content = result.content.map(b=>b.text).join('\n');
        actions.push({turn:turns,kind:call.name,path});
        if (!seen.has(content) || call.name === 'edit') progress = true;
        seen.add(content);
        record(call,content);
      }
      stalled = progress ? 0 : stalled+1;
      if (stalled === 3) break;
    }
    assert.doesNotMatch(JSON.stringify(messages),/auth failed/i);
    const files = Object.fromEntries(target.map(t=>[t,readFileSync(join(cwd,t),'utf8')]));
    const ms = Date.now()-start;
    const out = grade(p,files);
    if (stalled === 3) out.mark = 'I';
    return { ...out, calls:turns, ms, actions };
  });
}
