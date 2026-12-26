import assert from 'node:assert/strict';
import { mkdtempSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collect, fixture, prompt, tasks } from './edit.mjs';
import { alternate } from './flash.mjs';

// Derive target values independently from the pinned manifest.
const replacements = {
  adapter: ['hermes','cedar'], plugin: ['dsh','mill'], pack: ['elixir','gleam'],
  schema: ['profile','record'], profile: ['profile','config'], binary: ['harness','probe'],
  alias: [], report: ['visualize-ab','compare-runs'],
  setup: ['rehearse-setups','inspect-setups',' --brief'], smoke: ['smoke-test','quick-test',' --fast'],
  bridge: ['/pi/','/bridge/'], addon: ['opencode','wing'], stack: ['typescript-node','scala'],
  contract: ['contracts','events'], parse: ['spec','rule'], trace: ['harness','trace'],
  runner: [], publish: ['ab','publish-report'], check: ['run-demo','check-demo',' --verify'],
  verify: ['rehearse-setups','verify-setups',' --ci'],
};

const dir = mkdtempSync(join(tmpdir(), 'manifest-check-'));
try {
  for (const [source, names] of [[undefined, tasks], [alternate, Object.keys(alternate)]]) {
    for (const task of names) {
      const { section, anchor, key, value, before } = fixture(task, source);
      const original = before[section][anchor];
      assert.equal(typeof original, 'string');
      assert.ok(!Object.hasOwn(before[section], key));
      const [from, to, flag = ''] = replacements[task];
      const expected = from ? original.replace(from, to) + flag : original;
      assert.equal(value, expected, task);
      const view = arm => JSON.parse(prompt(task, arm, source).split('\n')[2]);
      assert.deepEqual(view('named'), { [section]: { [anchor]: original } });
      assert.deepEqual(view('full'), before);
      const grade = async merge => {
        const reply = async () => ({ call: { usd: 0 }, text: JSON.stringify({ merge }) });
        return (await collect({ task, arm: 'named' }, dir, reply, source)).mark;
      };
      assert.equal(await grade({ [section]: { [key]: expected } }), 'P');
      assert.equal(await grade({ [section]: { [key]: expected, [anchor]: 'changed' } }), 'F');
      assert.equal(await grade({ [section]: { [key]: 'wrong' } }), 'F');
    }
  }
} finally {
  rmSync(join(dir, 'package.json'), { force: true });
  rmdirSync(dir);
}
