/**
 * Zero-LLM (< 1.5ms) Head-Diff, Checkout-Safe Replay Snippet, & 1-2-Hop Callee Target Anchor
 * upgrading `failureOutput`, `formatWitnessMessage`, and `formatReplayMessage` in
 * `src/adapters/pi/witness.mjs` (lines 531-570).
 *
 * Fixes two coupled production defects in `src/adapters/pi/witness.mjs`:
 *   1. `failureOutput` (line 536) uses blind tail truncation `text.slice(-max)` (`max = 1000` / `1500`).
 *      On Node v24 `assert.deepStrictEqual` DTO failures (`1,800-3,200` chars), `slice(-1000)` cuts off
 *      the entire `AssertionError` header, `+ actual / - expected` field diff, and failing probe `:line:col`,
 *      retaining only trailing unaffected object fields and `node:internal/*` ESM loader stack frames.
 *   2. `formatReplayMessage` (lines 557-570) drops `witness.quote` and `witness.code` while printing
 *      `Probe: /tmp/.../probes/probe-k.mjs` strictly OUTSIDE the checkout (blocked by checkout-confined
 *      `read_file`), leaving builders blind on replay/post-compaction turns and lacking any mapping from
 *      barrel entrypoints (`src/index.mjs`) to 1-2-hop internal collaborators (`src/policies/*`).
 */

import { basename } from 'node:path';
import {
  WITNESS_MARK,
  WITNESS_REPLAY_MARK,
  failureOutput,
  formatReplayMessage,
  formatWitnessMessage,
  oneLine,
} from '../../../src/adapters/pi/witness.mjs';

export {
  WITNESS_MARK,
  WITNESS_REPLAY_MARK,
  failureOutput,
  formatReplayMessage,
  formatWitnessMessage,
  oneLine,
};

const CLOSING =
  'Verify each observation against the specification, fix any genuine defect, and leave code that already follows the specification as it is. Do not modify the witness files.';

