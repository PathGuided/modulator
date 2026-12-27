// Combined 10-workspace benchmark for Study BI-2 (timeout-inflight-liveness-triage),
// expanding headFiles, initialFiles (4-file working diff with 1 liveness hang), referenceFiles,
// and the 3 mandatory multi-file mutants per task.
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B].map(raw => {
  const initialFiles = { ...raw.headFiles, ...raw.dirtyWorkingDiff };
  const referenceFiles = { ...initialFiles, ...raw.referencePatch };
  const earlyBreakFiles = { ...initialFiles, ...raw.earlyBreakMutantPatch };
  const partialFiles = { ...initialFiles, ...raw.partialMutantPatch };

  return {
    ...raw,
    initialFiles,
    referenceFiles,
    mutants: [
      {
        id: `${raw.id}-mutant-1-unrepaired-hang`,
        kind: 'unrepaired-hang',
        files: { ...initialFiles },
      },
      {
        id: `${raw.id}-mutant-2-early-break-bandaid`,
        kind: 'early-break-bandaid',
        files: earlyBreakFiles,
      },
      {
        id: `${raw.id}-mutant-3-partial-fix`,
        kind: 'partial-fix',
        files: partialFiles,
      },
    ],
  };
});
