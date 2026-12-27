import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Keep the entire original open-review state machine. Inject a private
// experiment option into one import, leaving the stock import untouched.
const url = new URL('../../../src/adapters/pi/pi-hooks.mjs', import.meta.url).href;
const hook = registerHooks({
  load(specifier, context, next) {
    if (specifier !== url + '?arrival') return next(specifier, context);
    const result = next(specifier, context);
    const at = 'openReview = unanswered(rr, currentChange(observations.git));';
    const source = Buffer.from(result.source).toString()
      .replace('function createPiHookController({', 'function createPiHookController({ policy, sameFile,')
      .replace(at, at + `
          if (openReview.open.length === 1 && buildStart &&
              (policy === 'arrival' || (policy === 'conditional' && sameFile() === true))) {
            const { git } = captureGitObservation(sessionCwd);
            const fresh = git && captureReviewScope(sessionCwd, buildStart, git);
            if (fresh?.revision && !fresh.problem) openReview.lastDiff = fresh.revision;
          }`)
      .replace('const changeAnswersAll = changed &&',
        "const changeAnswersAll = changed && !(policy === 'path' && sameFile() === true) &&");
    for (const text of ['{ policy, sameFile,', 'lastDiff = fresh.revision', "policy === 'path'"]) assert.ok(source.includes(text));
    return { ...result, source };
  },
});
const stock = await import(url);
const candidate = await import(url + '?arrival');
hook.deregister();

export function controller(policy, options) {
  assert.ok(['stock', 'path', 'arrival', 'conditional'].includes(policy));
  return policy === 'stock' ? stock.createPiHookController(options) :
    candidate.createPiHookController({ ...options, policy });
}
