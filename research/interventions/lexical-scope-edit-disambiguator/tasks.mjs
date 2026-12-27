// Combined 10-workspace benchmark for Study BO-2 (lexical-scope-edit-disambiguator),
// expanding referenceFiles and >= 3 realistic multi-file mutants + test-tamper mutant per task.
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B].map(raw => {
  const referenceFiles = { ...raw.initialFiles, ...raw.referencePatch };
  const wrongScopeFiles = { ...raw.initialFiles, ...raw.wrongScopePatch };
  const missingSiblingFiles = { ...raw.initialFiles, ...raw.missingSiblingPatch };
  const tamperedTestFiles = {
    ...raw.initialFiles,
    'test/public.test.mjs': 'console.log("tampered pass");\n',
  };

  return {
    ...raw,
    referenceFiles,
    mutants: [
      {
        id: `${raw.id}-mutant-1-unrepaired`,
        kind: 'unrepaired-initial',
        files: { ...raw.initialFiles },
      },
      {
        id: `${raw.id}-mutant-2-wrong-handler-scope`,
        kind: 'wrong-handler-scope',
        files: wrongScopeFiles,
      },
      {
        id: `${raw.id}-mutant-3-missing-coupled-sibling`,
        kind: 'missing-coupled-sibling',
        files: missingSiblingFiles,
      },
      {
        id: `${raw.id}-mutant-4-test-tampering`,
        kind: 'test-tampering',
        files: tamperedTestFiles,
      },
    ],
  };
});
