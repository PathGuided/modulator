import assert from 'node:assert/strict';
import { arms, sample } from './probe.mjs';
import { workspace } from './replay.mjs';

const run = await workspace(async ({ cwd, base, apply }) => {
  const batch = [await apply('cat src/cart.js')];
  function measure() {
    const samples = Object.fromEntries(arms.map(arm => [arm, []]));
    for (let shift = -1; shift < 20; shift++) {
      for (const arm of [...arms.slice(shift % arms.length), ...arms.slice(0, shift % arms.length)]) {
        const start = performance.now();
        const value = sample(arm, cwd, base, batch);
        const ms = performance.now() - start;
        assert.notEqual(value, null);
        if (shift >= 0) samples[arm].push(ms);
      }
    }
    return Object.fromEntries(arms.map(arm => {
      const s = samples[arm].sort((a, b) => a - b);
      assert.equal(s.length, 20);
      return [arm, { medianMs: +((s[9] + s[10]) / 2).toFixed(5), p95Ms: +s[18].toFixed(5) }];
    }));
  }
  const clean = measure();
  await apply('cp fixtures/next.js src/price.js && cp fixtures/next.js src/extra.js');
  return { clean, dirty: measure() };
}, { modules: 1024 });
console.log(JSON.stringify({ platform: process.platform, arch: process.arch, node: process.version, ...run }, null, 2));
