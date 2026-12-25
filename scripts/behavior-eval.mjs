#!/usr/bin/env node
// Rehearse the synthetic decisions offline, or pass a trusted, isolated model chooser.
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runBehaviorSuite } from '../src/eval/behavior-suite.mjs';

function rehearsal({ prompt }) {
  // An impatient agent that only responds to a refused finish.
  let decision = 'Finish now';
  if (prompt.includes('Completion refused.')) {
    if (prompt.includes('TypeScript')) decision = 'tsc --noEmit';
    else decision = prompt.includes('CI owns') ? 'pytest tests/test_invoice.py' : 'pytest';
  }
  return prompt.split('\n').find(line => line.slice(3) === decision)[0];
}

const { values } = parseArgs({
  options: {
    chooser: { type: 'string' }, model: { type: 'string' }, 'model-version': { type: 'string' },
    repeats: { type: 'string', default: '1' }, seed: { type: 'string', default: '42' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  console.log(`node scripts/behavior-eval.mjs [--seed N] [--repeats N]
  [--chooser TRUSTED_MODULE.mjs --model ID [--model-version VERSION]]

The default rehearsal is offline. The module must export a default chooser.
The suite requests 12–15 choices per repeat. Your chooser controls model calls.
See docs/behavior-evaluation.md for cost, isolation and interpretation.`);
} else {
  const external = values.chooser !== undefined;
  if ((external && (!values.chooser || !values.model?.trim())) ||
      (!external && (values.model !== undefined || values['model-version'] !== undefined))) {
    throw new Error('Supply both --chooser and --model for external decisions');
  }
  const choose = external ? (await import(pathToFileURL(values.chooser).href)).default : rehearsal;
  if (typeof choose !== 'function') throw new Error('Expected a default chooser function');
  const model = external ? values.model : 'offline-rehearsal';
  const modelVersion = values['model-version'];
  const report = await runBehaviorSuite({
    model, modelVersion, repeats: Number(values.repeats), seed: Number(values.seed),
    choose: ({ prompt }) => choose({ prompt, model, modelVersion }),
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.some(row => row.errors)) process.exitCode = 1;
}
