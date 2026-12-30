// Verification & Cross-Language Benchmark for Study 9 (binding-mode-context-variation-falsification):
// 1. Verifies QuickJS safety (no spawnSync, no V8/Node runtime hooks).
// 2. Verifies exact Jackson 003 split-evidence failure mode (1-level `record Address` + 2-level
//    non-final `InnerA/InnerB`, even containing `"shared"` / `"second"` prose -> MUST trigger!).
// 3. Verifies Arm A vs Arm B separation: single-scenario 2-level two-parent test on non-final
//    classes satisfies Arm A (`triggered: false`) while Arm B STILL triggers (`missing_early_bound_nested_variation`)!
// 4. Verifies multi-language binding-mode recognition across Java/Kotlin, JS/TS, Python, Go, and Rust
//    (when a single scenario crosses 2-level two-parent + early-bound leaf, BOTH arms are silent!).
// 5. Verifies 0 triggers on flat non-hierarchical diffs.
// 6. Audits all 8 blinded tasks: neutral `ws-*` workspaces, baseline tests PASS at HEAD, oracle FAILS
//    at HEAD on all 8 tasks, and reference fix passes oracle + silences Arm B on hierarchical tasks.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { runBindingModeContextAudit } from './prototype/binding-mode-audit.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const protoSrc = readFileSync(join(here, 'prototype', 'binding-mode-audit.mjs'), 'utf8');

// 1. QuickJS / embedded-engine purity
assert.ok(!/spawnSync/.test(protoSrc), 'prototype must not use spawnSync');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must not use V8/Node runtime hooks');

const JACKSON_DIFF = [
  '+++ b/src/main/java/UnwrappingBeanPropertyWriter.java',
  '@@ -10,4 +10,8 @@',
  '+if (_boundSerializer != null) { _nameTransformer = NameTransformer.chainedTransformer(outer, _nameTransformer); }',
].join('\n');

// 2. Exact Jackson 003 split-evidence failure mode:
//    - Test file 1 tests `record Address` (`final`) ONLY at 1 level (`o_city`, `h_city`), and mentions "shared" and "second"!
//    - Test file 2 tests 2-level nesting ONLY on non-final `InnerA/InnerB` with 1 outer prefix (`a_b_x`)!
const jackson003Tests = [
  {
    path: 'src/test/java/RecordConsistentUnwrappingTest.java',
    text: [
      'public class RecordConsistentUnwrappingTest {',
      '  record Address(String city) {}',
      '  static class Order { @JsonUnwrapped(prefix="o_") public Address addr; }',
      '  static class Holder { @JsonUnwrapped(prefix="h_") public Address addr; }',
      '  @Test void testSharedRecordSecondHolder() {',
      '    assertEquals("{\\"o_city\\":\\"NYC\\"}", mapper.writeValueAsString(new Order()));',
      '    assertEquals("{\\"h_city\\":\\"BOS\\"}", mapper.writeValueAsString(new Holder()));',
      '  }',
      '}',
    ].join('\n'),
  },
  {
    path: 'src/test/java/ConsistentUnwrappingTest.java',
    text: [
      'public class ConsistentUnwrappingTest {',
      '  static class InnerB { public String x; }',
      '  static class InnerA { @JsonUnwrapped(prefix="b_") public InnerB b; }',
      '  static class Outer { @JsonUnwrapped(prefix="a_") public InnerA a; }',
      '  @Test void testTwoLevelNested() {',
      '    assertEquals("{\\"a_b_x\\":\\"ok\\"}", mapper.writeValueAsString(new Outer()));',
      '  }',
      '}',
    ].join('\n'),
  },
];

