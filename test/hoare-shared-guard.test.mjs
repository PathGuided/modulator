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

      // Fresh local object created inside a factory function is NOT a module-level shared export
      writeFileSync(
        join(dir, 'src/config/state.mjs'),
        `export function openState(directory) {
  const merged = { directory, sources: {} };
  return { state: merged };
}
`,
      );
      const localFactoryUse = `import { openState } from '../config/state.mjs';
export function recordCursor(dir, cursor) {
  const ctx = openState(dir);
  ctx.state.sources[cursor.key] = cursor;
  return ctx;
}
`;
      writeFileSync(join(dir, 'src/services/collector.mjs'), localFactoryUse);
      assert.equal(
        buildHoareSharedMutableNote(dir, 'src/services/collector.mjs', localFactoryUse),
        null,
        'must not flag fresh local objects created inside factory functions as module-level shared defaults',
      );

      // Dispatch/lookup tables referenced inside an adapter function without returning the table itself must NOT be flagged,
      // while a real shallow-returning factory (`return { ...DEFAULT_DRAFT }`) MUST still be caught.
      writeFileSync(
        join(dir, 'src/config/adapters.mjs'),
        `const KINDS = {
  alpha: (v) => ({ record: { value: v } }),
};
const DEFAULT_DRAFT = {
  tags: ['base'],
};
export function adapt(kind, value) {
  const fn = KINDS[kind];
  return fn(value);
}
export function createDraft() {
  return { ...DEFAULT_DRAFT };
}
`,
      );
      const dispatchUse = `import { adapt } from '../config/adapters.mjs';
export function run(kind, v) {
  const out = adapt(kind, v);
  out.record.transition_id = 't1';
  return out;
}
`;
      writeFileSync(join(dir, 'src/services/run.mjs'), dispatchUse);
      assert.equal(
        buildHoareSharedMutableNote(dir, 'src/services/run.mjs', dispatchUse),
        null,
        'must not flag dispatch table lookup that does not return the table constant',
      );

      const shallowFactoryUse = `import { createDraft } from '../config/adapters.mjs';
export function addTag(tag) {
  const draft = createDraft();
  draft.tags.push(tag);
  return draft;
}
`;
      writeFileSync(join(dir, 'src/services/draft.mjs'), shallowFactoryUse);
      const factoryHit = buildHoareSharedMutableNote(dir, 'src/services/draft.mjs', shallowFactoryUse);
      assert.ok(factoryHit, 'must still flag real shallow-returning factory exposing DEFAULT_DRAFT');
      assert.match(factoryHit.text, /DEFAULT_DRAFT/);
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
