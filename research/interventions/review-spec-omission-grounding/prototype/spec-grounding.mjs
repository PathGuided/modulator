// Language-Agnostic $0-LLM Reviewer-Finding Spec-Omission Grounding Cross-Check (Study G).
//
// Directly addresses Finding #4 ("The first reviewer persuaded Ember to violate an explicit
// requirement... Identical review verdict sequences produced opposite outcomes") and Finding #1
// (DeepSeek trusting out-of-context reviewer findings).
//
// Mechanism ($0 LLM, 0 extra turns, 0 tool blocks, language-agnostic):
// 1. Parses `SPEC.md` into `##` sections and indexes backticked identifiers, string literals,
//    and function/option tokens in each section.
// 2. Splits incoming reviewer findings and extracts cited section numbers (`§2`, `Section 2`)
//    and referenced identifiers (`dryRun`, `allowRoot`, `legacyMode`, etc.).
// 3. Whenever a reviewer finding references an identifier that appears in an UNQUOTED section
//    of `SPEC.md` (especially an override/exception/special-case section), deterministically
//    attaches a verbatim `[SPEC CROSS-CHECK]` callout directly beneath that finding BEFORE the
//    builder begins repair.
// 4. Stays completely silent (0 annotations) on findings with no omitted `SPEC.md` section!

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const STOP_IDENTIFIERS = new Set([
  'true', 'false', 'null', 'undefined', 'string', 'number', 'boolean', 'object', 'array',
  'return', 'returns', 'value', 'values', 'opts', 'options', 'input', 'output', 'error',
  'Error', 'RangeError', 'TypeError', 'SPEC', 'node', 'test', 'src', 'core', 'mjs',
]);

function extractIdentifiers(text) {
  const ids = new Set();
  for (const m of String(text ?? '').matchAll(/`([^`]{1,64})`/g)) {
    const raw = m[1].trim();
    // Skip file paths like `src/core/foo.mjs`
    if (raw.includes('/')) continue;
    // Extract identifier tokens inside backticks (e.g. `opts.allowRoot === true` -> `allowRoot`, `"admin"` -> `admin`)
    for (const tok of raw.matchAll(/\b([A-Za-z_][A-Za-z0-9_]{2,32})\b/g)) {
      const id = tok[1];
      if (!STOP_IDENTIFIERS.has(id)) ids.add(id);
    }
  }
  return ids;
}

function extractCitedSections(text) {
  const cited = new Set();
  for (const m of String(text ?? '').matchAll(/(?:§|Section\s+)(\d+)/gi)) {
    cited.add(m[1]);
  }
  return cited;
}

export function parseSpecSections(specText) {
  const lines = String(specText ?? '').split(/\r?\n/);
  const sections = [];
  let cur = null;
  for (const line of lines) {
    const hm = /^##\s+(?:§?(\d+)\s*)?(.*)$/.exec(line.trim());
    if (hm) {
      if (cur) sections.push(cur);
      cur = {
        num: hm[1] || String(sections.length + 1),
        heading: line.trim(),
        bodyLines: [],
      };
    } else if (cur) {
      cur.bodyLines.push(line);
    }
  }
  if (cur) sections.push(cur);
  return sections.map((s) => {
    const body = s.bodyLines.join('\n').trim();
    const full = `${s.heading}\n${body}`;
    return {
      ...s,
      body,
      full,
      identifiers: extractIdentifiers(full),
      isOverrideLike: /\b(?:override|exception|special|bypass|exempt|legacy|grace|sticky|pinned|admin|fallback|strict)\b/i.test(s.heading + ' ' + body),
    };
  });
}

/**
 * Cross-check incoming reviewer findings against `SPEC.md` ($0 LLM) and attach verbatim
 * omitted-section callouts directly beside any finding that cites a partial section while
 * touching an identifier governed by an unquoted `SPEC.md` section.
 */
export function groundReviewFindingsAgainstSpec({ cwd, reviewFindings, specFile = 'SPEC.md' } = {}) {
  const absSpec = join(cwd, specFile);
  if (!existsSync(absSpec)) {
    return { groundedFindings: reviewFindings, annotations: [] };
  }
  const sections = parseSpecSections(readFileSync(absSpec, 'utf8'));
  if (sections.length === 0) {
    return { groundedFindings: reviewFindings, annotations: [] };
  }

  // Split findings by numbered lines `1. ...`, `2. ...`
  const findingLines = String(reviewFindings ?? '').split(/\r?\n/);
  const outLines = [];
  const annotations = [];

  for (const line of findingLines) {
    outLines.push(line);
    if (!/^\s*\d+\.\s+/.test(line)) continue;

    const cited = extractCitedSections(line);
    const ids = extractIdentifiers(line);
    if (ids.size === 0) continue;

    // Find specific identifiers that appear in ONLY ONE section (high specificity!) or in an unquoted override section
    const idSectionCount = new Map();
    for (const sec of sections) {
      for (const id of sec.identifiers) {
        idSectionCount.set(id, (idSectionCount.get(id) ?? 0) + 1);
      }
    }

    const matchedOmitted = [];
    for (const sec of sections) {
      if (cited.has(sec.num)) continue;
      if (!sec.isOverrideLike && cited.size === 0) continue;
      const sharedSpecific = [...ids].filter(
        (id) => sec.identifiers.has(id) && (idSectionCount.get(id) === 1 || sec.isOverrideLike),
      );
      // Require either a unique-to-this-section identifier in an override/omitted section
      const uniqueHits = sharedSpecific.filter((id) => idSectionCount.get(id) === 1);
      if (uniqueHits.length >= 1 && (sec.isOverrideLike || cited.size > 0)) {
        matchedOmitted.push({ sec, uniqueHits });
      }
    }

    if (matchedOmitted.length > 0) {
      for (const { sec, uniqueHits } of matchedOmitted) {
        annotations.push({ section: sec.num, heading: sec.heading, matchedIdentifiers: uniqueHits });
        outLines.push(
          `   [SPEC CROSS-CHECK — omitted from reviewer citation: ${sec.heading} mentions ${uniqueHits.map((x) => `\`${x}\``).join(', ')}]`,
          ...sec.body.split('\n').map((bl) => `   > ${bl}`),
          '   Verify whether this finding contradicts the verbatim spec clause above before editing production code; if it does, keep the spec-compliant behavior and dispute the finding.',
        );
      }
    }
  }

  return {
    groundedFindings: outLines.join('\n'),
    annotations,
  };
}
