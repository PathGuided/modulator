import { buildSecondLookPrompt, SECOND_LOOK_MAX_CHARS } from '../../../src/harness/second-look.mjs';

export const arms = ['stock', 'examples', 'loop', 'joint'];

// All inputs here are source text. Examine only literal option prefixes,
// never interpret the arguments, paths or tail expressions as commands.
function calls(text) {
  const rows = [];
  for (const match of text.matchAll(/\.args\(\[([^\]]{1,512})\]/g)) {
    const tokens = [];
    for (const part of match[1].split(',')) {
      const token = /^\s*"([\w-]{1,40})"\s*$/.exec(part)?.[1];
      if (!token) break;
      tokens.push(token);
    }
    if (tokens.length) rows.push(tokens);
  }
  return rows;
}

function switches(before, after, option) {
  const prev = new Set(calls(before).map(row => row.join(' ')));
  const changed = new Map();
  const now = calls(after);
  for (const row of now) prev.delete(row.join(' '));
  for (const [flag, ...rest] of now) {
    const key = rest.join(' ');
    const value = rest[rest.indexOf(option) + 1];
    if (!/^--?[A-Za-z][\w-]*$/.test(flag) || !prev.has(key) ||
      !rest.includes(option) || !/^[1-9]\d{0,2}$/.test(value)) continue;
    if (!changed.has(flag)) changed.set(flag, new Set());
    changed.get(flag).add(key);
  }
  return [...changed.values()].some(keys => keys.size >= 2);
}

// The two supported help forms are short-option declarations in Rust
// and the short/long spelling of a CLI help row.
function limits(text) {
  const found = new Map();
  const pattern = /(?:short\s*=\s*'(\w)'|(?:^|\s)-(\w),\s+--[\w-]+)(?:(?!short\s*=)[^;]){0,170}?\b(?:limit|max(?:imum)?)\b[^.\n]{0,90}?\bper (file|request|session|batch|job|account)\b/gi;
  for (const [, rust, cli, unit] of text.matchAll(pattern)) {
    const key = '-' + (rust ?? cli);
    found.set(key, found.has(key) ? null : unit.toLowerCase());
  }
  return found;
}

export function inspect({ beforeHelp, afterHelp, beforeExamples, afterExamples, diff }) {
  if ([beforeHelp, afterHelp, beforeExamples, afterExamples].some(text =>
    typeof text !== 'string' || text.length > 96_000)) return {};
  const old = limits(beforeHelp);
  const now = limits(afterHelp);
  // Only changed code lines, without crossing a hunk or file boundary.
  const loop = diff.split(/^@@.*$|^diff --git .*$/m).some(hunk => {
    const lines = hunk.split('\n').filter(line => /^\+[^+]/.test(line)).join('\n');
    return /\b(?:for|while|loop)\b[^{}\n]*\{[\s\S]{0,420}?\.\w+\(&?(?:line|row|page|chunk|part|block)\b/.test(lines);
  });
  const pairs = [...old].filter(([key, unit]) => unit && now.get(key) === unit);
  if (pairs.length !== 1) return {};
  const [[option, unit]] = pairs;
  const examples = switches(beforeExamples, afterExamples, option);
  return { option, unit, loop, examples, joint: loop && examples };
}

export function packet(view, task) {
  const stock = buildSecondLookPrompt({ task, diff: view.diff });
  if (!stock) return null;
  const signal = inspect(view);
  const prompts = {};
  for (const arm of arms) {
    // Keep the same observation budget and wording for every enabled arm.
    const note = `Review probe for ${signal.option} per ${signal.unit}. With limits 1 and 2, split three matches after the first. Does the total still respect the limit?\n\n`;
    const fits = task.length + view.diff.length + note.length <= SECOND_LOOK_MAX_CHARS;
    prompts[arm] = signal[arm] && fits ? { ...stock, prompt: note + stock.prompt } : stock;
  }
  return prompts;
}
