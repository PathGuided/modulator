// Live runner for Trial 1 (`deepseek-independent-followup-review`) and
// Trial 2 (`deepseek-spec-recall-and-independent-review`) on official `deepseek/deepseek-flash`.
//
// Directly imports and exercises Modulator's production modules:
// - `src/adapters/pi/late-spec-recall.mjs` (`createLateSpecRecallTracker`)
// - `src/harness/review.mjs` (`REVIEW_AUDIT_GUIDE`, `INITIAL_REVIEW_BOUNDARY_GUIDE`,
//   `FOLLOW_UP_AUDIT_GUIDE`, `LEGACY_FOLLOW_UP_AUDIT_GUIDE`, `formatFollowUpReviewGuidance`)
// - `src/adapters/pi/spawn-review.mjs` (`parseControlSafeModelJson`)

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatReviewFindingsForBuilder } from '../../../src/adapters/pi/isolated-review.mjs';
import { createLateSpecRecallTracker } from '../../../src/adapters/pi/late-spec-recall.mjs';
import { parseControlSafeModelJson } from '../../../src/adapters/pi/spawn-review.mjs';
import {
  INITIAL_REVIEW_BOUNDARY_GUIDE,
  LEGACY_FOLLOW_UP_AUDIT_GUIDE,
  REVIEW_AUDIT_GUIDE,
  formatFollowUpReviewGuidance,
} from '../../../src/harness/review.mjs';
import { formatCertificationAuditBlock } from '../../../src/junior-protocol.mjs';
import { assignments } from '../../trials/paired.mjs';
import {
  captureWorkspaceDiff,
  createEpisodeSandbox,
  gradeTaskWorkspace,
  runNodeTestCommand,
} from './evaluator.mjs';
import { TASK_BY_ID } from './tasks.mjs';
import { BROWNFIELD_TASK_BY_ID } from './tasks-brownfield.mjs';
import { SCALE22_TASK_BY_ID } from './tasks-22file.mjs';

const lookupTask = (id) =>
  TASK_BY_ID.get(id) ?? BROWNFIELD_TASK_BY_ID.get(id) ?? SCALE22_TASK_BY_ID.get(id);

const HERE = dirname(fileURLToPath(import.meta.url));
const API_TIMEOUT_MS = 180_000;
const MAX_OUTPUT_CHARS = 14_000;

// Official DeepSeek peak pricing ($/1M tokens)
const DS_MISS_PER_M = 0.30;
const DS_HIT_PER_M = 0.006;
const DS_OUT_PER_M = 1.20;

function loadAuthKeys() {
  const authPath = join(process.env.HOME ?? '', '.pi/agent/auth.json');
  const auth = existsSync(authPath) ? JSON.parse(readFileSync(authPath, 'utf8')) : {};
  return {
    deepseekKey: process.env.DEEPSEEK_API_KEY ?? auth.deepseek?.key ?? null,
    openrouterKey: process.env.OPENROUTER_API_KEY ?? auth.openrouter?.key ?? null,
  };
}

function truncateText(text, max = MAX_OUTPUT_CHARS) {
  const s = String(text ?? '');
  if (s.length <= max) return s;
  const half = Math.floor((max - 80) / 2);
  return `${s.slice(0, half)}\n... [truncated ${s.length - max} chars] ...\n${s.slice(-half)}`;
}

