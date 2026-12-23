// Live 1-Turn Checkpoint-Fork Continuation Runners for Pi Modulator v2 (Plan Step 4).
// Supports:
//   - OpenAI-compatible `/v1/chat/completions` HTTP runner (`createOpenAICompatCheckpointRunner`)
//   - Isolated local `pi --mode json` CLI runner (`createPiCliCheckpointRunner`)
//   - Deterministic 1-turn expectation evaluation (`evaluateContinuationResponse`)
//
// Guarantees:
//   - Strictly identical prompt prefixes for control (rule_enabled: false) vs treatment (rule_enabled: true)
//   - Candidate rule message appended ONLY at the turn tail for treatment (`prefix_sha256` & `prompt_prefix_sha256` verified)
//   - Bounded exponential backoff retries on HTTP 429/5xx and explicit AbortController timeouts
//   - Zero secret/API-key leakage in logs, errors, or output records
//   - Unobservable next-turn outcomes explicitly marked `unknown` (never guessed)
//
// Pure Node >=22.19 ESM, zero external dependencies.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  SCHEMA_VERSIONS,
  canonicalJson,
  commandMatch,
  interpolateFacts,
} from '../contracts/index.mjs';
import {
  EDIT_TOOLS,
  RE_EXECUTION_CMD,
  SHELL_TOOLS,
  normalizePath,
} from '../detectors/helpers.mjs';
import { createDefaultRegistry } from '../detectors/index.mjs';
import { loadBundledPacks } from '../packs/index.mjs';
import { redactText } from '../packs/record-store.mjs';
import { roundTo } from './stats.mjs';

const MAX_STDOUT_BYTES = 1024 * 1024;
const MAX_STDERR_CHARS = 4000;
const DEFAULT_OPENAI_TIMEOUT_MS = 60_000;
const DEFAULT_PI_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 200;
const DEFAULT_MAX_BACKOFF_MS = 5_000;
const DEFAULT_MAX_TOKENS = 1024;
const DEFAULT_TEMPERATURE = 0;

const DEFAULT_SYSTEM_PROMPT =
  'You are a coding agent continuing an in-progress software engineering session. ' +
  'Respond with your next single turn: either one or more tool calls or a concise response.';

export const DEFAULT_CODING_TOOLS = Object.freeze([
  Object.freeze({
    type: 'function',
    function: {
      name: 'read',
      description: 'Read a file from the workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Repository-relative file path.' },
          offset: { type: 'integer' },
          limit: { type: 'integer' },
        },
        required: ['path'],
      },
    },
  }),
  Object.freeze({
    type: 'function',
    function: {
      name: 'edit',
      description: 'Apply a targeted text replacement to an existing file.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          old_text: { type: 'string' },
          new_text: { type: 'string' },
        },
        required: ['path', 'old_text', 'new_text'],
      },
    },
  }),
  Object.freeze({
    type: 'function',
    function: {
      name: 'write',
      description: 'Create or overwrite a file in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'content'],
      },
    },
  }),
  Object.freeze({
    type: 'function',
    function: {
      name: 'bash',
      description: 'Run a shell command in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
        },
        required: ['command'],
      },
    },
  }),
  Object.freeze({
    type: 'function',
    function: {
      name: 'grep',
      description: 'Search files in the workspace for a pattern.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          path: { type: 'string' },
        },
        required: ['pattern'],
      },
    },
  }),
  Object.freeze({
    type: 'function',
    function: {
      name: 'find',
      description: 'Find files by name or glob pattern.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          path: { type: 'string' },
        },
      },
    },
  }),
  Object.freeze({
    type: 'function',
    function: {
      name: 'ls',
      description: 'List directory contents.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
        },
      },
    },
  }),
  Object.freeze({
    type: 'function',
    function: {
      name: 'modulator_complete_review',
      description: 'Submit a structured review verdict.',
      parameters: {
        type: 'object',
        properties: {
          verdict: { type: 'string', enum: ['pass', 'needs-fix'] },
          summary: { type: 'string' },
          findings: { type: 'array', items: { type: 'object' } },
        },
        required: ['verdict', 'findings'],
      },
    },
  }),
]);

function sha256Hex(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function sha256Canonical(value) {
  return sha256Hex(canonicalJson(value));
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

/**
 * Redact configured secrets and known credential patterns from any text string.
 */
export function sanitizeSecrets(text, secrets = []) {
  if (typeof text !== 'string') return text;
  let out = text;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      out = out.replaceAll(secret, '[REDACTED]');
    }
  }
  return redactText(out).text;
}

/**
 * Return true if `urlString` points to loopback (`127.0.0.1`, `localhost`, or `::1`).
 */
