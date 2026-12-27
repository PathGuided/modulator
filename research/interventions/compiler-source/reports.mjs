import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliver } from './adapter.mjs';
import { arms,preserve } from './preserve.mjs';

export const calibration = [['mail',22,18,'middle'],['load',4,8,'early']];

// A fixed, trusted syntax check. Each compiler line records the arguments
// of the following invocation. Only the adverse fixtures alter the stream.
function generate([name,count,paths,kind]) {
  const cwd = mkdtempSync(join(tmpdir(),'source-check-'));
  try {
    assert.match(name,/^[a-z]{3,10}$/);
    writeFileSync(join(cwd,'api.h'),'struct Record { int *field[10]; };\n');
    const middle = Math.floor(count/2);
    const indices = kind === 'early' ? [0] : kind === 'last' ? [count-1] :
      kind === 'pair' ? [middle-1,middle] : [middle];
    const wanted = [],headers = [],chunks = [];
    for (let i=0; i<count; i++) {
      const file = name+i+'.c';
      const fail = indices.includes(i);
      const size = kind === 'pair' ? 2 : 4;
      const body = fail ? Array.from({length:size},(_,j) => '  item->field['+j+'] = input['+(i*size+j)+'];') : [];
      const lines = ['#include "api.h"','void apply'+i+'(struct Record *item,int *input) {',...body,'}'];
      writeFileSync(join(cwd,file),lines.join('\n')+'\n');
      const flags = Array.from({length:paths},(_,j) => '-Iinclude/'+name+'/feature'+j);
      const args = ['-std=c11','-nostdinc','-Werror','-fno-color-diagnostics',
        ...flags,...(kind === 'unique' ? ['-DUNIT='+i] : []),'-fsyntax-only',file];
      const proc = spawnSync('cc',args,{cwd,encoding:'utf8',timeout:30000,
        env:{PATH:'/usr/bin:/bin',LC_ALL:'C',TMPDIR:cwd,HOME:cwd}});
      if (proc.error) throw proc.error;
      assert.equal(proc.status,fail ? 1 : 0);
      assert.equal(proc.stdout,'');
      chunks.push('cc '+args.join(' '));
      const report = proc.stderr.trimEnd().split('\n');
      if (!fail) {
        assert.equal(proc.stderr,'');
        continue;
      }
      for (const [j,statement] of body.entries()) {
        const index = report.findIndex(s => s.startsWith(file+':'+(3+j)+':') && s.includes(': error:'));
        assert.ok(index >= 0);
        assert.equal(report[index+1].split('| ')[1],statement);
        headers.push(report[index]);
        const original = report[index+1];
        if (kind === 'wrong-row') report[index+1] = original.replace(String(j+3)+' |','98 |');
        else if (kind === 'interleave') report[index+1] = 'Building unrelated unit '+j;
        else if (kind === 'collision') report[index+1] = original.replace('item->','peer->');
        else if (kind === 'caret') {
          report[index+1] = original.replace('item->','other->');
          report[index+2] = 'worker paused';
        }
        else wanted.push(original);
      }
      chunks.push(...report);
    }
    return { raw:chunks.join('\n')+'\n',wanted,headers };
  } finally { rmSync(cwd,{recursive:true,force:true}); }
}

// Decode the preview independently. Every previously visible byte,
// including output names and original locations, must be reconstructible.
export function decode(text) {
  const seen = new Map(), kept = [], inserted = [];
  for (const line of text.split('\n')) {
    const leader = /^\[flags (\d+)\] (.+)$/.exec(line);
    const follow = /^\[same flags (\d+)\] (.+)$/.exec(line);
    const source = /^\[source L(\d+)\] (.+)$/.exec(line);
    if (leader) {
      const split = leader[2].search(/ (?:-c|-fsyntax-only) /);
      assert.ok(split > 0 && !seen.has(leader[1]));
      seen.set(leader[1],leader[2].slice(0,split));
      kept.push(leader[2]);
    } else if (follow) {
      assert.ok(seen.has(follow[1]));
      kept.push(seen.get(follow[1])+' '+follow[2]);
    } else if (source) {
      inserted.push({ row:source[2], line:Number(source[1]), previous:kept.at(-1) });
    } else kept.push(line);
  }
  return { stock:kept.join('\n'),inserted };
}

export function grade(text,{ raw,wanted,headers },stock) {
  const { inserted,stock:reconstructed } = decode(text);
  assert.equal(reconstructed,stock.visible);
  if (stock.route !== 'compact') assert.equal(text,stock.visible);
  else assert.ok(Buffer.byteLength(text) <= 8192 && text.split('\n').length <= 120);
  const kept = headers.filter(s => text.includes(s)).length;
  assert.equal(kept,headers.filter(s => stock.visible.includes(s)).length);
  const intact = wanted.filter(s => text.includes(s)).length;
  const wrong = inserted.filter(({ row,line,previous }) => !wanted.includes(row) ||
    raw.split('\n')[line-1] !== row || !previous.startsWith('[L'+(line-1)+'] ')).length;
  return { mark:!wrong && intact === wanted.length && kept === headers.length ? 'P' : 'F',
    intact,wrong,kept,bytes:stock.route === 'stored' ? null : Buffer.byteLength(text) };
}

export async function trial(spec) {
  const data = generate(spec);
  const stock = await deliver(data.raw,true);
  const outputs = {};
  for (const arm of arms) outputs[arm] = grade(preserve(data.raw,stock,arm),data,stock);
  return { route:stock.route,size:Buffer.byteLength(data.raw),wanted:data.wanted.length,outputs };
}
