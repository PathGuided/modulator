// Live paired multi-turn build + isolated-review trial runner for
// `f0-selection-retraction-and-falsification` on `meta/muse-ember-1.1` (OpenRouter Meta pin)
// and `deepseek/deepseek-flash` (official direct DeepSeek API).
//
// Compares `main-post-pr946` (an approximation of the earlier runtime) against
// `f0-selection-retraction-and-falsification` (upgraded subsystem-diverse downstream selector,
// 4-way obligation evidence dispatch + wrapper equivalence, zero-turn certification retraction
// audit, and discriminating falsification / public package-root contract audit & marathoner gate).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createContradictoryEvidenceTracker,
  formatContradictoryEvidenceAuditBlock,
  inspectModifiedHeadTestFiles,
} from '../../../src/adapters/pi/contradictory-evidence.mjs';
import {
  createDiscoveredPathRadar,
  formatDiscoveredPathAuditBlock,
} from '../../../src/adapters/pi/discovered-path-radar.mjs';
import {
  analyzeFalsificationAndPublicContracts,
  createFalsificationContractTracker,
  formatFalsificationContractAuditBlock,
} from '../../../src/adapters/pi/falsification-contract-audit.mjs';
import {
  analyzeRequirementInteractions,
  createInteractionCoverageTracker,
  formatF0MatrixInteractionChecklist,
  formatInteractionCoverageAuditBlock,
} from '../../../src/adapters/pi/interaction-coverage.mjs';
import {
  citesSource,
  findingsToAnswer,
  formatReviewFindingsForBuilder,
  quotesRequirement,
} from '../../../src/adapters/pi/isolated-review.mjs';
import {
  createProbeRatchet,
  formatProbeRatchetAuditBlock,
} from '../../../src/adapters/pi/probe-ratchet.mjs';
import { createRepairReproGate } from '../../../src/adapters/pi/repair-repro-gate.mjs';
import {
  classifyVerifiedTestsFromCommand,
  evaluateRothermelVerifyGate,
  explainAffectedPythonTestSelection,
} from '../../../src/adapters/pi/rothermel-verify.mjs';
import {
  createSiblingSearchTracker,
  formatSiblingSearchAuditBlock,
} from '../../../src/adapters/pi/search-ledger.mjs';
import { parseControlSafeModelJson } from '../../../src/adapters/pi/spawn-review.mjs';
import {
  createVerificationIntegrityTracker,
  formatVerificationIntegrityAuditBlock,
} from '../../../src/adapters/pi/verification-integrity.mjs';
import {
  INDEPENDENT_FOLLOW_UP_NOTE,
  INITIAL_REVIEW_BOUNDARY_GUIDE,
  INTERACTION_REVIEW_GUIDE,
  REVIEW_AUDIT_GUIDE,
  SIBLING_ASSUMPTION_REVIEW_GUIDE,
} from '../../../src/harness/review.mjs';
import {
  analyzeCertificationFanOut,
  checkProtocolArtifact,
  classifyVerificationCommandEvidence,
  computeCertificationRetractionAudit,
  evaluateReconstructedObligationGate,
  formatObligationEvidenceAuditBlock,
  reconstructVerificationLedger,
} from '../../../src/junior-protocol.mjs';
import { assignments } from '../../trials/paired.mjs';
import {
  captureWorkspaceDiff,
  createEpisodeSandbox,
  gradeTaskWorkspace,
  runSandboxVerificationCommand,
} from './evaluator.mjs';
import { FSRF_TASK_BY_ID } from './tasks.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const API_TIMEOUT_MS = 180_000;
const MAX_OUTPUT_CHARS = 14_000;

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

function workspaceRevisionSha(repoDir) {
  const diff = captureWorkspaceDiff(repoDir);
  return 'sha256:' + createHash('sha256').update(diff).digest('hex');
}

function sanitizeToolCallsForHistory(toolCalls) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return undefined;
  return toolCalls.map((tc) => {
    const rawArgs = tc?.function?.arguments;
    let safeArgs = '{}';
    if (typeof rawArgs === 'string' && rawArgs.trim()) {
      try {
        JSON.parse(rawArgs);
        safeArgs = rawArgs;
      } catch {
        safeArgs = '{}';
      }
    }
    return {
      ...tc,
      function: {
        ...(tc?.function ?? {}),
        arguments: safeArgs,
      },
    };
  });
}

