// $0-LLM External-Consumer Public Contract & Helper-Projection Audit
// (`external-consumer-contract-audit`, Study 32 prototype).
//
// Detects three task-agnostic sibling public-contract masking patterns (zero benchmark tokens):
//   1. `helper_projection_masks_top_level_shape`:
//      Tests unwrap a public entry-point return value through a fallback projection
//      (`res.foo ?? res`, `res.foo || res`, `res.get("foo", res)`, `getattr(res, "foo", res)`)
//      which passes regardless of whether the entry point returned the direct top-level object
//      or wrapped it inside an envelope.
//   2. `dts_vs_runtime_return_field_mismatch`:
//      A package's `.d.ts` declares top-level properties on a sibling exported function's return
//      interface/type that are absent from the runtime implementation's returned object keys.
//   3. `wrapped_json_wire_contract`:
//      A Go exported inspection/check function returns a wrapper struct with a single nested
//      `json:"..."` envelope field (or uninitialized `nil` slice marshaling to JSON `null`) while
//      tests never unmarshal and assert top-level JSON keys.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '__pycache__']);
const CODE_EXTS = new Set(['.mjs', '.js', '.cjs', '.ts', '.py', '.go']);

function walkFiles(cwd) {
  const files = [];
  const visit = (dir, depth = 0) => {
    if (depth > 4 || files.length > 120) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || SKIP_DIRS.has(ent.name)) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) visit(full, depth + 1);
      else if (ent.isFile() && (CODE_EXTS.has(extname(ent.name)) || ent.name.endsWith('.d.ts'))) {
        files.push(relative(cwd, full).split(sep).join('/'));
      }
    }
  };
  if (cwd && existsSync(cwd)) visit(cwd, 0);
  return files.sort();
}

function isTestPath(rel) {
  return /(?:^|\/)tests?\/|(?:_test|\.test|\.spec)\.(?:m?js|ts|py|go)$/i.test(rel);
}

