import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { assignments } from '../../trials/paired.mjs';
import { gradeWorkspace, initGitRepo, materializeRepo } from './evaluator.mjs';
import { ARM_CONFIGS, buildDiffAndInventoryMirror, buildWorkbenchManifest } from './interventions.mjs';
import { TASK_BY_ID } from './tasks.mjs';

const execFileAsync = promisify(execFile);

// Trials 1 and 2 used 20 turns. Only the compaction arms had 24.
export function turnLimit(arm) {
  return ARM_CONFIGS[arm].compactAtTurn ? 24 : 20;
}
const SHELL_TIMEOUT_MS = 30_000;
const API_TIMEOUT_MS = 180_000;
const MAX_OUTPUT_CHARS = 16_000;
const TOOLCHAIN_PATH = [
  `${process.env.HOME ?? ''}/.cargo/bin`,
  '/opt/homebrew/bin',
  '/usr/local/bin',
  process.env.PATH ?? '/usr/bin:/bin',
].filter(Boolean).join(':');

// Official DeepSeek peak pricing ($/1M tokens) from docs/current-pinned-providers.md
const DS_MISS_PER_M = 0.30;
const DS_HIT_PER_M = 0.006;
const DS_OUT_PER_M = 1.20;

function loadAuth() {
  const authPath = join(process.env.HOME ?? '', '.pi/agent/auth.json');
  const auth = JSON.parse(readFileSync(authPath, 'utf8'));
  return {
    openrouterKey: auth.openrouter?.key ?? process.env.OPENROUTER_API_KEY,
    deepseekKey: auth.deepseek?.key ?? process.env.DEEPSEEK_API_KEY,
  };
}

