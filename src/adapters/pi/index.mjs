// Barrel exports for the Pi Modulator v2 Adapter.

export {
  buildPiAdapterCapabilities,
  createPiAdapter,
  defaultSafetyApprovalCheck,
} from './adapter.mjs';

export {
  createIsolatedWorkspace,
  formatReviewFindingsForBuilder,
  resolveExternalBaseDir,
  runIsolatedReview,
} from './isolated-review.mjs';

export {
  captureDirectoryListing,
  captureFileExcerpt,
  captureGitObservation,
  captureObservationsForEvent,
  captureOutputSummary,
  checkoutRoot,
  extractTestRunObservation,
  isChangedInGit,
  isGitDiffCommand,
  isPathOutsideCheckout,
  resolveInsideCheckout,
  sha256Prefixed,
} from './observations.mjs';

export { createPiHookController } from './pi-hooks.mjs';

export {
  GENERIC_RECHECK_MARK,
  GENERIC_RECHECK_PROMPT,
  SPEC_VERIFIER_MARK,
  VERIFIER_MODES,
  auditSpecObligationQuote,
  evaluateSpecProbesAtFinish,
  formatSpecVerifierHoldMessage,
  parseSpecVerifierReply,
  prepareSpecProbes,
  replaySpecVerifierAfterRepair,
  resolveSpecVerifierConfig,
  specVerifierPrompt,
} from './spec-verifier.mjs';

export {
  HEARTBEAT_THROTTLE_MS,
  SUBSESSION_WATCHDOG_LIMITS,
  createSubsessionWatchdog,
  startSubsessionWatchdog,
} from './subsession-watchdog.mjs';

export {
  WORKBENCH_MANIFEST_MARK,
  buildCompactionWorkbenchBlock,
  buildDiffAndInventoryMirror,
  buildWorkbenchFalsificationNote,
  buildWorkbenchManifest,
  provisionWorkbenchDir,
} from './workbench-falsifier.mjs';

export {
  buildCallerFrameMutationNote,
  buildUnverifiedCallerReferenceTestNote,
  detectCallerFrameMutationHazards,
  hasRetainedCallerReferenceTest,
} from './caller-frame-guard.mjs';

export {
  LATE_SPEC_RECALL_MARK,
  buildLateSpecFinishHold,
  buildLateSpecRecallNote,
  createLateSpecRecallTracker,
  extractSpecPathsFromCommand,
  isCandidateSpecPath,
} from './late-spec-recall.mjs';

export {
  createContradictoryEvidenceTracker,
  formatContradictoryEvidenceAuditBlock,
  hasNarrowTestSelector,
  inspectModifiedHeadTestFiles,
  isBaselineTestFilePath,
} from './contradictory-evidence.mjs';
