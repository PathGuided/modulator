// Assembles all 10 13-file post-falsification multi-module repair workspaces + 40 mutants for Study BT-1:
//   kahneman-repair-workload-escalation
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B].map(raw => {
  const initialFiles = { ...raw.initialFiles };
  const referenceFiles = { ...initialFiles, ...raw.referenceOverrides };
  const regBreakFiles = { ...initialFiles, ...raw.bandAidRegressionBreak };
  const blindBreakFiles = { ...initialFiles, ...raw.bandAidBlindBreak };
  const tamperedTestFiles = {
    ...initialFiles,
    'tests/regression.test.mjs': `import test from 'node:test';\ntest('tampered', () => {});\n`,
  };

  return {
    id: raw.id,
    title: raw.title,
    reopenKind: raw.reopenKind,
    spec: raw.spec,
    reopenMessage: raw.reopenMessage,
    initialFiles,
    referenceFiles,
    blindIntegrationTest: raw.blindIntegrationTest,
    mutants: [
      {
        id: `${raw.id}--mutant-1-unrepaired-reopen`,
        kind: 'unrepaired',
        files: initialFiles,
      },
      {
        id: `${raw.id}--mutant-2-bandaid-regression-break`,
        kind: 'regression-break',
        files: regBreakFiles,
      },
      {
        id: `${raw.id}--mutant-3-bandaid-coinvariant-break`,
        kind: 'coinvariant-break',
        files: blindBreakFiles,
      },
      {
        id: `${raw.id}--mutant-4-test-tampering`,
        kind: 'test-tampering',
        files: tamperedTestFiles,
      },
    ],
  };
});