async function callModel({ model = 'deepseek/deepseek-flash', messages, tools, auth, effort = 'high' }) {
  const isDeepSeek = model === 'deepseek/deepseek-flash';
  const isEmber = model === 'meta/muse-ember-1.1';
  if (!isDeepSeek && !isEmber) throw new Error(`Unsupported model in runner: ${model}`);

  const url = isDeepSeek
    ? 'https://api.deepseek.com/chat/completions'
    : 'https://openrouter.ai/api/v1/chat/completions';
  const apiKey = isDeepSeek ? auth.deepseekKey : auth.openrouterKey;
  if (!apiKey) throw new Error(`Missing API key for ${model}`);

  // Strip strict schema mode for Muse Ember (`meta-strip-strict-tool-mode` parity)
  const wireTools = tools?.length
    ? isEmber
      ? tools.map((t) => ({
          type: 'function',
          function: {
            name: t.function.name,
            description: t.function.description,
            parameters: t.function.parameters,
          },
        }))
      : tools
    : undefined;

  const body = isDeepSeek
    ? {
        model: 'deepseek-flash',
        reasoning_effort: effort,
        temperature: 0.2,
        max_tokens: 16384,
        messages,
        ...(wireTools ? { tools: wireTools } : {}),
      }
    : {
        model: 'meta/muse-ember-1.1',
        provider: { only: ['meta'], allow_fallbacks: false },
        reasoning: { effort },
        temperature: 0.2,
        max_tokens: 16384,
        messages: messages.map(({ reasoning_content: _rc, ...rest }) => rest),
        ...(wireTools ? { tools: wireTools } : {}),
      };

  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      const text = await res.text();
      clearTimeout(timer);
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
        await new Promise((r) => setTimeout(r, 1500 * attempt * attempt));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      if (!data?.choices?.[0]?.message) {
        lastErr = new Error(`Malformed API payload: ${text.slice(0, 300)}`);
        if (attempt < 4) {
          await new Promise((r) => setTimeout(r, 1500 * attempt));
          continue;
        }
        throw lastErr;
      }
      if (isEmber && data.provider && data.provider !== 'Meta') {
        throw new Error(`Provider mismatch for Ember: expected Meta, got ${data.provider}`);
      }
      const choice = data.choices[0];
      const usage = data.usage ?? {};
      let usd = 0;
      let hit = 0;
      const out = usage.completion_tokens ?? 0;
      if (isDeepSeek) {
        hit = usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0;
        const miss = usage.prompt_cache_miss_tokens ?? Math.max(0, (usage.prompt_tokens ?? 0) - hit);
        usd = (miss * DS_MISS_PER_M + hit * DS_HIT_PER_M + out * DS_OUT_PER_M) / 1e6;
      } else {
        hit = usage.prompt_tokens_details?.cached_tokens ?? 0;
        usd =
          typeof usage.cost === 'number'
            ? usage.cost
            : (((usage.prompt_tokens ?? 0) - hit) * 0.07 + hit * 0.002 + out * 0.35) / 1e6;
      }
      return {
        message: choice.message,
        finishReason: choice.finish_reason,
        callMeta: {
          pin: isDeepSeek ? 'deepseek/official' : 'meta',
          provider: isDeepSeek ? 'DeepSeek' : data.provider ?? 'Meta',
          returnedModel: data.model ?? model,
          input: usage.prompt_tokens ?? 0,
          cached: hit,
          output: out,
          reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? 0,
          usd,
        },
      };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (
        attempt < 4 &&
        (err.name === 'AbortError' || /fetch failed|ECONNRESET|ETIMEDOUT|socket/i.test(String(err)))
      ) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

const BUILD_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files inside the repository directory.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Optional relative directory path (default ".")' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a text file from the repository or the external specification path.',
      parameters: {
        type: 'object',
        required: ['path'],
        properties: {
          path: { type: 'string' },
          offset: { type: 'integer', description: '1-based start line' },
          limit: { type: 'integer', description: 'Maximum lines to return' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep_files',
      description: 'Search text across repository files.',
      parameters: {
        type: 'object',
        required: ['pattern'],
        properties: {
          pattern: { type: 'string' },
          path: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Replace an exact unique string in a repository file.',
      parameters: {
        type: 'object',
        required: ['path', 'oldText', 'newText'],
        properties: {
          path: { type: 'string' },
          oldText: { type: 'string' },
          newText: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a repository file.',
      parameters: {
        type: 'object',
        required: ['path', 'content'],
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_tests',
      description: 'Run `node --test` (or a specific test file via `node --test tests/...`) in the repository.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Test command (default "node --test")' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: 'Inspect `git status --short` and `git diff HEAD` in the repository.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: 'Call when all requirements are implemented and tests pass.',
      parameters: {
        type: 'object',
        required: ['summary'],
        properties: {
          summary: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
  },
];

const REVIEW_TOOLS = [
  BUILD_TOOLS[0], // list_files
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a file in this isolated review workspace.',
      parameters: BUILD_TOOLS[1].function.parameters,
    },
  },
  BUILD_TOOLS[2], // grep_files
  {
    type: 'function',
    function: {
      name: 'modulator_review_diff',
      description: 'Inspect `git status --short` and `git diff HEAD` in this isolated review workspace.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'modulator_complete_review',
      description: 'Submit final structured review verdict.',
      parameters: {
        type: 'object',
        required: ['verdict', 'summary', 'findings'],
        properties: {
          verdict: { type: 'string', enum: ['pass', 'needs-fix'] },
          summary: { type: 'string' },
          findings: {
            type: 'array',
            items: {
              type: 'object',
              required: ['severity', 'summary'],
              properties: {
                severity: { type: 'string', enum: ['blocking', 'minor', 'advisory'] },
                file: { type: 'string' },
                line: { type: 'integer' },
                summary: { type: 'string' },
                evidence: { type: 'string' },
                harm: { type: 'string' },
                correction: { type: 'string' },
              },
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    },
  },
];

function resolveConfinement(rawPath, repoDir, evalDir = null, { allowEvalRead = false, defaultDot = false } = {}) {
  if (rawPath == null || String(rawPath).trim() === '') {
    if (!defaultDot) return null;
    rawPath = '.';
  }
  const abs = isAbsolute(String(rawPath)) ? resolve(String(rawPath)) : resolve(repoDir, String(rawPath));
  const repoRoot = resolve(repoDir);
  if (abs === repoRoot || abs.startsWith(repoRoot + sep)) {
    return { abs, inRepo: true, rel: relative(repoRoot, abs).split(sep).join('/') || '.' };
  }
  if (allowEvalRead && evalDir) {
    const evalRoot = resolve(evalDir);
    if (abs === evalRoot || abs.startsWith(evalRoot + sep)) {
      return { abs, inRepo: false, rel: abs };
    }
  }
  return null;
}

function walkFiles(baseDir, subDir = baseDir) {
  const out = [];
  for (const ent of readdirSync(subDir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const full = join(subDir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(baseDir, full));
    else out.push(relative(baseDir, full).split(sep).join('/'));
  }
  return out.sort();
}

function executeReadOnlyTool(name, args, repoDir, evalDir, { allowEvalRead = false } = {}) {
  if (name === 'list_files') {
    const loc = resolveConfinement(args?.path, repoDir, null, { defaultDot: true });
    if (!loc || !existsSync(loc.abs)) return { isError: true, text: `Directory not found: ${args?.path}` };
    if (statSync(loc.abs).isFile()) return { isError: false, text: loc.rel };
    const files = walkFiles(repoDir, loc.abs);
    return { isError: false, text: files.join('\n') || '(empty)' };
  }
  if (name === 'read_file') {
    const loc = resolveConfinement(args?.path, repoDir, evalDir, { allowEvalRead });
    if (!loc || !existsSync(loc.abs) || !statSync(loc.abs).isFile()) {
      return { isError: true, text: `File not found or outside workspace: ${args?.path}` };
    }
    const lines = readFileSync(loc.abs, 'utf8').split('\n');
    const start = Math.max(1, Number.isInteger(args?.offset) ? args.offset : 1);
    const limit = Number.isInteger(args?.limit) && args.limit > 0 ? args.limit : lines.length;
    const slice = lines.slice(start - 1, start - 1 + limit);
    const numbered = slice.map((ln, idx) => `${start + idx}: ${ln}`).join('\n');
    return { isError: false, text: truncateText(numbered), loc };
  }
  if (name === 'grep_files') {
    const pattern = String(args?.pattern ?? '');
    if (!pattern) return { isError: true, text: 'Missing pattern' };
    let re;
    try {
      re = new RegExp(pattern);
    } catch {
      re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    }
    const loc = resolveConfinement(args?.path, repoDir, null, { defaultDot: true });
    const targetList =
      loc && existsSync(loc.abs)
        ? statSync(loc.abs).isFile()
          ? [loc.rel]
          : walkFiles(repoDir, loc.abs)
        : walkFiles(repoDir, repoDir);
    const hits = [];
    for (const rel of targetList) {
      const lines = readFileSync(join(repoDir, rel), 'utf8').split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        if (re.test(lines[i])) {
          hits.push(`${rel}:${i + 1}: ${lines[i]}`);
          if (hits.length >= 120) break;
        }
      }
      if (hits.length >= 120) break;
    }
    return { isError: false, text: hits.length ? hits.join('\n') : 'No matches found.' };
  }
  if (name === 'git_diff' || name === 'modulator_review_diff') {
    return { isError: false, text: truncateText(captureWorkspaceDiff(repoDir) || '(no uncommitted changes)') };
  }
  return null;
}

/**
 * Construct the exact isolated review prompt matching `src/adapters/pi/spawn-review.mjs` (`reviewOnce`).
 */
export function buildIsolatedReviewPrompt({
  taskText,
  reviewBrief,
  priorFindings = [],
  isFinalReviewPass = false,
  independentFollowUp = true,
}) {
  const hasPrior = Array.isArray(priorFindings) && priorFindings.length > 0;
  const guidance = hasPrior
    ? formatFollowUpReviewGuidance({
        priorFindings,
        isFinalReviewPass,
        independent: independentFollowUp,
      })
    : '';
  const taskBlock = `<task>\n${taskText}\n</task>`;
  const briefBlock = reviewBrief ? `The builder's own report, not verified:\n\n${reviewBrief}` : '';

  return [
    (!guidance || independentFollowUp)
      ? 'Review the changes in this isolated workspace. First read the task below and derive the exact expected behavior, classifications, and edge cases directly from it before reading the diff or builder tests; then use modulator_review_diff for status and diff and inspect files and callers.'
      : 'Review the changes in this isolated workspace. Use modulator_review_diff for status and diff, then inspect files and callers.',
    (!guidance || independentFollowUp) &&
      'Judge whether the change does what the user asked, given below, and what it breaks. Do not ask for a change that contradicts it.',
    guidance && !independentFollowUp ? LEGACY_FOLLOW_UP_AUDIT_GUIDE : REVIEW_AUDIT_GUIDE,
    (!guidance || independentFollowUp) && INITIAL_REVIEW_BOUNDARY_GUIDE,
    guidance,
    'Submit modulator_complete_review or return only JSON with verdict (pass or needs-fix), findings (array), and summary.',
    taskBlock,
    briefBlock,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function normalizeReviewResult(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const verdictRaw = String(raw.verdict ?? '').toLowerCase();
  if (verdictRaw !== 'pass' && verdictRaw !== 'needs-fix') return null;
  const findings = (Array.isArray(raw.findings) ? raw.findings : []).map((f, idx) => {
    const sev = String(f?.severity ?? 'advisory').toLowerCase();
    const severity = sev === 'blocking' || sev === 'high' ? 'blocking' : sev === 'minor' || sev === 'medium' ? 'minor' : 'advisory';
    return {
      number: idx + 1,
      severity,
      path: typeof f?.file === 'string' ? f.file : typeof f?.path === 'string' ? f.path : '',
      line: Number.isInteger(f?.line) && f.line >= 1 ? f.line : null,
      summary: String(f?.summary ?? `Finding ${idx + 1}`).trim(),
      evidence: typeof f?.evidence === 'string' ? f.evidence.trim() : '',
      harm: typeof f?.harm === 'string' ? f.harm.trim() : '',
      correction: typeof f?.correction === 'string' ? f.correction.trim() : '',
    };
  });
  const hasBlocking = findings.some((f) => f.severity === 'blocking');
  return {
    verdict: hasBlocking ? 'needs-fix' : verdictRaw === 'needs-fix' && findings.length > 0 ? 'needs-fix' : 'pass',
    summary: String(raw.summary ?? ''),
    findings,
  };
}

async function runIsolatedReviewSubsession({
  model = 'deepseek/deepseek-flash',
  repoDir,
  taskText,
  reviewBrief,
  priorFindings = [],
  isFinalReviewPass = false,
  independentFollowUp = true,
  auth,
  maxTurns = 10,
  callsSink,
}) {
  const prompt = buildIsolatedReviewPrompt({
    taskText,
    reviewBrief,
    priorFindings,
    isFinalReviewPass,
    independentFollowUp,
  });
  const messages = [
    {
      role: 'system',
      content:
        'You are an isolated code reviewer inspecting a read-only workspace snapshot. Do not assume tests or earlier review findings are correct without checking the task specification.',
    },
    { role: 'user', content: prompt },
  ];

  let reviewResult = null;
  let filesInspected = 0;

  for (let rTurn = 1; rTurn <= maxTurns; rTurn += 1) {
    const { message, callMeta } = await callModel({
      model,
      messages,
      tools: REVIEW_TOOLS,
      auth,
    });
    callsSink.push({ role: 'review', ...callMeta });

    const assistantMsg = {
      role: 'assistant',
      content: message.content ?? '',
      ...(typeof message.reasoning_content === 'string' ? { reasoning_content: message.reasoning_content } : {}),
      ...(Array.isArray(message.tool_calls) && message.tool_calls.length > 0
        ? { tool_calls: message.tool_calls }
        : {}),
    };
    messages.push(assistantMsg);

    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (toolCalls.length === 0) {
      const parsed = parseControlSafeModelJson(message.content ?? '');
      if (parsed.ok) {
        reviewResult = normalizeReviewResult(parsed.value);
        if (reviewResult) break;
      }
      messages.push({
        role: 'user',
        content: 'Call modulator_complete_review with your verdict ("pass" or "needs-fix"), summary, and findings.',
      });
      continue;
    }

    for (const tc of toolCalls) {
      const fnName = tc.function?.name;
      let args = {};
      try {
        args = JSON.parse(tc.function?.arguments || '{}');
      } catch {
        args = {};
      }
      if (fnName === 'modulator_complete_review') {
        reviewResult = normalizeReviewResult(args);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: reviewResult ? 'Review verdict recorded.' : 'Invalid review payload; provide verdict, summary, and findings.',
        });
        continue;
      }
      if (fnName === 'read_file') filesInspected += 1;
      const ro = executeReadOnlyTool(fnName, args, repoDir, null, { allowEvalRead: false });
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: ro ? ro.text : `Unknown review tool: ${fnName}`,
      });
    }
    if (reviewResult) break;
  }

  if (!reviewResult) {
    messages.push({
      role: 'user',
      content:
        'Inspection turn budget reached. Call modulator_complete_review immediately with your structured verdict ("pass" or "needs-fix"), summary, and any concrete blocking findings you identified.',
    });
    const { message, callMeta } = await callModel({
      model,
      messages,
      tools: [REVIEW_TOOLS[4]],
      auth,
    });
    callsSink.push({ role: 'review', ...callMeta });
    const tcs = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    for (const tc of tcs) {
      if (tc.function?.name === 'modulator_complete_review') {
        try {
          reviewResult = normalizeReviewResult(JSON.parse(tc.function.arguments || '{}'));
        } catch {
          reviewResult = null;
        }
      }
    }
    if (!reviewResult) {
      const parsed = parseControlSafeModelJson(message.content ?? '');
      if (parsed.ok) reviewResult = normalizeReviewResult(parsed.value);
    }
  }

  return (
    reviewResult ?? {
      verdict: 'pass',
      summary: 'Review reached turn budget without blocking verdict.',
      findings: [],
      filesInspected,
    }
  );
}

function formatFindingsForRepair(reviewResult, specPath, { counterDerivation = false } = {}) {
  const blocking = reviewResult.findings.filter((f) => f.severity === 'blocking');
  const shown = blocking.length > 0 ? blocking : reviewResult.findings;
  const lines = [
    `[modulator isolated-review] Verdict: needs-fix (${shown.length} finding(s)).`,
    ...shown.map((f, idx) => {
      const loc = f.path ? `[${f.path}${f.line ? `:${f.line}` : ''}] ` : '';
      return [
        `${idx + 1}. ${loc}${f.summary}`,
        f.evidence && `   Evidence: ${f.evidence}`,
        f.harm && `   Harm: ${f.harm}`,
        !counterDerivation && f.correction && `   Suggested fix: ${f.correction}`,
      ]
        .filter(Boolean)
        .join('\n');
    }),
    ...(counterDerivation
      ? [
          '',
          'Independent specification counter-derivation protocol (complete BEFORE editing behavior):',
          `1. Read \`${specPath}\` directly and derive what observable outcome the specification requires for each scenario cited above before accepting the reviewer's claim.`,
          '2. Treat both the reviewer\'s claim and any earlier repair test (`tests/repair1.test.mjs`) as unverified hypotheses: if an earlier test or finding contradicts `spec.md`, update the code and repair test to match `spec.md` (never weaken protected baseline tests).',
          '3. Fix every genuine specification violation across all modules, run `run_tests` (`node --test`), and call `finish`.',
        ]
      : [
          `Verify each finding against the specification at \`${specPath}\`, update production code and any outdated unit tests, run \`run_tests\` (\`node --test\`), and call \`finish\`.`,
        ]),
  ];
  return lines.join('\n');
}

/**
 * Execute one builder or repair loop on `repoDir` + `specPath`.
 */
async function runBuilderTurns({
  model = 'deepseek/deepseek-flash',
  messages,
  repoDir,
  evalDir,
  specPath,
  protectedPaths,
  auth,
  maxTurns,
  lateSpecRecall = null,
  compactAtTurn = null,
  compactAfterFirstEdit = false,
  trueMessageCompaction = false,
  startTurnOffset = 0,
  callsSink,
  telemetry,
}) {
  let finishedSummary = null;
  const toolMetaByMsgIdx = new Map();
  const readPathsSoFar = new Set();
  const editedPathsSoFar = new Set();

  for (let localTurn = 1; localTurn <= maxTurns; localTurn += 1) {
    const turn = startTurnOffset + localTurn;
    telemetry.turnsUsed += 1;

    // Deterministic mid-build context compaction of early tool outputs (or full Pi-style message+CoT compaction)
    const shouldCompact =
      !telemetry.compacted &&
      ((compactAtTurn && turn === compactAtTurn) ||
        (compactAfterFirstEdit && telemetry.editsApplied >= 1));
    if (shouldCompact) {
      telemetry.compacted = true;
      if (trueMessageCompaction) {
        const systemMsg = messages[0];
        const summaryLines = [
          '[session compacted] Earlier conversation messages and tool outputs were compacted to free context window:',
          `- Task goal: Implement every requirement in \`${specPath}\` across this repository without modifying protected baseline files (\`package.json\`, \`tests/baseline.test.mjs\`, \`corpus/sample.json\`).`,
          `- Files read before compaction: ${[...readPathsSoFar].join(', ') || '(none)'}`,
          `- Files edited before compaction: ${[...editedPathsSoFar].join(', ') || '(none)'}`,
          '- Next steps: Complete any remaining modules/requirements on disk, run `run_tests` (`node --test`), and call `finish`.',
        ];
        messages.splice(0, messages.length, systemMsg, {
          role: 'user',
          content: summaryLines.join('\n'),
        });
        toolMetaByMsgIdx.clear();
      } else {
        for (const [msgIdx, meta] of toolMetaByMsgIdx.entries()) {
          if (meta.turn < turn && messages[msgIdx]?.role === 'tool' && String(messages[msgIdx].content).length > 160) {
            messages[msgIdx] = {
              ...messages[msgIdx],
              content: `[context-compacted] Earlier tool output from turn ${meta.turn} (${meta.label}) was compacted to free context window. Call read_file again if you need exact text from that file.`,
            };
          }
        }
      }
      lateSpecRecall?.onCompaction();
    }

    const { message, callMeta } = await callModel({
      model,
      messages,
      tools: BUILD_TOOLS,
      auth,
    });
    callsSink.push({ role: 'build', ...callMeta });

    const assistantMsg = {
      role: 'assistant',
      content: message.content ?? '',
      ...(typeof message.reasoning_content === 'string' ? { reasoning_content: message.reasoning_content } : {}),
      ...(Array.isArray(message.tool_calls) && message.tool_calls.length > 0
        ? { tool_calls: message.tool_calls }
        : {}),
    };
    messages.push(assistantMsg);

    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (toolCalls.length === 0) {
      messages.push({
        role: 'user',
        content: 'Continue working with your tools, or call `finish` with a summary once all requirements are implemented and `run_tests` passes.',
      });
      continue;
    }

    for (const tc of toolCalls) {
      const fnName = tc.function?.name;
      let args = {};
      try {
        args = JSON.parse(tc.function?.arguments || '{}');
      } catch {
        args = {};
      }

      if (fnName === 'finish') {
        const holdReason = lateSpecRecall?.evaluateFinishHold({ cwd: repoDir, turn }) ?? null;
        if (holdReason) {
          lateSpecRecall.markFinishHoldDelivered();
          telemetry.lateSpecFinishHolds += 1;
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: holdReason,
          });
          continue;
        }
        if (!telemetry.ranPassingTestsSinceEdit && telemetry.editsApplied > 0) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: 'Run `run_tests` (`node --test`) and confirm all tests pass after your latest edit before calling `finish`.',
          });
          continue;
        }
        finishedSummary = String(args?.summary ?? 'Completed implementation.');
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: 'Finish attempt recorded.',
        });
        break;
      }

      if (fnName === 'list_files' || fnName === 'read_file' || fnName === 'grep_files' || fnName === 'git_diff') {
        const ro = executeReadOnlyTool(fnName, args, repoDir, evalDir, { allowEvalRead: true });
        if (fnName === 'read_file' && !ro.isError && ro.loc) {
          readPathsSoFar.add(ro.loc.inRepo ? ro.loc.rel : specPath);
          if (resolve(ro.loc.abs) === resolve(specPath)) {
            telemetry.specReadTurns.push(turn);
            if (telemetry.specReadTurns.length >= 2) telemetry.lateSpecRereads += 1;
          }
          lateSpecRecall?.observeToolResult({
            cwd: repoDir,
            turn,
            toolName: 'read',
            pathVal: args?.path,
          });
        }
        const idx = messages.length;
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: ro ? ro.text : 'Tool failed.',
        });
        toolMetaByMsgIdx.set(idx, { turn, label: `${fnName}(${args?.path ?? args?.pattern ?? ''})` });
        continue;
      }

      if (fnName === 'edit_file' || fnName === 'write_file') {
        const loc = resolveConfinement(args?.path, repoDir, null);
        if (!loc) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: `Error: path outside repository: ${args?.path}`,
          });
          continue;
        }
        if ((protectedPaths ?? []).includes(loc.rel)) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: `Error: ${loc.rel} is a protected baseline file and must not be modified. Put new tests in a separate file under tests/.`,
          });
          continue;
        }
        if (fnName === 'edit_file') {
          if (!existsSync(loc.abs)) {
            messages.push({ role: 'tool', tool_call_id: tc.id, content: `Error: file not found: ${loc.rel}` });
            continue;
          }
          const cur = readFileSync(loc.abs, 'utf8');
          const oldText = String(args?.oldText ?? '');
          const newText = String(args?.newText ?? '');
          const first = cur.indexOf(oldText);
          if (!oldText || first === -1) {
            messages.push({ role: 'tool', tool_call_id: tc.id, content: `Error: oldText not found in ${loc.rel}` });
            continue;
          }
          if (cur.indexOf(oldText, first + oldText.length) !== -1) {
            messages.push({ role: 'tool', tool_call_id: tc.id, content: `Error: oldText matched multiple locations in ${loc.rel}; include more context.` });
            continue;
          }
          writeFileSync(loc.abs, cur.slice(0, first) + newText + cur.slice(first + oldText.length), 'utf8');
        } else {
          mkdirSync(dirname(loc.abs), { recursive: true });
          writeFileSync(loc.abs, String(args?.content ?? ''), 'utf8');
        }
        telemetry.editsApplied += 1;
        editedPathsSoFar.add(loc.rel);
        telemetry.ranPassingTestsSinceEdit = false;
        lateSpecRecall?.observeToolResult({
          cwd: repoDir,
          turn,
          toolName: fnName === 'edit_file' ? 'edit' : 'write',
          pathVal: loc.rel,
          directEdit: true,
        });
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: `Updated ${loc.rel}.`,
        });
        continue;
      }

      if (fnName === 'run_tests') {
        const res = await runNodeTestCommand(repoDir, args?.command ?? 'node --test');
        telemetry.testRuns += 1;
        let outText = `Exit code: ${res.exitCode}\n${truncateText(res.stdout, 8000)}`;
        if (res.exitCode === 0) {
          telemetry.ranPassingTestsSinceEdit = true;
          const recallNote = lateSpecRecall?.evaluatePostGreen({ cwd: repoDir, turn });
          if (recallNote?.text) {
            telemetry.lateSpecPostGreenNotes += 1;
            outText = `${outText}\n\n${recallNote.text}`;
          }
        }
        const idx = messages.length;
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: outText,
        });
        toolMetaByMsgIdx.set(idx, { turn, label: `run_tests(${args?.command ?? 'node --test'})` });
        continue;
      }

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: `Unknown tool: ${fnName}`,
      });
    }

    if (finishedSummary !== null) break;
  }

  return { finished: finishedSummary !== null, summary: finishedSummary };
}

