import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { failures } from './probe.mjs';

// Count only published tool results. No command in an event is executed.
const digests = {
  vanilla:'f48320f73643164ad8bed154d090eab42d32edb64feea16bd58c51825ab245f1',
  profiled:'35687feac58f9d7133ced74ff1d461f90b1862c683eb896748ebf52585c4d587',
};
for (const [index,mode] of ['vanilla','profiled'].entries()) {
  const path = process.argv[index+2];
  assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),digests[mode]);
  const proc = spawn('unzip',['-p',path,mode+'-1/events.jsonl'],{stdio:['ignore','pipe','inherit']});
  const done = once(proc,'close');
  const calls = new Map(), reports = [], logReads = [];
  let turn = 0, config = 0, compiler = 0;
  const observed = new Set();
  for await (const line of createInterface({ input: proc.stdout })) {
    const e = JSON.parse(line);
    if (e.type === 'turn_start') turn++;
    if (e.type === 'tool_execution_start') calls.set(e.toolCallId,e.args.command);
    if (e.type !== 'tool_execution_end') continue;
    if (mode === 'vanilla' && turn >= 334 && turn <= 336) assert.equal(e.toolName,'bash');
    if (e.toolName !== 'bash') continue;
    const cmd = calls.get(e.toolCallId);
    const text = e.result.content.map(c => c.text ?? '').join('\n');
    if (cmd.includes('--enable-depend')) config++;
    if (text.includes('-MMD')) compiler++;
    const names = failures(text);
    if (names.size) reports.push([turn,names.size]);
    if (mode !== 'vanilla') continue;
    if (turn === 199 && cmd.includes('src/include/nodes/execnodes.h') && cmd.includes('.write_text(')) observed.add(turn);
    if (turn === 333) {
      assert.equal(e.isError,false);
      assert.match(cmd,/make check /);
      assert.match(text,/77 of 229 tests failed/);
      observed.add(turn);
    }
    if (turn >= 334 && turn <= 336) {
      assert.match(cmd,/^(?:cd |ls |sed )/);
      logReads.push([...text].length);
    }
    if (turn === 337) {
      assert.match(cmd,/make clean .*&& make -j8 .*&& make install /);
      assert.match(text,/BUILD_RC=0/);
      observed.add(turn);
    }
    if (turn === 338) {
      assert.match(cmd,/make check /);
      assert.match(text,/All 229 tests passed/);
      observed.add(turn);
    }
  }
  assert.equal((await done)[0],0);
  assert.deepEqual([config,compiler],mode === 'vanilla' ? [0,0] : [3,9]);
  if (mode === 'vanilla') {
    assert.deepEqual([...observed],[199,333,337,338]);
    assert.deepEqual(reports,[[333,32],[365,1],[367,1]]);
    assert.equal(logReads.length,7);
    assert.equal(logReads.reduce((a,b) => a+b,0),99531);
  } else assert.deepEqual(reports,[[323,1],[328,1],[331,1],[335,1],[514,1]]);
  console.log({mode,reports,config,compiler});
}
