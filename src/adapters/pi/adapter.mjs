// Pi Modulator v2 Adapter core.
// Implements the frozen AdapterInterface (`getCapabilities`, `applyDecision`)
// with truthful capabilities, prompt-cache-safe Tell delivery, approval-checked
// input transforms, error-preserving external-scratch output transforms,
// tool/finish Refusals, isolated-worktree same-model Reviews, and strict silent/off modes.

import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  canonicalJson,
  DEFAULT_BUDGETS,
  DEFAULT_CAPABILITIES,
  DEFAULT_CONFLICT_RESOLUTION,
  RUN_MODE_SET,
  SCHEMA_VERSIONS,
  validateAdapterCapabilities,
} from '../../contracts/index.mjs';
import {
  formatReviewFindingsForBuilder,
  runIsolatedReview,
} from './isolated-review.mjs';
import {
  isPathOutsideCheckout,
  resolveInsideCheckout,
  sha256Prefixed,
} from './observations.mjs';

const FILE_PATH_TOOLS = new Set(['read', 'edit', 'write', 'find', 'ls', 'grep']);

function isPlainObject(val) {
  if (val === null || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function sanitizeFileSegment(raw, fallback = 'artifact') {
  const cleaned = String(raw ?? '').replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 80) : fallback;
}

function summarizeInputDiff(beforeObj, afterObj) {
  const keys = new Set([...Object.keys(beforeObj ?? {}), ...Object.keys(afterObj ?? {})]);
  const changed = [];
  for (const key of [...keys].sort()) {
    const bVal = canonicalJson(beforeObj?.[key] ?? null);
    const aVal = canonicalJson(afterObj?.[key] ?? null);
    if (bVal !== aVal) {
      if (!Object.hasOwn(beforeObj ?? {}, key)) changed.push(`+${key}`);
      else if (!Object.hasOwn(afterObj ?? {}, key)) changed.push(`-${key}`);
      else changed.push(`~${key}`);
    }
  }
  if (changed.length === 0) return 'No input fields changed';
  return `Rewrote fields: ${changed.join(', ')}`.slice(0, 1000);
}

function defaultCompactOutput(text, isError, maxLines = 80) {
  const lines = String(text ?? '').split(/\r?\n/);
  if (lines.length <= maxLines) return String(text ?? '');
  const headCount = Math.max(10, Math.floor(maxLines * 0.4));
  const tailCount = Math.max(10, maxLines - headCount);
  const head = lines.slice(0, headCount);
  const tail = lines.slice(-tailCount);
  const omitted = lines.length - head.length - tail.length;
  const errorLines = isError
    ? lines
        .slice(headCount, lines.length - tailCount)
        .filter((l) => /\b(?:error|fail|exception|panic|assert|fatal)\b/i.test(l))
        .slice(0, 10)
    : [];
  const middle = [
    `... [${omitted} lines compacted] ...`,
    ...(errorLines.length > 0 ? ['[preserved error lines]', ...errorLines] : []),
  ];
  return [...head, ...middle, ...tail].join('\n');
}

function defaultStoreReferenceText(originalText, artifactPath, isError) {
  const lines = String(originalText ?? '').split(/\r?\n/);
  const totalBytes = Buffer.byteLength(String(originalText ?? ''), 'utf8');
  const previewLines = lines.slice(0, 20);
  const errorTail = isError
    ? lines.filter((l) => /\b(?:error|fail|exception|panic|assert|fatal)\b/i.test(l)).slice(-8)
    : [];
  const sections = [
    `[modulator: output stored outside checkout at ${artifactPath} (${totalBytes} bytes, ${lines.length} lines${isError ? ', error preserved' : ''})]`,
    previewLines.join('\n'),
  ];
  if (errorTail.length > 0) {
    sections.push('[error summary]\n' + errorTail.join('\n'));
  }
  return sections.join('\n');
}

/**
 * Built-in adapter safety check for direct and transformed tool inputs.
 */
export function defaultSafetyApprovalCheck({ tool, input, cwd, enforceCheckoutBoundary = true }) {
  if (!isPlainObject(input)) {
    return { approved: false, reason: 'Tool input must be a plain object' };
  }
  if (enforceCheckoutBoundary && cwd && FILE_PATH_TOOLS.has(tool)) {
    const rawPath = typeof input.path === 'string' ? input.path : typeof input.file === 'string' ? input.file : null;
    if (rawPath) {
      const check = resolveInsideCheckout(cwd, rawPath);
      if (!check.ok) {
        return {
          approved: false,
          reason: `Path "${rawPath}" escapes repository checkout (${check.reason})`,
        };
      }
    }
  }
  return { approved: true, reason: null };
}

/**
 * Build a validated `AdapterCapabilities` object for the Pi v2 adapter.
 */
export function buildPiAdapterCapabilities(overrides = {}) {
  const caps = {
    schema_version: SCHEMA_VERSIONS.ADAPTER_CAPABILITIES,
    adapter_id: overrides.adapter_id ?? 'pi',
    adapter_version: overrides.adapter_version ?? '2.0.0',
    display_name: overrides.display_name ?? 'Pi Coding Agent Adapter',
    capabilities: {
      ...DEFAULT_CAPABILITIES,
      ...(overrides.capabilities ?? {}),
    },
    storage: {
      artifact_dir_outside_checkout: true,
      local_records_default: true,
      ...(overrides.storage ?? {}),
    },
    budgets: {
      start: {
        ...DEFAULT_BUDGETS.start,
        ...(overrides.budgets?.start ?? {}),
      },
      mid_session: {
        ...DEFAULT_BUDGETS.mid_session,
        ...(overrides.budgets?.mid_session ?? {}),
      },
      retries: {
        ...DEFAULT_BUDGETS.retries,
        ...(overrides.budgets?.retries ?? {}),
      },
      parent_task_limits: {
        ...DEFAULT_BUDGETS.parent_task_limits,
        ...(overrides.budgets?.parent_task_limits ?? {}),
      },
    },
    conflict_resolution: {
      ...DEFAULT_CONFLICT_RESOLUTION,
      ...(overrides.conflict_resolution ?? {}),
    },
  };

  const check = validateAdapterCapabilities(caps);
  if (!check.ok) {
    throw new Error(`Invalid Pi adapter capabilities:\n- ${check.errors.join('\n- ')}`);
  }
  return caps;
}

/**
 * Create the Pi Modulator v2 Adapter conforming to `assertImplementsAdapter`.
 */
export function createPiAdapter(options = {}) {
  const cwd = resolve(options.cwd ?? process.cwd());
  const scratchDir = options.scratchDir
    ? resolve(options.scratchDir)
    : join(tmpdir(), 'pi-modulator-v2-scratch');
  const registry = options.registry ?? null;
  const clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
  const enforceCheckoutBoundary = options.enforceCheckoutBoundary !== false;
  const preferWorktree = options.preferWorktree !== false;
  const customApprovalCheck = typeof options.approvalCheck === 'function' ? options.approvalCheck : null;
  const reviewRunner = typeof options.reviewRunner === 'function' ? options.reviewRunner : null;
  const reviewTimeoutMs = options.reviewTimeoutMs ?? null;

  let mode = RUN_MODE_SET.has(options.mode) ? options.mode : 'active';
  let allowReviewCalls = options.allowReviewCalls !== false;

  const adapterCapabilities = buildPiAdapterCapabilities({
    adapter_id: options.adapter_id,
    adapter_version: options.adapter_version,
    display_name: options.display_name,
    capabilities: options.capabilities,
    storage: options.storage,
    budgets: options.budgets,
    conflict_resolution: options.conflict_resolution,
  });

  // Per-session mutable runtime state (strictly outside engine).
  const sessions = new Map();
  let lastEffects = null;

  function ensureSessionState(sessionId) {
    const key = sessionId || 'default';
    if (!sessions.has(key)) {
      sessions.set(key, {
        startSections: {},
        startFrozen: false,
        startBytes: 0,
        startMessages: 0,
        promptPrefixSha256: sha256Prefixed('{}'),
        pendingCallTells: new Map(),
        spentMs: 0,
        spentUsd: 0,
        reviewPasses: 0,
        reviewDepth: 0,
        model: null,
        approvalChecks: [],
        activeReviewControllers: new Set(),
      });
    }
    return sessions.get(key);
  }

  async function runApprovalCheck({ tool, input, originalInput = null, isTransformed = false, transform = null, event = null }) {
    const sessionState = ensureSessionState(event?.session_id);
    const builtIn = defaultSafetyApprovalCheck({ tool, input, cwd, enforceCheckoutBoundary });
    let result = builtIn;
    if (builtIn.approved && customApprovalCheck) {
      const custom = await customApprovalCheck({
        tool,
        input: structuredClone(input),
        originalInput: originalInput ? structuredClone(originalInput) : null,
        isTransformed,
        transform,
        event,
        cwd,
      });
      if (typeof custom === 'boolean') {
        result = { approved: custom, reason: custom ? null : 'Rejected by adapter approval check' };
      } else if (custom && typeof custom === 'object') {
        result = {
          approved: Boolean(custom.approved),
          reason: custom.approved ? null : String(custom.reason ?? 'Rejected by adapter approval check'),
        };
      } else {
        result = { approved: false, reason: 'Invalid approval check result (fail-closed)' };
      }
    }
    sessionState.approvalChecks.push({
      tool,
      isTransformed,
      transform,
      approved: result.approved,
      reason: result.reason,
      call_id: event?.call_id ?? null,
    });
    return result;
  }

  function ensureExternalSessionScratchDir(sessionId) {
    if (!isPathOutsideCheckout(scratchDir, cwd)) {
      return {
        ok: false,
        dir: null,
        reason: `Artifact scratch directory "${scratchDir}" must be strictly outside repository checkout "${cwd}"`,
      };
    }
    const dir = join(scratchDir, 'artifacts', sanitizeFileSegment(sessionId, 'session'));
    if (!isPathOutsideCheckout(dir, cwd)) {
      return {
        ok: false,
        dir: null,
        reason: `Session artifact directory "${dir}" resolved inside repository checkout`,
      };
    }
    mkdirSync(dir, { recursive: true });
    return { ok: true, dir, reason: null };
  }

  function createEmptyDeliveryContext(overrides = {}) {
    return {
      systemSections: {},
      toolInput: overrides.toolInput ?? null,
      inputRewrite: null,
      block: null,
      toolResult: overrides.toolResult ?? null,
      appendedToolNotes: [],
      turnTailMessages: [],
      finishRefusal: null,
      reviewOutcome: null,
      signal: overrides.signal ?? null,
      ...overrides,
    };
  }

  async function applyDecision(decision, event, deliveryContext = null) {
    const ctx = deliveryContext ?? createEmptyDeliveryContext();
    const actions = Array.isArray(decision?.actions) ? decision.actions : [];
    const sessionState = ensureSessionState(event?.session_id ?? decision?.session_id);

    if (event?.model) sessionState.model = event.model;
    if (event?.type === 'start' && typeof event.start?.review_depth === 'number') {
      sessionState.reviewDepth = event.start.review_depth;
    }
    if (typeof event?.observations?.elapsed_ms === 'number') {
      sessionState.spentMs = Math.max(sessionState.spentMs, event.observations.elapsed_ms);
    }
    if (typeof event?.usage?.spend_usd === 'number') {
      sessionState.spentUsd += event.usage.spend_usd;
    }

    // Silent or replay mode: strict zero-mutation guarantee.
    if (decision?.mode === 'silent' || decision?.mode === 'replay' || mode === 'silent') {
      const outcomes = actions.map((action) => ({
        record_id: action.record_id,
        rule_id: action.rule_id,
        status: 'proposed',
        injected_bytes: 0,
      }));
      lastEffects = { mode: 'silent', outcomes, ctx };
      return outcomes;
    }

    // Visible off switch: never mutate agent state.
    if (mode === 'off') {
      const outcomes = actions.map((action) => ({
        record_id: action.record_id,
        rule_id: action.rule_id,
        status: 'failed',
        injected_bytes: 0,
        failure_reason: 'Adapter is turned off',
      }));
      lastEffects = { mode: 'off', outcomes, ctx };
      return outcomes;
    }

    const outcomes = [];
    const caps = adapterCapabilities.capabilities;
    const budgets = adapterCapabilities.budgets;

    const hasToolRefusal =
      event?.type === 'tool_call' &&
      actions.some((a) => a.action_type === 'refuse' && a.target === 'call');
    const finishRefusalActions =
      event?.type === 'finish'
        ? actions.filter((a) => a.action_type === 'refuse' && a.target === 'finish')
        : [];
    const hasFinishRefusal = finishRefusalActions.length > 0;

    // Pre-combine finish refusals when multiple finish refusals are present.
    let combinedFinishReason = null;
    if (hasFinishRefusal && caps.refuse_finish) {
      const parts = [];
      const ruleIds = [];
      for (const a of finishRefusalActions) {
        if (a.message) parts.push(`[${a.rule_id}] ${a.message}`);
        ruleIds.push(a.rule_id);
        if (Array.isArray(a.combined_rule_ids)) {
          for (const cid of a.combined_rule_ids) {
            if (!ruleIds.includes(cid)) ruleIds.push(cid);
          }
        }
      }
      combinedFinishReason = parts.length > 0 ? parts.join('\n') : 'Finish attempt refused by modulator.';
      ctx.finishRefusal = {
        refused: true,
        reason: combinedFinishReason,
        ruleIds,
      };
    }

    let inputChanged = false;
    let outputChanged = false;

    const actionOrder = new Map(
      adapterCapabilities.conflict_resolution.action_precedence.map((t, i) => [t, i]),
    );
    const orderedActions = [...actions].sort(
      (a, b) => (actionOrder.get(a.action_type) ?? 99) - (actionOrder.get(b.action_type) ?? 99),
    );

    for (const action of orderedActions) {
      const id = { record_id: action.record_id, rule_id: action.rule_id };

      // ---------------- REFUSE ----------------
      if (action.action_type === 'refuse') {
        if (event?.type === 'tool_call') {
          if (!caps.refuse_call) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Unsupported adapter capability: refuse_call',
            });
            continue;
          }
          const reason = action.message || 'Tool call refused by modulator.';
          if (!ctx.block) {
            ctx.block = { block: true, reason, ruleIds: [action.rule_id] };
          } else {
            ctx.block.reason = `${ctx.block.reason}\n${reason}`;
            ctx.block.ruleIds = [...(ctx.block.ruleIds ?? []), action.rule_id];
          }
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: Buffer.byteLength(reason, 'utf8'),
          });
          continue;
        }

        if (event?.type === 'finish') {
          if (!caps.refuse_finish) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Unsupported adapter capability: refuse_finish',
            });
            continue;
          }
          const msg = action.message || combinedFinishReason || 'Finish refused by modulator.';
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: Buffer.byteLength(msg, 'utf8'),
          });
          continue;
        }

        outcomes.push({
          ...id,
          status: 'failed',
          injected_bytes: 0,
          failure_reason: `Refuse action not supported on event type "${event?.type}"`,
        });
        continue;
      }

      // ---------------- TELL ----------------
      if (action.action_type === 'tell') {
        if (!caps.tell) {
          outcomes.push({
            ...id,
            status: 'failed',
            injected_bytes: 0,
            failure_reason: 'Unsupported adapter capability: tell',
          });
          continue;
        }
        const message = typeof action.message === 'string' ? action.message : '';
        const bytes = Buffer.byteLength(message, 'utf8');

        if (event?.type === 'start') {
          if (sessionState.startFrozen) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Start prompt prefix is frozen to preserve KV prompt cache',
            });
            continue;
          }
          const maxBytes = budgets.start.max_bytes;
          const maxMessages = budgets.start.max_messages ?? Infinity;
          if (
            sessionState.startBytes + bytes > maxBytes ||
            sessionState.startMessages + 1 > maxMessages
          ) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: `Start prompt budget exceeded (used ${sessionState.startBytes}+${bytes}/${maxBytes} bytes, ${sessionState.startMessages + 1}/${maxMessages} messages)`,
            });
            continue;
          }
          const existing = sessionState.startSections.modulator_start;
          sessionState.startSections.modulator_start = existing
            ? `${existing}\n\n${message}`
            : message;
          sessionState.startBytes += bytes;
          sessionState.startMessages += 1;
          sessionState.promptPrefixSha256 = sha256Prefixed(canonicalJson(sessionState.startSections));
          ctx.systemSections = { ...sessionState.startSections };
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: bytes,
          });
          continue;
        }

        if (event?.type === 'tool_call') {
          if (hasToolRefusal || ctx.block?.block) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Tool call refused before execution; tell not attached to result',
            });
            continue;
          }
          // Attach to allowed tool call's result (preserving prompt cache).
          const callId = event.call_id;
          const list = sessionState.pendingCallTells.get(callId) ?? [];
          list.push(message);
          sessionState.pendingCallTells.set(callId, list);
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: bytes,
          });
          continue;
        }

        if (event?.type === 'tool_result') {
          ctx.appendedToolNotes.push(message);
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: bytes,
          });
          continue;
        }

        // Mid-session turn tail fallback (never mutates start prefix).
        ctx.turnTailMessages.push(message);
        outcomes.push({
          ...id,
          status: 'delivered',
          injected_bytes: bytes,
        });
        continue;
      }

      // ---------------- CHANGE ----------------
      if (action.action_type === 'change') {
        if (action.target === 'input' || event?.type === 'tool_call') {
          if (!caps.change_input) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Unsupported adapter capability: change_input',
            });
            continue;
          }
          if (hasToolRefusal || ctx.block?.block) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Tool call refused before execution; input transform skipped',
            });
            continue;
          }
          if (inputChanged) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'At most one input transform may be applied per tool call',
            });
            continue;
          }
          const transformDef = registry?.getTransform?.(action.transform);
          if (
            !transformDef ||
            typeof transformDef.apply !== 'function' ||
            !transformDef.targets.includes('input')
          ) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: `Unknown or incompatible input transform "${action.transform}"`,
            });
            continue;
          }

          const originalInput = isPlainObject(ctx.toolInput)
            ? ctx.toolInput
            : isPlainObject(event?.input)
              ? event.input
              : {};
          const beforeSha = sha256Prefixed(canonicalJson(originalInput));

          let transformed;
          try {
            transformed = transformDef.apply(
              structuredClone(originalInput),
              action.transform_params,
              { event, cwd, scratchDir },
            );
          } catch (err) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: `Input transform "${action.transform}" threw: ${String(err?.message ?? err)}`.slice(0, 1000),
            });
            continue;
          }

          if (!isPlainObject(transformed)) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: `Input transform "${action.transform}" did not return a plain object`,
            });
            continue;
          }

          // Re-run adapter safety/approval check on the transformed input BEFORE execution.
          const approval = await runApprovalCheck({
            tool: event.tool,
            input: transformed,
            originalInput,
            isTransformed: true,
            transform: action.transform,
            event,
          });
          if (!approval.approved) {
            const failReason = `Transformed input rejected by approval check: ${approval.reason}`.slice(0, 1000);
            ctx.block = { block: true, reason: failReason, ruleIds: [action.rule_id] };
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: failReason,
            });
            continue;
          }

          const afterSha = sha256Prefixed(canonicalJson(transformed));
          const summary = summarizeInputDiff(originalInput, transformed);
          inputChanged = true;
          ctx.toolInput = transformed;
          ctx.inputRewrite = {
            before_sha256: beforeSha,
            after_sha256: afterSha,
            summary,
          };
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: 0,
            input_rewrite: {
              before_sha256: beforeSha,
              after_sha256: afterSha,
              summary,
            },
          });
          continue;
        }

        if (action.target === 'output' || event?.type === 'tool_result') {
          if (!caps.change_output) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Unsupported adapter capability: change_output',
            });
            continue;
          }
          if (outputChanged) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'At most one output transform may be applied per tool result',
            });
            continue;
          }
          const transformDef = registry?.getTransform?.(action.transform);
          if (
            !transformDef ||
            typeof transformDef.apply !== 'function' ||
            !transformDef.targets.includes('output')
          ) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: `Unknown or incompatible output transform "${action.transform}"`,
            });
            continue;
          }

          const scratchCheck = ensureExternalSessionScratchDir(event?.session_id);
          if (!scratchCheck.ok) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: scratchCheck.reason.slice(0, 1000),
            });
            continue;
          }

          const originalText =
            typeof ctx.toolResult?.text === 'string'
              ? ctx.toolResult.text
              : typeof event?.output_excerpt === 'string'
                ? event.output_excerpt
                : '';
          const originalIsError = Boolean(ctx.toolResult?.isError ?? event?.is_error);

          let writtenArtifactPath = null;
          const writeExternalArtifact = (filename, data) => {
            const safeName = sanitizeFileSegment(filename, 'output.txt');
            const targetFile = join(scratchCheck.dir, safeName);
            if (!isPathOutsideCheckout(targetFile, cwd)) {
              throw new Error(`Refused to write artifact inside repository checkout: ${targetFile}`);
            }
            writeFileSync(targetFile, String(data ?? ''), 'utf8');
            writtenArtifactPath = targetFile;
            return targetFile;
          };

          let transformed;
          try {
            transformed = transformDef.apply(
              {
                text: originalText,
                content: ctx.toolResult?.content ?? [{ type: 'text', text: originalText }],
                isError: originalIsError,
                exitCode: event?.exit_code ?? null,
                tool: event?.tool,
                callId: event?.call_id,
                outputBytes: event?.output_bytes ?? Buffer.byteLength(originalText, 'utf8'),
                outputLines: event?.output_lines ?? (originalText ? originalText.split(/\r?\n/).length : 0),
              },
              action.transform_params,
              {
                event,
                cwd,
                scratchDir: scratchCheck.dir,
                writeExternalArtifact,
              },
            );
          } catch (err) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: `Output transform "${action.transform}" threw: ${String(err?.message ?? err)}`.slice(0, 1000),
            });
            continue;
          }

          let finalText = originalText;
          let storedPath =
            transformed?.stored_artifact_path ??
            transformed?.storedArtifactPath ??
            writtenArtifactPath ??
            null;

          if (typeof transformed === 'string') {
            finalText = transformed;
          } else if (transformed && typeof transformed === 'object') {
            if (typeof transformed.text === 'string' && transformed.text !== originalText) {
              finalText = transformed.text;
            } else if (action.transform === 'store_and_reference' || transformed.stored === true) {
              if (!storedPath) {
                storedPath = writeExternalArtifact(`${sanitizeFileSegment(event?.call_id, 'call')}.txt`, originalText);
              }
              finalText =
                typeof transformed.reference_text === 'string'
                  ? transformed.reference_text
                  : defaultStoreReferenceText(originalText, storedPath, originalIsError);
            } else if (action.transform === 'compact_output' || transformed.compacted === true) {
              const maxLines = action.transform_params?.max_lines ?? 80;
              finalText = defaultCompactOutput(originalText, originalIsError, maxLines);
            } else if (typeof transformed.text === 'string') {
              finalText = transformed.text;
            }
          }

          // Fail closed if a custom transform returned an artifact path inside the repo checkout.
          if (storedPath && !isPathOutsideCheckout(storedPath, cwd)) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: `Output transform attempted to store artifact inside checkout: ${storedPath}`.slice(0, 1000),
            });
            continue;
          }

          outputChanged = true;
          // CRITICAL INVARIANT: preserve original isError regardless of transform output.
          ctx.toolResult = {
            text: finalText,
            content: [{ type: 'text', text: finalText }],
            isError: originalIsError,
            storedArtifactPath: storedPath,
            transformed: true,
          };

          const injectedBytes = Buffer.byteLength(finalText, 'utf8');
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: injectedBytes,
            ...(storedPath ? { stored_artifact_path: storedPath } : {}),
          });
          continue;
        }
      }

      // ---------------- REVIEW ----------------
      if (action.action_type === 'review') {
        if (!caps.isolated_review) {
          outcomes.push({
            ...id,
            status: 'failed',
            injected_bytes: 0,
            failure_reason: 'Unsupported adapter capability: isolated_review',
          });
          continue;
        }
        if (event?.role !== 'build') {
          outcomes.push({
            ...id,
            status: 'failed',
            injected_bytes: 0,
            failure_reason: `Review action is gated to build role; skipped in "${event?.role}" role`,
          });
          continue;
        }
        if (hasFinishRefusal && adapterCapabilities.conflict_resolution.finish_refusals_before_review) {
          outcomes.push({
            ...id,
            status: 'failed',
            injected_bytes: 0,
            failure_reason: 'Skipped review because finish was refused',
          });
          continue;
        }

        const reviewController = new AbortController();
        const onExternalAbort = () => reviewController.abort(ctx.signal?.reason);
        if (ctx.signal) {
          if (ctx.signal.aborted) reviewController.abort(ctx.signal.reason);
          else ctx.signal.addEventListener('abort', onExternalAbort, { once: true });
        }
        sessionState.activeReviewControllers.add(reviewController);

        let reviewRes;
        try {
          reviewRes = await runIsolatedReview({
            cwd,
            scratchDir,
            parentSessionId: event.session_id,
            model: event.model ?? sessionState.model ?? 'unknown-model',
            reviewDepth: sessionState.reviewDepth,
            maxReviewDepth: budgets.retries.max_review_depth,
            currentReviewPasses: sessionState.reviewPasses,
            maxReviewPasses: budgets.retries.max_review_passes_per_session,
            allowReviewCalls,
            prompt: action.message ?? '',
            reviewBrief: event.observations?.facts?.review_brief ?? null,
            budgetLimits: budgets.parent_task_limits,
            spentMs: sessionState.spentMs,
            spentUsd: sessionState.spentUsd,
            reviewTimeoutMs,
            signal: reviewController.signal,
            preferWorktree,
            clock,
            reviewRunner,
          });
        } finally {
          sessionState.activeReviewControllers.delete(reviewController);
          if (ctx.signal) ctx.signal.removeEventListener('abort', onExternalAbort);
        }

        if (budgets.parent_task_limits.charge_reviews_and_retries) {
          sessionState.spentMs += reviewRes.elapsed_ms ?? 0;
          sessionState.spentUsd += reviewRes.spend_usd ?? 0;
        }
        if (reviewRes.review_result) {
          sessionState.reviewPasses += 1;
        }

        const hasBlockingFindings =
          reviewRes.review_result?.verdict === 'needs-fix' ||
          (Array.isArray(reviewRes.review_result?.findings) &&
            reviewRes.review_result.findings.some((f) => f.severity === 'blocking'));

        ctx.reviewOutcome = {
          ...reviewRes,
          needsRepair:
            !reviewRes.ok ||
            reviewRes.review_result?.verdict !== 'pass' ||
            hasBlockingFindings,
          repairPrompt: formatReviewFindingsForBuilder(reviewRes.review_result),
        };

        if (reviewRes.delivered) {
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: Buffer.byteLength(action.message ?? '', 'utf8'),
          });
        } else {
          outcomes.push({
            ...id,
            status: 'failed',
            injected_bytes: 0,
            failure_reason: (reviewRes.failure_reason ?? 'Isolated review failed').slice(0, 1000),
          });
        }
        continue;
      }

      outcomes.push({
        ...id,
        status: 'failed',
        injected_bytes: 0,
        failure_reason: `Unsupported action type "${action.action_type}"`,
      });
    }

    if (event?.type === 'start') {
      sessionState.startFrozen = true;
    }

    lastEffects = { mode, outcomes, ctx };
    return outcomes;
  }

  return {
    getCapabilities() {
      return structuredClone(adapterCapabilities);
    },

    applyDecision,

    // Adapter runtime controls & inspection helpers (outside Engine contract).
    getMode() {
      return mode;
    },

    setMode(nextMode) {
      if (!RUN_MODE_SET.has(nextMode)) {
        throw new Error(`Invalid Pi adapter mode "${nextMode}"; expected active, silent, or off`);
      }
      mode = nextMode;
    },

    getAllowReviewCalls() {
      return allowReviewCalls;
    },

    setAllowReviewCalls(enabled) {
      allowReviewCalls = Boolean(enabled);
    },

    getStartPrefixSections(sessionId) {
      return { ...ensureSessionState(sessionId).startSections };
    },

    getPromptPrefixSha256(sessionId) {
      return ensureSessionState(sessionId).promptPrefixSha256;
    },

    consumePendingCallTells(sessionId, callId) {
      const state = ensureSessionState(sessionId);
      const list = state.pendingCallTells.get(callId) ?? [];
      state.pendingCallTells.delete(callId);
      return list;
    },

    runApprovalCheck,

    createDeliveryContext: createEmptyDeliveryContext,

    getSessionAccounting(sessionId) {
      const st = ensureSessionState(sessionId);
      return {
        spentMs: st.spentMs,
        spentUsd: st.spentUsd,
        reviewPasses: st.reviewPasses,
        reviewDepth: st.reviewDepth,
        promptPrefixSha256: st.promptPrefixSha256,
        approvalChecks: structuredClone(st.approvalChecks),
      };
    },

    abortInFlightReviews(sessionId, reason = new Error('Session cancelled')) {
      const st = ensureSessionState(sessionId);
      for (const ctrl of st.activeReviewControllers) {
        if (!ctrl.signal.aborted) ctrl.abort(reason);
      }
    },

    resetSession(sessionId) {
      if (sessionId) sessions.delete(sessionId);
      else sessions.clear();
    },

    getLastEffects() {
      return lastEffects;
    },
  };
}
