import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeLifecycleAndProvenance } from '../src/adapters/pi/lifecycle-and-provenance-audit.mjs';

test('concrete-only provisioning is flagged when a helper collects child handlers', () => {
  function findings(collection) {
    const added = `
      for _, raw := range ${collection} {
        switch h := raw.(type) {
        case *Guard:
          h.Provision(ctx)
        }
      }`;
    return analyzeLifecycleAndProvenance({
      prodFiles: [{ path: 'server.go', added }],
      testFiles: [],
    }).findings.map(f => f.trigger);
  }
  assert.deepEqual(findings('collectHandlers(routes)'), ['lifecycle_consumer_vs_synthetic_double']);
  assert.deepEqual(findings('collectHandlersMetadata(routes)'), []);
  assert.deepEqual(findings('collectRoutes(routes)'), []);
});
