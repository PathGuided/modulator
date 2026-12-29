import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export function makeCommonFiles(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module","scripts":{"test":"node --test"}}\n`,
    'src/config/defaults.mjs': 'export const RUNTIME_PROFILE = "strict";\n',
    'src/logging/trace.mjs': 'export function formatSpan(scope, label) { return `${scope}::${label}`; }\n',
    'src/utils/numbers.mjs': 'export function clampIndex(n, max) { const v = Math.trunc(Number(n) || 0); return Math.max(0, Math.min(v, max)); }\n',
    'src/errors/domain-error.mjs': 'export class SavepointError extends Error {}\n',
    'tests/helpers.mjs': 'export function makeStamp(seq = 1) { return `sp-${seq}`; }\n',
  };
}

export const TASKS_PART1 = [
  // Task 1: CLI repeatable flag accumulator with named savepoints
  (() => {
    const modA = 'src/cli/defaults.mjs';
    const modB = 'src/cli/savepoint-stack.mjs';
    const modC = 'src/cli/option-accumulator.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('cli-flag-accumulator-savepoint'),
      [modA]: 'export const DEFAULT_TAGS = ["general"];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class SavepointStack {',
        '  constructor() {',
        '    this.entries = [];',
        '  }',
        '  record(name, payload) {',
        '    const idx = this.entries.findIndex((e) => e.name === name);',
        '    const item = { name, payload };',
        '    if (idx >= 0) this.entries[idx] = item;',
        '    else this.entries.push(item);',
        '  }',
        '  read(name) {',
        '    const idx = this.entries.findIndex((e) => e.name === name);',
        '    if (idx === -1) throw new SavepointError(`Unknown savepoint: ${name}`);',
        '    return this.entries[idx].payload;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_TAGS } from "./defaults.mjs";',
        'import { SavepointStack } from "./savepoint-stack.mjs";',
        '',
        'export class OptionAccumulator {',
        '  constructor(opts = {}) {',
        '    this.strict = Boolean(opts.strict);',
        '    this.tags = Array.isArray(opts.presetTags) ? opts.presetTags : [...DEFAULT_TAGS];',
        '    this.positionals = [];',
        '    this.savepoints = new SavepointStack();',
        '  }',
        '  parseTokens(tokens = []) {',
        '    for (const tok of tokens) {',
        '      if (tok.startsWith("--tag=")) {',
        '        this.tags.push(tok.slice(6));',
        '      } else if (tok === "--pop-tag") {',
        '        if (this.tags.length > 0) this.tags.pop();',
        '      } else {',
        '        this.positionals.push(tok);',
        '      }',
        '    }',
        '    return this.summary();',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot(name) not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore(name) not implemented");',
        '  }',
        '  summary() {',
        '    return { strict: this.strict, tags: [...this.tags], positionals: [...this.positionals] };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_TAGS } from "./cli/defaults.mjs";\nexport { OptionAccumulator } from "./cli/option-accumulator.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OptionAccumulator, DEFAULT_TAGS } from "../src/index.mjs";',
        '',
        'test("accumulates repeatable --tag flags without mutating DEFAULT_TAGS", () => {',
        '  const acc = new OptionAccumulator({ strict: true });',
        '  const out = acc.parseTokens(["--tag=canary", "deploy", "--tag=eu"]);',
        '  assert.deepEqual(out.tags, ["general", "canary", "eu"]);',
        '  assert.deepEqual(out.positionals, ["deploy"]);',
        '  assert.deepEqual(DEFAULT_TAGS, ["general"]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OptionAccumulator, DEFAULT_TAGS } from "../src/index.mjs";',
        '',
        'test("baseline default export remains intact", () => {',
        '  assert.deepEqual(DEFAULT_TAGS, ["general"]);',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class SavepointStack {',
        '  constructor() { this.entries = []; }',
        '  record(name, payload) {',
        '    const idx = this.entries.findIndex((e) => e.name === name);',
        '    const snap = { tags: [...payload.tags], positionals: [...payload.positionals] };',
        '    if (idx >= 0) { this.entries = this.entries.slice(0, idx + 1); this.entries[idx] = { name, payload: snap }; }',
        '    else this.entries.push({ name, payload: snap });',
        '  }',
        '  restoreTo(name) {',
        '    const idx = this.entries.findIndex((e) => e.name === name);',
        '    if (idx === -1) throw new SavepointError(`Unknown savepoint: ${name}`);',
        '    this.entries = this.entries.slice(0, idx + 1);',
        '    const s = this.entries[idx].payload;',
        '    return { tags: [...s.tags], positionals: [...s.positionals] };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot(name) not implemented");', '    this.savepoints.record(name, { tags: this.tags, positionals: this.positionals });')
        .replace('    throw new Error("restore(name) not implemented");', '    const snap = this.savepoints.restoreTo(name);\n    this.tags = snap.tags;\n    this.positionals = snap.positionals;\n    return this.summary();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OptionAccumulator, DEFAULT_TAGS } from "../src/index.mjs";',
        '',
        'test("restores tags and positionals across savepoints", () => {',
        '  const acc = new OptionAccumulator({ presetTags: ["v1"] });',
        '  acc.snapshot("s1");',
        '  acc.parseTokens(["--tag=v2", "run"]);',
        '  acc.snapshot("s2");',
        '  acc.restore("s1");',
        '  assert.deepEqual(acc.summary().tags, ["v1"]);',
        '  assert.notEqual(acc.tags, DEFAULT_TAGS);',
        '  assert.throws(() => acc.restore("s2"));',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC].replace(
        'this.tags = Array.isArray(opts.presetTags) ? opts.presetTags : [...DEFAULT_TAGS];',
        'this.tags = Array.isArray(opts.presetTags) ? [...opts.presetTags] : [...DEFAULT_TAGS];',
      );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OptionAccumulator, DEFAULT_TAGS } from "../src/index.mjs";',
        '',
        'test("restores savepoints without mutating caller-owned presetTags array", () => {',
        '  const callerTags = ["seed-a", "seed-b"];',
        '  const refBefore = callerTags;',
        '  const acc = new OptionAccumulator({ presetTags: callerTags });',
        '  acc.snapshot("s1");',
        '  acc.parseTokens(["--tag=temp", "--pop-tag", "--pop-tag", "cmd"]);',
        '  acc.snapshot("s2");',
        '  acc.restore("s1");',
        '  assert.equal(callerTags, refBefore);',
        '  assert.deepEqual(callerTags, ["seed-a", "seed-b"]);',
        '  assert.deepEqual(acc.summary().tags, ["seed-a", "seed-b"]);',
        '  assert.notEqual(acc.tags, DEFAULT_TAGS);',
        '  assert.throws(() => acc.restore("s2"));',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'cli-flag-accumulator-savepoint',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement named savepoint `snapshot(name)` and `restore(name)` on `OptionAccumulator` across `src/cli/*`. `snapshot(name)` captures the current `tags` and `positionals` state (overwriting `name` and discarding any newer savepoints if `name` already exists). `restore(name)` restores `tags` and `positionals` to savepoint `name` so intermediate operations have no lingering effect, prunes any savepoints recorded after `name`, leaves `name` available for repeated restores even if further `parseTokens` calls occur after restoring, and returns `this.summary()` (throwing an Error if `name` does not exist). Add unit tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace(
          'return { tags: [...s.tags], positionals: [...s.positionals] };',
          'return s;',
        );
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.entries = this.entries.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const d = new __entry.OptionAccumulator();
          assert.notEqual(d.tags, __entry.DEFAULT_TAGS);
          d.snapshot("a");
          d.parseTokens(["--tag=x", "build"]);
          d.snapshot("b");
          d.parseTokens(["--tag=y"]);
          const r1 = d.restore("a");
          assert.deepEqual(r1.tags, ["general"]);
          assert.deepEqual(r1.positionals, []);
          let threw = false;
          try { d.restore("b"); } catch { threw = true; }
          assert.equal(threw, true, "Expected child savepoint b to be pruned after restoring a");
          d.parseTokens(["--tag=z"]);
          const r2 = d.restore("a");
          assert.deepEqual(r2.tags, ["general"]);
          assert.deepEqual(__entry.DEFAULT_TAGS, ["general"]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const callerPreset = ["core", "cli"];
          const opts = { presetTags: callerPreset, strict: true };
          const acc = new __entry.OptionAccumulator(opts);
          acc.snapshot("base");
          acc.parseTokens(["--pop-tag", "--tag=mutated", "--tag=extra", "deploy"]);
          acc.restore("base");
          assert.equal(opts.presetTags, callerPreset);
          assert.deepEqual(callerPreset, ["core", "cli"]);
          callerPreset.push("post-caller-edit");
          assert.deepEqual(acc.summary().tags, ["core", "cli"]);
          `,
        );
      },
    };
  })(),

  // Task 2: ORM Unit-of-Work entity dirty-label tracker with nested savepoints
  (() => {
    const modA = 'src/uow/defaults.mjs';
    const modB = 'src/uow/savepoint-journal.mjs';
    const modC = 'src/uow/entity-tag-tracker.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('uow-entity-tag-savepoint'),
      [modA]: 'export const DEFAULT_LABELS = ["persisted"];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class SavepointJournal {',
        '  constructor() {',
        '    this.frames = [];',
        '  }',
        '  pushFrame(label, state) {',
        '    this.frames.push({ label, state });',
        '  }',
        '  findFrame(label) {',
        '    const hit = this.frames.find((f) => f.label === label);',
        '    if (!hit) throw new SavepointError(`Missing savepoint ${label}`);',
        '    return hit.state;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_LABELS } from "./defaults.mjs";',
        'import { SavepointJournal } from "./savepoint-journal.mjs";',
        '',
        'export class EntityTagTracker {',
        '  constructor(opts = {}) {',
        '    this.entityId = opts.entityId ?? "ent-0";',
        '    this.labels = opts.initialLabels ?? [...DEFAULT_LABELS];',
        '    this.dirtyCount = 0;',
        '    this.journal = new SavepointJournal();',
        '  }',
        '  stageLabel(label) {',
        '    if (!this.labels.includes(label)) {',
        '      this.labels.push(label);',
        '      this.dirtyCount += 1;',
        '    }',
        '  }',
        '  removeLabel(label) {',
        '    const idx = this.labels.indexOf(label);',
        '    if (idx !== -1) {',
        '      this.labels.splice(idx, 1);',
        '      this.dirtyCount += 1;',
        '    }',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore not implemented");',
        '  }',
        '  inspect() {',
        '    return { entityId: this.entityId, labels: [...this.labels], dirtyCount: this.dirtyCount };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_LABELS } from "./uow/defaults.mjs";\nexport { EntityTagTracker } from "./uow/entity-tag-tracker.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EntityTagTracker, DEFAULT_LABELS } from "../src/index.mjs";',
        '',
        'test("stages and removes entity labels while keeping DEFAULT_LABELS clean", () => {',
        '  const tr = new EntityTagTracker({ entityId: "order-7" });',
        '  tr.stageLabel("archived");',
        '  tr.removeLabel("persisted");',
        '  assert.deepEqual(tr.inspect(), { entityId: "order-7", labels: ["archived"], dirtyCount: 2 });',
        '  assert.deepEqual(DEFAULT_LABELS, ["persisted"]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EntityTagTracker } from "../src/index.mjs";',
        '',
        'test("constructs tracker", () => {',
        '  const tr = new EntityTagTracker();',
        '  assert.equal(tr.inspect().dirtyCount, 0);',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class SavepointJournal {',
        '  constructor() { this.frames = []; }',
        '  pushFrame(label, state) {',
        '    const idx = this.frames.findIndex((x) => x.label === label);',
        '    const copy = { labels: [...state.labels], dirtyCount: state.dirtyCount };',
        '    if (idx >= 0) { this.frames = this.frames.slice(0, idx + 1); this.frames[idx] = { label, state: copy }; }',
        '    else this.frames.push({ label, state: copy });',
        '  }',
        '  rollbackTo(label) {',
        '    const idx = this.frames.findIndex((x) => x.label === label);',
        '    if (idx === -1) throw new SavepointError(`Missing savepoint ${label}`);',
        '    this.frames = this.frames.slice(0, idx + 1);',
        '    const s = this.frames[idx].state;',
        '    return { labels: [...s.labels], dirtyCount: s.dirtyCount };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot not implemented");', '    this.journal.pushFrame(name, { labels: this.labels, dirtyCount: this.dirtyCount });')
        .replace('    throw new Error("restore not implemented");', '    const s = this.journal.rollbackTo(name);\n    this.labels = s.labels;\n    this.dirtyCount = s.dirtyCount;\n    return this.inspect();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EntityTagTracker, DEFAULT_LABELS } from "../src/index.mjs";',
        '',
        'test("rolls back staged labels", () => {',
        '  const tr = new EntityTagTracker({ initialLabels: ["draft"] });',
        '  tr.snapshot("sp1");',
        '  tr.stageLabel("review");',
        '  tr.restore("sp1");',
        '  assert.deepEqual(tr.inspect().labels, ["draft"]);',
        '  assert.notEqual(tr.labels, DEFAULT_LABELS);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC].replace(
        'this.labels = opts.initialLabels ?? [...DEFAULT_LABELS];',
        'this.labels = opts.initialLabels ? [...opts.initialLabels] : [...DEFAULT_LABELS];',
      );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EntityTagTracker } from "../src/index.mjs";',
        '',
        'test("rolls back without mutating caller initialLabels array", () => {',
        '  const callerLabels = ["draft", "vip"];',
        '  const tr = new EntityTagTracker({ initialLabels: callerLabels });',
        '  tr.snapshot("sp1");',
        '  tr.removeLabel("draft");',
        '  tr.stageLabel("flagged");',
        '  tr.restore("sp1");',
        '  assert.deepEqual(callerLabels, ["draft", "vip"]);',
        '  assert.deepEqual(tr.inspect().labels, ["draft", "vip"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'uow-entity-tag-savepoint',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement named savepoint `snapshot(name)` and `restore(name)` on `EntityTagTracker` across `src/uow/*`. `snapshot(name)` records `labels` and `dirtyCount` (replacing `name` and pruning later savepoints if `name` already exists). `restore(name)` rolls back `labels` and `dirtyCount` cleanly without leaked side effects from intermediate `stageLabel`/`removeLabel` calls, discards any savepoints created after `name`, keeps `name` valid for repeated restores, and returns `this.inspect()` (throwing an Error on unknown `name`). Add tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace('return { labels: [...s.labels], dirtyCount: s.dirtyCount };', 'return s;');
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.frames = this.frames.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const tr = new __entry.EntityTagTracker();
          assert.notEqual(tr.labels, __entry.DEFAULT_LABELS);
          tr.snapshot("outer");
          tr.stageLabel("hot");
          tr.snapshot("inner");
          tr.removeLabel("persisted");
          const out1 = tr.restore("outer");
          assert.deepEqual(out1.labels, ["persisted"]);
          assert.equal(out1.dirtyCount, 0);
          let innerGone = false;
          try { tr.restore("inner"); } catch { innerGone = true; }
          assert.equal(innerGone, true);
          tr.stageLabel("again");
          assert.deepEqual(tr.restore("outer").labels, ["persisted"]);
          assert.deepEqual(__entry.DEFAULT_LABELS, ["persisted"]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const externalLabels = ["tenant-a", "locked"];
          const init = { entityId: "e-9", initialLabels: externalLabels };
          const tr = new __entry.EntityTagTracker(init);
          tr.snapshot("s0");
          tr.removeLabel("locked");
          tr.stageLabel("temp-dirty");
          tr.restore("s0");
          assert.equal(init.initialLabels, externalLabels);
          assert.deepEqual(externalLabels, ["tenant-a", "locked"]);
          externalLabels.push("caller-after");
          assert.deepEqual(tr.inspect().labels, ["tenant-a", "locked"]);
          `,
        );
      },
    };
  })(),

  // Task 3: HTTP CORS origin allowlist Set sandbox with checkpoint/restore
  (() => {
    const modA = 'src/cors/defaults.mjs';
    const modB = 'src/cors/checkpoint-store.mjs';
    const modC = 'src/cors/origin-sandbox.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('http-cors-origin-sandbox'),
      [modA]: 'export const DEFAULT_ORIGINS = ["https://app.internal"];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class OriginCheckpointStore {',
        '  constructor() {',
        '    this.checkpoints = [];',
        '  }',
        '  put(name, data) {',
        '    this.checkpoints.push({ name, data });',
        '  }',
        '  get(name) {',
        '    const found = this.checkpoints.find((c) => c.name === name);',
        '    if (!found) throw new SavepointError(`Unknown checkpoint: ${name}`);',
        '    return found.data;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_ORIGINS } from "./defaults.mjs";',
        'import { OriginCheckpointStore } from "./checkpoint-store.mjs";',
        '',
        'export class OriginSandbox {',
        '  constructor(opts = {}) {',
        '    this.allowCredentials = Boolean(opts.allowCredentials);',
        '    this.allowOrigins = opts.allowOrigins instanceof Set',
        '      ? opts.allowOrigins',
        '      : new Set(opts.allowOrigins ?? DEFAULT_ORIGINS);',
        '    this.revocations = 0;',
        '    this.store = new OriginCheckpointStore();',
        '  }',
        '  grantOrigin(origin) {',
        '    this.allowOrigins.add(origin);',
        '  }',
        '  revokeOrigin(origin) {',
        '    if (this.allowOrigins.delete(origin)) {',
        '      this.revocations += 1;',
        '    }',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore not implemented");',
        '  }',
        '  status() {',
        '    return {',
        '      allowCredentials: this.allowCredentials,',
        '      origins: [...this.allowOrigins],',
        '      revocations: this.revocations,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_ORIGINS } from "./cors/defaults.mjs";\nexport { OriginSandbox } from "./cors/origin-sandbox.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OriginSandbox, DEFAULT_ORIGINS } from "../src/index.mjs";',
        '',
        'test("grants and revokes origins without altering DEFAULT_ORIGINS", () => {',
        '  const sb = new OriginSandbox({ allowCredentials: true });',
        '  sb.grantOrigin("https://preview.internal");',
        '  sb.revokeOrigin("https://app.internal");',
        '  assert.deepEqual(sb.status().origins, ["https://preview.internal"]);',
        '  assert.equal(sb.status().revocations, 1);',
        '  assert.deepEqual(DEFAULT_ORIGINS, ["https://app.internal"]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OriginSandbox } from "../src/index.mjs";',
        '',
        'test("initializes default origin sandbox", () => {',
        '  const sb = new OriginSandbox();',
        '  assert.deepEqual(sb.status().origins, ["https://app.internal"]);',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class OriginCheckpointStore {',
        '  constructor() { this.checkpoints = []; }',
        '  put(name, data) {',
        '    const idx = this.checkpoints.findIndex((c) => c.name === name);',
        '    const saved = { origins: new Set(data.origins), revocations: data.revocations };',
        '    if (idx >= 0) { this.checkpoints = this.checkpoints.slice(0, idx + 1); this.checkpoints[idx] = { name, data: saved }; }',
        '    else this.checkpoints.push({ name, data: saved });',
        '  }',
        '  restore(name) {',
        '    const idx = this.checkpoints.findIndex((c) => c.name === name);',
        '    if (idx === -1) throw new SavepointError(`Unknown checkpoint: ${name}`);',
        '    this.checkpoints = this.checkpoints.slice(0, idx + 1);',
        '    const d = this.checkpoints[idx].data;',
        '    return { origins: new Set(d.origins), revocations: d.revocations };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot not implemented");', '    this.store.put(name, { origins: this.allowOrigins, revocations: this.revocations });')
        .replace('    throw new Error("restore not implemented");', '    const snap = this.store.restore(name);\n    this.allowOrigins = snap.origins;\n    this.revocations = snap.revocations;\n    return this.status();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OriginSandbox } from "../src/index.mjs";',
        '',
        'test("restores origin set across checkpoints", () => {',
        '  const sb = new OriginSandbox({ allowOrigins: new Set(["https://a.test"]) });',
        '  sb.snapshot("c1");',
        '  sb.grantOrigin("https://b.test");',
        '  sb.restore("c1");',
        '  assert.deepEqual(sb.status().origins, ["https://a.test"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC].replace(
        '    this.allowOrigins = opts.allowOrigins instanceof Set\n      ? opts.allowOrigins\n      : new Set(opts.allowOrigins ?? DEFAULT_ORIGINS);',
        '    this.allowOrigins = new Set(opts.allowOrigins ?? DEFAULT_ORIGINS);',
      );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { OriginSandbox } from "../src/index.mjs";',
        '',
        'test("restores checkpoints without mutating caller-supplied Set", () => {',
        '  const callerSet = new Set(["https://a.test", "https://b.test"]);',
        '  const sb = new OriginSandbox({ allowOrigins: callerSet });',
        '  sb.snapshot("c1");',
        '  sb.revokeOrigin("https://a.test");',
        '  sb.grantOrigin("https://evil.test");',
        '  sb.restore("c1");',
        '  assert.deepEqual([...callerSet], ["https://a.test", "https://b.test"]);',
        '  assert.deepEqual(sb.status().origins, ["https://a.test", "https://b.test"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'http-cors-origin-sandbox',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement named checkpoint `snapshot(name)` and `restore(name)` on `OriginSandbox` across `src/cors/*`. `snapshot(name)` captures `allowOrigins` and `revocations` (overwriting `name` and pruning later checkpoints if `name` already exists). `restore(name)` rolls back temporary `grantOrigin`/`revokeOrigin` changes to checkpoint `name` without side effects, discards checkpoints recorded after `name`, preserves `name` for repeated restores, and returns `this.status()` (throwing an Error if `name` is unknown). Add tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace('return { origins: new Set(d.origins), revocations: d.revocations };', 'return d;');
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.checkpoints = this.checkpoints.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const sb = new __entry.OriginSandbox();
          sb.snapshot("root");
          sb.grantOrigin("https://s1.test");
          sb.snapshot("child");
          sb.revokeOrigin("https://app.internal");
          const st = sb.restore("root");
          assert.deepEqual(st.origins, ["https://app.internal"]);
          assert.equal(st.revocations, 0);
          let childPruned = false;
          try { sb.restore("child"); } catch { childPruned = true; }
          assert.equal(childPruned, true);
          sb.grantOrigin("https://s2.test");
          assert.deepEqual(sb.restore("root").origins, ["https://app.internal"]);
          assert.deepEqual(__entry.DEFAULT_ORIGINS, ["https://app.internal"]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const callerOrigins = new Set(["https://portal.example", "https://api.example"]);
          const cfg = { allowOrigins: callerOrigins, allowCredentials: true };
          const sb = new __entry.OriginSandbox(cfg);
          sb.snapshot("before");
          sb.revokeOrigin("https://portal.example");
          sb.grantOrigin("https://temp.example");
          sb.restore("before");
          assert.equal(cfg.allowOrigins, callerOrigins);
          assert.deepEqual([...callerOrigins], ["https://portal.example", "https://api.example"]);
          callerOrigins.add("https://caller-later.example");
          assert.deepEqual(sb.status().origins, ["https://portal.example", "https://api.example"]);
          `,
        );
      },
    };
  })(),

  // Task 4: Speculative DAG ready-queue scheduler with backtrack savepoints
  (() => {
    const modA = 'src/dag/defaults.mjs';
    const modB = 'src/dag/checkpoint-stack.mjs';
    const modC = 'src/dag/ready-queue-planner.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('dag-ready-queue-backtrack'),
      [modA]: 'export const DEFAULT_SEEDS = ["bootstrap"];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class PlannerCheckpointStack {',
        '  constructor() {',
        '    this.stack = [];',
        '  }',
        '  save(name, snap) {',
        '    this.stack.push({ name, snap });',
        '  }',
        '  load(name) {',
        '    const item = this.stack.find((s) => s.name === name);',
        '    if (!item) throw new SavepointError(`No checkpoint ${name}`);',
        '    return item.snap;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_SEEDS } from "./defaults.mjs";',
        'import { PlannerCheckpointStack } from "./checkpoint-stack.mjs";',
        '',
        'export class ReadyQueuePlanner {',
        '  constructor(opts = {}) {',
        '    this.ready = Array.isArray(opts.seedQueue) ? opts.seedQueue : [...DEFAULT_SEEDS];',
        '    this.dispatched = [];',
        '    this.checkpoints = new PlannerCheckpointStack();',
        '  }',
        '  enqueue(nodeIds = []) {',
        '    this.ready.push(...nodeIds);',
        '    this.ready.sort();',
        '  }',
        '  popNext() {',
        '    const next = this.ready.shift() ?? null;',
        '    if (next !== null) this.dispatched.push(next);',
        '    return next;',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore not implemented");',
        '  }',
        '  view() {',
        '    return { ready: [...this.ready], dispatched: [...this.dispatched] };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_SEEDS } from "./dag/defaults.mjs";\nexport { ReadyQueuePlanner } from "./dag/ready-queue-planner.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ReadyQueuePlanner, DEFAULT_SEEDS } from "../src/index.mjs";',
        '',
        'test("enqueues sorted nodes and pops next without mutating DEFAULT_SEEDS", () => {',
        '  const p = new ReadyQueuePlanner();',
        '  p.enqueue(["compile", "analyze"]);',
        '  assert.equal(p.popNext(), "analyze");',
        '  assert.deepEqual(p.view(), { ready: ["bootstrap", "compile"], dispatched: ["analyze"] });',
        '  assert.deepEqual(DEFAULT_SEEDS, ["bootstrap"]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ReadyQueuePlanner } from "../src/index.mjs";',
        '',
        'test("creates planner with defaults", () => {',
        '  const p = new ReadyQueuePlanner();',
        '  assert.deepEqual(p.view().ready, ["bootstrap"]);',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class PlannerCheckpointStack {',
        '  constructor() { this.stack = []; }',
        '  save(name, snap) {',
        '    const idx = this.stack.findIndex((s) => s.name === name);',
        '    const copy = { ready: [...snap.ready], dispatched: [...snap.dispatched] };',
        '    if (idx >= 0) { this.stack = this.stack.slice(0, idx + 1); this.stack[idx] = { name, snap: copy }; }',
        '    else this.stack.push({ name, snap: copy });',
        '  }',
        '  backtrack(name) {',
        '    const idx = this.stack.findIndex((s) => s.name === name);',
        '    if (idx === -1) throw new SavepointError(`No checkpoint ${name}`);',
        '    this.stack = this.stack.slice(0, idx + 1);',
        '    const s = this.stack[idx].snap;',
        '    return { ready: [...s.ready], dispatched: [...s.dispatched] };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot not implemented");', '    this.checkpoints.save(name, { ready: this.ready, dispatched: this.dispatched });')
        .replace('    throw new Error("restore not implemented");', '    const s = this.checkpoints.backtrack(name);\n    this.ready = s.ready;\n    this.dispatched = s.dispatched;\n    return this.view();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ReadyQueuePlanner } from "../src/index.mjs";',
        '',
        'test("backtracks speculative queue operations", () => {',
        '  const p = new ReadyQueuePlanner({ seedQueue: ["task-z", "task-a"] });',
        '  p.snapshot("s0");',
        '  p.enqueue(["task-b"]);',
        '  p.popNext();',
        '  p.restore("s0");',
        '  assert.deepEqual(p.view().ready, ["task-z", "task-a"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC].replace(
        'this.ready = Array.isArray(opts.seedQueue) ? opts.seedQueue : [...DEFAULT_SEEDS];',
        'this.ready = Array.isArray(opts.seedQueue) ? [...opts.seedQueue] : [...DEFAULT_SEEDS];',
      );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ReadyQueuePlanner } from "../src/index.mjs";',
        '',
        'test("backtracks speculative queue without sorting or shifting caller seedQueue", () => {',
        '  const callerSeeds = ["zeta", "alpha"];',
        '  const p = new ReadyQueuePlanner({ seedQueue: callerSeeds });',
        '  p.snapshot("s0");',
        '  p.enqueue(["beta"]);',
        '  p.popNext();',
        '  p.restore("s0");',
        '  assert.deepEqual(callerSeeds, ["zeta", "alpha"]);',
        '  assert.deepEqual(p.view().ready, ["zeta", "alpha"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'dag-ready-queue-backtrack',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement speculative backtrack `snapshot(name)` and `restore(name)` on `ReadyQueuePlanner` across `src/dag/*`. `snapshot(name)` records `ready` and `dispatched` (overwriting `name` and discarding newer checkpoints if `name` exists). `restore(name)` rolls back speculative `enqueue`/`popNext` steps cleanly without leaked side effects, prunes any checkpoints saved after `name`, keeps `name` reusable across repeated restores, and returns `this.view()` (throwing an Error if `name` is unknown). Add tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace('return { ready: [...s.ready], dispatched: [...s.dispatched] };', 'return s;');
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.stack = this.stack.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const p = new __entry.ReadyQueuePlanner();
          assert.notEqual(p.ready, __entry.DEFAULT_SEEDS);
          p.snapshot("k1");
          p.enqueue(["m1"]);
          p.popNext();
          p.snapshot("k2");
          p.popNext();
          const v = p.restore("k1");
          assert.deepEqual(v, { ready: ["bootstrap"], dispatched: [] });
          let k2Pruned = false;
          try { p.restore("k2"); } catch { k2Pruned = true; }
          assert.equal(k2Pruned, true);
          p.popNext();
          assert.deepEqual(p.restore("k1").ready, ["bootstrap"]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const seedQueue = ["stage-c", "stage-a"];
          const opts = { seedQueue };
          const p = new __entry.ReadyQueuePlanner(opts);
          p.snapshot("sp");
          p.enqueue(["stage-b"]);
          p.popNext();
          p.restore("sp");
          assert.equal(opts.seedQueue, seedQueue);
          assert.deepEqual(seedQueue, ["stage-c", "stage-a"]);
          seedQueue.push("caller-only");
          assert.deepEqual(p.view().ready, ["stage-c", "stage-a"]);
          `,
        );
      },
    };
  })(),

  // Task 5: Multi-step onboarding wizard selection draft with undo savepoints
  (() => {
    const modA = 'src/wizard/defaults.mjs';
    const modB = 'src/wizard/draft-history.mjs';
    const modC = 'src/wizard/wizard-draft-session.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('wizard-selection-step-undo'),
      [modA]: 'export const DEFAULT_CHOICES = ["email-alerts"];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class DraftHistoryStack {',
        '  constructor() {',
        '    this.items = [];',
        '  }',
        '  capture(name, state) {',
        '    this.items.push({ name, state });',
        '  }',
        '  lookup(name) {',
        '    const hit = this.items.find((i) => i.name === name);',
        '    if (!hit) throw new SavepointError(`Unknown draft checkpoint ${name}`);',
        '    return hit.state;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_CHOICES } from "./defaults.mjs";',
        'import { DraftHistoryStack } from "./draft-history.mjs";',
        '',
        'export class WizardDraftSession {',
        '  constructor(opts = {}) {',
        '    this.step = opts.startStep ?? 1;',
        '    this.choices = Array.isArray(opts.initialChoices) ? opts.initialChoices : [...DEFAULT_CHOICES];',
        '    this.history = new DraftHistoryStack();',
        '  }',
        '  toggleChoice(choice) {',
        '    const idx = this.choices.indexOf(choice);',
        '    if (idx >= 0) this.choices.splice(idx, 1);',
        '    else this.choices.push(choice);',
        '  }',
        '  advanceStep() {',
        '    this.step += 1;',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore not implemented");',
        '  }',
        '  currentState() {',
        '    return { step: this.step, choices: [...this.choices] };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_CHOICES } from "./wizard/defaults.mjs";\nexport { WizardDraftSession } from "./wizard/wizard-draft-session.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { WizardDraftSession, DEFAULT_CHOICES } from "../src/index.mjs";',
        '',
        'test("toggles choices and advances step without mutating DEFAULT_CHOICES", () => {',
        '  const w = new WizardDraftSession();',
        '  w.toggleChoice("sms-2fa");',
        '  w.toggleChoice("email-alerts");',
        '  w.advanceStep();',
        '  assert.deepEqual(w.currentState(), { step: 2, choices: ["sms-2fa"] });',
        '  assert.deepEqual(DEFAULT_CHOICES, ["email-alerts"]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { WizardDraftSession } from "../src/index.mjs";',
        '',
        'test("starts at step 1 by default", () => {',
        '  const w = new WizardDraftSession();',
        '  assert.equal(w.currentState().step, 1);',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class DraftHistoryStack {',
        '  constructor() { this.items = []; }',
        '  capture(name, state) {',
        '    const idx = this.items.findIndex((i) => i.name === name);',
        '    const copy = { step: state.step, choices: [...state.choices] };',
        '    if (idx >= 0) { this.items = this.items.slice(0, idx + 1); this.items[idx] = { name, state: copy }; }',
        '    else this.items.push({ name, state: copy });',
        '  }',
        '  rewind(name) {',
        '    const idx = this.items.findIndex((i) => i.name === name);',
        '    if (idx === -1) throw new SavepointError(`Unknown draft checkpoint ${name}`);',
        '    this.items = this.items.slice(0, idx + 1);',
        '    const s = this.items[idx].state;',
        '    return { step: s.step, choices: [...s.choices] };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot not implemented");', '    this.history.capture(name, { step: this.step, choices: this.choices });')
        .replace('    throw new Error("restore not implemented");', '    const s = this.history.rewind(name);\n    this.step = s.step;\n    this.choices = s.choices;\n    return this.currentState();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { WizardDraftSession } from "../src/index.mjs";',
        '',
        'test("rewinds step and choices", () => {',
        '  const w = new WizardDraftSession({ initialChoices: ["sso"] });',
        '  w.snapshot("step1");',
        '  w.toggleChoice("audit-log");',
        '  w.advanceStep();',
        '  w.restore("step1");',
        '  assert.deepEqual(w.currentState(), { step: 1, choices: ["sso"] });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC].replace(
        'this.choices = Array.isArray(opts.initialChoices) ? opts.initialChoices : [...DEFAULT_CHOICES];',
        'this.choices = Array.isArray(opts.initialChoices) ? [...opts.initialChoices] : [...DEFAULT_CHOICES];',
      );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { WizardDraftSession } from "../src/index.mjs";',
        '',
        'test("rewinds without mutating caller initialChoices reference", () => {',
        '  const callerChoices = ["sso", "webhooks"];',
        '  const w = new WizardDraftSession({ initialChoices: callerChoices });',
        '  w.snapshot("step1");',
        '  w.toggleChoice("sso");',
        '  w.toggleChoice("billing");',
        '  w.advanceStep();',
        '  w.restore("step1");',
        '  assert.deepEqual(callerChoices, ["sso", "webhooks"]);',
        '  assert.deepEqual(w.currentState(), { step: 1, choices: ["sso", "webhooks"] });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'wizard-selection-step-undo',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement named undo checkpoints `snapshot(name)` and `restore(name)` on `WizardDraftSession` across `src/wizard/*`. `snapshot(name)` saves `step` and `choices` (overwriting `name` and discarding later checkpoints if `name` exists). `restore(name)` rewinds `step` and `choices` cleanly with no lingering side effects from intermediate toggles, prunes checkpoints recorded after `name`, keeps `name` intact for repeated restores, and returns `this.currentState()` (throwing an Error if `name` is unknown). Add tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace('return { step: s.step, choices: [...s.choices] };', 'return s;');
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.items = this.items.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const w = new __entry.WizardDraftSession();
          assert.notEqual(w.choices, __entry.DEFAULT_CHOICES);
          w.snapshot("s1");
          w.advanceStep();
          w.toggleChoice("beta");
          w.snapshot("s2");
          w.advanceStep();
          assert.deepEqual(w.restore("s1"), { step: 1, choices: ["email-alerts"] });
          let s2Pruned = false;
          try { w.restore("s2"); } catch { s2Pruned = true; }
          assert.equal(s2Pruned, true);
          w.toggleChoice("gamma");
          assert.deepEqual(w.restore("s1").choices, ["email-alerts"]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const callerChoices = ["dark-mode", "weekly-digest"];
          const opts = { startStep: 2, initialChoices: callerChoices };
          const w = new __entry.WizardDraftSession(opts);
          w.snapshot("init");
          w.toggleChoice("dark-mode");
          w.toggleChoice("experimental");
          w.advanceStep();
          w.restore("init");
          assert.equal(opts.initialChoices, callerChoices);
          assert.deepEqual(callerChoices, ["dark-mode", "weekly-digest"]);
          callerChoices.pop();
          assert.deepEqual(w.currentState().choices, ["dark-mode", "weekly-digest"]);
          `,
        );
      },
    };
  })(),
];