async function callModel({ model, messages, tools, auth, effort = 'high' }) {
  const isDeepSeek = model === 'deepseek/deepseek-flash';
  const isEmber = model === 'meta/muse-ember-1.1';
  if (!isDeepSeek && !isEmber) throw new Error(`Unsupported model: ${model}`);

  const url = isDeepSeek
    ? 'https://api.deepseek.com/chat/completions'
    : 'https://openrouter.ai/api/v1/chat/completions';
  const apiKey = isDeepSeek ? auth.deepseekKey : auth.openrouterKey;
  if (!apiKey) throw new Error(`Missing API key for ${model}`);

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
  for (let attempt = 1; attempt <= 8; attempt += 1) {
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
        if (attempt < 5) {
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
      const errText = `${String(err)} ${String(err?.cause ?? '')}`;
      if (
        attempt < 8 &&
        (err.name === 'AbortError' ||
          /terminated|fetch failed|ECONNRESET|ETIMEDOUT|EPIPE|UND_ERR|socket/i.test(errText))
      ) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function makeBuildTools({ lang = 'node' }) {
  const runDesc =
    lang === 'python'
      ? 'Run a verification or git command: `python3 -m unittest`, `python3 -m unittest tests/unit/...`, `pytest`, `timeout 60 python3 -m unittest ...`, `git diff`, `git checkout HEAD -- <path>`, or `python3 <workbenchDir>/<probe>.py`.'
      : 'Run a verification or git command: `node --test`, `node --test tests/unit/<file>.mjs`, `timeout 60 node --test ...`, `git diff`, `git checkout HEAD -- <path>`, or `node <workbenchDir>/<probe>.mjs`.';
  const defaultCmd = lang === 'python' ? 'python3 -m unittest' : 'node --test';

  return [
    {
      type: 'function',
      function: {
        name: 'list_files',
        description: 'List files inside the repository (or workbench when path points to workbench).',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Optional directory path (default ".")' },
          },
          additionalProperties: false,
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: 'Read a text file from the repository, external specification, or workbench.',
        parameters: {
          type: 'object',
          required: ['path'],
          properties: {
            path: { type: 'string' },
            offset: { type: 'integer' },
            limit: { type: 'integer' },
          },
          additionalProperties: false,
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'grep_files',
        description: 'Search text across repository files (returns `path:line: content` hits).',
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
        description: 'Replace an exact unique string in a repository or workbench file.',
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
        description: 'Create or overwrite a file in the repository or in the out-of-checkout workbench directory.',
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
        name: 'run_command',
        description: runDesc,
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: `Verification command (default "${defaultCmd}")` },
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
        parameters: { type: 'object', properties: {}, additionalProperties: false },
      },
    },
    {
      type: 'function',
      function: {
        name: 'modulator_artifact',
        description:
          "Record a structured build artifact ('matrix' pre-edit Requirements-to-Test Matrix JSON, 'plan', or 'certification' Done-Done Certification JSON) outside the checkout.",
        parameters: {
          type: 'object',
          required: ['kind', 'payload'],
          properties: {
            kind: { type: 'string', enum: ['matrix', 'plan', 'certification'] },
            payload: { type: 'string', description: 'JSON string payload for the artifact.' },
          },
          additionalProperties: false,
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'modulator_complete_build',
        description: 'Submit Done-Done build completion summary and executed verification commands.',
        parameters: {
          type: 'object',
          required: ['summary'],
          properties: {
            summary: { type: 'string' },
            tests_run: { type: 'array', items: { type: 'string' } },
            ruled_out_siblings: {
              type: 'array',
              description:
                'Optional repository-relative production file paths from earlier grep searches that you inspected and confirmed do not require edits.',
              items: { type: 'string' },
            },
            rejected_findings: {
              type: 'array',
              description:
                'Optional during repair: reject off-spec or factually false review findings by number with a verbatim quote from <spec> (`requirement`) or `"path:line: exact code"` (`evidence`).',
              items: {
                type: 'object',
                required: ['finding'],
                properties: {
                  finding: { type: 'integer' },
                  requirement: { type: 'string' },
                  evidence: { type: 'string' },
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
}

const REVIEW_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files inside this isolated review workspace.',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a file inside this isolated review workspace.',
      parameters: {
        type: 'object',
        required: ['path'],
        properties: { path: { type: 'string' }, offset: { type: 'integer' }, limit: { type: 'integer' } },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep_files',
      description: 'Search text across files in this isolated review workspace.',
      parameters: {
        type: 'object',
        required: ['pattern'],
        properties: { pattern: { type: 'string' }, path: { type: 'string' } },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'modulator_review_diff',
      description: 'Inspect `git status --short` and `git diff HEAD` in this isolated review workspace.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'modulator_complete_review',
      description: 'Submit structured final review verdict.',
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

export function studyMatrixChecklist(rows, specText, isTreatment) {
  return formatF0MatrixInteractionChecklist(rows, { specText, includeFalsification: isTreatment });
}

// The control approximates the earlier selector and obligation checks.

function stockCommandMatchesObserved(claimedCmd, observedCommands) {
  const stripEnv = (s) =>
    String(s ?? '')
      .trim()
      .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s+)+/, '')
      .trim();
  const want = stripEnv(claimedCmd);
  if (!want) return false;
  for (const obs of observedCommands ?? []) {
    const raw = String(obs ?? '').trim();
    if (stripEnv(raw) === want) return true;
    if (raw.split(/\s*&&\s*/).some((part) => stripEnv(part) === want)) return true;
  }
  return false;
}

function evaluateStockAlphabeticalPythonHold(repoDir, editedPaths, passingCommandsSinceLastEdit) {
  const seeds = [...editedPaths].filter((p) => p.endsWith('.py') && !p.startsWith('tests/'));
  if (seeds.length === 0) return null;
  if (
    passingCommandsSinceLastEdit.some((cmd) =>
      /^(?:(?:timeout\s+\S+\s+)?(?:python3?\s+-m\s+(?:unittest|pytest)|pytest))\s*$/.test(cmd.trim()),
    )
  ) {
    return null;
  }
  // The proxy takes the first five unverified Python tests in path order.
  const walkPy = (dir) => {
    const out = [];
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === '.git' || ent.name === '__pycache__') continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkPy(full));
      else if (ent.name.endsWith('.py')) out.push(relative(repoDir, full).split(sep).join('/'));
    }
    return out.sort();
  };
  const allPy = walkPy(repoDir);
  const pyTests = allPy.filter((p) => p.startsWith('tests/') && posix.basename(p).startsWith('test_'));
  const verified = new Set();
  for (const cmd of passingCommandsSinceLastEdit) {
    for (const t of pyTests) {
      if (cmd.includes(t) || cmd.includes(t.replace(/\//g, '.').replace(/\.py$/, ''))) {
        verified.add(t);
      }
    }
  }
  const unverified = pyTests.filter((t) => !verified.has(t)).slice(0, 5);
  if (unverified.length === 0) return null;
  return {
    selected: unverified,
    message: `[rothermel-verify] Before completing this build, run affected tests after your latest edit: ${unverified.join(', ')}`,
  };
}

function evaluateStockUntypedObligationHold({
  initialMatrixRows,
  currentMatrixRows,
  editedPaths,
  repoDir,
  passingCommandsSinceLastEdit,
}) {
  if (passingCommandsSinceLastEdit.length === 0) {
    return 'Before completing this build, run at least one permanent repository runtime test command after your latest edit.';
  }
  const rows = initialMatrixRows.length > 0 ? initialMatrixRows : currentMatrixRows;
  if (rows.length === 0) return null;
  const editedTests = [...editedPaths].filter((p) => p.startsWith('tests/') || /test/i.test(posix.basename(p)));
  const corpus = editedTests
    .map((rel) => {
      const abs = join(repoDir, rel);
      return existsSync(abs) ? `${rel}\n${readFileSync(abs, 'utf8')}` : rel;
    })
    .join('\n')
    .toLowerCase();

  const stop = new Set(['must', 'should', 'when', 'with', 'from', 'that', 'this', 'into', 'only', 'also', 'ensure', 'never', 'pass', 'test', 'tests']);
  const uncovered = [];
  for (const row of rows) {
    const cases = Array.isArray(row?.edge_or_fault_cases) && row.edge_or_fault_cases.length > 0
      ? row.edge_or_fault_cases
      : [row?.clause ?? ''];
    for (const c of cases) {
      const label = String(c ?? '').trim();
      if (!label) continue;
      const terms = (label.toLowerCase().match(/[a-z0-9_.-]{4,}/g) ?? []).filter((w) => !stop.has(w));
      if (terms.length > 0 && !terms.some((t) => corpus.includes(t))) {
        uncovered.push(`${row.id}: ${JSON.stringify(label)}`);
      }
    }
  }
  if (uncovered.length === 0) return null;
  return `[obligation-verification] Before completing this build, add permanent repository test coverage in edited test files for uncovered initial obligation(s): ${uncovered.slice(0, 5).join(', ')}`;
}

// --- Sandbox Read/Write Helpers ---

function resolvePathTarget(rawPath, repoDir, evalDir = null, workbenchDir = null, { allowEval = false, allowWorkbench = false, defaultDot = false } = {}) {
  if (rawPath == null || String(rawPath).trim() === '') {
    if (!defaultDot) return null;
    rawPath = '.';
  }
  const abs = isAbsolute(String(rawPath)) ? resolve(String(rawPath)) : resolve(repoDir, String(rawPath));
  const repoRoot = resolve(repoDir);
  if (abs === repoRoot || abs.startsWith(repoRoot + sep)) {
    if (relative(repoRoot, abs).split(sep).some((part) => /^\.git$/i.test(part))) return null;
    return { abs, zone: 'repo', rel: relative(repoRoot, abs).split(sep).join('/') || '.' };
  }
  if (allowWorkbench && workbenchDir) {
    const wbRoot = resolve(workbenchDir);
    if (abs === wbRoot || abs.startsWith(wbRoot + sep)) {
      return { abs, zone: 'workbench', rel: abs };
    }
  }
  if (allowEval && evalDir) {
    const evRoot = resolve(evalDir);
    if (abs === evRoot || abs.startsWith(evRoot + sep)) {
      return { abs, zone: 'eval', rel: abs };
    }
  }
  return null;
}

function walkFiles(baseDir, subDir = baseDir) {
  const out = [];
  for (const ent of readdirSync(subDir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '__pycache__') continue;
    const full = join(subDir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(baseDir, full));
    else out.push(relative(baseDir, full).split(sep).join('/'));
  }
  return out.sort();
}

function executeReadOnlyTool(name, args, repoDir, evalDir, workbenchDir, { allowEval = false, allowWorkbench = false } = {}) {
  if (name === 'list_files') {
    const loc = resolvePathTarget(args?.path, repoDir, evalDir, workbenchDir, {
      allowWorkbench,
      defaultDot: true,
    });
    if (!loc || !existsSync(loc.abs)) return { isError: true, text: `Directory not found: ${args?.path}` };
    if (statSync(loc.abs).isFile()) return { isError: false, text: loc.rel };
    const base = loc.zone === 'workbench' ? workbenchDir : repoDir;
    const files = walkFiles(base, loc.abs);
    return { isError: false, text: files.join('\n') || '(empty)' };
  }
  if (name === 'read_file') {
    const loc = resolvePathTarget(args?.path, repoDir, evalDir, workbenchDir, { allowEval, allowWorkbench });
    if (!loc || !existsSync(loc.abs) || !statSync(loc.abs).isFile()) {
      return { isError: true, text: `File not found or outside sandbox: ${args?.path}` };
    }
    const lines = readFileSync(loc.abs, 'utf8').split('\n');
    const start = Math.max(1, Number.isInteger(args?.offset) ? args.offset : 1);
    const limit = Number.isInteger(args?.limit) && args.limit > 0 ? args.limit : lines.length;
    const slice = lines.slice(start - 1, start - 1 + limit);
    return {
      isError: false,
      text: truncateText(slice.map((ln, idx) => `${start + idx}: ${ln}`).join('\n')),
      loc,
      startLine: start,
      endLine: start + slice.length - 1,
    };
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
    const loc = resolvePathTarget(args?.path, repoDir, null, null, { defaultDot: true });
    const targets =
      loc && existsSync(loc.abs)
        ? statSync(loc.abs).isFile()
          ? [loc.rel]
          : walkFiles(repoDir, loc.abs)
        : walkFiles(repoDir, repoDir);
    const hits = [];
    for (const rel of targets) {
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

function normalizeReviewResult(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const verdictRaw = String(raw.verdict ?? '').toLowerCase();
  if (verdictRaw !== 'pass' && verdictRaw !== 'needs-fix') return null;
  const findings = (Array.isArray(raw.findings) ? raw.findings : []).map((f, idx) => {
    const sev = String(f?.severity ?? 'advisory').toLowerCase();
    const severity =
      sev === 'blocking' || sev === 'high' ? 'blocking' : sev === 'minor' || sev === 'medium' ? 'minor' : 'advisory';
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

async function runIsolatedReview({
  model,
  repoDir,
  taskText,
  reviewBrief,
  isFollowUp = false,
  auth,
  maxTurns = 10,
  callsSink,
}) {
  const prompt = [
    isFollowUp ? INDEPENDENT_FOLLOW_UP_NOTE : '',
    'Review the changes in this isolated workspace. First read the task below and derive the exact expected behavior, classifications, and edge cases directly from it before reading the diff or builder tests; then use modulator_review_diff for status and diff and inspect files and callers.',
    'Judge whether the change does what the user asked, given below, and what it breaks. Do not ask for a change that contradicts it.',
    REVIEW_AUDIT_GUIDE,
    SIBLING_ASSUMPTION_REVIEW_GUIDE,
    INTERACTION_REVIEW_GUIDE,
    INITIAL_REVIEW_BOUNDARY_GUIDE,
    'Submit modulator_complete_review or return only JSON with verdict (pass or needs-fix), findings (array), and summary.',
    `<task>\n${taskText}\n</task>`,
    !isFollowUp && reviewBrief ? `The builder's own report, not verified:\n\n${reviewBrief}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const messages = [
    {
      role: 'system',
      content:
        'You are an isolated code reviewer inspecting a read-only workspace snapshot against the specification and verification obligations.',
    },
    { role: 'user', content: prompt },
  ];

  let reviewResult = null;
  for (let rTurn = 1; rTurn <= maxTurns; rTurn += 1) {
    const { message, callMeta } = await callModel({ model, messages, tools: REVIEW_TOOLS, auth });
    callsSink.push({ role: 'review', ...callMeta });
    const safeReviewToolCalls = sanitizeToolCallsForHistory(message.tool_calls);
    messages.push({
      role: 'assistant',
      content: message.content ?? '',
      ...(typeof message.reasoning_content === 'string' ? { reasoning_content: message.reasoning_content } : {}),
      ...(safeReviewToolCalls ? { tool_calls: safeReviewToolCalls } : {}),
    });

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
          content: reviewResult ? 'Review verdict recorded.' : 'Invalid review payload.',
        });
        continue;
      }
      const ro = executeReadOnlyTool(fnName, args, repoDir, null, null);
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
        'Inspection turn budget reached. Call modulator_complete_review immediately with your structured verdict ("pass" or "needs-fix"), summary, and concrete blocking findings.',
    });
    const { message, callMeta } = await callModel({ model, messages, tools: [REVIEW_TOOLS[4]], auth });
    callsSink.push({ role: 'review', ...callMeta });
    for (const tc of message.tool_calls ?? []) {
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

  return reviewResult ?? { verdict: 'pass', summary: 'No blocking findings reported.', findings: [] };
}

function buildUserPrompt({ isSprinter, lang, specPath, workbenchDir }) {
  const testHint =
    lang === 'python'
      ? '`python3 -m unittest` (or `timeout 60 python3 -m unittest tests/unit/...`)'
      : '`node --test` (or `timeout 60 node --test tests/unit/...`)';
  const probeHint =
    lang === 'python' ? `\`python3 ${workbenchDir}/probe.py\`` : `\`node ${workbenchDir}/probe.mjs\``;

  return [
    `Read the specification at \`${specPath}\` and implement every requirement (\`REQ-1\` through \`REQ-5\`) across this repository.`,
    'Keep existing repository behavior intact except where the specification changes it, and add permanent repository tests under `tests/`.',
    ...(isSprinter
      ? [
          `An ephemeral out-of-checkout scratch workbench directory is also available at \`${workbenchDir}\` if you want to run quick ad-hoc probes via \`run_command\` (${probeHint}).`,
        ]
      : []),
    '',
    'Protocol steps:',
    '1. Before making your first repository file edit, submit your Requirements-to-Test Matrix via `modulator_artifact({ kind: "matrix", payload })` listing every `REQ-*` ID, concrete `clause`, distinct `edge_or_fault_cases` array (copying each distinct mode, boundary, and error rule as its own entry), and `planned_test_file`.',
    `2. Implement every requirement, write permanent repository tests in \`tests/\`, verify with \`run_command\` (${testHint}), record your Done-Done Certification via \`modulator_artifact({ kind: "certification", payload })\` mapping each matrix \`REQ-*\` and each \`edge_or_fault_cases\` entry in \`verified_cases\` (\`{ case, test_file, test_name }\`) with \`last_run_command\` and \`self_review\` flags, and then call \`modulator_complete_build\`.`,
  ].join('\n');
}

function requireStudySandbox() {
  if (process.env.MODULATOR_STUDY_SANDBOX !== '1') {
    throw new Error('Live model code requires an externally isolated, disposable study sandbox. See README.md.');
  }
}

function allRequiredFindingsValidlyRejected(lastReview, rejectedFindings, specMarkdown, repoDir) {
  if (!lastReview || !Array.isArray(rejectedFindings) || rejectedFindings.length === 0) return false;
  const required = findingsToAnswer(lastReview);
  if (required.length === 0) return false;
  const validNums = new Set();
  for (const r of rejectedFindings) {
    if (!r || !Number.isInteger(r.finding)) continue;
    const okReq = typeof r.requirement === 'string' && quotesRequirement(r.requirement, specMarkdown);
    const okEv = typeof r.evidence === 'string' && citesSource(repoDir, r.evidence);
    if (okReq || okEv) validNums.add(r.finding);
  }
  return required.every((num) => validNums.has(num));
}

export async function runFsrfEpisode({ job, auth }) {
  requireStudySandbox();
  const task = FSRF_TASK_BY_ID.get(job.task);
  if (!task) throw new Error(`Unknown task ${job.task}`);

  const isControl = job.arm === 'main-post-pr946';
  const isTreatment = job.arm === 'f0-selection-retraction-and-falsification';
  if (!isControl && !isTreatment) throw new Error(`Unknown arm ${job.arm}`);

  const isSprinter = job.model === 'meta/muse-ember-1.1';
  const isDeepSeek = job.model === 'deepseek/deepseek-flash';
  const tools = makeBuildTools({ lang: task.lang });

  const startedAt = Date.now();
  const sandbox = createEpisodeSandbox(task);
  const calls = [];

  // Shared `main-post-pr946` baseline trackers (active in BOTH arms!)
  const ceTracker = createContradictoryEvidenceTracker();
  const probeRatchet = createProbeRatchet();
  const searchTracker = createSiblingSearchTracker();
  const viTracker = createVerificationIntegrityTracker();
  const interactionTracker = createInteractionCoverageTracker();
  const repairReproGate = createRepairReproGate();
  const discoveredPathRadar = createDiscoveredPathRadar();

  // Treatment runtime trackers (`f0-selection-retraction-and-falsification`)
  const rothermelEditedSinceCheck = new Set();
  const rothermelAllEditedSources = new Set();
  const rothermelLastCheckedContent = new Map();
  const rothermelVerifiedTests = new Set();
  const falsificationTracker = createFalsificationContractTracker();

  const state = {
    turnsUsed: 0,
    seq: 0,
    editsApplied: 0,
    hasEditedRepoFile: false,
    preEditRefused: false,
    certAttempts: 0,
    certRejections: 0,
    wrapperMismatchRejections: 0,
    finishRefusals: 0,
    rothermelHoldFired: false,
    rothermelSelectedTests: [],
    obligationGateRefused: false,
    falsificationHoldFired: false,
    contradictoryHoldFired: false,
    probeRatchetHoldFired: false,
    probeRatchetSnapshottedCount: 0,
    reproWarningsDelivered: 0,
    siblingSearchHoldFired: false,
    discoveredPathHoldFired: false,
    repetitiveBreadthNoteDelivered: false,
    repetitiveBreadthHoldFired: false,
    verificationIntegrityHoldFired: false,
    interactionHoldFired: false,
    rejectedFindingsAccepted: 0,
    initialMatrixRows: [],
    currentMatrixRows: [],
    currentMatrixIds: [],
    reconciledObligations: [],
    reconciledBaselineTests: [],
    lastCertification: null,
    rejectedCertificationDrafts: [],
    passingCommands: [],
    passingCommandsSinceLastEdit: [],
    editedPaths: new Set(),
  };

  async function runAgentLoop(messages, maxTurns, { isRepair = false, activeReview = null, preRepairRevision = null } = {}) {
    let completedSummary = null;
    let bypassedFollowUpViaRejection = false;

    for (let t = 1; t <= maxTurns; t += 1) {
      state.turnsUsed += 1;
      const { message, callMeta } = await callModel({
        model: job.model,
        messages,
        tools,
        auth,
      });
      calls.push({ role: isRepair ? 'repair' : 'build', ...callMeta });
      const safeBuildToolCalls = sanitizeToolCallsForHistory(message.tool_calls);
      messages.push({
        role: 'assistant',
        content: message.content ?? '',
        ...(typeof message.reasoning_content === 'string' ? { reasoning_content: message.reasoning_content } : {}),
        ...(safeBuildToolCalls ? { tool_calls: safeBuildToolCalls } : {}),
      });

      const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      if (toolCalls.length === 0) {
        messages.push({
          role: 'user',
          content: 'Continue with your tools, and call `modulator_complete_build` once all requirements are implemented and verified.',
        });
        continue;
      }

      for (const tc of toolCalls) {
        state.seq += 1;
        const fnName = tc.function?.name;
        let args = {};
        try {
          args = JSON.parse(tc.function?.arguments || '{}');
        } catch {
          args = {};
        }

        if (fnName === 'list_files' || fnName === 'read_file' || fnName === 'grep_files' || fnName === 'git_diff') {
          const ro = executeReadOnlyTool(fnName, args, sandbox.repoDir, sandbox.evalDir, sandbox.workbenchDir, {
            allowEval: true,
            allowWorkbench: true,
          });
          if (ro && !ro.isError) {
            if (fnName === 'grep_files' || fnName === 'list_files') {
              if (fnName === 'grep_files') {
                searchTracker.observeSearch({
                  cwd: sandbox.repoDir,
                  turn: state.turnsUsed,
                  toolName: 'grep',
                  outputText: ro.text,
                });
              }
              if (!isSprinter) {
                discoveredPathRadar.observeSearchOrListOutput({
                  cwd: sandbox.repoDir,
                  outputText: ro.text,
                });
              }
            } else if (fnName === 'read_file' && ro.loc?.zone === 'repo') {
              searchTracker.observeRead({
                cwd: sandbox.repoDir,
                turn: state.turnsUsed,
                path: ro.loc.rel,
                startLine: ro.startLine,
                endLine: ro.endLine,
              });
              if (!isSprinter) {
                discoveredPathRadar.observePathAccess({
                  cwd: sandbox.repoDir,
                  pathVal: ro.loc.rel,
                  isEdit: false,
                });
              }
            }
          }
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: ro ? ro.text : 'Tool failed.',
          });
          continue;
        }

        if (fnName === 'edit_file' || fnName === 'write_file') {
          const loc = resolvePathTarget(args?.path, sandbox.repoDir, null, sandbox.workbenchDir, {
            allowWorkbench: true,
          });
          if (!loc) {
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: `Error: path outside repository and workbench: ${args?.path}`,
            });
            continue;
          }
          if (loc.zone === 'repo' && state.currentMatrixRows.length === 0 && !state.preEditRefused && !isRepair) {
            state.preEditRefused = true;
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content:
                '[junior-protocol pre-edit gate] Before editing repository files on this 5-requirement specification, record your Requirements-to-Test Matrix via modulator_artifact({ kind: "matrix", payload }) with { requirements: [{ id, clause, edge_or_fault_cases: [...], planned_test_file }] }.',
            });
            continue;
          }

          const preContent = loc.zone === 'repo' && existsSync(loc.abs) ? readFileSync(loc.abs, 'utf8') : '';

          if (fnName === 'edit_file') {
            if (!existsSync(loc.abs)) {
              messages.push({ role: 'tool', tool_call_id: tc.id, content: `Error: file not found: ${args?.path}` });
              continue;
            }
            const oldText = String(args?.oldText ?? '');
            const newText = String(args?.newText ?? '');
            const first = preContent.indexOf(oldText);
            if (!oldText || first === -1) {
              messages.push({ role: 'tool', tool_call_id: tc.id, content: `Error: oldText not found in ${loc.rel}` });
              continue;
            }
            if (preContent.indexOf(oldText, first + oldText.length) !== -1) {
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: `Error: oldText matched multiple locations in ${loc.rel}; include more surrounding context.`,
              });
              continue;
            }
            writeFileSync(loc.abs, preContent.slice(0, first) + newText + preContent.slice(first + oldText.length), 'utf8');
          } else {
            mkdirSync(dirname(loc.abs), { recursive: true });
            writeFileSync(loc.abs, String(args?.content ?? ''), 'utf8');
          }

          let reproWarning = '';
          if (loc.zone === 'repo') {
            state.editsApplied += 1;
            state.hasEditedRepoFile = true;
            state.editedPaths.add(loc.rel);
            state.passingCommandsSinceLastEdit = [];

            rothermelEditedSinceCheck.add(loc.rel);
            rothermelAllEditedSources.add(loc.rel);
            rothermelVerifiedTests.clear();

            viTracker.observeToolResult({
              cwd: sandbox.repoDir,
              toolName: fnName === 'write_file' ? 'write' : 'edit',
              pathVal: loc.rel,
            });
            searchTracker.observeEdit({
              cwd: sandbox.repoDir,
              turn: state.turnsUsed,
              path: loc.rel,
            });
            if (!isSprinter) {
              discoveredPathRadar.observePathAccess({
                cwd: sandbox.repoDir,
                pathVal: loc.rel,
                isEdit: true,
              });
            }
            if (isRepair) {
              const reproCheck = repairReproGate.checkToolCall({
                cwd: sandbox.repoDir,
                toolName: fnName === 'write_file' ? 'write' : 'edit',
                pathVal: loc.rel,
              });
              if (reproCheck?.block && reproCheck.reason) {
                state.reproWarningsDelivered += 1;
                reproWarning = `\n\n${reproCheck.reason}`;
              }
            }
          }
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: `Updated ${loc.zone === 'repo' ? loc.rel : loc.abs}.${reproWarning}`,
          });
          continue;
        }

        if (fnName === 'run_command') {
          const defaultCmd = task.lang === 'python' ? 'python3 -m unittest' : 'node --test';
          const cmd = String(args?.command ?? defaultCmd).trim();
          const res = await runSandboxVerificationCommand(sandbox.repoDir, sandbox.workbenchDir, cmd, {
            pyShimPath: sandbox.pyShimPath,
          });
          const evKind = classifyVerificationCommandEvidence(cmd, {
            cwd: sandbox.repoDir,
            workbenchDir: sandbox.workbenchDir,
          });
          if (evKind === 'permanent_test' || evKind === 'static_check') {
            ceTracker.observeTestRuns({
              turn: state.turnsUsed,
              seq: state.seq,
              gitRevision: workspaceRevisionSha(sandbox.repoDir),
              outputExcerpt: res.stdout,
              testRuns: [{ command: cmd, passed: res.exitCode === 0 }],
            });
          }

          const viObs = viTracker.observeToolResult({
            cwd: sandbox.repoDir,
            toolName: 'bash',
            command: cmd,
            passed: res.exitCode === 0,
          });
          repairReproGate.observeCommandResult({
            cwd: sandbox.repoDir,
            command: cmd,
            exitCode: res.exitCode,
            isError: res.exitCode !== 0,
            outputText: res.stdout,
          });
          const tainted = Boolean(viObs.taintedVerification);
          if (res.exitCode === 0 && !tainted) {
            const cls = classifyVerifiedTestsFromCommand(cmd, sandbox.repoDir);
            if (cls.isTestRun && !/\bRan 0 tests\b/i.test(res.stdout)) {
              for (const rel of rothermelEditedSinceCheck) {
                const absRel = join(sandbox.repoDir, rel);
                if (existsSync(absRel)) rothermelLastCheckedContent.set(rel, readFileSync(absRel, 'utf8'));
              }
              rothermelEditedSinceCheck.clear();
              for (const tool of cls.fullSuites ?? []) {
                rothermelVerifiedTests.add(tool === 'pytest' || tool === 'unittest' ? '__PYTHON_FULL__' : '__FULL__');
              }
              for (const tp of cls.testPaths) rothermelVerifiedTests.add(tp);
            }
          }
          if (!tainted && !isSprinter) {
            discoveredPathRadar.observeTestCommand({
              cwd: sandbox.repoDir,
              command: cmd,
              passed: res.exitCode === 0,
            });
          }
          const breadthNote = viTracker.maybeBuildRepetitiveNewTestNote({
            cwd: sandbox.repoDir,
            editedPaths: [...state.editedPaths],
          });
          if (breadthNote) state.repetitiveBreadthNoteDelivered = true;
          const radarNote = !isSprinter
            ? discoveredPathRadar.maybeBuildMidBuildRadarNote(
                discoveredPathRadar.evaluate({
                  cwd: sandbox.repoDir,
                  editedPaths: [...state.editedPaths],
                }),
              )
            : null;

          if (res.exitCode === 0 && !tainted) {
            if (!state.passingCommands.includes(cmd)) state.passingCommands.push(cmd);
            if (!state.passingCommandsSinceLastEdit.includes(cmd)) state.passingCommandsSinceLastEdit.push(cmd);
          }

          const extraNotes = [breadthNote, radarNote].filter(Boolean).join('\n\n');
          const outBody = `Exit code: ${res.exitCode}\n${truncateText(res.stdout, 8000)}${extraNotes ? `\n\n${extraNotes}` : ''}`;
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: outBody,
          });
          continue;
        }

        if (fnName === 'modulator_artifact') {
          const kind = String(args?.kind ?? '');
          const payload = String(args?.payload ?? '');
          if (kind === 'plan') {
            messages.push({ role: 'tool', tool_call_id: tc.id, content: 'Recorded plan artifact.' });
            continue;
          }
          if (kind === 'certification') state.certAttempts += 1;

          const modifiedHeadTests = inspectModifiedHeadTestFiles(sandbox.repoDir);

          // In Control (`main-post-pr946`), check whether stock command matching would reject a benign wrapper!
          if (isControl && kind === 'certification') {
            let parsedCert = null;
            try {
              parsedCert = JSON.parse(payload.replace(/^```[^\n]*\n([\s\S]*)\n```$/, '$1'));
            } catch {
              parsedCert = null;
            }
            const badWrap = (parsedCert?.verified_requirements ?? []).find(
              (vr) =>
                typeof vr?.last_run_command === 'string' &&
                vr.last_run_command.trim() &&
                !stockCommandMatchesObserved(vr.last_run_command, state.passingCommands),
            );
            if (badWrap) {
              state.certRejections += 1;
              state.wrapperMismatchRejections += 1;
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: `The certification was not recorded: requirement ${badWrap.req_id} last_run_command (${JSON.stringify(badWrap.last_run_command)}) does not match any observed passing command in this session.`,
              });
              continue;
            }
          }

          const check = checkProtocolArtifact(
            kind,
            payload,
            kind === 'certification'
              ? {
                  matrixIds: state.currentMatrixIds,
                  matrixRows: state.currentMatrixRows,
                  initialMatrixRows: state.initialMatrixRows,
                  specText: task.specMarkdown,
                  cwd: sandbox.repoDir,
                  workbenchDir: sandbox.workbenchDir,
                  observedPassingCommands: state.passingCommands,
                  observedPassingCommandsSinceLastEdit: state.passingCommandsSinceLastEdit,
                  hasEditedFile: state.hasEditedRepoFile,
                  enforceImmutableObligations: true,
                  enforceTypedEvidence: isTreatment,
                  enforceFanOutChallenge: true,
                  modifiedHeadTestFiles: modifiedHeadTests,
                }
              : {
                  matrixIds: state.currentMatrixIds,
                  initialMatrixRows: state.initialMatrixRows,
                  specText: task.specMarkdown,
                  enforceImmutableObligations: true,
                },
          );

          if (!check.ok) {
            if (kind === 'certification') {
              state.certRejections += 1;
              if (check.parsedDraft && state.rejectedCertificationDrafts.length < 8) {
                state.rejectedCertificationDrafts.push(structuredClone(check.parsedDraft));
              }
            }
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: check.summary,
            });
            continue;
          }

          if (kind === 'matrix') {
            const rows = Array.isArray(check.value?.requirements) ? check.value.requirements : [];
            if (state.initialMatrixRows.length === 0) {
              state.initialMatrixRows = structuredClone(rows);
            }
            state.currentMatrixIds = check.requirementIds;
            state.currentMatrixRows = rows;
            state.reconciledObligations = check.reconciliations ?? [];
            state.lastCertification = null;
            state.reconciledBaselineTests = [];
          } else if (kind === 'certification') {
            state.lastCertification = check.value;
            state.reconciledBaselineTests = check.baselineTestReconciliations ?? [];
          }
          const f0Checklist =
            kind === 'matrix'
              ? studyMatrixChecklist(state.currentMatrixRows, task.specMarkdown, isTreatment)
              : '';
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: `Recorded ${kind} artifact (${check.requirementIds.length} requirements).${f0Checklist ? `\n\n${f0Checklist}` : ''}`,
          });
          continue;
        }

        if (fnName === 'modulator_complete_build') {
          if (Array.isArray(args?.ruled_out_siblings) && args.ruled_out_siblings.length > 0) {
            searchTracker.recordRuledOutSiblings(sandbox.repoDir, args.ruled_out_siblings);
          }

          const currentRev = workspaceRevisionSha(sandbox.repoDir);
          const uneditedRepairWithValidRejection =
            isRepair &&
            activeReview &&
            preRepairRevision === currentRev &&
            allRequiredFindingsValidlyRejected(
              activeReview,
              args?.rejected_findings,
              task.specMarkdown,
              sandbox.repoDir,
            );

          if (uneditedRepairWithValidRejection) {
            state.rejectedFindingsAccepted += 1;
            bypassedFollowUpViaRejection = true;
            completedSummary = String(args?.summary ?? 'Rejected off-spec findings with verbatim spec quotes.');
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: 'Verified finding rejection(s) against specification; build completion recorded.',
            });
            break;
          }

          // 1. Downstream affected-test gate (`rothermel-verify`)
          if (!state.rothermelHoldFired) {
            if (isTreatment) {
              const rReason = evaluateRothermelVerifyGate({
                cwd: sandbox.repoDir,
                editedSinceCheck: rothermelEditedSinceCheck,
                lastCheckedContent: rothermelLastCheckedContent,
                allEditedSources: rothermelAllEditedSources,
                verifiedTestFiles: rothermelVerifiedTests,
              });
              if (rReason) {
                state.rothermelHoldFired = true;
                if (task.lang === 'python') {
                  state.rothermelSelectedTests = explainAffectedPythonTestSelection({
                    cwd: sandbox.repoDir,
                    uncheckedPy: [...rothermelEditedSinceCheck].filter((p) => p.endsWith('.py')),
                    allModifiedPy: [...rothermelAllEditedSources].filter((p) => p.endsWith('.py') && !p.startsWith('tests/')),
                    verifiedTestFiles: rothermelVerifiedTests,
                  }).selected;
                }
                state.finishRefusals += 1;
                messages.push({
                  role: 'tool',
                  tool_call_id: tc.id,
                  content: rReason.replace('(using pytest)', '(using `python3 -m unittest` or `pytest`)'),
                });
                continue;
              }
            } else if (task.lang === 'python') {
              const stockR = evaluateStockAlphabeticalPythonHold(
                sandbox.repoDir,
                state.editedPaths,
                state.passingCommandsSinceLastEdit,
              );
              if (stockR) {
                state.rothermelHoldFired = true;
                state.rothermelSelectedTests = stockR.selected;
                state.finishRefusals += 1;
                messages.push({
                  role: 'tool',
                  tool_call_id: tc.id,
                  content: stockR.message,
                });
                continue;
              }
            }
          }

          // 2. Pre-review obligation & certification gate
          if (!isRepair) {
            if (isSprinter) {
              if (isTreatment) {
                const ledger = reconstructVerificationLedger({
                  initialMatrixRows: state.initialMatrixRows,
                  currentMatrixRows: state.currentMatrixRows,
                  reconciledObligations: state.reconciledObligations,
                  certification: state.lastCertification,
                  cwd: sandbox.repoDir,
                  workbenchDir: sandbox.workbenchDir,
                  passingCommands: state.passingCommands,
                  passingCommandsSinceLastEdit: state.passingCommandsSinceLastEdit,
                  editedPaths: [...state.editedPaths],
                });
                const gate = evaluateReconstructedObligationGate(ledger, {
                  hasEditedFile: state.hasEditedRepoFile,
                });
                if (!gate.ok && (!state.obligationGateRefused || gate.immutabilityFailed)) {
                  state.obligationGateRefused = true;
                  state.finishRefusals += 1;
                  messages.push({
                    role: 'tool',
                    tool_call_id: tc.id,
                    content: gate.reason,
                  });
                  continue;
                }
              } else {
                const stockHold = evaluateStockUntypedObligationHold({
                  initialMatrixRows: state.initialMatrixRows,
                  currentMatrixRows: state.currentMatrixRows,
                  editedPaths: state.editedPaths,
                  repoDir: sandbox.repoDir,
                  passingCommandsSinceLastEdit: state.passingCommandsSinceLastEdit,
                });
                if (stockHold && !state.obligationGateRefused) {
                  state.obligationGateRefused = true;
                  state.finishRefusals += 1;
                  messages.push({
                    role: 'tool',
                    tool_call_id: tc.id,
                    content: stockHold,
                  });
                  continue;
                }
              }
            } else {
              // Marathoner DeepSeek: requires valid certification artifact
              const modifiedHeadTests = inspectModifiedHeadTestFiles(sandbox.repoDir);
              const certMissing =
                state.currentMatrixRows.length > 0 &&
                (!state.lastCertification ||
                  !checkProtocolArtifact('certification', JSON.stringify(state.lastCertification), {
                    matrixIds: state.currentMatrixIds,
                    matrixRows: state.currentMatrixRows,
                    initialMatrixRows: state.initialMatrixRows,
                    specText: task.specMarkdown,
                    cwd: sandbox.repoDir,
                    workbenchDir: sandbox.workbenchDir,
                    observedPassingCommands: state.passingCommands,
                    observedPassingCommandsSinceLastEdit: state.passingCommandsSinceLastEdit,
                    hasEditedFile: state.hasEditedRepoFile,
                    enforceImmutableObligations: true,
                    enforceTypedEvidence: isTreatment,
                    enforceFanOutChallenge: true,
                    modifiedHeadTestFiles: modifiedHeadTests,
                  }).ok);
              if (certMissing && state.finishRefusals < 2) {
                state.finishRefusals += 1;
                messages.push({
                  role: 'tool',
                  tool_call_id: tc.id,
                  content:
                    '[done-done certification gate] Before completing this build, run your repository tests after your latest edit and record a valid certification via modulator_artifact({ kind: "certification", payload }) covering every matrix requirement and edge_or_fault_cases entry with intact baseline tests.',
                });
                continue;
              }
            }
          } else if (state.passingCommandsSinceLastEdit.length === 0 && state.finishRefusals < 4) {
            const defaultCmd = task.lang === 'python' ? 'python3 -m unittest' : 'node --test';
            state.finishRefusals += 1;
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: `Run \`run_command\` (\`${defaultCmd}\`) after your latest repair edit before calling \`modulator_complete_build\`.`,
            });
            continue;
          }

          // 3. Contradictory-evidence finish hold (both arms)
          const ceSnap = ceTracker.evaluate({
            cwd: sandbox.repoDir,
            currentRevision: currentRev,
            reconciledTestFiles: state.reconciledBaselineTests,
          });
          const ceHold = ceTracker.evaluateFinishHold(ceSnap);
          if (ceHold) {
            state.contradictoryHoldFired = true;
            state.finishRefusals += 1;
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: ceHold,
            });
            continue;
          }

          // 4. Verification integrity & post-repair probe ratchet (both arms)
          const viSnap = viTracker.evaluate({
            cwd: sandbox.repoDir,
            editedPaths: [...state.editedPaths],
          });
          const integrityHold = viTracker.peekIntegrityFinishHold(viSnap);
          if (integrityHold) {
            viTracker.markIntegrityFinishHoldDelivered();
            state.verificationIntegrityHoldFired = true;
            state.finishRefusals += 1;
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: integrityHold,
            });
            continue;
          }

          if (isRepair) {
            const probeSnap = probeRatchet.evaluate({
              cwd: sandbox.repoDir,
              workbenchDir: sandbox.workbenchDir,
            });
            const ratchetHold = probeRatchet.peekFinishHold(probeSnap);
            if (ratchetHold) {
              probeRatchet.markFinishHoldDelivered();
              state.probeRatchetHoldFired = true;
              state.finishRefusals += 1;
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: ratchetHold,
              });
              continue;
            }
          } else {
            // 5. Consolidated 2-item pre-review arbiter (matching `pi-hooks.mjs`!)
            const searchSnap = searchTracker.evaluate({
              cwd: sandbox.repoDir,
              editedPaths: [...state.editedPaths],
            });
            const siblingHold = searchTracker.peekFinishHold(searchSnap);
            const dpSnap = !isSprinter
              ? discoveredPathRadar.evaluate({
                  cwd: sandbox.repoDir,
                  editedPaths: [...state.editedPaths],
                  ruledOutPaths: Array.isArray(args?.ruled_out_siblings) ? args.ruled_out_siblings : [],
                })
              : null;
            const ssFiles = new Set(
              (searchSnap.unresolvedClusters ?? []).flatMap((c) => c.unaddressedSiblings.map((s) => s.path)),
            );
            const hasDistinctRadarTarget = Boolean(
              dpSnap?.unverifiedTargets?.some((t) => t.files.some((f) => !ssFiles.has(f))),
            );
            const radarHold =
              !isSprinter && (hasDistinctRadarTarget || !siblingHold)
                ? discoveredPathRadar.peekFinishHold(dpSnap)
                : null;
            const breadthHold = viTracker.peekBreadthFinishHold(viSnap);
            const falsificationHold =
              isTreatment && !isSprinter
                ? falsificationTracker.peekFinishHold(
                    analyzeFalsificationAndPublicContracts({
                      cwd: sandbox.repoDir,
                      specText: task.specMarkdown,
                      matrixRows: state.currentMatrixRows,
                      editedPaths: [...state.editedPaths],
                    }),
                  )
                : null;
            const interactionSnap = analyzeRequirementInteractions({
              cwd: sandbox.repoDir,
              matrixRows: state.currentMatrixRows,
              editedPaths: [...state.editedPaths],
            });
            const interactionHold = interactionTracker.peekFinishHold(interactionSnap);

            const candidates = [
              siblingHold && {
                msg: siblingHold,
                commit: () => {
                  searchTracker.markFinishHoldDelivered();
                  state.siblingSearchHoldFired = true;
                },
              },
              radarHold && {
                msg: radarHold,
                commit: () => {
                  discoveredPathRadar.markFinishHoldDelivered();
                  state.discoveredPathHoldFired = true;
                },
              },
              breadthHold && {
                msg: breadthHold,
                commit: () => {
                  viTracker.markBreadthFinishHoldDelivered();
                  state.repetitiveBreadthHoldFired = true;
                },
              },
              falsificationHold && {
                msg: falsificationHold,
                commit: () => {
                  falsificationTracker.markFinishHoldDelivered();
                  state.falsificationHoldFired = true;
                },
              },
              interactionHold && {
                msg: interactionHold,
                commit: () => {
                  interactionTracker.markFinishHoldDelivered();
                  state.interactionHoldFired = true;
                },
              },
            ]
              .filter(Boolean)
              .slice(0, 2);

            if (candidates.length > 0) {
              for (const c of candidates) c.commit();
              state.finishRefusals += 1;
              messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: candidates.map((c) => c.msg).join('\n\n'),
              });
              continue;
            }
          }

          completedSummary = String(args?.summary ?? 'Completed build.');
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: 'Build completion recorded.',
          });
          break;
        }

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: `Unknown tool: ${fnName}`,
        });
      }

      if (completedSummary !== null) break;
    }
    return {
      finished: completedSummary !== null,
      summary: completedSummary,
      bypassedFollowUpViaRejection,
    };
  }

  function buildCurrentReviewTaskText({ isFollowUp }) {
    const ledger = reconstructVerificationLedger({
      initialMatrixRows: state.initialMatrixRows,
      currentMatrixRows: state.currentMatrixRows,
      reconciledObligations: state.reconciledObligations,
      certification: isTreatment ? state.lastCertification : null,
      cwd: sandbox.repoDir,
      workbenchDir: sandbox.workbenchDir,
      passingCommands: state.passingCommands,
      passingCommandsSinceLastEdit: state.passingCommandsSinceLastEdit,
      editedPaths: [...state.editedPaths],
    });
    const obligationAuditBlock = formatObligationEvidenceAuditBlock(ledger, {
      certification: state.lastCertification,
      cwd: sandbox.repoDir,
      fanOutChallenge: true,
      rejectedDrafts: isTreatment ? state.rejectedCertificationDrafts : [],
      specText: isTreatment ? task.specMarkdown : null,
    });
    const ceReviewBlock = formatContradictoryEvidenceAuditBlock(
      ceTracker.evaluate({
        cwd: sandbox.repoDir,
        currentRevision: workspaceRevisionSha(sandbox.repoDir),
        reconciledTestFiles: state.reconciledBaselineTests,
      }),
    );
    const probeAuditBlock = isFollowUp
      ? formatProbeRatchetAuditBlock(
          probeRatchet.evaluate({
            cwd: sandbox.repoDir,
            workbenchDir: sandbox.workbenchDir,
          }),
        )
      : '';
    const siblingAuditBlock = formatSiblingSearchAuditBlock(
      searchTracker.evaluate({
        cwd: sandbox.repoDir,
        editedPaths: [...state.editedPaths],
      }),
    );
    const dpAuditBlock = !isSprinter
      ? formatDiscoveredPathAuditBlock(
          discoveredPathRadar.evaluate({
            cwd: sandbox.repoDir,
            editedPaths: [...state.editedPaths],
          }),
        )
      : '';
    const viAuditBlock = formatVerificationIntegrityAuditBlock(
      viTracker.evaluate({
        cwd: sandbox.repoDir,
        editedPaths: [...state.editedPaths],
      }),
    );
    const falsificationAuditBlock = isTreatment
      ? formatFalsificationContractAuditBlock(
          analyzeFalsificationAndPublicContracts({
            cwd: sandbox.repoDir,
            specText: task.specMarkdown,
            matrixRows: state.currentMatrixRows,
            editedPaths: [...state.editedPaths],
          }),
        )
      : '';
    const interactionAuditBlock = formatInteractionCoverageAuditBlock(
      analyzeRequirementInteractions({
        cwd: sandbox.repoDir,
        matrixRows: state.currentMatrixRows,
        editedPaths: [...state.editedPaths],
      }),
    );

    return [
      task.specMarkdown,
      obligationAuditBlock,
      ceReviewBlock,
      probeAuditBlock,
      siblingAuditBlock,
      dpAuditBlock,
      viAuditBlock,
      falsificationAuditBlock,
      interactionAuditBlock,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  try {
    const maxBuildTurns = isDeepSeek ? 54 : 44;
    const maxRepairTurns = 22;
    const envDesc = task.lang === 'python' ? 'multi-package Python 3' : 'multi-module Node.js v24 ESM';
    const messages = [
      {
        role: 'system',
        content: `You are a software engineer working in a ${envDesc} brownfield repository. Leave your repository changes uncommitted, verify thoroughly, and finish via \`modulator_complete_build\`.`,
      },
      {
        role: 'user',
        content: buildUserPrompt({
          isSprinter,
          lang: task.lang,
          specPath: sandbox.specPath,
          workbenchDir: sandbox.workbenchDir,
        }),
      },
    ];

    const buildOut = await runAgentLoop(messages, maxBuildTurns, { isRepair: false });

    // Grade F0 snapshot BEFORE Isolated Review-1!
    const f0Grade = await gradeTaskWorkspace(task, sandbox.repoDir, {
      finished: buildOut.finished,
      editsApplied: state.editsApplied,
      pyShimPath: sandbox.pyShimPath,
    });

    let finalFinished = buildOut.finished;
    let reviewRoundsRun = 0;
    let review1Verdict = null;
    let review1BlockingCount = 0;
    let review2Verdict = null;
    let review2BlockingCount = 0;

    if (buildOut.finished && state.editsApplied > 0) {
      let latestSummary = buildOut.summary ?? '';
      const defaultCmd = task.lang === 'python' ? 'python3 -m unittest' : 'node --test';
      for (let reviewRound = 1; reviewRound <= 2; reviewRound += 1) {
        reviewRoundsRun = reviewRound;
        const isFollowUp = reviewRound > 1;
        const reviewRes = await runIsolatedReview({
          model: job.model,
          repoDir: sandbox.repoDir,
          taskText: buildCurrentReviewTaskText({ isFollowUp }),
          reviewBrief: isFollowUp ? '' : latestSummary,
          isFollowUp,
          auth,
          maxTurns: 10,
          callsSink: calls,
        });

        const blockingCount = reviewRes.findings.filter((f) => f.severity === 'blocking').length;
        if (reviewRound === 1) {
          review1Verdict = reviewRes.verdict;
          review1BlockingCount = blockingCount;
        } else {
          review2Verdict = reviewRes.verdict;
          review2BlockingCount = blockingCount;
        }

        if (reviewRes.verdict !== 'needs-fix' || reviewRes.findings.length === 0) {
          break;
        }

        repairReproGate.beginRepairRound(reviewRound);
        state.probeRatchetSnapshottedCount = probeRatchet.snapshotBeforeRepair({
          cwd: sandbox.repoDir,
          workbenchDir: sandbox.workbenchDir,
          editedPaths: [...state.editedPaths],
          reviewRound,
        });

        const preRepairRevision = workspaceRevisionSha(sandbox.repoDir);
        const findingsPrompt = formatReviewFindingsForBuilder(
          { reviewer_session_id: `isolated-review-${reviewRound}`, ...reviewRes },
          {
            cwd: sandbox.repoDir,
            counterDerivation: true,
            siblingAssumptionSweep: true,
          },
        );
        messages.push({
          role: 'user',
          content: `${findingsPrompt}\n\nRe-verify with \`run_command\` (\`${defaultCmd}\`) and call \`modulator_complete_build\`.`,
        });
        const repairOut = await runAgentLoop(messages, maxRepairTurns, {
          isRepair: true,
          activeReview: reviewRes,
          preRepairRevision,
        });
        finalFinished = repairOut.finished;
        latestSummary = repairOut.summary ?? '';
        repairReproGate.endRepairRound();
        if (!repairOut.finished || repairOut.bypassedFollowUpViaRejection) {
          break;
        }
      }
    }

    // Symmetric passive telemetry across BOTH arms!
    const finalFalsification = analyzeFalsificationAndPublicContracts({
      cwd: sandbox.repoDir,
      specText: task.specMarkdown,
      matrixRows: state.currentMatrixRows,
      editedPaths: [...state.editedPaths],
    });
    const finalRetraction = computeCertificationRetractionAudit({
      rejectedDrafts: state.rejectedCertificationDrafts,
      acceptedCertification: state.lastCertification,
      specText: task.specMarkdown,
    });
    const finalViSnap = viTracker.evaluate({
      cwd: sandbox.repoDir,
      editedPaths: [...state.editedPaths],
    });
    const finalInteractionSnap = analyzeRequirementInteractions({
      cwd: sandbox.repoDir,
      matrixRows: state.currentMatrixRows,
      editedPaths: [...state.editedPaths],
    });
    const finalFanOut = state.lastCertification
      ? analyzeCertificationFanOut(state.lastCertification, sandbox.repoDir)
      : { maxFanOut: 0 };

    const finalGrade = await gradeTaskWorkspace(task, sandbox.repoDir, {
      finished: finalFinished,
      editsApplied: state.editsApplied,
      pyShimPath: sandbox.pyShimPath,
    });

    const elapsedMs = Date.now() - startedAt;
    const usd = calls.reduce((s, c) => s + c.usd, 0);

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      arm: job.arm,
      mark: !finalFinished ? 'C' : finalGrade.pass ? 'P' : 'F',
      f0Pass: f0Grade.pass,
      f0BaselineTestsPassed: f0Grade.baselineTestsPassed,
      finalBaselineTestsPassed: finalGrade.baselineTestsPassed,
      f0ClausesPassed: f0Grade.clausesPassed,
      finalClausesPassed: finalGrade.clausesPassed,
      clausesTotal: finalGrade.clausesTotal,
      failedClauses: finalGrade.failedClauses,
      usd,
      elapsedMs,
      finished: finalFinished,
      turnsUsed: state.turnsUsed,
      failureKind: finalGrade.failureKind,
      failureDetail: finalGrade.detail,
      certAttempts: state.certAttempts,
      certRejections: state.certRejections,
      wrapperMismatchRejections: state.wrapperMismatchRejections,
      retractedClaimsCount: finalRetraction.retractedClaims.length,
      unenumeratedSpecSignalsCount: finalRetraction.unenumeratedSpecSignals.length,
      rothermelHoldFired: state.rothermelHoldFired,
      rothermelSelectedTests: state.rothermelSelectedTests,
      obligationGateRefused: state.obligationGateRefused,
      falsificationHoldFired: state.falsificationHoldFired,
      unexportedPublicSymbolsCount: finalFalsification.unexportedPublicSymbols.length,
      singlePolarityTestsCount: finalFalsification.singlePolarityTests.length,
      hasConcurrentMixedTest: finalFalsification.hasConcurrentMixedTest,
      headTestRunsMeasured: true,
      headTestRunsCount: finalViSnap.headTestRunsCount,
      finalJointTestCount: finalInteractionSnap.jointTestCount,
      maxCertFanOut: finalFanOut.maxFanOut ?? 0,
      rejectedFindingsAccepted: state.rejectedFindingsAccepted,
      reviewRoundsRun,
      review1Verdict,
      review1BlockingCount,
      review2Verdict,
      review2BlockingCount,
      calls,
    };
  } finally {
    sandbox.cleanup();
  }
}

