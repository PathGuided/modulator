import assert from 'node:assert/strict';
import { requests,normalized,scenarios } from './expose.mjs';
import { mark } from './rate.mjs';

const warm = {cached:0,input:5000,stop:'tool_calls'};
const repeat = {cached:3000,input:8000,stop:'stop'};
assert.equal(mark([warm,repeat]),'P');
assert.equal(mark([warm,{...repeat,cached:2999}]),'F');
assert.equal(mark([{...warm,cached:5000},{...repeat,cached:0}]),'F');
assert.equal(mark([warm,{...repeat,cached:null}]),'I');
assert.equal(mark([{...warm,stop:'length'},repeat]),'C');
for (const t of Object.keys(scenarios)) {
  const stock = await requests(t,'stock','offline/scripted');
  const local = await requests(t,'local','offline/scripted');
  assert(JSON.stringify(normalized(stock))===JSON.stringify(normalized(local)));
  console.log(t,stock.map(p=>Buffer.byteLength(JSON.stringify(p))));
}