const HELPER_UNWRAP_RE =
  /(?:\b([A-Za-z_]\w*)\.[A-Za-z_]\w*\s*(?:\?\?|\|\|)\s*\1\b|\b([A-Za-z_]\w*)\.get\s*\(\s*['"][A-Za-z_]\w*['"]\s*,\s*\2\s*\)|\bgetattr\s*\(\s*([A-Za-z_]\w*)\s*,\s*['"][A-Za-z_]\w*['"]\s*,\s*\3\s*\)|\bisinstance\s*\(\s*([A-Za-z_]\w*)\s*,\s*dict\s*\)\s*and\s*\4\[['"][A-Za-z_]\w*['"]\]|\b([A-Za-z_]\w*)\[['"][A-Za-z_]\w*['"]\]\s+if\s+isinstance\s*\(\s*\5\s*,\s*dict\s*\))/;

function checkHelperProjectionMasking(testEntries, prodEntries) {
  const flaggedTests = [];
  for (const tf of testEntries) {
    if (HELPER_UNWRAP_RE.test(tf.text)) {
      flaggedTests.push(tf.path);
    }
  }
  // Also check if prod returns `{ <subKey>: ... }` identically from two sibling exported functions
  // while `<spec>` or sibling names distinguish an operation (`compile*`/`migrate*`/`execute*`)
  // from a direct inspection (`audit*`/`inspect*`/`preview*`).
  let sharedWrapperProd = null;
  for (const pf of prodEntries) {
    if (pf.path.endsWith('.d.ts')) continue;
    const jsExports = [...pf.text.matchAll(/export\s+function\s+([A-Za-z_]\w*)\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/g)];
    if (jsExports.length >= 2) {
      const inspectFns = jsExports.filter(([_, name]) => /^(?:audit|inspect|preview|evaluate|check)/i.test(name));
      for (const [, fnName, body] of inspectFns) {
        if (/\breturn\s*\{\s*(?:[A-Za-z_]\w*(?:Report|Summary|Ledger|Digest))\s*(?::|,|\})/.test(body)) {
          sharedWrapperProd = { file: pf.path, fnName };
        }
      }
    }
    const pyDefs = [...pf.text.matchAll(/^def\s+([a-z_]\w*)\s*\([^)]*\)(?:\s*->[^:]+)?:\n((?:[ \t]+[^\n]*\n?)+)/gm)];
    if (pyDefs.length >= 2) {
      const inspectFns = pyDefs.filter(([_, name]) => /^(?:audit_|inspect_|preview_|evaluate_|check_)/.test(name));
      for (const [, fnName, body] of inspectFns) {
        if (/\breturn\s*\{\s*['"][a-z_]*(?:report|summary|ledger|digest)['"]\s*:/.test(body)) {
          sharedWrapperProd = { file: pf.path, fnName };
        }
      }
    }
  }

  if (flaggedTests.length === 0 && !sharedWrapperProd) return null;
  const targetDesc = sharedWrapperProd
    ? `${sharedWrapperProd.file} (\`${sharedWrapperProd.fnName}\`)`
    : flaggedTests.slice(0, 2).join(', ');
  return {
    trigger: 'helper_projection_masks_top_level_shape',
    bullet: `- [external-consumer-contract-audit:helper_projection_masks_top_level_shape] ${targetDesc} wraps or unwraps a sibling public entry point's return value via an envelope/fallback helper (\`res.sub ?? res\` or \`{"*_summary": ...}\`). Check \`SPEC.md\` for each sibling public entry point independently: verify whether standalone inspection/preview entry points must return the report/dataclass/object directly at the top level rather than inside an envelope, and assert direct top-level properties in an external-caller test without unwrapping helpers.`,
  };
}

function parseDtsInterfaces(dtsText) {
  const map = new Map();
  for (const m of dtsText.matchAll(/export\s+interface\s+([A-Za-z_]\w*)\s*\{([^}]*)\}/g)) {
    const fields = [...m[2].matchAll(/^\s*(?:readonly\s+)?([A-Za-z_]\w*)\??\s*:/gm)].map((x) => x[1]);
    if (fields.length > 0) map.set(m[1], fields);
  }
  const fnReturns = [];
  for (const m of dtsText.matchAll(/export\s+function\s+([A-Za-z_]\w*)\s*\([^)]*\)\s*:\s*([A-Za-z_]\w*)\s*;/g)) {
    if (map.has(m[2])) {
      fnReturns.push({ fnName: m[1], typeName: m[2], fields: map.get(m[2]) });
    }
  }
  return fnReturns;
}

function extractJsExportedFunctionBody(jsText, fnName) {
  const esc = fnName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`export\\s+(?:async\\s+)?function\\s+${esc}\\s*\\([^)]*\\)\\s*\\{`).exec(jsText);
  if (!m) return null;
  const openIdx = m.index + m[0].length - 1;
  let depth = 0;
  for (let i = openIdx; i < jsText.length; i++) {
    if (jsText[i] === '{') depth += 1;
    else if (jsText[i] === '}') {
      depth -= 1;
      if (depth <= 0) return jsText.slice(openIdx, i + 1);
    }
  }
  return jsText.slice(openIdx);
}

function checkDtsVsRuntimeMismatch(prodEntries, testEntries) {
  const dtsFiles = prodEntries.filter((p) => p.path.endsWith('.d.ts'));
  const jsFiles = prodEntries.filter((p) => /\.(?:m?js|cjs)$/.test(p.path));
  if (dtsFiles.length === 0 || jsFiles.length === 0) return null;

  const combinedJs = jsFiles.map((f) => f.text).join('\n');
  const combinedTests = testEntries.map((f) => f.text).join('\n');
  for (const dts of dtsFiles) {
    for (const fnRet of parseDtsInterfaces(dts.text)) {
      const fnBody = extractJsExportedFunctionBody(combinedJs, fnRet.fnName);
      // If `fnBody` delegates to a helper, also include any local helper body in the same file if needed;
      // check direct tests for top-level assertions on `fnRet.fnName` fields!
      const missingInFn = fnBody
        ? fnRet.fields.filter((field) => !new RegExp(`\\b${field}\\b`).test(fnBody))
        : fnRet.fields;
      const untestedDirectOnFn = fnRet.fields.filter(
        (field) =>
          !new RegExp(`\\b${fnRet.fnName}\\b[\\s\\S]{0,180}\\.${field}\\b`).test(combinedTests) &&
          !new RegExp(`\\.${field}\\b`).test(combinedTests),
      );
      const hasHelperMask = HELPER_UNWRAP_RE.test(combinedTests);
      // Flag when the exported function doesn't even exist yet, or its body omits declared return fields
      // without delegating to a helper that constructs them, OR tests never assert >=2 declared fields
      // on `fnRet.fnName`'s direct result!
      const directFnCallTestedAllFields = fnRet.fields.every((field) =>
        new RegExp(`(?:const|let|var)\\s+(\\w+)\\s*=\\s*${fnRet.fnName}\\s*\\([\\s\\S]{0,260}?\\1\\.${field}\\b|${fnRet.fnName}\\s*\\([^)]*\\)\\.${field}\\b`).test(
          combinedTests,
        ),
      );
      if (!fnBody || (missingInFn.length >= 2 && !directFnCallTestedAllFields) || hasHelperMask || untestedDirectOnFn.length >= 2) {
        if (directFnCallTestedAllFields && fnBody && !hasHelperMask) continue;
        return {
          trigger: 'dts_vs_runtime_return_field_mismatch',
          bullet: `- [external-consumer-contract-audit:dts_vs_runtime_return_field_mismatch] Public type declaration ${dts.path} declares \`${fnRet.fnName}(...): ${fnRet.typeName}\` with top-level fields \`${fnRet.fields.join(', ')}\`, but runtime \`${fnRet.fnName}\` or direct external-caller tests do not verify those top-level fields on \`${fnRet.fnName}(...)\`. Check \`SPEC.md\` and \`${dts.path}\` and assert every declared top-level property directly on \`${fnRet.fnName}(...)\`.`,
        };
      }
    }
  }
  return null;
}

function checkGoJsonWireContract(prodEntries, testEntries) {
  const goProd = prodEntries.filter((p) => p.path.endsWith('.go'));
  if (goProd.length === 0) return null;
  const goTests = testEntries.filter((p) => p.path.endsWith('_test.go')).map((t) => t.text).join('\n');

  for (const pf of goProd) {
    const wrapsVerdictStruct =
      /type\s+[A-Za-z_]\w*(?:Envelope|Wrapper|CheckOutput|InspectOutput)\s+struct\s*\{[^}]*json:"(?:verdict|report|summary)"/s.test(
        pf.text,
      ) ||
      /func\s+(?:Check|Inspect|Preview|Audit)[A-Za-z0-9_]*\s*\([^)]*\)\s*\(\s*\*?[A-Za-z_]\w*(?:Envelope|Wrapper)\b/.test(
        pf.text,
      );
    const checksTopLevelJsonUnmarshal =
      /\bjson\.Unmarshal\b/.test(goTests) && /\bmap\[string\]any\b|\bmap\[string\]interface\{\}/.test(goTests);
    if (wrapsVerdictStruct && !checksTopLevelJsonUnmarshal) {
      return {
        trigger: 'wrapped_json_wire_contract',
        bullet: `- [external-consumer-contract-audit:wrapped_json_wire_contract] ${pf.path} returns a wrapper struct with a nested JSON key on a standalone inspection/check entry point, and tests do not unmarshal JSON into \`map[string]any\` to verify top-level JSON wire keys and non-null empty slices (\`[]\`). Verify \`SPEC.md\`'s exact return type and top-level JSON wire shape with an external-caller \`json.Marshal\` -> \`json.Unmarshal\` test.`,
      };
    }
  }
  return null;
}

export function analyzeExternalConsumerContract({ cwd = null } = {}) {
  const rels = walkFiles(cwd);
  const prodEntries = [];
  const testEntries = [];
  for (const rel of rels) {
    let text = '';
    try {
      text = readFileSync(join(cwd, rel), 'utf8');
    } catch {
      continue;
    }
    if (isTestPath(rel)) testEntries.push({ path: rel, text });
    else prodEntries.push({ path: rel, text });
  }

  const findings = [
    checkHelperProjectionMasking(testEntries, prodEntries),
    checkDtsVsRuntimeMismatch(prodEntries, testEntries),
    checkGoJsonWireContract(prodEntries, testEntries),
  ].filter(Boolean);

  return {
    triggered: findings.length > 0,
    triggers: findings.map((f) => f.trigger),
    bullets: findings.map((f) => f.bullet),
    primaryBullet: findings[0]?.bullet ?? '',
  };
}

export const PRE_BUILD_EXTERNAL_CALLER_GUIDANCE = [
  '[external-consumer-contract-check] When a specification defines sibling public entry points (or public `.d.ts` / JSON wire types):',
  '1. Before modifying implementation internals or relying on existing test helpers, read `SPEC.md` (and any `.d.ts` / exported struct tags) for EVERY public entry point independently — do not assume sibling entry points share an internal wrapper/envelope return shape.',
  '2. Write and run a direct external-caller test importing only the public package entrypoint and asserting each sibling entry point\'s exact top-level return properties directly (never through fallback unwrapping helpers like `res.sub ?? res`, and verifying non-null empty JSON arrays `[]` where specified).',
].join('\n');
