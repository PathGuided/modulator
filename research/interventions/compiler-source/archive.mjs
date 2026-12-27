import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { grade } from './reports.mjs';
import { deliver } from './adapter.mjs';
import { arms,preserve } from './preserve.mjs';

const path = process.argv[2];
assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),
  'f48320f73643164ad8bed154d090eab42d32edb64feea16bd58c51825ab245f1');
const proc = spawn('unzip',['-p',path,'vanilla-1/events.jsonl'],{stdio:['ignore','pipe','inherit']});
const done = once(proc,'close');
let turn = 0, report, read = false, edits = false;
for await (const line of createInterface({ input:proc.stdout })) {
  const e = JSON.parse(line);
  if (e.type === 'turn_start') turn++;
  if (e.toolName !== 'bash') continue;
  if (turn === 162 && e.type === 'tool_execution_end') {
    const text = e.result.content[0].text;
    if (text.includes('error: incompatible integer to pointer conversion')) {
      assert.ok(!e.isError);
      report = text;
    }
  }
  if (e.type !== 'tool_execution_start') continue;
  if (turn === 163) read ||= e.args.command.includes('5650,5735p');
  if (turn === 164) edits ||= [12,15,13,16].every(n => e.args.command.split('\n').some(l =>
    l.includes('s.replace(') && l.includes('n->options = $'+n+';') && l.includes('n->options = $'+(n-1)+';')));
}
assert.equal((await done)[0],0);
assert.ok(read && edits);
assert.equal(Buffer.byteLength(report),11911);
// Replay only the result. Use a safe, fixed stand-in command in the hook.
const stock = await deliver(report,false,'cat build.log');
const wanted = [5659,5681,5704,5727].map(n => report.split('\n').find(l => l.includes(n+' |') && l.includes('n->options =')));
assert.ok(wanted.every(Boolean));
const headers = report.split('\n').filter(s => s.includes('error: incompatible integer to pointer conversion'));
assert.equal(headers.length,4);
assert.equal(stock.route,'compact');
for (const arm of arms) {
  const text = preserve(report,stock,arm);
  const result = grade(text,{raw:report,wanted,headers},stock);
  assert.equal(result.intact,['stock','spare'].includes(arm) ? 0 : 4);
  assert.equal(result.kept,4);
  assert.equal(result.wrong,0);
  assert.equal(text.split('\n').filter(l=>l.includes('n->base.system_versioning')).length,4);
  console.log(arm,result);
}
