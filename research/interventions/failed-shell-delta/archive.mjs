import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { names } from './detect.mjs';
import { replay } from './replay.mjs';

// Use only the text in published patch hunks. The archive did not
// preserve intermediate trees. Model the reviewed write order explicitly.
const patch = readFileSync(new URL('../../../examples/pg17-sysver/artifacts/vanilla.patch',import.meta.url),'utf8');
const field = 'src/include/nodes/execnodes.h';
const header = 'src/include/executor/nodeModifyTable.h';
const ruleutils = 'src/backend/utils/adt/ruleutils.c';
const reviewed = {
  79: [['src/backend/catalog/heap.c','src/include/catalog/heap.h'], []],
  184: [[field,header,'src/backend/executor/nodeModifyTable.c'], [field,header]],
  259: [[ruleutils,'src/bin/psql/describe.c'], [ruleutils]],
};
function fragments(file) {
  const part = patch.split('diff --git a/' + file + ' b/' + file + '\n')[1].split('diff --git ')[0];
  const lines = part.slice(part.indexOf('@@ ')).split('\n');
  if (file === header) {
    const additions = lines.filter(l => l.startsWith('+'));
    assert.equal(additions.length,6);
    assert.deepEqual(additions.slice(0,3), additions.slice(3));
    assert.match(additions[0],/ExecStampSystemTime/);
    lines.splice(lines.indexOf(additions[0]),3);
  }
  const text = sign => lines.filter(l => l.startsWith(' ') || l.startsWith(sign)).map(l => l.slice(1)).join('\n');
  return { before: text('-'), after: text('+') };
}
function reconstruct(turn,command,completed) {
  const [inventory, expected] = reviewed[turn];
  assert.equal(completed,expected.length);
  const initial = Object.fromEntries(inventory.map(file => [file,fragments(file).before]));
  const row = replay(initial,command,() => {},path => {
    for (const file of expected) writeFileSync(path(file),fragments(file).after);
  });
  assert.deepEqual(row.expected,expected);
  assert.deepEqual(row.reports.content,expected);
  console.log({ turn, candidates: names(command).length, changed: row.reports.content });
}

// Read the published commands as data only. Review line order only in the
// three identified straight-line scripts, not arbitrary Python programs.
const path = process.argv[2];
assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),
  'f48320f73643164ad8bed154d090eab42d32edb64feea16bd58c51825ab245f1');
const proc = spawn('unzip', ['-p', path, 'vanilla-1/events.jsonl'], { stdio: ['ignore','pipe','inherit'] });
const finish = once(proc, 'close');
const calls = new Map();
let turn = 0, writes = 0, failed = 0, multiple = 0;
const cases = [];
const repeated = [];
for await (const line of createInterface({ input: proc.stdout })) {
  const e = JSON.parse(line);
  if (e.type === 'turn_start') turn++;
  if (e.toolName !== 'bash') continue;
  if (e.type === 'tool_execution_start') calls.set(e.toolCallId, e.args.command);
  if (e.type !== 'tool_execution_end') continue;
  const command = calls.get(e.toolCallId);
  calls.delete(e.toolCallId);
  const output = e.result.content[0].text;
  if (turn === 197) assert.match(output, /duplicate member 'ri_SysVerState'/);
  if (turn === 198) assert.match(output, /514:[^\n]*ri_SysVerState[\s\S]*517:[^\n]*ri_SysVerState/);
  if (turn === 199) assert.match(command, /replace\(dup,one,1\)/);
  if (turn === 260) {
    assert.match(command,/describe\.c/);
    assert.doesNotMatch(command,/ruleutils\.c/);
  }
  const count = command.split('.write_text(').length - 1;
  if (!count) continue;
  writes++;
  if (turn === 184 || turn === 185) {
    repeated.push(command.slice(command.indexOf("p=Path('src/include/nodes/execnodes.h')"),
      command.indexOf("p=Path('src/backend/executor/nodeModifyTable.c')")).split('\n')
      .filter(l => l && !/^(#|print|PY|python|from pathlib)/.test(l)));
  }
  if (e.isError) failed++;
  if (count < 2) continue;
  multiple++;
  if (!e.isError) continue;
  const at = Number(output.match(/File "<stdin>", line (\d+)/)?.[1]);
  assert.match(output, /AssertionError/);
  const lines = command.split('\n');
  const start = lines.findLastIndex(s => s.includes("python3 - <<'PY'"));
  assert.ok(start >= 0);
  assert.match(lines[start + at], /assert /);
  const completed = lines.slice(1,start + at).filter(line => line.includes('p.write_text(')).length;
  if (turn === 259) assert.match(output, /ruleutils patched/);
  reconstruct(turn,command,completed);
  cases.push([turn,at,completed]);
}
assert.equal((await finish)[0], 0);
assert.deepEqual([writes,failed,multiple], [64,9,13]);
assert.deepEqual(cases, [[79,98,0],[184,499,2],[259,27,1]]);
assert.ok(repeated[0].length > 10);
assert.deepEqual(repeated[0], repeated[1]);
console.log({ writes, failed, multiple, cases });