function makeTools(enableWorkbench) {
  const wbNote = enableWorkbench ? ' (or inside $WORKBENCH)' : '';
  return [
    {
      type: 'function',
      function: {
        name: 'list_files',
        description: `List files in the workspace directory${wbNote}.`,
        parameters: {
          type: 'object',
          properties: { path: { type: 'string', description: 'Optional relative or absolute directory path (default ".")' } },
          additionalProperties: false,
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: `Read a text file from the workspace${wbNote}.`,
        parameters: {
          type: 'object',
          required: ['path'],
          properties: {
            path: { type: 'string' },
            offset: { type: 'integer', description: '1-based start line' },
            limit: { type: 'integer', description: 'Max lines to read' },
          },
          additionalProperties: false,
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'grep_files',
        description: 'Search text across workspace files using a regex or literal string.',
        parameters: {
          type: 'object',
          required: ['pattern'],
          properties: {
            pattern: { type: 'string' },
            path: { type: 'string', description: 'Optional subdirectory relative to workspace' },
          },
          additionalProperties: false,
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'edit_file',
        description: `Replace an exact unique string in a file${wbNote}.`,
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
        description: `Create or overwrite a file${wbNote}. Automatically creates parent directories.`,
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
        name: 'run_shell',
        description: 'Run a bash command in the workspace root (e.g. `node --test`, `git diff`, or running a verification script). Returns exit code and stdout/stderr.',
        parameters: {
          type: 'object',
          required: ['command'],
          properties: { command: { type: 'string' } },
          additionalProperties: false,
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'finish',
        description: 'Call when all requirements are implemented and verified.',
        parameters: {
          type: 'object',
          required: ['summary'],
          properties: { summary: { type: 'string' } },
          additionalProperties: false,
        },
      },
    },
  ];
}

function confinePath(rawPath, workspaceDir, workbenchDir, { allowDefaultDot = false } = {}) {
  if (rawPath === undefined || rawPath === null || String(rawPath).trim() === '') {
    if (!allowDefaultDot) return null;
    rawPath = '.';
  }
  const expanded = String(rawPath).replace(/^\$WORKBENCH(?=\/|$)/, workbenchDir ?? '');
  const resolved = isAbsolute(expanded) ? resolve(expanded) : resolve(workspaceDir, expanded);
  const wsRoot = resolve(workspaceDir);
  if (resolved === wsRoot || resolved.startsWith(wsRoot + sep)) {
    return { abs: resolved, inWorkbench: false, rel: relative(wsRoot, resolved).split(sep).join('/') };
  }
  if (workbenchDir) {
    const wbRoot = resolve(workbenchDir);
    if (resolved === wbRoot || resolved.startsWith(wbRoot + sep)) {
      return { abs: resolved, inWorkbench: true, rel: relative(wbRoot, resolved).split(sep).join('/') };
    }
  }
  return null;
}

function truncateText(text, max = MAX_OUTPUT_CHARS) {
  const s = String(text ?? '');
  if (s.length <= max) return s;
  const half = Math.floor((max - 80) / 2);
  return `${s.slice(0, half)}\n... [truncated ${s.length - max} chars] ...\n${s.slice(-half)}`;
}

async function callModel({ model, messages, tools, auth, effort = 'high' }) {
  const isDeepSeek = model === 'deepseek/deepseek-flash';
  const isHy = model === 'tencent/hy4.1-flash';
  const url = isDeepSeek
    ? 'https://api.deepseek.com/chat/completions'
    : 'https://openrouter.ai/api/v1/chat/completions';
  const key = isDeepSeek ? auth.deepseekKey : auth.openrouterKey;
  if (!key) throw new Error(`Missing API key for ${model}`);

  const orPin = isHy ? 'tencent/fp8' : 'meta';
  const expectedOrProvider = isHy ? 'Tencent' : 'Meta';

  const body = isDeepSeek
    ? {
        model: 'deepseek-flash',
        reasoning_effort: effort,
        temperature: 0.2,
        max_tokens: 32768,
        messages,
        ...(tools?.length ? { tools } : {}),
      }
    : {
        model,
        provider: { only: [orPin], allow_fallbacks: false },
        reasoning: { effort },
        temperature: 0.2,
        max_tokens: 32768,
        messages,
        ...(tools?.length ? { tools } : {}),
      };

  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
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
      try { data = JSON.parse(text); } catch { data = null; }
      if (!data || !data.choices?.[0]?.message) {
        lastErr = new Error(`Empty/null API payload: ${text.slice(0, 300)}`);
        if (attempt < 4) {
          await new Promise((r) => setTimeout(r, 2000 * attempt * attempt));
          continue;
        }
        throw lastErr;
      }
      if (!isDeepSeek && data.provider !== expectedOrProvider) {
        throw new Error(`Provider route mismatch: expected ${expectedOrProvider}, got ${data.provider}`);
      }
      const choice = data.choices[0];
      const usage = data.usage ?? {};
      let usd = 0;
      let cached = 0;
      if (isDeepSeek) {
        const hit = usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0;
        const miss = usage.prompt_cache_miss_tokens ?? Math.max(0, (usage.prompt_tokens ?? 0) - hit);
        const out = usage.completion_tokens ?? 0;
        cached = hit;
        usd = (miss * DS_MISS_PER_M + hit * DS_HIT_PER_M + out * DS_OUT_PER_M) / 1e6;
      } else {
        cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
        usd = typeof usage.cost === 'number'
          ? usage.cost
          : (((usage.prompt_tokens ?? 0) - cached) * 0.07 + cached * 0.002 + (usage.completion_tokens ?? 0) * 0.35) / 1e6;
      }
      return {
        message: choice.message,
        finishReason: choice.finish_reason,
        callMeta: {
          pin: isDeepSeek ? 'deepseek/official' : orPin,
          provider: isDeepSeek ? 'DeepSeek' : data.provider,
          returnedModel: data.model ?? model,
          input: usage.prompt_tokens ?? 0,
          cached,
          output: usage.completion_tokens ?? 0,
          reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? 0,
          usd,
        },
      };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < 4 && (err.name === 'AbortError' || /fetch failed|ECONNRESET|ETIMEDOUT|socket/i.test(String(err)))) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

const RE_TEST_CMD = /\b(?:node\s+--test|npm\s+test|npm\s+run\s+test|python3?\s+-m\s+unittest|pytest|go\s+test|cargo\s+test)\b/;
const RE_DIFF_CMD = /\bgit\s+(?:diff|status)\b/;

function isProdSource(rel) {
  if (/(?:^|\/)tests?\/|_test\.go$|test_[^/]+\.py$/i.test(rel)) return false;
  return /\.(?:mjs|js|cjs|ts|tsx|py|go|rs)$/.test(rel);
}

function runtimeDescriptor(task) {
  switch (task.language) {
    case 'python':
      return { env: 'Python 3', testHint: '`python3 -m unittest discover -s tests`' };
    case 'go':
      return { env: 'Go', testHint: '`go test -race ./...`' };
    case 'rust':
      return { env: 'Rust (Cargo, offline, zero external crates)', testHint: '`cargo test`' };
    default:
      return { env: 'Node.js v24 ESM', testHint: '`node --test`' };
  }
}

async function runEpisode({ job, auth, effort = 'high' }) {
  const task = TASK_BY_ID.get(job.task);
  if (!task) throw new Error(`Unknown task: ${job.task}`);
  const armCfg = ARM_CONFIGS[job.arm];
  if (!armCfg) throw new Error(`Unknown arm: ${job.arm}`);

  const maxTurns = turnLimit(job.arm);
  const root = mkdtempSync(join(tmpdir(), `opus-ep-${job.task}-`));
  const workspaceDir = join(root, 'repo');
  const workbenchDir = armCfg.enableWorkbench ? join(root, 'workbench') : null;
  mkdirSync(workspaceDir, { recursive: true });
  if (workbenchDir) mkdirSync(workbenchDir, { recursive: true });

  const startedAt = Date.now();
  const state = {
    milestoneFired: false,
    finishHoldFired: false,
    compacted: false,
    prodEdits: 0,
    testRuns: 0,
    greenTestRuns: 0,
    diffInspections: 0,
    workbenchRuns: 0,
    workbenchRunsPostCompact: 0,
    workbenchProbeFailures: 0,
    editsAfterWorkbenchFailure: 0,
    sawWorkbenchFailure: false,
  };

  const calls = [];
  let totalUsd = 0;
  let totalIn = 0;
  let totalCached = 0;
  let totalOut = 0;
  let totalReasoning = 0;
  let finished = false;
  let turnsUsed = 0;
  let invalid = false;
  let cutoff = false;

  try {
    materializeRepo(task, workspaceDir);
    await initGitRepo(workspaceDir);

    const extraSystem = armCfg.systemAppend({ workbenchDir, workspaceDir, task });
    const rt = runtimeDescriptor(task);
    const systemPrompt = [
      `You are an expert software engineer working in a real ${rt.env} git repository.`,
      `Use the provided tools to explore the repository, implement all requirements cleanly, verify your work with ${rt.testHint}, and call \`finish\` when ready.`,
      'Do not modify protected baseline test files.',
      extraSystem,
    ].filter(Boolean).join('\n\n');

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: task.prompt },
    ];
    const tools = makeTools(armCfg.enableWorkbench);

    for (let turn = 1; turn <= maxTurns; turn++) {
      turnsUsed = turn;
      const resp = await callModel({ model: job.model, messages, tools, auth, effort });
      calls.push(resp.callMeta);
      totalUsd += resp.callMeta.usd;
      totalIn += resp.callMeta.input;
      totalCached += resp.callMeta.cached;
      totalOut += resp.callMeta.output;
      totalReasoning += resp.callMeta.reasoningTokens;

      if (resp.finishReason === 'length' && !resp.message.tool_calls?.length) {
        cutoff = true;
        break;
      }

      const assistantMsg = { role: 'assistant', content: resp.message.content ?? null };
      if (resp.message.reasoning_content !== undefined) {
        assistantMsg.reasoning_content = resp.message.reasoning_content;
      }
      if (resp.message.tool_calls?.length) {
        assistantMsg.tool_calls = resp.message.tool_calls;
      }
      messages.push(assistantMsg);

      const toolCalls = resp.message.tool_calls ?? [];
      if (toolCalls.length === 0) {
        // Model replied with plain text without calling finish; prompt once or treat as finished if already tested
        if (state.greenTestRuns > 0 && state.prodEdits > 0) {
          const hold = armCfg.onFinishAttempt({ state, cwd: workspaceDir, workbenchDir, turn, maxTurns });
          if (hold) {
            messages.push({ role: 'user', content: hold });
            continue;
          }
          finished = true;
          break;
        }
        messages.push({ role: 'user', content: 'Continue using tools to implement and verify the task, then call `finish` when done.' });
        continue;
      }

      let finishedThisTurn = false;
      for (const tc of toolCalls) {
        const name = tc.function?.name;
        let args = {};
        try {
          args = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch (err) {
          messages.push({ role: 'tool', tool_call_id: tc.id, content: `Error parsing JSON arguments: ${err.message}` });
          continue;
        }

        let resultText = '';
        if (name === 'list_files') {
          const target = confinePath(args.path, workspaceDir, workbenchDir, { allowDefaultDot: true });
          if (!target) {
            resultText = `Error: path outside allowed directory`;
          } else {
            const out = [];
            function walk(dir) {
              for (const e of readdirSync(dir, { withFileTypes: true })) {
                if (e.name === '.git' || e.name === 'node_modules') continue;
                const full = join(dir, e.name);
                if (e.isDirectory()) walk(full);
                else out.push(relative(target.abs, full).split(sep).join('/'));
              }
            }
            try {
              walk(target.abs);
              out.sort();
              resultText = out.join('\n') || '(empty)';
            } catch (err) {
              resultText = `Error: ${err.message}`;
            }
          }
        } else if (name === 'read_file') {
          const target = confinePath(args.path, workspaceDir, workbenchDir);
          if (!target || !existsSync(target.abs) || statSync(target.abs).isDirectory()) {
            resultText = `Error: file not found or outside workspace: ${args.path}`;
          } else {
            const lines = readFileSync(target.abs, 'utf8').split('\n');
            const start = Math.max(1, Number(args.offset ?? 1)) - 1;
            const end = args.limit ? start + Number(args.limit) : lines.length;
            resultText = truncateText(lines.slice(start, end).map((l, i) => `${start + i + 1}: ${l}`).join('\n'));
          }
        } else if (name === 'grep_files') {
          const base = confinePath(args.path, workspaceDir, workbenchDir, { allowDefaultDot: true });
          if (!base) {
            resultText = 'Error: path outside workspace';
          } else {
            try {
              const re = new RegExp(args.pattern, 'g');
              const hits = [];
              function walk(dir) {
                for (const e of readdirSync(dir, { withFileTypes: true })) {
                  if (e.name === '.git' || e.name === 'node_modules') continue;
                  const full = join(dir, e.name);
                  if (e.isDirectory()) walk(full);
                  else {
                    const txt = readFileSync(full, 'utf8');
                    const lines = txt.split('\n');
                    for (let i = 0; i < lines.length; i++) {
                      if (re.test(lines[i])) {
                        hits.push(`${relative(workspaceDir, full)}:${i + 1}: ${lines[i].slice(0, 140)}`);
                        if (hits.length >= 80) return;
                      }
                      re.lastIndex = 0;
                    }
                  }
                }
              }
              walk(base.abs);
              resultText = hits.join('\n') || '(no matches)';
            } catch (err) {
              resultText = `Error: ${err.message}`;
            }
          }
        } else if (name === 'edit_file') {
          const target = confinePath(args.path, workspaceDir, workbenchDir);
          if (!target || !existsSync(target.abs) || statSync(target.abs).isDirectory()) {
            resultText = `Error: file not found, is a directory, or outside workspace: ${args.path}`;
          } else if (!target.inWorkbench && (task.protectedFiles ?? []).includes(target.rel)) {
            resultText = `Error: ${target.rel} is a protected baseline test file and cannot be modified.`;
          } else {
            try {
              const cur = readFileSync(target.abs, 'utf8');
              const idx = cur.indexOf(args.oldText);
              if (idx === -1) {
                resultText = `Error: oldText not found in ${args.path}`;
              } else if (cur.indexOf(args.oldText, idx + 1) !== -1) {
                resultText = `Error: oldText matched multiple times in ${args.path}`;
              } else {
                const next = cur.slice(0, idx) + args.newText + cur.slice(idx + args.oldText.length);
                writeFileSync(target.abs, next, 'utf8');
                if (!target.inWorkbench && isProdSource(target.rel)) {
                  state.prodEdits++;
                  if (state.sawWorkbenchFailure) state.editsAfterWorkbenchFailure++;
                }
                resultText = `Successfully edited ${args.path}`;
              }
            } catch (err) {
              resultText = `Error editing ${args.path}: ${err.message}`;
            }
          }
        } else if (name === 'write_file') {
          const target = confinePath(args.path, workspaceDir, workbenchDir);
          if (!target || (existsSync(target.abs) && statSync(target.abs).isDirectory())) {
            resultText = `Error: invalid path, directory, or outside allowed directory: ${args.path}`;
          } else if (!target.inWorkbench && (task.protectedFiles ?? []).includes(target.rel)) {
            resultText = `Error: ${target.rel} is a protected baseline test file and cannot be modified.`;
          } else {
            try {
              mkdirSync(dirname(target.abs), { recursive: true });
              writeFileSync(target.abs, String(args.content ?? ''), 'utf8');
              if (!target.inWorkbench && isProdSource(target.rel)) {
                state.prodEdits++;
                if (state.sawWorkbenchFailure) state.editsAfterWorkbenchFailure++;
              }
              resultText = `Successfully wrote ${args.path}`;
            } catch (err) {
              resultText = `Error writing ${args.path}: ${err.message}`;
            }
          }
        } else if (name === 'run_shell') {
          const cmd = String(args.command ?? '');
          if (RE_DIFF_CMD.test(cmd)) state.diffInspections++;
          const isTestCmd = RE_TEST_CMD.test(cmd);
          const usesWorkbench = Boolean(
            workbenchDir && (cmd.includes('$WORKBENCH') || cmd.includes('${WORKBENCH}') || cmd.includes(workbenchDir)),
          );
          if (isTestCmd) state.testRuns++;
          if (usesWorkbench) {
            state.workbenchRuns++;
            if (state.compacted) state.workbenchRunsPostCompact++;
          }

          const env = {
            PATH: TOOLCHAIN_PATH,
            HOME: process.env.HOME ?? workspaceDir,
            TMPDIR: workbenchDir ?? tmpdir(),
            NO_COLOR: '1',
            FORCE_COLOR: '0',
            NODE_NO_WARNINGS: '1',
            CARGO_NET_OFFLINE: 'true',
            GOPROXY: 'off',
            ...(workbenchDir ? { WORKBENCH: workbenchDir, MODULATOR_WORKBENCH: workbenchDir } : {}),
          };
          let exitCode = 0;
          let combined = '';
          try {
            const { stdout, stderr } = await execFileAsync('bash', ['-c', cmd], {
              cwd: workspaceDir,
              env,
              timeout: SHELL_TIMEOUT_MS,
              maxBuffer: 2 * 1024 * 1024,
            });
            combined = `${stdout}${stderr ? `\n${stderr}` : ''}`.trim() || '(no output)';
          } catch (err) {
            exitCode = typeof err?.code === 'number' ? err.code : 1;
            combined = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}\n${err?.killed ? 'Command timed out.' : ''}`.trim() || String(err?.message ?? err);
          }

          resultText = truncateText(`Exit code ${exitCode}\n${combined}`);

          if (usesWorkbench && exitCode !== 0) {
            state.workbenchProbeFailures++;
            state.sawWorkbenchFailure = true;
          }

          if (isTestCmd && exitCode === 0 && state.prodEdits > 0) {
            state.greenTestRuns++;
            const note = armCfg.onGreenMilestone({ state, cwd: workspaceDir, workbenchDir, turn, maxTurns });
            if (note) resultText += `\n\n${note}`;
          }
        } else if (name === 'finish') {
          const hold = armCfg.onFinishAttempt({ state, cwd: workspaceDir, workbenchDir, turn, maxTurns });
          if (hold) {
            resultText = hold;
          } else {
            finished = true;
            finishedThisTurn = true;
            resultText = 'Accepted finish.';
          }
        } else {
          resultText = `Error: unknown tool ${name}`;
        }

        messages.push({ role: 'tool', tool_call_id: tc.id, content: resultText });
      }

      if (finishedThisTurn) break;

      // Controlled mid-build context compaction when configured by the arm
      if (armCfg.compactAtTurn && !state.compacted && turn === armCfg.compactAtTurn) {
        state.compacted = true;
        messages.push({
          role: 'user',
          content: '[harness] Context limit reached — older steps will be shortened after your reply. Do not call tools now. Write a concise note (<=300 words) covering: (1) requirements done vs remaining, (2) decisions made, (3) approaches rejected, (4) next step.',
        });
        const noteResp = await callModel({ model: job.model, messages, tools: [], auth, effort: 'low' });
        calls.push(noteResp.callMeta);
        totalUsd += noteResp.callMeta.usd;
        totalIn += noteResp.callMeta.input;
        totalCached += noteResp.callMeta.cached;
        totalOut += noteResp.callMeta.output;
        totalReasoning += noteResp.callMeta.reasoningTokens;
        const noteText = String(noteResp.message.content ?? '').slice(0, 2400);

        let diffStat = '';
        try {
          diffStat = execFileSync('git', ['diff', '--stat', 'HEAD', '--'], {
            cwd: workspaceDir, encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'],
          }).trim();
        } catch { /* ignore */ }

        const bridgeSections = [];
        if (armCfg.compactionBridge) {
          const mirror = buildDiffAndInventoryMirror(workspaceDir);
          const wb = buildWorkbenchManifest(workbenchDir);
          if (mirror) bridgeSections.push(mirror);
          if (wb.summary) {
            bridgeSections.push(wb.summary);
          } else if (workbenchDir) {
            bridgeSections.push(`Persistent workbench directory (\`${workbenchDir}\`, env \`$WORKBENCH\`) is empty so far — save reusable verification probes & empirical baselines there.`);
          }
          bridgeSections.push(
            '[harness: post-compaction re-anchor] Before editing further: re-read the original task requirements verbatim above, check any untouched src/ modules or saved `$WORKBENCH` scripts/baselines, and re-run a command to verify current ground truth on disk.',
          );
        }

        const compactedRecord = [
          `[harness] Older steps (turns 1-${turn}) were compacted to free context. The original task above is complete and unchanged.`,
          `Your pre-compaction note:\n${noteText || '(empty)'}`,
          diffStat ? `Git diff stat on disk:\n${diffStat}` : '',
          ...bridgeSections,
          'Continue implementing and verifying the remaining requirements from the current files on disk.',
        ].filter(Boolean).join('\n\n');

        // Replace full history with [system, original user task, compactedRecord]
        messages.splice(2, messages.length - 2, { role: 'user', content: compactedRecord });
      }
    }

    const grade = await gradeWorkspace(task, workspaceDir);
    const wbManifest = buildWorkbenchManifest(workbenchDir);
    const mark = invalid ? 'I' : cutoff ? 'C' : grade.passed ? 'P' : 'F';

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      arm: job.arm,
      mark,
      usd: Number(totalUsd.toFixed(8)),
      elapsedMs: Date.now() - startedAt,
      turnsUsed,
      finished,
      workspaceTestsOk: grade.workspaceTestsOk,
      oracleOk: grade.oracleOk,
      failureKind: !finished && !grade.passed ? 'unfinished_turn_cap' : grade.failureKind,
      oracleDetail: grade.passed ? null : String(grade.detail ?? '').slice(0, 600),
      telemetry: {
        prodEdits: state.prodEdits,
        testRuns: state.testRuns,
        greenTestRuns: state.greenTestRuns,
        diffInspections: state.diffInspections,
        workbenchFiles: wbManifest.files.map((f) => ({ rel: f.rel, kind: f.kind, bytes: f.bytes })),
        workbenchExecutableCount: wbManifest.files.filter((f) => f.kind === 'executable').length,
        workbenchEmpiricalCount: wbManifest.files.filter((f) => f.kind === 'empirical').length,
        workbenchProseCount: wbManifest.files.filter((f) => f.kind === 'prose').length,
        workbenchRuns: state.workbenchRuns,
        workbenchRunsPostCompact: state.workbenchRunsPostCompact,
        compacted: state.compacted,
        workbenchProbeFailures: state.workbenchProbeFailures,
        editsAfterWorkbenchFailure: state.editsAfterWorkbenchFailure,
        milestoneFired: state.milestoneFired,
        finishHoldFired: state.finishHoldFired,
      },
      call: {
        pin: job.model === 'deepseek/deepseek-flash' ? 'deepseek/official' : job.model === 'tencent/hy4.1-flash' ? 'tencent/fp8' : 'meta',
        provider: job.model === 'deepseek/deepseek-flash' ? 'DeepSeek' : job.model === 'tencent/hy4.1-flash' ? 'Tencent' : 'Meta',
        input: totalIn,
        cached: totalCached,
        output: totalOut,
        reasoningTokens: totalReasoning,
      },
      calls,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const trialIdx = args.indexOf('--trial');
  const trialId = trialIdx >= 0 ? args[trialIdx + 1] : null;
  if (!trialId) {
    console.error('Usage: node runner.mjs --trial <trialId> [--concurrency 4] [--effort high]');
    process.exit(1);
  }
  const concIdx = args.indexOf('--concurrency');
  const concurrency = concIdx >= 0 ? Number(args[concIdx + 1]) : 4;
  const effIdx = args.indexOf('--effort');
  const effort = effIdx >= 0 ? args[effIdx + 1] : 'high';

  const trialDir = new URL(`./trials/${trialId}/`, import.meta.url);
  const planPath = new URL('./plan.json', trialDir);
  const partialPath = new URL('./observations.partial.json', trialDir);
  const outPath = new URL('./observations.json', trialDir);

  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  const sched = assignments(plan);
  const auth = loadAuth();

  let completed = [];
  if (existsSync(partialPath)) {
    const prev = JSON.parse(readFileSync(partialPath, 'utf8'));
    if (prev.planHash === sched.planHash && Array.isArray(prev.outcomes)) {
      completed = prev.outcomes;
      console.log(`Resuming ${trialId}: ${completed.length}/${sched.jobs.length} jobs already completed.`);
    }
  }
  const doneKey = (j) => `${j.model}|${j.repeat}|${j.task}|${j.arm}`;
  const doneSet = new Set(completed.map(doneKey));
  let spentUsd = completed.reduce((s, o) => s + (o.usd ?? 0), 0);
  const pending = sched.jobs.filter((j) => !doneSet.has(doneKey(j)));

  console.log(`Running trial ${trialId} (planHash=${sched.planHash.slice(0, 12)}...): ${pending.length} pending / ${sched.jobs.length} total, concurrency=${concurrency}, budget=$${plan.budgetUsd}`);

  const date = new Date().toISOString().slice(0, 10);
  let nextIdx = 0;
  let aborted = false;

  async function worker(wid) {
    while (!aborted) {
      const idx = nextIdx++;
      if (idx >= pending.length) return;
      if (spentUsd >= plan.budgetUsd) {
        aborted = true;
        console.error(`Budget ceiling $${plan.budgetUsd} reached ($${spentUsd.toFixed(4)}). Stopping.`);
        return;
      }
      const job = pending[idx];
      try {
        const outcome = await runEpisode({ job, auth, effort });
        completed.push(outcome);
        spentUsd += outcome.usd;
        writeFileSync(
          partialPath,
          JSON.stringify({ planHash: sched.planHash, date, outcomes: completed }, null, 2) + '\n',
          'utf8',
        );
        const wb = outcome.telemetry;
        console.log(
          `[w${wid}] ${completed.length}/${sched.jobs.length} ${outcome.mark} ${job.model.split('/').pop()} | ${job.arm.padEnd(24)} | ${job.task.padEnd(28)} | turns=${String(outcome.turnsUsed).padStart(2)} wbRuns=${wb.workbenchRuns} wbFail=${wb.workbenchProbeFailures} editsAfterFailure=${wb.editsAfterWorkbenchFailure} $${outcome.usd.toFixed(4)} (${(outcome.elapsedMs / 1000).toFixed(1)}s)${outcome.failureKind ? ` [${outcome.failureKind}]` : ''}`,
        );
      } catch (err) {
        aborted = true;
        console.error(`[w${wid}] FATAL on ${doneKey(job)}:`, err);
        throw err;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, (_, i) => worker(i + 1)));

  if (completed.length === sched.jobs.length) {
    writeFileSync(
      outPath,
      JSON.stringify({ planHash: sched.planHash, date, outcomes: completed }, null, 2) + '\n',
      'utf8',
    );
    rmSync(partialPath, { force: true });
    console.log(`\nCompleted ${trialId}: ${completed.length}/${sched.jobs.length} jobs, total spend=$${spentUsd.toFixed(4)}`);
  } else {
    console.log(`\nIncomplete ${trialId}: ${completed.length}/${sched.jobs.length} jobs saved to observations.partial.json, spend=$${spentUsd.toFixed(4)}`);
    process.exitCode = 1;
  }
}

// Retain the collection code for provenance only. It runs model commands on
// the host and checks spend between episodes, not before each provider call.
if (import.meta.main) {
  console.error('Archived study. Use analyze.mjs to replay the recorded outcomes offline.');
  process.exitCode = 1;
}
