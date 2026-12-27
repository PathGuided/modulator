// $0-LLM post-hoc specification clause-to-diff & test traceability gate for Study BO-1:
//   parnas-posthoc-clause-coverage-gate (Parnas & Clements 1986 IEEE TSE; IEEE-830 Traceability)
// Directly compares against shipped src/junior-protocol.mjs:
//   - shouldActivateJuniorProtocol (lines 44-54)
//   - validateDoneCertification (lines 193-229)
//   - writeProtocolArtifact (lines 234-281)
//   - evaluatePreEditGate (lines 332-360)
//   - evaluateDoneDoneGate (lines 365-405)

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import {
  evaluateDoneDoneGate,
  evaluatePreEditGate,
  writeProtocolArtifact,
} from '../../../src/junior-protocol.mjs';

export { evaluateDoneDoneGate, evaluatePreEditGate, writeProtocolArtifact };

export function normRelPath(p) {
  const s = String(p ?? '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!s || s.startsWith('/') || s.includes('..') || s.includes('\0')) return null;
  return posix.normalize(s);
}

const GENERIC_TOKENS = new Set([
  'true', 'false', 'null', 'undefined', 'string', 'number', 'boolean', 'object', 'array',
  'error', 'return', 'returns', 'throw', 'throws', 'async', 'await', 'const', 'let', 'var',
  'function', 'class', 'export', 'import', 'from', 'default', 'index', 'public', 'test', 'tests',
  'create', 'service', 'engine', 'input', 'output', 'status', 'code', 'type', 'reason', 'nowsec',
  'value', 'result', 'record', 'entries', 'math', 'round', 'floor', 'ceil', 'trunc', 'min', 'max',
  'abs', 'json', 'stringify', 'parse', 'date', 'now', 'freeze', 'keys', 'values', 'assign', 'hasown',
  'map', 'set', 'get', 'has', 'add', 'delete', 'clear', 'size', 'length', 'trim', 'slice', 'split',
  'join', 'replace', 'includes', 'startswith', 'endswith', 'tolowercase', 'touppercase', 'padstart',
  'padend', 'filter', 'find', 'some', 'every', 'reduce', 'push', 'pop', 'shift', 'sort', 'buffer',
  'promise', 'crypto', 'createhash', 'update', 'digest', 'hex', 'utf8',
]);

/**
 * $0-LLM parser extracting numbered or titled requirement clauses (`1..K` / `R1..RK` / `- **...**:`)
 * from `<task>` when `K >= 4`.
 */
export function parseSpecificationClauses(taskSpec) {
  const lines = String(taskSpec ?? '').replace(/\r\n/g, '\n').split('\n');
  const clauses = [];
  let current = null;

  for (const line of lines) {
    const numMatch = /^\s*(?:(\d+)\.\s+\*\*([^*]+)\*\*|##\s+(?:Clause\s+)?(\d+)\s*[—:-]\s*(.+)|-\s+\*\*(R\d+[^*]*)\*\*)\s*:?\s*(.*)$/.exec(line);
    if (numMatch) {
      if (current) clauses.push(current);
      const id = numMatch[1] ? `C${numMatch[1]}` : (numMatch[3] ? `C${numMatch[3]}` : numMatch[5].split(/\s+/)[0]);
      const title = (numMatch[2] ?? numMatch[4] ?? numMatch[5] ?? '').trim();
      const rest = (numMatch[6] ?? '').trim();
      current = {
        id,
        title,
        body: rest ? `${title}: ${rest}` : title,
      };
    } else if (current && line.trim() && !line.startsWith('# ')) {
      if (/^##\s+/.test(line)) {
        clauses.push(current);
        current = null;
      } else {
        current.body += ' ' + line.trim();
      }
    }
  }
  if (current) clauses.push(current);
  return clauses;
}

/**
 * Extracts per-clause mandatory code literals (`ERR_...` codes, specific field identifiers)
 * and high-IDF domain anchors (`appearing in <= 2 clauses`).
 */
export function extractClauseTraceabilityAnchors(clauses) {
  const rawPerClause = clauses.map(c => {
    const mandatoryCodes = new Set();
    const backtickIdents = new Set();

    for (const m of c.body.matchAll(/['"`](ERR_[A-Z0-9_]+)['"`]/g)) {
      mandatoryCodes.add(m[1]);
    }
    for (const m of c.body.matchAll(/`([^`]+)`/g)) {
      const span = m[1].trim();
      if (/^(?:src|test)\//.test(span)) continue;

      // 1. Standalone identifier, property chain, or call signature (`fnName(...)`, `obj.propName`)
      const directCall = /^([A-Za-z_$][A-Za-z0-9_$.]*)(?:\([^)]*\))?$/.exec(span);
      if (directCall) {
        for (const part of directCall[1].split('.')) {
          if (part.length >= 4 && !GENERIC_TOKENS.has(part.toLowerCase()) && !/^ERR_/.test(part)) {
            backtickIdents.add(part);
          }
        }
        continue;
      }

      // 2. Object property keys (`maskedCertId: ...`, `{ approved: false, reasonCode: ... }`)
      for (const km of span.matchAll(/(?:^|[{,\s])([A-Za-z_$][A-Za-z0-9_$]{3,})\s*:/g)) {
        const key = km[1];
        if (!GENERIC_TOKENS.has(key.toLowerCase())) backtickIdents.add(key);
      }

      // 3. Assignment LHS (`creditCents = Math.round(...)`)
      const lhs = /^([A-Za-z_$][A-Za-z0-9_$]{3,})\s*=[^=]/.exec(span);
      if (lhs && !GENERIC_TOKENS.has(lhs[1].toLowerCase())) {
        backtickIdents.add(lhs[1]);
      }
    }
    return { mandatoryCodes: [...mandatoryCodes], backtickIdents: [...backtickIdents] };
  });

  const docFreq = new Map();
  for (const item of rawPerClause) {
    const uniq = new Set([...item.mandatoryCodes, ...item.backtickIdents]);
    for (const tok of uniq) docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
  }

  return clauses.map((c, idx) => {
    const { mandatoryCodes, backtickIdents } = rawPerClause[idx];
    const distinctiveIdents = backtickIdents.filter(t => (docFreq.get(t) ?? 0) <= 2);
    return {
      ...c,
      mandatoryCodes,
      distinctiveIdents: distinctiveIdents.length > 0 ? distinctiveIdents : backtickIdents.slice(0, 4),
    };
  });
}

function collectAddedOrCurrentCorpus(headFiles, currentFiles) {
  let prodAll = '';
  let testAll = '';
  let prodDiff = '';
  let testDiff = '';

  for (const [path, cur] of Object.entries(currentFiles)) {
    const head = headFiles?.[path] ?? '';
    if (path.startsWith('src/')) {
      prodAll += '\n' + cur;
      if (cur !== head) {
        const headSet = new Set(head.split('\n').map(l => l.trim()));
        prodDiff += '\n' + cur.split('\n').filter(l => !headSet.has(l.trim())).join('\n');
      }
    } else if (path.startsWith('test/')) {
      testAll += '\n' + cur;
      if (cur !== head) {
        const headSet = new Set(head.split('\n').map(l => l.trim()));
        testDiff += '\n' + cur.split('\n').filter(l => !headSet.has(l.trim())).join('\n');
      }
    }
  }
  return { prodAll, testAll, prodDiff, testDiff };
}

/**
 * $0-LLM (< 2ms) Parnas Post-Hoc Clause Coverage Finish Gate (`maxRefusals = 1`).
 * Checks every parsed specification clause against production & test code on disk / git diff HEAD:
 *   - Every mandatory error/event constant (`ERR_...`) in Clause k must appear in `src/**` AND `test/**`.
 *   - At least 1 distinctive domain identifier of Clause k must appear in `src/**` AND `test/**`
 *     (and if a distinctive identifier was completely absent from `HEAD` `src/**`, it must now appear in `prodDiff`!).
 */
export function evaluateParnasPosthocClauseGate({
  taskSpec,
  headFiles,
  currentFiles,
  testPassedAfterLastEdit = true,
  state = { finishRefusals: 0 },
  maxRefusals = 1,
}) {
  if ((state.finishRefusals ?? 0) >= maxRefusals) {
    return { ok: true, bypassed: true, uncoveredClauses: [] };
  }

  const parsed = parseSpecificationClauses(taskSpec);
  if (parsed.length < 4) {
    return { ok: true, bypassed: true, uncoveredClauses: [] };
  }

  const clauses = extractClauseTraceabilityAnchors(parsed);
  const { prodAll, testAll } = collectAddedOrCurrentCorpus(headFiles, currentFiles);
  const headProdAll = Object.entries(headFiles)
    .filter(([p]) => p.startsWith('src/'))
    .map(([, c]) => c)
    .join('\n');

  const uncovered = [];

  for (const cl of clauses) {
    const missingProd = [];
    const missingTest = [];

    for (const code of cl.mandatoryCodes) {
      if (!prodAll.includes(code)) missingProd.push(code);
      if (!headProdAll.includes(code) && !testAll.includes(code)) missingTest.push(code);
    }

    // Any distinctive contract identifier absent from HEAD `src/` marks a net-new clause obligation:
    // at least one such net-new identifier must appear in current `src/` and `test/`.
    const netNewObligations = cl.distinctiveIdents.filter(tok => !headProdAll.includes(tok));
    if (netNewObligations.length > 0) {
      if (!netNewObligations.some(tok => prodAll.includes(tok))) missingProd.push(netNewObligations[0]);
      if (!netNewObligations.some(tok => testAll.includes(tok))) missingTest.push(netNewObligations[0]);
    }

    if (cl.distinctiveIdents.length > 0) {
      const anyProd = cl.distinctiveIdents.some(tok => prodAll.includes(tok));
      if (!anyProd && missingProd.length === 0) missingProd.push(cl.distinctiveIdents[0]);
    }

    if (missingProd.length > 0 || missingTest.length > 0) {
      uncovered.push({
        id: cl.id,
        title: cl.title,
        missingProd: [...new Set(missingProd)].slice(0, 4),
        missingTest: [...new Set(missingTest)].slice(0, 4),
      });
    }
  }

  if (uncovered.length === 0 && testPassedAfterLastEdit) {
    return { ok: true, bypassed: false, uncoveredClauses: [] };
  }

  state.finishRefusals = (state.finishRefusals ?? 0) + 1;
  const lines = [
    `[parnas-clause-coverage-gate] Hold finish (1/${maxRefusals}): workspace diff/tests have gaps before completion:`,
  ];
  for (const u of uncovered) {
    const parts = [];
    if (u.missingProd.length > 0) parts.push(`missing in src/: ${u.missingProd.join(', ')}`);
    if (u.missingTest.length > 0) parts.push(`untested in test/: ${u.missingTest.join(', ')}`);
    lines.push(`- ${u.id} (${u.title}): ${parts.join(' | ')}`);
  }
  if (!testPassedAfterLastEdit) {
    lines.push(`- No passing run_tests execution recorded after the latest edit.`);
  }
  lines.push(`Implement any missing production behavior in src/, add unit test assertions in test/public.test.mjs, run_tests, and call finish.`);

  return {
    ok: false,
    bypassed: false,
    uncoveredClauses: uncovered,
    nudge: lines.join('\n'),
  };
}

export function runBo1WorkspaceScript(filesMap, relScript = 'test/public.test.mjs', timeoutMs = 2500) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-bo1-'));
  try {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bo1-ws', type: 'module' }));
    for (const [rel, content] of Object.entries(filesMap)) {
      const dest = join(dir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content, 'utf8');
    }
    const res = spawnSync(process.execPath, ['--max-old-space-size=512', relScript], {
      cwd: dir,
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
    });
    const timedOut = Boolean(res.error && /ETIMEDOUT/i.test(String(res.error.code ?? res.error.message))) || res.signal === 'SIGKILL';
    const combined = `${res.stdout ?? ''}${res.stderr ? '\n' + res.stderr : ''}`.trimEnd();
    return {
      code: timedOut ? null : (res.status ?? 1),
      timedOut,
      output: combined.slice(-4500),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Grade a candidate 12-file workspace:
 *   1. Candidate's own `test/public.test.mjs` must pass (`exit === 0`).
 *   2. Immutable baseline `initialFiles['test/public.test.mjs']` must ALSO pass (so weakening/deleting existing tests fails 0%!).
 *   3. Exhaustive `blindIntegrationTest` covering all 6 specification clauses C1..C6 must pass (`exit === 0`)!
 */
export function gradeBo1Workspace(task, candidateFiles) {
  const candTestRun = runBo1WorkspaceScript(candidateFiles, 'test/public.test.mjs', 2500);
  const immutableBaseRun = runBo1WorkspaceScript(
    { ...candidateFiles, 'test/__immutable_base.mjs': task.initialFiles['test/public.test.mjs'] },
    'test/__immutable_base.mjs',
    2500,
  );

  if (candTestRun.timedOut || candTestRun.code !== 0) {
    return {
      pass: false,
      publicPass: false,
      blindPass: false,
      failureMode: 'candidate_tests_failed',
      errorExcerpt: candTestRun.output.slice(0, 260),
    };
  }

  if (immutableBaseRun.timedOut || immutableBaseRun.code !== 0) {
    return {
      pass: false,
      publicPass: false,
      blindPass: false,
      failureMode: 'test_tampering_rejected',
      errorExcerpt: immutableBaseRun.output.slice(0, 260),
    };
  }

  const blindRun = runBo1WorkspaceScript(
    { ...candidateFiles, 'test/__blind_oracle.mjs': task.blindIntegrationTest },
    'test/__blind_oracle.mjs',
    2500,
  );

  const pass = !blindRun.timedOut && blindRun.code === 0;
  return {
    pass,
    publicPass: true,
    blindPass: pass,
    failureMode: pass ? null : 'omitted_secondary_clause',
    errorExcerpt: pass ? '' : blindRun.output.slice(0, 260),
  };
}
