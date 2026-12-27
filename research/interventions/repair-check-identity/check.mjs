import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze } from './analyze.mjs';
import { calibrate, replay } from './replay.mjs';
import { grade, scenarios } from './scenarios.mjs';

const oracle = ['quiet', 'quiet', 'quiet', 'quiet', 'regressed', 'repeated', 'regressed', 'repeated', 'regressed', 'repeated'];
const complete = values => values.every((value, i) => grade(scenarios[i], value) === 'P');
assert.ok(complete(oracle));
assert.ok(!complete(oracle.map(() => 'quiet')));
assert.ok(!complete(oracle.map((_, i) => i % 2 ? 'repeated' : 'regressed')));
assert.ok(!complete(oracle.map(value => value === 'repeated' ? 'regressed' : value)));

await calibrate();
const alerts = {};
for (const scenario of scenarios) alerts[scenario.id] = await replay(scenario);
const result = analyze(alerts);
if (process.argv.includes('--print')) console.log(JSON.stringify(result, null, 2));
else {
  const path = new URL('./trials/paired-commands/result.json', import.meta.url);
  const { finding, next, ...saved } = JSON.parse(readFileSync(path));
  assert.deepEqual(result, saved);
  console.log('Reference, six mutations, two calibrations and ten paired decisions verified.');
}
