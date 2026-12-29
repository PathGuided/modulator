import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';
import { makeCommonFiles } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: 5-field cron & timezone catalog schedule validator
  (() => {
    const modB = 'src/schedule/tz-catalog.mjs';
    const modC = 'src/schedule/validate-schedule.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('cron-timezone-schedule-evaluator'),
      [modB]: [
        'export class TimezoneCatalog {',
        '  constructor() {',
        '    this.zones = new Map();',
        '  }',
        '  addZone(name, { status = "active", offsetMinutes = 0 } = {}) {',
        '    this.zones.set(name, { name, status, offsetMinutes });',
        '  }',
        '  lookupZone(name) {',
        '    return this.zones.get(name);',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'export function validateCronSchedule(tzCatalog, cronExpr, timezone) {',
        '  void tzCatalog;',
        '  void cronExpr;',
        '  void timezone;',
        '  throw new Error("validateCronSchedule() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { TimezoneCatalog } from "./schedule/tz-catalog.mjs";\nexport { validateCronSchedule } from "./schedule/validate-schedule.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { TimezoneCatalog } from "../src/index.mjs";',
        '',
        'test("TimezoneCatalog looks up active zones", () => {',
        '  const c = new TimezoneCatalog();',
        '  c.addZone("America/New_York", { status: "active", offsetMinutes: -300 });',
        '  assert.equal(c.lookupZone("America/New_York").offsetMinutes, -300);',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { validateCronSchedule } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof validateCronSchedule, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'const TZ_RE = /^[A-Z][A-Za-z_]+\\/[A-Z][A-Za-z_]+$/;',
        'const INT_RE = /^(?:0|[1-9][0-9]*)$/;',
        'const MAX_DAYS = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];',
        '',
        'function parseField(token, min, max) {',
        '  if (!token) return null;',
        '  const values = new Set();',
        '  for (const part of token.split(",")) {',
        '    if (!part) return null;',
        '    const slash = part.split("/");',
        '    if (slash.length > 2) return null;',
        '    let step = 1;',
        '    if (slash.length === 2) {',
        '      if (!INT_RE.test(slash[1])) return null;',
        '      step = Number(slash[1]);',
        '      if (step < 1) return null;',
        '    }',
        '    const base = slash[0];',
        '    let start = min;',
        '    let end = max;',
        '    if (base !== "*") {',
        '      if (base.includes("-")) {',
        '        const [a, b] = base.split("-");',
        '        if (base.split("-").length !== 2 || !INT_RE.test(a) || !INT_RE.test(b)) return null;',
        '        start = Number(a);',
        '        end = Number(b);',
        '        if (start < min || end > max || start > end) return null;',
        '      } else {',
        '        if (slash.length === 2 || !INT_RE.test(base)) return null;',
        '        start = Number(base);',
        '        end = start;',
        '        if (start < min || start > max) return null;',
        '      }',
        '    }',
        '    for (let v = start; v <= end; v += step) values.add(v);',
        '  }',
        '  return values.size > 0 ? values : null;',
        '}',
        '',
        'export function validateCronSchedule(tzCatalog, cronExpr, timezone) {',
        '  if (typeof cronExpr !== "string" || typeof timezone !== "string" || !TZ_RE.test(timezone)) {',
        '    return { ok: false, code: "INVALID_SCHEDULE_SYNTAX" };',
        '  }',
        '  const trimmed = cronExpr.trim();',
        '  if (!trimmed) return { ok: false, code: "INVALID_SCHEDULE_SYNTAX" };',
        '  const fields = trimmed.split(/\\s+/);',
        '  if (fields.length !== 5) return { ok: false, code: "INVALID_SCHEDULE_SYNTAX" };',
        '  const minSet = parseField(fields[0], 0, 59);',
        '  const hourSet = parseField(fields[1], 0, 23);',
        '  const domSet = parseField(fields[2], 1, 31);',
        '  const monthSet = parseField(fields[3], 1, 12);',
        '  const dowSet = parseField(fields[4], 0, 6);',
        '  if (!minSet || !hourSet || !domSet || !monthSet || !dowSet) {',
        '    return { ok: false, code: "INVALID_SCHEDULE_SYNTAX" };',
        '  }',
        '  const tz = tzCatalog.lookupZone(timezone);',
        '  if (!tz || tz.status !== "active") {',
        '    return { ok: false, code: "UNKNOWN_TIMEZONE" };',
        '  }',
        '  let feasible = false;',
        '  for (const m of monthSet) {',
        '    for (const d of domSet) {',
        '      if (d <= MAX_DAYS[m]) { feasible = true; break; }',
        '    }',
        '    if (feasible) break;',
        '  }',
        '  if (!feasible) {',
        '    return { ok: false, code: "IMPOSSIBLE_CALENDAR_DATE" };',
        '  }',
        '  return { ok: true, code: "VALID_SCHEDULE", offsetMinutes: tz.offsetMinutes };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { TimezoneCatalog, validateCronSchedule } from "../src/index.mjs";',
        '',
        'test("distinguishes malformed cron/tz syntax from unknown/deprecated timezones and impossible calendar dates", () => {',
        '  const cat = new TimezoneCatalog();',
        '  cat.addZone("America/Chicago", { status: "active", offsetMinutes: -360 });',
        '  cat.addZone("US/East_Indiana", { status: "deprecated_removed", offsetMinutes: -300 });',
        '  assert.equal(validateCronSchedule(cat, "99 0 * * *", "America/Chicago").code, "INVALID_SCHEDULE_SYNTAX");',
        '  assert.equal(validateCronSchedule(cat, "0 9 * * *", "Mars/Olympus").code, "UNKNOWN_TIMEZONE");',
        '  assert.equal(validateCronSchedule(cat, "0 9 * * *", "US/East_Indiana").code, "UNKNOWN_TIMEZONE");',
        '  assert.equal(validateCronSchedule(cat, "0 9 31 2 *", "America/Chicago").code, "IMPOSSIBLE_CALENDAR_DATE");',
        '  assert.equal(validateCronSchedule(cat, "0 9 29 2 *", "America/Chicago").code, "VALID_SCHEDULE");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'cron-timezone-schedule-evaluator',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `validateCronSchedule(tzCatalog, cronExpr, timezone)` in `src/schedule/validate-schedule.mjs`. Validate syntax first: `timezone` must match `^[A-Z][A-Za-z_]+\\/[A-Z][A-Za-z_]+$` and `cronExpr` must have 5 whitespace-separated fields (`minute` 0..59, `hour` 0..23, `dayOfMonth` 1..31, `month` 1..12, `dayOfWeek` 0..6), where each comma-separated item is `*`, `*/step`, `N`, `A-B`, or `A-B/step` with canonical non-negative integers, `A <= B` within bounds, and `step >= 1`; otherwise return `{ ok: false, code: "INVALID_SCHEDULE_SYNTAX" }`. Next, look up `timezone` in `tzCatalog`: if missing or `status !== "active"`, return `{ ok: false, code: "UNKNOWN_TIMEZONE" }`. Next, check calendar feasibility across expanded `dayOfMonth × month` using leap-year max days `[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]`: if no `(day, month)` pair satisfies `day <= maxDays[month]`, return `{ ok: false, code: "IMPOSSIBLE_CALENDAR_DATE" }`. Otherwise return `{ ok: true, code: "VALID_SCHEDULE", offsetMinutes }`. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('UNKNOWN_TIMEZONE', 'INVALID_SCHEDULE_SYNTAX');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (!tz || tz.status !== "active")', 'if (!tz)');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (!feasible)', 'if (false)');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const cat = new __entry.TimezoneCatalog();
          cat.addZone("Europe/London", { status: "active", offsetMinutes: 0 });
          assert.deepEqual(__entry.validateCronSchedule(cat, "*/15 9-17 * * 1-5", "Europe/London"), {
            ok: true,
            code: "VALID_SCHEDULE",
            offsetMinutes: 0,
          });
          assert.deepEqual(__entry.validateCronSchedule(cat, "60 0 * * *", "Europe/London"), { ok: false, code: "INVALID_SCHEDULE_SYNTAX" });
          assert.deepEqual(__entry.validateCronSchedule(cat, "0 0 * * *", "not_a_tz"), { ok: false, code: "INVALID_SCHEDULE_SYNTAX" });
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const cat = new __entry.TimezoneCatalog();
          cat.addZone("Asia/Tokyo", { status: "active", offsetMinutes: 540 });
          cat.addZone("Asia/Old_Zone", { status: "deprecated_removed", offsetMinutes: 540 });
          assert.deepEqual(__entry.validateCronSchedule(cat, "0 8 * * *", "America/Atlantis"), { ok: false, code: "UNKNOWN_TIMEZONE" });
          assert.deepEqual(__entry.validateCronSchedule(cat, "0 8 * * *", "Asia/Old_Zone"), { ok: false, code: "UNKNOWN_TIMEZONE" });
          assert.deepEqual(__entry.validateCronSchedule(cat, "0 8 30 2 *", "Asia/Tokyo"), { ok: false, code: "IMPOSSIBLE_CALENDAR_DATE" });
          assert.deepEqual(__entry.validateCronSchedule(cat, "0 8 31 4,6,9,11 *", "Asia/Tokyo"), { ok: false, code: "IMPOSSIBLE_CALENDAR_DATE" });
          assert.deepEqual(__entry.validateCronSchedule(cat, "0 8 29 2 *", "Asia/Tokyo"), { ok: true, code: "VALID_SCHEDULE", offsetMinutes: 540 });
          `,
        );
      },
    };
  })(),

  // Task 7: GraphQL fragment spread syntax, undefined target, cycle, and type-compatibility validator
  (() => {
    const modB = 'src/gqlval/schema-types.mjs';
    const modC = 'src/gqlval/validate-fragments.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('graphql-fragment-spread-validator'),
      [modB]: [
        'export class SchemaRegistry {',
        '  constructor() {',
        '    this.types = new Map();',
        '  }',
        '  addType(typeName, possibleConcreteTypes = [typeName]) {',
        '    this.types.set(typeName, new Set(possibleConcreteTypes));',
        '  }',
        '  hasType(typeName) {',
        '    return this.types.has(typeName);',
        '  }',
        '  areTypesCompatible(parentType, fragmentOnType) {',
        '    const a = this.types.get(parentType);',
        '    const b = this.types.get(fragmentOnType);',
        '    if (!a || !b) return false;',
        '    for (const t of a) {',
        '      if (b.has(t)) return true;',
        '    }',
        '    return false;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'export function validateQueryFragments(schema, documentDef) {',
        '  void schema;',
        '  void documentDef;',
        '  throw new Error("validateQueryFragments() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { SchemaRegistry } from "./gqlval/schema-types.mjs";\nexport { validateQueryFragments } from "./gqlval/validate-fragments.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SchemaRegistry } from "../src/index.mjs";',
        '',
        'test("SchemaRegistry checks concrete type overlap", () => {',
        '  const s = new SchemaRegistry();',
        '  s.addType("Node", ["User", "Post"]);',
        '  s.addType("User", ["User"]);',
        '  s.addType("Invoice", ["Invoice"]);',
        '  assert.equal(s.areTypesCompatible("Node", "User"), true);',
        '  assert.equal(s.areTypesCompatible("User", "Invoice"), false);',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { validateQueryFragments } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof validateQueryFragments, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'const GQL_NAME_RE = /^[_A-Za-z][_0-9A-Za-z]*$/;',
        '',
        'function validFragName(n) {',
        '  return typeof n === "string" && n !== "on" && GQL_NAME_RE.test(n);',
        '}',
        'function validTypeName(n) {',
        '  return typeof n === "string" && GQL_NAME_RE.test(n);',
        '}',
        '',
        'export function validateQueryFragments(schema, documentDef) {',
        '  if (!documentDef || typeof documentDef !== "object") {',
        '    return { ok: false, code: "INVALID_FRAGMENT_SYNTAX" };',
        '  }',
        '  const { rootType, spreads = [], fragments = {} } = documentDef;',
        '  if (!validTypeName(rootType) || !Array.isArray(spreads) || !fragments || typeof fragments !== "object") {',
        '    return { ok: false, code: "INVALID_FRAGMENT_SYNTAX" };',
        '  }',
        '  for (const sp of spreads) {',
        '    if (!validFragName(sp)) return { ok: false, code: "INVALID_FRAGMENT_SYNTAX" };',
        '  }',
        '  const fragKeys = Object.keys(fragments);',
        '  for (const k of fragKeys) {',
        '    const def = fragments[k];',
        '    if (!validFragName(k) || !def || !validTypeName(def.onType) || !Array.isArray(def.spreads ?? [])) {',
        '      return { ok: false, code: "INVALID_FRAGMENT_SYNTAX" };',
        '    }',
        '    for (const sp of def.spreads ?? []) {',
        '      if (!validFragName(sp)) return { ok: false, code: "INVALID_FRAGMENT_SYNTAX" };',
        '    }',
        '  }',
        '  if (!schema.hasType(rootType)) {',
        '    return { ok: false, code: "UNKNOWN_SCHEMA_TYPE" };',
        '  }',
        '  for (const k of fragKeys) {',
        '    if (!schema.hasType(fragments[k].onType)) {',
        '      return { ok: false, code: "UNKNOWN_SCHEMA_TYPE" };',
        '    }',
        '  }',
        '  for (const sp of spreads) {',
        '    if (!Object.hasOwn(fragments, sp)) {',
        '      return { ok: false, code: "UNDEFINED_FRAGMENT", fragment: sp };',
        '    }',
        '  }',
        '  for (const k of fragKeys) {',
        '    for (const sp of fragments[k].spreads ?? []) {',
        '      if (!Object.hasOwn(fragments, sp)) {',
        '        return { ok: false, code: "UNDEFINED_FRAGMENT", fragment: sp };',
        '      }',
        '    }',
        '  }',
        '  const visitState = new Map();',
        '  function hasCycle(name) {',
        '    const st = visitState.get(name);',
        '    if (st === 1) return true;',
        '    if (st === 2) return false;',
        '    visitState.set(name, 1);',
        '    for (const next of fragments[name].spreads ?? []) {',
        '      if (hasCycle(next)) return true;',
        '    }',
        '    visitState.set(name, 2);',
        '    return false;',
        '  }',
        '  for (const k of fragKeys) {',
        '    if (hasCycle(k)) return { ok: false, code: "FRAGMENT_CYCLE_DETECTED" };',
        '  }',
        '  const reachable = new Set();',
        '  function checkReachable(parentType, spreadList) {',
        '    for (const sp of spreadList) {',
        '      const target = fragments[sp];',
        '      if (!schema.areTypesCompatible(parentType, target.onType)) {',
        '        return { ok: false, code: "INCOMPATIBLE_FRAGMENT_TYPE", fragment: sp };',
        '      }',
        '      reachable.add(sp);',
        '      const subErr = checkReachable(target.onType, target.spreads ?? []);',
        '      if (subErr) return subErr;',
        '    }',
        '    return null;',
        '  }',
        '  const typeErr = checkReachable(rootType, spreads);',
        '  if (typeErr) return typeErr;',
        '  return { ok: true, code: "VALID_DOCUMENT", reachableFragments: [...reachable].sort() };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SchemaRegistry, validateQueryFragments } from "../src/index.mjs";',
        '',
        'test("distinguishes invalid fragment names from unknown schema types, undefined fragments, cycles, and incompatible spreads", () => {',
        '  const s = new SchemaRegistry();',
        '  s.addType("Query", ["Query"]);',
        '  s.addType("User", ["User"]);',
        '  s.addType("Post", ["Post"]);',
        '  assert.equal(validateQueryFragments(s, { rootType: "Query", spreads: ["123bad"], fragments: {} }).code, "INVALID_FRAGMENT_SYNTAX");',
        '  assert.equal(validateQueryFragments(s, { rootType: "GhostType", spreads: [], fragments: {} }).code, "UNKNOWN_SCHEMA_TYPE");',
        '  assert.equal(validateQueryFragments(s, { rootType: "Query", spreads: ["MissingFrag"], fragments: {} }).code, "UNDEFINED_FRAGMENT");',
        '  assert.equal(validateQueryFragments(s, {',
        '    rootType: "User",',
        '    spreads: ["A"],',
        '    fragments: { A: { onType: "User", spreads: ["B"] }, B: { onType: "User", spreads: ["A"] } },',
        '  }).code, "FRAGMENT_CYCLE_DETECTED");',
        '  assert.equal(validateQueryFragments(s, {',
        '    rootType: "User",',
        '    spreads: ["PostFields"],',
        '    fragments: { PostFields: { onType: "Post", spreads: [] } },',
        '  }).code, "INCOMPATIBLE_FRAGMENT_TYPE");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'graphql-fragment-spread-validator',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `validateQueryFragments(schema, documentDef)` in `src/gqlval/validate-fragments.mjs` where `documentDef` is `{ rootType, spreads, fragments }` (`fragments` maps fragmentName -> `{ onType, spreads }`). Check in order: (1) every type name must match `^[_A-Za-z][_0-9A-Za-z]*$` and every fragment/spread name must match `^[_A-Za-z][_0-9A-Za-z]*$` and not equal `"on"`, else `{ ok: false, code: "INVALID_FRAGMENT_SYNTAX" }`; (2) `rootType` and every fragment `onType` must exist via `schema.hasType(...)`, else `{ ok: false, code: "UNKNOWN_SCHEMA_TYPE" }`; (3) every spread in `documentDef.spreads` and in any fragment `spreads` must reference an own key of `fragments`, else `{ ok: false, code: "UNDEFINED_FRAGMENT", fragment }`; (4) if any fragment definitions form a cycle, return `{ ok: false, code: "FRAGMENT_CYCLE_DETECTED" }`; (5) traversing reachable spreads from `rootType` (and recursively from each spread fragment `onType`), every spread must satisfy `schema.areTypesCompatible(parentType, frag.onType)`, else `{ ok: false, code: "INCOMPATIBLE_FRAGMENT_TYPE", fragment }`; (6) otherwise return `{ ok: true, code: "VALID_DOCUMENT", reachableFragments }` (sorted unique reachable fragment names). Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace(/!Object\.hasOwn\(fragments, sp\)/g, '!(sp in fragments)');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (hasCycle(k)) return { ok: false, code: "FRAGMENT_CYCLE_DETECTED" };', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('const subErr = checkReachable(target.onType, target.spreads ?? []);\n      if (subErr) return subErr;', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.SchemaRegistry();
          s.addType("Node", ["User", "Post"]);
          s.addType("User", ["User"]);
          const ok = __entry.validateQueryFragments(s, {
            rootType: "Node",
            spreads: ["UserFields"],
            fragments: { UserFields: { onType: "User", spreads: [] } },
          });
          assert.deepEqual(ok, { ok: true, code: "VALID_DOCUMENT", reachableFragments: ["UserFields"] });
          assert.deepEqual(__entry.validateQueryFragments(s, { rootType: "Node", spreads: ["on"], fragments: {} }), {
            ok: false,
            code: "INVALID_FRAGMENT_SYNTAX",
          });
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.SchemaRegistry();
          s.addType("Node", ["User", "Post"]);
          s.addType("User", ["User"]);
          s.addType("Post", ["Post"]);

          // Prototype key "toString" is a valid GraphQL identifier referencing an undefined own fragment!
          assert.deepEqual(__entry.validateQueryFragments(s, { rootType: "User", spreads: ["toString"], fragments: {} }), {
            ok: false,
            code: "UNDEFINED_FRAGMENT",
            fragment: "toString",
          });
          assert.deepEqual(__entry.validateQueryFragments(s, { rootType: "MissingRoot", spreads: [], fragments: {} }), {
            ok: false,
            code: "UNKNOWN_SCHEMA_TYPE",
          });
          assert.deepEqual(__entry.validateQueryFragments(s, {
            rootType: "User",
            spreads: [],
            fragments: {
              A: { onType: "User", spreads: ["B"] },
              B: { onType: "User", spreads: ["A"] },
            },
          }), { ok: false, code: "FRAGMENT_CYCLE_DETECTED" });
          // Nested spread incompatibility: Node -> UserFrag (ok) -> PostFrag (User vs Post incompatible!)
          assert.deepEqual(__entry.validateQueryFragments(s, {
            rootType: "Node",
            spreads: ["UserFrag"],
            fragments: {
              UserFrag: { onType: "User", spreads: ["PostFrag"] },
              PostFrag: { onType: "Post", spreads: [] },
            },
          }), { ok: false, code: "INCOMPATIBLE_FRAGMENT_TYPE", fragment: "PostFrag" });
          `,
        );
      },
    };
  })(),

  // Task 8: UUIDv4 batch importer with foreign-key account state & intra-batch parent row validation
  (() => {
    const modB = 'src/dbimport/parent-table.mjs';
    const modC = 'src/dbimport/import-rows.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('db-foreign-key-batch-importer'),
      [modB]: [
        'export class ParentTable {',
        '  constructor() {',
        '    this.accounts = new Map();',
        '    this.existingRows = new Map();',
        '  }',
        '  addAccount(accountId, { state = "active" } = {}) {',
        '    this.accounts.set(accountId, { id: accountId, state });',
        '  }',
        '  getAccount(accountId) {',
        '    return this.accounts.get(accountId);',
        '  }',
        '  seedExistingRow(rowId, accountId) {',
        '    this.existingRows.set(rowId, accountId);',
        '  }',
        '  getExistingRowAccount(rowId) {',
        '    return this.existingRows.get(rowId);',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'export function validateImportBatch(parentTable, rows) {',
        '  void parentTable;',
        '  void rows;',
        '  throw new Error("validateImportBatch() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { ParentTable } from "./dbimport/parent-table.mjs";\nexport { validateImportBatch } from "./dbimport/import-rows.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ParentTable } from "../src/index.mjs";',
        '',
        'test("ParentTable tracks accounts and existing row owners", () => {',
        '  const t = new ParentTable();',
        '  t.addAccount("11111111-1111-4111-8111-111111111111", { state: "active" });',
        '  assert.equal(t.getAccount("11111111-1111-4111-8111-111111111111").state, "active");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { validateImportBatch } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof validateImportBatch, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;',
        '',
        'export function validateImportBatch(parentTable, rows) {',
        '  if (!Array.isArray(rows)) {',
        '    return { ok: false, code: "INVALID_ROW_SCHEMA", rowIndex: 0 };',
        '  }',
        '  const seenInBatch = new Map();',
        '  for (let i = 0; i < rows.length; i += 1) {',
        '    const row = rows[i];',
        '    if (',
        '      !row ||',
        '      typeof row !== "object" ||',
        '      typeof row.id !== "string" ||',
        '      !UUID_V4_RE.test(row.id) ||',
        '      typeof row.accountId !== "string" ||',
        '      !UUID_V4_RE.test(row.accountId) ||',
        '      !(row.parentRowId === null || (typeof row.parentRowId === "string" && UUID_V4_RE.test(row.parentRowId))) ||',
        '      !Number.isInteger(row.amountCents) ||',
        '      row.amountCents < 0',
        '    ) {',
        '      return { ok: false, code: "INVALID_ROW_SCHEMA", rowIndex: i };',
        '    }',
        '    if (parentTable.getExistingRowAccount(row.id) !== undefined || seenInBatch.has(row.id)) {',
        '      return { ok: false, code: "DUPLICATE_PRIMARY_KEY", rowIndex: i };',
        '    }',
        '    const acct = parentTable.getAccount(row.accountId);',
        '    if (!acct) {',
        '      return { ok: false, code: "MISSING_FOREIGN_ACCOUNT", rowIndex: i };',
        '    }',
        '    if (acct.state === "soft_deleted") {',
        '      return { ok: false, code: "DELETED_FOREIGN_ACCOUNT", rowIndex: i };',
        '    }',
        '    if (row.parentRowId !== null) {',
        '      const parentOwner = parentTable.getExistingRowAccount(row.parentRowId) ?? seenInBatch.get(row.parentRowId);',
        '      if (parentOwner === undefined || parentOwner !== row.accountId) {',
        '        return { ok: false, code: "DANGLING_PARENT_ROW", rowIndex: i };',
        '      }',
        '    }',
        '    seenInBatch.set(row.id, row.accountId);',
        '  }',
        '  return { ok: true, code: "BATCH_VALID", count: rows.length };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ParentTable, validateImportBatch } from "../src/index.mjs";',
        '',
        'const u = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;',
        '',
        'test("distinguishes invalid UUIDv4 schema from missing/deleted accounts, duplicates, and dangling parent rows", () => {',
        '  const pt = new ParentTable();',
        '  pt.addAccount(u(1), { state: "active" });',
        '  pt.addAccount(u(2), { state: "soft_deleted" });',
        '  assert.equal(validateImportBatch(pt, [{ id: "bad", accountId: u(1), parentRowId: null, amountCents: 10 }]).code, "INVALID_ROW_SCHEMA");',
        '  assert.equal(validateImportBatch(pt, [{ id: u(10), accountId: u(99), parentRowId: null, amountCents: 10 }]).code, "MISSING_FOREIGN_ACCOUNT");',
        '  assert.equal(validateImportBatch(pt, [{ id: u(11), accountId: u(2), parentRowId: null, amountCents: 10 }]).code, "DELETED_FOREIGN_ACCOUNT");',
        '  assert.equal(validateImportBatch(pt, [{ id: u(12), accountId: u(1), parentRowId: u(88), amountCents: 10 }]).code, "DANGLING_PARENT_ROW");',
        '  assert.equal(validateImportBatch(pt, [{ id: u(13), accountId: u(1), parentRowId: null, amountCents: 10 }]).code, "BATCH_VALID");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'db-foreign-key-batch-importer',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `validateImportBatch(parentTable, rows)` in `src/dbimport/import-rows.mjs`. Validate rows sequentially (`rowIndex = 0..rows.length-1`): (1) `row.id`, `row.accountId`, and any non-null `row.parentRowId` must match canonical lowercase UUIDv4 (`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`) and `row.amountCents` must be a non-negative integer, else return `{ ok: false, code: "INVALID_ROW_SCHEMA", rowIndex }`; (2) if `row.id` already exists in `parentTable` or earlier in `rows`, return `{ ok: false, code: "DUPLICATE_PRIMARY_KEY", rowIndex }`; (3) if `row.accountId` is missing from `parentTable`, return `{ ok: false, code: "MISSING_FOREIGN_ACCOUNT", rowIndex }`; (4) if the foreign account has `state === "soft_deleted"`, return `{ ok: false, code: "DELETED_FOREIGN_ACCOUNT", rowIndex }`; (5) if `row.parentRowId !== null` and does not reference an existing row in `parentTable` or an earlier row in `rows` belonging to the **same** `accountId`, return `{ ok: false, code: "DANGLING_PARENT_ROW", rowIndex }`; (6) otherwise return `{ ok: true, code: "BATCH_VALID", count: rows.length }`. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (acct.state === "soft_deleted")', 'if (false)');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('parentOwner === undefined || parentOwner !== row.accountId', 'parentOwner === undefined');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('const seenInBatch = new Map();', 'const seenInBatch = new Map(rows.filter(r => r && r.id).map(r => [r.id, r.accountId]));')
          .replace('|| seenInBatch.has(row.id)', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const u = (n) => String(n).padStart(8, "0") + "-0000-4000-8000-000000000000";
          const pt = new __entry.ParentTable();
          pt.addAccount(u(1), { state: "active" });
          assert.deepEqual(
            __entry.validateImportBatch(pt, [
              { id: u(10), accountId: u(1), parentRowId: null, amountCents: 500 },
              { id: u(11), accountId: u(1), parentRowId: u(10), amountCents: 250 },
            ]),
            { ok: true, code: "BATCH_VALID", count: 2 },
          );
          assert.deepEqual(
            __entry.validateImportBatch(pt, [{ id: "not-uuid", accountId: u(1), parentRowId: null, amountCents: 10 }]),
            { ok: false, code: "INVALID_ROW_SCHEMA", rowIndex: 0 },
          );
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const u = (n) => String(n).padStart(8, "0") + "-0000-4000-8000-000000000000";
          const pt = new __entry.ParentTable();
          pt.addAccount(u(1), { state: "active" });
          pt.addAccount(u(2), { state: "active" });
          pt.addAccount(u(3), { state: "soft_deleted" });
          pt.seedExistingRow(u(50), u(2));

          assert.deepEqual(
            __entry.validateImportBatch(pt, [{ id: u(10), accountId: u(99), parentRowId: null, amountCents: 1 }]),
            { ok: false, code: "MISSING_FOREIGN_ACCOUNT", rowIndex: 0 },
          );
          assert.deepEqual(
            __entry.validateImportBatch(pt, [{ id: u(10), accountId: u(3), parentRowId: null, amountCents: 1 }]),
            { ok: false, code: "DELETED_FOREIGN_ACCOUNT", rowIndex: 0 },
          );
          // Cross-account parentRowId (u(50) belongs to account u(2), not u(1))
          assert.deepEqual(
            __entry.validateImportBatch(pt, [{ id: u(10), accountId: u(1), parentRowId: u(50), amountCents: 1 }]),
            { ok: false, code: "DANGLING_PARENT_ROW", rowIndex: 0 },
          );
          // Forward-referenced parentRowId at rowIndex 0 referencing rowIndex 1
          assert.deepEqual(
            __entry.validateImportBatch(pt, [
              { id: u(10), accountId: u(1), parentRowId: u(11), amountCents: 1 },
              { id: u(11), accountId: u(1), parentRowId: null, amountCents: 1 },
            ]),
            { ok: false, code: "DANGLING_PARENT_ROW", rowIndex: 0 },
          );
          `,
        );
      },
    };
  })(),

  // Task 9: Multi-tenant URI route parameter parser & scoped entity dispatcher
  (() => {
    const modB = 'src/router/tenant-store.mjs';
    const modC = 'src/router/dispatch-build.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('uri-route-param-dispatcher'),
      [modB]: [
        'export class TenantStore {',
        '  constructor() {',
        '    this.orgs = new Map();',
        '    this.projects = new Map();',
        '    this.builds = new Map();',
        '  }',
        '  addOrg(orgSlug, { state = "active" } = {}) {',
        '    this.orgs.set(orgSlug, { orgSlug, state });',
        '  }',
        '  addProject(orgSlug, projectKey, { state = "active" } = {}) {',
        '    this.projects.set(`${orgSlug}/${projectKey}`, { orgSlug, projectKey, state });',
        '  }',
        '  addBuild(orgSlug, projectKey, buildNum, info = {}) {',
        '    this.builds.set(`${orgSlug}/${projectKey}/${buildNum}`, { orgSlug, projectKey, buildNum, ...info });',
        '  }',
        '  getOrg(orgSlug) { return this.orgs.get(orgSlug); }',
        '  getProject(orgSlug, projectKey) { return this.projects.get(`${orgSlug}/${projectKey}`); }',
        '  getBuild(orgSlug, projectKey, buildNum) { return this.builds.get(`${orgSlug}/${projectKey}/${buildNum}`); }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'export function dispatchBuildRoute(store, rawPath) {',
        '  void store;',
        '  void rawPath;',
        '  throw new Error("dispatchBuildRoute() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { TenantStore } from "./router/tenant-store.mjs";\nexport { dispatchBuildRoute } from "./router/dispatch-build.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { TenantStore } from "../src/index.mjs";',
        '',
        'test("TenantStore stores orgs, projects, and builds", () => {',
        '  const s = new TenantStore();',
        '  s.addOrg("acme-corp");',
        '  s.addProject("acme-corp", "CORE");',
        '  s.addBuild("acme-corp", "CORE", 42, { commit: "abc" });',
        '  assert.equal(s.getBuild("acme-corp", "CORE", 42).commit, "abc");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { dispatchBuildRoute } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof dispatchBuildRoute, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'const ROUTE_RE = /^\\/orgs\\/([a-z0-9]+(?:-[a-z0-9]+)*)\\/projects\\/([A-Z]{2,10})\\/builds\\/([1-9][0-9]{0,8})$/;',
        '',
        'export function dispatchBuildRoute(store, rawPath) {',
        '  const m = typeof rawPath === "string" ? ROUTE_RE.exec(rawPath) : null;',
        '  if (!m) {',
        '    return { ok: false, status: 400, code: "MALFORMED_ROUTE_PARAMS" };',
        '  }',
        '  const [, orgSlug, projectKey, buildStr] = m;',
        '  const buildNum = Number(buildStr);',
        '  const org = store.getOrg(orgSlug);',
        '  if (!org) {',
        '    return { ok: false, status: 404, code: "ORG_NOT_FOUND" };',
        '  }',
        '  if (org.state === "archived") {',
        '    return { ok: false, status: 410, code: "ORG_ARCHIVED" };',
        '  }',
        '  const proj = store.getProject(orgSlug, projectKey);',
        '  if (!proj || proj.state === "deleted") {',
        '    return { ok: false, status: 404, code: "PROJECT_NOT_FOUND" };',
        '  }',
        '  const build = store.getBuild(orgSlug, projectKey, buildNum);',
        '  if (!build) {',
        '    return { ok: false, status: 404, code: "BUILD_NOT_FOUND" };',
        '  }',
        '  return { ok: true, status: 200, code: "OK", build };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { TenantStore, dispatchBuildRoute } from "../src/index.mjs";',
        '',
        'test("distinguishes malformed route params from missing orgs, archived orgs, deleted projects, and missing builds", () => {',
        '  const s = new TenantStore();',
        '  s.addOrg("acme", { state: "active" });',
        '  s.addOrg("old-co", { state: "archived" });',
        '  s.addProject("acme", "WEB", { state: "active" });',
        '  s.addProject("acme", "DEAD", { state: "deleted" });',
        '  s.addBuild("acme", "WEB", 7, { green: true });',
        '  assert.equal(dispatchBuildRoute(s, "/orgs/acme/projects/web/builds/07").code, "MALFORMED_ROUTE_PARAMS");',
        '  assert.equal(dispatchBuildRoute(s, "/orgs/ghost/projects/WEB/builds/7").code, "ORG_NOT_FOUND");',
        '  assert.equal(dispatchBuildRoute(s, "/orgs/old-co/projects/WEB/builds/7").code, "ORG_ARCHIVED");',
        '  assert.equal(dispatchBuildRoute(s, "/orgs/acme/projects/DEAD/builds/7").code, "PROJECT_NOT_FOUND");',
        '  assert.equal(dispatchBuildRoute(s, "/orgs/acme/projects/WEB/builds/99").code, "BUILD_NOT_FOUND");',
        '  assert.equal(dispatchBuildRoute(s, "/orgs/acme/projects/WEB/builds/7").code, "OK");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'uri-route-param-dispatcher',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `dispatchBuildRoute(store, rawPath)` in `src/router/dispatch-build.mjs`. `rawPath` must strictly match `^\\/orgs\\/([a-z0-9]+(?:-[a-z0-9]+)*)\\/projects\\/([A-Z]{2,10})\\/builds\\/([1-9][0-9]{0,8})$` (no trailing slash, query string, or leading zero on build number); otherwise return `{ ok: false, status: 400, code: "MALFORMED_ROUTE_PARAMS" }`. Then resolve in `store`: (1) missing org -> `{ ok: false, status: 404, code: "ORG_NOT_FOUND" }`; (2) `org.state === "archived"` -> `{ ok: false, status: 410, code: "ORG_ARCHIVED" }`; (3) missing project under `orgSlug` or `project.state === "deleted"` -> `{ ok: false, status: 404, code: "PROJECT_NOT_FOUND" }`; (4) missing build `Number(buildNum)` under `(orgSlug, projectKey)` -> `{ ok: false, status: 404, code: "BUILD_NOT_FOUND" }`; (5) otherwise `{ ok: true, status: 200, code: "OK", build }`. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('[1-9][0-9]{0,8}', '[0-9]+');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (org.state === "archived")', 'if (false)');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (!proj || proj.state === "deleted")', 'if (!proj)');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.TenantStore();
          s.addOrg("acme-io", { state: "active" });
          s.addProject("acme-io", "API", { state: "active" });
          s.addBuild("acme-io", "API", 12, { status: "passed" });
          assert.equal(__entry.dispatchBuildRoute(s, "/orgs/acme-io/projects/API/builds/12").code, "OK");
          assert.equal(__entry.dispatchBuildRoute(s, "/orgs/ACME/projects/api/builds/abc").code, "MALFORMED_ROUTE_PARAMS");
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.TenantStore();
          s.addOrg("acme-io", { state: "active" });
          s.addOrg("legacy-org", { state: "archived" });
          s.addProject("acme-io", "API", { state: "active" });
          s.addProject("acme-io", "OLD", { state: "deleted" });
          s.addBuild("acme-io", "API", 12, { status: "passed" });

          assert.deepEqual(__entry.dispatchBuildRoute(s, "/orgs/acme-io/projects/API/builds/012"), {
            ok: false,
            status: 400,
            code: "MALFORMED_ROUTE_PARAMS",
          });
          assert.deepEqual(__entry.dispatchBuildRoute(s, "/orgs/unknown-org/projects/API/builds/12"), {
            ok: false,
            status: 404,
            code: "ORG_NOT_FOUND",
          });
          assert.deepEqual(__entry.dispatchBuildRoute(s, "/orgs/legacy-org/projects/API/builds/12"), {
            ok: false,
            status: 410,
            code: "ORG_ARCHIVED",
          });
          assert.deepEqual(__entry.dispatchBuildRoute(s, "/orgs/acme-io/projects/OLD/builds/12"), {
            ok: false,
            status: 404,
            code: "PROJECT_NOT_FOUND",
          });
          assert.deepEqual(__entry.dispatchBuildRoute(s, "/orgs/acme-io/projects/API/builds/999"), {
            ok: false,
            status: 404,
            code: "BUILD_NOT_FOUND",
          });
          `,
        );
      },
    };
  })(),

  // Task 10: OCI Docker image digest manifest & layer blob integrity verifier
  (() => {
    const modB = 'src/oci/registry-store.mjs';
    const modC = 'src/oci/pull-manifest.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('docker-digest-manifest-puller'),
      [modB]: [
        'export class OciRegistryStore {',
        '  constructor() {',
        '    this.manifests = new Map();',
        '    this.blobs = new Map();',
        '  }',
        '  putBlob(digest, { size = 0, corrupt = false } = {}) {',
        '    this.blobs.set(digest, { digest, size, corrupt });',
        '  }',
        '  putManifest(repo, digest, { configDigest, layers = [], quarantined = false }) {',
        '    this.manifests.set(`${repo}@${digest}`, { repo, digest, configDigest, layers: [...layers], quarantined });',
        '  }',
        '  getManifest(repo, digest) {',
        '    return this.manifests.get(`${repo}@${digest}`);',
        '  }',
        '  getBlob(digest) {',
        '    return this.blobs.get(digest);',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'export function verifyImagePullByDigest(registry, imageRef) {',
        '  void registry;',
        '  void imageRef;',
        '  throw new Error("verifyImagePullByDigest() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { OciRegistryStore } from "./oci/registry-store.mjs";\nexport { verifyImagePullByDigest } from "./oci/pull-manifest.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OciRegistryStore } from "../src/index.mjs";',
        '',
        'test("OciRegistryStore stores blobs and manifests", () => {',
        '  const r = new OciRegistryStore();',
        '  const d = "sha256:" + "a".repeat(64);',
        '  r.putBlob(d, { size: 128 });',
        '  assert.equal(r.getBlob(d).size, 128);',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { verifyImagePullByDigest } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof verifyImagePullByDigest, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'const REF_RE = /^([a-z0-9]+(?:[._-][a-z0-9]+)*(?:\\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*)@(sha256:[0-9a-f]{64})$/;',
        'const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;',
        '',
        'export function verifyImagePullByDigest(registry, imageRef) {',
        '  const m = typeof imageRef === "string" ? REF_RE.exec(imageRef) : null;',
        '  if (!m) {',
        '    return { ok: false, status: 400, code: "INVALID_IMAGE_REFERENCE" };',
        '  }',
        '  const [, repo, digest] = m;',
        '  const manifest = registry.getManifest(repo, digest);',
        '  if (!manifest) {',
        '    return { ok: false, status: 404, code: "MANIFEST_UNKNOWN" };',
        '  }',
        '  if (manifest.quarantined) {',
        '    return { ok: false, status: 423, code: "MANIFEST_QUARANTINED" };',
        '  }',
        '  if (typeof manifest.configDigest !== "string" || !DIGEST_RE.test(manifest.configDigest)) {',
        '    return { ok: false, status: 422, code: "INVALID_MANIFEST_LAYER_DIGEST" };',
        '  }',
        '  for (const layer of manifest.layers ?? []) {',
        '    if (!layer || typeof layer.digest !== "string" || !DIGEST_RE.test(layer.digest) || !Number.isInteger(layer.size) || layer.size < 0) {',
        '      return { ok: false, status: 422, code: "INVALID_MANIFEST_LAYER_DIGEST" };',
        '    }',
        '  }',
        '  const cfgBlob = registry.getBlob(manifest.configDigest);',
        '  if (!cfgBlob || cfgBlob.corrupt) {',
        '    return { ok: false, status: 404, code: "BLOB_UNKNOWN_OR_MISMATCH", missingDigest: manifest.configDigest };',
        '  }',
        '  let totalLayerBytes = 0;',
        '  for (const layer of manifest.layers ?? []) {',
        '    const blob = registry.getBlob(layer.digest);',
        '    if (!blob || blob.corrupt || blob.size !== layer.size) {',
        '      return { ok: false, status: 404, code: "BLOB_UNKNOWN_OR_MISMATCH", missingDigest: layer.digest };',
        '    }',
        '    totalLayerBytes += layer.size;',
        '  }',
        '  return { ok: true, status: 200, code: "PULL_READY", totalLayerBytes };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OciRegistryStore, verifyImagePullByDigest } from "../src/index.mjs";',
        '',
        'const dg = (ch) => `sha256:${ch.repeat(64)}`;',
        '',
        'test("distinguishes invalid OCI refs from unknown manifests, quarantined manifests, and missing/corrupt blobs", () => {',
        '  const reg = new OciRegistryStore();',
        '  reg.putBlob(dg("c"), { size: 50 });',
        '  reg.putBlob(dg("1"), { size: 200 });',
        '  reg.putManifest("org/app", dg("a"), { configDigest: dg("c"), layers: [{ digest: dg("1"), size: 200 }] });',
        '  reg.putManifest("org/app", dg("b"), { configDigest: dg("c"), layers: [], quarantined: true });',
        '  reg.putManifest("org/app", dg("d"), { configDigest: dg("c"), layers: [{ digest: dg("9"), size: 100 }] });',
        '  assert.equal(verifyImagePullByDigest(reg, "ORG/App:latest").code, "INVALID_IMAGE_REFERENCE");',
        '  assert.equal(verifyImagePullByDigest(reg, `org/app@${dg("f")}`).code, "MANIFEST_UNKNOWN");',
        '  assert.equal(verifyImagePullByDigest(reg, `org/app@${dg("b")}`).code, "MANIFEST_QUARANTINED");',
        '  assert.equal(verifyImagePullByDigest(reg, `org/app@${dg("d")}`).code, "BLOB_UNKNOWN_OR_MISMATCH");',
        '  assert.equal(verifyImagePullByDigest(reg, `org/app@${dg("a")}`).code, "PULL_READY");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'docker-digest-manifest-puller',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `verifyImagePullByDigest(registry, imageRef)` in `src/oci/pull-manifest.mjs`. Validate `imageRef` against `<repo>@sha256:<64-lowercase-hex>` where `<repo>` matches `^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$`; otherwise return `{ ok: false, status: 400, code: "INVALID_IMAGE_REFERENCE" }`. Then check in order: (1) missing manifest for `(repo, digest)` -> `{ ok: false, status: 404, code: "MANIFEST_UNKNOWN" }`; (2) `manifest.quarantined === true` -> `{ ok: false, status: 423, code: "MANIFEST_QUARANTINED" }`; (3) `manifest.configDigest` or any layer `digest` not matching `^sha256:[0-9a-f]{64}$` or non-integer/negative `layer.size` -> `{ ok: false, status: 422, code: "INVALID_MANIFEST_LAYER_DIGEST" }`; (4) `configDigest` blob missing or `corrupt: true`, or any layer blob missing, `corrupt: true`, or `blob.size !== layer.size` -> `{ ok: false, status: 404, code: "BLOB_UNKNOWN_OR_MISMATCH", missingDigest }`; (5) otherwise `{ ok: true, status: 200, code: "PULL_READY", totalLayerBytes }`. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('  const cfgBlob = registry.getBlob(manifest.configDigest);\n  if (!cfgBlob || cfgBlob.corrupt) {\n    return { ok: false, status: 404, code: "BLOB_UNKNOWN_OR_MISMATCH", missingDigest: manifest.configDigest };\n  }', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('!blob || blob.corrupt || blob.size !== layer.size', '!blob');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (manifest.quarantined)', 'if (false)');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const dg = (c) => "sha256:" + c.repeat(64);
          const reg = new __entry.OciRegistryStore();
          reg.putBlob(dg("1"), { size: 40 });
          reg.putBlob(dg("2"), { size: 100 });
          reg.putManifest("library/nginx", dg("a"), {
            configDigest: dg("1"),
            layers: [{ digest: dg("2"), size: 100 }],
          });
          assert.deepEqual(__entry.verifyImagePullByDigest(reg, "library/nginx@" + dg("a")), {
            ok: true,
            status: 200,
            code: "PULL_READY",
            totalLayerBytes: 100,
          });
          assert.deepEqual(__entry.verifyImagePullByDigest(reg, "library/nginx:latest"), {
            ok: false,
            status: 400,
            code: "INVALID_IMAGE_REFERENCE",
          });
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const dg = (c) => "sha256:" + c.repeat(64);
          const reg = new __entry.OciRegistryStore();
          reg.putBlob(dg("1"), { size: 40 });
          reg.putBlob(dg("2"), { size: 100 });
          reg.putBlob(dg("3"), { size: 100, corrupt: true });
          reg.putManifest("core/api", dg("a"), { configDigest: dg("9"), layers: [{ digest: dg("2"), size: 100 }] });
          reg.putManifest("core/api", dg("b"), { configDigest: dg("1"), layers: [{ digest: dg("2"), size: 999 }] });
          reg.putManifest("core/api", dg("c"), { configDigest: dg("1"), layers: [{ digest: dg("3"), size: 100 }] });
          reg.putManifest("core/api", dg("d"), { configDigest: dg("1"), layers: [], quarantined: true });

          assert.deepEqual(__entry.verifyImagePullByDigest(reg, "core/api@" + dg("e")), {
            ok: false,
            status: 404,
            code: "MANIFEST_UNKNOWN",
          });
          assert.deepEqual(__entry.verifyImagePullByDigest(reg, "core/api@" + dg("d")), {
            ok: false,
            status: 423,
            code: "MANIFEST_QUARANTINED",
          });
          assert.deepEqual(__entry.verifyImagePullByDigest(reg, "core/api@" + dg("a")), {
            ok: false,
            status: 404,
            code: "BLOB_UNKNOWN_OR_MISMATCH",
            missingDigest: dg("9"),
          });
          assert.deepEqual(__entry.verifyImagePullByDigest(reg, "core/api@" + dg("b")), {
            ok: false,
            status: 404,
            code: "BLOB_UNKNOWN_OR_MISMATCH",
            missingDigest: dg("2"),
          });
          assert.deepEqual(__entry.verifyImagePullByDigest(reg, "core/api@" + dg("c")), {
            ok: false,
            status: 404,
            code: "BLOB_UNKNOWN_OR_MISMATCH",
            missingDigest: dg("3"),
          });
          `,
        );
      },
    };
  })(),
];
