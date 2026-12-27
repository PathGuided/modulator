// Deterministic $0-LLM MESI Read-Window & State-Field Coherence Radar
// Prototype post-edit enrichment for src/adapters/pi/pi-hooks.mjs & src/detectors/universal-build.mjs
// Pure, zero external dependencies, zero I/O, $0 LLM tokens.

export const MIN_UNREAD_RATIO = 0.35;

function splitLines(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const raw = text.replace(/\r\n/g, '\n').split('\n');
  if (raw.length > 1 && raw.at(-1) === '') raw.pop();
  return raw;
}

/**
 * Record a 1-indexed [startLine, endLine] read_file window in the session directory.
 */
export function recordReadWindow(readDirectory, path, startLine, endLine) {
  if (!readDirectory.has(path)) readDirectory.set(path, []);
  readDirectory.get(path).push([startLine, endLine]);
}

/**
 * Shift previously read intervals after an edit so lines below an insertion/deletion stay aligned.
 */
export function adjustReadWindowsAfterEdit(readDirectory, path, prevContent, nextContent) {
  const intervals = readDirectory.get(path);
  if (!intervals || intervals.length === 0) return;
  const a = splitLines(prevContent);
  const b = splitLines(nextContent);
  const delta = b.length - a.length;
  if (delta === 0) return;

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;
  const editStartLine = prefix + 1;

  const adjusted = intervals.map(([lo, hi]) => {
    if (hi < editStartLine) return [lo, hi];
    if (lo > editStartLine) return [Math.max(1, lo + delta), Math.max(1, hi + delta)];
    return [lo, Math.max(lo, hi + delta)];
  });
  readDirectory.set(path, adjusted);
}

/**
 * Compute unread 1-indexed line intervals `[[lo, hi], ...]` and unread ratio in `[0, 1]`.
 */
export function computeUnreadCoverage(totalLines, readIntervals = []) {
  if (totalLines <= 0) return { unreadRanges: [], unreadCount: 0, unreadRatio: 0 };
  const readMask = new Uint8Array(totalLines + 1);
  for (const [lo, hi] of readIntervals) {
    const s = Math.max(1, lo);
    const e = Math.min(totalLines, hi);
    for (let i = s; i <= e; i++) readMask[i] = 1;
  }

  const unreadRanges = [];
  let unreadCount = 0;
  let curStart = null;
  for (let i = 1; i <= totalLines; i++) {
    if (!readMask[i]) {
      unreadCount++;
      if (curStart === null) curStart = i;
    } else if (curStart !== null) {
      unreadRanges.push([curStart, i - 1]);
      curStart = null;
    }
  }
  if (curStart !== null) unreadRanges.push([curStart, totalLines]);
  return {
    unreadRanges,
    unreadCount,
    unreadRatio: unreadCount / totalLines,
    readMask,
  };
}

const RE_THIS_PROP = /\bthis\.(_?[A-Za-z][A-Za-z0-9_$]*)\b/g;

function extractThisPropsFromLines(lines) {
  const props = new Set();
  for (const ln of lines) {
    for (const m of ln.matchAll(RE_THIS_PROP)) {
      props.add(`this.${m[1]}`);
    }
  }
  return props;
}

/**
 * Detect `this.<prop>` instance state properties added or modified by the edit diff.
 */
export function detectModifiedStateProps(prevContent, nextContent) {
  const oldLines = splitLines(prevContent);
  const newLines = splitLines(nextContent);
  const oldLineSet = new Set(oldLines.map((l) => l.trim()));
  const oldAllProps = extractThisPropsFromLines(oldLines);

  const addedOrChangedLines = newLines.filter((l) => !oldLineSet.has(l.trim()));
  const touchedProps = [];
  const newlyIntroducedProps = [];

  for (const p of extractThisPropsFromLines(addedOrChangedLines)) {
    // Filter out method calls `this.foo(` by checking if `p` is ever used as a non-call field in newLines
    const propName = p.slice(5);
    const rxField = new RegExp(`\\bthis\\.${propName}\\b(?!\\s*\\()`);
    if (newLines.some((ln) => rxField.test(ln))) {
      touchedProps.push(p);
      if (!oldAllProps.has(p)) newlyIntroducedProps.push(p);
    }
  }

  return newlyIntroducedProps.length > 0 ? newlyIntroducedProps : touchedProps;
}

