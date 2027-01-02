// Barrel exports for the Pi Modulator v2 Adapter.

export {
  buildPiAdapterCapabilities,
  createPiAdapter,
  defaultSafetyApprovalCheck,
} from './adapter.mjs';

export {
  buildFindingPeerReaderAnnotations,
  buildFindingPriorInvariantAnnotations,
  citesSource,
  createIsolatedWorkspace,
  explainRequirementQuoteFailure,
  explainSourceCitationFailure,
  findingTouchesLookupTraversalOrBranch,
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
  extractContraryPreservationClauses,
  formatContradictoryEvidenceAuditBlock,
  hasNarrowTestSelector,
  inspectModifiedHeadTestFiles,
  isBaselineTestFilePath,
} from './contradictory-evidence.mjs';

export {
  createProbeRatchet,
  extractProbeAssertionLines,
  extractProbeSetupLines,
  formatProbeRatchetAuditBlock,
} from './probe-ratchet.mjs';

export {
  createWorkbenchSoftFailureTracker,
  extractProbeSoftFailureLines,
  formatWorkbenchSoftFailureAuditBlock,
  identifyScratchProbeCommand,
} from './workbench-soft-failure.mjs';

export {
  createSiblingSearchTracker,
  formatSiblingSearchAuditBlock,
  isSearchToolInvocation,
  parseProductionSearchHits,
} from './search-ledger.mjs';

export {
  createVerificationIntegrityTracker,
  detectDependencySubstitutionInCommand,
  formatVerificationIntegrityAuditBlock,
  invokesTestRunner,
  rankRelevantUnrunHeadTests,
} from './verification-integrity.mjs';

export {
  analyzeRequirementInteractions,
  buildDistinctiveRequirementSignatures,
  createInteractionCoverageTracker,
  extractBalancedDestructuredKeys,
  formatF0MatrixInteractionChecklist,
  formatInteractionCoverageAuditBlock,
  splitIntoTestBlocks,
} from './interaction-coverage.mjs';

export {
  createRepairReproGate,
  extractBashWrittenProductionPaths,
  isProductionCheckoutSourcePath,
  isTestOrProbeCommand,
  productionModuleStem,
} from './repair-repro-gate.mjs';

export {
  classifyModuleVerificationScope,
  classifyVerifiedTestsFromCommand,
  createPassingSelectionRetentionTracker,
  detectUnavailableTestDrivers,
  detectUnavailableTestServices,
  discoverVerifiedLocalJsAliases,
  evaluateRothermelVerifyGate,
  explainAffectedJsTestSelection,
  explainAffectedPythonTestSelection,
  explainRothermelVerifyGate,
  extractDiffBodySignaturesFromSource,
  extractSearchTestHitPaths,
  jsTestDriverTag,
  parsePassingTestSelections,
  sourceChangedSinceCheck,
  testSubsystemBucket,
} from './rothermel-verify.mjs';

export {
  createDiscoveredPathRadar,
  formatDiscoveredPathAuditBlock,
  packageOfRepoPath,
  parseTestCommandScope,
} from './discovered-path-radar.mjs';

export {
  analyzeFalsificationAndPublicContracts,
  createFalsificationContractTracker,
  extractSpecFalsificationObligations,
  formatF0FalsificationDesignGuidance,
  formatFalsificationContractAuditBlock,
} from './falsification-contract-audit.mjs';

export {
  buildFindingSpecOmissionAnnotations,
  extractCitedSectionKeys,
  extractSpecificationIdentifiers,
  loadWorkspaceSpecFallback,
  parseSpecificationSections,
} from './spec-omission-grounding.mjs';

export {
  analyzeRepresentationConsumerSweep,
  createRepresentationConsumerTracker,
  detectMigratedRawAccessors,
  formatRepresentationConsumerAuditBlock,
} from './representation-consumer-sweep.mjs';

export {
  analyzeContextVariationFalsification,
  analyzeTestContextDiversity,
  createContextVariationTracker,
  formatContextVariationAuditBlock,
} from './context-variation-audit.mjs';

export {
  createSetupWeakeningTracker,
  diffFailingToPassingTestBlocks,
  formatSetupWeakeningAndMaskingAuditBlock,
} from './setup-weakening-audit.mjs';