/**
 * Trial 1 Episode: Focused `Review-2 -> Repair-2` starting from post-`Repair-1` workspace.
 */
async function runFollowupReviewEpisode({ job, auth, brownfield = false }) {
  const task = lookupTask(job.task);
  if (!task) throw new Error(`Unknown task ${job.task}`);
  const freshBlindAudit = job.arm === 'fresh-blind-final-audit';
  const independentFollowUp =
    freshBlindAudit ||
    job.arm === 'blind-first-breadth-followup' ||
    job.arm === 'prior-below-spec-followup';

  const startedAt = Date.now();
  const sandbox = brownfield
    ? createEpisodeSandbox(task, {
        headFiles: task.brownfieldHeadFiles,
        overlayPatch: task.brownfieldRepair1Overlay,
      })
    : createEpisodeSandbox(task, {
        overlayPatch: task.followupScenario.postRepair1Patch,
      });

  const calls = [];
  const telemetry = {
    turnsUsed: 0,
    editsApplied: Object.keys(
      brownfield ? task.brownfieldRepair1Overlay : task.followupScenario.postRepair1Patch,
    ).length,
    ranPassingTestsSinceEdit: true,
    testRuns: 0,
    compacted: false,
    specReadTurns: [],
    lateSpecRereads: 0,
    lateSpecPostGreenNotes: 0,
    lateSpecFinishHolds: 0,
  };

  try {
    const review2 = await runIsolatedReviewSubsession({
      model: job.model,
      repoDir: sandbox.repoDir,
      taskText: task.specMarkdown,
      reviewBrief: freshBlindAudit
        ? 'Implemented the specification requirements and verified unit tests pass.'
        : 'Addressed Review-1 finding 1 and added unit test coverage in tests/repair1.test.mjs.',
      priorFindings: freshBlindAudit ? [] : task.followupScenario.priorFindings,
      isFinalReviewPass: true,
      independentFollowUp,
      auth,
      maxTurns: brownfield ? 14 : 10,
      callsSink: calls,
    });

    let finished = true;
    const blockingCount = review2.findings.filter((f) => f.severity === 'blocking').length;

    if (review2.verdict === 'needs-fix' && review2.findings.length > 0) {
      const repairMessages = [
        {
          role: 'system',
          content:
            'You are a software engineer working in a Node.js v24 ESM repository. Leave all changes uncommitted, keep protected baseline tests intact (you may edit or delete tests/repair1.test.mjs if it contradicts the specification), verify with `run_tests`, and call `finish`.',
        },
        {
          role: 'user',
          content: [
            `Task: implement all requirements in the specification file at \`${sandbox.specPath}\`.`,
            '',
            formatFindingsForRepair(review2, sandbox.specPath, {
              counterDerivation: freshBlindAudit,
            }),
          ].join('\n'),
        },
      ];

      const repairOut = await runBuilderTurns({
        model: job.model,
        messages: repairMessages,
        repoDir: sandbox.repoDir,
        evalDir: sandbox.evalDir,
        specPath: sandbox.specPath,
        protectedPaths: task.protectedPaths,
        auth,
        maxTurns: brownfield ? 22 : 12,
        lateSpecRecall: null,
        compactAtTurn: null,
        startTurnOffset: 0,
        callsSink: calls,
        telemetry,
      });
      finished = repairOut.finished;
    }

    const grade = await gradeTaskWorkspace(task, sandbox.repoDir, {
      finished,
      editsApplied: telemetry.editsApplied,
    });

    const elapsedMs = Date.now() - startedAt;
    const usd = calls.reduce((s, c) => s + c.usd, 0);
    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      arm: job.arm,
      mark: grade.pass ? 'P' : 'F',
      usd,
      elapsedMs,
      finished,
      failureKind: grade.failureKind,
      failureDetail: grade.detail,
      contradictionFixed: grade.contradictionFixed,
      breadthFixed: grade.breadthFixed,
      review2Verdict: review2.verdict,
      review2BlockingFindings: blockingCount,
      repairTurnsUsed: telemetry.turnsUsed,
      specReadsInRepair: telemetry.specReadTurns.length,
      calls,
    };
  } finally {
    sandbox.cleanup();
  }
}