const RE_METHOD_HEADER =
  /^\s{2,4}(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)\s*\{\s*$/;
const CONTROL_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function']);

/**
 * Lexically scan unread lines of `nextContent` for peer class methods that access or mutate `this.<field>` state.
 */
export function scanUnreadPeerStateMethods(nextContent, readMask) {
  const lines = splitLines(nextContent);
  const methods = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1;
    if (readMask[lineNo]) continue;
    const m = lines[idx].match(RE_METHOD_HEADER);
    if (!m || CONTROL_KEYWORDS.has(m[1])) continue;

    const methodName = m[1];
    const params = m[2].trim();
    // Scan method body up to matching brace depth (or max 35 lines)
    let depth = 0;
    const bodyLines = [];
    for (let k = idx; k < Math.min(lines.length, idx + 35); k++) {
      const ln = lines[k];
      bodyLines.push(ln);
      for (const ch of ln) {
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      if (k > idx && depth <= 0) break;
    }

    const mutates = new Set();
    const reads = new Set();
    for (const bl of bodyLines) {
      for (const pm of bl.matchAll(/\bthis\.(_?[A-Za-z][A-Za-z0-9_$]*)\b(?!\s*\()/g)) {
        const token = `this.${pm[1]}`;
        const after = bl.slice(pm.index + pm[0].length);
        if (/^\s*(?:=(?!=)|[+-]=|\.(?:clear|delete|set|add|reset)\s*\()/.test(after)) {
          mutates.add(token);
        } else {
          reads.add(token);
        }
      }
    }

    // Prioritize lifecycle methods that reset/clear/restore/clone/serialize multiple peer state fields
    const totalFields = new Set([...mutates, ...reads]);
    if (totalFields.size >= 2 || mutates.size >= 1) {
      // Skip monotonous read-only metric padding helpers that only read 1 field
      methods.push({
        lineNo,
        signature: `${methodName}(${params})`,
        mutates: [...mutates],
        reads: [...reads].filter((r) => !mutates.has(r)),
        totalPeerFields: totalFields.size,
      });
    }
  }

  return methods;
}

export function buildCoherenceEditResponse({
  arm,
  path,
  prevContent,
  nextContent,
  readDirectory,
}) {
  const baseAck = `Applied edit in ${path}.`;
  if (arm === 'stock-edit-ack') return baseAck;

  const modifiedProps = detectModifiedStateProps(prevContent, nextContent);
  if (modifiedProps.length === 0) return baseAck;

  const totalLines = splitLines(nextContent).length;
  const cov = computeUnreadCoverage(totalLines, readDirectory.get(path) ?? []);
  if (cov.unreadRatio < MIN_UNREAD_RATIO) return baseAck;

  const unreadMethods = scanUnreadPeerStateMethods(nextContent, cov.readMask);
  if (unreadMethods.length === 0) return baseAck;

  const rangeTxt = cov.unreadRanges.map(([a, b]) => `${a}-${b}`).join(', ');
  const pct = Math.round(cov.unreadRatio * 100);
  const propList = modifiedProps.slice(0, 3).join(', ');

  if (arm === 'matched-trigger-unread-methods-reminder') {
    return `${baseAck}\n[Modulator] You modified state fields (${propList}) in ${path} while lines ${rangeTxt} (${pct}% of file) remain unread; inspect peer lifecycle, reset, clone, or snapshot methods later in ${path} before finishing.`;
  }

  if (arm === 'mesi-unread-lifecycle-slice') {
    const shown = unreadMethods.slice(0, 5);
    const bulletLines = shown.map((um) => {
      const parts = [];
      if (um.mutates.length > 0) parts.push(`mutates/resets: ${um.mutates.slice(0, 4).join(', ')}`);
      if (um.reads.length > 0) parts.push(`reads/serializes: ${um.reads.slice(0, 4).join(', ')}`);
      return `  - L${um.lineNo}: ${um.signature} — ${parts.join(' | ')}`;
    });
    const jumpOffset = Math.max(1, shown[0].lineNo - 3);
    return [
      baseAck,
      `[Modulator] State coherence radar — you modified (${propList}) in ${path} while lines ${rangeTxt} (${pct}%) remain unread. Unread peer state-lifecycle methods:`,
      ...bulletLines,
      `Read ${path} with "offset": ${jumpOffset} and keep (${propList}) coherent across peer lifecycle methods.`,
    ].join('\n');
  }

  throw new Error(`Unknown arm: ${arm}`);
}
