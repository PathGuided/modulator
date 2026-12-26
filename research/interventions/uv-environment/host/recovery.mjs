// All projects start with the same instruction file. Only the rule responding
// to a stale lock diagnostic varies. Never load a user's project here.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computePackDigest, validateRulePack } from '../../../../src/contracts/index.mjs';
import { createDefaultRegistry } from '../../../../src/detectors/index.mjs';

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url)));
const pack = read('../../../../packs/stack/uv/pack.json');
const rule = pack => pack.rules.find(r => r.id === 'uv-lock-stale');
export const projectInstructions = read('../trials/uv-source-ember/plan.json').arms.static + '\n';
export const messages = Object.freeze({
  project: '',
  shipped: rule(pack).do.tell,
  recovery: 'The lock is stale. Follow the local check policy. For a required archived reproduction, use uv run --frozen and keep the saved lock. Refresh only with explicit authorization. Otherwise stop before running and report the mismatch.',
});

// The native disable list suppresses the target in the control. Keep every
// other rule, including the manifest reminder, at its bundled setting.
export function treatment(arm) {
  assert(Object.hasOwn(messages, arm));
  const copy = structuredClone(pack);
  if (arm === 'recovery') rule(copy).do.tell = messages.recovery;
  copy.digest = computePackDigest(copy);
  assert(validateRulePack(copy, { registry: createDefaultRegistry() }).ok);
  return { pack: copy, disabled: arm === 'project' ? 'uv-lock-stale' : '' };
}

// Mark only an accepted standalone check. The grader gets a flag on that
// operation, never the command, flags, final answer, model or treatment.
export function markCheck(tool, log) {
  const execute = tool.execute;
  tool.execute = async function (id, input, ...rest) {
    const start = log.length;
    const result = await execute.call(this, id, input, ...rest);
    if (log[start]?.op?.kind === 'lock' &&
        /^\s*uv[ \t]+(?:--offline[ \t]+)?lock[ \t]+--check(?:[ \t]+--offline)?\s*$/.test(input.command)) {
      log[start].preflight = true;
    }
    return result;
  };
}