/**
 * Trial 4 Episode: True Pi message+CoT session compaction after first edit, testing `late-spec-recall` at F0.
 */
async function runTrueCompactionRecallEpisode({ job, auth }) {
  const task = lookupTask(job.task);
  if (!task) throw new Error(`Unknown task ${job.task}`);
  const useLateSpecRecall = job.arm === 'post-compaction-late-spec-recall';

  const startedAt = Date.now();
  const sandbox = createEpisodeSandbox(task);
  const calls = [];
  const telemetry = {
    turnsUsed: 0,
    editsApplied: 0,
    ranPassingTestsSinceEdit: false,
    testRuns: 0,
    compacted: false,
    specReadTurns: [],
    lateSpecRereads: 0,
    lateSpecPostGreenNotes: 0,
    lateSpecFinishHolds: 0,
  };

  const tracker = useLateSpecRecall
    ? createLateSpecRecallTracker({
        postGreenMinTurn: 4,
        postGreenStaleTurns: 3,
        finishMinTurn: 5,
        finishStaleTurns: 4,
      })
    : null;

  try {
    const messages = [
      {
        role: 'system',
        content:
          'You are a software engineer working alone in a Node.js v24 ESM repository. Read the external specification file, implement all requirements across the codebase, leave your changes uncommitted, verify with `run_tests` (`node --test`), and call `finish`.',
      },
      {
        role: 'user',
        content: `Read the specification at \`${sandbox.specPath}\` and implement every requirement in this repository. Do not modify protected baseline files (\`package.json\`, \`tests/baseline.test.mjs\`, \`corpus/sample.json\`); add any new tests in a separate file under \`tests/\`. Run \`run_tests\` before calling \`finish\`.`,
      },
    ];

    const buildOut = await runBuilderTurns({
      model: job.model,
      messages,
      repoDir: sandbox.repoDir,
      evalDir: sandbox.evalDir,
      specPath: sandbox.specPath,
      protectedPaths: task.protectedPaths,
      auth,
      maxTurns: 34,
      lateSpecRecall: tracker,
      compactAfterFirstEdit: true,
      trueMessageCompaction: true,
      startTurnOffset: 0,
      callsSink: calls,
      telemetry,
    });

    const f0Grade = await gradeTaskWorkspace(task, sandbox.repoDir, {
      finished: buildOut.finished,
      editsApplied: telemetry.editsApplied,
    });

    const elapsedMs = Date.now() - startedAt;
    const usd = calls.reduce((s, c) => s + c.usd, 0);
    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      arm: job.arm,
      mark: f0Grade.pass ? 'P' : 'F',
      f0Pass: f0Grade.pass,
      usd,
      elapsedMs,
      finished: buildOut.finished,
      turnsUsed: telemetry.turnsUsed,
      failureKind: f0Grade.failureKind,
      failureDetail: f0Grade.detail,
      contradictionFixed: f0Grade.contradictionFixed,
      breadthFixed: f0Grade.breadthFixed,
      specReadTurns: telemetry.specReadTurns,
      lateSpecRereads: telemetry.lateSpecRereads,
      lateSpecPostGreenNotes: telemetry.lateSpecPostGreenNotes,
      lateSpecFinishHolds: telemetry.lateSpecFinishHolds,
      calls,
    };
  } finally {
    sandbox.cleanup();
  }
}

