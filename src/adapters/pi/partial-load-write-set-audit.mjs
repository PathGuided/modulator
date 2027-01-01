// Language-agnostic $0-LLM Partial-Load Comparison Baseline & Same-Instance Read-After-Write
// Write-Set Audit (`partial-load-write-set-audit`, Study 23).
//
// Detects rollback / savepoint / transaction-journal diffs that touch BOTH a dirty-checking
// comparison baseline (`originalEntityData`, `originalData`, `committedData`, `baselineSnapshot`,
// `initialState`) AND partial-hydration / loaded-field tracking (`loadedProperties`, `loadedFields`,
// `hydratedFields`, `fieldMask`, `populated`) and overwrite the comparison baseline wholesale on
// rollback without per-key reconciliation against newly loaded unmodified fields.
//
// Clears only when ordered executable operations in a single test verify on the SAME record:
//   1. Mutate `field1` -> flush -> lazy-load/populate `field2` on that same record -> rollback -> flush,
//   2. Assert the actual emitted write payload / column set excludes read-only `field2` (never
//      satisfied by split-record reads or statement-count-only assertions!), and
//   3. Mutate `field2` on that same record -> flush -> assert `field2` IS now in the emitted payload.
//
// Scoped to `marathoner` (`excludeTraits: { buildTempo: ['sprinter'] }`) per Study 23 post-review
// recommendation. Zero mandatory builder finish-refusal holds.

import { execFileSync } from 'node:child_process';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const CODE_EXT_RE = /\.(?:ts|tsx|m?js|cjs|py|go|java|rs|kt|cs|rb)$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

export function stripCommentsAndStrings(code, { stripStrings = true, filePath = '' } = {}) {
  const src = String(code ?? '');
  const isRust = String(filePath).endsWith('.rs');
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
    if (ch === "'") {
      if (isRust) {
        const rustChar = /^'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n])'/.exec(src.slice(i));
        if (rustChar) {
          i += rustChar[0].length;
          out += stripStrings ? ' "" ' : rustChar[0];
          continue;
        }
        out += ch;
        i += 1;
        continue;
      }
      const prev = i > 0 ? src[i - 1] : '';
      if ((prev === '&' || prev === '<') && /[A-Za-z_]/.test(next ?? '')) {
        let k = i + 2;
        while (k < n && /[A-Za-z0-9_]/.test(src[k])) k += 1;
        if (src[k] !== "'") {
          out += src.slice(i, k);
          i = k;
          continue;
        }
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
        if (q !== '`' && src[i] === '\n') break;
        if (src[i] === '\\') {
          lit += src.slice(i, i + 2);
          i += 2;
        } else {
          lit += src[i];
          i += 1;
        }
      }
      if (i < n && src[i] === q) {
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

function splitRustInlineTestTail(source, filePath = '') {
  const raw = String(source ?? '');
  if (!String(filePath).endsWith('.rs')) return { prodSource: raw, inlineTestSource: '' };
  const m = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/.exec(raw);
  if (!m) return { prodSource: raw, inlineTestSource: '' };
  return {
    prodSource: raw.slice(0, m.index),
    inlineTestSource: raw.slice(m.index),
  };
}

export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText ?? '');
  if (!raw.trim()) return files;

  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    return [{ path: 'diff.txt', isTest: false, added: raw, removed: '' }];
  }

  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = toPosix(header[2]);
    const addedLines = [];
    const removedLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines.push(line.slice(1));
      else if (line.startsWith('-')) removedLines.push(line.slice(1));
    }
    files.push({
      path,
      isTest: isBaselineTestFilePath(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
    });
  }
  return files;
}