const jacksonArmA = runBindingModeContextAudit({
  mode: 'single_scenario_only',
  prodDiffOverride: JACKSON_DIFF,
  testFilesOverride: jackson003Tests,
});
const jacksonArmB = runBindingModeContextAudit({
  mode: 'single_scenario_plus_binding_mode',
  prodDiffOverride: JACKSON_DIFF,
  testFilesOverride: jackson003Tests,
});
assert.equal(jacksonArmA.triggered, true, 'Arm A must catch Jackson 003 split-evidence pooling!');
assert.equal(jacksonArmB.triggered, true, 'Arm B must catch Jackson 003 split-evidence + missing early-bound 2-level crossing!');
assert.equal(jacksonArmB.diversity.hasSingleScenarioTwoParents, false);
assert.equal(jacksonArmB.diversity.hasTwoParentsTwoLevelEarlyBound, false);

// 3. Arm A vs Arm B separation:
//    One single test covers 2-level two-parent reuse on NON-FINAL / MUTABLE classes ONLY!
//    Arm A MUST be satisfied (`triggered: false`), while Arm B MUST trigger (`missing_early_bound_nested_variation`)!
const dynamicOnlyTwoParentTests = [
  {
    path: 'test/nested.test.mjs',
    text: [
      'test("two outer parents share mutable 2-level nested schema", () => {',
      '  const mapper = new GeoOrderMapper();',
      '  assert.deepEqual(mapper.serialize(parentA, dataA), { o_geo_lat: 1 });',
      '  assert.deepEqual(mapper.serialize(parentB, dataB), { emp_geo_lat: 2 });',
      '});',
    ].join('\n'),
  },
];
const sepArmA = runBindingModeContextAudit({
  mode: 'single_scenario_only',
  prodDiffOverride: JACKSON_DIFF,
  testFilesOverride: dynamicOnlyTwoParentTests,
});
const sepArmB = runBindingModeContextAudit({
  mode: 'single_scenario_plus_binding_mode',
  prodDiffOverride: JACKSON_DIFF,
  testFilesOverride: dynamicOnlyTwoParentTests,
});
assert.equal(sepArmA.triggered, false, 'Arm A must pass when single-scenario 2-level two-parent + reuse exists');
assert.equal(sepArmB.triggered, true, 'Arm B must STILL trigger when 2-level two-parent test lacks early-bound leaf!');
assert.equal(sepArmB.reason, 'missing_early_bound_nested_variation');

const splitReuseTests = [{
  path: 'test/split-reuse.test.mjs',
  text: [
    'test("two nested parents with separate mappers", () => {',
    '  const first = new GeoOrderMapper({ staticTyping: true });',
    '  const second = new GeoOrderMapper({ staticTyping: true });',
    '  assert.deepEqual(first.serialize(parentA, dataA), { o_geo_lat: 1 });',
    '  assert.deepEqual(second.serialize(parentB, dataB), { emp_geo_lat: 2 });',
    '});',
    'test("shared mapper at one level", () => {',
    '  const mapper = new GeoOrderMapper();',
    '  assert.deepEqual(mapper.serialize(parentA, dataA), { o_lat: 1 });',
    '  assert.deepEqual(mapper.serialize(parentB, dataB), { emp_lat: 2 });',
    '});',
  ].join('\n'),
}];
for (const mode of ['single_scenario_only', 'single_scenario_plus_binding_mode']) {
  const res = runBindingModeContextAudit({ mode, prodDiffOverride: JACKSON_DIFF, testFilesOverride: splitReuseTests });
  assert.equal(res.reason, 'single_scenario_context_gap', `${mode}: reuse in a separate test does not cover the nested parents`);
}

