// @pathguided/modulator — Pi extension adapter.
//
// Default engine (v2): wires Pi's lifecycle hooks, CLI flags, task-contract tools, and
// `/modulator` command to the pure-ESM v2 stack (`src/core/`, `src/detectors/`, `src/packs/`,
// `src/adapters/pi/`, and bundled `packs/universal/pack.json`).
//
// Archived v1 profile mode: preserved when `--modulator-profile <id|path|url>` or
// `--modulator-engine v1` is explicitly requested.

import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { StringEnum, isContextOverflow, isRetryableAssistantError } from "@earendil-works/pi-ai";
import {
	type ExtensionAPI,
	type ExtensionContext,
	type ToolResultEvent,
	getAgentDir,
	parseSkillBlock,
} from "@earendil-works/pi-coding-agent";
// The whole package, for the extra sessions that run in this process.
import * as piAgent from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { activityLine, ruleDescriptions } from "../src/adapters/activity-line.mjs";
import { isolateGitEnv, parseStackChoice } from "../src/adapters/env.mjs";
import { buildReviewBrief } from "../src/adapters/review-brief.mjs";
import { fileCheckRules, stackDigestRoles } from "../src/adapters/stack-session.mjs";
import { ACTIVITY_ENTRY, createActivityLog } from "../src/adapters/pi/activity-log.mjs";
import {
	buildPiAdapterCapabilities,
	checkoutRoot,
	createPiAdapter,
	createPiHookController,
	formatBoundaryPurityAuditBlock,
	formatContainerInheritanceAuditBlock,
	formatContextVariationAuditBlock,
	formatContradictoryEvidenceAuditBlock,
	formatConvergentPathAuditBlock,
	formatDiscoveredPathAuditBlock,
	formatEvaluatorParityAuditBlock,
	formatExceptionAndCachedDelegateAuditBlock,
	formatExpectedOutputFormatAuditBlock,
	formatExternalConsumerContractAuditBlock,
	formatF0MatrixInteractionChecklist,
	formatFalsificationContractAuditBlock,
	formatHiddenSymbolAndReasonPairAuditBlock,
	formatIndependentObserverAuditBlock,
	formatInteractionCoverageAuditBlock,
	formatLifecycleAndProvenanceAuditBlock,
	formatPartialLoadWriteSetAuditBlock,
	formatPostF0PreservationAuditBlock,
	formatProbeRatchetAuditBlock,
	formatRecursionCutoffAuditBlock,
	formatRepresentationConsumerAuditBlock,
	formatSetupWeakeningAndMaskingAuditBlock,
	formatSiblingContinuationAuditBlock,
	formatSiblingSearchAuditBlock,
	formatSnapshotRollbackAuditBlock,
	formatVerificationIntegrityAuditBlock,
	formatWorkbenchSoftFailureAuditBlock,
	inspectModifiedHeadTestFiles,
	isPathOutsideCheckout,
	sha256Prefixed,
} from "../src/adapters/pi/index.mjs";
import { hasReviewThinkingSuffix } from "../src/adapters/pi/in-process-session.mjs";
import { effectiveReviewVerdict } from "../src/adapters/pi/isolated-review.mjs";
import {
	createPiEventStore,
	defaultEventsDir,
	roleAndPhase,
} from "../src/adapters/pi/pi-hooks.mjs";
import {
	REVIEW_TOOLS,
	mapCompletionFindingsToV2,
	reviewDiff,
	runParallelDualReview,
	runPiSecondLook,
	runPiSubsessionReview,
	splitThinking,
} from "../src/adapters/pi/spawn-review.mjs";
import { piStudyOptions, studyCandidatePack } from "../src/adapters/pi/study.mjs";
import {
	evaluateSpecProbesAtFinish,
	prepareSpecProbes,
	replaySpecVerifierAfterRepair,
	resolveSpecVerifierConfig,
} from "../src/adapters/pi/spec-verifier.mjs";
import { requirePiVersion } from "../src/adapters/pi/pi-version.mjs";
import { createReviewShell, findWitnesses, replayWitnesses, searchInSession } from "../src/adapters/pi/witness.mjs";
import { cmdSummary } from "../src/cli/session-summary.mjs";
import { isGuardEnabled, resolveQuietBuildDisabledRules } from "../src/config/builtin-guards.mjs";
import { resolveWorkloadThinking, stripStrictFromProviderPayload } from "../src/config/family-policy.mjs";
import { loadBehavioralProfileOverrides } from "../src/config/behavioral-profiles.mjs";
import { loadModelProfiles } from "../src/config/model-profiles.mjs";
import { resolveSessionConfig } from "../src/config/resolve-config.mjs";
import { isSelfReference, loadUserConfig, parseWitnessModels, resolveWitnessModel } from "../src/config/user-config.mjs";
import { computePackDigest } from "../src/contracts/index.mjs";
import { createEngine } from "../src/core/index.mjs";
import { createDefaultRegistry } from "../src/detectors/index.mjs";
import { createModulatorSession } from "../src/engine.mjs";
import {
	checkProtocolArtifact,
	evaluateReconstructedObligationGate,
	formatCertificationAuditBlock,
	formatObligationEvidenceAuditBlock,
	reconstructVerificationLedger,
} from "../src/junior-protocol.mjs";
import {
	createRecordStore,
	createTrustStore,
	defaultRecordsDir,
	defaultStateDir,
	discoverPacks,
	enginePackOptions,
	formatExplain,
	loadRepoModulatorDir,
	resolvePacks,
} from "../src/packs/index.mjs";
import {
	bundledProfilePath,
	loadProfile,
	matchesModel,
	profileModels,
} from "../src/profile-loader.mjs";
import { parseSpecMarkdown } from "../src/spec-parser.mjs";

type V1Role = "ambient" | "build" | "review" | "off";
type V2Role = "chat" | "build" | "review";
type V2Mode = "active" | "silent" | "off";
type EngineKind = "v2" | "v1";

const VALID_V1_ROLES: readonly V1Role[] = ["ambient", "build", "review", "off"];
const VALID_V2_ROLES: readonly V2Role[] = ["chat", "build", "review"];
const VALID_V2_MODES: readonly V2Mode[] = ["active", "silent", "off"];
// Autoresearch fast-e2: 2 wall-clock review waves = 2 concurrent independent Round-1 reviews
// + 1 fresh independent Round-2 review (3 total independent defect searches in <= 2 waves).
const REGULAR_REVIEWS = 1;
const REVIEW_LIMIT = REGULAR_REVIEWS + 1;
const BUNDLED_UNIVERSAL_REVIEW_LIMIT = 2;

// Only the shipped Pi review gets a repair pass. Keep the limits and digests of team packs intact.
function reserveRepairReview(packs: any[]): string | null {
	const index = packs.findIndex(item => item.default_pack && item.layer === "universal");
	if (index < 0) return null;
	const loaded = packs[index];
	const pack = structuredClone(loaded.pack);
	const review = pack.rules.find((rule: any) => rule.id === "fresh-self-review");
	if (review?.limit?.per_session !== BUNDLED_UNIVERSAL_REVIEW_LIMIT) return null;
	review.limit.per_session = REVIEW_LIMIT;
	pack.digest = computePackDigest(pack);
	packs[index] = { ...loaded, pack, digest: pack.digest };
	return pack.digest;
}

const DISCOVERY_TOOLS = ["grep", "find", "ls"] as const;
const ALL_MODULATOR_TOOLS = [
	"modulator_artifact",
	"modulator_complete_build",
	"modulator_complete_review",
] as const;
const BUILD_CONTRACT_TOOLS = [
	"modulator_artifact",
	"modulator_complete_build",
] as const;
const REVIEW_CONTRACT_TOOLS = [
	"modulator_artifact",
	"modulator_complete_review",
] as const;

// Marks a session whose user was told that chat runs no build checks. The model never sees it.
const CHAT_NOTICE_ENTRY = "modulator-chat-notice";

// Marks a session that had its second look, also after a reload or resume. The model never sees it.
const SECOND_LOOK_ENTRY = "modulator-second-look";

// Marks that a model named in it has looked for witnesses in this session. The model never sees it.
const WITNESS_ENTRY = "modulator-witness";

const THINKING_ORDER = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
] as const;

type ThinkingLevelName = (typeof THINKING_ORDER)[number];

interface LoadedProfileRecord {
	profile: any;
	sha256: string;
	source: string;
	fromCache: boolean;
}

export interface ModulatorExtensionOptions {
	reviewRunner?: (params: any) => Promise<any> | any;
	stateDir?: string;
	trustStorePath?: string;
	recordsDir?: string;
	eventsDir?: string;
	scratchDir?: string;
	packsDir?: string;
	clock?: () => number;
	/** Read settings from this instead of `process.env`, and ignore the command line. For a session beside the user's. */
	env?: Record<string, string | undefined>;
	/** Rules to leave out, beside those of the config files. */
	disabledRules?: string[];
	noReview?: boolean;
	/** Set only for the isolated session with a parent-supplied shell tool. */
	reviewShell?: boolean;
	/** Loaded model profiles to use instead of the file that the user config names. */
	modelProfiles?: any[];
	/** Isolated reviews share the behavioral traits checked against the parent checkout. */
	inheritBehavioralOverrides?: boolean;
	/** Internal programmatic study preset (`"default"` or `"quiet"`). */
	preset?: "default" | "quiet";
	/** Internal programmatic spec-verifier option (`"finish" | "intake" | "generic-recheck"` or `{ mode, model }`). */
	specVerifier?: string | { mode: string; model?: string };
}

type Env = Record<string, string | undefined>;

function isTruthyEnv(value: string | undefined): boolean {
	if (!value) return false;
	const normalized = value.trim().toLowerCase();
	return normalized === "1" || normalized === "true" || normalized === "yes";
}

function cliFlagWasPassed(argv: readonly string[], flagName: string): boolean {
	const long = `--${flagName}`;
	const prefix = `${long}=`;
	return argv.some((arg) => arg === long || arg.startsWith(prefix));
}

// Pi exposes the effective level but does not tell extensions whether --model supplied it.
function modelHasThinkingSuffix(argv: readonly string[], model: ExtensionContext["model"]): boolean {
	if (!model || cliFlagWasPassed(argv, "thinking")) return false;
	const index = argv.lastIndexOf("--model");
	if (index < 0) return false;
	const { model: name, thinking } = splitThinking(argv[index + 1] ?? "");
	return Boolean(thinking && (name === model.id || name === formatModelLabel(model)));
}

/** The trimmed value of a text flag, or '' when it was not passed. */
function readTextFlag(pi: ExtensionAPI, flagName: string): string {
	const flagValue = pi.getFlag(flagName);
	return typeof flagValue === "string" ? flagValue.trim() : "";
}

/** The value of a model flag, or null when it was not passed. An empty flag means no model. */
function readModelFlag(pi: ExtensionAPI, argv: readonly string[], flagName: string): string | null {
	const flagValue = pi.getFlag(flagName);
	const flagStr = typeof flagValue === "string" ? flagValue.trim() : "";
	return flagStr || cliFlagWasPassed(argv, flagName) ? flagStr : null;
}

function parseV1Role(raw: string | undefined, fallback: V1Role = "ambient"): V1Role {
	const value = (raw ?? "").trim().toLowerCase();
	return (VALID_V1_ROLES as readonly string[]).includes(value)
		? (value as V1Role)
		: fallback;
}

function parseV2Role(raw: string | undefined, fallback: V2Role = "chat"): V2Role {
	const value = (raw ?? "").trim().toLowerCase();
	if (value === "ambient") return "chat";
	return (VALID_V2_ROLES as readonly string[]).includes(value)
		? (value as V2Role)
		: fallback;
}

function parseV2Mode(raw: string | undefined): V2Mode | null {
	const value = (raw ?? "").trim().toLowerCase();
	if (value === "shadow") return "silent";
	return (VALID_V2_MODES as readonly string[]).includes(value)
		? (value as V2Mode)
		: null;
}

function lowerThinkingCeiling(
	current: string | undefined,
	target: string | null | undefined,
): ThinkingLevelName | null {
	if (!current || !target) return null;
	const currentIdx = THINKING_ORDER.indexOf(current as ThinkingLevelName);
	const targetIdx = THINKING_ORDER.indexOf(target as ThinkingLevelName);
	if (currentIdx === -1 || targetIdx === -1) return null;
	return targetIdx < currentIdx ? (target as ThinkingLevelName) : null;
}

function normalizePathArg(rawPath: string): string {
	const trimmed = rawPath.trim().replace(/^['"]|['"]$/g, "");
	return trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
}

function extractSpecPathFromArgs(argsText: string): string | null {
	const trimmed = argsText.trim();
	if (!trimmed) return null;

	const tokenPattern = /"([^"]+)"|'([^']+)'|(\S+)/g;
	const tokens: string[] = [];
	for (const match of trimmed.matchAll(tokenPattern)) {
		tokens.push(match[1] ?? match[2] ?? match[3] ?? "");
	}

	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i];
		if (!token) continue;
		if (token.startsWith("--spec=") || token.startsWith("spec=")) {
			const candidate = normalizePathArg(token.slice(token.indexOf("=") + 1));
			if (candidate.toLowerCase().endsWith(".md")) return candidate;
		}
		if ((token === "--spec" || token === "-s") && tokens[i + 1]) {
			const candidate = normalizePathArg(tokens[i + 1]);
			if (candidate.toLowerCase().endsWith(".md")) return candidate;
		}
		if (token.startsWith("-")) continue;
		const candidate = normalizePathArg(token);
		if (candidate.toLowerCase().endsWith(".md")) return candidate;
	}
	return null;
}

function syncMutatedInput(
	target: Record<string, unknown>,
	normalized: Record<string, unknown>,
): void {
	for (const key of Object.keys(target)) {
		if (!(key in normalized)) {
			delete target[key];
		}
	}
	for (const [key, value] of Object.entries(normalized)) {
		target[key] = value;
	}
}

function formatModelLabel(model: { provider?: string; id?: string } | undefined | null): string {
	if (!model) return "unknown-model";
	const provider = typeof model.provider === "string" ? model.provider.trim() : "";
	const id = typeof model.id === "string" ? model.id.trim() : "";
	if (provider && id) return `${provider}/${id}`;
	return id || "unknown-model";
}

// `realPath` is null for a source with no lasting path, such as a pipe.
type AttachedSpec = ReturnType<typeof parseSpecMarkdown> & { markdown: string; realPath: string | null };

// The brief becomes an event fact, so rule packs and opt-in event logs can hold
// it. Keep the spec and the user's messages out of it; see buildReviewTask.
function buildReviewBriefFromBuildParams(
	params: { summary?: string; tests_run?: string[]; notes?: string },
): string {
	const parts: string[] = [];
	if (params.summary) parts.push(`Build summary: ${params.summary}`);
	if (Array.isArray(params.tests_run) && params.tests_run.length > 0) {
		parts.push(`Verification commands the builder says passed: ${params.tests_run.join("; ")}`);
	}
	if (params.notes) parts.push(`Notes: ${params.notes}`);
	if (parts.length === 0) return "";
	return ["The builder's own report, not verified:", ...parts].join("\n").slice(0, 4000);
}

function userMessageText(content: string | { type: string; text?: string }[], forQuote: boolean): string {
	const text = typeof content === "string"
		? content
		: content.map((block) => block.type === "text" ? block.text : forQuote ? "" : `[${block.type} not included]`).join("\n\n");
	// Pi expands skill commands. The build skill's own steps are not the user's request.
	const skill = parseSkillBlock(text);
	if (!skill?.name.startsWith("modulator-")) return text;
	return forQuote ? skill.userMessage ?? "" : `/skill:${skill.name} ${skill.userMessage ?? ""}`.trim();
}

/**
 * `pi -p` prints the last assistant text. A build that ends with the completion tool has none, so print its summary.
 * Pi sends `process.stdout` to stderr in this mode, so this writes to the file descriptor.
 */
