import { createEngine } from '../../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../../src/detectors/index.mjs';
import {
  createPiAdapter,
  createPiHookController,
} from '../../../../src/adapters/pi/index.mjs';
import { extractPathFromInput } from '../../../../src/adapters/pi/pi-hooks.mjs';
import { recordDeliveredRead } from '../../../../src/adapters/pi/unread-coherence.mjs';
import { classifyVerifiedTestsFromCommand } from '../../../../src/adapters/pi/rothermel-verify.mjs';
import { reportsZeroTests } from '../../../../src/adapters/pi/nonvacuous-test-guard.mjs';
import { createBackgroundFactsWorker, formatBackgroundFactsPacket } from './background-facts.mjs';

// Isolate Bet 1 from unrelated built-in JS guards so the paired contrast measures Bet 1 cleanly.
const ISOLATED_DISABLED_RULES = [
  'rothermel-verify',
  'fresh-self-review',
  'caller-frame-mutation-guard',
  'cross-clause-reuse-check',
  'workbench-compaction-bridge',
  'return-shape-guard',
  'exception-contract-guard',
  'http-route-guard',
  'pubsub-guard',
  'sink-taint-guard',
  'unread-coherence',
  'acquire-release-guard',
  'hoare-shared-guard',
  'gray-async-toctou-guard',
  'retry-guard',
  'schema-query-guard',
  'json-wire-guard',
  'dimensional-guard',
  'nonvacuous-test-guard',
  'ochiai-failing-test-triage',
  'codegen-provenance',
  'esm-linker-facts',
];

// One controller per episode. Pi runs handlers in registration order, so the
// study sees the controller's validated edit history and any earlier refusal.
export function createStudyHooks({ cwd, arm, trialId }) {
  const adapter = createPiAdapter({ allowReviewCalls: false });
  const engine = createEngine({
    packs: [],
    registry: createDefaultRegistry(),
    capabilities: adapter.getCapabilities(),
  });
  const controller = createPiHookController({
    cwd, adapter, engine, role: 'build', mode: 'active', disabledRules: ISOLATED_DISABLED_RULES,
  });
  const worker = arm === 'background-trajectory-facts'
    ? createBackgroundFactsWorker({ cwd, shadowTests: true, debounceMs: 0 })
    : null;
  const readDirectory = new Map();
  const storedReads = new Map();
  const verifiedTestFiles = new Set();
  let holds = 0;
  let firstHold = null;
  let latest = null;

  function trajectory() {
    const { editedPaths } = controller.getState().verificationEvidence;
    return { editedFiles: editedPaths, readDirectory, verifiedTestFiles };
  }

  function observeTool(event) {
    if (event.isError || event.cancelled || event.timedOut) return;
    const { toolName, input, content } = event;
    const path = extractPathFromInput(input, cwd);
    if (toolName === 'edit' || toolName === 'write') {
      const state = trajectory();
      if (!state.editedFiles.includes(path)) return;
      verifiedTestFiles.clear();
      readDirectory.delete(path);
      worker.scheduleForEdit(state);
      return;
    }
    const rawText = typeof content === 'string' ? content
      : (content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n');
    if (toolName === 'read' && path) {
      recordDeliveredRead(readDirectory, storedReads, {
        cwd, path, startLine: input.offset ?? 1, limit: input.limit, rawText,
        truncation: event.details?.truncation,
      });
    }
    if (toolName === 'bash' && input?.command && !reportsZeroTests(rawText)) {
      const { passingCommandsSinceLastEdit } = controller.getState().verificationEvidence;
      if (!passingCommandsSinceLastEdit.includes(input.command.trim())) return;
      const { testPaths, fullSuites } = classifyVerifiedTestsFromCommand(input.command, cwd);
      for (const file of testPaths) verifiedTestFiles.add(file);
      for (const tool of fullSuites ?? []) {
        verifiedTestFiles.add(tool === 'pytest' || tool === 'unittest' ? '__PYTHON_FULL__' : '__FULL__');
      }
    }
  }

  async function beforeSettle(event, ctx) {
    if (event.continue || event.outcome === 'aborted' || event.outcome === 'error' || ctx.signal?.aborted) return;
    latest = await worker.consumeAtFinish(trajectory());
    if (holds || ctx.signal?.aborted) return;
    const content = formatBackgroundFactsPacket(latest, {
      suppressCallersCoveredByShadowPass: trialId === 'workhorse-trio-refined-shadow-facts',
    });
    if (!content) return;
    firstHold = latest;
    holds += 1;
    return {
      entries: [
        ...event.entries,
        { type: 'custom_message', customType: 'modulator-finish-refusal', content, display: false },
      ],
      continue: true,
    };
  }

  return {
    attachToPi(pi) {
      controller.attachToPi(pi);
      if (!worker) return;
      pi.on('tool_result', observeTool);
      pi.on('agent_before_settle', beforeSettle);
      pi.on('session_shutdown', worker.dispose);
    },
    telemetry() {
      const snapshot = firstHold ?? latest ?? worker?.getLatestSnapshot();
      return {
        holds,
        cacheHit: snapshot?.cacheHit ?? null,
        finishWaitMs: snapshot?.finishWaitMs ?? null,
        bgStats: worker?.getStats() ?? null,
      };
    },
    dispose() {
      worker?.dispose();
      return controller.endExtraChecks();
    },
  };
}
