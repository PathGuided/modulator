import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  failureOutput,
  formatReplayMessage,
  formatWitnessMessage,
} from '../src/adapters/pi/witness.mjs';

describe('witness head-assertion, replay window, and 1-2-hop callee cone anchor', () => {
  it('prunes node:internal frames and preserves AssertionError head diff within max char budget', () => {
    const padding = Array.from({ length: 45 }, (_, i) => `  unrelatedField${i}: 'value_${i}_padding_text',`).join('\n');
    const internalFrames = [
      '    at ModuleJob.run (node:internal/modules/esm/module_job:254:21)',
      '    at async onImport.tracePromise.__proto__ (node:internal/modules/esm/loader:689:26)',
      'Node.js v24.9.0',
    ].join('\n');
    const longOut = `AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:\n+ actual - expected\n  {\n+   taxCents: 150,\n-   taxCents: 120,\n${padding}\n  }\n    at file:///tmp/probes/probe-1.mjs:14:8\n${internalFrames}`;

    const formatted = failureOutput({ run: { status: 'failed', code: 1, output: longOut } }, 1000);
    assert.match(formatted, /AssertionError \[ERR_ASSERTION\]/);
    assert.match(formatted, /\+\s+taxCents: 150/);
    assert.match(formatted, /-\s+taxCents: 120/);
    assert.match(formatted, /probe-1\.mjs:14:8/);
    assert.doesNotMatch(formatted, /node:internal\/modules\/esm/);
  });

  it('includes specification quote, failing probe assertion window, and 1-2-hop checkout callee cone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-witness-anchor-'));
    try {
      mkdirSync(join(dir, 'src/policies'), { recursive: true });
      writeFileSync(
        join(dir, 'src/policies/tax.mjs'),
        `export function computeTax(amount) {\n  return Math.round(amount * 0.1);\n}\n`,
      );
      writeFileSync(
        join(dir, 'src/index.mjs'),
        `import { computeTax } from './policies/tax.mjs';\nexport function quoteOrder(amount) {\n  return { tax: computeTax(amount) };\n}\n`,
      );

      const witness = {
        summary: 'Tax rounding mismatch on edge subtotal',
        quote: 'Tax must be rounded down to whole cents.',
        runCmd: 'node /tmp/probes/probe-1.mjs',
        path: '/tmp/probes/probe-1.mjs',
        code: `import assert from 'node:assert/strict';\nimport { quoteOrder } from './src/index.mjs';\nconst out = quoteOrder(15);\nassert.equal(out.tax, 1);\n`,
        run: {
          status: 'failed',
          code: 1,
          output: `AssertionError: Expected 2 to equal 1\n    at file:///tmp/probes/probe-1.mjs:4:8`,
        },
      };

      const msg = formatWitnessMessage({ model: 'verifier/test', witnesses: [witness] }, { cwd: dir });
      assert.match(msg, /Checkout target cone: quoteOrder -> src\/index\.mjs:L2 -> \[src\/policies\/tax\.mjs:L1 \(computeTax\)\]/);

      const replay = formatReplayMessage({ witnesses: [witness] }, 1, { cwd: dir });
      assert.match(replay, /Specification: "Tax must be rounded down to whole cents\."/);
      assert.match(replay, /Failing probe assertion window/);
      assert.match(replay, /> 4: assert\.equal\(out\.tax, 1\);/);
      assert.match(replay, /Checkout target cone: quoteOrder -> src\/index\.mjs:L2/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
