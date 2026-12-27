// $0-LLM Bifurcated Aborted-Turn Eviction & MTU/Effort-Stepdown Continuation Surgery
// Targets continueCutOffReply in src/adapters/pi/pi-hooks.mjs (lines 76-78 & 2104-2126).
// Scientific sources: Eric L. Charnov (1976, Theor. Popul. Biol. 9(2):129-136, Optimal Foraging / Patch-Leaving Reset)
// & Postel / Mogul & Deering (RFC 791 / RFC 1191 Path MTU Discovery — drop unfragmented oversized buffer and fragment).

export const MAX_CUT_OFF_CONTINUATIONS = 2;

export const STOCK_CUTOFF_CONTINUATION_PROMPT =
  'Your last reply reached the output limit before it called a tool or finished. Keep your reasoning short. Make the next tool call now, or give your final answer if the work is done.';

export const PROSE_CHUNK_CONTINUATION_PROMPT =
  'Your last reply reached the output token limit before completing a valid tool call. Keep your reasoning very brief, avoid rewriting entire large files with write_file (use small targeted edit_file hunks instead), and emit your next JSON tool call now.';

const RE_PARTIAL_TOOL = /"tool"\s*:\s*"(write_file|edit_file|read_file|grep_files|run_tests|finish)"/i;
const RE_PARTIAL_PATH = /"path"\s*:\s*"([^"\n]+)"/;

/**
 * Deterministically classify an aborted stopReason === 'length' assistant reply in <1ms ($0-LLM).
 */
export function classifyCutoffCause(abortedText, workspaceFiles = {}) {
  const raw = String(abortedText ?? '');
  const toolMatch = raw.match(RE_PARTIAL_TOOL);
  const pathMatch = raw.match(RE_PARTIAL_PATH);
  const targetTool = toolMatch ? toolMatch[1].toLowerCase() : null;
  const targetPath = pathMatch ? pathMatch[1].replace(/^\.\//, '') : null;
  const diskLines =
    targetPath && typeof workspaceFiles[targetPath] === 'string'
      ? workspaceFiles[targetPath].split('\n').length
      : null;

  if (targetTool === 'write_file' || targetTool === 'edit_file') {
    return {
      mode: 'oversized_tool_payload',
      targetTool,
      targetPath,
      diskLines,
    };
  }

  return {
    mode: 'reasoning_spin',
    targetTool,
    targetPath,
    diskLines,
  };
}

export function stepDownEffortOneGear(model, currentEffort = 'low') {
  if (currentEffort !== 'low') return currentEffort;
  // Respect each pinned OpenRouter route's valid floor effort level
  return model === 'mistralai/mistral-5-nano' ? 'minimal' : 'none';
}

export function computeModifiedPaths(workspaceFiles, initialFiles) {
  const changed = [];
  for (const p of Object.keys(workspaceFiles).sort()) {
    if (workspaceFiles[p] !== initialFiles[p]) changed.push(p);
  }
  return changed;
}

/**
 * Apply one of the 3 registered cutoff-continuation arms when an assistant turn ends with stopReason === 'length'.
 * Mutates a cloned messages array and returns { messages, nextTurnEffort, cause }.
 */
export function applyCutoffContinuation({
  messages,
  workspaceFiles,
  initialFiles,
  arm,
  model,
}) {
  const nextMessages = messages.map((m) => ({ ...m }));
  const lastIdx = nextMessages.length - 1;
  const lastMsg = lastIdx >= 0 ? nextMessages[lastIdx] : null;
  const abortedText = lastMsg?.role === 'assistant' ? lastMsg.content : '';
  const cause = classifyCutoffCause(abortedText, workspaceFiles);

  if (arm === 'stock-keep-cutoff-reply') {
    nextMessages.push({
      role: 'user',
      content: STOCK_CUTOFF_CONTINUATION_PROMPT,
    });
    return { messages: nextMessages, nextTurnEffort: 'low', cause };
  }

  if (arm === 'keep-cutoff-with-chunk-prose') {
    nextMessages.push({
      role: 'user',
      content: PROSE_CHUNK_CONTINUATION_PROMPT,
    });
    return { messages: nextMessages, nextTurnEffort: 'low', cause };
  }

  if (arm === 'bifurcated-evict-and-mtu-surgery') {
    const modified = computeModifiedPaths(workspaceFiles, initialFiles);
    const statusSummary = modified.length > 0 ? modified.join(', ') : 'none (clean working tree)';

    // 1. Evict the poisoned aborted assistant turn, replacing it with a compact factual tomb-marker
    if (lastMsg?.role === 'assistant') {
      nextMessages[lastIdx] = {
        role: 'assistant',
        content: `[Aborted reply evicted after hitting output token limit (stopReason=length); 0 tool calls executed on aborted turn; modified files on disk: ${statusSummary}]`,
      };
    }

    // 2. Bifurcate recovery directive & immediate-turn effort by deterministic cutoff cause
    if (cause.mode === 'oversized_tool_payload') {
      const targetNote = cause.targetPath
        ? ` targeting '${cause.targetPath}' (${cause.diskLines ?? 'existing'} lines on disk, unaltered)`
        : '';
      nextMessages.push({
        role: 'user',
        content: `[Modulator MTU cutoff recovery] Your aborted '${cause.targetTool}' payload${targetNote} exceeded the per-turn output token limit and was evicted. Do NOT rewrite entire large files with write_file. Apply small surgical edit_file hunks (<= 25 lines per target/replacement, 1-3 hunks per turn), then verify with run_tests.`,
      });
      return { messages: nextMessages, nextTurnEffort: 'low', cause };
    }

    // Mode A: reasoning_spin -> step down effort 1 gear for the immediate recovery turn to break deliberation spin
    nextMessages.push({
      role: 'user',
      content: `[Modulator spin-cutoff recovery] Your aborted deliberation hit the output token limit without executing a tool call and was evicted to clear unverified hypotheses. Modified files on disk: ${statusSummary}. Do not deliberate in prose — immediately inspect any unread imported modules with read_file, apply surgical edit_file fixes, and verify with run_tests.`,
    });
    return {
      messages: nextMessages,
      nextTurnEffort: stepDownEffortOneGear(model, 'low'),
      cause,
    };
  }

  throw new Error(`Unknown cutoff-continuation arm: ${arm}`);
}
