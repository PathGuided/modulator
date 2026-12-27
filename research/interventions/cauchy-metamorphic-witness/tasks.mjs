// Combined 12-task frozen shared-C0 benchmark for cauchy-metamorphic-witness:
// - 4 inductive-buggy C0 builds (pass N<=1 base cases, fail multi-step transitions caught by MRs)
// - 4 homogeneous-subspec-buggy C0 builds (satisfy homogeneous MRs across all N, fail N<=1 Cauchy boundary cases)
// - 4 valid-control C0 builds (100% optimal, testing false-alarm spoilage)
import { TASKS_INDUCTIVE } from './tasks-inductive.mjs';
import { TASKS_SUBSPEC } from './tasks-subspec.mjs';
import { TASKS_VALID } from './tasks-valid.mjs';

export const TASKS = [...TASKS_INDUCTIVE, ...TASKS_SUBSPEC, ...TASKS_VALID];
export const TASK_BY_ID = new Map(TASKS.map(t => [t.id, t]));
