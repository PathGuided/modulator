// Study 23: Partial-Load Comparison Baseline & Same-Instance Read-After-Write Write-Set Audit
// Standalone, QuickJS-safe, zero LLM calls, 100% task-agnostic & benchmark-blind.
// Operates strictly as a pre-F0 1-bullet first-green advisory / $0 reviewer audit block
// (0 mandatory builder finish-refusal holds).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { splitIntoTestBlocks } from '../../../../src/test-blocks.mjs';

export const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs|test-data)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs)$|\.test$/i;

export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText || '');
  if (!raw.trim()) return files;

  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    return [{ path: 'diff.txt', isTest: false, added: raw, removed: '', raw }];
  }

  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = header[2];
    const addedLines = [];
    const removedLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines.push(line.slice(1));
      else if (line.startsWith('-')) removedLines.push(line.slice(1));
    }
    files.push({
      path,
      isTest: TEST_PATH_RE.test(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
      raw: chunk,
    });
  }
  return files;
}

/**
 * Strip comments and optionally strings (Rust-lifetime-safe).
 */
export function stripCommentsAndStrings(code, { stripStrings = true, isRust = false } = {}) {
  const src = String(code || '');
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '#' && next !== '[') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (isRust && ch === "'" && /[A-Za-z_]/.test(next || '')) {
      let k = i + 1;
      while (k < n && /[A-Za-z0-9_]/.test(src[k])) k += 1;
      if (src[k] !== "'") {
        out += src.slice(i, k);
        i = k;
        continue;
      }
    }
    if ((ch === '"' || ch === "'") && src[i + 1] === ch && src[i + 2] === ch) {
      const q = ch;
      let lit = src.slice(i, i + 3);
      i += 3;
      while (i < n && !(src[i] === q && src[i + 1] === q && src[i + 2] === q)) {
        lit += src[i];
        i += 1;
      }
      lit += src.slice(i, i + 3);
      i += 3;
      out += stripStrings ? lit.replace(/[^\n]/g, ' ') : lit;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      let lit = ch;
      i += 1;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') {
          lit += src.slice(i, i + 2);
          i += 2;
        } else {
          lit += src[i];
          i += 1;
        }
      }
      if (i < n) {
        lit += src[i];
        i += 1;
      }
      out += stripStrings ? ' "" ' : lit;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function loadSourceIfDisk(pf, cwd) {
  if (cwd) {
    const abs = join(cwd, pf.path);
    if (existsSync(abs)) {
      try {
        return readFileSync(abs, 'utf8');
      } catch {
        // fallback to added
      }
    }
  }
  return pf.added;
}

// ============================================================================
// Production Trigger Precondition (High-Specificity Intersection)
// ============================================================================

const ROLLBACK_OR_TX_CONTEXT_RE =
  /\b(?:rollback|savepoint|abort|undo|revert|restoreWrapper|restoreSnapshot|restoreState|unitOfWork|changeTracker|journal)/i;

// Dirty-checking comparison baseline field (matches both `originalData` and prefixed `...originalEntityData`)
const COMPARISON_BASELINE_RE =
  /\b[A-Za-z0-9_]*(?:originalEntityData|originalData|original_data|committedData|committed_data|baselineSnapshot|baseline_snapshot|initialState|initial_state|persistedBaseline|savedBaseline)\b/i;

// Partial-hydration / loaded-field tracking state
const PARTIAL_LOAD_TRACKING_RE =
  /\b[A-Za-z0-9_]*(?:loadedProperties|loaded_properties|loadedFields|loaded_fields|hydratedFields|hydrated_fields|fieldMask|field_mask|populated|isInitialized|is_initialized|lazyLoad|lazy_load|loadField|load_field)\b/i;

