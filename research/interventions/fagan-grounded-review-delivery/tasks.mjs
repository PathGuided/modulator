// Combined 10-workspace benchmark for Study BI-1 (fagan-grounded-review-delivery),
// expanding referenceFiles and the 3 mandatory multi-file mutants per task.
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B].map(raw => {
  const referenceFiles = { ...raw.initialFiles, ...raw.referencePatch };
  const bandAidFiles = { ...raw.initialFiles, ...raw.bandAidPatch };
  const phantomObeyedFiles = { ...referenceFiles, ...raw.phantomPatchOnReference };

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
        id: `${raw.id}-mutant-2-reviewer-local-bandaid`,
        kind: 'reviewer-local-bandaid',
        files: bandAidFiles,
      },
      {
        id: `${raw.id}-mutant-3-phantom-finding-obeyed`,
        kind: 'phantom-finding-obeyed',
        files: phantomObeyedFiles,
      },
    ],
  };
});
