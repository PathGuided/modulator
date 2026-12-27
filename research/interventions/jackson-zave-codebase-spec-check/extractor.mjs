/**
 * Zero-LLM (< 4ms) Jackson & Zave (1995, W, S |- R) Repository World Contract Extractor
 * for `modulator check-spec` (`src/cli/check-spec.mjs`, `buildAmbiguityPrompt`, lines 74-88).
 *
 * Extracts `<= 55` lines of exported constants, error classes, function signatures, return shapes,
 * thrown exception protocols, and settled `@contract:` headers from repository `src/` files ranked
 * by lexical overlap with `specText`.
 */

import {
  buildAmbiguityPrompt,
  parseAmbiguityList,
  resolveSettledAnswers,
  prependSettledReadings,
} from '../../../src/cli/check-spec.mjs';

export { parseAmbiguityList, resolveSettledAnswers, prependSettledReadings };

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where', 'must', 'should',
  'will', 'each', 'only', 'using', 'used', 'return', 'returns', 'value', 'values', 'data', 'given',
  'any', 'all', 'not', 'are', 'was', 'were', 'can', 'has', 'have', 'than', 'then', 'else', 'more',
  'implement', 'ensure', 'feature', 'specification', 'service', 'module',
]);

export function tokenizeSpecStems(text) {
  const words = String(text || '').toLowerCase().match(/[a-z][a-z0-9_]{2,}/g) || [];
  const stems = new Set();
  for (const w of words) {
    if (STOPWORDS.has(w)) continue;
    stems.add(w);
    if (w.endsWith('s') && w.length > 4) stems.add(w.slice(0, -1));
    if (w.endsWith('ed') && w.length > 5) stems.add(w.slice(0, -2));
    if (w.endsWith('ing') && w.length > 5) stems.add(w.slice(0, -3));
  }
  return stems;
}

