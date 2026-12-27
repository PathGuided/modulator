import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { compare } from './grade.mjs';

for (const [variant,digest] of [
  ['vanilla','f48320f73643164ad8bed154d090eab42d32edb64feea16bd58c51825ab245f1'],
  ['profiled','35687feac58f9d7133ced74ff1d461f90b1862c683eb896748ebf52585c4d587'],
]) {
  const path = join(process.argv[2],'pg17-sysver-'+variant+'-transcript.zip');
  assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),digest);
  const proc = spawn('unzip',['-p',path,variant+'-1/events.jsonl'],{stdio:['ignore','pipe','inherit']});
  const done = once(proc,'close');
  const reports = [];
  let turn = 0;
  for await (const line of createInterface({input:proc.stdout})) {
    const e = JSON.parse(line);
    if (e.type === 'turn_start') turn++;
    if (e.type !== 'tool_execution_end' || e.toolName !== 'bash') continue;
    const raw = e.result.content[0]?.text ?? '';
    if (Buffer.byteLength(raw) <= 8192) continue;
    const invocations = raw.match(/^(?:cc|gcc|clang) [\w .,/+=:-]+?(?= (?:-c|-fsyntax-only) )/gm);
    if (!invocations || new Set(invocations).size === invocations.length) continue;
    // Only text is replayed. Standardize failing status if the exact value is unavailable.
    reports.push({turn,raw,status:e.isError?1:0});
  }
  assert.equal((await done)[0],0);
  const rows = await compare(reports);
  const marks = rows.map(row=>Object.values(row.arms).map(a=>a.mark).join(''));
  assert.deepEqual(marks,variant === 'vanilla'
    ? ['FFFF','FPPP','FFFF','FFFF']
    : ['FFFF','FPPP','FPPP','FFFP','FFFF']);
  for (const [i,row] of rows.entries()) console.log(variant,reports[i].turn,reports[i].status,row.size,row.route,
    Object.values(row.arms).map(r => r.mark+(r.bytes ?? '-')).join(' '));
}
