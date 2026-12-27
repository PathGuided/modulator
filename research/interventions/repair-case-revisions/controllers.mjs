// Only the in-memory Pi module tagged for each arm is modified. Assert all
// insertion points so a changed hook cannot silently become another control.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const hooks = new URL('../../../src/adapters/pi/pi-hooks.mjs', import.meta.url);
const keys = new URL('../test-file-identity/identity.mjs', import.meta.url);
const original = readFileSync(hooks, 'utf8');

async function variant(arm, scope, revision) {
  let source = `import {identity} from '${keys.href}';\n` + original;
  function change(search, next) {
    assert.equal(source.split(search).length, 2, 'Hook changed at ' + search);
    source = source.replace(search, () => next);
  }

  if (scope) {
    change('passedCaseHistory.has(label)', "passedCaseHistory.has(identity('directory', failedRuns[0].command, label))");
    change('const key = testCaseName(c);', `
      const label = testCaseName(c);
      const key = label && identity('directory', tr.command, label);`);
    change('JSON.stringify(labels)', "JSON.stringify(labels.map(label => identity('directory', failedRuns[0].command, label)))");
  }

  if (revision) {
    change('const passedCaseHistory = new Set();', `
      const passedCaseHistory = new Set();
      const checkedAt = new Map();
      let revision = 0;`);
    change('passedCaseHistory.clear();', 'passedCaseHistory.clear(); checkedAt.clear(); revision = 0;');
    change('editedFilesSinceLastVerify.add(pathVal);', 'editedFilesSinceLastVerify.add(pathVal); revision++;');
    // A named case consumes its own revision. A repeated failure may
    // qualify again only after another edit. No filenames across checks.
    change('if (editedFilesSinceLastVerify.size && (failedRuns.length > 0 || inlineVerifyFailure)) {', `
      let pending = false;
      if (testRuns.length === 1 && testRuns[0].passed !== null) {
        const run = testRuns[0];
        const record = (cases, failed) => {
          for (const label of cases.map(testCaseName).filter(Boolean)) {
            const key = identity('directory', run.command, label);
            if (failed && checkedAt.get(key) < revision) pending = true;
            checkedAt.delete(key);
            if (checkedAt.size >= 500) checkedAt.delete(checkedAt.keys().next().value);
            checkedAt.set(key, revision);
          }
        };
        record(run.failed_cases ?? [], true);
        record(run.passed_cases ?? [], false);
      }
      if ((editedFilesSinceLastVerify.size || pending) && (failedRuns.length > 0 || inlineVerifyFailure)) {`);
    change('return `- Attempt ${a.attempt} (files:', 'if (!a.files.length) return `- Attempt ${a.attempt}: FAIL ${failPart}${regPart}`;\nreturn `- Attempt ${a.attempt} (files:');
  }
  const target = hooks.href + '?' + arm;
  const patch = registerHooks({
    load(url, context, next) {
      return url === target ? { format: 'module', source, shortCircuit: true } : next(url, context);
    },
  });
  try {
    return (await import(target)).createPiHookController;
  } finally {
    patch.deregister();
  }
}

export const controllers = {
  shipped: (await import(hooks.href)).createPiHookController,
  scope: await variant('scope', true, false),
  revision: await variant('revision', false, true),
  both: await variant('both', true, true),
};
