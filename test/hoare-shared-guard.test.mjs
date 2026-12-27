import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildHoareSharedMutableNote } from '../src/adapters/pi/hoare-shared-guard.mjs';
import { resolveFamilyPolicy } from '../src/config/family-policy.mjs';

describe('Hoare shared-mutable-export representation-exposure guard', () => {
  it('flags shallow-spread mutation of exported default object literal and ignores intentional Map registries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-hoare-'));
    try {
      mkdirSync(join(dir, 'src/config'), { recursive: true });
      mkdirSync(join(dir, 'src/services'), { recursive: true });

      writeFileSync(
        join(dir, 'src/config/defaults.mjs'),
        `export const DEFAULT_POLICY = {
  mode: 'strict',
  tags: ['core'],
};
export const SESSION_CACHE = new Map();
`,
      );

      const leaky = `import { DEFAULT_POLICY } from '../config/defaults.mjs';
export function applyTenantPolicy(tag) {
  const cfg = { ...DEFAULT_POLICY };
  cfg.tags.push(tag);
  return cfg;
}
`;
      writeFileSync(join(dir, 'src/services/policy.mjs'), leaky);

      const hit = buildHoareSharedMutableNote(dir, 'src/services/policy.mjs', leaky);
      assert.ok(hit, 'should flag shallow-spread nested array mutation of DEFAULT_POLICY');
      assert.match(hit.text, /DEFAULT_POLICY/);
      assert.match(hit.text, /structuredClone/);

      // structuredClone silences the guard
      const safe = `import { DEFAULT_POLICY } from '../config/defaults.mjs';
export function applyTenantPolicy(tag) {
  const cfg = structuredClone(DEFAULT_POLICY);
  cfg.tags.push(tag);
  return cfg;
}
`;
      assert.equal(buildHoareSharedMutableNote(dir, 'src/services/policy.mjs', safe), null);

      // Intentional shared Map registry is never flagged
      const mapUse = `import { SESSION_CACHE } from '../config/defaults.mjs';
export function saveSession(id, val) {
  SESSION_CACHE.set(id, val);
}
`;
      assert.equal(buildHoareSharedMutableNote(dir, 'src/services/policy.mjs', mapUse), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('activates via family-policy on DeepSeek and Mistral and stays off on Hy', () => {
    assert.equal(resolveFamilyPolicy('deepseek/deepseek-v4.1-flash-1214').settings.hoare_shared_mutable_guard, true);
    assert.equal(resolveFamilyPolicy('mistralai/mistral-5-nano').settings.hoare_shared_mutable_guard, true);
    assert.equal(resolveFamilyPolicy('tencent/hy4.1-flash').settings.hoare_shared_mutable_guard, undefined);
  });
});
