import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { arms,diagnostics,observer,spelling } from './notice.mjs';

const digests = {
  vanilla:'f48320f73643164ad8bed154d090eab42d32edb64feea16bd58c51825ab245f1',
  profiled:'35687feac58f9d7133ced74ff1d461f90b1862c683eb896748ebf52585c4d587',
};
for (const [i,mode] of ['vanilla','profiled'].entries()) {
  const path = process.argv[i+2];
  assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),digests[mode]);
  const proc = spawn('unzip',['-p',path,mode+'-1/events.jsonl'],{stdio:['ignore','pipe','inherit']});
  const done = once(proc,'close');
  const calls = new Map();
  const turns = Object.fromEntries(arms.map(a => [a,[]]));
  const detectors = arms.map(observer);
  let turn = 0, matches = 0, records = 0, candidate, corroborated = false;
  for await (const line of createInterface({ input:proc.stdout })) {
    const e = JSON.parse(line);
    if (e.type === 'turn_start') turn++;
    if (e.toolName !== 'bash') continue;
    if (e.type === 'tool_execution_start') calls.set(e.toolCallId,e.args.command);
    if (e.type !== 'tool_execution_end') continue;
    const command = calls.get(e.toolCallId);
    const text = e.result.content.map(c => c.text ?? '').join('\n');
    const found = diagnostics(text);
    if (found.length) {
      assert.equal(e.isError,false);
      matches += found.length;
      records++;
    }
    for (const [i,fn] of detectors.entries()) {
      const notes = fn({ command,text,isError:e.isError });
      for (const n of notes) {
        turns[arms[i]].push(turn);
        if (arms[i] === 'joined') candidate = spelling(n.candidate);
      }
    }
    if (mode === 'profiled' && turn === 320 && candidate && text.includes(candidate)) corroborated = true;
    if (mode === 'vanilla' && turn === 168 && candidate &&
        command.includes('DYLD_LIBRARY_PATH='+candidate.slice(0,candidate.lastIndexOf('/')))) corroborated = true;
  }
  assert.equal((await done)[0],0);
  const vanilla = mode === 'vanilla';
  const first = vanilla ? 167 : 319;
  assert.deepEqual([matches,records],vanilla ? [1,1] : [5,4]);
  assert.deepEqual(turns,{stock:[],failure:[],sibling:[first],nested:vanilla ? [] : [319],literal:[],joined:[first]});
  assert.ok(corroborated);
  console.log({mode,matches,records,turns,corroborated});
}
