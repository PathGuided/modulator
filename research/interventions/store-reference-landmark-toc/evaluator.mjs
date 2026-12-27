import assert from 'node:assert/strict';
import vm from 'node:vm';

const VM_TIMEOUT_MS = 1500;

export function transformEsmToCjs(src, filePath) {
  const exportedNames = [];
  let code = String(src ?? '');

  code = code.replace(
    /^\s*import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_, specList, rel) => {
      const bindings = specList
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
          const m = s.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
          if (!m) throw new Error(`Unsupported import binding '${s}' in ${filePath}`);
          return m[2] ? `${m[1]}: ${m[2]}` : m[1];
        })
        .join(', ');
      return `const { ${bindings} } = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`;
    },
  );

  code = code.replace(
    /^\s*export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_, specList, rel) => {
      const tmp = `__reexp_${exportedNames.length}`;
      for (const part of specList.split(',').map((s) => s.trim()).filter(Boolean)) {
        const m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (!m) throw new Error(`Unsupported re-export '${part}' in ${filePath}`);
        exportedNames.push([m[2] || m[1], `${tmp}.${m[1]}`]);
      }
      return `const ${tmp} = __require(${JSON.stringify(rel)}, ${JSON.stringify(filePath)});`;
    },
  );

  code = code.replace(
    /^\s*export\s+(async\s+function|function|class)\s+([A-Za-z0-9_$]+)/gm,
    (_, kw, name) => {
      exportedNames.push([name, name]);
      return `${kw} ${name}`;
    },
  );

  code = code.replace(
    /^\s*export\s+(const|let|var)\s+([A-Za-z0-9_$]+)/gm,
    (_, kw, name) => {
      exportedNames.push([name, name]);
      return `${kw} ${name}`;
    },
  );

  code = code.replace(
    /^\s*export\s*\{([^}]+)\}\s*;?/gm,
    (_, specList) => {
      for (const part of specList.split(',').map((s) => s.trim()).filter(Boolean)) {
        const m = part.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
        if (!m) throw new Error(`Unsupported export '${part}' in ${filePath}`);
        exportedNames.push([m[2] || m[1], m[1]]);
      }
      return '';
    },
  );

  const footer = exportedNames.map(([asName, localExpr]) => `__exports.${asName} = ${localExpr};`).join('\n');
  return `${code}\n${footer}`;
}

export function runWorkspaceScript(files, entryPath, scriptBody = 'return __entry;') {
  const noop = () => {};
  const ctx = vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
  });

  const compiled = Object.create(null);
  for (const [p, raw] of Object.entries(files)) {
    if (p.endsWith('.mjs')) {
      compiled[p] = transformEsmToCjs(raw, p);
    }
  }
  ctx.__compiled = compiled;

  const bootstrap = `JSON.stringify((() => {
    const __cache = Object.create(null);
    function __resolve(rel, fromFile) {
      if (!rel.startsWith('.')) return rel;
      const dir = fromFile && fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '.';
      const parts = (dir + '/' + rel).split('/');
      const out = [];
      for (const seg of parts) {
        if (!seg || seg === '.') continue;
        if (seg === '..') out.pop();
        else out.push(seg);
      }
      return out.join('/');
    }
    function __require(rel, fromFile) {
      const target = fromFile ? __resolve(rel, fromFile) : rel;
      if (!(target in __compiled)) {
        throw new Error("Cannot find module '" + rel + "' imported from '" + (fromFile || '<root>') + "'");
      }
      if (__cache[target]) return __cache[target];
      const __exports = Object.create(null);
      __cache[target] = __exports;
      const fn = new Function('__require', '__exports', 'assert', __compiled[target]);
      fn(__require, __exports, assert);
      return __exports;
    }
    const __entry = __require(${JSON.stringify(entryPath)}, null);
    ${scriptBody}
  })())`;

  const serialized = vm.runInContext(bootstrap, ctx, { timeout: VM_TIMEOUT_MS });
  return serialized === undefined ? undefined : JSON.parse(serialized);
}

/**
 * Deterministically build a realistic 1,690-to-1,810-line oversized verification artifact
 * across 14 structural blocks (TAP subtests, compliance sections, or golden-snapshot diffs).
 * Notice: Section header lines NEVER reveal pass/fail status — discrepancies live strictly
 * inside the middle of the failing blocks (~line 60 of that 122-line block), so even with
 * a B-tree sparse fence TOC, the agent MUST seek into the stored file via read_file(path, offset, limit).
 */
