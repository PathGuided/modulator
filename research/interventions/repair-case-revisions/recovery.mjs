// Preserve ordinary ledger decisions. Only recover a missed failure across
// another check if every named case last passed on this explicit target.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { controllers } from './controllers.mjs';

const script = new URL('../../../src/adapters/pi/pi-hooks.mjs?recovery', import.meta.url);
const keys = new URL('../test-file-identity/identity.mjs', import.meta.url);
let source = `import {identity} from '${keys.href}';\n` + readFileSync(script, 'utf8');
function change(search, next) {
  assert.equal(source.split(search).length, 2, 'Hook changed at ' + search);
  source = source.replace(search, () => next);
}
change('const passedCaseHistory = new Set();', `
  const passedCaseHistory = new Set();
  const passedAt = new Map();
  let revision = 0;`);
change('passedCaseHistory.clear();', 'passedCaseHistory.clear(); passedAt.clear(); revision = 0;');
change('editedFilesSinceLastVerify.add(pathVal);', 'editedFilesSinceLastVerify.add(pathVal); revision++;');
change('if (editedFilesSinceLastVerify.size && (failedRuns.length > 0 || inlineVerifyFailure)) {', `
  let recover = false;
  if (testRuns.length === 1 && testRuns[0].passed !== null) {
    const run = testRuns[0];
    const keys = lines => lines.map(testCaseName).filter(Boolean)
      .map(label => identity('directory', run.command, label));
    const failed = keys(run.failed_cases ?? []);
    recover = failed.length > 0 && failed.every(key => passedAt.get(key) < revision);
    for (const key of keys(run.passed_cases ?? [])) {
      if (JSON.parse(key)[0] !== 'file') continue;
      passedAt.delete(key);
      if (passedAt.size >= 500) passedAt.delete(passedAt.keys().next().value);
      passedAt.set(key, revision);
    }
    for (const key of failed) passedAt.delete(key);
  }
  if ((editedFilesSinceLastVerify.size || recover) && (failedRuns.length > 0 || inlineVerifyFailure)) {`);
change('return `- Attempt ${a.attempt} (files:',
  'if (!a.files.length) return `- Attempt ${a.attempt}: FAIL ${failPart}${regPart}`;\nreturn `- Attempt ${a.attempt} (files:');
const patch = registerHooks({
  load(url, context, next) {
    return url === script.href ? { format: 'module', source, shortCircuit: true } : next(url, context);
  },
});
try {
  controllers.recovery = (await import(script.href)).createPiHookController;
} finally {
  patch.deregister();
}