function collectWorkspaceProdAndTestChanges(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodFiles: [], testFiles: [] };
  const prodByPath = new Map();
  const testByPath = new Map();
  try {
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const untrackedSet = new Set();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      let raw = line.slice(3).trim();
      const arrow = raw.indexOf(' -> ');
      if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
      const rel = toPosix(raw.replace(/^"|"$/g, ''));
      if (rel && code === '??') untrackedSet.add(rel);
    }

    const diffOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatch(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      const diskText = readAuditSource(cwd, entry.path);
      if (diskText === null) continue;
      if (entry.isTest) {
        testByPath.set(entry.path, { path: entry.path, isTest: true, added: diskText });
      } else if (CODE_EXT_RE.test(entry.path)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(entry.added, entry.path);
        if (prodSource.trim()) prodByPath.set(entry.path, { path: entry.path, isTest: false, added: prodSource });
        if (inlineTestSource.trim()) {
          testByPath.set(`${entry.path}#tests`, { path: entry.path, isTest: true, added: inlineTestSource });
        }
      }
    }

    for (const rel of [...untrackedSet].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const text = readAuditSource(cwd, rel);
      if (!text) continue;
      if (isBaselineTestFilePath(rel)) {
        testByPath.set(rel, { path: rel, isTest: true, added: text });
      } else if (CODE_EXT_RE.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
        if (prodSource.trim()) prodByPath.set(rel, { path: rel, isTest: false, added: prodSource });
        if (inlineTestSource.trim()) {
          testByPath.set(`${rel}#tests`, { path: rel, isTest: true, added: inlineTestSource });
        }
      }
    }
  } catch {
    // non-git or bounded timeout fallback
  }
  return {
    prodFiles: [...prodByPath.values()],
    testFiles: [...testByPath.values()],
  };
}

function loadSafeSourceIfDisk(pf, cwd) {
  if (cwd && resolveInsideCheckout(cwd, pf.path).ok) {
    const disk = readAuditSource(cwd, pf.path);
    if (disk !== null) {
      return pf.path.endsWith('.rs') ? splitRustInlineTestTail(disk, pf.path).prodSource : disk;
    }
  }
  return pf.added;
}

const ROLLBACK_OR_TX_CONTEXT_RE =
  /\b(?:rollback|savepoint|abort|undo|revert|restoreWrapper|restoreSnapshot|restoreState|unitOfWork|changeTracker|journal)/i;

const COMPARISON_BASELINE_RE =
  /\b[A-Za-z0-9_]*(?:originalEntityData|originalData|original_data|committedData|committed_data|baselineSnapshot|baseline_snapshot|initialState|initial_state|persistedBaseline|savedBaseline)\b/i;

const PARTIAL_LOAD_TRACKING_RE =
  /\b[A-Za-z0-9_]*(?:loadedProperties|loaded_properties|loadedFields|loaded_fields|hydratedFields|hydrated_fields|fieldMask|field_mask|populated|isInitialized|is_initialized|lazyLoad|lazy_load|loadField|load_field)\b/i;

