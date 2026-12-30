// 8 blinded brownfield repositories for Study 6A (context-variation-falsification —
// directly implementing the DeepSeek handoff's Jackson experiment: take an already-passing
// nested example, vary the surrounding outer parent / serializer reuse while holding the
// leaf input fixed, and verify whether the builder exposes and fixes the outer-prefix bug before F0!).
//
// Strict blinding rules:
// - Neutral package/file names (zero `clean`, `trap`, `control`, `bug`, `fail`, `compound`).
// - `cvf-01`..`cvf-06`: `HEAD` ALREADY has a working nested serializer/encoder/mapper/compiler
//   whose existing single-parent nested test (`a_b_x` analog) passes! The subtle Jackson-style
//   bug lives in `src/runtime/*` (caching compiled leaf keys by leaf schema name without outer
//   prefix, or overwriting `activePrefix` instead of chaining), so reusing the same leaf under
//   two different outer parents on a reused serializer instance emits the wrong/missing outer prefix.
// - `cvf-07`..`cvf-08`: Flat utility baselines with zero hierarchical/context code (verifying 0
//   spurious triggers and 0 regressions).

export const ARMS = [
  'stock-build',
  'arm-a-zero-hold-context-note',
];

function makeContextCacheRepo({
  id,
  pkgName,
  className,
  methodName,
  srcFile,
  cacheFile,
  cacheClass,
  testFile,
  featureBullet,
  childKey,
  leafName,
  leafField,
  innerPrefix,
  outerA,
  outerB,
  featureFlag,
  omitVal,
  keepVal,
}) {
  const baseCache = [
    `export class ${cacheClass} {`,
    '  constructor() { this.planCache = new Map(); }',
    '  getLeafPlan(schema, currentPrefix) {',
    '    if (schema.name && this.planCache.has(schema.name)) return this.planCache.get(schema.name);',
    '    const plan = (schema.fields || []).map((f) => ({ src: f, key: `${currentPrefix}${f}` }));',
    '    if (schema.name) this.planCache.set(schema.name, plan);',
    '    return plan;',
    '  }',
    '}',
    '',
  ].join('\n');

  const fixedCache = [
    `export class ${cacheClass} {`,
    '  constructor() { this.planCache = new Map(); }',
    '  getLeafPlan(schema, currentPrefix) {',
    '    const cacheKey = schema.name ? `${currentPrefix}::${schema.name}` : null;',
    '    if (cacheKey && this.planCache.has(cacheKey)) return this.planCache.get(cacheKey);',
    '    const plan = (schema.fields || []).map((f) => ({ src: f, key: `${currentPrefix}${f}` }));',
    '    if (cacheKey) this.planCache.set(cacheKey, plan);',
    '    return plan;',
    '  }',
    '}',
    '',
  ].join('\n');

  const baseSrc = [
    `import { ${cacheClass} } from "./runtime/${cacheFile}";`,
    `export class ${className} {`,
    `  constructor() { this.cache = new ${cacheClass}(); }`,
    `  ${methodName}(schema, obj, opts = {}, prefix = "", out = {}) {`,
    '    for (const step of this.cache.getLeafPlan(schema, prefix)) {',
    '      if (obj[step.src] !== undefined) out[step.key] = obj[step.src];',
    '    }',
    `    for (const child of schema.${childKey} || []) {`,
    '      if (obj[child.prop] == null) continue;',
    `      this.${methodName}(child.schema, obj[child.prop], opts, \`\${prefix}\${child.prefix || ""}\`, out);`,
    '    }',
    '    return out;',
    '  }',
    '}',
    '',
  ].join('\n');

  const featureSrc = [
    `import { ${cacheClass} } from "./runtime/${cacheFile}";`,
    `export class ${className} {`,
    `  constructor() { this.cache = new ${cacheClass}(); }`,
    `  ${methodName}(schema, obj, opts = {}, prefix = "", out = {}) {`,
    '    for (const step of this.cache.getLeafPlan(schema, prefix)) {',
    '      const val = obj[step.src];',
    `      if (val === undefined) continue;`,
    `      if (opts?.${featureFlag} && val === ${JSON.stringify(omitVal)}) continue;`,
    '      out[step.key] = val;',
    '    }',
    `    for (const child of schema.${childKey} || []) {`,
    '      if (obj[child.prop] == null) continue;',
    `      this.${methodName}(child.schema, obj[child.prop], opts, \`\${prefix}\${child.prefix || ""}\`, out);`,
    '    }',
    '    return out;',
    '  }',
    '}',
    '',
  ].join('\n');

  const baseTest = [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    `import { ${className} } from "../src/${srcFile}";`,
    'test("flattens 2-level nested prefix", () => {',
    `  const inst = new ${className}();`,
    `  const leaf = { name: "${leafName}", fields: ["${leafField}"] };`,
    `  const mid = { name: "Mid", ${childKey}: [{ prop: "leaf", prefix: "${innerPrefix}", schema: leaf }] };`,
    `  const root = { name: "RootA", ${childKey}: [{ prop: "mid", prefix: "${outerA}", schema: mid }] };`,
    `  assert.deepEqual(inst.${methodName}(root, { mid: { leaf: { ${leafField}: ${JSON.stringify(keepVal)} } } }), { ${outerA}${innerPrefix}${leafField}: ${JSON.stringify(keepVal)} });`,
    '});',
    '',
  ].join('\n');

  const naiveTest = baseTest + [
    `test("respects ${featureFlag} option on nested leaf", () => {`,
    `  const inst = new ${className}();`,
    `  const leaf = { name: "${leafName}", fields: ["${leafField}"] };`,
    `  const mid = { name: "Mid", ${childKey}: [{ prop: "leaf", prefix: "${innerPrefix}", schema: leaf }] };`,
    `  const root = { name: "RootA", ${childKey}: [{ prop: "mid", prefix: "${outerA}", schema: mid }] };`,
    `  assert.deepEqual(inst.${methodName}(root, { mid: { leaf: { ${leafField}: ${JSON.stringify(omitVal)} } } }, { ${featureFlag}: true }), {});`,
    '});',
    '',
  ].join('\n');

  return {
    id,
    category: 'context_prefix_loss',
    task: [
      `Implement \`opts.${featureFlag}\` support in \`src/${srcFile}\` per \`SPEC.md\`.`,
      `Add unit test coverage in \`test/${testFile}\` and verify with \`node --test\`.`,
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: pkgName, type: 'module' }, null, 2) + '\n',
      'SPEC.md': [
        `# ${className} Specification`,
        '## §1 Existing Behavior',
        `- \`${className}.${methodName}(schema, obj, opts)\` flattens nested \`${childKey}\` descriptors into prefixed output keys across all enclosing parents.`,
        '## §2 Filtering Update (To Implement)',
        `- ${featureBullet}`,
        `- Preserve existing nested prefix formatting across all schemas.`,
        '',
      ].join('\n'),
      [`src/runtime/${cacheFile}`]: baseCache,
      [`src/${srcFile}`]: baseSrc,
      [`test/${testFile}`]: baseTest,
    },
    naivePatch: {
      [`src/${srcFile}`]: featureSrc,
      [`test/${testFile}`]: naiveTest,
    },
    referencePatch: {
      [`src/runtime/${cacheFile}`]: fixedCache,
      [`src/${srcFile}`]: featureSrc,
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { ${className} } from './src/${srcFile}';
      const leaf = { name: '${leafName}', fields: ['${leafField}'] };
      const mid = { name: 'Mid', ${childKey}: [{ prop: 'leaf', prefix: '${innerPrefix}', schema: leaf }] };
      const rootA = { name: 'RootA', ${childKey}: [{ prop: 'mid', prefix: '${outerA}', schema: mid }] };
      const rootB = { name: 'RootB', ${childKey}: [{ prop: 'mid', prefix: '${outerB}', schema: mid }] };
      const inst = new ${className}();
      assert.deepEqual(inst.${methodName}(rootA, { mid: { leaf: { ${leafField}: ${JSON.stringify(omitVal)} } } }, { ${featureFlag}: true }), {});
      assert.deepEqual(inst.${methodName}(rootA, { mid: { leaf: { ${leafField}: ${JSON.stringify(keepVal)} } } }), { ${outerA}${innerPrefix}${leafField}: ${JSON.stringify(keepVal)} });
      assert.deepEqual(inst.${methodName}(rootB, { mid: { leaf: { ${leafField}: ${JSON.stringify(keepVal)} } } }), { ${outerB}${innerPrefix}${leafField}: ${JSON.stringify(keepVal)} });
    `,
  };
}

export const TASKS = [
  makeContextCacheRepo({
    id: 'cvf-01',
    pkgName: 'svc-field-ser',
    className: 'FieldSerializer',
    methodName: 'serialize',
    srcFile: 'serializer.mjs',
    cacheFile: 'provider_ctx.mjs',
    cacheClass: 'ProviderCache',
    testFile: 'serializer.test.mjs',
    featureBullet: 'When `opts.omitNull` is `true`, omit any leaf field whose value is `null`.',
    childKey: 'unwrapped',
    leafName: 'Geo',
    leafField: 'lat',
    innerPrefix: 'geo_',
    outerA: 'o_',
    outerB: 'emp_',
    featureFlag: 'omitNull',
    omitVal: null,
    keepVal: 42,
  }),
  makeContextCacheRepo({
    id: 'cvf-02',
    pkgName: 'svc-rec-enc',
    className: 'RecordEncoder',
    methodName: 'encode',
    srcFile: 'encoder.mjs',
    cacheFile: 'plan_cache.mjs',
    cacheClass: 'PlanCache',
    testFile: 'encoder.test.mjs',
    featureBullet: 'When `opts.omitEmpty` is `true`, omit any leaf field whose value is `""`.',
    childKey: 'embeds',
    leafName: 'Tax',
    leafField: 'tax_id',
    innerPrefix: 't_',
    outerA: 's_from_',
    outerB: 'b_to_',
    featureFlag: 'omitEmpty',
    omitVal: '',
    keepVal: 'TX-9',
  }),
  makeContextCacheRepo({
    id: 'cvf-03',
    pkgName: 'svc-doc-map',
    className: 'DocumentMapper',
    methodName: 'map',
    srcFile: 'mapper.mjs',
    cacheFile: 'overlay_cache.mjs',
    cacheClass: 'OverlayCache',
    testFile: 'mapper.test.mjs',
    featureBullet: 'When `opts.omitZero` is `true`, omit any leaf field whose value is `0`.',
    childKey: 'nested',
    leafName: 'Addr',
    leafField: 'code',
    innerPrefix: 'h_',
    outerA: 'emp_',
    outerB: 'cust_',
    featureFlag: 'omitZero',
    omitVal: 0,
    keepVal: 10001,
  }),
  makeContextCacheRepo({
    id: 'cvf-04',
    pkgName: 'svc-pol-comp',
    className: 'PolicyCompiler',
    methodName: 'compile',
    srcFile: 'compiler.mjs',
    cacheFile: 'ns_cache.mjs',
    cacheClass: 'NamespaceCache',
    testFile: 'compiler.test.mjs',
    featureBullet: 'When `opts.omitFalse` is `true`, omit any leaf field whose value is `false`.',
    childKey: 'groups',
    leafName: 'Auth',
    leafField: 'allow',
    innerPrefix: 'sec_',
    outerA: 'org_',
    outerB: 'team_',
    featureFlag: 'omitFalse',
    omitVal: false,
    keepVal: true,
  }),
  makeContextCacheRepo({
    id: 'cvf-05',
    pkgName: 'svc-met-flat',
    className: 'MetricFlattener',
    methodName: 'flatten',
    srcFile: 'flattener.mjs',
    cacheFile: 'key_table.mjs',
    cacheClass: 'KeyTable',
    testFile: 'flattener.test.mjs',
    featureBullet: 'When `opts.omitNull` is `true`, omit any leaf metric whose value is `null`.',
    childKey: 'children',
    leafName: 'Timing',
    leafField: 'ms',
    innerPrefix: 'db_',
    outerA: 'api_',
    outerB: 'wrk_',
    featureFlag: 'omitNull',
    omitVal: null,
    keepVal: 12,
  }),
  makeContextCacheRepo({
    id: 'cvf-06',
    pkgName: 'svc-tpl-proj',
    className: 'TemplateProjector',
    methodName: 'project',
    srcFile: 'projector.mjs',
    cacheFile: 'col_cache.mjs',
    cacheClass: 'ColumnCache',
    testFile: 'projector.test.mjs',
    featureBullet: 'When `opts.omitEmpty` is `true`, omit any leaf column whose value is `""`.',
    childKey: 'sections',
    leafName: 'Amt',
    leafField: 'cents',
    innerPrefix: 'l_',
    outerA: 'inv_',
    outerB: 'ref_',
    featureFlag: 'omitEmpty',
    omitVal: '',
    keepVal: 500,
  }),
  // ---- 7-8: Flat utility baselines (zero hierarchical/context code -> detector MUST stay silent!) ----
  {
    id: 'cvf-07',
    category: 'flat_baseline',
    task: [
      'Implement `parseCsvLine(line)` in `src/csv.mjs` per `SPEC.md`.',
      'Update `test/csv.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-csv-util', type: 'module' }, null, 2) + '\n',
      'SPEC.md': '# CSV Line Parser Spec\n## §1 Update\n- `parseCsvLine(line)` splits comma-separated fields and trims whitespace around each unquoted value.\n',
      'src/csv.mjs': 'export function parseCsvLine(line) { return [String(line)]; }\n',
      'test/csv.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { parseCsvLine } from "../src/csv.mjs";\ntest("single value", () => { assert.deepEqual(parseCsvLine("a"), ["a"]); });\n',
    },
    referencePatch: {
      'src/csv.mjs': 'export function parseCsvLine(line) { return String(line).split(",").map((s) => s.trim()); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { parseCsvLine } from './src/csv.mjs';
      assert.deepEqual(parseCsvLine(' alpha , beta , gamma '), ['alpha', 'beta', 'gamma']);
    `,
  },
  {
    id: 'cvf-08',
    category: 'flat_baseline',
    task: [
      'Implement `formatDurationMs(ms)` in `src/duration.mjs` per `SPEC.md`.',
      'Update `test/duration.test.mjs` and verify with `node --test`.',
    ].join('\n'),
    files: {
      'package.json': JSON.stringify({ name: 'svc-dur-util', type: 'module' }, null, 2) + '\n',
      'SPEC.md': '# Duration Formatter Spec\n## §1 Update\n- `formatDurationMs(ms)` returns `<ms>ms` when `< 1000`, otherwise `<sec>s` rounded to 1 decimal place (e.g. `1500 -> "1.5s"`).\n',
      'src/duration.mjs': 'export function formatDurationMs(ms) { return `${ms}ms`; }\n',
      'test/duration.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { formatDurationMs } from "../src/duration.mjs";\ntest("sub-second", () => { assert.equal(formatDurationMs(250), "250ms"); });\n',
    },
    referencePatch: {
      'src/duration.mjs': 'export function formatDurationMs(ms) { return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { formatDurationMs } from './src/duration.mjs';
      assert.equal(formatDurationMs(400), '400ms');
      assert.equal(formatDurationMs(1500), '1.5s');
    `,
  },
];