// Wholesale baseline overwrite assignment (e.g. `target.<baseline> = snapshotValue(...)` or `dict(...)` or `clone(...)`)
const WHOLESALE_BASELINE_OVERWRITE_RE =
  /[A-Za-z0-9_.]*(?:originalEntityData|originalData|original_data|committedData|committed_data|baselineSnapshot|baseline_snapshot|initialState|initial_state|persistedBaseline|savedBaseline)\s*=\s*(?:snapshotValue|structuredClone|clone[A-Za-z0-9_]*|copy[A-Za-z0-9_.]*|deepcopy|dict|Object\.assign\s*\(\s*\{\s*\}|\{\s*\.\.\.)/i;

// Selective per-key reconciliation (passing design pattern):
// Actually iterates over keys (`for`/`forEach`) and assigns/deletes individual keys (`[key] =`),
// OR guards wholesale clone behind `=== undefined` / `is None` / `== nil`.
const PER_KEY_RECONCILE_RE =
  /(?:(?:for\s*\(|for\s+[A-Za-z0-9_]+\s+in\b|\.forEach\s*\()[\s\S]{0,260}(?:originalEntityData|originalData|original_data|committedData|committed_data|baselineSnapshot|baseline_snapshot|current|baseline)\s*\[\s*[A-Za-z0-9_]+\s*\]\s*=|(?:if\s*\(\s*[A-Za-z0-9_.]*(?:originalEntityData|originalData|committedData|baselineSnapshot)\s*===\s*undefined\s*\)\s*\{[\s\S]{0,160}clone))/i;

function hasWholesaleBaselineWithoutPerKeyReconcile(cleanCode) {
  if (!WHOLESALE_BASELINE_OVERWRITE_RE.test(cleanCode)) return false;

  if (PER_KEY_RECONCILE_RE.test(cleanCode)) {
    const lines = cleanCode.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!WHOLESALE_BASELINE_OVERWRITE_RE.test(lines[i])) continue;
      const windowAbove = lines.slice(Math.max(0, i - 4), i + 1).join('\n');
      const windowBelow = lines.slice(i, Math.min(lines.length, i + 14)).join('\n');
      const guardedUndefined = /(?:===\s*undefined|is\s+None|==\s*nil|!\s*[A-Za-z0-9_.]*(?:original|committed|baseline))/i.test(windowAbove);
      const reconcilesLoadedAfter =
        /(?:for\s*\(|for\s+[A-Za-z0-9_]+\s+in\b|\.forEach\s*\()/.test(windowBelow) &&
        /\[\s*[A-Za-z0-9_]+\s*\]\s*=/.test(windowBelow);
      if (!guardedUndefined && !reconcilesLoadedAfter) {
        return true;
      }
    }
    return false;
  }
  return true;
}

// ============================================================================
// Executable Test Falsification Check (`same_instance_read_after_write_payload_check`)
// ============================================================================

// Recognize the study's direct object and identity-map load forms. Keep quoted
// field names, but never infer operations from prose in a title or message.
function operations(body, isRust) {
  return stripCommentsAndStrings(body, { stripStrings: false, isRust })
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60/g, literal => {
      const value = literal.slice(1, -1);
      return /^\w+$/.test(value) ? '"' + value + '"' : '""';
    })
    .replace(/\s*:=\s*/g, '=')
    .split(/[;\n]/)
    .map(line => line.replace(/\s/g, ''));
}

// Match assertions on the actual flush result. A singleton key-set comparison
// proves exclusion in the first phase and inclusion after the deliberate edit.
function checksPayload(lines, result, field, edited, positive) {
  const expected = `"${positive ? field : edited}"`;
  const source = `${result}[0]`;
  for (const [index, line] of lines.entries()) {
    for (const key of ['columns', 'fields', 'cols', 'payload', 'Columns']) {
      const payload = `${source}.${key}`;
      const matcher = positive ? 'toContain' : 'not.toContain';
      if (line === `expect(${payload}).${matcher}("${field}")`) return true;
      if (line.startsWith(`assert.deepEqual(Object.keys(${payload}).sort(),[${expected}]`)) return true;
      if (line.startsWith('assert') && line.includes(`set(${source}["${key}"].keys())=={${expected}}`)) return true;
      if (line.startsWith('if') && line.includes(`len(${payload})!=1||${payload}[${expected}]!=`)
          && /^t\.(?:Fatal|Error)/.test(lines[index + 1])) return true;
    }
  }
  return false;
}

function evaluateSameInstanceWriteSetTests(testFiles) {
  const coverage = {
    hasSameInstancePartialLoadAfterWrite: false,
    hasColumnOrPayloadInspection: false,
    hasPostRollbackPositiveEditControl: false,
    satisfied: false,
  };
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    for (const { body } of blocks.length ? blocks : [{ body: tf.added }]) {
      const lines = operations(body, tf.path.endsWith('.rs'));
      const identities = new Map();
      let edit, session, load, rolledBack, first, second, editedAgain;
      for (const [i, line] of lines.entries()) {
        const read = /^(?:(?:const|let|var)?(\w+)=)?(?:await)?(\w+)\.(?:lazyLoad|loadPartial|load_?fields|hydrate)\((\w+),(?:\[|\[\]string\{)?"(\w+)"[}\]]?\)$/i.exec(line);
        const write = /^(\w+(?:\.\w+)*)(?:\.(\w+)|\["(\w+)"\])=(?!=)/.exec(line);
        const flush = /^(?:(?:const|let|var)?(\w+)=)?(?:await)?(\w+)\.flush\(\)$/i.exec(line);
        const rollback = /^(?:await)?(\w+)\.(?:rollback(?:Savepoint)?|abort)\(\)$/i.exec(line);

        if (read) {
          const [, target, manager, id, field] = read;
          if (target && !edit) identities.set(target, { manager, id, field });
          if (!edit || session !== manager || rolledBack || field === edit.field) continue;
          const original = identities.get(edit.object);
          const sameRecord = original?.manager === manager && original.id === id && original.field === edit.field;
          if (id === edit.object || sameRecord) {
            load = field;
            coverage.hasSameInstancePartialLoadAfterWrite = true;
          }
        } else if (write) {
          const [, path, property, key] = write;
          const field = property ?? key;
          if (!load) {
            edit = { path, object: path.split('.')[0], field };
            session = undefined;
          } else if (path === edit.path && field === load) {
            if (!first || !checksPayload(lines.slice(first.start, i), first.result, load, edit.field, false)) break;
            coverage.hasColumnOrPayloadInspection = true;
            editedAgain = true;
          }
        } else if (rollback && load && rollback[1] === session) {
          rolledBack = true;
        } else if (flush && edit) {
          const [, result, manager] = flush;
          if (!load) session = manager;
          else if (rolledBack && manager === session && result) {
            if (!first) first = { result, start: i + 1 };
            else if (editedAgain) {
              second = { result, start: i + 1 };
              break;
            }
          }
        }
      }
      if (first && !editedAgain && checksPayload(lines.slice(first.start), first.result, load, edit.field, false)) {
        coverage.hasColumnOrPayloadInspection = true;
      }
      if (second && checksPayload(lines.slice(second.start), second.result, load, edit.field, true)) {
        coverage.hasPostRollbackPositiveEditControl = true;
        coverage.satisfied = true;
        return coverage;
      }
    }
  }
  return coverage;
}

/**
 * Main $0 detector for Study 23.
 */
export function detectPartialLoadWriteSetAudit({
  patchText = '',
  cwd = null,
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    const parsed = parseUnifiedPatch(patchText);
    prod = parsed.filter((f) => !f.isTest);
    tests = parsed.filter((f) => f.isTest);
  }

  const flaggedFiles = [];
  for (const pf of prod) {
    const src = loadSourceIfDisk(pf, cwd);
    const clean = stripCommentsAndStrings(src, { stripStrings: true, isRust: /\.rs$/i.test(pf.path) });
    if (
      ROLLBACK_OR_TX_CONTEXT_RE.test(`${pf.path}\n${clean}`) &&
      COMPARISON_BASELINE_RE.test(clean) &&
      PARTIAL_LOAD_TRACKING_RE.test(clean) &&
      hasWholesaleBaselineWithoutPerKeyReconcile(clean)
    ) {
      flaggedFiles.push(pf.path);
    }
  }

  if (flaggedFiles.length === 0) {
    return {
      triggered: false,
      triggers: [],
      flaggedFiles: [],
      testCoverage: {
        hasSameInstancePartialLoadAfterWrite: false,
        hasColumnOrPayloadInspection: false,
        hasPostRollbackPositiveEditControl: false,
        satisfied: false,
      },
      primaryBullet: '',
      auditBlock: '',
    };
  }

  const cov = evaluateSameInstanceWriteSetTests(tests);
  if (cov.satisfied) {
    return {
      triggered: false,
      triggers: [],
      flaggedFiles,
      testCoverage: cov,
      primaryBullet: '',
      auditBlock: '',
    };
  }

  const trigger = 'same_instance_read_after_write_payload_check';
  const bullet =
    `[partial-load-write-set-audit:${trigger}] ${flaggedFiles.slice(0, 2).join(', ')} restores a dirty-checking comparison baseline wholesale on rollback without per-key reconciliation against newly loaded/hydrated unmodified fields. Reconcile newly loaded fields into the restored baseline (preserving their hydrated values while excluding them from dirty writes), and add a same-instance test: (1) mutate field1 on partially loaded instance \`x\`, flush inside a transaction, lazy-load/hydrate unloaded field2 on the SAME \`x\` without editing it, then rollback; (2) on the next flush inspect the actual write payload/column set (not just statement count) to verify field1 is written and read-only field2 is EXCLUDED; (3) then deliberately edit \`x.field2\` and flush to verify field2 IS written.`;

  return {
    triggered: true,
    triggers: [trigger],
    flaggedFiles,
    testCoverage: cov,
    primaryBullet: bullet,
    auditBlock: bullet,
  };
}
