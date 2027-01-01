// Pre-Delivery Reviewer Spec-Omission Grounding Cross-Check (`review-spec-omission-grounding`).
//
// Grounded in Study G (PR #940, double `advance` `5/16 -> 16/16` across Muse Ember 1.1 and
// DeepSeek Flash, cheaper and faster than stock repair, `0` extra LLM calls, `0` extra turns,
// `0` tool blocks, `0/4` spurious annotations on valid reviews).
//
// Cross-references incoming reviewer findings against Markdown specification sections BEFORE
// delivering repair prompts to the builder: when a finding touches a high-specificity identifier
// governed by an uncited specification section (especially override, exception, or boundary clauses),
// attaches a bounded verbatim `[SPEC CROSS-CHECK]` excerpt directly beneath that finding.

import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_SPEC_FILE_BYTES = 160 * 1024;
const MAX_ANNOTATIONS_PER_REVIEW = 3;
const MAX_EXCERPT_CHARS = 520;

const RAW_STOP_IDENTIFIERS = [
  'true', 'false', 'null', 'undefined', 'string', 'number', 'boolean', 'object', 'array',
  'return', 'returns', 'returned', 'value', 'values', 'opts', 'options', 'config', 'input',
  'output', 'result', 'results', 'error', 'errors', 'Error', 'RangeError', 'TypeError',
  'SPEC', 'README', 'TODO', 'NOTE', 'node', 'test', 'tests', 'src', 'lib', 'core', 'cli',
  'pkg', 'cmd', 'mjs', 'cjs', 'tsx', 'json', 'async', 'await', 'const', 'function', 'class',
  'export', 'import', 'from', 'default', 'throw', 'throws', 'catch', 'data', 'item', 'items',
  'list', 'name', 'type', 'code', 'path', 'file', 'line', 'state', 'status', 'index', 'count',
];
const STOP_IDENTIFIERS_LOWER = new Set(RAW_STOP_IDENTIFIERS.map((s) => s.toLowerCase()));

const RE_OVERRIDE_OR_BOUNDARY_SECTION =
  /\b(?:override|exception|special|bypass|exempt|legacy|grace|sticky|pinned|fallback|strict|opaque|critical\s+boundary|unless|except|unschedulable|parked|backoff|rootless|deferred|not_deferrable|nullsdistinct|idempotent|rollback|withdraw)\b/i;