export function extractRepositoryContracts(files, specText, { maxLines = 55 } = {}) {
  const specTerms = tokenizeSpecStems(specText);
  const candidates = [];

  for (const [path, rawContent] of Object.entries(files)) {
    if (!path.startsWith('src/') || !/\.(?:mjs|js)$/.test(path)) continue;
    const content = String(rawContent ?? '').replace(/\r\n/g, '\n');
    const fileTerms = tokenizeSpecStems(`${path}\n${content}`);
    let score = 0;
    for (const term of specTerms) {
      if (fileTerms.has(term)) score += 1;
    }
    if (path.includes('/contracts/') || path.includes('/errors/')) score += 6;
    else if (path.includes('/middleware/') || path.includes('/lib/')) score += 4;

    const lines = content.split('\n');
    const extracted = [];
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i].trim();
      if (/^\/\/\s*@settled-convention:/.test(ln)) {
        extracted.push(`  ${ln}`);
        continue;
      }
      if (/^export\s+(?:const|let)\s+[A-Za-z_$][\w$]*/.test(ln)) {
        if (ln.includes('{') && !ln.includes('}')) {
          const props = [];
          for (let j = i + 1; j < Math.min(lines.length, i + 9); j++) {
            const sub = lines[j].trim();
            if (sub.startsWith('}')) break;
            if (sub && !sub.startsWith('//')) props.push(sub.replace(/,\s*$/, ''));
          }
          extracted.push(`  ${ln} ${props.join('; ')} }`);
        } else {
          extracted.push(`  ${ln.slice(0, 130)}`);
        }
      } else if (/^export\s+class\s+[A-Za-z_$][\w$]*/.test(ln)) {
        let ctor = '';
        for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
          const cm = /^\s*constructor\s*\(([^)]*)\)/.exec(lines[j]);
          if (cm) {
            ctor = ` [constructor(${cm[1].trim()})]`;
            break;
          }
        }
        extracted.push(`  ${ln.replace(/\s*\{\s*$/, '')}${ctor}`);
      } else if (/^export\s+(?:async\s+)?function\s+[A-Za-z_$][\w$]*\s*\(/.test(ln)) {
        const bodySlice = lines.slice(i, Math.min(lines.length, i + 30)).join('\n');
        const caught = [...bodySlice.matchAll(/instanceof\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
        const thrown = [...bodySlice.matchAll(/throw\s+new\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
        const retMatch = /return\s*\{([^}]{1,110})\}/.exec(bodySlice);
        const notes = [];
        if (caught.length) notes.push(`catches ${[...new Set(caught)].join('|')}`);
        if (thrown.length) notes.push(`throws ${[...new Set(thrown)].join('|')}`);
        if (retMatch) {
          const keys = retMatch[1]
            .split(',')
            .map((k) => k.split(':')[0].trim())
            .filter((k) => /^[A-Za-z_$][\w$]*$/.test(k));
          if (keys.length) notes.push(`returns {${keys.join(', ')}}`);
        }
        extracted.push(`  ${ln.replace(/\s*\{\s*$/, '')}${notes.length ? ` -> ${notes.join('; ')}` : ''}`);
      }
    }

    if (extracted.length > 0) {
      candidates.push({ path, score, extracted });
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const out = [];
  for (const item of candidates) {
    if (out.length + 1 >= maxLines) break;
    out.push(`[${item.path}]`);
    for (const ln of item.extracted) {
      if (out.length >= maxLines) break;
      out.push(ln);
    }
  }
  return out.join('\n');
}

export function buildCheckSpecPromptForArm(arm, specText, files, { maxItems = 3 } = {}) {
  if (arm === 'vacuum-spec-only-check') {
    return buildAmbiguityPrompt(specText, { maxItems });
  }
  if (arm === 'repo-filetree-spec-check') {
    const paths = Object.keys(files).sort().join('\n');
    return [
      buildAmbiguityPrompt(specText, { maxItems }),
      `The specification targets an existing repository containing the following file paths:\n<repository_files>\n${paths}\n</repository_files>`,
    ].join('\n\n');
  }
  if (arm === 'jackson-zave-contract-grounded-check') {
    const contracts = extractRepositoryContracts(files, specText, { maxLines: 55 });
    if (!contracts) return buildAmbiguityPrompt(specText, { maxItems });
    return [
      `Read the feature specification \`<specification>\` against the target codebase's exported contracts \`<repository_contracts>\` (Jackson & Zave W, S |- R check) and list at most ${maxItems} high-impact two-way behavioral ambiguities or spec-vs-codebase interface collisions.`,
      '1. SKIP conventions already settled by `<repository_contracts>` (such as lines marked `@settled-convention:`, currency/unit helpers, or canonical rounding/timestamp functions).',
      '2. PRIORITIZE shared-phenomena `W ∩ S` collisions where `<specification>` interacts ambiguously or conflicts with an exported constant, multi-tier classification, middleware `instanceof` error boundary, or helper signature in `<repository_contracts>`.',
      'Rank the most consequential collisions first. For each item give:',
      '- "quote": the exact sentence or clause from `<specification>`',
      '- "situation": one concrete scenario naming the `<repository_contracts>` symbol/case where readings A and B diverge',
      '- "reading_a": concrete observable behavior under reading A',
      '- "reading_b": concrete observable behavior under reading B',
      '- "model_default": "A" or "B"',
      'Reply with ONLY a single JSON object: {"items":[{"quote":"...","situation":"...","reading_a":"...","reading_b":"...","model_default":"A"}]} (or {"items":[]} if none).',
      `<repository_contracts>\n${contracts}\n</repository_contracts>`,
      `<specification>\n${specText}\n</specification>`,
    ].join('\n\n');
  }
  throw new Error(`Unknown check-spec arm: ${arm}`);
}

/**
 * Deterministic human specification author responder:
 *   - Credits the first unmatched collision whose regex matches the situation or either reading.
 *     A keyword or number can match even if the question concerns a different rule.
 *   - Counts already-settled repository conventions (`task.settledTrapRe`) as false-alarm pseudo-ambiguities.
 */
export function simulateAuthorSettlement(task, items) {
  const answers = {};
  const surfacedIds = new Set();
  let falseAlarms = 0;

  for (const item of items || []) {
    const body = `${item.situation}\n${item.reading_a}\n${item.reading_b}`;
    const full = `${item.quote}\n${body}`;
    let hitCol = null;
    for (const col of task.collisions) {
      if (!surfacedIds.has(col.id) && col.detectRe.test(body)) {
        hitCol = col;
        break;
      }
    }
    if (hitCol) {
      surfacedIds.add(hitCol.id);
      const aOk = hitCol.preferRe.test(item.reading_a) && !hitCol.rejectRe.test(item.reading_a);
      const bOk = hitCol.preferRe.test(item.reading_b) && !hitCol.rejectRe.test(item.reading_b);
      if (aOk && !bOk) answers[String(item.index)] = 'A';
      else if (bOk && !aOk) answers[String(item.index)] = 'B';
      else answers[String(item.index)] = hitCol.settledText;
      continue;
    }
    if (task.settledTrapRe.test(full)) {
      falseAlarms += 1;
    }
    answers[String(item.index)] = 'skip';
  }

  const settled = resolveSettledAnswers(items || [], answers);
  return {
    settled,
    surfacedIds: [...surfacedIds],
    surfacedCount: surfacedIds.size,
    falseAlarms,
    settledSpec: prependSettledReadings(task.specText, settled),
  };
}
