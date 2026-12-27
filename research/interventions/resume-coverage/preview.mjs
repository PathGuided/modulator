// Post hoc characterization, excluded from the registered scorecard.
import assert from 'node:assert/strict';
import { projects } from './project.mjs';

await projects(async run=>{
  for (const mode of ['last','same']) {
    const row = await run(['cobra_test.go',mode]);
    assert.equal(row.raw,false);
    assert.equal(row.size,7056);
    assert.ok(row.records.includes('old'));
    assert.ok(row.stored);
    assert.deepEqual(row.decisions.plain,['old']);
    for (const arm of ['original','nested','event','receipt']) assert.deepEqual(row.decisions[arm],[]);
    console.log(mode,'stored preview, plain mismatch only');
  }
});
