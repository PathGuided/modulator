// Rebuild the frozen inputs against the revision named in the trial plan.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { projects } from '../agents-guidance/read-delivery/projects.mjs';
import { computePackDigest } from '../../../src/contracts/index.mjs';

const read = path => readFileSync(new URL(path, import.meta.url),'utf8');
const { reads } = JSON.parse(read('../agents-guidance/trials/pi-read-delivery/delivery.json'));
const packs = reads.map(({ruleId,pack,path,packDigest,fileDigest,otherReminders}) => {
  const definition = JSON.parse(read('../../../packs/stack/'+pack+'/pack.json'));
  assert.equal(computePackDigest(definition),packDigest);
  const file = projects[ruleId].files[path];
  assert.equal(createHash('sha256').update(file).digest('hex'),fileDigest);
  const template = definition.rules.find(rule => rule.id === ruleId).do.tell;
  assert.equal(otherReminders,Number(ruleId === 'next-boundary'));
  return {ruleId,file,template};
});
assert.equal(packs.length,20);
const docs = ['tooling-guidance','stack-signals'].map(name => ({
  name, file:read('../../../docs/'+name+'.md').split('\n').slice(0,3).join('\n'),
}));
console.log(JSON.stringify({packs,docs},null,2));
