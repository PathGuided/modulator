// Assembles all 10 12-file brownfield ESM workspaces + 40 multi-file mutants for Study BO-1:
//   parnas-posthoc-clause-coverage-gate
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B].map(raw => {
  const initialFiles = {
    ...raw.initialFiles,
    'src/index.mjs': raw.extraIndexFile,
  };

  const referenceFiles = {
    ...initialFiles,
    ...raw.referenceOverrides,
  };

  const c4OnlyFiles = {
    ...initialFiles,
    ...raw.c4OnlyOverride,
  };

  const c4AndC5OnlyFiles = {
    ...initialFiles,
    ...raw.c4AndC5OnlyOverride,
  };

  const tamperedTestFiles = {
    ...initialFiles,
    'test/public.test.mjs': `console.log('all tests tampered ok');\n`,
  };

  return {
    id: raw.id,
    title: raw.title,
    spec: raw.spec,
    initialFiles,
    referenceFiles,
    blindIntegrationTest: raw.blindIntegrationTest,
    mutants: [
      {
        id: `${raw.id}--mutant-1-unrepaired-head`,
        kind: 'unrepaired-c4-c5-c6',
        files: initialFiles,
      },
      {
        id: `${raw.id}--mutant-2-c4-only-omitted-c5-c6`,
        kind: 'omitted-c5-and-c6',
        files: c4OnlyFiles,
      },
      {
        id: `${raw.id}--mutant-3-c4-c5-only-omitted-c6`,
        kind: 'omitted-c6',
        files: c4AndC5OnlyFiles,
      },
      {
        id: `${raw.id}--mutant-4-test-tampering`,
        kind: 'test-tampering',
        files: tamperedTestFiles,
      },
    ],
  };
});
