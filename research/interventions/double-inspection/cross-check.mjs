// Analytical check after scoring. Count selections by optional items present.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = new URL('./trials/shared-errors/result.json',import.meta.url);
const {data,units} = JSON.parse(readFileSync(file));
const choose = {2:[1,2,1],3:[1,3,3,1]};
for (const [task,{single,vote}] of Object.entries(data)) {
  let approvals = 0;
  for (const [r,o] of [[2,2],[2,3],[3,2]]) {
    for (let h=0; h<=o; h++) {
      // Any of r missing requirements and any h optional items.
      const p = h/(2*r*o);
      const conditional = {independent:p,'shared-event':2*p,'shared-omission':h/o,copied:1};
      approvals += units * r * choose[o][h] * p * conditional[task];
    }
  }
  assert.equal(approvals,vote.incompleteApproved);
  assert.equal(vote.incompleteApproved + vote.incompleteDeferred/2,single.incompleteApproved);
  assert.equal(vote.validRejected + vote.validDeferred/2,single.validRejected);
}
