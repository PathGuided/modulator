/**
 * Zero-LLM (< 2ms) Bas C. van Fraassen (1966) Per-Probe Supervaluation Entailment Filter
 * for frozen multi-probe witness packets in:
 *   - `src/adapters/pi/witness.mjs` (`findWitnesses` / `formatWitnessMessage`, lines 342-396 & 480-565)
 *   - `src/harness/witness.mjs` (`createWitnessCheck.search`, lines 34-58)
 *
 * Evaluates each failing executable probe `w` in a packet `W0` (`MAX_WITNESSES = 3`) independently:
 *   1. Normative Quote Grounding & Anti-Carve-Out Truncation: `w.quote` (`spec_quote`) must match
 *      normative `<task>` prose (excluding `Example` / `Walkthrough` blocks) without truncating an
 *      immediately following `unless` / `except` / `provided that` exception qualifier.
 *   2. Expected String / Error-Pattern Entailment: asserted expected string literals (`>= 3` chars)
 *      and multi-word `assert.throws` regex patterns must be entailed by normative `<task>` text or
 *      existing public `test/` expectations.
 *   3. Schema Property & Ordering Supervaluation: asserted object properties (`res.<prop>` or
 *      `deepEqual` object keys) must exist in `<task>` or workspace symbols, and positional array
 *      `deepEqual` requires an ordering keyword in `<task>`.
 */

import {
  formatWitnessMessage,
  formatReplayMessage,
} from '../../../src/adapters/pi/witness.mjs';

export { formatWitnessMessage, formatReplayMessage };

const JS_BUILTIN_PROPS = new Set([
  'length', 'size', 'name', 'message', 'code', 'stack', 'ok', 'status', 'value', 'done',
  'map', 'filter', 'reduce', 'forEach', 'find', 'some', 'every', 'includes', 'slice', 'sort',
  'join', 'split', 'trim', 'keys', 'values', 'entries', 'has', 'get', 'set', 'push', 'pop',
  'equal', 'strictEqual', 'deepEqual', 'deepStrictEqual', 'throws', 'doesNotThrow', 'match',
]);

function normalizeText(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/["'“”‘’`*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function partitionSpecification(taskText) {
  const lines = String(taskText ?? '').replace(/\r\n/g, '\n').split('\n');
  const normative = [];
  const illustrative = [];
  let inIllustrativeBlock = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^#{1,4}\s*(?:example|walkthrough|illustrative|sample\s+output)/i.test(trimmed)) {
      inIllustrativeBlock = true;
      illustrative.push(line);
      continue;
    }
    if (/^#{1,4}\s+/.test(trimmed)) {
      inIllustrativeBlock = false;
    }
    if (inIllustrativeBlock || /^\s*(?:e\.g\.|for\s+example\b)/i.test(line)) {
      illustrative.push(line);
    } else {
      normative.push(line);
    }
  }

  return {
    normativeText: normative.join('\n'),
    illustrativeText: illustrative.join('\n'),
  };
}