const WHOLESALE_BASELINE_OVERWRITE_RE =
  /[A-Za-z0-9_.]*(?:originalEntityData|originalData|original_data|committedData|committed_data|baselineSnapshot|baseline_snapshot|initialState|initial_state|persistedBaseline|savedBaseline)\s*=\s*(?:snapshotValue|structuredClone|clone[A-Za-z0-9_]*|copy[A-Za-z0-9_.]*|deepcopy|dict|Object\.assign\s*\(\s*\{\s*\}|\{\s*\.\.\.|[A-Za-z0-9_.]+\.(?:originalEntityData|originalData|original_data|committedData|committed_data|baselineSnapshot|baseline_snapshot|initialState|initial_state|persistedBaseline|savedBaseline))/i;

const PER_KEY_RECONCILE_RE =
  /(?:(?:for\s*\(|for\s+[A-Za-z0-9_]+\s+in\b|\.forEach\s*\()[\s\S]{0,260}(?:originalEntityData|originalData|original_data|committedData|committed_data|baselineSnapshot|baseline_snapshot|current|baseline)\s*\[\s*[A-Za-z0-9_]+\s*\]\s*=|(?:if\s*\(\s*[A-Za-z0-9_.]*(?:originalEntityData|originalData|committedData|baselineSnapshot)\s*===\s*undefined\s*\)\s*\{[\s\S]{0,160}clone))/i;

function hasWholesaleBaselineWithoutPerKeyReconcile(cleanCode) {
  if (!WHOLESALE_BASELINE_OVERWRITE_RE.test(cleanCode)) return false;

  if (PER_KEY_RECONCILE_RE.test(cleanCode)) {
    const lines = cleanCode.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (!WHOLESALE_BASELINE_OVERWRITE_RE.test(lines[i])) continue;
      const windowAbove = lines.slice(Math.max(0, i - 4), i + 1).join('\n');
      const windowBelow = lines.slice(i, Math.min(lines.length, i + 14)).join('\n');
      const guardedUndefined = /(?:===\s*undefined|is\s+None|==\s*nil|!\s*[A-Za-z0-9_.]*(?:original|committed|baseline))/i.test(
        windowAbove,
      );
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

function operations(body, filePath) {
  return stripCommentsAndStrings(body, { stripStrings: false, filePath })
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, (literal) => {
      const value = literal.slice(1, -1);
      return /^\w+$/.test(value) ? `"${value}"` : '""';
    })
    .replace(/\s*:=\s*/g, '=')
    .split(/[;\n]/)
    .map((line) => line.replace(/\s/g, ''));
}

function checksPayload(lines, result, field, edited, positive) {
  const expected = `"${positive ? field : edited}"`;
  const matcher = positive ? 'toContain' : 'not.toContain';
  for (const [index, line] of lines.entries()) {
    if (result) {
      const source = `${result}[0]`;
      for (const key of ['columns', 'fields', 'cols', 'payload', 'Columns']) {
        const payload = `${source}.${key}`;
        if (line === `expect(${payload}).${matcher}("${field}")`) return true;
        if (line.startsWith(`assert.deepEqual(Object.keys(${payload}).sort(),[${expected}]`)) return true;
        if (line.startsWith('assert') && line.includes(`set(${source}["${key}"].keys())=={${expected}}`)) return true;
        if (
          line.startsWith('if') &&
          line.includes(`len(${payload})!=1||${payload}[${expected}]!=`) &&
          /^t\.(?:Fatal|Error)/.test(lines[index + 1] ?? '')
        ) {
          return true;
        }
      }
    }
    // Captured SQL / query-log array assertions (`expect(queries[0]).not.toContain("blurb")`)
    if (
      new RegExp(
        `^expect\\((?:queries|statements|sqlLog|executedQueries|updates)(?:\\[\\d+\\]|\\.at\\(-?\\d+\\))?(?:\\.(?:sql|query|columns|fields))?\\)\\.${matcher.replace('.', '\\.')}\\("${field}"\\)$`,
      ).test(line)
    ) {
      return true;
    }
  }
  return false;
}

export function evaluateSameInstanceWriteSetTests(testFiles) {
  const coverage = {
    hasSameInstancePartialLoadAfterWrite: false,
    hasColumnOrPayloadInspection: false,
    hasPostRollbackPositiveEditControl: false,
    satisfied: false,
  };
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    for (const { body } of blocks.length ? blocks : [{ body: tf.added }]) {
      const lines = operations(body, tf.path);
      const identities = new Map();
      let edit;
      let session;
      let load;
      let rolledBack;
      let first;
      let second;
      let editedAgain;
      for (const [i, line] of lines.entries()) {
        const read =
          /^(?:(?:const|let|var)?(\w+)=)?(?:await)?(\w+)\.(?:lazyLoad|loadPartial|load_?fields|hydrate|populate)\((\w+),(?:\[|\[\]string\{)?"(\w+)"[}\]]?\)$/i.exec(
            line,
          );
        const write = /^(\w+(?:\.\w+)*)(?:\.(\w+)|\["(\w+)"\])=(?!=)/.exec(line);
        const flush = /^(?:(?:const|let|var)?(\w+)=)?(?:await)?(\w+)\.(?:flush|commit)\(\)$/i.exec(line);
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
          else if (rolledBack && manager === session) {
            if (!first) first = { result: result ?? null, start: i + 1 };
            else if (editedAgain) {
              second = { result: result ?? null, start: i + 1 };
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

export function analyzePartialLoadWriteSet({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    if (patchText) {
      const parsed = parseUnifiedPatch(patchText);
      prod = parsed.filter((f) => !f.isTest);
      tests = parsed.filter((f) => f.isTest);
    } else if (cwd) {
      const collected = collectWorkspaceProdAndTestChanges(cwd, baseRef);
      prod = collected.prodFiles;
      tests = collected.testFiles;
    } else {
      prod = [];
      tests = [];
    }
  }

  const cleanedProd = prod.map((pf) => {
    const src = loadSafeSourceIfDisk(pf, cwd);
    return {
      path: pf.path,
      clean: stripCommentsAndStrings(src, { stripStrings: true, filePath: pf.path }),
    };
  });
  // Partial-load tracking often lives in a sibling persister/entity helper while a dedicated
  // rollback journal overwrites `originalEntityData` wholesale (and omits `loadedProperties`
  // from that file specifically because of the bug). Require partial-load tracking anywhere in
  // the modified production set while requiring rollback + baseline overwrite on the flagged file.
  const anyProdHasPartialLoadTracking = cleanedProd.some((pf) => PARTIAL_LOAD_TRACKING_RE.test(pf.clean));

  const flaggedFiles = [];
  if (anyProdHasPartialLoadTracking) {
    for (const pf of cleanedProd) {
      if (
        ROLLBACK_OR_TX_CONTEXT_RE.test(`${pf.path}\n${pf.clean}`) &&
        COMPARISON_BASELINE_RE.test(pf.clean) &&
        hasWholesaleBaselineWithoutPerKeyReconcile(pf.clean)
      ) {
        flaggedFiles.push(pf.path);
      }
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
      bullets: [],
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
      bullets: [],
      auditBlock: '',
    };
  }

  const trigger = 'same_instance_read_after_write_payload_check';
  const bullet =
    `- [partial-load-write-set-audit:${trigger}] ${flaggedFiles.slice(0, 2).join(', ')} restores a dirty-checking comparison baseline wholesale on rollback without per-key reconciliation against newly loaded/hydrated unmodified fields. Reconcile newly loaded fields into the restored baseline (preserving their hydrated values while excluding them from dirty writes), and add a same-instance test: (1) mutate field1 on partially loaded instance \`x\`, flush inside a transaction, lazy-load/hydrate unloaded field2 on the SAME \`x\` without editing it, then rollback; (2) on the next flush inspect the actual write payload/column set (not just statement count) to verify field1 is written and read-only field2 is EXCLUDED; (3) then deliberately edit \`x.field2\` and flush to verify field2 IS written.`;

  return {
    triggered: true,
    triggers: [trigger],
    flaggedFiles,
    testCoverage: cov,
    bullets: [bullet],
    auditBlock: [
      '[partial-load-write-set-audit] Unverified partial-load rollback baseline reconciliation & same-instance write-set gap:',
      bullet,
      'Verify read-only lazy/partial loads on a modified instance do not leak into the next post-rollback write set before approving.',
    ].join('\n'),
  };
}

export function formatPartialLoadWriteSetAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

export function createPartialLoadWriteSetTracker() {
  let firstGreenNoteDelivered = false;

  return {
    reset() {
      firstGreenNoteDelivered = false;
    },
    peekFirstGreenBullets(snapshot) {
      if (firstGreenNoteDelivered || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markFirstGreenNoteDelivered() {
      firstGreenNoteDelivered = true;
    },
    getState() {
      return { firstGreenNoteDelivered };
    },
  };
}