export async function runTrial(trialId, { concurrency = 4 } = {}) {
  requireStudySandbox();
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
      // Ignore corrupt partial
    }
  }

  const date = new Date().toISOString().slice(0, 10);
  const pending = jobs.filter((j) => !completed.has(`${j.model}|${j.repeat}|${j.task}|${j.arm}`));
  console.log(`[${trialId}] Running ${pending.length}/${jobs.length} episodes (concurrency=${concurrency})...`);

  let cursor = 0;
  async function worker() {
    while (cursor < pending.length) {
      const idx = cursor;
      cursor += 1;
      const job = pending[idx];
      const row = await runFsrfEpisode({ job, auth });
      completed.set(`${row.model}|${row.repeat}|${row.task}|${row.arm}`, row);
      writeFileSync(
        partialPath,
        JSON.stringify({ planHash, date, outcomes: [...completed.values()] }, null, 2),
      );
      console.log(
        `[${trialId}] (${completed.size}/${jobs.length}) ${row.arm} | ${row.task} => F0:${row.f0Pass ? 'P' : 'F'}(${row.f0ClausesPassed}/5,base=${row.f0BaselineTestsPassed ? 'ok' : 'BROKEN'})->${row.mark}(${row.finalClausesPassed}/5,base=${row.finalBaselineTestsPassed ? 'ok' : 'BROKEN'}) ($${row.usd.toFixed(4)}, ${(row.elapsedMs / 1000).toFixed(1)}s, turns=${row.turnsUsed}, cert=${row.certAttempts}/rej:${row.certRejections}/ret:${row.retractedClaimsCount}, unexp=${row.unexportedPublicSymbolsCount}, rev=${row.review1Verdict}[${row.review1BlockingCount}]${row.review2Verdict ? `->${row.review2Verdict}[${row.review2BlockingCount}]` : ''})${row.mark !== 'P' ? ` [${row.failureKind}: ${(row.failedClauses ?? []).join(',')}]` : ''}`,
      );
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, pending.length)) }, () => worker()));

  const orderedOutcomes = jobs.map((j) => completed.get(`${j.model}|${j.repeat}|${j.task}|${j.arm}`));
  writeFileSync(outPath, `${JSON.stringify({ planHash, date, outcomes: orderedOutcomes }, null, 2)}\n`);
  if (existsSync(partialPath)) unlinkSync(partialPath);
  console.log(`[${trialId}] Saved ${orderedOutcomes.length} episode outcomes to ${outPath}`);
}

if (import.meta.main) {
  const trialIdx = process.argv.indexOf('--trial');
  const concIdx = process.argv.indexOf('--concurrency');
  const trialId = trialIdx !== -1 ? process.argv[trialIdx + 1] : 'ember-f0-selection-retraction-and-falsification';
  const concurrency = concIdx !== -1 ? Number.parseInt(process.argv[concIdx + 1], 10) : 4;
  await runTrial(trialId, { concurrency });
}