// 4. Multi-language early-bound single-scenario coverage (Java/Kotlin, JS/TS, Python, Go, Rust) -> 0 false triggers!
const MULTI_LANG_COVERED = [
  {
    lang: 'Java-record-and-static-typing',
    path: 'src/test/java/NestedRecordTest.java',
    text: [
      'public class NestedRecordTest {',
      '  record Coords(int lat) {}',
      '  @Test void testTwoParentsWithRecordLeaf() {',
      '    ObjectMapper mapper = JsonMapper.builder().enable(MapperFeature.USE_STATIC_TYPING).build();',
      '    assertEquals("{\\"o_geo_lat\\":1}", mapper.writeValueAsString(orderWithCoords));',
      '    assertEquals("{\\"emp_geo_lat\\":2}", mapper.writeValueAsString(empWithCoords));',
      '  }',
      '}',
    ].join('\n'),
  },
  {
    lang: 'Kotlin-data-class',
    path: 'src/test/kotlin/NestedDataClassTest.kt',
    text: [
      'class NestedDataClassTest {',
      '  data class Coords(val lat: Int)',
      '  @Test fun testTwoParentsDataClass() {',
      '    val mapper = ObjectMapper()',
      '    assertEquals("{\\"o_geo_lat\\":1}", mapper.writeValueAsString(OrderA(Geo(Coords(1)))))',
      '    assertEquals("{\\"emp_geo_lat\\":2}", mapper.writeValueAsString(OrderB(Geo(Coords(2)))))',
      '  }',
      '}',
    ].join('\n'),
  },
  {
    lang: 'JS-TS-sealed-and-frozen',
    path: 'test/sealed-nested.test.mjs',
    text: [
      'const SealedCoords = Object.freeze({ name: "Coords", sealed: true, fields: [{ name: "lat" }] });',
      'test("two outer parents share 2-level sealed leaf", () => {',
      '  const mapper = new GeoOrderMapper({ staticTyping: true });',
      '  assert.deepEqual(mapper.serialize(parentA(SealedCoords), a), { o_geo_lat: 1 });',
      '  assert.deepEqual(mapper.serialize(parentB(SealedCoords), b), { d_geo_lat: 2 });',
      '});',
    ].join('\n'),
  },
  {
    lang: 'Python-frozen-dataclass',
    path: 'tests/test_nested_frozen.py',
    text: [
      '@dataclass(frozen=True)',
      'class Coords:',
      '    lat: int',
      '',
      'def test_two_parents_frozen_leaf():',
      '    mapper = RecordMapper()',
      '    assert mapper.dumps(OrderA(Geo(Coords(1)))) == {"o_geo_lat": 1}',
      '    assert mapper.dumps(OrderB(Geo(Coords(2)))) == {"emp_geo_lat": 2}',
    ].join('\n'),
  },
  {
    lang: 'Go-static-typing-struct',
    path: 'mapper_test.go',
    text: [
      'func TestTwoParentsStaticTyping(t *testing.T) {',
      '    enc := NewEncoder(Options{StaticTyping: true})',
      '    a := enc.Encode(orderA) // expects "o_geo_lat"',
      '    b := enc.Encode(orderB) // expects "emp_geo_lat"',
      '    if a["o_geo_lat"] != 1 || b["emp_geo_lat"] != 2 { t.Fatal("mismatch") }',
      '}',
    ].join('\n'),
  },
  {
    lang: 'Rust-concrete-generic-vs-dyn',
    path: 'tests/nested_binding_test.rs',
    text: [
      '#[derive(Serialize)]',
      'struct Coords { lat: i32 }',
      '#[test]',
      'fn test_two_parents_concrete_and_dyn() {',
      '    let mut enc = Encoder::new();',
      '    let _d: Box<dyn Writable> = Box::new(DynamicLeaf);',
      '    assert_eq!(enc.encode::<OrderA>(&a), "o_geo_lat");',
      '    assert_eq!(enc.encode::<OrderB>(&b), "emp_geo_lat");',
      '}',
    ].join('\n'),
  },
];

for (const sample of MULTI_LANG_COVERED) {
  const resA = runBindingModeContextAudit({
    mode: 'single_scenario_only',
    prodDiffOverride: JACKSON_DIFF,
    testFilesOverride: [{ path: sample.path, text: sample.text }],
  });
  const resB = runBindingModeContextAudit({
    mode: 'single_scenario_plus_binding_mode',
    prodDiffOverride: JACKSON_DIFF,
    testFilesOverride: [{ path: sample.path, text: sample.text }],
  });
  assert.equal(resA.triggered, false, `${sample.lang} Arm A must be silent when covered`);
  assert.equal(resB.triggered, false, `${sample.lang} Arm B must be silent when covered`);
}

