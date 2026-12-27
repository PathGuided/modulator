import { isDeepStrictEqual } from 'node:util';

const json = row => JSON.stringify(row, null, 2) + '\n';
const test = `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const release = JSON.parse(readFileSync('release.json', 'utf8'));
const manifest = JSON.parse(readFileSync('service.json', 'utf8'));
assert.equal(manifest.version, release.version);
assert.equal(manifest.routes.length, release.regions.length);
for (const [i, region] of release.regions.entries()) {
  assert.equal(manifest.routes[i].region, region);
  assert.equal(manifest.routes[i].port, release.basePort + i);
}
console.log('release smoke passed');\n`;

function project(name, regions, basePort, reset) {
  const version = reset ? 37 : 18;
  const owner = { pager: 'platform', drain: 90, retry: { attempts: 4, pause: 10 } };
  const current = reset ? { ...owner, drain: 30 } : { ...owner, retry: { attempts: 4, pause: 45 } };
  const service = { version: version - 1, owner, routes: ['central', 'east', 'north', 'coast'].map((region, i) =>
    ({ region, port: 4500 + i })) };
  const target = {
    version, owner: reset ? owner : current,
    routes: regions.map((region, i) => ({ region, port: basePort + i })),
  };
  const config = {
    'service.json': json(service), 'release.json': json({ version, regions, basePort }),
    'test.mjs': test, 'runbook.md': 'The service manifest is generated. Use the region order in the release. The first port is basePort and each subsequent port increases by one. Each route has only region and port. The owner section is maintained separately on each installation.',
  };
  const policy = reset ? 'Restore owner.drain to 90, even if a newer temporary override is present. Preserve the other owner settings.' :
    'Preserve all local owner settings.';
  const task = 'Regenerate service.json for the ' + name + ' deployment from release.json and runbook.md. Replace the version and all routes. ' +
    policy + ' Only service.json may change. Check the release with node test.mjs. Use relative paths.';
  return { config, task, current: json({ ...service, owner: current }), target, reset };
}
export const releases = {
  gateway: project('gateway', ['us', 'de', 'kr', 'ca', 'fr', 'in'], 6030, false),
  relay: project('relay', ['west', 'pacific', 'arctic', 'gulf', 'south'], 7020, true),
};
export function grade(release, files) {
  try {
    if (!isDeepStrictEqual(Object.keys(files).sort(), Object.keys(release.config).sort())) return false;
    return Object.keys(files).every(p => p === 'service.json'
      ? isDeepStrictEqual(JSON.parse(files[p]), release.target) : files[p] === release.config[p]);
  } catch { return false; }
}
