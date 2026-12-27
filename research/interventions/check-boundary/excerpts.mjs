import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { extractTestRunObservation } from '../../../src/adapters/pi/observations.mjs';
import { testCaseName } from '../../../src/shell-command.mjs';

const path = new URL('../../../src/harness/compaction.mjs',import.meta.url);
const source = execFileSync('git',['show','90703f061e6a1ddcc50b02e954559bd0178442c5:src/harness/compaction.mjs'],
  {cwd:fileURLToPath(new URL('../../../',import.meta.url)), encoding:'utf8'});
assert.equal(createHash('sha256').update(source).digest('hex'),'b36a7c9ed911080f4250f8c2e7af3564f04d772746a315077d2a9b04b2743deb');
const seam = '${describeResult(result)}';
assert.equal(source.split(seam).length,2);
const patched = source.replace(seam,'${describeResult(result)}${excerpt(block,result)}')
  .replace(/from '(\.\.[^']+)'/g,(_,rel)=>"from '"+new URL(rel,path).href+"'") +
  '\nlet excerpt; export function set(fn) { excerpt = fn; }';
const api = await import('data:text/javascript;base64,'+Buffer.from(patched).toString('base64'));
export const arms = ['stock','prefix','marker','named'];

function excerpt(arm,call,result) {
  const exitCode = result?.details?.exitCode;
  const text = result?.content?.[0]?.text?.trim();
  const command = call.arguments?.command;
  if (arm==='stock' || call.name!=='bash' || !result?.isError || !(exitCode>0) ||
      !text || text.length<=500 || !command || command.length>400) return '';
  let value;
  if (arm==='prefix') value = text.slice(0,120);
  if (arm==='marker') value = text.split('\n').find(s=>/^\s*(?:not ok \d+|✖ |FAIL )/.test(s));
  if (arm==='named') {
    const run = extractTestRunObservation({command, isError:true, exitCode, outputText:text});
    value = run?.failed_cases?.map(testCaseName).find(name=>name &&
      !/\.(?:[cm]?[jt]sx?|py|exs?|go|rs)$/.test(name));
  }
  if (!value) return '';
  const short = value.replace(/[\x00-\x1f\x7f]/g,' ').trim();
  for (let n=Math.min(short.length,120);n>0;n--) {
    const piece = '\n[prior output] '+JSON.stringify(short.slice(0,n).toWellFormed());
    if (piece.length<=120) return piece;
  }
  return '';
}

export function record(trace, arm) {
  const {before,after,options} = trace;
  api.set((...args)=>excerpt(arm,...args));
  const output = api.compact(before[1],options).messages;
  assert.deepEqual(output.slice(2),after[1].slice(2));
  const lines = output[1].content.map(b=>b.text);
  if (arm==='stock') assert.deepEqual(lines,after[1][1].content.map(b=>b.text));
  return lines;
}