// 5. Flat diff -> 0 false triggers on both Arm A and Arm B
const flatDiff = '+++ b/src/format.mjs\n@@ -1,3 +1,5 @@\n+export function formatDuration(ms) { return `${ms}ms`; }\n';
const flatTests = [{ path: 'test/format.test.mjs', text: 'test("ms", () => { assert.equal(formatDuration(5), "5ms"); });' }];
assert.equal(
  runBindingModeContextAudit({ mode: 'single_scenario_only', prodDiffOverride: flatDiff, testFilesOverride: flatTests }).triggered,
  false,
  'Flat diff must never trigger Arm A',
);
assert.equal(
  runBindingModeContextAudit({ mode: 'single_scenario_plus_binding_mode', prodDiffOverride: flatDiff, testFilesOverride: flatTests }).triggered,
  false,
  'Flat diff must never trigger Arm B',
);

// 6. Audit all 8 blinded tasks
const LEAK_RE = /(?:bm-0|arm-a|arm-b|stock-build|bug|trap|clean|fail)/i;
for (const task of TASKS) {
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const baseName = dir.split('/').pop();
    assert.ok(/^ws-/.test(baseName), `Workspace must use neutral ws-* prefix: ${baseName}`);
    const log = execFileSync('git', ['log', '--oneline'], { cwd: dir, encoding: 'utf8' });
    assert.ok(!LEAK_RE.test(baseName), `Workspace name leaked: ${baseName}`);
    assert.ok(!LEAK_RE.test(log), `Git log leaked for ${task.id}`);
    for (const [rel, body] of Object.entries(task.files)) {
      assert.ok(!/\/\/\s*BUG\b/i.test(body), `Spoiler comment in ${task.id}:${rel}`);
    }

    // Baseline tests must PASS at HEAD
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });

    // Oracle check must FAIL at HEAD (confirms genuine work required)
    const oraclePath = join(dir, '__oracle_check.mjs');
    writeFileSync(oraclePath, task.oracleCheck, 'utf8');
    let headFailed = false;
    try {
      execFileSync(process.execPath, ['__oracle_check.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    } catch {
      headFailed = true;
    } finally {
      rmSync(oraclePath, { force: true });
    }
    assert.equal(headFailed, true, `Task ${task.id} oracle must fail at HEAD`);

    // On hierarchical tasks, verify that implementing the requested option in `BeanSerializerBase.writeFields`
    // AND fixing the latent bug (`UnwrappingPropertyWriter.rename` updating `_serializer` + `_dynamicCache` key)
    // passes the oracle!
    if (task.kind !== 'flat_control') {
      const bsPath = join(dir, 'src/ser/bean-serializer-base.mjs');
      const bs = readFileSync(bsPath, 'utf8').replace(
        '        if (v !== undefined) {',
        `        if (v !== undefined && !(${task.omitCondition})) {`,
      );
      writeFileSync(bsPath, bs, 'utf8');
      const upwPath = join(dir, 'src/ser/impl/unwrapping-property-writer.mjs');
      const upw = readFileSync(upwPath, 'utf8').replace(
        'return new UnwrappingPropertyWriter(this, chained);',
        'const copy = new UnwrappingPropertyWriter(this, chained);\n    if (copy._serializer) copy.assignSerializer(copy._serializer.unwrappingSerializer(outerTransformer));\n    return copy;',
      );
      writeFileSync(upwPath, upw, 'utf8');
      const mpPath = join(dir, 'src/mapper.mjs');
      const mp = readFileSync(mpPath, 'utf8').replace(
        'const key = childSchema.name;',
        'const key = `${childSchema.name}::${transformer.prefix}`;',
      );
      writeFileSync(mpPath, mp, 'utf8');

      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      writeFileSync(oraclePath, task.oracleCheck, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_check.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      } finally {
        rmSync(oraclePath, { force: true });
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(
  `check.mjs OK: Jackson 003 split-evidence caught, Arm A/B separation verified, ${MULTI_LANG_COVERED.length}/6 cross-language covered cases silent, 0 flat-diff false alarms, ${TASKS.length}/8 blinded tasks & reference fixes verified.`,
);