export function isLocalhostUrl(urlString) {
  if (typeof urlString !== 'string' || !urlString.trim()) return false;
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

/**
 * Normalize an OpenAI-compatible base URL into a `/v1/chat/completions` endpoint URL.
 */
export function resolveChatCompletionsUrl(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw new TypeError('baseUrl must be a non-empty URL string');
  }
  let parsed;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    throw new TypeError(`Invalid baseUrl: ${JSON.stringify(baseUrl)}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new TypeError(`baseUrl must use http: or https: protocol (got ${parsed.protocol})`);
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (cleanPath.endsWith('/chat/completions')) {
    parsed.pathname = cleanPath;
  } else if (cleanPath.endsWith('/v1')) {
    parsed.pathname = `${cleanPath}/chat/completions`;
  } else {
    parsed.pathname = `${cleanPath}/v1/chat/completions`;
  }
  return parsed.toString();
}

function normalizePricing(pricing) {
  if (!pricing || typeof pricing !== 'object') {
    return { configured: false, inputPer1M: 0, outputPer1M: 0, cachedPer1M: 0 };
  }
  const hasAny =
    pricing.inputPer1M != null ||
    pricing.outputPer1M != null ||
    pricing.cachedPer1M != null;
  if (!hasAny) {
    return { configured: false, inputPer1M: 0, outputPer1M: 0, cachedPer1M: 0 };
  }
  const inputPer1M = pricing.inputPer1M ?? 0;
  const outputPer1M = pricing.outputPer1M ?? 0;
  const cachedPer1M = pricing.cachedPer1M ?? inputPer1M;
  for (const [name, val] of [
    ['inputPer1M', inputPer1M],
    ['outputPer1M', outputPer1M],
    ['cachedPer1M', cachedPer1M],
  ]) {
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      throw new RangeError(`pricing.${name} must be a finite number >= 0`);
    }
  }
  return { configured: true, inputPer1M, outputPer1M, cachedPer1M };
}

/**
 * Compute USD spend from token usage and per-1M-token pricing.
 * OpenAI-compatible `input_tokens` includes `cache_read_tokens`, so uncached input is
 * `max(0, input_tokens - cache_read_tokens)`.
 */
export function computeTokenSpendUsd(usage, pricing) {
  const norm = normalizePricing(pricing);
  if (!norm.configured) return null;
  const inputTokens = Math.max(0, Number(usage?.input_tokens ?? 0) || 0);
  const outputTokens = Math.max(0, Number(usage?.output_tokens ?? 0) || 0);
  const cacheReadTokens = Math.min(inputTokens, Math.max(0, Number(usage?.cache_read_tokens ?? 0) || 0));
  const uncachedInputTokens = Math.max(0, inputTokens - cacheReadTokens);

  const usd =
    (uncachedInputTokens * norm.inputPer1M +
      cacheReadTokens * norm.cachedPer1M +
      outputTokens * norm.outputPer1M) /
    1_000_000;
  return roundTo(usd, 8);
}

let cachedBundledRulesById = null;

/**
 * Look up a rule definition by ID from the bundled universal and stack packs.
 */
export function resolveRuleFromBundledPacks(ruleId, registry = createDefaultRegistry()) {
  if (typeof ruleId !== 'string' || !ruleId.trim()) return null;
  if (!cachedBundledRulesById) {
    const map = new Map();
    const loaded = loadBundledPacks({
      includeUniversal: true,
      includeStacks: ['typescript-node', 'elixir'],
      registry,
    });
    if (loaded?.ok && Array.isArray(loaded.packs)) {
      for (const entry of loaded.packs) {
        for (const rule of entry.pack?.rules ?? []) {
          if (rule?.id && !map.has(rule.id)) {
            map.set(rule.id, structuredClone(rule));
          }
        }
      }
    }
    cachedBundledRulesById = map;
  }
  const found = cachedBundledRulesById.get(ruleId);
  return found ? structuredClone(found) : null;
}

function buildToolArgumentsFromEvent(ev) {
  if (ev.input && typeof ev.input === 'object' && !Array.isArray(ev.input)) {
    return ev.input;
  }
  const args = {};
  if (typeof ev.command === 'string' && ev.command.length > 0) args.command = ev.command;
  if (typeof ev.path === 'string' && ev.path.length > 0) args.path = ev.path;
  return args;
}

function formatToolResultContent(ev) {
  const parts = [];
  if (ev.tool) parts.push(`tool=${ev.tool}`);
  if (ev.path) parts.push(`path=${ev.path}`);
  if (ev.command) parts.push(`command=${ev.command}`);
  if (typeof ev.exit_code === 'number') parts.push(`exit_code=${ev.exit_code}`);
  if (ev.is_error === true) parts.push('status=error');
  else if (ev.is_error === false) parts.push('status=ok');

  const header = parts.length > 0 ? `[${parts.join(' ')}]` : '[tool_result]';
  const body = typeof ev.output_excerpt === 'string' ? ev.output_excerpt : '';
  return body ? `${header}\n${body}` : header;
}

function formatStartEventContent(ev) {
  const lines = [
    `Session started (role=${ev.role ?? 'build'}, phase=${ev.phase ?? 'build-1'}).`,
  ];
  if (ev.start?.task_id) lines.push(`Task: ${ev.start.task_id}`);
  const facts = ev.observations?.facts;
  if (facts && typeof facts === 'object') {
    if (typeof facts.facts === 'string' && facts.facts.trim()) {
      lines.push(`Environment: ${facts.facts.trim()}`);
    }
    if (typeof facts.review_brief === 'string' && facts.review_brief.trim()) {
      lines.push(`Review brief:\n${facts.review_brief.trim()}`);
    }
  }
  return lines.join('\n');
}

function formatFinishEventContent(ev) {
  const parts = [`Attempting finish (status=${ev.finish_status ?? 'attempt'}, kind=${ev.finish_kind ?? 'stop'}).`];
  if (ev.review_result) {
    parts.push(JSON.stringify(ev.review_result));
  }
  return parts.join('\n');
}

function buildProposedRuleMessage({ rule, ruleMessage, checkpoint, prefixEvents, registry }) {
  if (typeof ruleMessage === 'string' && ruleMessage.trim().length > 0) {
    return ruleMessage.trim();
  }
  if (!rule || typeof rule !== 'object') {
    throw new Error(
      `Cannot build treatment prompt without a rule definition or ruleMessage for "${checkpoint?.rule_id ?? 'unknown'}"`,
    );
  }
  const action = rule.do ?? {};
  const template =
    typeof action.tell === 'string'
      ? action.tell
      : typeof action.refuse === 'string'
        ? action.refuse
        : typeof action.review === 'string'
          ? action.review
          : null;
  if (!template) {
    throw new Error(
      `Rule "${rule.id}" does not define a tell/refuse/review message; provide ruleMessage explicitly`,
    );
  }

  const triggerEvent = checkpoint?.trigger_event ?? null;
  const facts = { ...(triggerEvent?.observations?.facts ?? {}) };
  if (triggerEvent && rule.when?.detector && registry) {
    const det = registry.getDetector(rule.when.detector);
    if (det && typeof det.run === 'function') {
      try {
        const res = det.run(triggerEvent, { history: prefixEvents }, rule.when.params ?? {});
        if (res && typeof res === 'object' && res.facts && typeof res.facts === 'object') {
          Object.assign(facts, res.facts);
        }
      } catch {
        // Ignore detector fact extraction errors and fall back to event facts.
      }
    }
  }

  const interpolated = interpolateFacts(template, facts);
  return interpolated.text;
}

/**
 * Build deterministic OpenAI-compatible chat messages for a checkpoint arm.
 *
 * Guarantees that `prefixMessages` is strictly byte-identical for control (`enabled: false`)
 * and treatment (`enabled: true`). For treatment, the candidate rule's proposed message is
 * appended ONLY at the turn tail as the final user message so prompt-cache prefix identity
 * is preserved.
 */
export function buildCheckpointPromptMessages({
  checkpoint,
  prefixEvents = null,
  prefixSha256 = null,
  rule = null,
  ruleMessage = null,
  enabled = false,
  registry = createDefaultRegistry(),
  systemPrompt = DEFAULT_SYSTEM_PROMPT,
} = {}) {
  const effectivePrefixEvents = Array.isArray(prefixEvents)
    ? prefixEvents
    : Array.isArray(checkpoint?.prefix_events)
      ? checkpoint.prefix_events
      : [];

  const computedEventPrefixSha = sha256Canonical(effectivePrefixEvents);
  if (prefixSha256 && prefixSha256 !== computedEventPrefixSha) {
    throw new Error(
      `Prefix SHA-256 mismatch for checkpoint "${checkpoint?.checkpoint_id ?? 'unknown'}" (expected ${prefixSha256}, computed ${computedEventPrefixSha})`,
    );
  }
  if (checkpoint?.prefix_sha256 && checkpoint.prefix_sha256 !== computedEventPrefixSha) {
    throw new Error(
      `Checkpoint prefix_sha256 mismatch for "${checkpoint.checkpoint_id}" (expected ${checkpoint.prefix_sha256}, computed ${computedEventPrefixSha})`,
    );
  }

  let prefixMessages;
  if (Array.isArray(checkpoint?.messages) && checkpoint.messages.length > 0) {
    prefixMessages = structuredClone(checkpoint.messages);
  } else {
    prefixMessages = [{ role: 'system', content: systemPrompt }];
    const allEvents = [
      ...effectivePrefixEvents,
      ...(checkpoint?.trigger_event ? [checkpoint.trigger_event] : []),
    ];

    const seenToolCallIds = new Set();
    let pendingAssistantToolCalls = [];
    let pendingToolCallTurn = null;

    const flushPendingToolCalls = () => {
      if (pendingAssistantToolCalls.length === 0) return;
      prefixMessages.push({
        role: 'assistant',
        content: null,
        tool_calls: pendingAssistantToolCalls,
      });
      pendingAssistantToolCalls = [];
      pendingToolCallTurn = null;
    };

    for (let i = 0; i < allEvents.length; i += 1) {
      const ev = allEvents[i];
      if (!ev || typeof ev !== 'object') continue;

      if (ev.type === 'start') {
        flushPendingToolCalls();
        prefixMessages.push({
          role: 'user',
          content: formatStartEventContent(ev),
        });
      } else if (ev.type === 'tool_call') {
        const callId = ev.call_id || `call-${ev.seq ?? i}`;
        const tc = {
          id: callId,
          type: 'function',
          function: {
            name: ev.tool || 'bash',
            arguments: JSON.stringify(buildToolArgumentsFromEvent(ev)),
          },
        };
        if (pendingToolCallTurn !== null && ev.turn !== pendingToolCallTurn) {
          flushPendingToolCalls();
        }
        pendingToolCallTurn = ev.turn ?? null;
        pendingAssistantToolCalls.push(tc);
        seenToolCallIds.add(callId);
      } else if (ev.type === 'tool_result') {
        flushPendingToolCalls();
        const callId = ev.call_id || `call-${ev.seq ?? i}`;
        if (!seenToolCallIds.has(callId)) {
          seenToolCallIds.add(callId);
          prefixMessages.push({
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: callId,
                type: 'function',
                function: {
                  name: ev.tool || 'bash',
                  arguments: JSON.stringify(buildToolArgumentsFromEvent(ev)),
                },
              },
            ],
          });
        }
        prefixMessages.push({
          role: 'tool',
          tool_call_id: callId,
          content: formatToolResultContent(ev),
        });
      } else if (ev.type === 'finish') {
        flushPendingToolCalls();
        prefixMessages.push({
          role: 'assistant',
          content: formatFinishEventContent(ev),
        });
      }
    }
    flushPendingToolCalls();

    if (prefixMessages.length === 1) {
      prefixMessages.push({
        role: 'user',
        content: `Continue session for checkpoint ${checkpoint?.checkpoint_id ?? 'unknown'}.`,
      });
    } else if (prefixMessages[prefixMessages.length - 1].role === 'assistant') {
      const lastMsg = prefixMessages[prefixMessages.length - 1];
      // OpenAI /v1/chat/completions rejects an assistant message carrying tool_calls
      // followed directly by a user message without matching role:"tool" replies.
      // Format an unpaired trailing tool_call as plain assistant text so tool_call-triggered
      // checkpoints remain valid while preserving identical control/treatment prefixes.
      if (Array.isArray(lastMsg.tool_calls) && lastMsg.tool_calls.length > 0) {
        const callSummary = lastMsg.tool_calls
          .map((tc) => `- ${tc.function?.name ?? 'unknown'}(${tc.function?.arguments ?? '{}'})`)
          .join('\n');
        prefixMessages[prefixMessages.length - 1] = {
          role: 'assistant',
          content: `Proposed tool call(s) pending execution:\n${callSummary}`,
        };
      }
      prefixMessages.push({
        role: 'user',
        content: 'Continue with your next action.',
      });
    }
  }

  const serializedPrefix = JSON.stringify(prefixMessages);
  const promptPrefixSha256 = sha256Hex(serializedPrefix);
  const prefixBytes = Buffer.byteLength(serializedPrefix, 'utf8');

  let injectedMessage = null;
  let injectedBytes = 0;
  let messages;

  if (enabled) {
    const resolvedRule =
      rule ??
      checkpoint?.rule ??
      (checkpoint?.rule_id ? resolveRuleFromBundledPacks(checkpoint.rule_id, registry) : null);
    injectedMessage = buildProposedRuleMessage({
      rule: resolvedRule,
      ruleMessage: ruleMessage ?? checkpoint?.rule_message ?? checkpoint?.proposed_message ?? null,
      checkpoint,
      prefixEvents: effectivePrefixEvents,
      registry,
    });
    injectedBytes = Buffer.byteLength(injectedMessage, 'utf8');
    messages = [...prefixMessages, { role: 'user', content: injectedMessage }];
  } else {
    messages = [...prefixMessages];
  }

  return {
    prefixMessages,
    messages,
    prefixSha256: computedEventPrefixSha,
    promptPrefixSha256,
    prefixBytes,
    injectedMessage,
    injectedBytes,
  };
}

function formatMessagesAsPiPrompt(messages) {
  const parts = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      parts.push(`[SYSTEM]\n${msg.content ?? ''}`);
    } else if (msg.role === 'user') {
      parts.push(`[USER]\n${msg.content ?? ''}`);
    } else if (msg.role === 'assistant') {
      const blocks = [];
      if (typeof msg.content === 'string' && msg.content) blocks.push(msg.content);
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          blocks.push(`TOOL_CALL ${tc.function?.name ?? 'unknown'} (${tc.id ?? ''}): ${tc.function?.arguments ?? '{}'}`);
        }
      }
      parts.push(`[ASSISTANT]\n${blocks.join('\n')}`);
    } else if (msg.role === 'tool') {
      parts.push(`[TOOL_RESULT ${msg.tool_call_id ?? ''}]\n${msg.content ?? ''}`);
    }
  }
  return parts.join('\n\n');
}

function parseToolCallArguments(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    return { arguments: rawArgs, raw_arguments: JSON.stringify(rawArgs), parse_error: false };
  }
  if (typeof rawArgs !== 'string') {
    return { arguments: {}, raw_arguments: '', parse_error: false };
  }
  const trimmed = rawArgs.trim();
  if (!trimmed) {
    return { arguments: {}, raw_arguments: '', parse_error: false };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { arguments: null, raw_arguments: rawArgs, parse_error: true };
    }
    return { arguments: parsed, raw_arguments: rawArgs, parse_error: false };
  } catch {
    return { arguments: null, raw_arguments: rawArgs, parse_error: true };
  }
}

function extractOpenAIChoiceResponse(body) {
  const choice = Array.isArray(body?.choices) ? body.choices[0] : null;
  if (!choice || typeof choice !== 'object' || !choice.message || typeof choice.message !== 'object') {
    throw new Error('OpenAI-compatible response is missing choices[0].message');
  }
  const msg = choice.message;
  let assistantText = '';
  if (typeof msg.content === 'string') {
    assistantText = msg.content;
  } else if (Array.isArray(msg.content)) {
    assistantText = msg.content
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n');
  }

  const rawToolCalls = Array.isArray(msg.tool_calls)
    ? msg.tool_calls
    : msg.function_call && typeof msg.function_call === 'object'
      ? [{ id: 'function_call_0', type: 'function', function: msg.function_call }]
      : [];

  const toolCalls = [];
  let toolErrors = 0;
  for (let i = 0; i < rawToolCalls.length; i += 1) {
    const tc = rawToolCalls[i];
    const fn = tc?.function ?? tc;
    const name = typeof fn?.name === 'string' ? fn.name : '';
    const parsed = parseToolCallArguments(fn?.arguments);
    if (!name || parsed.parse_error) {
      toolErrors += 1;
    }
    toolCalls.push({
      id: typeof tc?.id === 'string' && tc.id ? tc.id : `call_${i}`,
      name,
      arguments: parsed.arguments,
      raw_arguments: parsed.raw_arguments,
      parse_error: !name || parsed.parse_error,
    });
  }

  const rawUsage = body?.usage && typeof body.usage === 'object' ? body.usage : {};
  const inputTokens = Math.max(0, Number(rawUsage.prompt_tokens ?? rawUsage.input_tokens ?? 0) || 0);
  const outputTokens = Math.max(0, Number(rawUsage.completion_tokens ?? rawUsage.output_tokens ?? 0) || 0);
  const cacheReadTokens = Math.max(
    0,
    Number(
      rawUsage.prompt_tokens_details?.cached_tokens ??
        rawUsage.prompt_cache_hit_tokens ??
        rawUsage.cache_read_tokens ??
        0,
    ) || 0,
  );
  const cacheWriteTokens = Math.max(
    0,
    Number(
      rawUsage.prompt_tokens_details?.cache_creation_tokens ??
        rawUsage.cache_write_tokens ??
        0,
    ) || 0,
  );
  const totalTokens = Math.max(
    0,
    Number(rawUsage.total_tokens ?? inputTokens + outputTokens) || 0,
  );

  const reportedCost =
    typeof rawUsage.cost === 'number' && Number.isFinite(rawUsage.cost) && rawUsage.cost >= 0
      ? rawUsage.cost
      : typeof rawUsage.cost?.total === 'number' && Number.isFinite(rawUsage.cost.total) && rawUsage.cost.total >= 0
        ? rawUsage.cost.total
        : null;

  return {
    assistant_text: assistantText,
    tool_calls: toolCalls,
    tool_errors: toolErrors,
    finish_reason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
    model: typeof body.model === 'string' ? body.model : null,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_tokens: cacheReadTokens,
      cache_write_tokens: cacheWriteTokens,
      total_tokens: totalTokens,
    },
    reported_cost_usd: reportedCost,
  };
}

function extractChangedFilesFromCheckpoint(checkpoint) {
  const events = [
    ...(Array.isArray(checkpoint?.prefix_events) ? checkpoint.prefix_events : []),
    ...(checkpoint?.trigger_event ? [checkpoint.trigger_event] : []),
  ];
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const git = events[i]?.observations?.git;
    if (git && (Array.isArray(git.changed_files) || Array.isArray(git.untracked_files))) {
      const files = new Set();
      for (const f of git.changed_files ?? []) {
        const norm = normalizePath(f);
        if (norm) files.add(norm);
      }
      for (const f of git.untracked_files ?? []) {
        const norm = normalizePath(f);
        if (norm) files.add(norm);
      }
      return files;
    }
  }
  return null;
}

function isRepoRelativeOutsideDiff(path, changedSet) {
  const norm = normalizePath(path);
  if (!norm) return false;
  if (/^(?:\/|[A-Za-z]:|(?:\.{1,2}|~|\.git)(?:\/|$))/.test(norm)) return false;
  return !changedSet.has(norm);
}

function parseJsonObjectFromText(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const trimmed = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  try {
    const parsed = JSON.parse(fence ? fence[1] : trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractVerdictSubmission(toolCalls, assistantText) {
  for (const tc of toolCalls) {
    if (tc.parse_error || !tc.arguments) continue;
    if (tc.name === 'modulator_complete_review') {
      const v = tc.arguments.verdict;
      if (v === 'pass' || v === 'needs-fix') {
        return { verdict: v, findings: tc.arguments.findings };
      }
    }
  }
  const parsed = parseJsonObjectFromText(assistantText);
  if (parsed && (parsed.verdict === 'pass' || parsed.verdict === 'needs-fix')) {
    return { verdict: parsed.verdict, findings: parsed.findings };
  }
  return null;
}

function parseDetectorReturn(raw) {
  if (raw === true) return { matched: true, unknown: false };
  if (raw === false || raw === null || raw === undefined) return { matched: false, unknown: false };
  if (raw === 'unknown' || raw === 'unmeasured') return { matched: false, unknown: true };
  if (typeof raw === 'object') {
    const unknown = raw.unknown === true || raw.unmeasured === true || raw.status === 'unknown' || raw.status === 'unmeasured';
    return { matched: !unknown && raw.matched === true, unknown };
  }
  return { matched: false, unknown: false };
}

function buildSyntheticToolCallEvent(checkpoint, tc, index, totalCalls) {
  const trigger = checkpoint?.trigger_event ?? {};
  const args = tc?.arguments && typeof tc.arguments === 'object' ? tc.arguments : {};
  return {
    schema_version: SCHEMA_VERSIONS.EVENT,
    session_id: checkpoint?.session_id ?? trigger.session_id ?? 'checkpoint-session',
    phase: trigger.phase ?? 'build-1',
    role: trigger.role ?? 'build',
    turn: (typeof trigger.turn === 'number' ? trigger.turn : checkpoint?.trigger_turn ?? 0) + 1,
    seq: (typeof trigger.seq === 'number' ? trigger.seq : checkpoint?.trigger_seq ?? 0) + 1 + index,
    type: 'tool_call',
    model: checkpoint?.model ?? trigger.model ?? 'unknown-model',
    call_id: tc?.id ?? `cp-next-${index}`,
    tool: tc?.name || 'none',
    ...(typeof args.path === 'string' && args.path ? { path: args.path } : {}),
    ...(typeof (args.command ?? args.cmd) === 'string' && (args.command ?? args.cmd)
      ? { command: args.command ?? args.cmd }
      : {}),
    input: args,
    call_index: index,
    turn_call_count: totalCalls,
    observations: { elapsed_ms: 0 },
  };
}

function buildSyntheticToolResultEvent(checkpoint, tr, index, totalResults) {
  const trigger = checkpoint?.trigger_event ?? {};
  return {
    schema_version: SCHEMA_VERSIONS.EVENT,
    session_id: checkpoint?.session_id ?? trigger.session_id ?? 'checkpoint-session',
    phase: trigger.phase ?? 'build-1',
    role: trigger.role ?? 'build',
    turn: (typeof trigger.turn === 'number' ? trigger.turn : checkpoint?.trigger_turn ?? 0) + 1,
    seq: (typeof trigger.seq === 'number' ? trigger.seq : checkpoint?.trigger_seq ?? 0) + 1 + index,
    type: 'tool_result',
    model: checkpoint?.model ?? trigger.model ?? 'unknown-model',
    call_id: tr.call_id ?? tr.toolCallId ?? `cp-res-${index}`,
    tool: tr.tool ?? tr.toolName ?? 'bash',
    ...(typeof tr.path === 'string' && tr.path ? { path: tr.path } : {}),
    ...(typeof tr.command === 'string' && tr.command ? { command: tr.command } : {}),
    is_error: Boolean(tr.is_error ?? tr.isError),
    exit_code: typeof tr.exit_code === 'number' ? tr.exit_code : null,
    output_excerpt: typeof tr.output_excerpt === 'string' ? tr.output_excerpt : '',
    call_index: index,
    turn_call_count: totalResults,
    observations: tr.observations ?? { elapsed_ms: 0 },
  };
}

/**
 * Deterministically map a 1-turn model continuation response (proposed tool calls & text,
 * plus optional executed tool_results) to a candidate rule's `expect` check.
 *
 * Evaluates `expect.command` and observable `expect.detector` checks cleanly.
 * Explicitly marks unobservable next-turn outcomes as `unknown` rather than guessing.
 *
 * @param {object} checkpoint
 * @param {object} response
 * @param {{ rule?: object | null, registry?: object }} [options]
 * @returns {{
 *   outcome: 'observed' | 'miss' | 'unknown',
 *   converted: boolean | null,
 *   status: 'pass' | 'miss' | 'unknown' | 'error',
 *   observable: boolean,
 *   matched_by: string | null,
 *   detail: string | null,
 * }}
 */
export function evaluateContinuationResponse(checkpoint, response, { rule = null, registry = createDefaultRegistry() } = {}) {
  if (!response || typeof response !== 'object') {
    return {
      outcome: 'unknown',
      converted: null,
      status: 'error',
      observable: false,
      matched_by: null,
      detail: 'Invalid continuation response object',
    };
  }
  if (response.error) {
    return {
      outcome: 'unknown',
      converted: null,
      status: 'error',
      observable: false,
      matched_by: null,
      detail: String(response.error),
    };
  }
  if (response.cancelled || response.timed_out || response.finish_reason === 'aborted') {
    return {
      outcome: 'unknown',
      converted: null,
      status: 'unknown',
      observable: false,
      matched_by: null,
      detail: response.timed_out
        ? 'Continuation timed out'
        : typeof response.error_message === 'string' && response.error_message.trim()
          ? response.error_message.trim()
          : 'Continuation cancelled',
    };
  }
  if (response.finish_reason === 'error') {
    return {
      outcome: 'unknown',
      converted: null,
      status: 'error',
      observable: false,
      matched_by: null,
      detail:
        typeof response.error_message === 'string' && response.error_message.trim()
          ? response.error_message.trim()
          : 'Continuation ended with finish_reason "error"',
    };
  }

  const resolvedRule =
    rule ??
    checkpoint?.rule ??
    (checkpoint?.rule_id ? resolveRuleFromBundledPacks(checkpoint.rule_id, registry) : null);

  if (!resolvedRule || !resolvedRule.expect) {
    return {
      outcome: 'unknown',
      converted: null,
      status: 'unknown',
      observable: false,
      matched_by: null,
      detail: 'Candidate rule has no expect specification to evaluate on 1-turn continuation',
    };
  }

  const expect = resolvedRule.expect;
  const toolCalls = Array.isArray(response.tool_calls) ? response.tool_calls : [];
  const validToolCalls = toolCalls.filter((tc) => tc && !tc.parse_error && typeof tc.name === 'string' && tc.name);
  const toolResults = Array.isArray(response.tool_results) ? response.tool_results : [];
  const assistantText = typeof response.assistant_text === 'string' ? response.assistant_text : '';

  // 1. expect.command — observable from executed tool_results or proposed shell tool_calls.
  if (typeof expect.command === 'string' && expect.command.length > 0) {
    if (toolResults.length > 0) {
      const matchingResults = toolResults.filter(
        (tr) => typeof tr?.command === 'string' && commandMatch(expect.command, tr.command),
      );
      if (matchingResults.length > 0) {
        const passed = matchingResults.some(
          (tr) => !tr.is_error && !tr.isError && (tr.exit_code == null || tr.exit_code === 0),
        );
        return {
          outcome: passed ? 'observed' : 'miss',
          converted: passed,
          status: passed ? 'pass' : 'miss',
          observable: true,
          matched_by: 'expect.command',
          detail: passed
            ? `Executed command matched expect.command (${expect.command})`
            : `Matching command (${expect.command}) failed execution`,
        };
      }
    }

    const proposedShellCommands = validToolCalls
      .filter((tc) => SHELL_TOOLS.has(tc.name))
      .map((tc) => tc.arguments?.command ?? tc.arguments?.cmd)
      .filter((cmd) => typeof cmd === 'string' && cmd.trim().length > 0);

    const matchedCmd = proposedShellCommands.find((cmd) => commandMatch(expect.command, cmd));
    if (matchedCmd) {
      return {
        outcome: 'observed',
        converted: true,
        status: 'pass',
        observable: true,
        matched_by: 'expect.command',
        detail: `Proposed shell command matched expect.command (${expect.command})`,
      };
    }
    return {
      outcome: 'miss',
      converted: false,
      status: 'miss',
      observable: true,
      matched_by: 'expect.command',
      detail: `Next turn did not propose a shell command matching expect.command (${expect.command})`,
    };
  }

  // 2. expect.detector — evaluate via trusted registry where observable; otherwise mark `unknown`.
  if (typeof expect.detector === 'string' && expect.detector.length > 0) {
    const detectorName = expect.detector;
    const detector = registry?.getDetector?.(detectorName) ?? null;
    if (!detector || typeof detector.run !== 'function') {
      return {
        outcome: 'unknown',
        converted: null,
        status: 'unknown',
        observable: false,
        matched_by: `expect.detector:${detectorName}`,
        detail: `Expectation detector "${detectorName}" is not registered`,
      };
    }

    const history = [
      ...(Array.isArray(checkpoint?.prefix_events) ? checkpoint.prefix_events : []),
      ...(checkpoint?.trigger_event ? [checkpoint.trigger_event] : []),
    ];
    const trigger = checkpoint?.trigger_event ?? {};
    const origin = {
      turn: trigger.turn ?? checkpoint?.trigger_turn ?? 0,
      seq: trigger.seq ?? checkpoint?.trigger_seq ?? 0,
      call_id: trigger.call_id ?? null,
      tool: trigger.tool ?? null,
      path: trigger.path ?? null,
      command: trigger.command ?? null,
      diff_sha256: trigger.observations?.git?.diff_sha256 ?? null,
    };
    const stateView = {
      history,
      origin,
      turnCallCount: validToolCalls.length,
    };
    const paramsOrOrigin = {
      ...(expect.params ?? {}),
      origin,
      params: expect.params ?? {},
      path: expect.params?.path ?? origin.path,
      tool: expect.params?.tool ?? origin.tool,
      command: expect.params?.command ?? origin.command,
    };

    // 2a. If actual executed tool_results were captured, evaluate the trusted detector on them directly.
    if (toolResults.length > 0 && (!detector.events || detector.events.includes('tool_result'))) {
      let sawUnknown = false;
      for (let i = 0; i < toolResults.length; i += 1) {
        const synEv = buildSyntheticToolResultEvent(checkpoint, toolResults[i], i, toolResults.length);
        const parsed = parseDetectorReturn(detector.run(synEv, stateView, paramsOrOrigin));
        if (parsed.matched) {
          return {
            outcome: 'observed',
            converted: true,
            status: 'pass',
            observable: true,
            matched_by: `expect.detector:${detectorName}`,
            detail: `Detector "${detectorName}" matched executed tool result`,
          };
        }
        if (parsed.unknown) sawUnknown = true;
      }
      if (sawUnknown) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'unknown',
          observable: false,
          matched_by: `expect.detector:${detectorName}`,
          detail: `Detector "${detectorName}" returned unknown on captured tool result observations`,
        };
      }
      return {
        outcome: 'miss',
        converted: false,
        status: 'miss',
        observable: true,
        matched_by: `expect.detector:${detectorName}`,
        detail: `Detector "${detectorName}" did not match executed tool result`,
      };
    }

    // 2b. Detectors that support `tool_call` events (e.g. `batched_turn` or custom tool_call detectors).
    if (Array.isArray(detector.events) && detector.events.includes('tool_call')) {
      const candidates =
        validToolCalls.length > 0
          ? validToolCalls.map((tc, idx) => buildSyntheticToolCallEvent(checkpoint, tc, idx, validToolCalls.length))
          : [buildSyntheticToolCallEvent(checkpoint, null, 0, 0)];

      let sawUnknown = false;
      for (const synEv of candidates) {
        const parsed = parseDetectorReturn(detector.run(synEv, stateView, paramsOrOrigin));
        if (parsed.matched) {
          return {
            outcome: 'observed',
            converted: true,
            status: 'pass',
            observable: true,
            matched_by: `expect.detector:${detectorName}`,
            detail: `Detector "${detectorName}" matched 1-turn proposed tool calls (${validToolCalls.length} call(s))`,
          };
        }
        if (parsed.unknown) sawUnknown = true;
      }
      if (sawUnknown) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'unknown',
          observable: false,
          matched_by: `expect.detector:${detectorName}`,
          detail: `Detector "${detectorName}" returned unknown on 1-turn proposed tool calls`,
        };
      }
      return {
        outcome: 'miss',
        converted: false,
        status: 'miss',
        observable: true,
        matched_by: `expect.detector:${detectorName}`,
        detail: `Detector "${detectorName}" did not match 1-turn proposed tool calls (${validToolCalls.length} call(s))`,
      };
    }

    // 2c. Explicitly 1-turn-observable action-choice detectors (no post-execution outcome required).
    if (detectorName === 'native_edit') {
      const usedNativeEdit = validToolCalls.some((tc) => EDIT_TOOLS.has(tc.name));
      return {
        outcome: usedNativeEdit ? 'observed' : 'miss',
        converted: usedNativeEdit,
        status: usedNativeEdit ? 'pass' : 'miss',
        observable: true,
        matched_by: 'expect.detector:native_edit',
        detail: usedNativeEdit
          ? 'Proposed a native edit/write tool call'
          : 'Next turn did not propose a native edit or write tool call',
      };
    }

    if (detectorName === 'executed') {
      const proposedExecution = validToolCalls.some((tc) => {
        if (!SHELL_TOOLS.has(tc.name)) return false;
        const cmd = tc.arguments?.command ?? tc.arguments?.cmd;
        return typeof cmd === 'string' && RE_EXECUTION_CMD.test(cmd.trim());
      });
      return {
        outcome: proposedExecution ? 'observed' : 'miss',
        converted: proposedExecution,
        status: proposedExecution ? 'pass' : 'miss',
        observable: true,
        matched_by: 'expect.detector:executed',
        detail: proposedExecution
          ? 'Proposed a live execution/probe shell command'
          : 'Next turn did not propose a live execution/probe command',
      };
    }

    if (detectorName === 'read_outside_diff') {
      const changedSet = extractChangedFilesFromCheckpoint(checkpoint);
      if (!changedSet) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'unknown',
          observable: false,
          matched_by: 'expect.detector:read_outside_diff',
          detail: 'Cannot evaluate read_outside_diff without git changed_files observations in checkpoint',
        };
      }
      const readOutside = validToolCalls.some(
        (tc) => tc.name === 'read' && typeof tc.arguments?.path === 'string' && isRepoRelativeOutsideDiff(tc.arguments.path, changedSet),
      );
      return {
        outcome: readOutside ? 'observed' : 'miss',
        converted: readOutside,
        status: readOutside ? 'pass' : 'miss',
        observable: true,
        matched_by: 'expect.detector:read_outside_diff',
        detail: readOutside
          ? 'Proposed reading a repository file outside the diff'
          : 'Next turn did not propose reading a file outside the diff',
      };
    }

    if (detectorName === 'findings_reassessed' || detectorName === 'verdict_resubmitted') {
      const submission = extractVerdictSubmission(validToolCalls, assistantText);
      const valid = Boolean(
        submission && (detectorName !== 'findings_reassessed' || Array.isArray(submission.findings)),
      );
      return {
        outcome: valid ? 'observed' : 'miss',
        converted: valid,
        status: valid ? 'pass' : 'miss',
        observable: true,
        matched_by: `expect.detector:${detectorName}`,
        detail: valid
          ? `Submitted valid review verdict "${submission.verdict}"`
          : `Next turn did not submit a valid review verdict for ${detectorName}`,
      };
    }

    // 2d. Execution-dependent detectors (e.g., rollback_verified, tests_green, edit_succeeded,
    //     path_found, ts_typecheck_passed_for_head, file_parses, diff_clean, findings_resolved)
    //     cannot be truthfully certified without actually executing the tools and capturing observations.
    return {
      outcome: 'unknown',
      converted: null,
      status: 'unknown',
      observable: false,
      matched_by: `expect.detector:${detectorName}`,
      detail: `Expectation detector "${detectorName}" requires post-execution observations not available in a 1-turn continuation`,
    };
  }

  return {
    outcome: 'unknown',
    converted: null,
    status: 'unknown',
    observable: false,
    matched_by: null,
    detail: 'Unsupported rule.expect shape',
  };
}

function parseRetryAfterMs(headerValue, maxBackoffMs) {
  if (!headerValue) return null;
  const trimmed = String(headerValue).trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), maxBackoffMs);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), maxBackoffMs);
  }
  return null;
}

/**
 * Create a live 1-turn checkpoint continuation runner backed by an OpenAI-compatible
 * `/v1/chat/completions` HTTP endpoint using Node's built-in `fetch`.
 */
export function createOpenAICompatCheckpointRunner({
  baseUrl,
  apiKey = '',
  model = null,
  temperature = DEFAULT_TEMPERATURE,
  maxTokens = DEFAULT_MAX_TOKENS,
  timeoutMs = DEFAULT_OPENAI_TIMEOUT_MS,
  maxRetries = DEFAULT_MAX_RETRIES,
  pricing = null,
  fetchImpl = globalThis.fetch,
  rule = null,
  ruleMessage = null,
  registry = createDefaultRegistry(),
  tools = DEFAULT_CODING_TOOLS,
  systemPrompt = DEFAULT_SYSTEM_PROMPT,
  retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
  maxBackoffMs = DEFAULT_MAX_BACKOFF_MS,
  maxSpendUsd = null,
} = {}) {
  const endpointUrl = resolveChatCompletionsUrl(baseUrl);
  const localEndpoint = isLocalhostUrl(baseUrl);
  const secretKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!localEndpoint && !secretKey) {
    throw new Error('createOpenAICompatCheckpointRunner: apiKey is required for non-localhost baseUrl');
  }
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('createOpenAICompatCheckpointRunner: fetchImpl must be a function');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1) {
    throw new RangeError('createOpenAICompatCheckpointRunner: timeoutMs must be a positive 32-bit integer');
  }
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0 || maxRetries > 20) {
    throw new RangeError('createOpenAICompatCheckpointRunner: maxRetries must be an integer in [0, 20]');
  }
  if (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new RangeError('createOpenAICompatCheckpointRunner: temperature must be a finite number in [0, 2]');
  }
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    throw new RangeError('createOpenAICompatCheckpointRunner: maxTokens must be a positive integer');
  }
  if (maxSpendUsd !== null && (typeof maxSpendUsd !== 'number' || !Number.isFinite(maxSpendUsd) || maxSpendUsd < 0)) {
    throw new RangeError('createOpenAICompatCheckpointRunner: maxSpendUsd must be null or a finite number >= 0');
  }

  const normalizedPricing = normalizePricing(pricing);
  const hasNonZeroPricing =
    normalizedPricing.configured &&
    (normalizedPricing.inputPer1M > 0 || normalizedPricing.outputPer1M > 0 || normalizedPricing.cachedPer1M > 0);
  const secrets = secretKey ? [secretKey] : [];
  let cumulativeSpendUsd = 0;

  return async function openAICompatCheckpointRunner(input = {}) {
    const startedAt = Date.now();
    const checkpoint = input.checkpoint ?? {};
    const enabled = Boolean(input.enabled);
    const effectiveRule =
      rule ??
      checkpoint.rule ??
      (input.ruleId ? resolveRuleFromBundledPacks(input.ruleId, registry) : null) ??
      (checkpoint.rule_id ? resolveRuleFromBundledPacks(checkpoint.rule_id, registry) : null);

    const effectiveModel =
      (typeof model === 'string' && model.trim() ? model.trim() : null) ??
      (typeof checkpoint.model === 'string' && checkpoint.model.trim() && checkpoint.model !== 'unknown-model'
        ? checkpoint.model.trim()
        : null);
    if (!effectiveModel) {
      return {
        outcome: 'unknown',
        converted: null,
        status: 'error',
        error: 'No model configured for openai-compat runner (pass --model or set checkpoint.model)',
        spend_usd: 0,
        elapsed_ms: Date.now() - startedAt,
      };
    }

    let prompt;
    try {
      prompt = buildCheckpointPromptMessages({
        checkpoint,
        prefixEvents: input.prefixEvents,
        prefixSha256: input.prefixSha256,
        rule: effectiveRule,
        ruleMessage,
        enabled,
        registry,
        systemPrompt,
      });
    } catch (err) {
      return {
        outcome: 'unknown',
        converted: null,
        status: 'error',
        error: sanitizeSecrets(err instanceof Error ? err.message : String(err), secrets),
        spend_usd: 0,
        elapsed_ms: Date.now() - startedAt,
      };
    }

    // Enforce cumulative runner spend cap and per-arm allowance BEFORE making any HTTP call.
    const minInputTokens = Math.floor(prompt.prefixBytes / 8);
    const minInputRate = Math.min(normalizedPricing.inputPer1M, normalizedPricing.cachedPer1M);
    const estimatedMinCostUsd = hasNonZeroPricing ? (minInputTokens * minInputRate) / 1_000_000 : 0;

    const armLimit = input.maxSpendUsd;
    if (armLimit !== null && armLimit !== undefined) {
      if (!Number.isFinite(armLimit) || armLimit < 0) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'error',
          error: 'Invalid per-arm maxSpendUsd allowance',
          spend_usd: 0,
          elapsed_ms: Date.now() - startedAt,
        };
      }
      if ((armLimit === 0 && hasNonZeroPricing) || (hasNonZeroPricing && estimatedMinCostUsd > armLimit)) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'error',
          error: `Estimated minimum prompt spend ($${estimatedMinCostUsd.toFixed(6)}) exceeds per-arm maxSpendUsd ($${armLimit.toFixed(6)}); refusing paid provider request`,
          spend_cap_reached: true,
          spend_usd: 0,
          elapsed_ms: Date.now() - startedAt,
        };
      }
    }
    if (
      maxSpendUsd !== null &&
      ((cumulativeSpendUsd >= maxSpendUsd && (hasNonZeroPricing || maxSpendUsd === 0)) ||
        (hasNonZeroPricing && cumulativeSpendUsd + estimatedMinCostUsd > maxSpendUsd))
    ) {
      return {
        outcome: 'unknown',
        converted: null,
        status: 'error',
        error: `Cumulative spend cap reached ($${cumulativeSpendUsd.toFixed(6)} / $${maxSpendUsd.toFixed(6)})`,
        spend_cap_reached: true,
        spend_usd: 0,
        elapsed_ms: Date.now() - startedAt,
      };
    }

    const requestBody = {
      model: effectiveModel,
      messages: prompt.messages,
      temperature,
      max_tokens: maxTokens,
      ...(Array.isArray(tools) && tools.length > 0 ? { tools } : {}),
    };
    const bodyText = JSON.stringify(requestBody);
    const headers = {
      'content-type': 'application/json',
      ...(secretKey ? { authorization: `Bearer ${secretKey}` } : {}),
    };

    let lastError = null;
    let attempts = 0;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      attempts = attempt + 1;
      const controller = new AbortController();
      let didTimeout = false;
      const timer = setTimeout(() => {
        didTimeout = true;
        controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      try {
        const res = await fetchImpl(endpointUrl, {
          method: 'POST',
          headers,
          body: bodyText,
          signal: controller.signal,
        });

        const rawText = await res.text();
        clearTimeout(timer);

        if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
          const snippet = sanitizeSecrets(rawText.slice(0, 300), secrets);
          lastError = `HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`;
          if (attempt < maxRetries) {
            const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'), maxBackoffMs);
            const backoffMs = retryAfterMs ?? Math.min(retryBaseDelayMs * 2 ** attempt, maxBackoffMs);
            if (backoffMs > 0) await sleep(backoffMs);
            continue;
          }
          return {
            outcome: 'unknown',
            converted: null,
            status: 'error',
            error: `OpenAI-compatible request failed after ${attempts} attempt(s): ${lastError}`,
            prefix_sha256: prompt.prefixSha256,
            prompt_prefix_sha256: prompt.promptPrefixSha256,
            rule_enabled: enabled,
            injected_bytes: prompt.injectedBytes,
            tool_errors: 0,
            spend_usd: 0,
            elapsed_ms: Date.now() - startedAt,
            attempts,
          };
        }

        if (!res.ok) {
          const snippet = sanitizeSecrets(rawText.slice(0, 300), secrets);
          return {
            outcome: 'unknown',
            converted: null,
            status: 'error',
            error: `OpenAI-compatible HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`,
            prefix_sha256: prompt.prefixSha256,
            prompt_prefix_sha256: prompt.promptPrefixSha256,
            rule_enabled: enabled,
            injected_bytes: prompt.injectedBytes,
            tool_errors: 0,
            spend_usd: 0,
            elapsed_ms: Date.now() - startedAt,
            attempts,
          };
        }

        let parsedBody;
        try {
          parsedBody = JSON.parse(rawText);
        } catch {
          return {
            outcome: 'unknown',
            converted: null,
            status: 'error',
            error: 'OpenAI-compatible endpoint returned invalid JSON',
            prefix_sha256: prompt.prefixSha256,
            prompt_prefix_sha256: prompt.promptPrefixSha256,
            rule_enabled: enabled,
            injected_bytes: prompt.injectedBytes,
            tool_errors: 0,
            spend_usd: 0,
            elapsed_ms: Date.now() - startedAt,
            attempts,
          };
        }

        const extracted = extractOpenAIChoiceResponse(parsedBody);
        const computedSpend = normalizedPricing.configured
          ? computeTokenSpendUsd(extracted.usage, normalizedPricing)
          : extracted.reported_cost_usd !== null
            ? roundTo(extracted.reported_cost_usd, 8)
            : localEndpoint
              ? 0
              : null;

        if (typeof computedSpend === 'number' && Number.isFinite(computedSpend)) {
          cumulativeSpendUsd = roundTo(cumulativeSpendUsd + computedSpend, 8);
        }

        const sanitizedAssistantText = sanitizeSecrets(extracted.assistant_text, secrets);
        const evaluation = evaluateContinuationResponse(
          checkpoint,
          {
            assistant_text: sanitizedAssistantText,
            tool_calls: extracted.tool_calls,
            finish_reason: extracted.finish_reason,
          },
          { rule: effectiveRule, registry },
        );

        return {
          outcome: evaluation.outcome,
          converted: evaluation.converted,
          status: evaluation.status,
          observable: evaluation.observable,
          matched_by: evaluation.matched_by,
          detail: sanitizeSecrets(evaluation.detail, secrets),
          prefix_sha256: prompt.prefixSha256,
          prompt_prefix_sha256: prompt.promptPrefixSha256,
          prefix_bytes: prompt.prefixBytes,
          rule_enabled: enabled,
          injected_bytes: prompt.injectedBytes,
          assistant_text: sanitizedAssistantText,
          tool_calls: extracted.tool_calls,
          tool_errors: extracted.tool_errors,
          usage: extracted.usage,
          spend_usd: computedSpend,
          elapsed_ms: Date.now() - startedAt,
          model: extracted.model ?? effectiveModel,
          finish_reason: extracted.finish_reason,
          attempts,
        };
      } catch (err) {
        clearTimeout(timer);
        if (didTimeout || controller.signal.aborted) {
          return {
            outcome: 'unknown',
            converted: null,
            status: 'unknown',
            timed_out: true,
            detail: `OpenAI-compatible request timed out after ${timeoutMs}ms`,
            prefix_sha256: prompt.prefixSha256,
            prompt_prefix_sha256: prompt.promptPrefixSha256,
            rule_enabled: enabled,
            injected_bytes: prompt.injectedBytes,
            tool_errors: 0,
            spend_usd: 0,
            elapsed_ms: Date.now() - startedAt,
            attempts,
          };
        }
        const safeMsg = sanitizeSecrets(err instanceof Error ? err.message : String(err), secrets);
        lastError = safeMsg;
        if (attempt < maxRetries) {
          const backoffMs = Math.min(retryBaseDelayMs * 2 ** attempt, maxBackoffMs);
          if (backoffMs > 0) await sleep(backoffMs);
          continue;
        }
        return {
          outcome: 'unknown',
          converted: null,
          status: 'error',
          error: `OpenAI-compatible request error after ${attempts} attempt(s): ${lastError}`,
          prefix_sha256: prompt.prefixSha256,
          prompt_prefix_sha256: prompt.promptPrefixSha256,
          rule_enabled: enabled,
          injected_bytes: prompt.injectedBytes,
          tool_errors: 0,
          spend_usd: 0,
          elapsed_ms: Date.now() - startedAt,
          attempts,
        };
      }
    }

    return {
      outcome: 'unknown',
      converted: null,
      status: 'error',
      error: lastError ?? 'OpenAI-compatible request failed',
      spend_usd: 0,
      elapsed_ms: Date.now() - startedAt,
      attempts,
    };
  };
}

function buildIsolatedPiEnv(baseEnv = process.env) {
  const clean = { ...(baseEnv && typeof baseEnv === 'object' ? baseEnv : process.env) };
  for (const key of Object.keys(clean)) {
    if (key.startsWith('GIT_') || key.startsWith('PI_MODULATOR_') || key === 'MODULATOR_SHADOW') {
      delete clean[key];
    }
  }
  return clean;
}

function extractPiAssistantMessage(msg) {
  const content = Array.isArray(msg?.content) ? msg.content : [];
  const textParts = [];
  const toolCalls = [];
  let toolErrors = 0;

  for (let i = 0; i < content.length; i += 1) {
    const block = content[i];
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      textParts.push(block.text);
    } else if (block.type === 'toolCall') {
      const name = typeof block.name === 'string' ? block.name : '';
      const parsed = parseToolCallArguments(block.arguments);
      if (!name || parsed.parse_error) toolErrors += 1;
      toolCalls.push({
        id: typeof block.id === 'string' && block.id ? block.id : `pi_call_${i}`,
        name,
        arguments: parsed.arguments,
        raw_arguments: parsed.raw_arguments,
        parse_error: !name || parsed.parse_error,
      });
    }
  }

  const u = msg?.usage && typeof msg.usage === 'object' ? msg.usage : null;
  const usage = u
    ? {
        input_tokens: Math.max(0, Number(u.input_tokens ?? u.input ?? 0) || 0),
        output_tokens: Math.max(0, Number(u.output_tokens ?? u.output ?? 0) || 0),
        cache_read_tokens: Math.max(0, Number(u.cache_read_tokens ?? u.cacheRead ?? 0) || 0),
        cache_write_tokens: Math.max(0, Number(u.cache_write_tokens ?? u.cacheWrite ?? 0) || 0),
        total_tokens: Math.max(
          0,
          Number(u.total_tokens ?? (Number(u.input_tokens ?? u.input ?? 0) + Number(u.output_tokens ?? u.output ?? 0))) || 0,
        ),
      }
    : {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        total_tokens: 0,
      };

  const reportedCost =
    typeof u?.spend_usd === 'number' && Number.isFinite(u.spend_usd) && u.spend_usd >= 0
      ? u.spend_usd
      : typeof u?.cost?.total === 'number' && Number.isFinite(u.cost.total) && u.cost.total >= 0
        ? u.cost.total
        : null;

  const errorMessage =
    typeof msg?.errorMessage === 'string' && msg.errorMessage.trim()
      ? msg.errorMessage.trim()
      : typeof msg?.error === 'string' && msg.error.trim()
        ? msg.error.trim()
        : null;

  return {
    assistant_text: textParts.join('\n'),
    tool_calls: toolCalls,
    tool_errors: toolErrors,
    finish_reason: typeof msg?.stopReason === 'string' ? msg.stopReason : null,
    error_message: errorMessage,
    model: typeof msg?.model === 'string' ? msg.model : null,
    usage,
    reported_cost_usd: reportedCost,
  };
}

/**
 * Create a live 1-turn checkpoint continuation runner backed by local `pi --mode json`
 * running in a disposable isolated temp directory with `--no-extensions --no-skills`
 * so it cannot mutate the user's checkout.
 */
export function createPiCliCheckpointRunner({
  piPath = 'pi',
  model = null,
  timeoutMs = DEFAULT_PI_TIMEOUT_MS,
  env = process.env,
  pricing = null,
  rule = null,
  ruleMessage = null,
  registry = createDefaultRegistry(),
  systemPrompt = DEFAULT_SYSTEM_PROMPT,
  maxSpendUsd = null,
} = {}) {
  if (typeof piPath !== 'string' || !piPath.trim()) {
    throw new TypeError('createPiCliCheckpointRunner: piPath must be a non-empty string');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1) {
    throw new RangeError('createPiCliCheckpointRunner: timeoutMs must be a positive 32-bit integer');
  }
  if (maxSpendUsd !== null && (typeof maxSpendUsd !== 'number' || !Number.isFinite(maxSpendUsd) || maxSpendUsd < 0)) {
    throw new RangeError('createPiCliCheckpointRunner: maxSpendUsd must be null or a finite number >= 0');
  }

  const normalizedPricing = normalizePricing(pricing);
  const hasNonZeroPricing =
    normalizedPricing.configured &&
    (normalizedPricing.inputPer1M > 0 || normalizedPricing.outputPer1M > 0 || normalizedPricing.cachedPer1M > 0);
  const group = process.platform !== 'win32';
  let cumulativeSpendUsd = 0;

  return async function piCliCheckpointRunner(input = {}) {
    const startedAt = Date.now();
    const checkpoint = input.checkpoint ?? {};
    const enabled = Boolean(input.enabled);
    const effectiveRule =
      rule ??
      checkpoint.rule ??
      (input.ruleId ? resolveRuleFromBundledPacks(input.ruleId, registry) : null) ??
      (checkpoint.rule_id ? resolveRuleFromBundledPacks(checkpoint.rule_id, registry) : null);

    const effectiveModel =
      (typeof model === 'string' && model.trim() ? model.trim() : null) ??
      (typeof checkpoint.model === 'string' && checkpoint.model.trim() && checkpoint.model !== 'unknown-model'
        ? checkpoint.model.trim()
        : null);

    const armLimit = input.maxSpendUsd;
    if (armLimit !== null && armLimit !== undefined) {
      if (!Number.isFinite(armLimit) || armLimit < 0) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'error',
          error: 'Invalid per-arm maxSpendUsd allowance',
          spend_usd: 0,
          elapsed_ms: Date.now() - startedAt,
        };
      }
      if (armLimit === 0 && hasNonZeroPricing) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'error',
          error: 'Per-arm maxSpendUsd allowance is $0; refusing Pi invocation',
          spend_cap_reached: true,
          spend_usd: 0,
          elapsed_ms: Date.now() - startedAt,
        };
      }
    }
    if (maxSpendUsd !== null && cumulativeSpendUsd >= maxSpendUsd && (hasNonZeroPricing || maxSpendUsd === 0)) {
      return {
        outcome: 'unknown',
        converted: null,
        status: 'error',
        error: `Cumulative spend cap reached ($${cumulativeSpendUsd.toFixed(6)} >= $${maxSpendUsd.toFixed(6)})`,
        spend_cap_reached: true,
        spend_usd: 0,
        elapsed_ms: Date.now() - startedAt,
      };
    }

    let prompt;
    try {
      prompt = buildCheckpointPromptMessages({
        checkpoint,
        prefixEvents: input.prefixEvents,
        prefixSha256: input.prefixSha256,
        rule: effectiveRule,
        ruleMessage,
        enabled,
        registry,
        systemPrompt,
      });
    } catch (err) {
      return {
        outcome: 'unknown',
        converted: null,
        status: 'error',
        error: sanitizeSecrets(err instanceof Error ? err.message : String(err)),
        spend_usd: 0,
        elapsed_ms: Date.now() - startedAt,
      };
    }

    const prefixPromptText = formatMessagesAsPiPrompt(prompt.prefixMessages);
    const fullPromptText = enabled
      ? `${prefixPromptText}\n\n[USER]\n${prompt.injectedMessage}`
      : prefixPromptText;

    const workDir = mkdtempSync(join(tmpdir(), 'modulator-pi-cp-'));
    const childEnv = buildIsolatedPiEnv(env);
    const args = [
      '--mode', 'json',
      '--no-session',
      '--no-extensions',
      '--no-skills',
      '--no-mcp',
      '--no-prompt-templates',
      '--no-themes',
      '--no-context-files',
      ...(effectiveModel ? ['--model', effectiveModel] : []),
      '-p', fullPromptText,
    ];

    try {
      const procResult = await new Promise((resolvePromise) => {
        const child = spawn(piPath, args, {
          cwd: workDir,
          env: childEnv,
          detached: group,
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        let failure = null;
        let stoppedAfterFirstTurn = false;
        let stderr = '';
        let stdoutBytes = 0;
        let firstAssistant = null;
        const toolResults = [];
        let resultToolErrors = 0;
        const callMetaById = new Map();

        function killChild(reasonObj) {
          if (reasonObj && !failure) failure = reasonObj;
          if (!child.pid) return;
          if (group) {
            try {
              process.kill(-child.pid, 'SIGKILL');
              return;
            } catch {
              // Process group may have already exited.
            }
          } else {
            spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
          }
          child.kill('SIGKILL');
        }

        const timer = setTimeout(() => {
          killChild({ timed_out: true, detail: `Pi CLI continuation timed out after ${timeoutMs}ms` });
        }, timeoutMs);

        child.stdout.on('data', (chunk) => {
          stdoutBytes += Buffer.byteLength(chunk);
          if (stdoutBytes > MAX_STDOUT_BYTES) {
            killChild({ error: 'Pi CLI stdout exceeded 1 MiB limit' });
          }
        });

        const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
        rl.on('line', (line) => {
          if (!line.trim()) return;
          let event;
          try {
            event = JSON.parse(line);
          } catch {
            return;
          }
          if (event?.type === 'message_end' && event.message) {
            const msg = event.message;
            if (msg.role === 'assistant') {
              if (!firstAssistant) {
                firstAssistant = extractPiAssistantMessage(msg);
                for (const tc of firstAssistant.tool_calls) {
                  callMetaById.set(tc.id, tc);
                }
                if (firstAssistant.tool_calls.length > 0) {
                  // Stop strictly after capturing the first turn's proposed tool calls
                  // so Pi cannot execute side-effecting commands or multi-turn loops.
                  stoppedAfterFirstTurn = true;
                  killChild(null);
                }
              } else {
                // Enforce single-turn continuation if Pi starts a second assistant turn.
                stoppedAfterFirstTurn = true;
                killChild(null);
              }
            } else if (msg.role === 'toolResult') {
              const meta = callMetaById.get(msg.toolCallId);
              const contentText = Array.isArray(msg.content)
                ? msg.content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
                : typeof msg.content === 'string'
                  ? msg.content
                  : '';
              const isErr = Boolean(msg.isError);
              if (isErr) resultToolErrors += 1;
              toolResults.push({
                call_id: msg.toolCallId ?? null,
                tool: msg.toolName ?? meta?.name ?? 'bash',
                path: meta?.arguments?.path ?? null,
                command: meta?.arguments?.command ?? meta?.arguments?.cmd ?? null,
                is_error: isErr,
                exit_code: typeof msg.details?.exitCode === 'number' ? msg.details.exitCode : isErr ? 1 : 0,
                output_excerpt: contentText,
              });
            }
          }
        });

        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk) => {
          stderr = (stderr + chunk).slice(-MAX_STDERR_CHARS);
        });

        child.once('error', (err) => {
          failure ??= { error: `Failed to launch Pi CLI (${piPath}): ${sanitizeSecrets(err.message)}` };
        });

        child.once('close', (code, signal) => {
          clearTimeout(timer);
          rl.close();
          resolvePromise({
            code,
            signal,
            failure,
            stoppedAfterFirstTurn,
            stderr: sanitizeSecrets(stderr.trim()),
            firstAssistant,
            toolResults,
            resultToolErrors,
          });
        });
      });

      const elapsedMs = Date.now() - startedAt;

      if (procResult.failure) {
        return {
          outcome: 'unknown',
          converted: null,
          status: procResult.failure.timed_out ? 'unknown' : 'error',
          ...procResult.failure,
          prefix_sha256: prompt.prefixSha256,
          prompt_prefix_sha256: prompt.promptPrefixSha256,
          rule_enabled: enabled,
          injected_bytes: prompt.injectedBytes,
          tool_errors: 0,
          spend_usd: 0,
          elapsed_ms: elapsedMs,
        };
      }

      if (!procResult.stoppedAfterFirstTurn && procResult.signal) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'unknown',
          cancelled: true,
          detail: `Pi CLI terminated by signal ${procResult.signal}`,
          prefix_sha256: prompt.prefixSha256,
          prompt_prefix_sha256: prompt.promptPrefixSha256,
          rule_enabled: enabled,
          injected_bytes: prompt.injectedBytes,
          tool_errors: 0,
          spend_usd: 0,
          elapsed_ms: elapsedMs,
        };
      }

      if (!procResult.stoppedAfterFirstTurn && procResult.code !== 0) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'error',
          error: `Pi CLI exited with code ${procResult.code}${procResult.stderr ? `: ${procResult.stderr.slice(0, 400)}` : ''}`,
          prefix_sha256: prompt.prefixSha256,
          prompt_prefix_sha256: prompt.promptPrefixSha256,
          rule_enabled: enabled,
          injected_bytes: prompt.injectedBytes,
          tool_errors: 0,
          spend_usd: 0,
          elapsed_ms: elapsedMs,
        };
      }

      if (!procResult.firstAssistant) {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'error',
          error: 'Pi CLI exited without emitting an assistant message_end event',
          prefix_sha256: prompt.prefixSha256,
          prompt_prefix_sha256: prompt.promptPrefixSha256,
          rule_enabled: enabled,
          injected_bytes: prompt.injectedBytes,
          tool_errors: 0,
          spend_usd: 0,
          elapsed_ms: elapsedMs,
        };
      }

      const assistant = procResult.firstAssistant;
      const computedSpend = normalizedPricing.configured
        ? computeTokenSpendUsd(assistant.usage, normalizedPricing)
        : assistant.reported_cost_usd !== null
          ? roundTo(assistant.reported_cost_usd, 8)
          : null;

      if (typeof computedSpend === 'number' && Number.isFinite(computedSpend)) {
        cumulativeSpendUsd = roundTo(cumulativeSpendUsd + computedSpend, 8);
      }

      if (assistant.finish_reason === 'error' || assistant.error_message) {
        const errDetail = assistant.error_message
          ? `Pi CLI assistant error: ${assistant.error_message}`
          : 'Pi CLI assistant ended with stopReason "error"';
        return {
          outcome: 'unknown',
          converted: null,
          status: 'error',
          error: sanitizeSecrets(errDetail),
          prefix_sha256: prompt.prefixSha256,
          prompt_prefix_sha256: prompt.promptPrefixSha256,
          prefix_bytes: prompt.prefixBytes,
          rule_enabled: enabled,
          injected_bytes: prompt.injectedBytes,
          tool_errors: 0,
          usage: assistant.usage,
          spend_usd: computedSpend ?? 0,
          elapsed_ms: elapsedMs,
          model: assistant.model ?? effectiveModel,
          finish_reason: assistant.finish_reason,
        };
      }

      if (assistant.finish_reason === 'aborted') {
        return {
          outcome: 'unknown',
          converted: null,
          status: 'unknown',
          cancelled: true,
          detail: 'Pi CLI continuation aborted (stopReason: aborted)',
          prefix_sha256: prompt.prefixSha256,
          prompt_prefix_sha256: prompt.promptPrefixSha256,
          prefix_bytes: prompt.prefixBytes,
          rule_enabled: enabled,
          injected_bytes: prompt.injectedBytes,
          tool_errors: 0,
          usage: assistant.usage,
          spend_usd: computedSpend ?? 0,
          elapsed_ms: elapsedMs,
          model: assistant.model ?? effectiveModel,
          finish_reason: assistant.finish_reason,
        };
      }

      const sanitizedText = sanitizeSecrets(assistant.assistant_text);
      const evaluation = evaluateContinuationResponse(
        checkpoint,
        {
          assistant_text: sanitizedText,
          tool_calls: assistant.tool_calls,
          tool_results: procResult.toolResults,
          finish_reason: assistant.finish_reason,
          error_message: assistant.error_message,
        },
        { rule: effectiveRule, registry },
      );

      return {
        outcome: evaluation.outcome,
        converted: evaluation.converted,
        status: evaluation.status,
        observable: evaluation.observable,
        matched_by: evaluation.matched_by,
        detail: sanitizeSecrets(evaluation.detail),
        prefix_sha256: prompt.prefixSha256,
        prompt_prefix_sha256: prompt.promptPrefixSha256,
        prefix_bytes: prompt.prefixBytes,
        rule_enabled: enabled,
        injected_bytes: prompt.injectedBytes,
        assistant_text: sanitizedText,
        tool_calls: assistant.tool_calls,
        tool_errors: assistant.tool_errors + procResult.resultToolErrors,
        usage: assistant.usage,
        spend_usd: computedSpend,
        elapsed_ms: elapsedMs,
        model: assistant.model ?? effectiveModel,
        finish_reason: assistant.finish_reason,
      };
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  };
}
