import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Instrument only private imports in this process. The controller's refusal
// counter and per-session sets stay private, exactly as in the normal host.
const hooks = new URL('../../../src/adapters/pi/pi-hooks.mjs', import.meta.url).href;
const engine = new URL('../../../src/core/engine.mjs', import.meta.url).href;
const conflicts = new URL('./conflicts.mjs', engine).href;

function replace(source, old, value) {
  assert.equal(source.split(old).length, 2, 'Unexpected host insertion point: ' + old);
  return source.replace(old, () => value);
}

function moveCheck(source, arm) {
  const start = source.indexOf("    if (\n      process.env.PI_MODULATOR_ROTHERMEL_VERIFY", source.indexOf('const attemptEvent ='));
  const end = source.indexOf('    if (deliveryCtx.reviewOutcome)', start);
  assert.ok(start > 0 && end > start);
  const gate = source.slice(start, end);
  const sample = '    let rothermelReason;\n' +
    replace(gate.slice(0, gate.indexOf('      if (rothermelReason)')), 'const rothermelReason =', 'rothermelReason =') + '    }\n';
  const refuse = gate.slice(gate.indexOf('      if (rothermelReason)'), gate.lastIndexOf('    }\n'));
  const before = '    const attemptEvent = recordAndValidateEvent({';
  if (arm === 'early') {
    return replace(replace(source, gate, ''), before, sample + replace(refuse, ', decision, outcomes', '') + before);
  }
  const fact = '    if (rothermelReason) observations.facts.rothermel_pending = true;\n';
  return replace(replace(source, gate, refuse), before, sample + fact + before);
}

export async function host(arm) {
  assert.ok(['stock', 'early', 'late', 'reserve'].includes(arm));
  const tag = arm === 'stock' ? '' : '?' + arm;
  const hook = registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!tag) return result;
      const asText = () => Buffer.from(result.source).toString();
      if (url === hooks + tag) return { ...result, source: moveCheck(asText(), arm) };
      if (arm === 'reserve' && url === engine + tag) {
        return { ...result, source: replace(asText(), "'./conflicts.mjs'", "'./conflicts.mjs?reserve'") };
      }
      if (arm === 'reserve' && url === conflicts + tag) {
        const at = '    reviewSelected = true;';
        return { ...result, source: replace(asText(), at, `
    if (event.observations?.facts?.rothermel_pending) {
      results.push({ candidate: cand, status: 'suppressed', suppression_reason: 'conflict_refusal_precedence' });
      continue;
    }
` + at) };
      }
      return result;
    },
  });
  try {
    const { createPiHookController } = await import(hooks + tag);
    const { createEngine } = await import(engine + tag);
    return { createPiHookController, createEngine };
  } finally {
    hook.deregister();
  }
}