function* specificationIdentifierOccurrences(text) {
  const rawText = String(text ?? '');

  // 1. Backticked code tokens (`ChainHandler`, `opts.allowRoot === true`, `unschedulable_parked`)
  // Consume even short or long spans so adjacent delimiters cannot turn prose into code.
  for (const m of rawText.matchAll(/`([^`\n]*)`/g)) {
    if (m[1].length > 72) continue;
    const span = m[1].trim();
    if (span.includes('/') && /\.[a-z0-9]{1,5}$/i.test(span)) continue; // skip file paths
    // Keep leading whitespace when measuring the offset inside the backticks.
    for (const tok of m[1].matchAll(/\b([A-Za-z_][A-Za-z0-9_]{2,36})\b/g)) {
      const id = tok[1];
      if (!STOP_IDENTIFIERS_LOWER.has(id.toLowerCase())) {
        yield { id, index: m.index + 1 + tok.index };
      }
    }
  }

  // 2. Distinctive mixed-case / snake_case / UPPER_SNAKE identifiers outside backticks
  for (const tok of rawText.matchAll(/\b([A-Za-z_][A-Za-z0-9_]{3,36})\b/g)) {
    const id = tok[1];
    if (STOP_IDENTIFIERS_LOWER.has(id.toLowerCase())) continue;
    if (/[A-Z]/.test(id.slice(1)) || id.includes('_') || /^[A-Z][A-Z0-9_]{3,}$/.test(id)) {
      yield { id, index: tok.index };
    }
  }
}

export function extractSpecificationIdentifiers(text) {
  const ids = new Set();
  for (const { id } of specificationIdentifierOccurrences(text)) ids.add(id);
  return ids;
}

export function extractCitedSectionKeys(text) {
  const cited = new Set();
  const src = String(text ?? '');
  for (const m of src.matchAll(/(?:§\s*|Sections?\s+)(\d+[A-Za-z0-9.-]*)/gi)) {
    const norm = m[1].replace(/[.-]+$/, '').toLowerCase();
    if (norm) cited.add(`sec:${norm}`);
  }
  for (const m of src.matchAll(/\b(REQ-\d+[A-Za-z0-9.-]*)\b/gi)) {
    const norm = m[1].replace(/[.-]+$/, '').toUpperCase();
    if (norm) cited.add(`req:${norm}`);
  }
  return cited;
}

export function parseSpecificationSections(specText) {
  const raw = String(specText ?? '');
  if (!raw.trim()) return [];
  const lines = raw.split(/\r?\n/);
  const rawSections = [];
  let cur = null;

  for (const line of lines) {
    const hm = /^(#{1,4})\s+(.*)$/.exec(line.trim());
    if (hm) {
      if (cur && cur.bodyLines.some((l) => l.trim())) rawSections.push(cur);
      const headingText = hm[2].trim();
      const secNum = /^(?:§\s*|Sections?\s+)?(\d+(?:\.\d+)*[A-Za-z]?)\b/i.exec(headingText)?.[1] ?? null;
      const reqTag = /\b(REQ-\d+[A-Za-z0-9.-]*)\b/i.exec(headingText)?.[1]?.replace(/[.-]+$/, '').toUpperCase() ?? null;
      const keys = new Set();
      if (secNum) keys.add(`sec:${secNum.toLowerCase()}`);
      if (reqTag) keys.add(`req:${reqTag}`);
      cur = {
        index: rawSections.length + 1,
        keys,
        heading: line.trim(),
        title: headingText,
        bodyLines: [],
      };
    } else if (cur) {
      cur.bodyLines.push(line);
    }
  }
  if (cur && cur.bodyLines.some((l) => l.trim())) rawSections.push(cur);

  return rawSections.map((s) => {
    const body = s.bodyLines.join('\n').trim();
    const full = `${s.heading}\n${body}`;
    if (s.keys.size === 0) {
      s.keys.add(`sec:${s.index}`);
    }
    return {
      ...s,
      body,
      full,
      identifiers: extractSpecificationIdentifiers(full),
      isOverrideLike: RE_OVERRIDE_OR_BOUNDARY_SECTION.test(full),
    };
  });
}

function matchingExcerpt(body, identifiers) {
  // Code spans are scanned first, so compare offsets across both passes.
  let match = null;
  for (const occurrence of specificationIdentifierOccurrences(body)) {
    if (identifiers.includes(occurrence.id) && (!match || occurrence.index < match.index)) {
      match = occurrence;
    }
  }
  let start = 0;
  if (match) {
    const prefix = body.slice(0, match.index);
    if (match.index + match.id.length > MAX_EXCERPT_CHARS || prefix.split('\n').length > 8) {
      const context = prefix.split('\n').slice(-3).join('\n');
      start = match.index - Math.min(context.length, Math.floor(MAX_EXCERPT_CHARS / 3));
    }
  }
  const excerpt = body.slice(start, start + MAX_EXCERPT_CHARS).split('\n').slice(0, 8).join('\n');
  return start + excerpt.length < body.length ? `${excerpt.trimEnd()}...` : excerpt;
}

export function loadWorkspaceSpecFallback(cwd) {
  if (!cwd) return null;
  for (const candidate of ['SPEC.md', 'spec.md', 'docs/SPEC.md']) {
    const abs = join(cwd, candidate);
    try {
      if (!existsSync(abs)) continue;
      const st = lstatSync(abs, { throwIfNoEntry: false });
      if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_SPEC_FILE_BYTES) continue;
      const text = readFileSync(abs, 'utf8');
      if (text && !text.includes('\u0000')) return text;
    } catch {
      // ignore unreadable
    }
  }
  return null;
}

/**
 * Given normalized review findings (`Array<{ summary, evidence, harm, correction, detail }>`)
 * and `specText`, return a map `findingIndex (0-based) -> annotationString` for findings that
 * touch high-specificity identifiers governed by an uncited specification section.
 */
export function buildFindingSpecOmissionAnnotations(findings = [], specText = null, { cwd = null } = {}) {
  const resolvedSpec = (typeof specText === 'string' && specText.trim()) ? specText : loadWorkspaceSpecFallback(cwd);
  if (!resolvedSpec) return new Map();

  const sections = parseSpecificationSections(resolvedSpec);
  if (sections.length < 2) return new Map();

  const idSectionCount = new Map();
  for (const sec of sections) {
    for (const id of sec.identifiers) {
      idSectionCount.set(id, (idSectionCount.get(id) ?? 0) + 1);
    }
  }

  const byFindingIdx = new Map();
  let totalAnnotations = 0;

  for (let i = 0; i < findings.length; i += 1) {
    if (totalAnnotations >= MAX_ANNOTATIONS_PER_REVIEW) break;
    const f = findings[i];
    if (!f) continue;
    const findingBlob = [f.summary, f.evidence, f.harm, f.correction, f.detail]
      .filter((x) => typeof x === 'string' && x.trim())
      .join('\n');
    if (!findingBlob) continue;

    const citedKeys = extractCitedSectionKeys(findingBlob);
    const findingIds = extractSpecificationIdentifiers(findingBlob);
    if (findingIds.size === 0) continue;

    let bestMatch = null;
    for (const sec of sections) {
      const isExplicitlyCited = [...sec.keys].some((k) => citedKeys.has(k));
      if (isExplicitlyCited) continue;
      // Only trigger when either:
      // (a) the finding cited another section/REQ while omitting this section, OR
      // (b) this section is an override / critical-boundary / exception section!
      if (!sec.isOverrideLike && citedKeys.size === 0) continue;

      const uniqueHits = [...findingIds].filter(
        (id) => sec.identifiers.has(id) && (idSectionCount.get(id) === 1 || (sec.isOverrideLike && (idSectionCount.get(id) ?? 99) <= 2)),
      );
      // Require at least 1 section-unique identifier (or 2 override-scoped identifiers)
      const hasSectionUnique = uniqueHits.some((id) => idSectionCount.get(id) === 1);
      if (!hasSectionUnique && uniqueHits.length < 2) continue;

      if (!bestMatch || uniqueHits.length > bestMatch.hitCount) {
        bestMatch = { sec, hitCount: uniqueHits.length, uniqueHits };
      }
    }

    if (bestMatch) {
      totalAnnotations += 1;
      const displayHits = bestMatch.uniqueHits.slice(0, 4);
      const quoted = matchingExcerpt(bestMatch.sec.body, displayHits)
        .split('\n')
        .map((ln) => `  > ${ln}`)
        .join('\n');
      byFindingIdx.set(
        i,
        [
          `  [SPEC CROSS-CHECK — omitted from reviewer citation: ${bestMatch.sec.heading} governs ${displayHits.map((x) => `\`${x}\``).join(', ')}]`,
          quoted,
          '  Verify whether this finding contradicts the specification clause above before editing production code; if it contradicts the spec, preserve the spec-compliant behavior and reject the finding via `rejected_findings`.',
        ].join('\n'),
      );
    }
  }

  return byFindingIdx;
}