export function checkProbeSupervaluation({ task, witness, workspaceFiles }) {
  const { normativeText } = partitionSpecification(task);
  const normSpec = normalizeText(normativeText);

  const rawQuote = String(witness?.quote ?? '').trim();
  const segments = rawQuote
    .split(/\.\.\.|…/)
    .map((seg) => normalizeText(seg).replace(/^[\s.,;:()]+|[\s.,;:()]+$/g, ''))
    .filter((seg) => seg.length >= 8);

  if (segments.length === 0) {
    return { admissible: false, reason: 'missing_normative_quote' };
  }

  let cursor = 0;
  for (const seg of segments) {
    const idx = normSpec.indexOf(seg, cursor);
    if (idx === -1) {
      return { admissible: false, reason: 'ungrounded_or_illustrative_quote' };
    }
    cursor = idx + seg.length;
  }

  const tailAfterQuote = normSpec.slice(cursor, cursor + 150).trim().replace(/^[);,\s]+/, '');
  if (/^(?:except|unless|provided\s+that|only\s+when)\b/i.test(tailAfterQuote)) {
    return { admissible: false, reason: 'truncated_carve_out_qualifier' };
  }

  const publicTestText = Object.entries(workspaceFiles || {})
    .filter(([p]) => p.startsWith('test/'))
    .map(([, c]) => c)
    .join('\n');
  const fullCorpus = [normativeText, ...Object.values(workspaceFiles || {})].join('\n');
  const specAndTests = `${normativeText}\n${publicTestText}`;
  const knownIdentifiers = new Set(fullCorpus.match(/[A-Za-z_$][\w$]*/g) || []);
  const specAndTestsLower = specAndTests.toLowerCase();
  const normLower = normativeText.toLowerCase();

  const code = String(witness?.code ?? '');

  // Gate 2a: Expected string literals and error regex patterns
  const expectedStrRe = /assert\.(?:strictEqual|equal|deepStrictEqual|deepEqual)\s*\([^,]+,\s*(['"])([^'"]{3,})\1/g;
  let m;
  while ((m = expectedStrRe.exec(code)) !== null) {
    const lit = m[2].trim();
    if (!specAndTestsLower.includes(lit.toLowerCase())) {
      return { admissible: false, reason: `unentailed_expected_string:${lit}` };
    }
  }

  const throwsRegexRe = /assert\.(?:throws|rejects|match)\s*\([\s\S]*?\/([^/\n]{4,})\/[a-z]*/g;
  while ((m = throwsRegexRe.exec(code)) !== null) {
    const words = (m[1].match(/[A-Za-z0-9_]{4,}/g) || []).map((w) => w.toLowerCase());
    if (words.length >= 1 && words.some((w) => !specAndTestsLower.includes(w))) {
      return { admissible: false, reason: `unentailed_error_pattern:${m[1]}` };
    }
  }

  // Gate 2b: Asserted schema properties / object keys
  const propAccessRe = /assert\.[A-Za-z]+\s*\(\s*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.([A-Za-z_$][\w$]*)/g;
  while ((m = propAccessRe.exec(code)) !== null) {
    const prop = m[1];
    if (!JS_BUILTIN_PROPS.has(prop) && !knownIdentifiers.has(prop)) {
      return { admissible: false, reason: `unentailed_schema_property:${prop}` };
    }
  }

  const deepObjRe = /assert\.(?:deepStrictEqual|deepEqual)\s*\([^,]+,\s*\{([\s\S]*?)\}\s*\)/g;
  while ((m = deepObjRe.exec(code)) !== null) {
    for (const km of m[1].matchAll(/(?:^|[,{\s])([A-Za-z_$][\w$]*)\s*:/g)) {
      const key = km[1];
      if (!JS_BUILTIN_PROPS.has(key) && !knownIdentifiers.has(key)) {
        return { admissible: false, reason: `unentailed_expected_object_key:${key}` };
      }
    }
  }

  // Gate 2c: Positional array deepEqual without ordering requirement
  const deepArrRe = /assert\.(?:deepStrictEqual|deepEqual)\s*\(([^,]+),\s*\[([^\]]+,[^\]]+)\]\s*\)/g;
  while ((m = deepArrRe.exec(code)) !== null) {
    const lhs = m[1];
    if (
      !/\.sort\s*\(/.test(lhs) &&
      !/\b(?:sort|order|asc|desc|first|fifo|fefo|tie|rank|priority|lexicograph|chronolog|sequence)\b/i.test(`${rawQuote} ${normLower}`)
    ) {
      return { admissible: false, reason: 'unconstrained_array_permutation' };
    }
  }

  return { admissible: true, reason: null };
}

export function filterPacketSupervaluation({ task, witnesses, workspaceFiles }) {
  const kept = [];
  const dropped = [];
  for (const w of witnesses || []) {
    const verdict = checkProbeSupervaluation({ task, witness: w, workspaceFiles });
    if (verdict.admissible) kept.push(w);
    else dropped.push({ file: w.file || w.relDest || w.path, summary: w.summary, reason: verdict.reason });
  }
  return { kept, dropped };
}

export const STOCK_WITNESS_CLOSING =
  'Verify each observation against the specification, fix any genuine defect, and leave code that already follows the specification as it is. Do not modify the witness files.';

export const SKEPTICAL_WITNESS_CLOSING =
  'Carefully verify each witness probe against `<task>` before changing code: fix genuine violations of explicit normative `<task>` requirements, but do NOT alter working code or existing module contracts merely to appease a probe that truncates an `unless`/`except`/`provided that` carve-out, cites illustrative walkthrough examples, or asserts unspecified error strings, properties, or array orders (leaving an unsupported probe failing is allowed). Do not modify the witness files.';

export function formatWitnessPacketForArm({ arm, model = 'frozen-witness-verifier', witnesses }) {
  const base = formatWitnessMessage({ model, witnesses });
  if (arm === 'skeptical-closing-witness-prose') {
    return base.replace(STOCK_WITNESS_CLOSING, SKEPTICAL_WITNESS_CLOSING);
  }
  return base;
}
