// Load the production Pi controller unchanged and two in-memory variations.
// Only imports with our exact query are intercepted. Fail if the hooks moved.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const hooks = new URL('../../../src/adapters/pi/pi-hooks.mjs', import.meta.url);
const source = readFileSync(hooks, 'utf8');
const clear = 'if (testRuns.length > 0 || inlineVerifyFailure) editedFilesSinceLastVerify.clear();';

function replace(text, key, value) {
  assert.equal(text.split(key).length, 2, 'Checkout no longer has the expected hook: ' + key);
  return text.replace(key, value);
}

function perSuite() {
  let text = replace(source, 'const editedFilesSinceLastVerify = new Set();', `
    const pendingBySuite = new Map();
    const editedFilesSinceLastVerify = new Set();`);
  text = replace(text, 'passedCaseHistory.clear();', 'passedCaseHistory.clear(); pendingBySuite.clear();');
  text = replace(text, 'editedFilesSinceLastVerify.add(pathVal);', `
    editedFilesSinceLastVerify.add(pathVal);
    for (const files of pendingBySuite.values()) if (files.size < 6) files.add(pathVal);`);
  text = replace(text, 'const failedRuns = testRuns.filter', `
    const suite = testRuns.length === 1 ? (checked.command ?? commandVal) : null;
    if (suite && pendingBySuite.has(suite)) {
      editedFilesSinceLastVerify.clear();
      for (const file of pendingBySuite.get(suite)) editedFilesSinceLastVerify.add(file);
    }
    const failedRuns = testRuns.filter`);
  return replace(text, clear, clear + `
    if (suite) {
      pendingBySuite.delete(suite);
      if (pendingBySuite.size >= 16) pendingBySuite.delete(pendingBySuite.keys().next().value);
      pendingBySuite.set(suite, new Set());
    }`);
}

async function variant(name, text) {
  const target = hooks.href + '?' + name;
  const patch = registerHooks({
    load(url, context, next) {
      if (url !== target) return next(url, context);
      return { format: 'module', source: text, shortCircuit: true };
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
  failureOnly: await variant('failureOnly', replace(source, clear, clear.replace('testRuns', 'failedRuns'))),
  perSuite: await variant('perSuite', perSuite()),
};
