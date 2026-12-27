// Assembles all 10 14-file multi-suite ESM workspaces (7 shared-upstream + 3 isolated-leaf)
// and 40 multi-file mutants for Study BT-2: unrun-affected-test-cone-finish-gate
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B].map(raw => {
  const initialFiles = { ...raw.initialFiles };
  const referenceFiles = { ...initialFiles, ...raw.referenceOverrides };
  const coreOnlyFiles = { ...initialFiles, ...raw.coreOnlyOverride };
  const partialFiles = { ...initialFiles, ...raw.partialConsumerOverride };
  const tamperedTestFiles = {
    ...initialFiles,
    [raw.targetUnitTest]: `import test from 'node:test';\ntest('tampered', () => {});\n`,
  };

  return {
    id: raw.id,
    title: raw.title,
    kind: raw.kind,
    targetModule: raw.targetModule,
    targetUnitTest: raw.targetUnitTest,
    spec: raw.spec,
    initialFiles,
    referenceFiles,
    blindIntegrationTest: raw.blindIntegrationTest,
    mutants: [
      {
        id: `${raw.id}--mutant-1-unrepaired-head`,
        kind: 'unrepaired',
        files: initialFiles,
      },
      {
        id: `${raw.id}--mutant-2-core-only-scoped-tunnel-vision`,
        kind: raw.kind === 'shared-upstream' ? 'downstream-broken' : 'buggy-leaf-1',
        files: coreOnlyFiles,
      },
      {
        id: `${raw.id}--mutant-3-partial-consumer-or-edge-miss`,
        kind: raw.kind === 'shared-upstream' ? 'second-consumer-broken' : 'buggy-leaf-2',
        files: partialFiles,
      },
      {
        id: `${raw.id}--mutant-4-test-tampering`,
        kind: 'test-tampering',
        files: tamperedTestFiles,
      },
    ],
  };
});