export {
  analyzeConvergentPathAgreement,
  createConvergentPathTracker,
  formatConvergentPathAuditBlock,
  isDiamondEdgePropagationTested,
  isMultiPassSharedSinkTested,
} from './convergent-path-agreement.mjs';

export {
  analyzeSnapshotRollbackFidelity,
  createSnapshotRollbackTracker,
  evaluateSnapshotRollbackTestCoverage,
  formatSnapshotRollbackAuditBlock,
} from './snapshot-rollback-fidelity.mjs';

export {
  analyzeEvaluatorRegistrationParity,
  createEvaluatorParityTracker,
  formatEvaluatorParityAuditBlock,
  parseUnifiedPatch,
  stripCommentsAndStrings,
} from './evaluator-registration-parity.mjs';

export {
  analyzeRecursionCutoffAndSymbolicStop,
  createRecursionCutoffTracker,
  extractNumericCutoffGuards,
  formatRecursionCutoffAuditBlock,
} from './recursion-cutoff-audit.mjs';

export {
  analyzeExpectedOutputFormat,
  createExpectedOutputFormatTracker,
  formatExpectedOutputFormatAuditBlock,
  formatExpectedOutputFormatHold,
  isCandidateExpectedOutputFile,
} from './expected-output-format.mjs';

export {
  analyzeSiblingContinuationScope,
  createSiblingContinuationTracker,
  evaluateSiblingContinuationTests,
  formatSiblingContinuationAuditBlock,
  parseUnifiedPatchWithHunks,
} from './sibling-continuation-audit.mjs';

export {
  analyzeContainerGateAndInheritanceInvalidation,
  createContainerInheritanceTracker,
  formatContainerInheritanceAuditBlock,
} from './container-inheritance-audit.mjs';

export {
  analyzePartialLoadWriteSet,
  createPartialLoadWriteSetTracker,
  evaluateSameInstanceWriteSetTests,
  formatPartialLoadWriteSetAuditBlock,
} from './partial-load-write-set-audit.mjs';

export {
  analyzeBoundaryPurityAndStdoutContract,
  createBoundaryPurityTracker,
  extractIndentedLazyImports,
  extractWorkspaceLazyImports,
  formatBoundaryPurityAuditBlock,
} from './boundary-purity-audit.mjs';

export {
  analyzeExceptionScopeAndCachedDelegate,
  createExceptionAndCachedDelegateTracker,
  formatExceptionAndCachedDelegateAuditBlock,
} from './exception-and-cached-delegate-audit.mjs';

export {
  analyzeLifecycleAndProvenance,
  createLifecycleAndProvenanceTracker,
  formatLifecycleAndProvenanceAuditBlock,
} from './lifecycle-and-provenance-audit.mjs';

export {
  analyzePostF0PreservationDelta,
  captureWorkspacePostF0Baseline,
  createPostF0PreservationTracker,
  formatPostF0PreservationAuditBlock,
} from './post-f0-preservation-audit.mjs';

export {
  analyzeHiddenSymbolAndReasonPair,
  createHiddenSymbolAndReasonPairTracker,
  formatHiddenSymbolAndReasonPairAuditBlock,
} from './hidden-symbol-and-reason-pair-audit.mjs';

export {
  analyzeExternalConsumerContract,
  createExternalConsumerContractTracker,
  formatExternalConsumerContractAuditBlock,
} from './external-consumer-contract-audit.mjs';

export {
  annotateFindingsWithWorkspaceParityChecks,
  detectDisplacedHookAndRoundTripParityGap,
} from './displaced-hook-and-durable-parity-audit.mjs';

export {
  buildLateRepairArbitrationNotice,
  classifyLateRepairArbitration,
} from './late-repair-arbitration.mjs';

export {
  createPanicOperatorSweepTracker,
  detectRuntimePanicInOutput,
  detectSemanticOperatorSwap,
  extractChangedLineSlices,
  formatPostPanicSweepNote,
  scanModifiedFilesForRemainingSites,
} from './panic-operator-sweep.mjs';

export {
  analyzeIndependentObserverGaps,
  formatIndependentObserverAuditBlock,
  isObserverTestPath,
} from './independent-observer-audit.mjs';