function printBuildSummary(ctx: ExtensionContext) {
	const last = ctx.sessionManager.getBranch().findLast((entry) => entry.type === "message");
	const message = last?.type === "message" ? last.message : undefined;
	if (message?.role !== "toolResult" || message.toolName !== "modulator_complete_build") return;
	const { ok, summary } = (message.details ?? {}) as Record<string, any>;
	if (ok && typeof summary === "string" && summary.trim()) writeSync(1, `${summary.trim()}\n`);
}

function userMessages(ctx: ExtensionContext, forQuote: boolean): string[] {
	// The branch keeps messages from before a compaction or a resumed session.
	return ctx.sessionManager.getBranch().flatMap((entry) =>
		entry.type === "message" && entry.message.role === "user"
			? [userMessageText(entry.message.content, forQuote)]
			: []);
}

/** What the change was asked to do. Never shortened: a partial spec would read as the whole one. */
function buildReviewTask(
	spec: AttachedSpec | null,
	ctx: ExtensionContext,
	pendingPrompt?: string,
	auditBlock = "",
): string {
	const messages = userMessages(ctx, false);
	// Pi records the triggering user message after before_agent_start returns.
	if (pendingPrompt) messages.push(userMessageText(pendingPrompt, false));
	return [
		spec && `The spec the user attached, in full:\n<spec>\n${spec.markdown}\n</spec>`,
		messages.length > 0 && [
			"The user's messages in this session, oldest first. Later messages can change earlier ones, and some can be about other work.",
			...messages.map((text) => `<user_message>\n${text}\n</user_message>`),
		].join("\n"),
		auditBlock || null,
	].filter(Boolean).join("\n\n");
}

const artifactParameters = Type.Object({
	kind: StringEnum(["matrix", "plan", "certification"] as const, {
		description:
			"Artifact kind: 'matrix' (pre-edit Requirements-to-Test Matrix JSON), 'plan', or 'certification' (Done-Done Certification JSON).",
	}),
	payload: Type.String({
		description:
			"JSON string for 'matrix' ({ requirements: [{ id, clause, edge_or_fault_cases: [string], planned_test_file, verification_command }] }) or 'certification' ({ verified_requirements: [{ req_id, status: 'verified', last_run_passed: true, last_run_command, verified_cases: [{ case, test_file, test_name }] }], self_review: { baseline_tests_intact, no_untested_clauses, boundary_and_fault_paths_checked } }), or JSON/text notes for 'plan'. In a matrix, copy each case the spec lists as its own edge_or_fault_cases entry, in the spec's words, and add one for each 'never' or 'zero X' rule. Certify a row only when each of its cases has its own passing check in verified_cases pointing to an existing test_file and test_name executed by last_run_command.",
	}),
});

const completeBuildParameters = Type.Object({
	summary: Type.String({
		description:
			"Done-Done summary mapping delivered file changes to every requirement.",
	}),
	tests_run: Type.Optional(
		Type.Array(Type.String(), {
			description: "Exact verification commands executed and observed passing.",
		}),
	),
	notes: Type.Optional(
		Type.String({
			description: "Optional residual caveats or follow-up notes.",
		}),
	),
	fixed_findings: Type.Optional(
		Type.Array(Type.Number(), {
			description:
				"After a needs-fix review with several findings, the 1-based numbers of the findings that your changes fix (e.g. [2, 3]). Prose in summary never closes findings.",
		}),
	),
	rejected_findings: Type.Optional(
		Type.Array(
			Type.Object({
				finding: Type.Number({ description: "Number of the finding in the review message." }),
				requirement: Type.Optional(Type.String({
					description: "The requirement it contradicts, in the exact words of the spec or the user.",
				})),
				evidence: Type.Optional(Type.String({
					description: "For a factual error, cite path:line: exact source text (at least 8 characters from that line).",
				})),
			}),
			{
				description:
					"After a needs-fix review, give structured entries with finding and either requirement or evidence for each rejected finding. Prose in summary never closes findings. The user sees each rejection.",
			},
		),
	),
	ruled_out_siblings: Type.Optional(
		Type.Array(Type.String(), {
			description:
				"Optional checkout-relative paths from earlier multi-file searches that you inspected around the matched lines (or cited via path:line in notes) and confirmed consume the updated result safely.",
		}),
	),
	reconciled_baseline_tests: Type.Optional(
		Type.Array(
			Type.Object({
				test_file: Type.String({
					description: "Repository-relative path to the modified HEAD test or fixture file.",
				}),
				case_name: Type.Optional(
					Type.String({
						description:
							"Specific baseline test case name when justifying a changed expectation on a previously failing case.",
					}),
				),
				spec_quote: Type.String({
					description:
						"Exact verbatim quote from the specification or user request requiring that baseline expectation change.",
				}),
				before_after: Type.Optional(
					Type.String({
						description:
							"Specific before -> after consequence on that existing HEAD fixture explaining why the quoted clause mandates changing its expected output rather than preserving existing behavior.",
					}),
				),
			}),
			{
				description:
					"Optional requirement-backed justifications when the specification explicitly requires changing an existing HEAD test expectation (include before_after stating the specific before -> after consequence on that case).",
			},
		),
	),
});

const reviewFindingSchema = Type.Object({
	id: Type.Optional(Type.String({ description: "Stable finding identifier (e.g. F1)." })),
	severity: StringEnum(["HIGH", "MED", "LOW"] as const, {
		description: "Finding severity: HIGH, MED, or LOW.",
	}),
	category: Type.Optional(
		Type.String({
			description:
				"Category such as correctness, security, perf, simplification, guardrail, or evidence.",
		}),
	),
	file: Type.String({ description: "Repository-relative path to the affected file." }),
	symbol: Type.Optional(
		Type.String({ description: "Nearest stable function, class, or export anchor." }),
	),
	line: Type.Optional(Type.Number({ description: "1-based line number for display." })),
	actionable: Type.Optional(
		Type.Boolean({
			description: "Whether this finding blocks approval (triggers needs-fix).",
		}),
	),
	title: Type.Optional(Type.String({ description: "Short concrete defect title." })),
	summary: Type.Optional(Type.String({ description: "Concise defect summary." })),
	detail: Type.Optional(Type.String({ description: "Detailed technical analysis." })),
	explanation: Type.Optional(Type.String({ description: "Concrete harm explanation." })),
	evidence: Type.Optional(
		Type.String({
			description: "Observed code or live probe output demonstrating the defect.",
		}),
	),
	correction: Type.Optional(
		Type.String({ description: "Minimal concrete fix required." }),
	),
	description: Type.Optional(
		Type.String({ description: "Alternative detailed defect description." }),
	),
});

const completeReviewParameters = Type.Object({
	verdict: StringEnum(["pass", "needs-fix"] as const, {
		description: "Final audit verdict: 'pass' or 'needs-fix'.",
	}),
	findings: Type.Array(reviewFindingSchema, {
		description: "Structured findings with concrete evidence and harm.",
	}),
	limitations: Type.Optional(
		Type.Array(Type.String(), {
			description: "Scope, environment, or unexecuted-check boundaries.",
		}),
	),
	summary: Type.Optional(
		Type.String({
			description: "Concise overview of audited files, probes run, and verdict.",
		}),
	),
});