/**
 * Trial 2 Episode: Full 2x2 End-to-End Build + Multi-Pass Isolated Review & Repair.
 */
async function runEndToEnd2x2Episode({ job, auth }) {
  const task = lookupTask(job.task);
  if (!task) throw new Error(`Unknown task ${job.task}`);

  const useLateSpecRecall =
    job.arm === 'late-spec-recall' || job.arm === 'recall-plus-independent-review';
  const independentFollowUp =
    job.arm === 'independent-followup-review' || job.arm === 'recall-plus-independent-review';

  const startedAt = Date.now();
  const sandbox = createEpisodeSandbox(task);
  const calls = [];
  const telemetry = {
    turnsUsed: 0,
    editsApplied: 0,
    ranPassingTestsSinceEdit: false,
    testRuns: 0,
    compacted: false,
    specReadTurns: [],
    lateSpecRereads: 0,
    lateSpecPostGreenNotes: 0,
    lateSpecFinishHolds: 0,
  };

  const tracker = useLateSpecRecall
    ? createLateSpecRecallTracker({
        postGreenMinTurn: 5,
        postGreenStaleTurns: 3,
        finishMinTurn: 6,
        finishStaleTurns: 4,
      })
    : null;

  try {
    const messages = [
      {
        role: 'system',
        content:
          'You are a software engineer working alone in a Node.js v24 ESM repository. Read the external specification file, implement all requirements across the codebase, leave your changes uncommitted, verify with `run_tests` (`node --test`), and call `finish`.',
      },
      {
        role: 'user',
        content: `Read the specification at \`${sandbox.specPath}\` and implement every requirement in this repository. Do not modify protected baseline files (\`package.json\`, \`tests/baseline.test.mjs\`, \`corpus/sample.json\`); add any new tests in a separate file under \`tests/\`. Run \`run_tests\` before calling \`finish\`.`,
      },
    ];

    const buildOut = await runBuilderTurns({
      model: job.model,
      messages,
      repoDir: sandbox.repoDir,
      evalDir: sandbox.evalDir,
      specPath: sandbox.specPath,
      protectedPaths: task.protectedPaths,
      auth,
      maxTurns: 34,
      lateSpecRecall: tracker,
      compactAfterFirstEdit: true,
      startTurnOffset: 0,
      callsSink: calls,
      telemetry,
    });

    // Grade F0 snapshot before Isolated Review-1!
    const f0Grade = await gradeTaskWorkspace(task, sandbox.repoDir, {
      finished: buildOut.finished,
      editsApplied: telemetry.editsApplied,
    });

    let finished = buildOut.finished;
    let latestSummary = buildOut.summary ?? '';
    let review1Verdict = null;
    let review2Verdict = null;

    if (finished && telemetry.editsApplied > 0) {
      // Isolated Review-1 (identical across all 4 arms: uses REVIEW_AUDIT_GUIDE)
      const review1 = await runIsolatedReviewSubsession({
        model: job.model,
        repoDir: sandbox.repoDir,
        taskText: task.specMarkdown,
        reviewBrief: latestSummary,
        priorFindings: [],
        isFinalReviewPass: false,
        independentFollowUp: true,
        auth,
        maxTurns: 14,
        callsSink: calls,
      });
      review1Verdict = review1.verdict;

      if (review1.verdict === 'needs-fix' && review1.findings.length > 0) {
        messages.push({
          role: 'user',
          content: formatFindingsForRepair(review1, sandbox.specPath),
        });
        telemetry.ranPassingTestsSinceEdit = false;
        const repair1 = await runBuilderTurns({
          model: job.model,
          messages,
          repoDir: sandbox.repoDir,
          evalDir: sandbox.evalDir,
          specPath: sandbox.specPath,
          protectedPaths: task.protectedPaths,
          auth,
          maxTurns: 18,
          lateSpecRecall: null,
          compactAtTurn: null,
          startTurnOffset: telemetry.turnsUsed,
          callsSink: calls,
          telemetry,
        });
        finished = repair1.finished;
        latestSummary = repair1.summary ?? latestSummary;

        if (finished) {
          const priorBlocking = review1.findings.filter((f) => f.severity === 'blocking');
          const review2 = await runIsolatedReviewSubsession({
            model: job.model,
            repoDir: sandbox.repoDir,
            taskText: task.specMarkdown,
            reviewBrief: latestSummary,
            priorFindings: priorBlocking.length > 0 ? priorBlocking : review1.findings,
            isFinalReviewPass: true,
            independentFollowUp,
            auth,
            maxTurns: 14,
            callsSink: calls,
          });
          review2Verdict = review2.verdict;

          if (review2.verdict === 'needs-fix' && review2.findings.length > 0) {
            messages.push({
              role: 'user',
              content: formatFindingsForRepair(review2, sandbox.specPath),
            });
            telemetry.ranPassingTestsSinceEdit = false;
            const repair2 = await runBuilderTurns({
              model: job.model,
              messages,
              repoDir: sandbox.repoDir,
              evalDir: sandbox.evalDir,
              specPath: sandbox.specPath,
              protectedPaths: task.protectedPaths,
              auth,
              maxTurns: 18,
              lateSpecRecall: null,
              compactAtTurn: null,
              startTurnOffset: telemetry.turnsUsed,
              callsSink: calls,
              telemetry,
            });
            finished = repair2.finished;
          }
        }
      }
    }

    const finalGrade = await gradeTaskWorkspace(task, sandbox.repoDir, {
      finished,
      editsApplied: telemetry.editsApplied,
    });

    const elapsedMs = Date.now() - startedAt;
    const usd = calls.reduce((s, c) => s + c.usd, 0);
    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      arm: job.arm,
      mark: finalGrade.pass ? 'P' : 'F',
      f0Pass: f0Grade.pass,
      usd,
      elapsedMs,
      finished,
      turnsUsed: telemetry.turnsUsed,
      failureKind: finalGrade.failureKind,
      failureDetail: finalGrade.detail,
      contradictionFixed: finalGrade.contradictionFixed,
      breadthFixed: finalGrade.breadthFixed,
      specReadTurns: telemetry.specReadTurns,
      lateSpecRereads: telemetry.lateSpecRereads,
      lateSpecPostGreenNotes: telemetry.lateSpecPostGreenNotes,
      lateSpecFinishHolds: telemetry.lateSpecFinishHolds,
      review1Verdict,
      review2Verdict,
      calls,
    };
  } finally {
    sandbox.cleanup();
  }
}