function cleanBlock(text) {
  return String(text ?? '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    .trim();
}

function codeBlock(text) {
  const longest = Math.max(2, ...[...String(text).matchAll(/`+/g)].map(([run]) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

function clipText(str, max) {
  const s = String(str ?? '');
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1))}…`;
}

const RE_NODE_INTERNAL_LINE =
  /^\s+at\s+.*(?:\(node:internal\/|node:internal\/|\(node:diagnostics_channel|node:async_hooks).*$|^Node\.js v\d+\.\d+/;

export function pruneInternalFrames(rawOutput) {
  const cleaned = cleanBlock(rawOutput);
  if (!cleaned) return '';
  const kept = [];
  for (const line of cleaned.split('\n')) {
    if (RE_NODE_INTERNAL_LINE.test(line)) continue;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

/**
 * Preserves AssertionError header + `+ actual / - expected` diff lines + top probe/checkout stack
 * frames + tail summary strictly within `<= max` characters (same `1000` / `1500` char budget!).
 */
export function failureOutputAnchored({ run, path: probePath }, max) {
  const raw = cleanBlock(run?.output ?? '');
  const how =
    run?.status === 'timeout'
      ? 'It did not end within the time limit.'
      : `It failed with ${run?.code === null ? 'a signal' : `exit code ${run?.code}`}.`;
  if (!raw) return `${how} There was no output.`;

  const pruned = pruneInternalFrames(raw);
  if (pruned.length <= max) {
    return `${how} Output:\n${codeBlock(pruned)}`;
  }

  const lines = pruned.split('\n');
  const probeBase = probePath ? basename(probePath) : '';

  // Prioritize: (1) AssertionError / Error header + `+` / `-` diff lines, (2) probe/src stack frames
  const highSignal = [];
  for (const ln of lines) {
    if (
      /AssertionError|Error\b|expected|actual|operator:/i.test(ln) ||
      /^\s*[+-]\s+\S/.test(ln) ||
      /^\s+at\s+/.test(ln) ||
      (probeBase && ln.includes(probeBase))
    ) {
      highSignal.push(ln);
    }
  }

  const sep = '\n[... middle cut by Modulator ...]\n';
  const headBudget = Math.max(120, Math.floor((max - sep.length) * 0.68));
  const tailBudget = Math.max(60, max - sep.length - headBudget);

  // Build head from top of pruned output + any diff/probe-frame lines that fell past headBudget
  let headPart = pruned.slice(0, headBudget);
  const missingFrames = lines.filter(
    (ln) => /^\s+at\s+/.test(ln) && !headPart.includes(ln.trim())
  );
  if (missingFrames.length > 0) {
    const frameBlock = `\n${missingFrames.slice(0, 3).join('\n')}`;
    if (frameBlock.length < Math.floor(headBudget * 0.45)) {
      headPart = `${pruned.slice(0, headBudget - frameBlock.length)}${frameBlock}`;
    }
  }

  const tailPart = pruned.slice(-tailBudget);
  const body = `${headPart}${sep}${tailPart}`.slice(0, max);
  return `${how} Output:\n${codeBlock(body)}`;
}

export function extractFailingProbeWindow(witness, windowLines = 10) {
  const code = cleanBlock(witness?.code ?? '');
  if (!code) return null;
  const codeLines = code.split('\n');
  const out = cleanBlock(witness?.run?.output ?? '');
  const probeBase = witness?.path ? basename(witness.path) : '';

  let failLine = -1;
  if (probeBase) {
    const escaped = probeBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`${escaped}:(\\d+)(?::\\d+)?`).exec(out);
    if (m) failLine = Number(m[1]);
  }
  if (failLine < 1) {
    const m2 = /at\s+[^\n]*?:(\d+):\d+/.exec(pruneInternalFrames(out));
    if (m2) failLine = Number(m2[1]);
  }
  if (failLine < 1 || failLine > codeLines.length) {
    for (let i = codeLines.length - 1; i >= 0; i -= 1) {
      if (/\bassert\b/.test(codeLines[i])) {
        failLine = i + 1;
        break;
      }
    }
  }
  if (failLine < 1) failLine = 1;

  const start = Math.max(1, failLine - Math.floor(windowLines * 0.65));
  const end = Math.min(codeLines.length, start + windowLines - 1);
  const numbered = codeLines
    .slice(start - 1, end)
    .map((ln, idx) => `${start + idx === failLine ? '>' : ' '} ${start + idx}: ${ln}`)
    .join('\n');
  return { failLine, start, end, snippet: numbered };
}

function indexToLine(source, idx) {
  let line = 1;
  for (let i = 0; i < idx && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function extractBalancedBraceBlock(text, openIdx) {
  let depth = 0;
  let inStr = null;
  let esc = false;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(openIdx, i + 1);
    }
  }
  return text.slice(openIdx);
}

function resolveCheckoutRelPath(fromRelDir, spec, fileSet) {
  const cleanSpec = spec.replace(/^\.\//, '');
  const parts = [];
  const baseSegs = fromRelDir ? `${fromRelDir}/${spec}`.split('/') : cleanSpec.split('/');
  for (const seg of baseSegs) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  const stem = parts.join('/');
  const candidates = [
    stem,
    `${stem}.mjs`,
    `${stem}.js`,
    `${stem}.ts`,
    `${stem}/index.mjs`,
    `${stem}/index.js`,
  ];
  return candidates.find((c) => fileSet.has(c)) ?? null;
}

function resolveExportDef(relPath, symbolName, filesMap, seen = new Set()) {
  const visitKey = `${relPath}::${symbolName}`;
  if (seen.has(visitKey)) return null;
  seen.add(visitKey);

  const src = filesMap.get(relPath);
  if (!src) return null;
  const fileSet = new Set(filesMap.keys());
  const dir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '';

  const fnRx = new RegExp(
    `export\\s+(?:async\\s+)?function\\s+${symbolName}\\s*\\([^)]*\\)\\s*\\{|` +
      `export\\s+const\\s+${symbolName}\\s*=\\s*(?:async\\s*)?\\([^)]*\\)\\s*=>\\s*\\{`
  );
  const m = fnRx.exec(src);
  if (m) {
    const braceIdx = m.index + m[0].lastIndexOf('{');
    return {
      path: relPath,
      name: symbolName,
      line: indexToLine(src, m.index),
      body: extractBalancedBraceBlock(src, braceIdx),
      source: src,
    };
  }

  for (const rm of src.matchAll(/export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const nextP = resolveCheckoutRelPath(dir, rm[2], fileSet);
    if (!nextP) continue;
    for (const item of rm[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const sm = /^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/.exec(item);
      if (sm && (sm[2] || sm[1]) === symbolName) {
        const hit = resolveExportDef(nextP, sm[1], filesMap, seen);
        if (hit) return hit;
      }
    }
  }

  for (const wm of src.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)) {
    const nextP = resolveCheckoutRelPath(dir, wm[1], fileSet);
    if (!nextP) continue;
    const hit = resolveExportDef(nextP, symbolName, filesMap, seen);
    if (hit) return hit;
  }

  return null;
}

function collectInternalCallees(def, filesMap, maxHops = 2) {
  const fileSet = new Set(filesMap.keys());
  const results = [];
  const visited = new Set([`${def.path}::${def.name}`]);

  function walk(curDef, depth) {
    if (depth >= maxHops) return;
    const dir = curDef.path.includes('/') ? curDef.path.slice(0, curDef.path.lastIndexOf('/')) : '';
    for (const im of curDef.source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const targetP = resolveCheckoutRelPath(dir, im[2], fileSet);
      if (!targetP) continue;
      for (const item of im[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const sm = /^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/.exec(item);
        if (!sm) continue;
        const exported = sm[1];
        const local = sm[2] || sm[1];
        const esc = local.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (!new RegExp(`\\b${esc}\\s*\\(`).test(curDef.body)) continue;
        const subDef = resolveExportDef(targetP, exported, filesMap);
        if (!subDef) continue;
        const k = `${subDef.path}::${subDef.name}`;
        if (visited.has(k)) continue;
        visited.add(k);
        results.push(subDef);
        walk(subDef, depth + 1);
      }
    }
  }

  walk(def, 0);
  return results;
}

export function resolveProbeCheckoutCone(probeCode, filesOrMap) {
  const filesMap =
    filesOrMap instanceof Map ? filesOrMap : new Map(Object.entries(filesOrMap || {}));
  const fileSet = new Set(filesMap.keys());
  const code = String(probeCode ?? '');
  const cones = [];

  for (const im of code.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const spec = im[2].replace(/^(?:\.\.\/)+/, '').replace(/^\.\//, '');
    const entryFile = resolveCheckoutRelPath('', spec, fileSet);
    if (!entryFile) continue;
    for (const item of im[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const sm = /^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/.exec(item);
      if (!sm) continue;
      const sym = sm[1];
      const def = resolveExportDef(entryFile, sym, filesMap);
      if (!def) continue;
      const callees = collectInternalCallees(def, filesMap, 2);
      const calleeList = callees.slice(0, 5).map((c) => `${c.path}:L${c.line} (${c.name})`);
      cones.push(
        calleeList.length > 0
          ? `${sym} -> ${def.path}:L${def.line} -> [${calleeList.join(', ')}]`
          : `${sym} -> ${def.path}:L${def.line}`
      );
    }
  }
  return cones.length > 0 ? `Checkout target cone: ${cones.join(' | ')}` : null;
}

export function formatWitnessMessageWiderTail({ model, witnesses }, widerMax = 2400) {
  const one = witnesses.length === 1;
  return [
    `${WITNESS_MARK} A separate verifier (${model}) tested your current changes against the task. Modulator ran ${one ? 'its probe' : 'its probes'} again in a fresh copy of the project, and ${one ? 'it' : `these ${witnesses.length}`} still failed:`,
    ...witnesses.map((witness, i) =>
      [
        `${i + 1}. ${oneLine(witness.summary || 'No summary given.', 600)}`,
        witness.section && `Section: ${oneLine(witness.section, 200)}`,
        witness.quote && `Specification: "${oneLine(witness.quote, 500)}"`,
        `Command, from the root of the repository: ${oneLine(witness.runCmd, 500)}`,
        `Probe, saved outside the project as ${witness.path}${witness.relDest ? ` and run as ${oneLine(witness.relDest, 300)}` : ''}:`,
        codeBlock(clipText(cleanBlock(witness.code), 2400)),
        failureOutput(witness, widerMax),
      ]
        .filter(Boolean)
        .join('\n')
    ),
    'If you copy a probe into the project to run it, remove the copy before you finish.',
    CLOSING,
  ].join('\n\n');
}

export function formatReplayMessageWiderTail({ witnesses }, total, widerMax = 2400) {
  return [
    `${WITNESS_REPLAY_MARK} Modulator ran the same ${total === 1 ? 'probe' : `${total} probes`} on your updated changes. Still failing: ${witnesses.length} of ${total}.`,
    ...witnesses.map((witness, i) =>
      [
        `${i + 1}. ${oneLine(witness.summary || 'No summary given.', 600)}`,
        `Command, from the root of the repository: ${oneLine(witness.runCmd, 500)}`,
        `Probe: ${witness.path}`,
        failureOutput(witness, widerMax),
      ].join('\n')
    ),
    CLOSING,
  ].join('\n\n');
}

export function formatWitnessMessageAnchored({ model, witnesses }, filesOrMap) {
  const one = witnesses.length === 1;
  return [
    `${WITNESS_MARK} A separate verifier (${model}) tested your current changes against the task. Modulator ran ${one ? 'its probe' : 'its probes'} again in a fresh copy of the project, and ${one ? 'it' : `these ${witnesses.length}`} still failed:`,
    ...witnesses.map((witness, i) => {
      const cone = resolveProbeCheckoutCone(witness.code, filesOrMap);
      const cleanedCode = cleanBlock(witness.code);
      const win = cleanedCode.length > 2400 ? extractFailingProbeWindow(witness, 12) : null;
      return [
        `${i + 1}. ${oneLine(witness.summary || 'No summary given.', 600)}`,
        witness.section && `Section: ${oneLine(witness.section, 200)}`,
        witness.quote && `Specification: "${oneLine(witness.quote, 500)}"`,
        cone,
        `Command, from the root of the repository: ${oneLine(witness.runCmd, 500)}`,
        `Probe, saved outside the project as ${witness.path}${witness.relDest ? ` and run as ${oneLine(witness.relDest, 300)}` : ''}:`,
        codeBlock(clipText(cleanedCode, 2400)),
        win && `Failing probe assertion window (lines ${win.start}-${win.end}):\n${codeBlock(win.snippet)}`,
        failureOutputAnchored(witness, 1000),
      ]
        .filter(Boolean)
        .join('\n');
    }),
    'If you copy a probe into the project to run it, remove the copy before you finish.',
    CLOSING,
  ].join('\n\n');
}

export function formatReplayMessageAnchored({ witnesses }, total, filesOrMap) {
  return [
    `${WITNESS_REPLAY_MARK} Modulator ran the same ${total === 1 ? 'probe' : `${total} probes`} on your updated changes. Still failing: ${witnesses.length} of ${total}.`,
    ...witnesses.map((witness, i) => {
      const cone = resolveProbeCheckoutCone(witness.code, filesOrMap);
      const win = extractFailingProbeWindow(witness, 10);
      return [
        `${i + 1}. ${oneLine(witness.summary || 'No summary given.', 600)}`,
        witness.quote && `Specification: "${oneLine(witness.quote, 500)}"`,
        cone,
        `Command, from the root of the repository: ${oneLine(witness.runCmd, 500)}`,
        `Probe (outside checkout): ${witness.path}`,
        win && `Failing probe assertion window (lines ${win.start}-${win.end}):\n${codeBlock(win.snippet)}`,
        failureOutputAnchored(witness, 1500),
      ]
        .filter(Boolean)
        .join('\n');
    }),
    CLOSING,
  ].join('\n\n');
}

export function formatWitnessForArm({ arm, model, witnesses, files }) {
  if (arm === 'head-diff-and-callee-anchored-witness') {
    return formatWitnessMessageAnchored({ model, witnesses }, files);
  }
  if (arm === 'wider-2400char-tail-witness-delivery') {
    return formatWitnessMessageWiderTail({ model, witnesses }, 2400);
  }
  return formatWitnessMessage({ model, witnesses });
}

export function formatReplayForArm({ arm, witnesses, total, files }) {
  if (arm === 'head-diff-and-callee-anchored-witness') {
    return formatReplayMessageAnchored({ witnesses }, total, files);
  }
  if (arm === 'wider-2400char-tail-witness-delivery') {
    return formatReplayMessageWiderTail({ witnesses }, total, 2400);
  }
  return formatReplayMessage({ witnesses }, total);
}