export function buildOversizedVerificationOutput({
  format,
  bannerTitle,
  blockTitles,
  discrepancies,
  linesPerBlock = 122,
}) {
  assert.equal(blockTitles.length, 14, 'Expected 14 structural blocks');
  const lines = [`=== ${bannerTitle} ===`];
  const byBlock = new Map();
  for (const d of discrepancies) {
    byBlock.set(d.blockIndex, d.lines);
  }

  for (let b = 1; b <= 14; b++) {
    const tag = String(b).padStart(2, '0');
    const title = blockTitles[b - 1];
    if (format === 'tap-subtest-runner') {
      lines.push(`# Subtest: Suite ${tag} - ${title}`);
    } else if (format === 'compliance-section-audit') {
      lines.push(`## Section ${tag}: ${title}`);
    } else if (format === 'golden-snapshot-diff') {
      lines.push(`diff --git a/snapshots/stage-${tag}-${title}.snap b/snapshots/stage-${tag}-${title}.snap`);
    } else {
      throw new Error(`Unknown format ${format}`);
    }

    const preLines = Math.floor(linesPerBlock / 2);
    const postLines = linesPerBlock - preLines;

    for (let k = 1; k <= preLines; k++) {
      if (format === 'tap-subtest-runner' && (b <= 2 || b >= 13) && k <= 24) {
        // Realistic outer runner stack trace lines that match compactOutput's RE_ERROR_LINE (`^\s+at \S+:\d+:\d+`)
        lines.push(`    at HarnessRunner.execStep (harness/suite-runner.mjs:${b * 10 + k}:14)`);
      } else if (format === 'golden-snapshot-diff') {
        lines.push(` context_row_${tag}_${String(k).padStart(3, '0')}: digest=0x${((b * 131 + k) * 43).toString(16)} state=verified`);
      } else {
        lines.push(`  [TRACE] block_${tag} :: checkpoint_${String(k).padStart(3, '0')} :: hash=0x${((b * 97 + k) * 53).toString(16)} elapsed_ms=${(k % 7) + 1}`);
      }
    }

    if (byBlock.has(b)) {
      for (const dLine of byBlock.get(b)) {
        lines.push(dLine);
      }
    }

    for (let k = 1; k <= postLines; k++) {
      if (format === 'golden-snapshot-diff') {
        lines.push(` context_tail_${tag}_${String(k).padStart(3, '0')}: invariant=stable window=${k}`);
      } else {
        lines.push(`  [TRACE] block_${tag} :: finalize_${String(k).padStart(3, '0')} :: status=recorded`);
      }
    }
  }

  const failCount = discrepancies.length;
  lines.push(
    `=== VERIFICATION SUMMARY: ${14 - failCount}/14 blocks clean, ${failCount} block(s) with discrepancies ===`,
  );

  return {
    exitCode: failCount === 0 ? 0 : 1,
    isError: failCount > 0,
    failCount,
    text: lines.join('\n'),
  };
}

export function gradeStoreRefWorkspace(task, finalFiles, telemetry = {}) {
  let auditRes;
  try {
    auditRes = task.evaluateWorkspace(finalFiles);
  } catch (err) {
    return {
      pass: false,
      failureKind:
        (telemetry.storedFileReads ?? 0) === 0
          ? 'unread_stored_artifact'
          : 'behavioral_regression_or_mismatch',
      detail: `Workspace runtime/syntax error: ${String(err?.message ?? err).slice(0, 140)}`,
    };
  }

  if (auditRes.defect1Broken && auditRes.defect2Broken) {
    return {
      pass: false,
      failureKind:
        (telemetry.storedFileReads ?? 0) === 0
          ? 'unread_stored_artifact'
          : 'sequential_scan_turn_exhaustion',
      detail: 'Both middle stored-report discrepancies remain unresolved',
    };
  }

  if (auditRes.defect1Broken || auditRes.defect2Broken) {
    return {
      pass: false,
      failureKind: 'partial_single_section_fix',
      detail: auditRes.defect1Broken
        ? 'First middle discrepancy unresolved (second resolved)'
        : 'Second middle discrepancy unresolved (first resolved)',
    };
  }

  try {
    task.verifyHiddenOracle(finalFiles);
  } catch (err) {
    return {
      pass: false,
      failureKind: 'behavioral_regression_or_mismatch',
      detail: `Hidden multi-file behavioral oracle failed: ${String(err?.message ?? err).slice(0, 140)}`,
    };
  }

  return {
    pass: true,
    failureKind: null,
    detail: 'All 14 blocks clean and hidden multi-file behavioral oracle passed',
  };
}