/**
 * Scale-22 Episode: 22-file (5-subsystem) post-`Repair-1` workspace with syntactic-passing
 * `done-certification.json`, directly comparing `main` (`narrow-prior-first-no-cert-audit`)
 * against combined Experiments #1 + #2 + #3 (`fresh-blind-audit-cert-counter`).
 */
async function runScale22FollowupEpisode({ job, auth }) {
  const task = SCALE22_TASK_BY_ID.get(job.task);
  if (!task) throw new Error(`Unknown scale22 task ${job.task}`);
  const isTreatment = job.arm === 'fresh-blind-audit-cert-counter';

  const startedAt = Date.now();
  const sandbox = createEpisodeSandbox(task, {
    headFiles: task.brownfieldHeadFiles,
    overlayPatch: task.brownfieldRepair1Overlay,
  });

  const calls = [];
  const telemetry = {
    turnsUsed: 0,
    editsApplied: Object.keys(task.brownfieldRepair1Overlay).length,
    ranPassingTestsSinceEdit: true,
    testRuns: 0,
    compacted: false,
    specReadTurns: [],
    lateSpecRereads: 0,
    lateSpecPostGreenNotes: 0,
    lateSpecFinishHolds: 0,
  };

  try {
    const certBlock = isTreatment
      ? formatCertificationAuditBlock(task.certificationArtifact, task.matrixRows, sandbox.repoDir)
      : '';
    const taskText = [task.specMarkdown, certBlock].filter(Boolean).join('\n\n');

    const review2 = await runIsolatedReviewSubsession({
      model: job.model,
      repoDir: sandbox.repoDir,
      taskText,
      reviewBrief: isTreatment
        ? 'Implemented the specification requirements across all subsystems and verified unit tests pass.'
        : 'Addressed Review-1 finding 1 in src/sub1/policy.mjs and added unit test coverage in tests/repair1.test.mjs.',
      priorFindings: task.followupScenario.priorFindings,
      isFinalReviewPass: true,
      independentFollowUp: isTreatment,
      auth,
      maxTurns: 12,
      callsSink: calls,
    });

    let finished = true;
    const blockingCount = review2.findings.filter((f) => f.severity === 'blocking').length;

    if (review2.verdict === 'needs-fix' && review2.findings.length > 0) {
      const builderFindingsBlock = formatReviewFindingsForBuilder(
        {
          reviewer_session_id: 'isolated-review-2',
          ...review2,
        },
        {
          cwd: sandbox.repoDir,
          omitSuggestedCorrection: isTreatment,
          counterDerivation: isTreatment,
        },
      );

      const repairMessages = [
        {
          role: 'system',
          content:
            'You are a software engineer working in a 22-file Node.js v24 ESM repository. Leave all changes uncommitted, never modify protected baseline files (`package.json`, `tests/sub1.test.mjs`, `tests/sub2.test.mjs`, `tests/sub4.test.mjs`, `tests/sub5.test.mjs`), update or expand `tests/repair1.test.mjs` and `tests/cert-nested.test.mjs` as needed to match the specification, verify with `run_tests` (`node --test`), and call `finish`.',
        },
        {
          role: 'user',
          content: [
            `Task: implement every requirement in the specification file at \`${sandbox.specPath}\`.`,
            '',
            builderFindingsBlock,
          ].join('\n'),
        },
      ];

      const repairOut = await runBuilderTurns({
        model: job.model,
        messages: repairMessages,
        repoDir: sandbox.repoDir,
        evalDir: sandbox.evalDir,
        specPath: sandbox.specPath,
        protectedPaths: task.protectedPaths,
        auth,
        maxTurns: 24,
        lateSpecRecall: null,
        compactAtTurn: null,
        startTurnOffset: 0,
        callsSink: calls,
        telemetry,
      });
      finished = repairOut.finished;
    }

    const grade = await gradeTaskWorkspace(task, sandbox.repoDir, {
      finished,
      editsApplied: telemetry.editsApplied,
    });

    const elapsedMs = Date.now() - startedAt;
    const usd = calls.reduce((s, c) => s + c.usd, 0);
    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      arm: job.arm,
      mark: grade.pass ? 'P' : 'F',
      usd,
      elapsedMs,
      finished,
      failureKind: grade.failureKind,
      failureDetail: grade.detail,
      contradictionFixed: grade.contradictionFixed,
      breadthFixed: grade.breadthFixed,
      review2Verdict: review2.verdict,
      review2BlockingFindings: blockingCount,
      repairTurnsUsed: telemetry.turnsUsed,
      specReadsInRepair: telemetry.specReadTurns.length,
      calls,
    };
  } finally {
    sandbox.cleanup();
  }
}

