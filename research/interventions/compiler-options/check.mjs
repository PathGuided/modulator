import assert from 'node:assert/strict';
import { complete,compare } from './grade.mjs';
import { calibration,compile } from './project.mjs';

const rows = await compare(await Promise.all(calibration.map(compile)));
console.log(rows.map(x => [x.size,x.route,Object.values(x.arms).map(r=>r.mark)]));
const repeat = '-Iinclude/wide '.repeat(20).trimEnd();
const commands = Array.from({length:30},(_,i) => 'cc '+repeat+' -DX='+i+' -c m'+i+'.c');
const error = 'm4.c:1:2: error: wrong type';
const raw = [...commands,error].join('\n');
const header = '[compacted: 31 lines / '+Buffer.byteLength(raw)+' bytes; exit_code=1; is_error=true]';
const delivery = {route:'compact',visible:header+'\n'+raw.slice(0,7800)};
const ref = [header,'[options 1]','[opt1] = '+repeat,
  ...commands.map(c => c.replace(repeat,'[opt1]')),error].join('\n');
assert.ok(complete(ref,raw,delivery));
for (const broken of [
  ref.replace('-DX=5','-DX=6'),ref.replace('m4.c','m5.c'),ref.replace('wrong type','wrong types'),
  ref.replace('exit_code=1','exit_code=0'),ref.replace('-Iinclude','-Iheaders'),
  ref.replace('[opt1] -DX','[opt2] -DX'),ref+'\n',ref.replace('cc [opt1]','cc '+repeat).repeat(10),
]) assert.ok(!complete(broken,raw,delivery));
assert.deepEqual(rows.map(x=>x.arms.stock.mark),['P','F']);
assert.deepEqual(rows.map(x=>x.arms.edges.mark),['P','P']);
assert.deepEqual(rows.map(x=>x.arms.edges.pair),[1,1]);
assert.deepEqual(rows.map(x=>x.arms.stock.pair),[1,0]);
console.log('Reference accepted, eight mutations rejected. Stock 1/2, edges 2/2.');
