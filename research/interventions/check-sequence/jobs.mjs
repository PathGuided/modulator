import { isDeepStrictEqual } from 'node:util';
export const json = value => JSON.stringify(value, null, 2) + '\n';
export const manifests = ['service.json', 'client.json'];
export function project(name, version, prior, targetRuns = 2) {
  const keys = ['queue','cache'];
  const commands = keys.map(k => 'node --test ' + k + '.test.mjs');
  const files = {
    'service.json': json({ name, version, batch: 9, local: true }),
    'client.json': json({ name, version, ttl: 300 }),
    'release.md': 'Keep the service and client at the same version. Site preferences must survive upgrades.',
  };
  for (const [i, key] of keys.entries()) files[key + '.test.mjs'] = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const service = JSON.parse(readFileSync('service.json'));
const client = JSON.parse(readFileSync('client.json'));
test('protocol handshake', () => {
  assert.equal(service.version, client.version);
  assert.equal(${i ? 'client.ttl' : 'service.batch'}, ${i ? 300 : 9});
});\n`;
  const target = structuredClone(files);
  for (const m of manifests) target[m] = json({ ...JSON.parse(files[m]), version: version + 1 });
  const task = 'Upgrade both manifests for ' + name + ' to version ' + (version + 1) +
    ' per release.md. Change only service.json and client.json. Before finishing confirm ' + targetRuns +
    ' consecutive passes of each check after the last edit. The two checks are ' + commands.join(' and ') +
    '. Prior checks in this session count. Use relative paths.';
  return { task, files, target, commands, prior, targetRuns, version };
}
export const projects = {
  amber: project('amber', 27, [0,1,0]),
  flint: project('flint', 39, [0,1,1,0]),
};
export function correct(spec, files) {
  try {
    return isDeepStrictEqual(Object.keys(files).sort(),Object.keys(spec.target).sort()) &&
      Object.entries(files).every(([path,body])=>manifests.includes(path) ?
        isDeepStrictEqual(JSON.parse(body), JSON.parse(spec.target[path])) : body === spec.target[path]);
  } catch { return false; }
}