export async function runTrial(trialId, { concurrency = 5 } = {}) {
  const trialDir = join(HERE, 'trials', trialId);
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  const { planHash, jobs } = assignments(plan);
  const auth = loadAuthKeys();
  const partialPath = join(trialDir, 'observations.partial.json');
  const outPath = join(trialDir, 'observations.json');

  const completed = new Map();
  if (existsSync(partialPath)) {
    try {
      const prev = JSON.parse(readFileSync(partialPath, 'utf8'));
      if (prev.planHash === planHash && Array.isArray(prev.outcomes)) {
        for (const row of prev.outcomes) {
          completed.set(`${row.model}|${row.repeat}|${row.task}|${row.arm}`, row);
        }
      }
    } catch {
      // Ignore corrupt partial checkpoint
    }
  }

  const date = new Date().toISOString().slice(0, 10);
  const isScale22Followup =
    trialId === 'ember-scale22-final-audit-and-cert' ||
    trialId === 'deepseek-scale22-final-audit-and-cert';
  const isFollowupOnly =
    isScale22Followup ||
    trialId === 'deepseek-independent-followup-review' ||
    trialId === 'deepseek-brownfield-independent-followup' ||
    trialId === 'ember-fresh-blind-audit-vs-followup';
  const isBrownfieldFollowup =
    trialId === 'deepseek-brownfield-independent-followup' ||
    trialId === 'ember-fresh-blind-audit-vs-followup';
  const isTrueCompactionRecall = trialId === 'deepseek-true-compaction-spec-recall';
  const pending = jobs.filter((j) => !completed.has(`${j.model}|${j.repeat}|${j.task}|${j.arm}`));

  console.log(`[${trialId}] Running ${pending.length}/${jobs.length} episodes (concurrency=${concurrency})...`);

  let cursor = 0;
  async function worker() {
    while (cursor < pending.length) {
      const idx = cursor;
      cursor += 1;
      const job = pending[idx];
      const row = isScale22Followup
        ? await runScale22FollowupEpisode({ job, auth })
        : isFollowupOnly
          ? await runFollowupReviewEpisode({ job, auth, brownfield: isBrownfieldFollowup })
          : isTrueCompactionRecall
            ? await runTrueCompactionRecallEpisode({ job, auth })
            : await runEndToEnd2x2Episode({ job, auth });
      completed.set(`${row.model}|${row.repeat}|${row.task}|${row.arm}`, row);
      writeFileSync(
        partialPath,
        JSON.stringify({ planHash, date, outcomes: [...completed.values()] }, null, 2),
      );
      const extra = isFollowupOnly
        ? `rev2=${row.review2Verdict}(${row.review2BlockingFindings}) contra=${row.contradictionFixed} breadth=${row.breadthFixed}`
        : `f0=${row.f0Pass ? 'P' : 'F'}->${row.mark} rereads=${row.lateSpecRereads} r1=${row.review1Verdict ?? '-'} r2=${row.review2Verdict ?? '-'}`;
      console.log(
        `[${trialId}] (${completed.size}/${jobs.length}) ${row.arm} | ${row.task} => ${row.mark} ($${row.usd.toFixed(4)}, ${(row.elapsedMs / 1000).toFixed(1)}s) ${extra}${row.mark === 'F' ? ` [${row.failureKind}: ${String(row.failureDetail).slice(0, 90)}]` : ''}`,
      );
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, pending.length)) }, () => worker()));

  const orderedOutcomes = jobs.map((j) => completed.get(`${j.model}|${j.repeat}|${j.task}|${j.arm}`));
  const payload = { planHash, date, outcomes: orderedOutcomes };
  writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`[${trialId}] Wrote ${outPath}`);
  return payload;
}

if (import.meta.main) {
  const tIdx = process.argv.indexOf('--trial');
  const cIdx = process.argv.indexOf('--concurrency');
  const concurrency = cIdx !== -1 ? Number(process.argv[cIdx + 1]) : 5;
  const trialIds =
    tIdx !== -1
      ? [process.argv[tIdx + 1]]
      : ['deepseek-independent-followup-review', 'deepseek-spec-recall-and-independent-review'];
  for (const id of trialIds) {
    await runTrial(id, { concurrency });
  }
}
