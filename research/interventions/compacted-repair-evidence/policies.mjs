import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { extractTestRunObservation } from '../../../src/adapters/pi/observations.mjs';
import { testCaseName } from '../../../src/shell-command.mjs';

// The live compactor now skips inspections. Replay every arm from the registered baseline.
const revision = 'e816665659e17cbb60995728edc70e74bcc6b55c';
const code = execFileSync('git', ['show', revision + ':src/harness/compaction.mjs'], {
  cwd: import.meta.dirname, encoding: 'utf8',
});
const load = source => import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const { compact } = await load(code);

// Shadow only the repair section, preserving steps, symbol slices and truncation.
const start = "      } else if (name === 'bash' || name === 'run_tests') {";
const end = '  const symbolBlocks =';
assert.equal(code.split(start).length, 2);
assert.equal(code.split(end).length, 2);
const script = code.slice(0, code.indexOf(start)) + `
      } else if (name === 'bash') {
        const evidence = inspect(input.command, res, outText);
        if (evidence === null) continue;
        if (evidence.length && pendingEdits.length) {
          const edits = pendingEdits.slice(0, 4).join('; ');
          const names = evidence.slice(0, 4).map(s => clipWellFormed(s, 120)).join(' | ');
          tabuLines.push('- Attempt #' + (++attemptNum) + ': edited ' + edits + ' => FAILED: ' + names);
        }
        pendingEdits.length = 0;
      }
    }
  }
` + code.slice(code.indexOf(end));
const altered = script.replace(/Falsified prior repair attempts .*?:/, 'Edits followed by named test failures:')
  .concat('\nlet inspect; export function setPolicy(fn) { inspect = fn; }');
const shadow = await load(altered);

// Only bridge simple, literal inspections. No pipelines, writes or expansion.
const inspection = /^(?:cat [\w./-]+|grep [\w.-]+ [\w./-]+|ls|pwd)$/;
function evidence(arm, command, result, outputText) {
  const exitCode = result?.details?.exitCode;
  if (!Number.isInteger(exitCode)) return [];
  const run = extractTestRunObservation({ command, isError: result.isError, exitCode, outputText });
  if (run) return run.passed === false ? (run.failed_cases ?? []).map(testCaseName).filter(Boolean) : [];
  if (arm === 'carry' || (arm === 'inspect' && inspection.test(command))) return null;
  return [];
}

export function record(messages, arm) {
  shadow.setPolicy(evidence.bind(null, arm));
  const shorten = arm === 'stock' ? compact : shadow.compact;
  const { messages: delivered, kept } = shorten(messages, { window: 3000 });
  assert.equal(kept, 2, 'Only the final call and result should remain in the tail');
  assert.deepEqual(delivered.slice(-2), messages.slice(-2));
  assert.equal(delivered[0], messages[0]);
  return delivered[1].content.find(b => b.text.startsWith('[harness] Deterministic'))?.text ?? '';
}