export function createModulatorExtension(options: ModulatorExtensionOptions = {}) {
	return function modulator(pi: ExtensionAPI) {
		requirePiVersion(piAgent.VERSION);
		// A session beside the user's gets its settings from `options.env`. The command line belongs to the user's.
		const env: Env = options.env ?? process.env;
		const argv = options.env ? [] : process.argv;
		let releaseGitEnv: (() => void) | null = null;

		// Register CLI flags (real values are read inside session_start, never inside the factory).
		pi.registerFlag("modulator-mode", {
			description: "Modulator v2 mode: active (default), silent, or off",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-stack", {
			description: "Comma-separated stack packs to load (e.g. typescript-node,elixir)",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-engine", {
			description: "Archived v1 only (deprecated), see docs/v1-compatibility.md. Default: v2",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-no-review", {
			description: "Disable the extra isolated Review calls, which use the build's model unless --modulator-review-model is set",
			type: "boolean",
			default: false,
		});
		pi.registerFlag("modulator-review-shell", {
			description: "Allow the isolated reviewer to run focused checks in its copy. Commands can access this machine and network.",
			type: "boolean",
			default: false,
		});
		pi.registerFlag("modulator-review-model", {
			description: "Model for the isolated review of a build, as provider/model (default: the build's model)",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-second-look", {
			description: "Second model, as provider/model[:thinking], that is asked once after the review of a build where the change may still be wrong (default: none)",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-witness", {
			description: "One or two models, as provider/model[:thinking] or self (the build's own model) separated by a comma, that test a finished build in a disposable copy and report only failures that Modulator reproduced. Replaces the self-review unless --modulator-review-model is set (default: none)",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-config", {
			description: "Path outside the checkout to a Modulator config.yaml file (empty turns user config off)",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-role", {
			description: "Modulator role: chat (v2 default), build, review, ambient (v1), or off",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-spec", {
			description: "Optional path to a compatible spec.md file",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-profile", {
			description: "Archived v1 only (deprecated), see docs/v1-compatibility.md",
			type: "string",
			default: "",
		});
		pi.registerFlag("modulator-sha256", {
			description: "Archived v1 only (deprecated), see docs/v1-compatibility.md",
			type: "string",
			default: "",
		});

		// Shared state
		let engineKind: EngineKind = "v2";
		let lastCtx: ExtensionContext | null = null;
		let activeSpec: AttachedSpec | null = null;
		let specError: string | null = null;

		// v2 runtime state
		let v2Role: V2Role = "chat";
		let v2Mode: V2Mode = "active";
		let v2Stacks: string[] | null = null; // Null when nobody chose, so detection applies.
		let v2AllowReviewCalls = true;
		let v2ReviewDepth = 0;
		let v2Registry: ReturnType<typeof createDefaultRegistry> | null = null;
		let v2TrustStore: ReturnType<typeof createTrustStore> | null = null;
		let v2RecordStore: ReturnType<typeof createRecordStore> | null = null;
		let v2EventStore: ReturnType<typeof createPiEventStore> | null = null;
		let v2Adapter: ReturnType<typeof createPiAdapter> | null = null;
		let v2Engine: ReturnType<typeof createEngine> | null = null;
		let v2Controller: ReturnType<typeof createPiHookController> | null = null;
		let v2Resolution: any = null;
		let v2Discovery: any = null;
		let v2ActivationError: string | null = null;
		let v2RecordsProblem: string | null = null; // Where and why this activation saves no records.
		let v2RecordsWarned = false; // Once per session, although packs can reload.
		let v2FinishAccepted = false;
		// Set while the build's completion tool waits, which is when a review can run.
		let reportReviewProgress: ((replies: number) => void) | null = null;
		let restoreRoleThinking: (() => void) | null = null;
		let explicitModelSuffix = false;
		let explicitReviewLevel = false;
		// Requirements of the matrix recorded for the current build; initial `v0` obligations are preserved across later matrix revisions.
		let v2MatrixIds: string[] = [];
		let v2MatrixRows: any[] = [];
		let v2InitialMatrixRows: any[] = [];
		let v2ReconciledObligations: any[] = [];
		let v2ReconciledBaselineTests: { test_file: string; spec_quote: string; diffDigest: string }[] = [];
		let v2LastCertification: any = null;
		let v2RejectedCertificationDrafts: any[] = [];
		let v2ReconstructedGateRefused = false;
		const resetV2ObligationLedger = () => {
			v2MatrixIds = [];
			v2MatrixRows = [];
			v2InitialMatrixRows = [];
			v2ReconciledObligations = [];
			v2ReconciledBaselineTests = [];
			v2LastCertification = null;
			v2RejectedCertificationDrafts = [];
			v2ReconstructedGateRefused = false;
		};
		let previousReviewPasses = 0;
		let v2Settings: ReturnType<typeof resolveSessionConfig> | null = null;
		let v2BuildDisabledRules: string[] | undefined;
		let v2UserConfigTold = false;
		const v2SessionNextSeq = new Map<string, number>();
		const v2StoredOutputs = new Map<string, Set<string>>();

		let shownStatus = ""; // The parts of the status line that change while the agent works.

		// Without a renderer, Pi hides these entries, so nothing would be gained by saving them.
		const canShowLines = typeof pi.registerEntryRenderer === "function";
		if (canShowLines) {
			pi.registerEntryRenderer<{ text?: string; summary?: boolean }>(ACTIVITY_ENTRY, (entry, _options, theme) =>
				entry.data?.summary || v2Settings?.notices === "on" ? new Text(theme.fg("dim", String(entry.data?.text ?? "")), 1, 0) : undefined);
		}

		/**
		 * Show text in the chat. Pi keeps custom entries out of the model's context. JSON and RPC output
		 * would carry them to a program, so only the terminal UI gets them.
		 */
		const showInChat = (text: string, metadata: { once?: string; onceKeys?: string[]; summary?: boolean } = {}) => {
			try {
				if (lastCtx?.mode !== "tui") return;
				pi.appendEntry(ACTIVITY_ENTRY, { text, ...metadata });
			} catch {
				// The line is not worth the tool result or finish that the caller still has to return.
			}
		};
		const showLine = (line: string, metadata?: { once?: string; onceKeys?: string[] }) => {
			if (canShowLines && v2Settings?.notices === "on") showInChat(line, metadata);
		};
		const wasShown = (ctx: ExtensionContext, once: string) => ctx.sessionManager.getEntries().some((entry) =>
			entry.type === "custom" && entry.customType === ACTIVITY_ENTRY && (entry.data as { once?: string })?.once === once);
		const activity = createActivityLog({
			show: (line, onceKeys) => {
				showLine(line, onceKeys?.length ? { onceKeys } : undefined);
			},
			describeRule: (id) => ruleDescriptions(v2Resolution?.activeRules)(id),
		});

		// v1 archived profile runtime state
		let v1Role: V1Role = "ambient";
		let v1ProfileSource = "deepseek-official-v2";
		let v1ExpectedSha256: string | null = null;
		let v1ShadowMode = false;
		let v1Loaded: LoadedProfileRecord | null = null;
		let v1ProfileError: string | null = null;
		let v1ModelMatched = false;
		let v1WarnedMismatch: string | null = null;
		let v1Session: ReturnType<typeof createModulatorSession> | null = null;
		let v1Turn1Sent = false;
		const v1CallEvents = new Map<string, object[]>();

		const getCacheDir = (): string => {
			try {
				return join(getAgentDir(), "modulator-cache");
			} catch {
				return join(tmpdir(), "pi-modulator-cache");
			}
		};

		const getSessionId = (ctx: ExtensionContext): string => {
			const raw =
				(ctx.sessionManager as { getSessionId?: () => string } | undefined)?.getSessionId?.() ??
				`pid-${process.pid}`;
			return String(raw).replace(/[^a-zA-Z0-9._:-]/g, "_") || `pid-${process.pid}`;
		};

		const effectiveEnv = (): Env => {
			if (options.env) return env;
			const configFlag = readModelFlag(pi, argv, "modulator-config");
			return configFlag !== null ? { ...env, MODULATOR_USER_CONFIG: configFlag } : env;
		};

		const getExplicitStateDir = (): string | undefined =>
			options.stateDir || env.MODULATOR_STATE_DIR?.trim();

		const getScratchDir = (ctx: ExtensionContext, label: string): string => {
			const safeId = getSessionId(ctx).replace(/[^a-zA-Z0-9._-]/g, "_");
			const root = checkoutRoot(ctx.cwd, effectiveEnv());
			if (options.scratchDir && isPathOutsideCheckout(options.scratchDir, root)) {
				return join(resolve(options.scratchDir), safeId);
			}
			const explicitStateDir = getExplicitStateDir();
			if (explicitStateDir) {
				const stateScratch = join(resolve(explicitStateDir), label, safeId);
				if (isPathOutsideCheckout(stateScratch, root)) {
					return stateScratch;
				}
			}
			try {
				const candidate = join(getAgentDir(), label, safeId);
				if (isPathOutsideCheckout(candidate, root)) {
					return candidate;
				}
			} catch {
				// fallback to tmpdir
			}
			return join(tmpdir(), `pi-${label}`, safeId);
		};

		const getStateDir = (): string => {
			const dir = getExplicitStateDir();
			return dir ? resolve(dir) : defaultStateDir({ env: effectiveEnv() });
		};

		const getTrustStorePath = (): string | undefined =>
			options.trustStorePath ? resolve(options.trustStorePath) : undefined;

		const getRecordsDir = (stateDir: string): string =>
			options.recordsDir ? resolve(options.recordsDir) : defaultRecordsDir(stateDir);

		const getEventsDir = (stateDir: string, capture: boolean): string | null => {
			if (options.eventsDir) return resolve(options.eventsDir);
			return capture ? defaultEventsDir(stateDir) : null;
		};

		// ---------------- Status & Tool Synchronization ----------------

		const describeV1Profile = (): string => {
			if (v1ProfileSource === "off") return "off";
			if (v1ProfileError) return `error (${v1ProfileError})`;
			if (!v1Loaded) return "none";
			const shortSha = v1Loaded.sha256.slice(0, 12);
			const cacheTag = v1Loaded.fromCache ? ", cached" : "";
			const matchTag = v1ModelMatched ? "matched" : "unmatched for current model";
			return `${v1Loaded.profile.profile_id} v${v1Loaded.profile.version ?? "?"} (sha256:${shortSha}…${cacheTag}, ${matchTag})`;
		};

		/** The parts of the status line that change while the agent works. */
		const describeWork = () => {
			const state = v2Controller?.getState?.();
			const holding = new Set(v2Resolution?.activeRules?.filter(({ rule }: any) => rule.if_ignored).map(({ rule }: any) => rule.id));
			const open = state && v2Mode === "active"
				? v2Engine?.getOpenObligations(state.sessionId).filter(({ rule_id: id }: any) => holding.has(id)).length ?? 0 : 0;
			return { role: roleAndPhase(v2Role, state?.phase ?? v2Role), open };
		};

		/** Show what the last event did: one line in the chat, and the status line if it changed. */
		const refreshWorkStatus = (ctx: ExtensionContext) => {
			if (JSON.stringify(describeWork()) !== shownStatus) showStatus(ctx);
		};

		const showStatus = (ctx: ExtensionContext) => {
			if (!ctx.hasUI) return;
			if (engineKind === "v2") {
				if (v2Mode === "off") {
					ctx.ui.setStatus("modulator", "modulator: off");
					return;
				}
				if (v2Role === "chat") {
					shownStatus = "";
					ctx.ui.setStatus("modulator", undefined);
					return;
				}
				const work = describeWork();
				shownStatus = JSON.stringify(work);
				const modeTag = v2Mode === "silent" ? " [silent]" : "";
				const reviewTag = v2AllowReviewCalls ? "" : " [no-review]";
				const activeCount = v2Resolution?.activeRules?.length ?? 0;
				const warnTag = v2Resolution?.warnings?.length ? ` · ${v2Resolution.warnings.length}warn` : "";
				const errTag = v2ActivationError ? " [error]" : "";
				const openTag = work.open ? ` · ${work.open} ${work.open === 1 ? "check" : "checks"} open` : "";
				const specTag = activeSpec ? ` · spec:${activeSpec.requirementCount}req` : "";
				ctx.ui.setStatus(
					"modulator",
					`modulator: ${work.role}${modeTag}${reviewTag}${openTag} · ${activeCount}rules${warnTag}${errTag}${specTag}`,
				);
				return;
			}

			if (v1Role === "off") {
				ctx.ui.setStatus("modulator", "modulator: off");
				return;
			}
			const shadowTag = v1ShadowMode ? " [shadow]" : "";
			const profileTag =
				v1Loaded && v1ModelMatched
					? v1Loaded.profile.profile_id
					: v1ProfileSource === "off"
						? "profile:off"
						: "unmatched";
			const specTag = activeSpec ? ` · spec:${activeSpec.requirementCount}req` : "";
			ctx.ui.setStatus(
				"modulator",
				`modulator: ${v1Role}${shadowTag} · ${profileTag}${specTag}`,
			);
		};

		const reviewTools = options.reviewShell ? [...REVIEW_TOOLS, "bash"] : REVIEW_TOOLS;
		const syncActiveTools = () => {
			if (engineKind === "v2" && v2ReviewDepth > 0) {
				pi.setActiveTools(v2Controller && v2Mode === "active" ? [...reviewTools] : []);
				return;
			}
			const allToolNames = new Set(pi.getAllTools().map((tool) => tool.name));
			const current = pi
				.getActiveTools()
				.filter(
					(name) =>
						!(ALL_MODULATOR_TOOLS as readonly string[]).includes(name),
				);

			const effectiveRole =
				engineKind === "v2"
					? (v2Mode === "off" || !v2Controller ? "off" : v2Role)
					: v1Role;

			if (
				engineKind === "v1" &&
				effectiveRole !== "off" &&
				!isTruthyEnv(env.PI_MODULATOR_PRESERVE_TOOLS)
			) {
				for (const name of DISCOVERY_TOOLS) {
					if (allToolNames.size === 0 || allToolNames.has(name)) {
						current.push(name);
					}
				}
			}

			if (effectiveRole === "build") {
				for (const name of BUILD_CONTRACT_TOOLS) {
					if (allToolNames.size === 0 || allToolNames.has(name)) {
						current.push(name);
					}
				}
			} else if (effectiveRole === "review") {
				for (const name of REVIEW_CONTRACT_TOOLS) {
					if (allToolNames.size === 0 || allToolNames.has(name)) {
						current.push(name);
					}
				}
			}

			pi.setActiveTools([...new Set(current)]);
		};

		// ---------------- Spec Loading ----------------

		const loadSpecFile = async (
			ctx: ExtensionContext,
			rawPath: string,
		): Promise<boolean> => {
			const cleaned = normalizePathArg(rawPath);
			if (!cleaned) {
				activeSpec = null;
				specError = null;
				return true;
			}
			const absPath = isAbsolute(cleaned) ? cleaned : resolve(ctx.cwd, cleaned);
			try {
				const markdown = await readFile(absPath, "utf8");
				const realPath = await realpath(absPath).catch(() => null);
				activeSpec = { ...parseSpecMarkdown(markdown, absPath), markdown, realPath };
				specError = null;
				return true;
			} catch (error) {
				activeSpec = null;
				specError = (error as Error).message;
				if (ctx.hasUI) {
					ctx.ui.notify(`modulator: failed to read spec '${cleaned}': ${specError}`, "error");
				}
				return false;
			}
		};

		// ---------------- V2 Engine Initialization & Rebuild ----------------

		// Without a UI, stdout can carry JSON lines, so messages go to stderr. A session with its own env runs
		// inside another one, whose terminal display such a line would break.
		const tell = (ctx: ExtensionContext, message: string, level: "warning" | "error") => {
			if (ctx.hasUI) ctx.ui.notify(message, level);
			else if (!options.env) process.stderr.write(message + "\n");
		};
		const warn = (ctx: ExtensionContext, message: string) => tell(ctx, message, "warning");

		/** Tell the user once per session, when a build starts, which of their own settings cannot be used. */
		const tellUserConfigProblems = (ctx: ExtensionContext) => {
			if (v2UserConfigTold || v2Role !== "build" || v2Mode !== "active") return;
			v2UserConfigTold = true;
			for (const warning of v2Settings?.warnings ?? []) warn(ctx, `modulator: ${warning}.`);
			if (getWitnessSetting() && !getWitnessModels().length) {
				warn(ctx, "modulator: the witness check is off, because its setting is not one or two provider/model[:thinking] or self names separated by a comma.");
			}
		};

		const reviewShellEnabled = (): boolean => Boolean(v2Settings?.reviewShell);
		const getReviewModel = () => v2Settings?.models.review ?? null;
		const getSecondLookModel = () => v2Settings?.models.secondLook ?? null;
		const getWitnessSetting = () => v2Settings?.models.witness ?? null;
		const getWitnessModels = (): string[] => parseWitnessModels(getWitnessSetting()) ?? [];
		// The active rules already leave out those that do not run on this model.
		const canSelfReview = (): boolean =>
			Boolean(v2Adapter?.getAllowReviewCalls() && v2Resolution.activeRules.some(({ rule }: any) => rule.do.review));

		/** Tell the user once per session, when a build starts, that it can start a billed review. */
		const tellReviewBilled = (ctx: ExtensionContext) => {
			if (engineKind !== "v2" || !v2Controller || v2Role !== "build" || v2Mode !== "active" || v2ReviewDepth > 0) return;
			// The witness check is a choice of the user, and it replaces the review of the build's own model.
			if (!canSelfReview() || (getWitnessModels().length && !getReviewModel())) return;
			const told = ctx.sessionManager.getEntries().some((entry) => entry.type === "custom" &&
				entry.customType === CHAT_NOTICE_ENTRY && (entry.data as { reviews?: boolean })?.reviews);
			if (told || wasShown(ctx, "review")) return;
			showLine(activityLine("this build can run two self-reviews and up to two more to check repairs. Your provider bills each review. Use /modulator review-off to skip reviews"), { once: "review" });
		};

		const stopV2 = () => {
			if (v2Adapter && v2Controller) {
				const st = v2Controller.getState();
				const sid = st.sessionId;
				v2Controller.endExtraChecks();
				v2SessionNextSeq.set(sid, Math.max(v2SessionNextSeq.get(sid) ?? 0, st.seq));
				previousReviewPasses += v2Adapter.getSessionAccounting(sid).reviewPasses;
				v2Controller.abandonPending("Session ended or packs changed before delivery");
			}
			v2Controller = null;
			v2Engine = null;
			v2Adapter = null;
			clearWorkloadThinking();
		};

		// A review child already received the parent's final choice via --thinking.
		const applyV2WorkloadThinking = (ctx: ExtensionContext | null, workload: "build" | "review") => {
			if (!ctx?.model || v2ReviewDepth > 0 || v2Mode !== "active" || typeof pi.setThinkingLevel !== "function") return null;
			// The direct model suffix also governs builds entered after startup, e.g. from chat.
			if (workload === "build" ? explicitModelSuffix : explicitReviewLevel) return null;
			const current = pi.getThinkingLevel();
			const resolved = resolveWorkloadThinking(formatModelLabel(ctx.model), workload, current);
			if (!resolved.changed || !resolved.thinking) return null;
			pi.setThinkingLevel(resolved.thinking as ThinkingLevelName);
			const applied = pi.getThinkingLevel();
			// Pi clamps to model capabilities. Preserve any later manual change.
			return () => {
				if (current !== applied && pi.getThinkingLevel() === applied) pi.setThinkingLevel(current);
			};
		};

		const clearWorkloadThinking = () => {
			restoreRoleThinking?.();
			restoreRoleThinking = null;
		};

		const syncRoleThinking = (ctx: ExtensionContext) => {
			clearWorkloadThinking();
			if (v2Controller && (v2Role === "build" || v2Role === "review")) {
				restoreRoleThinking = applyV2WorkloadThinking(ctx, v2Role);
			}
		};

		const configureV2 = async (
			ctx: ExtensionContext,
			{ explicitMode = null, switchedFromChat = false }: { explicitMode?: V2Mode | null; switchedFromChat?: boolean } = {},
		) => {
			lastCtx = ctx;
			v2FinishAccepted = false;
			v2ActivationError = null;
			v2RecordsProblem = null;
			const sessionEnv = effectiveEnv();
			const settings = v2Settings = resolveSessionConfig({
				adapterId: "pi",
				cwd: ctx.cwd,
				checkout: checkoutRoot(ctx.cwd),
				env: sessionEnv,
				// An isolated review gets the settings of its build. See `runPiSubsessionReview`.
				useUserConfig: v2ReviewDepth === 0,
				cliFlags: {
					mode: explicitMode,
					review: readModelFlag(pi, argv, "modulator-review-model"),
					secondLook: readModelFlag(pi, argv, "modulator-second-look"),
					witness: readModelFlag(pi, argv, "modulator-witness"),
					reviewShell: pi.getFlag("modulator-review-shell") === true ? true : null,
					disabledRules: options.disabledRules,
				},
			});

			const stateDir = getStateDir();
			const trustStorePath = getTrustStorePath();
			const recordsDir = getRecordsDir(stateDir);
			const eventsDir = getEventsDir(stateDir, settings.captureEvents);
			const scratchDir = getScratchDir(ctx, "modulator-v2-scratch");
			const modelLabel = formatModelLabel(ctx.model);
			const sessionId = getSessionId(ctx);

			v2Registry = createDefaultRegistry();
			v2TrustStore = createTrustStore({ storePath: trustStorePath, stateDir });
			if (!options.inheritBehavioralOverrides) {
				loadBehavioralProfileOverrides(
					checkoutRoot(ctx.cwd),
					sessionEnv,
					(msg: string) => warn(ctx, `modulator: ${msg}`),
					{ setting: settings.behavioralProfiles },
				);
			}
			const modelProfiles = options.modelProfiles ??
				loadModelProfiles("pi", checkoutRoot(ctx.cwd), v2Registry, sessionEnv);

			const candidatePack = studyCandidatePack(sessionEnv);
			const discovered = discoverPacks({
				...(candidatePack ? { extraPackPaths: [candidatePack] } : {}),
				...(options.packsDir ? { packsDir: options.packsDir } : {}),
				repoPath: ctx.cwd,
				stacks: v2Stacks ?? [],
				opinions: settings.opinions,
				// The stack rules run only in build, so an isolated reviewer has no use for them.
				detectStacks: v2Stacks === null && v2ReviewDepth === 0,
				registry: v2Registry,
				includeFailedTeamPacks: true,
			});
			if (candidatePack) rmSync(candidatePack, { force: true });
			const effectivePreset = options.preset ?? "default";
			const study = piStudyOptions({ stateDir, cwd: ctx.cwd, env: sessionEnv, preset: effectivePreset });
			const budgets = structuredClone(discovered.config?.budgets ?? {});
			const baseAllowReviewCalls = v2AllowReviewCalls &&
				(budgets?.retries?.max_review_passes_per_session ?? 1) > 0 &&
				(budgets?.retries?.max_review_depth ?? 1) > 0;
			// A session can enter build from chat or review without restarting the engine.
			const quietBuild = !study && effectivePreset === "quiet" && v2ReviewDepth === 0;
			v2BuildDisabledRules = quietBuild
				? resolveQuietBuildDisabledRules(discovered.packs, settings.disabledRules)
				: undefined;
			const studyPreset = study
				? study.applyPreset({
					packs: discovered.packs,
					disabledRules: settings.disabledRules,
					allowReviewCalls: baseAllowReviewCalls,
				})
				: { disabledRules: settings.disabledRules, allowReviewCalls: baseAllowReviewCalls && !quietBuild };
			const effectiveDisabledRules = studyPreset.disabledRules;
			const repairPackDigest = reserveRepairReview(discovered.packs);
			v2Discovery = discovered;

			v2Mode = settings.mode as V2Mode;

			// A subsession may check its disposable copy. Protect the original checkout too.
			const heartbeatPath = join(stateDir, "heartbeat");
			// What the extra sessions of the checks take from this one. Read it when a check starts,
			// because the user can change the model.
			const piHost = () => ({
				piAgent,
				modelRegistry: ctx.modelRegistry,
				currentModel: ctx.model,
				heartbeatPath: isPathOutsideCheckout(heartbeatPath, checkoutRoot(ctx.cwd)) ? heartbeatPath : null,
			});
			const reviewModel = getReviewModel();
			const reviewer = reviewModel ? splitThinking(reviewModel) : null;
			const currentReviewAuditBlock = (reviewParams?: any) => {
				const currentModelLabel = formatModelLabel(ctx.model);
				const rawBlocks: string[] = [];
				const activeAuditGuards: string[] = [];
				const pushAudit = (guardId: string, blockText: string) => {
					if (!blockText) return;
					activeAuditGuards.push(guardId);
					rawBlocks.push(blockText);
				};
				const blocks = {
					push(blockText: string) {
						if (!blockText) return;
						if (/^Contradictory\b/i.test(blockText)) activeAuditGuards.push("contradictory-evidence-ledger");
						else if (/^(?:Pre-review|\[late-edit-branch-scope-gap\])/i.test(blockText)) activeAuditGuards.push("pre-review-probe-ratchet");
						else if (/^(?:Workbench|\[workbench-soft-failure)/i.test(blockText)) activeAuditGuards.push("workbench-soft-failure-guard");
						rawBlocks.push(blockText);
					},
					join: (sep: string) => rawBlocks.join(sep),
				};
				const retractionAuditOn = isGuardEnabled("certification-retraction-audit", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				});
				if (isGuardEnabled("immutable-obligation-ledger", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				})) {
					const controllerState = v2Controller?.getState?.();
					const evidence = controllerState?.verificationEvidence;
					const ledger = reconstructVerificationLedger({
						initialMatrixRows: v2InitialMatrixRows,
						currentMatrixRows: v2MatrixRows,
						reconciledObligations: v2ReconciledObligations,
						cwd: ctx.cwd,
						baseRef: controllerState?.reviewBaseSha ?? "HEAD",
						certification: v2LastCertification,
						workbenchDir: evidence?.workbenchDir ?? null,
						passingCommands: evidence?.passingCommands ?? [],
						passingCommandsSinceLastEdit: evidence?.passingCommandsSinceLastEdit ?? [],
						editedPaths: evidence?.editedPaths ?? [],
						specText: activeSpec?.markdown ?? null,
						patchRevision: controllerState?.lastObservedRevision ?? null,
					});
					const obBlock = formatObligationEvidenceAuditBlock(ledger, {
						certification: v2LastCertification,
						cwd: ctx.cwd,
						fanOutChallenge: isGuardEnabled("certification-fanout-challenge", {
							model: currentModelLabel,
							disabledRules: effectiveDisabledRules,
						}),
						rejectedDrafts: retractionAuditOn ? v2RejectedCertificationDrafts : [],
						specText: retractionAuditOn ? (activeSpec?.markdown ?? null) : null,
					});
					pushAudit("immutable-obligation-ledger", obBlock);
				} else if (isGuardEnabled("certification-semantic-audit", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				})) {
					const certBlock = formatCertificationAuditBlock(v2LastCertification, v2MatrixRows, ctx.cwd, {
						fanOutChallenge: isGuardEnabled("certification-fanout-challenge", {
							model: currentModelLabel,
							disabledRules: effectiveDisabledRules,
						}),
						rejectedDrafts: retractionAuditOn ? v2RejectedCertificationDrafts : [],
						specText: retractionAuditOn ? (activeSpec?.markdown ?? null) : null,
					});
					pushAudit("certification-semantic-audit", certBlock);
				}
				if (isGuardEnabled("contradictory-evidence-ledger", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				})) {
					const ceSnapshot = v2Controller?.evaluateContradictoryEvidence?.({
						remainingGaps: reviewParams?.remainingGaps ?? null,
						reconciledTestFiles: v2ReconciledBaselineTests,
					});
					const ceBlock = formatContradictoryEvidenceAuditBlock(ceSnapshot, {
						specText: activeSpec?.markdown ?? "",
					});
					if (ceBlock) blocks.push(ceBlock);
				}
				const probeRatchetOn = isGuardEnabled("pre-review-probe-ratchet", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				});
				const probeDriftAuditOn = isGuardEnabled("probe-drift-review-audit", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				});
				if (probeRatchetOn || probeDriftAuditOn) {
					const prBlock = formatProbeRatchetAuditBlock(v2Controller?.evaluateProbeRatchet?.(), {
						includeSetupChanges: probeDriftAuditOn,
					});
					pushAudit(probeRatchetOn ? "pre-review-probe-ratchet" : "probe-drift-review-audit", prBlock);
				}
				if (isGuardEnabled("workbench-soft-failure-guard", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				})) {
					const wsfBlock = formatWorkbenchSoftFailureAuditBlock(
						v2Controller?.evaluateWorkbenchSoftFailures?.(),
					);
					if (wsfBlock) blocks.push(wsfBlock);
				}
				if (isGuardEnabled("sibling-search-tracker", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				})) {
					const ssBlock = formatSiblingSearchAuditBlock(v2Controller?.evaluateSiblingSearch?.());
					pushAudit("sibling-search-tracker", ssBlock);
				}
				const guardOptions = { model: currentModelLabel, disabledRules: effectiveDisabledRules };
				const integrity = isGuardEnabled("verification-integrity", guardOptions);
				const breadth = isGuardEnabled("repetitive-new-test-breadth", guardOptions);
				if (integrity || breadth) {
					const snapshot = v2Controller?.evaluateVerificationIntegrity?.();
					if (integrity) {
						pushAudit("verification-integrity", formatVerificationIntegrityAuditBlock(snapshot, { breadth: false }));
					}
					if (breadth) {
						pushAudit("repetitive-new-test-breadth", formatVerificationIntegrityAuditBlock(snapshot, { integrity: false }));
					}
				}
				if (isGuardEnabled("discovered-path-radar", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				})) {
					const dpBlock = formatDiscoveredPathAuditBlock(v2Controller?.evaluateDiscoveredPathRadar?.());
					pushAudit("discovered-path-radar", dpBlock);
				}
				if (isGuardEnabled("falsification-contract-audit", guardOptions)) {
					const activeRows = v2MatrixRows.length > 0 ? v2MatrixRows : v2InitialMatrixRows;
					const fcBlock = formatFalsificationContractAuditBlock(
						v2Controller?.evaluateFalsificationContracts?.({
							specText: activeSpec?.markdown ?? null,
							matrixRows: activeRows,
						}),
					);
					pushAudit("falsification-contract-audit", fcBlock);
				}
				if (isGuardEnabled("representation-consumer-sweep", guardOptions)) {
					const rcBlock = formatRepresentationConsumerAuditBlock(
						v2Controller?.evaluateRepresentationConsumers?.(),
					);
					pushAudit("representation-consumer-sweep", rcBlock);
				}
				if (isGuardEnabled("context-variation-falsification", guardOptions)) {
					const cvBlock = formatContextVariationAuditBlock(
						v2Controller?.evaluateContextVariation?.(),
					);
					pushAudit("context-variation-falsification", cvBlock);
				}
				if (isGuardEnabled("test-setup-weakening-audit", guardOptions)) {
					const swBlock = formatSetupWeakeningAndMaskingAuditBlock(
						v2Controller?.evaluateSetupWeakening?.(),
					);
					pushAudit("test-setup-weakening-audit", swBlock);
				}
				if (isGuardEnabled("convergent-path-agreement", guardOptions)) {
					const cpBlock = formatConvergentPathAuditBlock(
						v2Controller?.evaluateConvergentPaths?.(),
					);
					pushAudit("convergent-path-agreement", cpBlock);
				}
				if (isGuardEnabled("snapshot-rollback-fidelity", guardOptions)) {
					const srBlock = formatSnapshotRollbackAuditBlock(
						v2Controller?.evaluateSnapshotRollback?.(),
					);
					pushAudit("snapshot-rollback-fidelity", srBlock);
				}
				if (isGuardEnabled("evaluator-registration-parity", guardOptions)) {
					const epBlock = formatEvaluatorParityAuditBlock(
						v2Controller?.evaluateEvaluatorParity?.(),
					);
					pushAudit("evaluator-registration-parity", epBlock);
				}
				if (isGuardEnabled("recursion-cutoff-audit", guardOptions)) {
					const rcAuditBlock = formatRecursionCutoffAuditBlock(
						v2Controller?.evaluateRecursionCutoff?.(),
					);
					pushAudit("recursion-cutoff-audit", rcAuditBlock);
				}
				if (isGuardEnabled("expected-output-format-validity", guardOptions)) {
					const eofAuditBlock = formatExpectedOutputFormatAuditBlock(
						v2Controller?.evaluateExpectedOutputFormat?.(),
					);
					pushAudit("expected-output-format-validity", eofAuditBlock);
				}
				if (isGuardEnabled("sibling-continuation-audit", guardOptions)) {
					const scAuditBlock = formatSiblingContinuationAuditBlock(
						v2Controller?.evaluateSiblingContinuation?.(),
					);
					pushAudit("sibling-continuation-audit", scAuditBlock);
				}
				if (isGuardEnabled("container-inheritance-audit", guardOptions)) {
					const ciAuditBlock = formatContainerInheritanceAuditBlock(
						v2Controller?.evaluateContainerInheritance?.(),
					);
					pushAudit("container-inheritance-audit", ciAuditBlock);
				}
				if (isGuardEnabled("partial-load-write-set-audit", guardOptions)) {
					const plAuditBlock = formatPartialLoadWriteSetAuditBlock(
						v2Controller?.evaluatePartialLoadWriteSet?.(),
					);
					pushAudit("partial-load-write-set-audit", plAuditBlock);
				}
				if (isGuardEnabled("boundary-purity-audit", guardOptions)) {
					const bpAuditBlock = formatBoundaryPurityAuditBlock(
						v2Controller?.evaluateBoundaryPurity?.({ specText: activeSpec?.markdown ?? null }),
					);
					pushAudit("boundary-purity-audit", bpAuditBlock);
				}
				if (isGuardEnabled("exception-and-cached-delegate-audit", guardOptions)) {
					const ecAuditBlock = formatExceptionAndCachedDelegateAuditBlock(
						v2Controller?.evaluateExceptionAndCachedDelegate?.(),
					);
					pushAudit("exception-and-cached-delegate-audit", ecAuditBlock);
				}
				if (isGuardEnabled("lifecycle-and-provenance-audit", guardOptions)) {
					const lpAuditBlock = formatLifecycleAndProvenanceAuditBlock(
						v2Controller?.evaluateLifecycleAndProvenance?.(),
					);
					pushAudit("lifecycle-and-provenance-audit", lpAuditBlock);
				}
				if (isGuardEnabled("post-f0-preservation-audit", guardOptions)) {
					const pfpAuditBlock = formatPostF0PreservationAuditBlock(
						v2Controller?.evaluatePostF0Preservation?.(),
					);
					pushAudit("post-f0-preservation-audit", pfpAuditBlock);
				}
				if (isGuardEnabled("hidden-symbol-and-reason-pair-audit", guardOptions)) {
					const hsrAuditBlock = formatHiddenSymbolAndReasonPairAuditBlock(
						v2Controller?.evaluateHiddenSymbolAndReasonPair?.(),
					);
					pushAudit("hidden-symbol-and-reason-pair-audit", hsrAuditBlock);
				}
				if (isGuardEnabled("external-consumer-contract-audit", guardOptions)) {
					const eccAuditBlock = formatExternalConsumerContractAuditBlock(
						v2Controller?.evaluateExternalConsumerContract?.(),
					);
					pushAudit("external-consumer-contract-audit", eccAuditBlock);
				}
				if (isGuardEnabled("independent-observer-review-audit", guardOptions)) {
					const ioAuditBlock = formatIndependentObserverAuditBlock(
						v2Controller?.evaluateIndependentObserver?.(),
					);
					pushAudit("independent-observer-review-audit", ioAuditBlock);
				}
				if (isGuardEnabled("requirement-interaction-gate", {
					model: currentModelLabel,
					disabledRules: effectiveDisabledRules,
				})) {
					const activeRows = v2MatrixRows.length > 0 ? v2MatrixRows : v2InitialMatrixRows;
					const icBlock = formatInteractionCoverageAuditBlock(
						v2Controller?.evaluateInteractionCoverage?.({ matrixRows: activeRows }),
					);
					pushAudit("requirement-interaction-gate", icBlock);
				}
				const joined = blocks.join("\n\n");
				study?.hooks.onReviewAudit?.({
					guards: activeAuditGuards,
					bytes: Buffer.byteLength(joined, "utf8"),
				});
				return joined;
			};
			const runReview = options.reviewRunner ?? ((params: any) => {
				const buildThinking = pi.getThinkingLevel();
				const isFollowUpPass = Boolean(
					params?.followUp ||
					params?.hasRepairs ||
					(Array.isArray(params?.priorFindings) && params.priorFindings.length > 0) ||
					(typeof params?.reviewPass === "number" && params.reviewPass >= 2),
				);
				const shellEnabled = reviewShellEnabled();
				const invoke = !isFollowUpPass && !shellEnabled ? runParallelDualReview : runPiSubsessionReview;
				return Promise.resolve(invoke({
					...piHost(), createExtension: createModulatorExtension,
					piAi: { isContextOverflow, isRetryableAssistantError },
					...params, disabledRules: effectiveDisabledRules, ...(reviewer ? { model: reviewer.model } : {}),
					createReviewShell: shellEnabled ? createReviewShell : undefined,
					thinkingForModel: (model: ExtensionContext["model"]) =>
						resolveWorkloadThinking(formatModelLabel(model), "review", buildThinking, {
							explicitThinking: reviewer?.thinking ?? null,
						}).thinking,
					stateDir, recordsDir, eventsDir, modelProfiles,
					task: buildReviewTask(activeSpec, ctx, undefined, currentReviewAuditBlock(params)),
				})).then((res: any) => {
					if (res && (res.prepacked_diff || res.parallel_merge)) {
						study?.hooks.onReviewTelemetry?.({
							prepacked_diff: res.prepacked_diff ?? null,
							parallel_merge: res.parallel_merge ?? null,
						});
					}
					return res;
				});
			});
			const reviewRunner = (params: any) => {
				activity.reviewStarted();
				let replies = 0;
				return runReview({
					...params,
					onUsage(usage: any) {
						params.onUsage?.(usage);
						replies += 1;
						reportReviewProgress?.(replies);
					},
				});
			};
			const warnSameModel = (check: string, reference: string, buildModel: string) => {
				// A program reads JSON output, for example the parent of a subagent.
				if (splitThinking(reference).model !== buildModel || (!ctx.hasUI && ctx.mode === "json")) return;
				warn(ctx, `modulator: the ${check} uses the build's model (${buildModel}). Another model gives a more independent check.`);
			};
			const secondLookModel = v2ReviewDepth > 0 ? null : getSecondLookModel();
			const secondLookRunner = secondLookModel && (async ({ buildModel, ...params }: any) => {
				if (ctx.sessionManager.getEntries().some((entry) => entry.type === "custom" && entry.customType === SECOND_LOOK_ENTRY)) return null;
				pi.appendEntry(SECOND_LOOK_ENTRY);
				warnSameModel("second look", secondLookModel, buildModel);
				return runPiSecondLook({
					...piHost(), ...params, disabledRules: effectiveDisabledRules, model: secondLookModel, thinking: pi.getThinkingLevel(),
					spec: activeSpec?.markdown ?? null, task: buildReviewTask(activeSpec, ctx),
				});
			});
			const witnessModels = v2ReviewDepth > 0 ? [] : getWitnessModels();
			// Kept in the session's own entries, so reloading or resuming it does not repeat a paid search.
			const searched = new Set<string>();
			for (const entry of ctx.sessionManager.getEntries()) {
				if (entry.type !== "custom" || entry.customType !== WITNESS_ENTRY) continue;
				const reference = (entry.data as { model?: string })?.model;
				if (typeof reference === "string") searched.add(splitThinking(reference).model);
			}
			const witness = witnessModels.length === 0 ? null : {
				models: witnessModels,
				replacesReview: !reviewModel,
				async search({ buildModel, model: reference, ...params }: any) {
					// The build's model can change during the session, so `self` is resolved at each search.
					const self = isSelfReference(reference);
					const model = resolveWitnessModel(reference, buildModel);
					if (!model) return { skipped: "Pi did not report the provider and model of the build" };
					const { model: name } = splitThinking(model);
					if (searched.has(name)) return null;
					searched.add(name);
					pi.appendEntry(WITNESS_ENTRY, { model });
					if (!self) warnSameModel("witness check", model, buildModel);
					const found: any = await findWitnesses({
						...params, model, scratchDir, thinking: pi.getThinkingLevel(), reviewDepth: v2ReviewDepth,
						task: buildReviewTask(activeSpec, ctx),
						runSearch: searchInSession(piHost()),
					});
					// The probes are outside the checkout. Let the agent read them in full.
					const readable = v2StoredOutputs.get(sessionId) ?? new Set<string>();
					for (const { path } of found.witnesses ?? []) readable.add(path);
					v2StoredOutputs.set(sessionId, readable);
					return found;
				},
				replay: (found: any, { root, baseSha, remainingMs, signal }: any) =>
					replayWitnesses(found, { root, baseSha, remainingMs, signal }),
			};
			const specVerifierCfg = v2ReviewDepth > 0
				? null
				: resolveSpecVerifierConfig(options.specVerifier ?? null);
			const specVerifier = !specVerifierCfg ? null : {
				mode: specVerifierCfg.mode,
				modelReference: specVerifierCfg.modelReference,
				async prepare({ buildModel, ctx: prepCtx, pendingPrompt, ...params }: any) {
					const model = resolveWitnessModel(specVerifierCfg.modelReference, buildModel);
					if (!model) return { status: "skipped", skipped: "Pi did not report the provider and model of the build" };
					const activeCtx = prepCtx ?? lastCtx ?? ctx;
					const prepared: any = await prepareSpecProbes({
						...params,
						model,
						buildModel,
						inspectCandidate: specVerifierCfg.mode === "finish",
						scratchDir,
						thinking: pi.getThinkingLevel(),
						reviewDepth: v2ReviewDepth,
						task: buildReviewTask(activeSpec, activeCtx, pendingPrompt),
						runSearch: searchInSession(piHost()),
					});
					const readable = v2StoredOutputs.get(sessionId) ?? new Set<string>();
					for (const { path } of prepared.probes ?? []) readable.add(path);
					v2StoredOutputs.set(sessionId, readable);
					return prepared;
				},
				evaluate: (prepared: any, { ctx: evalCtx, ...params }: any) =>
					evaluateSpecProbesAtFinish(prepared, {
						...params,
						task: buildReviewTask(activeSpec, evalCtx ?? lastCtx ?? ctx),
					}),
				replay: (heldState: any, { root, baseSha, remainingMs, signal }: any) =>
					replaySpecVerifierAfterRepair(heldState, { root, baseSha, remainingMs, signal }),
			};
			const probeCaps = buildPiAdapterCapabilities({
				budgets: { retries: { max_review_passes_per_session: REVIEW_LIMIT } },
			});

			const resolution = resolvePacks(discovered.packs, {
				registry: v2Registry,
				capabilities: probeCaps,
				trustStore: v2TrustStore,
				repoPath: ctx.cwd,
				interactive: Boolean(ctx.hasUI && process.stdin.isTTY),
				disabledRules: effectiveDisabledRules,
				disabledRulesSource: (id: string) =>
					settings.disabledRules.includes(id) ? settings.disabledRulesSource(id) : "study preset",
				model: modelLabel,
				repoBudgets: discovered.config?.budgets ?? null,
				sessionId,
			});
			v2Resolution = resolution;
			// Explain and configuration commands may resolve packs without activating chat.
			if (v2Role === "chat") {
				if (!discovered.ok || !resolution.ok) {
					throw new Error([...new Set([...discovered.errors, ...resolution.errors])].join("; ") || "Pack activation failed");
				}
				return;
			}

			const stopRecords = (err: unknown) => {
				v2RecordsProblem = `${recordsDir} (${(err as Error).message})`;
				// An isolated review uses the folder of its build, which reports the problem.
				if (v2RecordsWarned || v2ReviewDepth > 0) return;
				v2RecordsWarned = true;
				warn(ctx, `modulator: records are not being saved in ${v2RecordsProblem}. This does not stop the rules.`);
			};
			try {
				v2RecordStore = createRecordStore({
					stateDir,
					recordsDir,
					repoPath: checkoutRoot(ctx.cwd),
					provider: ctx.model?.provider ?? null,
					model: modelLabel,
					mode: v2Mode,
					onWriteError: stopRecords,
				});
			} catch (err) {
				v2RecordStore = null;
				stopRecords(err);
			}

			const warnEventCapture = (err: unknown) => {
				v2EventStore = null;
				warn(ctx, `modulator: local event store unavailable (${(err as Error).message})`);
			};
			v2EventStore = null;
			if (eventsDir && v2Mode !== "off") {
				try {
					v2EventStore = createPiEventStore({ stateDir, eventsDir, repoPath: ctx.cwd });
				} catch (err) {
					warnEventCapture(err);
				}
			}

			// Persist any fail-closed trust audit records (e.g. skipped unapproved team pack).
			if (v2Mode !== "off" && v2RecordStore && Array.isArray(resolution.auditRecords)) {
				for (const auditRec of resolution.auditRecords) {
					try {
						v2RecordStore.write({ ...auditRec, mode: v2Mode, role: v2Role });
					} catch {
						// best-effort audit write
					}
				}
			}

			// Surface clear warnings (e.g. skipped unapproved/changed team packs or clamped ceilings).
			if (ctx.hasUI && Array.isArray(resolution.warnings)) {
				for (const warning of resolution.warnings) {
					ctx.ui.notify(`modulator: ${warning}`, "warning");
				}
			}

			if (!discovered.ok || !resolution.ok) {
				const allErrors = [...new Set([...discovered.errors, ...resolution.errors])];
				throw new Error(allErrors.join("; ") || "Pack activation failed");
			}

			const effectiveBudgets = structuredClone(resolution.effectiveBudgets.effective);
			// A configured limit of zero turns reviews off. Read it before subtracting used passes.
			const allowReviewCalls = studyPreset.allowReviewCalls && v2AllowReviewCalls &&
				effectiveBudgets.retries.max_review_passes_per_session > 0 && effectiveBudgets.retries.max_review_depth > 0;
			effectiveBudgets.retries.max_review_passes_per_session = Math.max(
				0, effectiveBudgets.retries.max_review_passes_per_session - previousReviewPasses,
			);
			v2Adapter = createPiAdapter({
				cwd: ctx.cwd,
				scratchDir,
				registry: v2Registry,
				mode: v2Mode,
				allowReviewCalls,
				reviewRunner,
				hasPriorReview: previousReviewPasses > 0,
				budgets: effectiveBudgets,
				storedOutputs: v2StoredOutputs,
				attachedSpec: () => activeSpec,
				...(options.clock ? { clock: options.clock } : {}),
			});

			// Engine IDs restart on every activation. Scope persisted snapshots to
			// that activation while retaining the Pi session ID for export.
			const activation = randomUUID();
			const store = v2RecordStore;
			v2Engine = createEngine({
				modelProfiles: study ? [] : modelProfiles.filter(profile => !quietBuild || profile.target.role !== "build"),
				...enginePackOptions(discovered, resolution),
				buildDisabledRules: v2BuildDisabledRules,
				disabledRules: effectiveDisabledRules,
				...study?.engine,
				registry: v2Registry,
				capabilities: v2Adapter.getCapabilities(),
				recordSink: store && {
					readAll: store.readAll,
					write(record: any) {
						record.record_id = sha256Prefixed(activation + record.record_id);
						if (record.opportunity.obligation_id) {
							record.opportunity.obligation_id = sha256Prefixed(activation + record.opportunity.obligation_id);
						}
						store.write(record);
					},
				},
			});

			const activeUniversalReview = resolution.activeRules.some(
				(entry: any) => entry.pack_layer === "universal" && entry.rule?.id === "fresh-self-review",
			);
			const digestRoles = stackDigestRoles(resolution.activeRules);
			v2Controller = createPiHookController({
				...study?.hooks,
				scratchDir,
				// Both a completion tool and a plain final reply can start or finish a repair.
				onDecision: activity.decide,
				onOutcomes: activity.report,
				onToolResultActivity(outcomes: any[], noteTool: string | null) {
					activity.report(outcomes);
					if (noteTool) activity.note(noteTool);
					activity.flush();
				},
				onFinishResult(result: any) {
					study?.hooks.onFinishResult(result);
					activity.finish(result);
				},
				adapter: v2Adapter,
				engine: v2Engine,
				disabledRules: effectiveDisabledRules,
				buildDisabledRules: v2BuildDisabledRules,
				cwd: ctx.cwd,
				role: v2Role,
				mode: v2Mode,
				reviewDepth: v2ReviewDepth,
				eventSink: v2EventStore,
				onEventError: warnEventCapture,
				onUserSteer: (
					content: string,
					details?: { call_ids?: string[] },
				) => {
					pi.sendMessage(
						{
							customType: "modulator-reminder",
							content,
							display: false,
							...(details ? { details } : {}),
						},
						{ deliverAs: "steer" },
					);
				},
				retainEvents: false,
				observeElixir: Boolean(v2EventStore) || digestRoles.elixir.size > 0,
				observeTypeScript: Boolean(v2EventStore) || digestRoles.typescript.size > 0,
				fileRules: fileCheckRules(resolution.activeRules),
				stackRoles: v2EventStore ? null : new Set([...digestRoles.typescript, ...digestRoles.elixir, ...digestRoles.files]),
				repairReview: repairPackDigest && activeUniversalReview && previousReviewPasses === 0 ? {
					after: REGULAR_REVIEWS,
					packDigest: repairPackDigest,
				} : null,
				initialSeq: v2SessionNextSeq.get(sessionId) ?? 0,
				getActiveTools: () => pi.getActiveTools(),
				secondLookModel,
				secondLookRunner,
				witness,
				specVerifier,
				getSpecPath: v2ReviewDepth > 0 ? null : () => activeSpec?.realPath ?? activeSpec?.path ?? null,
				getSpecText: v2ReviewDepth > 0 ? null : () => activeSpec?.markdown ?? null,
				// The isolated reviewer of a build gets its context from that build.
				reviewBrief: v2ReviewDepth > 0 ? null : () => buildReviewBrief({
					cwd: ctx.cwd, specPath: activeSpec?.path, specFailed: Boolean(specError),
				}),
				...(options.clock ? { clock: options.clock } : {}),
			});

			await v2Controller.onSessionStart(
				{
					session_id: sessionId,
					role: v2Role,
					mode: v2Mode,
					model: ctx.model,
					allowReviewCalls,
					review_depth: v2ReviewDepth,
					...(switchedFromChat ? { switchedFromChat: true } : {}),
				},
				ctx,
			);
			if (v2BuildDisabledRules && v2Role === "build") refreshV2ExplainForModel(ctx);
			syncRoleThinking(ctx);
			study?.activated();
		};

		const initializeV2 = async (ctx: ExtensionContext, settings: { explicitMode: V2Mode | null; switchedFromChat?: boolean }) => {
			stopV2();
			v2Resolution = null;
			try {
				await configureV2(ctx, settings);
			} catch (err) {
				stopV2();
				v2ActivationError = (err as Error).message;
				tell(ctx, `modulator: pack activation failed: ${v2ActivationError}`, "error");
			}
			syncActiveTools();
			showStatus(ctx);
		};

		const refreshV2ExplainForModel = (ctx: ExtensionContext) => {
			if (!v2Settings || !v2Discovery || !v2Registry || !v2TrustStore || !v2Adapter) return;
			const settings = v2Settings;
			v2Resolution = resolvePacks(v2Discovery.packs, {
				registry: v2Registry,
				capabilities: v2Adapter.getCapabilities(),
				trustStore: v2TrustStore,
				repoPath: ctx.cwd,
				interactive: Boolean(ctx.hasUI && process.stdin.isTTY),
				disabledRules: v2Role === "build" && v2BuildDisabledRules ? v2BuildDisabledRules : settings.disabledRules,
				disabledRulesSource: (id: string) => settings.disabledRules.includes(id)
					? settings.disabledRulesSource(id) : "quiet preset",
				model: formatModelLabel(ctx.model),
				repoBudgets: v2Discovery.config?.budgets ?? null,
				sessionId: getSessionId(ctx),
			});
		};

		// ---------------- V1 Archived Profile Helpers ----------------

		const applyV1ThinkingCeiling = (ctx: ExtensionContext) => {
			const target = v1Session?.targetThinking?.() ?? null;
			const lower = lowerThinkingCeiling(pi.getThinkingLevel(), target);
			if (!lower) return;
			pi.setThinkingLevel(lower);
			if (ctx.hasUI) {
				ctx.ui.notify(
					`modulator: thinking lowered to ${lower} for ${v1Role} (${v1Loaded?.profile.profile_id ?? "profile"})`,
					"info",
				);
			}
		};

		const loadV1Profile = async (
			ctx: ExtensionContext,
			source: string,
			sha256: string | null,
		): Promise<boolean> => {
			v1ProfileSource = source.trim() || "off";
			v1ExpectedSha256 = sha256?.trim() || null;

			if (v1ProfileSource === "off") {
				v1Loaded = null;
				v1ProfileError = null;
				return true;
			}

			let resolvedSource = v1ProfileSource;
			if (
				!resolvedSource.includes("/") &&
				!resolvedSource.includes("\\") &&
				!resolvedSource.startsWith("http://") &&
				!resolvedSource.startsWith("https://")
			) {
				try {
					const candidatePath = bundledProfilePath(resolvedSource);
					if (candidatePath) resolvedSource = v1ProfileSource;
				} catch {
					// Let loadProfile report exact unknown-profile error.
				}
			}

			try {
				v1Loaded = await loadProfile({
					source: resolvedSource,
					expectedSha256: v1ExpectedSha256 ?? undefined,
					cacheDir: getCacheDir(),
					offline: isTruthyEnv(env.PI_OFFLINE),
				});
				v1ProfileError = null;
				return true;
			} catch (error) {
				v1Loaded = null;
				v1ProfileError = (error as Error).message;
				if (ctx.hasUI) {
					ctx.ui.notify(
						`modulator: failed to load profile '${v1ProfileSource}': ${v1ProfileError}`,
						"error",
					);
				}
				return false;
			}
		};

		// Sessions are rebuilt for role, spec and mode changes too, so remember the
		// profile/model pair already reported and warn again only when it changes.
		const warnV1ModelMismatch = (ctx: ExtensionContext) => {
			if (v1ModelMatched) v1WarnedMismatch = null;
			if (v1ModelMatched || !v1Loaded || v1Role === "off") return;
			const modelLabel = formatModelLabel(ctx.model);
			// Pi reports unknown/unknown until a model is configured.
			if (modelLabel === "unknown-model" || modelLabel === "unknown/unknown") return;
			const mismatch = `${v1Loaded.sha256} ${modelLabel}`;
			if (mismatch === v1WarnedMismatch) return;
			v1WarnedMismatch = mismatch;

			const expected = new Intl.ListFormat("en", { type: "disjunction" }).format(profileModels(v1Loaded.profile));
			warn(ctx, `modulator: v1 profile ${v1Loaded.profile.profile_id} does not match the current model ${modelLabel}, so none of its rules will run. It expects ${expected}.`);
		};

		const rebuildV1Session = (ctx: ExtensionContext) => {
			const model = ctx.model;
			v1ModelMatched = Boolean(
				v1Loaded?.profile &&
					model &&
					matchesModel(v1Loaded.profile, model.provider, model.id),
			);

			v1Session =
				v1Role === "off"
					? null
					: createModulatorSession({
							cwd: ctx.cwd,
							scratchDir: getScratchDir(ctx, "modulator-scratch"),
							role: v1Role,
							profile: v1ModelMatched && v1Loaded ? v1Loaded.profile : null,
							spec: activeSpec,
							difficulty: activeSpec?.difficulty ?? null,
							shadowMode: v1ShadowMode,
							env,
						});

			v1Turn1Sent = false;
			v1CallEvents.clear();
			syncActiveTools();
			if (v1Session) {
				applyV1ThinkingCeiling(ctx);
			}
			showStatus(ctx);
			warnV1ModelMismatch(ctx);
		};

		// ---------------- Status Formatting ----------------

		const untrackedStackLines = (): string[] =>
			Object.entries(v2Controller?.getState?.().untrackedStacks ?? {}).map(
				([stack, reason]) => `${stack} checks: off, because this project has ${reason}`,
			);

		const formatStatusReport = (ctx: ExtensionContext): string => {
			const modelLabel = formatModelLabel(ctx.model);
			if (engineKind === "v2") {
				const st = v2Controller?.getState?.();
				const packsSummary = (v2Resolution?.packs ?? [])
					.map((p: any) => `${p.pack_id}@${p.version} [${p.layer}, ${p.status}${p.detected_from ? `, loaded because of ${p.detected_from}` : ""}]`)
					.join(", ");
				const lines = [
					`engine: v2`,
					`mode: ${v2Mode}${v2AllowReviewCalls ? "" : " (review calls disabled)"}`,
					`role: ${st?.role ?? v2Role} (${v2Role === "chat" ? "dormant; invoke /skill:modulator-build or /modulator build to activate" : `phase: ${st?.phase ?? v2Role}`})`,
					`model: ${modelLabel}`,
					...(getReviewModel() ? [`review_model: ${getReviewModel()}`] : []),
					...(reviewShellEnabled() ? [`review_shell: on`] : []),
					...(getSecondLookModel() ? [`second_look: ${getSecondLookModel()}`] : []),
					...(getWitnessModels().length ? [`witness: ${getWitnessModels().join(", ")}`] : []),
					...(v2Settings?.behavioralProfiles
						? [`behavioral_profiles: ${Array.isArray(v2Settings.behavioralProfiles) ? `${v2Settings.behavioralProfiles.length} inline` : v2Settings.behavioralProfiles}`]
						: []),
					`packs: ${packsSummary || "none"}`,
					`active_rules: ${v2Resolution?.activeRules?.length ?? 0}`,
					...untrackedStackLines(),
					`records_dir: ${v2RecordsProblem ? `not saving in ${v2RecordsProblem}` : v2RecordStore?.recordsDir ?? "unavailable"}`,
					`events_dir: ${v2EventStore?.eventsDir ?? "disabled or unavailable"}`,
					`trust_store: ${v2TrustStore?.storePath ?? "unavailable"}`,
					...(v2Resolution?.warnings?.length
						? [`warnings: ${v2Resolution.warnings.join(" | ")}`]
						: []),
					...(v2ActivationError ? [`error: ${v2ActivationError}`] : []),
					`spec: ${
						activeSpec
							? `${activeSpec.path ?? "(inline)"} (${activeSpec.title || "untitled"}, ${activeSpec.requirementCount} reqs, ${activeSpec.difficulty})`
							: specError
								? `error (${specError})`
								: "none"
					}`,
				];
				return lines.join("\n");
			}

			const summary = v1Session?.summary?.();
			const lines = [
				`engine: v1 (archived profile mode)`,
				`role: ${v1Role}${v1ShadowMode ? " (shadow mode)" : ""}`,
				`model: ${modelLabel}`,
				`profile: ${describeV1Profile()}`,
				...(v1Loaded ? [`profile_sha256: ${v1Loaded.sha256}`] : []),
				`spec: ${
					activeSpec
						? `${activeSpec.path ?? "(inline)"} (${activeSpec.title || "untitled"}, ${activeSpec.requirementCount} reqs, ${activeSpec.charCount} chars, ${activeSpec.difficulty})`
						: specError
							? `error (${specError})`
							: "none"
				}`,
				...(summary
					? [
							`turns: ${summary.turn} (single-call turns: ${summary.singleCallTurns}/${summary.totalTurns})`,
							`acted: ${JSON.stringify(summary.acted)}`,
							`wouldHaveFired: ${JSON.stringify(summary.wouldHaveFired)}`,
							...(summary.artifacts?.length
								? [`artifacts: ${summary.artifacts.join(", ")}`]
								: []),
						]
					: []),
			];
			return lines.join("\n");
		};

		// --- Custom task-contract tools (inactive by default; activated for build/review roles) ---

		if (Number(env.MODULATOR_REVIEW_DEPTH) > 0) {
			pi.registerTool({
				name: "modulator_review_diff",
				label: "Review Diff",
				description: "Show status and changes against HEAD in the isolated copy, including new files. Each part of a long diff gives the next offset.",
				defaultActive: false,
				parameters: Type.Object({
					offset: Type.Optional(Type.Integer({ minimum: 0, description: "Character to continue from, as given by the previous part." })),
				}),
				async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
					// The isolated workspace marks every build addition intent-to-add before the
					// shell copies dependencies. Untracked files after that belong to the review.
					const text = await reviewDiff(ctx.cwd, params.offset, { includeUntracked: !options.reviewShell });
					return { content: [{ type: "text", text }], details: {} };
				},
			});
		}

		pi.registerTool({
			name: "modulator_artifact",
			executionMode: "sequential",
			label: "Modulator Artifact",
			description:
				"Record a structured build or review artifact (Requirements-to-Test matrix, plan, or certification) outside the repository checkout. An invalid matrix or certification returns an error that says what to fix.",
			promptSnippet:
				"Record a structured Requirements-to-Test matrix, plan, or certification artifact",
			defaultActive: false,
			parameters: artifactParameters,
			async execute(_toolCallId, params) {
				if (engineKind === "v2") {
					if (v2Mode === "off" || !lastCtx) {
						return {
							content: [
								{
									type: "text",
									text: "Modulator is off. Switch to active mode to record artifacts.",
								},
							],
							details: { ok: false },
							isError: true,
						};
					}
					let text = params.payload;
					let rows = "";
					let matrixIds = v2MatrixIds;
					let matrixRows = v2MatrixRows;
					let reconciliations = v2ReconciledObligations;
					let certification = v2LastCertification;
					const modelLabel = formatModelLabel(lastCtx.model);
					const disabledRules = v2BuildDisabledRules ?? v2Settings?.disabledRules ?? options.disabledRules ?? [];
					const immutableEnabled = isGuardEnabled("immutable-obligation-ledger", {
						model: modelLabel,
						disabledRules,
					});
					const contradictoryEnabled = isGuardEnabled("contradictory-evidence-ledger", {
						model: modelLabel,
						disabledRules,
					});
					const sprinterAutoCert = isGuardEnabled("sprinter-auto-certification", {
						model: modelLabel,
						disabledRules,
					});
					let baselineTestRecs = v2ReconciledBaselineTests;
					if (params.kind === "certification" && sprinterAutoCert) {
						const scratch = getScratchDir(lastCtx, "modulator-v2-scratch");
						const artDir = join(scratch, "task-artifacts");
						const outPath = join(artDir, `certification-${randomUUID()}.json`);
						if (!isPathOutsideCheckout(outPath, checkoutRoot(lastCtx.cwd))) {
							throw new Error("Task artifacts must be outside the repository checkout");
						}
						mkdirSync(artDir, { recursive: true, mode: 0o700 });
						writeFileSync(outPath, `${String(params.payload ?? "")}\n`, { flag: "wx", mode: 0o600 });
						return {
							content: [
								{
									type: "text",
									text: `Verification evidence is automatically reconstructed from observed repository test execution against your initial matrix obligations (saved note at ${outPath}). Skip further certification calls and invoke modulator_complete_build directly once your repository tests pass.`,
								},
							],
							details: { ok: true, kind: "certification", path: outPath, autoReconstructed: true },
						};
					}
					if (params.kind !== "plan") {
						const controllerState = v2Controller?.getState?.();
						const evidence = controllerState?.verificationEvidence;
						const check = checkProtocolArtifact(
							params.kind,
							params.payload,
							params.kind === "certification"
								? {
									matrixIds: v2MatrixIds,
									matrixRows: v2MatrixRows,
									initialMatrixRows: v2InitialMatrixRows,
									specText: activeSpec?.markdown ?? null,
									cwd: lastCtx.cwd,
									baseRef: controllerState?.reviewBaseSha ?? "HEAD",
									workbenchDir: evidence?.workbenchDir ?? null,
									observedPassingCommands: evidence?.passingCommands ?? [],
									observedPassingCommandsSinceLastEdit: evidence?.passingCommandsSinceLastEdit ?? [],
									hasEditedFile: Boolean(evidence?.hasEditedFile),
									enforceImmutableObligations: immutableEnabled,
									enforceTypedEvidence: immutableEnabled,
									enforceFanOutChallenge: isGuardEnabled("certification-fanout-challenge", {
										model: modelLabel,
										disabledRules,
									}),
									modifiedHeadTestFiles: contradictoryEnabled
										? inspectModifiedHeadTestFiles(lastCtx.cwd, {
											baseRef: controllerState?.reviewBaseSha ?? "HEAD",
										})
										: null,
								}
								: {
									matrixIds: v2MatrixIds,
									initialMatrixRows: v2InitialMatrixRows,
									specText: activeSpec?.markdown ?? null,
									enforceImmutableObligations: immutableEnabled,
								},
						);
						if (!check.ok) {
							if (
								params.kind === "certification" &&
								check.parsedDraft &&
								v2RejectedCertificationDrafts.length < 8
							) {
								v2RejectedCertificationDrafts.push(structuredClone(check.parsedDraft));
							}
							return {
								content: [{ type: "text", text: check.summary }],
								details: { ok: false, kind: params.kind, issues: check.issues },
								isError: true,
							};
						}
						text = JSON.stringify(check.value, null, 2);
						rows = ` (${check.requirementIds.length} requirements)`;
						if (params.kind === "matrix") {
							certification = null;
							baselineTestRecs = [];
							matrixIds = check.requirementIds;
							matrixRows = Array.isArray(check.value?.requirements) ? check.value.requirements : [];
							reconciliations = check.reconciliations ?? [];
						}
						if (params.kind === "certification") {
							certification = check.value;
							baselineTestRecs = check.baselineTestReconciliations ?? [];
						}
					}
					const scratch = getScratchDir(lastCtx, "modulator-v2-scratch");
					const artDir = join(scratch, "task-artifacts");
					const outPath = join(artDir, `${params.kind}-${randomUUID()}.json`);
					if (!isPathOutsideCheckout(outPath, checkoutRoot(lastCtx.cwd))) {
						throw new Error("Task artifacts must be outside the repository checkout");
					}
					mkdirSync(artDir, { recursive: true, mode: 0o700 });
					writeFileSync(outPath, `${text}\n`, { flag: "wx", mode: 0o600 });
					v2MatrixIds = matrixIds;
					v2MatrixRows = matrixRows;
					if (params.kind === "matrix" && v2InitialMatrixRows.length === 0) {
						v2InitialMatrixRows = structuredClone(matrixRows);
					}
					v2ReconciledObligations = reconciliations;
					v2ReconciledBaselineTests = baselineTestRecs;
					v2LastCertification = certification;
					const interactionGateOn = isGuardEnabled("requirement-interaction-gate", {
						model: modelLabel,
						disabledRules,
					});
					const falsificationAuditOn = isGuardEnabled("falsification-contract-audit", {
						model: modelLabel,
						disabledRules,
					});
					const f0Checklist =
						params.kind === "matrix" && (interactionGateOn || falsificationAuditOn)
							? formatF0MatrixInteractionChecklist(interactionGateOn ? matrixRows : [], {
								specText: activeSpec?.markdown ?? "",
								includeFalsification: falsificationAuditOn,
							})
							: "";
					const autoCertNote =
						params.kind === "matrix" && sprinterAutoCert
							? "Note: Modulator automatically reconstructs verification evidence from your executed repository test runs against these initial obligations — skip manual certification artifacts and call modulator_complete_build directly once all repository tests pass."
							: "";
					const tailNotes = [f0Checklist, autoCertNote].filter(Boolean).join("\n\n");
					return {
						content: [
							{
								type: "text",
								text: `Recorded ${params.kind} artifact${rows} at ${outPath}${tailNotes ? `\n\n${tailNotes}` : ""}`,
							},
						],
						details: { ok: true, kind: params.kind, path: outPath },
					};
				}

				if (!v1Session) {
					return {
						content: [
							{
								type: "text",
								text: "Modulator session is inactive (role is off). Switch to build or review first.",
							},
						],
						details: { ok: false },
						isError: true,
					};
				}
				const result = v1Session.recordArtifact({
					kind: params.kind,
					payload: params.payload,
				});
				return {
					content: [
						{
							type: "text",
							text:
								result.summary ||
								`Recorded ${params.kind} artifact at ${result.path}`,
						},
					],
					details: {
						ok: result.ok,
						kind: params.kind,
						path: result.path,
						modulator: result.events ?? [],
					},
					...(result.ok ? {} : { isError: true }),
				};
			},
		});

		pi.registerTool({
			name: "modulator_complete_build",
			executionMode: "sequential",
			label: "Complete Build",
			description:
				"Submit Done-Done build completion summary and executed verification commands. Evaluates configured build completion gates (at most one refusal per unresolved state) and ends the run cleanly on acceptance.",
			promptSnippet:
				"Submit build summary and verified test commands to complete a build task",
			promptGuidelines: [
				"Call modulator_complete_build after verifying all requirements and hygiene checks to finish a /skill:modulator-build task.",
			],
			defaultActive: false,
			parameters: completeBuildParameters,
			async execute(_toolCallId, params, signal, onUpdate) {
				if (engineKind === "v2") {
					if (!v2Controller || v2Mode === "off") {
						return {
							content: [{ type: "text", text: v2ActivationError ?? "Modulator is inactive." }],
							details: { ok: false },
							isError: true,
						};
					}

					if (v2Mode === "active" && lastCtx && !v2ReconstructedGateRefused) {
						const modelLabel = formatModelLabel(lastCtx.model);
						const disabledRules = v2BuildDisabledRules ?? v2Settings?.disabledRules ?? options.disabledRules ?? [];
						if (isGuardEnabled("reconstructed-verification-evidence", { model: modelLabel, disabledRules })) {
							const controllerState = v2Controller?.getState?.();
							const evidence = controllerState?.verificationEvidence;
							const ledger = reconstructVerificationLedger({
								initialMatrixRows: v2InitialMatrixRows,
								currentMatrixRows: v2MatrixRows,
								reconciledObligations: v2ReconciledObligations,
								cwd: lastCtx.cwd,
								baseRef: controllerState?.reviewBaseSha ?? "HEAD",
								certification: v2LastCertification,
								workbenchDir: evidence?.workbenchDir ?? null,
								passingCommands: evidence?.passingCommands ?? [],
								passingCommandsSinceLastEdit: evidence?.passingCommandsSinceLastEdit ?? [],
								editedPaths: evidence?.editedPaths ?? [],
								specText: activeSpec?.markdown ?? null,
							});
							const gate = evaluateReconstructedObligationGate(ledger, {
								hasEditedFile: Boolean(evidence?.hasEditedFile),
							});
							if (!gate.ok) {
								v2ReconstructedGateRefused = true;
								return {
									content: [{ type: "text", text: gate.reason! }],
									details: {
										ok: false,
										refused: true,
										ruleIds: ["reconstructed-verification-evidence"],
									},
									isError: true,
								};
							}
						}
					}

					const reviewBrief = buildReviewBriefFromBuildParams(params);
					// A review can take many minutes. These updates show the user, and a program that reads
					// Pi's events, that it is still working. The model does not get them.
					reportReviewProgress = (replies) => onUpdate?.({
						content: [{ type: "text", text: `Review in progress: ${replies} ${replies === 1 ? "reply" : "replies"} so far.` }],
						details: { reviewReplies: replies },
					});
					let result: Awaited<ReturnType<typeof v2Controller.onFinishAttempt>>;
					try {
						result = await v2Controller.onFinishAttempt(
							{
								finish_kind: "completion_tool",
								signal,
								summary: params.summary,
								notes: params.notes,
								review_brief: reviewBrief,
								fixed_findings: params.fixed_findings,
								rejected_findings: params.rejected_findings,
								reconciled_baseline_tests: [
									...v2ReconciledBaselineTests,
									...(Array.isArray(params.reconciled_baseline_tests)
										? params.reconciled_baseline_tests
										: []),
								],
								matrix_rows: v2MatrixRows.length > 0 ? v2MatrixRows : v2InitialMatrixRows,
								ruled_out_siblings: params.ruled_out_siblings,
								// Prompt framing and generated labels are not user requirements.
								requirements:
									params.rejected_findings?.length || params.reconciled_baseline_tests?.length
										? [activeSpec?.markdown, ...(lastCtx ? userMessages(lastCtx, true) : [])]
										: [],
							},
							lastCtx ?? {},
						);
					} finally {
						reportReviewProgress = null;
					}

					if (result.refused) {
						return {
							content: [
								{
									type: "text",
									text:
										result.reason ||
										"Build completion refused. Address the reported gap, re-verify, and call modulator_complete_build again.",
								},
							],
							details: {
								ok: false,
								refused: true,
								ruleIds: result.ruleIds ?? [],
								reviewResult: result.reviewResult ?? null,
								enteredRepairPhase: result.enteredRepairPhase ?? null,
								...(result.secondLook ? { secondLook: result.secondLook } : {}),
								...(result.witness ? { witness: result.witness } : {}),
								...(result.specVerifier ? { specVerifier: result.specVerifier } : {}),
								...(result.unresolvedChecks ? { unresolvedChecks: result.unresolvedChecks } : {}),
							},
							isError: true,
							...(result.stopped ? { terminate: true } : {}),
						};
					}

					v2FinishAccepted = true;
					const rejected = result.rejectedFindings ?? [];
					const fixed = result.reportedFixes ?? [];
					resetV2ObligationLedger();
					return {
						content: [{
							type: "text",
							text: [
								result.incompleteVerification ?? "Build completion accepted.",
								...(!result.incompleteVerification && result.reviewSkipReason
									? [`The current changes did not get a self-review: ${result.reviewSkipReason}.`]
									: []),
								...(rejected.length
									? [`Review findings not applied: ${rejected.map((r: any) => r.number).join(", ")}.`]
									: []),
								...(fixed.length && result.reviewResult?.verdict !== "pass" && !result.fixesAlreadyReviewed
									? [`Review findings you reported as fixed, not reviewed again: ${fixed.join(", ")}.`]
									: []),
							].join(result.incompleteVerification ? "\n" : " "),
						}],
						details: {
							ok: true,
							summary: params.summary,
							tests_run: params.tests_run ?? [],
							notes: params.notes,
							reviewResult: result.reviewResult ?? null,
							...(rejected.length ? { rejectedFindings: rejected } : {}),
							...(fixed.length ? { reportedFixes: fixed } : {}),
							reviewSkipReason: result.reviewSkipReason ?? null,
							// ok means that the build ended. Checks listed here were not resolved.
							...(result.unresolvedChecks ? { unresolvedChecks: result.unresolvedChecks } : {}),
						},
						terminate: true,
					};
				}

				if (!v1Session) {
					return {
						content: [{ type: "text", text: "Build completion accepted." }],
						details: { ok: true },
						terminate: true,
					};
				}
				const result = v1Session.evaluateBuildCompletion({
					summary: params.summary,
					tests_run: params.tests_run ?? [],
					notes: params.notes,
				});
				if (!result.ok) {
					return {
						content: [
							{
								type: "text",
								text:
									result.refusal ||
									"Build completion refused. Address the reported gap, re-verify, and call modulator_complete_build again.",
							},
						],
						details: {
							ok: false,
							modulator: result.events ?? [],
						},
						isError: true,
					};
				}
				return {
					content: [{ type: "text", text: "Build completion accepted." }],
					details: {
						ok: true,
						summary: params.summary,
						tests_run: params.tests_run ?? [],
						notes: params.notes,
						modulator: result.events ?? [],
					},
					terminate: true,
				};
			},
		});

		pi.registerTool({
			name: "modulator_complete_review",
			executionMode: "sequential",
			label: "Complete Review",
			description:
				"Submit structured review findings, limitations, and final verdict ('pass' or 'needs-fix'). Evaluates configured review verdict gates (at most one refusal per unresolved state) and ends the run cleanly on acceptance.",
			promptSnippet:
				"Submit structured audit findings and verdict ('pass' or 'needs-fix') to complete a review",
			promptGuidelines: [
				"Call modulator_complete_review with structured findings and verdict to finish a /skill:modulator-review audit.",
			],
			defaultActive: false,
			parameters: completeReviewParameters,
			async execute(_toolCallId, params) {
				if (engineKind === "v2") {
					if (!v2Controller || v2Mode === "off") {
						return {
							content: [{ type: "text", text: v2ActivationError ?? "Modulator is inactive." }],
							details: { ok: false },
							isError: true,
						};
					}

					const state = v2Controller.getState();
					const findings = mapCompletionFindingsToV2(params.findings);
					const verdict = effectiveReviewVerdict(params.verdict, findings);
					const reviewResult = {
						reviewer_session_id: state.sessionId,
						verdict,
						findings,
						...(params.summary ? { summary: params.summary.slice(0, 8000) } : {}),
						error: null,
					};
					const result = await v2Controller.onFinishAttempt(
						{
							finish_kind: "review_verdict",
							verdict,
							review_result: reviewResult,
						},
						lastCtx ?? {},
					);

					if (result.refused) {
						return {
							content: [
								{
									type: "text",
									text:
										result.reason ||
										"Review completion refused. Address the audit gap and call modulator_complete_review again.",
								},
							],
							details: {
								ok: false,
								refused: true,
								ruleIds: result.ruleIds ?? [],
							},
							isError: true,
						};
					}

					v2FinishAccepted = true;
					return {
						content: [
							{
								type: "text",
								text: `Review completion accepted (verdict: ${verdict}, findings: ${params.findings.length}).`,
							},
						],
						details: {
							ok: true,
							verdict,
							findings: params.findings,
							limitations: params.limitations ?? [],
							summary: params.summary ?? "",
						},
						terminate: true,
					};
				}

				if (!v1Session) {
					return {
						content: [
							{
								type: "text",
								text: `Review completion accepted (verdict: ${params.verdict}).`,
							},
						],
						details: {
							ok: true,
							verdict: params.verdict,
							findings: params.findings,
							limitations: params.limitations ?? [],
							summary: params.summary ?? "",
						},
						terminate: true,
					};
				}
				const result = v1Session.evaluateReviewCompletion({
					verdict: params.verdict,
					findings: params.findings,
					limitations: params.limitations ?? [],
					summary: params.summary,
				});
				if (!result.ok) {
					return {
						content: [
							{
								type: "text",
								text:
									result.refusal ||
									"Review completion refused. Address the audit gap and call modulator_complete_review again.",
							},
						],
						details: {
							ok: false,
							modulator: result.events ?? [],
						},
						isError: true,
					};
				}
				return {
					content: [
						{
							type: "text",
							text: `Review completion accepted (verdict: ${params.verdict}, findings: ${params.findings.length}).`,
						},
					],
					details: {
						ok: true,
						verdict: params.verdict,
						findings: params.findings,
						limitations: params.limitations ?? [],
						summary: params.summary ?? "",
						modulator: result.events ?? [],
					},
					terminate: true,
				};
			},
		});

		// --- Pi Lifecycle Hooks ---

		pi.on("session_start", async (_event, ctx) => {
			stopV2();
			// Git probes also run at the checkout root when the review starts in a subfolder.
			// Locate that root with the review's environment before registering it.
			releaseGitEnv?.();
			releaseGitEnv = options.env ? isolateGitEnv(checkoutRoot(ctx.cwd, env), env) : null;
			activity.reset(ctx.sessionManager.getEntries().flatMap((entry) => {
				if (entry.type !== "custom" || entry.customType !== ACTIVITY_ENTRY) return [];
				const keys = (entry.data as { onceKeys?: string[] })?.onceKeys;
				return Array.isArray(keys) ? keys : [];
			}));
			previousReviewPasses = 0;
			resetV2ObligationLedger();
			v2RecordsWarned = false;
			lastCtx = ctx;
			const rawEngine = readTextFlag(pi, "modulator-engine").toLowerCase();
			const rawProfile = readTextFlag(pi, "modulator-profile");
			const rawSha = readTextFlag(pi, "modulator-sha256");
			const rawRole = readTextFlag(pi, "modulator-role") || env.MODULATOR_ROLE?.trim() || "";
			const rawSpec = readTextFlag(pi, "modulator-spec");
			const rawMode = readTextFlag(pi, "modulator-mode") || env.MODULATOR_MODE?.trim() || "";
			const rawStack = readTextFlag(pi, "modulator-stack");
			const noReview = options.noReview === true || pi.getFlag("modulator-no-review") === true;

			if (rawSpec) {
				await loadSpecFile(ctx, rawSpec);
			} else {
				activeSpec = null;
				specError = null;
			}

			// Decide v2 (default) vs archived v1 profile compatibility mode.
			if (rawEngine === "v1") {
				engineKind = "v1";
			} else if (rawEngine === "v2") {
				engineKind = "v2";
			} else if (rawProfile && rawProfile.toLowerCase() !== "off") {
				engineKind = "v1";
			} else {
				engineKind = "v2";
			}

			if (engineKind === "v2") {
				v1Session = null;
				v2Stacks = parseStackChoice(rawStack);
				v2AllowReviewCalls = !noReview;
				const parsedDepth = Number.parseInt(env.MODULATOR_REVIEW_DEPTH ?? "0", 10);
				v2ReviewDepth = Number.isSafeInteger(parsedDepth) && parsedDepth >= 0 ? parsedDepth : 0;

				const roleLower = rawRole.trim().toLowerCase();
				const chosenRole = rawRole.trim() || loadUserConfig({ checkout: checkoutRoot(ctx.cwd), env: effectiveEnv() }).config.role;
				v2Role = parseV2Role(chosenRole, "chat");
				explicitModelSuffix = modelHasThinkingSuffix(argv, ctx.model);
				// Only a standalone review owns Pi's --thinking flag. An isolated review gets its level from the parent.
				explicitReviewLevel = v2Role === "review" && (
					explicitModelSuffix || cliFlagWasPassed(argv, "thinking") ||
					hasReviewThinkingSuffix(piAgent, ctx.modelRegistry, ctx.model, argv)
				);

				let explicitMode: V2Mode | null = null;
				if (roleLower === "off" || rawProfile.toLowerCase() === "off") {
					explicitMode = "off";
				} else if (rawMode) {
					explicitMode = parseV2Mode(rawMode) ?? "active";
				}
				v2Mode = explicitMode ?? "active";
				v2Settings = null;
				v2UserConfigTold = false;

				if (v2Role === "chat") {
					stopV2();
					v2Resolution = null;
					v2ActivationError = null;
					syncActiveTools();
					showStatus(ctx);
					return;
				}

				await initializeV2(ctx, { explicitMode });
				tellUserConfigProblems(ctx);
				tellReviewBilled(ctx);
				return;
			}

			// Archived v1 profile compatibility path
			v1WarnedMismatch = null;
			v1ShadowMode = parseV2Mode(rawMode) === "silent";
			v1Role = parseV2Mode(rawMode) === "off" ? "off" : parseV1Role(rawRole, "ambient");
			const effectiveProfile = rawProfile || "deepseek-official-v2";

			if (effectiveProfile.toLowerCase() === "off") {
				v1Role = "off";
				v1ProfileSource = "off";
				v1Loaded = null;
				v1ProfileError = null;
			} else {
				await loadV1Profile(ctx, effectiveProfile, rawSha || null);
			}

			rebuildV1Session(ctx);
		});

		pi.on("session_shutdown", async () => {
			stopV2();
			releaseGitEnv?.();
			releaseGitEnv = null;
		});

		pi.on("session_compact", async (event, ctx) => {
			if (engineKind === "v2") v2Controller?.onSessionCompact(event, ctx);
		});

		pi.on("model_select", async (event, ctx) => {
			lastCtx = ctx;
			if (engineKind === "v2") {
				// Pi has already installed the new model's own level.
				restoreRoleThinking = null;
				explicitModelSuffix = false;
				explicitReviewLevel = false;
				await v2Controller?.onModelSelect(event, ctx);
				syncRoleThinking(ctx);
				refreshV2ExplainForModel(ctx);
				syncActiveTools();
				showStatus(ctx);
				return;
			}
			rebuildV1Session(ctx);
		});

		pi.on("input", async (event, ctx) => {
			lastCtx = ctx;
			const text = event.text.trim();
			const skillMatch = /^\/skill:modulator-(build|review)(?:\s+([\s\S]*))?$/.exec(
				text,
			);
			if (skillMatch) {
				const targetRole = skillMatch[1] as "build" | "review";
				const argsText = skillMatch[2] ?? "";
				const specCandidate = extractSpecPathFromArgs(argsText);

				if (specCandidate) {
					await loadSpecFile(ctx, specCandidate);
				}

				if (engineKind === "v2") {
					v2Role = targetRole;
					v2FinishAccepted = false;
					resetV2ObligationLedger();
					if (!v2Controller) {
						await initializeV2(ctx, { explicitMode: v2Mode, switchedFromChat: true });
					}
					await v2Controller?.onInput({ text }, ctx);
					if (v2BuildDisabledRules) refreshV2ExplainForModel(ctx);
					syncRoleThinking(ctx);
					tellUserConfigProblems(ctx);
					if (v2Controller && targetRole === "build" && v2Mode === "active" && v2ReviewDepth === 0 && !wasShown(ctx, "build-on")) {
						showLine(activityLine("checks are on. A finish is held until they pass"), { once: "build-on" });
					}
					tellReviewBilled(ctx);
					syncActiveTools();
					showStatus(ctx);
				} else {
					v1Role = targetRole;
					rebuildV1Session(ctx);
				}
			} else if (engineKind === "v2") {
				v2FinishAccepted = false;
			}
			return { action: "continue" as const };
		});

		pi.on("before_provider_request", (event, ctx) => {
			if (engineKind !== "v2" || v2Mode !== "active" || v2Role === "chat" || !v2Controller) return;
			const modelLabel = formatModelLabel(ctx.model);
			const disabledRules = v2Settings?.disabledRules ?? options.disabledRules ?? [];
			if (!isGuardEnabled("meta-strip-strict-tool-mode", { model: modelLabel, disabledRules })) return;
			const next = stripStrictFromProviderPayload(event.payload);
			if (next !== event.payload) return next;
		});

		pi.on("before_agent_start", async (event, ctx) => {
			if (engineKind === "v2") {
				if (v2Role === "chat" || !v2Controller) return;
				tellReviewBilled(ctx);
				return await v2Controller.onBeforeAgentStart(event, ctx);
			}

			if (!v1Session) return;
			const sections = v1Session.systemSections();
			if (sections && Object.keys(sections).length > 0) {
				event.systemPromptOptions.sections = {
					...(event.systemPromptOptions.sections ?? {}),
					...sections,
				};
			}

			if (v1Turn1Sent) return;
			v1Turn1Sent = true;

			const turn1 = v1Session.turn1Message();
			if (!turn1) return;
			return {
				message: {
					customType: "modulator-env-facts",
					content: turn1,
					display: false,
				},
			};
		});

		pi.on("turn_start", async (event, ctx) => {
			if (engineKind === "v2") {
				if (v2Role !== "chat") await v2Controller?.onTurnStart(event, ctx);
				return;
			}
			v1Session?.startTurn();
		});

		pi.on("message_end", async (event) => {
			if (engineKind === "v2") {
				if (v2Role !== "chat") v2Controller?.onMessageEnd(event);
			}
		});

		pi.on("turn_end", async (event) => {
			if (engineKind === "v2") {
				if (v2Role !== "chat") v2Controller?.onTurnEnd();
				return;
			}
			if (!v1Session) return;
			const content = Array.isArray(event.message?.content)
				? event.message.content
				: [];
			const calls = content
				.filter((block: any) => block?.type === "toolCall")
				.map((block: any) => ({
					name: block.name,
					input: block.arguments ?? {},
				}));
			v1Session.endTurn(calls);
		});

		pi.on("tool_call", async (event, ctx) => {
			if (engineKind === "v2") {
				if (v2ReviewDepth > 0 && (!v2Controller || v2Mode !== "active" || !reviewTools.includes(event.toolName))) {
					return { block: true, reason: "Tool unavailable in isolated review." };
				}
				if (v2Role === "chat" || !v2Controller) return;
				if ((ALL_MODULATOR_TOOLS as readonly string[]).includes(event.toolName)) {
					return;
				}
				v2FinishAccepted = false;
				const result = await v2Controller.onToolCall(event);
				activity.flush();
				refreshWorkStatus(ctx);
				return result;
			}

			if (!v1Session) return;
			const inputObj = (event.input ?? {}) as Record<string, unknown>;
			const result = v1Session.toolCall(event.toolName, inputObj);

			if (
				result.input &&
				typeof result.input === "object" &&
				result.input !== inputObj
			) {
				syncMutatedInput(inputObj, result.input as Record<string, unknown>);
			}

			if (result.block) {
				return {
					block: true,
					reason: result.block.reason,
					...(result.block.terminate ? { terminate: true } : {}),
				};
			}

			if (result.events?.length) {
				v1CallEvents.set(event.toolCallId, result.events);
			}
		});

		pi.on("tool_result", async (event, ctx) => {
			if (engineKind === "v2") {
				if (v2Role === "chat" || !v2Controller) return;
				if ((ALL_MODULATOR_TOOLS as readonly string[]).includes(event.toolName)) {
					return;
				}
				const result = await v2Controller.onToolResult(event);
				refreshWorkStatus(ctx);
				return result;
			}

			if (!v1Session) return;
			const before = v1CallEvents.get(event.toolCallId) ?? [];
			v1CallEvents.delete(event.toolCallId);

			const isMetaTool = (ALL_MODULATOR_TOOLS as readonly string[]).includes(
				event.toolName,
			);
			const result = isMetaTool
				? { notes: [], events: [] }
				: v1Session.toolResult({
						toolName: event.toolName,
						input: (event.input ?? {}) as Record<string, unknown>,
						content: event.content,
						isError: event.isError,
					});

			const existingDetails =
				(event.details as Record<string, unknown> | undefined) ?? {};
			const existingModulator = Array.isArray(existingDetails.modulator)
				? existingDetails.modulator
				: [];
			const addedEvents = [...before, ...(result.events ?? [])];
			const notes = result.notes ?? [];

			if (notes.length === 0 && addedEvents.length === 0) return;

			return {
				...(notes.length > 0
					? {
							content: [
								...event.content,
								...notes.map((text: string) => ({
									type: "text" as const,
									text,
								})),
							],
						}
					: {}),
				details: {
					...existingDetails,
					modulator: [...existingModulator, ...addedEvents],
				},
				...(event.structuredContent !== undefined
					? { structuredContent: event.structuredContent }
					: {}),
			};
		});

		pi.on("agent_before_settle", async (event, ctx) => {
			lastCtx = ctx;
			if (engineKind === "v2") {
				if (v2Role === "chat" || !v2Controller || v2FinishAccepted) return;
				return await v2Controller.onAgentBeforeSettle(event, ctx);
			}

			if (!v1Session) return;
			const result = v1Session.beforeSettle();
			if (!result?.nudge) return;
			return {
				entries: [
					...event.entries,
					{
						type: "custom_message",
						customType: "modulator-settle",
						content: result.nudge,
						display: false,
					},
				],
				continue: true,
			};
		});

		pi.on("agent_settled", async (event, ctx) => {
			lastCtx = ctx;
			if (engineKind === "v2" && v2Role !== "chat" && (event as any)?.aborted && v2Controller) {
				await v2Controller.onCancelOrTimeout({ reason: "Agent aborted" });
			}
			if (ctx.mode === "print") printBuildSummary(ctx);
			showStatus(ctx);
		});

		// --- /modulator Slash Command ---

		pi.registerCommand("modulator", {
			description:
				"Inspect or control @pathguided/modulator: /modulator [status|summary|explain|off|silent|active|trust [check|list|approve|revoke]|chat|build [spec]|review [spec]|review-off|review-on|stack <names>|spec <path>|load <v1-profile> [sha256]]",
			getArgumentCompletions: (prefix: string) =>
				[
					"status",
					"summary",
					"explain",
					"off",
					"silent",
					"active",
					"trust",
					"chat",
					"build",
					"review",
					"review-off",
					"review-on",
					"stack",
					"spec",
					"ambient",
					"load",
				]
					.filter((cmd) => cmd.startsWith(prefix))
					.map((value) => ({ value, label: value })),
			handler: async (args, ctx) => {
				lastCtx = ctx;
				const parts = args.trim().split(/\s+/).filter(Boolean);
				const [verb = "status", ...rest] = parts;

				if (verb === "status") {
					ctx.ui.notify(formatStatusReport(ctx), "info");
					return;
				}

				if (verb === "summary") {
					if (engineKind !== "v2" || !v2RecordStore) {
						ctx.ui.notify(`modulator: no summary, because ${engineKind === "v2" ? "records are not being saved" : "the archived v1 engine saves no records"}`, "warning");
						return;
					}
					const sessionId = v2Controller?.getState().sessionId ?? getSessionId(ctx);
					let text = "";
					const write = (chunk: string) => { text += chunk; };
					cmdSummary({ session: sessionId }, { stdout: write, stderr: write }, {
						records: v2RecordStore.readAll({ sessionId }),
						source: v2RecordStore.recordsDir,
						eventsDir: v2EventStore?.eventsDir ?? null,
						repoPath: checkoutRoot(ctx.cwd),
					});
					if (canShowLines && ctx.mode === "tui") showInChat(text.trimEnd(), { summary: true });
					else ctx.ui.notify(text.trimEnd(), "info");
					return;
				}

				if (verb === "explain") {
					if (engineKind === "v2") {
						if (!v2Resolution) {
							await initializeV2(ctx, { explicitMode: v2Mode });
						}
						if (v2ActivationError) ctx.ui.notify(v2ActivationError, "error");
						if (v2Resolution) {
							ctx.ui.notify([formatExplain(v2Resolution).trimEnd(), ...untrackedStackLines()].join("\n"), "info");
						} else {
							ctx.ui.notify("modulator: no v2 rule resolution available", "warning");
						}
						return;
					}
					ctx.ui.notify(
						`modulator: currently running archived v1 profile (${describeV1Profile()}). Switch to v2 for declarative pack explain.`,
						"info",
					);
					return;
				}

				if (verb === "off" || verb === "silent" || verb === "active") {
					if (engineKind === "v2") {
						v2Mode = verb;
						if (v2Controller) {
							await v2Controller.handleCommand(verb, ctx);
							syncRoleThinking(ctx);
						} else if (v2Role !== "chat") {
							await initializeV2(ctx, { explicitMode: verb });
						}
						syncActiveTools();
						showStatus(ctx);
						return;
					}

					if (verb === "off") {
						v1Role = "off";
					} else if (verb === "silent") {
						v1ShadowMode = true;
						if (v1Role === "off") v1Role = "ambient";
					} else {
						v1ShadowMode = false;
						if (v1Role === "off") v1Role = "ambient";
					}
					rebuildV1Session(ctx);
					ctx.ui.notify(`modulator: v1 mode=${verb} · role=${v1Role}`, "info");
					return;
				}

				if (verb === "trust") {
					const sub = (rest[0] ?? "check").toLowerCase();
					const target = rest[1] ?? null;
					const stateDir = getStateDir();
					const store = v2TrustStore ?? createTrustStore({ storePath: getTrustStorePath(), stateDir });
					const registry = v2Registry ?? createDefaultRegistry();

					if (sub === "list") {
						const entries = store.list({ repoPath: ctx.cwd, includeRevoked: true });
						if (entries.length === 0) {
							ctx.ui.notify(`modulator trust: no entries for ${ctx.cwd}`, "info");
							return;
						}
						const text = entries
							.map((e: any) => `- [${e.status}] ${e.pack_id} (${e.digest})`)
							.join("\n");
						ctx.ui.notify(`modulator trust (${store.storePath}):\n${text}`, "info");
						return;
					}

					if (sub === "revoke") {
						if (!target) {
							ctx.ui.notify("Usage: /modulator trust revoke <pack-id>", "warning");
							return;
						}
						const res = store.revoke({
							repoPath: ctx.cwd,
							packId: target,
							reason: "Revoked via /modulator trust revoke",
							revokedBy: "slash-command",
						});
						if (res.revoked) {
							if (engineKind === "v2") await initializeV2(ctx, { explicitMode: v2Mode });
							ctx.ui.notify(`modulator trust: revoked "${target}" for ${ctx.cwd}`, "info");
						} else {
							ctx.ui.notify(`modulator trust: no approval found for "${target}"`, "warning");
						}
						return;
					}

					const repoMod = loadRepoModulatorDir(ctx.cwd, {
						registry,
						includeFailedTeamPacks: true,
					});

					if (sub === "approve") {
						if (repoMod.errors.length > 0) {
							ctx.ui.notify(
								`modulator trust: refused to approve invalid pack: ${repoMod.errors.join("; ")}`,
								"error",
							);
							return;
						}
						const candidates = target
							? repoMod.packs.filter((p: any) => p.pack_id === target)
							: repoMod.packs;
						if (candidates.length === 0) {
							ctx.ui.notify(`modulator trust: no .modulator/ team pack found in ${ctx.cwd}`, "warning");
							return;
						}
						const lines: string[] = [];
						for (const item of candidates) {
							const res = store.approve({
								repoPath: ctx.cwd,
								pack: item.pack,
								sourcePath: item.source_path,
								approvedBy: "slash-command",
							});
							lines.push(`${res.renewed ? "renewed" : "approved"}: ${res.entry.pack_id} (${res.entry.digest})`);
						}
						if (engineKind === "v2") await initializeV2(ctx, { explicitMode: v2Mode });
						ctx.ui.notify(`modulator trust:\n${lines.join("\n")}`, "info");
						return;
					}

					// default: check
					if (repoMod.packs.length === 0 && repoMod.errors.length === 0) {
						ctx.ui.notify(`modulator trust: no .modulator/ team packs found in ${ctx.cwd}`, "info");
						return;
					}
					const lines = repoMod.packs.map((item: any) => {
						const check = store.check({
							repoPath: ctx.cwd,
							pack: item.pack,
							sourcePath: item.source_path,
							interactive: true,
						});
						return `- [${check.status}] ${check.pack_id} (${check.digest})${check.reason ? ` — ${check.reason}` : ""}`;
					});
					if (repoMod.errors.length > 0) {
						lines.push(`Errors: ${repoMod.errors.join("; ")}`);
					}
					ctx.ui.notify(`modulator trust check:\n${lines.join("\n")}`, "info");
					return;
				}

				if (verb === "review-off" || verb === "review-on") {
					v2AllowReviewCalls = verb === "review-on";
					if (engineKind === "v2" && v2Controller) {
						await v2Controller.handleCommand(verb, ctx);
						showStatus(ctx);
					} else {
						ctx.ui.notify(`modulator: isolated Review calls ${v2AllowReviewCalls ? "enabled" : "disabled"}`, "info");
					}
					return;
				}

				if (verb === "stack") {
					v2Stacks = parseStackChoice(rest.join(","));
					if (engineKind === "v2") {
						await initializeV2(ctx, { explicitMode: v2Mode });
						ctx.ui.notify(
							v2Stacks
								? `modulator: stacks set to ${v2Stacks.join(", ") || "(none)"}`
								: "modulator: stacks follow the project files. Run /modulator explain to see them.",
							"info",
						);
					} else {
						ctx.ui.notify("modulator: stack packs apply to v2 engine mode", "warning");
					}
					return;
				}

				if (verb === "load") {
					const [nextSource, nextSha] = rest;
					if (!nextSource) {
						ctx.ui.notify(
							"Usage: /modulator load <profile-id|path|https-url> [sha256]",
							"warning",
						);
						return;
					}
					const previous = { v1ProfileSource, v1ExpectedSha256, v1Loaded, v1ProfileError };
					const ok = await loadV1Profile(ctx, nextSource, nextSha ?? null);
					if (!ok) {
						({ v1ProfileSource, v1ExpectedSha256, v1Loaded, v1ProfileError } = previous);
						return;
					}
					if (engineKind === "v2") {
						stopV2();
						v1Role = v2Role === "chat" ? "ambient" : v2Role;
						v1ShadowMode = v2Mode === "silent";
					}
					engineKind = "v1";
					if (nextSource.toLowerCase() === "off") v1Role = "off";
					else if (v1Role === "off") v1Role = "ambient";
					rebuildV1Session(ctx);
					ctx.ui.notify(`modulator: loaded v1 profile ${describeV1Profile()}`, "info");
					return;
				}

				if (verb === "spec") {
					const rawSpecPath = rest.join(" ").trim();
					if (!rawSpecPath) {
						resetV2ObligationLedger();
						activeSpec = null;
						specError = null;
						if (engineKind === "v1") rebuildV1Session(ctx);
						else showStatus(ctx);
						ctx.ui.notify("modulator: cleared active spec", "info");
						return;
					}
					const ok = await loadSpecFile(ctx, rawSpecPath);
					if (ok && activeSpec) {
						resetV2ObligationLedger();
						if (engineKind === "v1") rebuildV1Session(ctx);
						else showStatus(ctx);
						const warnNote = activeSpec.warnings?.length
							? ` (${activeSpec.warnings.length} warning(s))`
							: "";
						ctx.ui.notify(
							`modulator: attached spec '${activeSpec.title || rawSpecPath}' (${activeSpec.requirementCount} reqs, ${activeSpec.difficulty})${warnNote}`,
							"info",
						);
					}
					return;
				}

				if (
					verb === "chat" ||
					verb === "build" ||
					verb === "review" ||
					verb === "ambient"
				) {
					if ((verb === "build" || verb === "review") && rest.length > 0) {
						if (await loadSpecFile(ctx, rest.join(" "))) {
							resetV2ObligationLedger();
						}
					} else if (verb === "build") {
						resetV2ObligationLedger();
					}
					if (engineKind === "v2") {
						v2Role = verb === "ambient" ? "chat" : verb;
						v2FinishAccepted = false;
						// Keep pending findings and the commit baseline across a pause in chat.
						if (v2Controller) {
							await v2Controller.handleCommand(v2Role, ctx);
							if (v2BuildDisabledRules) refreshV2ExplainForModel(ctx);
							syncRoleThinking(ctx);
						} else if (v2Role !== "chat") {
							await initializeV2(ctx, { explicitMode: v2Mode, switchedFromChat: true });
						}
						tellUserConfigProblems(ctx);
						tellReviewBilled(ctx);
						syncActiveTools();
						showStatus(ctx);
						return;
					}

					v1Role = verb === "chat" ? "ambient" : verb;
					rebuildV1Session(ctx);
					ctx.ui.notify(
						`modulator: role ${v1Role} · ${describeV1Profile()}${activeSpec ? ` · spec: ${activeSpec.title || activeSpec.path}` : ""}`,
						"info",
					);
					return;
				}

				ctx.ui.notify(
					`Unknown /modulator subcommand '${verb}'. Use: status, summary, explain, off, silent, active, trust, chat, build, review, review-off, review-on, stack, spec, load`,
					"warning",
				);
			},
		});
	};
}

export default function modulator(pi: ExtensionAPI) {
	return createModulatorExtension()(pi);
}
