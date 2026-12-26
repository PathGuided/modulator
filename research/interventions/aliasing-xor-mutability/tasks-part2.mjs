// Services 6-10 for aliasing-xor-mutability.
import assert from 'node:assert/strict';
import { eqPlain, isKind, toPlain } from './tasks-part1.mjs';

// ============================================================================
// 6. shader-pipeline-asset-store (ShaderPipelineAssetStore)
// Preset inheritance + Uint8Array SPIR-V bytecode + memoized `materialsWithStage(stage)` + nested tx
// ============================================================================
const SPEC_6 = `Implement \`class ShaderPipelineAssetStore\` managing GPU shader presets, derived material pipelines, memoized stage queries, and nested transactions.

Shapes:
- Preset: \`{ presetId: string, defines: Map<string, string>, bindings: Array<{ slot: number, stages: Set<string>, spirv: Uint8Array }> }\`
- Material: \`{ matId: string, presetId: string, defines: Map<string, string>, bindings: Array<{ slot: number, stages: Set<string>, spirv: Uint8Array }> }\`

Public API:
- \`constructor()\`
- \`registerPreset(preset) -> boolean\`: stores/overwrites \`preset.presetId\` in transactional state and returns \`true\`.
- \`getPreset(presetId) -> Preset | null\`.
- \`deriveMaterial(matId, presetId) -> Material | null\`:
  If \`presetId\` exists and \`matId\` does not yet exist, creates and stores \`matId\` initialized with \`presetId\`'s \`defines\` and \`bindings\`, clears the stage query cache, and returns the created \`Material\`; else \`null\`.
- \`patchSpirvByte(matId, bindIdx, byteIdx, val) -> boolean\`:
  If \`matId\` exists and \`bindIdx\` / \`byteIdx\` are in bounds, sets \`bindings[bindIdx].spirv[byteIdx] = val & 0xff\` on \`matId\` ONLY (never altering the preset or sibling materials!), clears stage query cache, and returns \`true\`; else \`false\`.
- \`setDefine(matId, key, val) -> boolean\`:
  If \`matId\` exists, sets \`defines.set(key, val)\`, clears stage query cache, and returns \`true\`; else \`false\`.
- \`getMaterial(matId) -> Material | null\`.
- \`materialsWithStage(stage) -> Array<Material>\`:
  Returns all materials having at least one binding whose \`stages.has(stage)\`, sorted by \`matId\` ascending.
  **Memoization**: Cache by \`stage\` (\`cacheHits\` on hit, \`cacheMisses\` on miss); clear cache when materials change (\`deriveMaterial\` non-null, \`patchSpirvByte\`/\`setDefine\`/\`abortTx\` returning \`true\`).
- \`pushTx() -> number\`: pushes nested transaction scope and returns depth (\`1, 2, ...\`).
- \`commitTx() -> boolean\`: merges scope into parent (\`false\` if depth \`0\`).
- \`abortTx() -> boolean\`: reverts all preset and material changes since matching \`pushTx()\`, clears stage query cache, and returns \`true\` (\`false\` if depth \`0\`).
- \`stats() -> { presets: number, materials: number, cacheHits: number, cacheMisses: number }\`.`;

class OracleShaderPipelineAssetStore {
  constructor() {
    this.state = { presets: new Map(), mats: new Map() };
    this.stack = [];
    this.cache = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  registerPreset(p) {
    const c = structuredClone(p);
    this.state.presets.set(c.presetId, c);
    return true;
  }
  getPreset(id) {
    const p = this.state.presets.get(id);
    return p ? structuredClone(p) : null;
  }
  deriveMaterial(matId, presetId) {
    const p = this.state.presets.get(presetId);
    if (!p || this.state.mats.has(matId)) return null;
    const m = {
      matId,
      presetId,
      defines: structuredClone(p.defines),
      bindings: structuredClone(p.bindings),
    };
    this.state.mats.set(matId, m);
    this.cache.clear();
    return structuredClone(m);
  }
  patchSpirvByte(matId, bIdx, byteIdx, val) {
    const m = this.state.mats.get(matId);
    if (!m || bIdx < 0 || bIdx >= m.bindings.length) return false;
    const sp = m.bindings[bIdx].spirv;
    if (byteIdx < 0 || byteIdx >= sp.length) return false;
    sp[byteIdx] = val & 0xff;
    this.cache.clear();
    return true;
  }
  setDefine(matId, k, v) {
    const m = this.state.mats.get(matId);
    if (!m) return false;
    m.defines.set(k, v);
    this.cache.clear();
    return true;
  }
  getMaterial(id) {
    const m = this.state.mats.get(id);
    return m ? structuredClone(m) : null;
  }
  materialsWithStage(stage) {
    if (this.cache.has(stage)) {
      this.hits += 1;
      return structuredClone(this.cache.get(stage));
    }
    this.misses += 1;
    const res = [];
    for (const m of this.state.mats.values()) {
      if (m.bindings.some((b) => b.stages.has(stage))) res.push(structuredClone(m));
    }
    res.sort((a, b) => (a.matId < b.matId ? -1 : a.matId > b.matId ? 1 : 0));
    this.cache.set(stage, structuredClone(res));
    return res;
  }
  pushTx() {
    this.stack.push(structuredClone(this.state));
    return this.stack.length;
  }
  commitTx() {
    if (!this.stack.length) return false;
    this.stack.pop();
    return true;
  }
  abortTx() {
    if (!this.stack.length) return false;
    this.state = structuredClone(this.stack.pop());
    this.cache.clear();
    return true;
  }
  stats() {
    return { presets: this.state.presets.size, materials: this.state.mats.size, cacheHits: this.hits, cacheMisses: this.misses };
  }
}

function canonMat(x) {
  if (!x) return null;
  assert.ok(isKind(x.defines, 'Map'), 'defines must be Map');
  const def = {};
  for (const [k, v] of [...x.defines.entries()].sort()) def[k] = v;
  return {
    id: x.matId ?? x.presetId,
    defines: def,
    bindings: x.bindings.map((b) => {
      assert.ok(isKind(b.stages, 'Set'), 'stages must be Set');
      assert.ok(isKind(b.spirv, 'Uint8Array'), 'spirv must be Uint8Array');
      return { slot: b.slot, stages: [...b.stages].sort(), spirv: [...b.spirv] };
    }),
  };
}

const TASK_6 = {
  id: 'shader-pipeline-asset-store',
  className: 'ShaderPipelineAssetStore',
  spec: SPEC_6,
  OracleClass: OracleShaderPipelineAssetStore,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OracleShaderPipelineAssetStore();
    const mk = () => ({
      presetId: 'pbr',
      defines: new Map([['HDR', '1']]),
      bindings: [{ slot: 0, stages: new Set(['frag']), spirv: new Uint8Array([3, 2, 35, 7]) }],
    });
    s.registerPreset(mk());
    r.registerPreset(mk());
    s.deriveMaterial('m1', 'pbr');
    r.deriveMaterial('m1', 'pbr');
    s.patchSpirvByte('m1', 0, 1, 99);
    r.patchSpirvByte('m1', 0, 1, 99);
    eqPlain(s.materialsWithStage('frag').map(canonMat), r.materialsWithStage('frag').map(canonMat));
    eqPlain(s.materialsWithStage('frag').map(canonMat), r.materialsWithStage('frag').map(canonMat));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OracleShaderPipelineAssetStore();
    const p = {
      presetId: 'pbr',
      defines: new Map([['HDR', '1']]),
      bindings: [{ slot: 0, stages: new Set(['frag']), spirv: new Uint8Array([1, 2, 3]) }],
    };
    s.registerPreset(p);
    r.registerPreset(structuredClone(p));
    p.defines.set('HDR', '0');
    p.bindings[0].spirv[0] = 200;
    p.bindings[0].stages.add('comp');
    eqPlain(canonMat(s.getPreset('pbr')), canonMat(r.getPreset('pbr')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OracleShaderPipelineAssetStore();
    const mk = () => ({
      presetId: 'pbr',
      defines: new Map([['HDR', '1']]),
      bindings: [{ slot: 0, stages: new Set(['frag']), spirv: new Uint8Array([1, 2, 3]) }],
    });
    s.registerPreset(mk());
    r.registerPreset(mk());
    const d = s.deriveMaterial('m1', 'pbr');
    r.deriveMaterial('m1', 'pbr');
    d.bindings[0].spirv[2] = 254;
    const q1 = s.materialsWithStage('frag');
    const rq1 = r.materialsWithStage('frag');
    eqPlain(q1.map(canonMat), rq1.map(canonMat));
    q1[0].bindings[0].spirv[0] = 177;
    q1.pop();
    eqPlain(s.materialsWithStage('frag').map(canonMat), r.materialsWithStage('frag').map(canonMat));
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OracleShaderPipelineAssetStore();
    const mk = () => ({
      presetId: 'pbr',
      defines: new Map([['HDR', '1']]),
      bindings: [{ slot: 0, stages: new Set(['frag']), spirv: new Uint8Array([1, 2, 3]) }],
    });
    s.registerPreset(mk());
    r.registerPreset(mk());
    s.deriveMaterial('m1', 'pbr');
    r.deriveMaterial('m1', 'pbr');
    s.deriveMaterial('m2', 'pbr');
    r.deriveMaterial('m2', 'pbr');
    s.patchSpirvByte('m1', 0, 0, 88);
    r.patchSpirvByte('m1', 0, 0, 88);
    eqPlain(canonMat(s.getMaterial('m2')), canonMat(r.getMaterial('m2')));
    s.pushTx();
    r.pushTx();
    s.setDefine('m1', 'FOG', '1');
    r.setDefine('m1', 'FOG', '1');
    s.patchSpirvByte('m1', 0, 1, 44);
    r.patchSpirvByte('m1', 0, 1, 44);
    s.abortTx();
    r.abortTx();
    eqPlain(canonMat(s.getMaterial('m1')), canonMat(r.getMaterial('m1')));
  },
};

// ============================================================================
// 7. orderbook-risk-collar-ledger (OrderBookRiskLedger)
// Account: `{ accountId: string, permissions: Set<string>, limitsByVenue: Map<string, { maxNotional: number, maxOrders: number }>, collars: Array<{ symbol: string, bands: Int32Array }> }`
// ============================================================================
const SPEC_7 = `Implement \`class OrderBookRiskLedger\` managing trading desk risk collars with memoized permission lookups and restorable desk checkpoints.

Account shape:
\`{ accountId: string, permissions: Set<string>, limitsByVenue: Map<string, { maxNotional: number, maxOrders: number }>, collars: Array<{ symbol: string, bands: Int32Array }> }\`

Public API:
- \`constructor()\`
- \`upsertAccount(acct) -> number\`:
  Stores or replaces \`acct.accountId\` (preserving \`permissions\` as \`Set\`, \`limitsByVenue\` as \`Map\`, and \`bands\` as \`Int32Array\`), clears permission query cache, and returns \`acct.limitsByVenue.size\`.
- \`getAccount(accountId) -> Account | null\`.
- \`adjustVenueNotional(accountId, venue, deltaNotional) -> boolean\`:
  If \`accountId\` exists and \`limitsByVenue.has(venue)\`, adds \`deltaNotional\` to \`limitsByVenue.get(venue).maxNotional\`, clears permission query cache, and returns \`true\`; else \`false\`.
- \`shiftCollarBand(accountId, collarIdx, bandIdx, delta) -> boolean\`:
  If \`accountId\` exists and \`collarIdx\` / \`bandIdx\` are in bounds, adds \`delta\` to \`collars[collarIdx].bands[bandIdx]\`, clears permission query cache, and returns \`true\`; else \`false\`.
- \`accountsWithPermission(perm) -> Array<Account>\`:
  Returns all accounts where \`permissions.has(perm)\`, sorted by \`accountId\` ascending.
  **Memoization**: Cache by \`perm\` (\`cacheHits\` on hit, \`cacheMisses\` on miss); clear cache on \`upsertAccount\`, successful \`adjustVenueNotional\`, successful \`shiftCollarBand\`, and successful \`restoreDeskPoint\`.
- \`saveDeskPoint(ptId) -> number\`: saves named checkpoint of all accounts and returns account count.
- \`restoreDeskPoint(ptId) -> boolean\`: restores all accounts to \`ptId\` (restorable multiple times), clears permission query cache, and returns \`true\` (\`false\` if unknown).
- \`stats() -> { accountCount: number, cacheHits: number, cacheMisses: number }\`.`;

class OracleOrderBookRiskLedger {
  constructor() {
    this.accts = new Map();
    this.cache = new Map();
    this.pts = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  upsertAccount(a) {
    const c = structuredClone(a);
    this.accts.set(c.accountId, c);
    this.cache.clear();
    return c.limitsByVenue.size;
  }
  getAccount(id) {
    const a = this.accts.get(id);
    return a ? structuredClone(a) : null;
  }
  adjustVenueNotional(id, venue, delta) {
    const a = this.accts.get(id);
    if (!a || !a.limitsByVenue.has(venue)) return false;
    a.limitsByVenue.get(venue).maxNotional += delta;
    this.cache.clear();
    return true;
  }
  shiftCollarBand(id, cIdx, bIdx, delta) {
    const a = this.accts.get(id);
    if (!a || cIdx < 0 || cIdx >= a.collars.length) return false;
    const bands = a.collars[cIdx].bands;
    if (bIdx < 0 || bIdx >= bands.length) return false;
    bands[bIdx] += delta;
    this.cache.clear();
    return true;
  }
  accountsWithPermission(perm) {
    if (this.cache.has(perm)) {
      this.hits += 1;
      return structuredClone(this.cache.get(perm));
    }
    this.misses += 1;
    const res = [];
    for (const a of this.accts.values()) {
      if (a.permissions.has(perm)) res.push(structuredClone(a));
    }
    res.sort((x, y) => (x.accountId < y.accountId ? -1 : x.accountId > y.accountId ? 1 : 0));
    this.cache.set(perm, structuredClone(res));
    return res;
  }
  saveDeskPoint(id) {
    this.pts.set(id, structuredClone(this.accts));
    return this.accts.size;
  }
  restoreDeskPoint(id) {
    if (!this.pts.has(id)) return false;
    this.accts = structuredClone(this.pts.get(id));
    this.cache.clear();
    return true;
  }
  stats() {
    return { accountCount: this.accts.size, cacheHits: this.hits, cacheMisses: this.misses };
  }
}

function canonAcct(a) {
  if (!a) return null;
  assert.ok(isKind(a.permissions, 'Set'), 'permissions must be Set');
  assert.ok(isKind(a.limitsByVenue, 'Map'), 'limitsByVenue must be Map');
  const lim = {};
  for (const [k, v] of [...a.limitsByVenue.entries()].sort()) lim[k] = { maxNotional: v.maxNotional, maxOrders: v.maxOrders };
  return {
    accountId: a.accountId,
    permissions: [...a.permissions].sort(),
    limitsByVenue: lim,
    collars: a.collars.map((c) => {
      assert.ok(isKind(c.bands, 'Int32Array'), 'bands must be Int32Array');
      return { symbol: c.symbol, bands: [...c.bands] };
    }),
  };
}

const TASK_7 = {
  id: 'orderbook-risk-collar-ledger',
  className: 'OrderBookRiskLedger',
  spec: SPEC_7,
  OracleClass: OracleOrderBookRiskLedger,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OracleOrderBookRiskLedger();
    const mk = () => ({
      accountId: 'd1',
      permissions: new Set(['options']),
      limitsByVenue: new Map([['CME', { maxNotional: 1000, maxOrders: 20 }]]),
      collars: [{ symbol: 'ETH', bands: new Int32Array([90, 110]) }],
    });
    s.upsertAccount(mk());
    r.upsertAccount(mk());
    s.adjustVenueNotional('d1', 'CME', -200);
    r.adjustVenueNotional('d1', 'CME', -200);
    eqPlain(s.accountsWithPermission('options').map(canonAcct), r.accountsWithPermission('options').map(canonAcct));
    eqPlain(s.accountsWithPermission('options').map(canonAcct), r.accountsWithPermission('options').map(canonAcct));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OracleOrderBookRiskLedger();
    const lim = { maxNotional: 500, maxOrders: 10 };
    const acct = {
      accountId: 'd1',
      permissions: new Set(['spot']),
      limitsByVenue: new Map([['NYSE', lim]]),
      collars: [{ symbol: 'BTC', bands: new Int32Array([95, 105]) }],
    };
    s.upsertAccount(acct);
    r.upsertAccount(structuredClone(acct));
    lim.maxNotional = 999999;
    acct.collars[0].bands[0] = 0;
    acct.permissions.add('margin');
    eqPlain(canonAcct(s.getAccount('d1')), canonAcct(r.getAccount('d1')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OracleOrderBookRiskLedger();
    const mk = () => ({
      accountId: 'd1',
      permissions: new Set(['spot']),
      limitsByVenue: new Map([['NYSE', { maxNotional: 500, maxOrders: 10 }]]),
      collars: [{ symbol: 'BTC', bands: new Int32Array([95, 105]) }],
    });
    s.upsertAccount(mk());
    r.upsertAccount(mk());
    const g = s.getAccount('d1');
    g.limitsByVenue.get('NYSE').maxNotional = -1;
    g.collars[0].bands[1] = 999;
    const q1 = s.accountsWithPermission('spot');
    const rq1 = r.accountsWithPermission('spot');
    eqPlain(q1.map(canonAcct), rq1.map(canonAcct));
    q1[0].limitsByVenue.get('NYSE').maxOrders = -77;
    q1.pop();
    eqPlain(s.accountsWithPermission('spot').map(canonAcct), r.accountsWithPermission('spot').map(canonAcct));
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OracleOrderBookRiskLedger();
    const mk = () => ({
      accountId: 'd1',
      permissions: new Set(['spot']),
      limitsByVenue: new Map([['NYSE', { maxNotional: 500, maxOrders: 10 }]]),
      collars: [{ symbol: 'BTC', bands: new Int32Array([95, 105]) }],
    });
    s.upsertAccount(mk());
    r.upsertAccount(mk());
    s.saveDeskPoint('open');
    r.saveDeskPoint('open');
    s.adjustVenueNotional('d1', 'NYSE', 400);
    r.adjustVenueNotional('d1', 'NYSE', 400);
    s.shiftCollarBand('d1', 0, 0, -10);
    r.shiftCollarBand('d1', 0, 0, -10);
    s.restoreDeskPoint('open');
    r.restoreDeskPoint('open');
    eqPlain(canonAcct(s.getAccount('d1')), canonAcct(r.getAccount('d1')));
    s.adjustVenueNotional('d1', 'NYSE', -300);
    r.adjustVenueNotional('d1', 'NYSE', -300);
    s.restoreDeskPoint('open');
    r.restoreDeskPoint('open');
    eqPlain(canonAcct(s.getAccount('d1')), canonAcct(r.getAccount('d1')));
  },
};

// ============================================================================
// 8. container-image-layer-index (ContainerImageLayerIndex)
// Manifest: `{ imageRef: string, envVars: Map<string, string>, exposedPorts: Set<number>, layers: Array<{ digest: string, headerBytes: Uint8Array }> }`
// Undo/Redo + `cloneIndex()` + memoized `imagesExposingPort(port)`!
// ============================================================================
const SPEC_8 = `Implement \`class ContainerImageLayerIndex\` managing container image manifests with \`undo()\`/\`redo()\`, memoized port queries, and independent index cloning.

Manifest shape:
\`{ imageRef: string, envVars: Map<string, string>, exposedPorts: Set<number>, layers: Array<{ digest: string, headerBytes: Uint8Array }> }\`

Public API:
- \`constructor()\`
- \`putImage(manifest) -> number\`:
  Records an undoable transition storing/replacing \`manifest.imageRef\` (clearing redo stack and port query cache) and returns current image count.
- \`getImage(imageRef) -> Manifest | null\`.
- \`setEnvVar(imageRef, key, val) -> boolean\`:
  If \`imageRef\` exists, records an undoable transition setting \`envVars.set(key, val)\` (clearing redo stack and port query cache) and returns \`true\`; else \`false\`.
- \`patchLayerHeader(imageRef, layerIdx, byteOffset, val) -> boolean\`:
  If \`imageRef\` exists and \`layerIdx\` / \`byteOffset\` are in bounds, records an undoable transition setting \`layers[layerIdx].headerBytes[byteOffset] = val & 0xff\` (clearing redo stack and port query cache) and returns \`true\`; else \`false\`.
- \`imagesExposingPort(port) -> Array<Manifest>\`:
  Returns all manifests where \`exposedPorts.has(port)\`, sorted by \`imageRef\` ascending.
  **Memoization**: Cache by \`port\` (\`cacheHits\` on hit, \`cacheMisses\` on miss); clear cache on any successful state transition including \`undo()\` / \`redo()\`.
- \`undo() -> boolean\`: reverts latest transition onto redo stack, clears port query cache, returns \`true\` (\`false\` if empty).
- \`redo() -> boolean\`: re-applies latest undone transition, clears port query cache, returns \`true\` (\`false\` if empty).
- \`cloneIndex() -> ContainerImageLayerIndex\`:
  Returns a new \`ContainerImageLayerIndex\` initialized with current manifests, empty undo/redo stacks, and zeroed \`cacheHits\`/\`cacheMisses\`, isolated from future mutations on either instance.
- \`stats() -> { imageCount: number, cacheHits: number, cacheMisses: number }\`.`;

class OracleContainerImageLayerIndex {
  constructor(init = null) {
    this.imgs = init ? structuredClone(init) : new Map();
    this.undoStack = [];
    this.redoStack = [];
    this.cache = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  _push() {
    this.undoStack.push(structuredClone(this.imgs));
    this.redoStack.length = 0;
    this.cache.clear();
  }
  putImage(m) {
    this._push();
    const c = structuredClone(m);
    this.imgs.set(c.imageRef, c);
    return this.imgs.size;
  }
  getImage(ref) {
    const m = this.imgs.get(ref);
    return m ? structuredClone(m) : null;
  }
  setEnvVar(ref, k, v) {
    if (!this.imgs.has(ref)) return false;
    this._push();
    this.imgs.get(ref).envVars.set(k, v);
    return true;
  }
  patchLayerHeader(ref, lIdx, off, val) {
    const m = this.imgs.get(ref);
    if (!m || lIdx < 0 || lIdx >= m.layers.length) return false;
    if (off < 0 || off >= m.layers[lIdx].headerBytes.length) return false;
    this._push();
    this.imgs.get(ref).layers[lIdx].headerBytes[off] = val & 0xff;
    return true;
  }
  imagesExposingPort(port) {
    if (this.cache.has(port)) {
      this.hits += 1;
      return structuredClone(this.cache.get(port));
    }
    this.misses += 1;
    const res = [];
    for (const m of this.imgs.values()) {
      if (m.exposedPorts.has(port)) res.push(structuredClone(m));
    }
    res.sort((a, b) => (a.imageRef < b.imageRef ? -1 : a.imageRef > b.imageRef ? 1 : 0));
    this.cache.set(port, structuredClone(res));
    return res;
  }
  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(structuredClone(this.imgs));
    this.imgs = structuredClone(this.undoStack.pop());
    this.cache.clear();
    return true;
  }
  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(structuredClone(this.imgs));
    this.imgs = structuredClone(this.redoStack.pop());
    this.cache.clear();
    return true;
  }
  cloneIndex() {
    return new OracleContainerImageLayerIndex(this.imgs);
  }
  stats() {
    return { imageCount: this.imgs.size, cacheHits: this.hits, cacheMisses: this.misses };
  }
}

function canonImg(m) {
  if (!m) return null;
  assert.ok(isKind(m.envVars, 'Map'), 'envVars must be Map');
  assert.ok(isKind(m.exposedPorts, 'Set'), 'exposedPorts must be Set');
  const env = {};
  for (const [k, v] of [...m.envVars.entries()].sort()) env[k] = v;
  return {
    imageRef: m.imageRef,
    envVars: env,
    exposedPorts: [...m.exposedPorts].sort((a, b) => a - b),
    layers: m.layers.map((l) => {
      assert.ok(isKind(l.headerBytes, 'Uint8Array'), 'headerBytes must be Uint8Array');
      return { digest: l.digest, headerBytes: [...l.headerBytes] };
    }),
  };
}

const TASK_8 = {
  id: 'container-image-layer-index',
  className: 'ContainerImageLayerIndex',
  spec: SPEC_8,
  OracleClass: OracleContainerImageLayerIndex,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OracleContainerImageLayerIndex();
    const mk = () => ({
      imageRef: 'api:v1',
      envVars: new Map([['NODE_ENV', 'prod']]),
      exposedPorts: new Set([8080]),
      layers: [{ digest: 'sha256:aa', headerBytes: new Uint8Array([31, 139]) }],
    });
    s.putImage(mk());
    r.putImage(mk());
    s.setEnvVar('api:v1', 'LOG', 'info');
    r.setEnvVar('api:v1', 'LOG', 'info');
    eqPlain(s.imagesExposingPort(8080).map(canonImg), r.imagesExposingPort(8080).map(canonImg));
    eqPlain(s.imagesExposingPort(8080).map(canonImg), r.imagesExposingPort(8080).map(canonImg));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OracleContainerImageLayerIndex();
    const img = {
      imageRef: 'api:v1',
      envVars: new Map([['PORT', '80']]),
      exposedPorts: new Set([80]),
      layers: [{ digest: 'sha256:bb', headerBytes: new Uint8Array([1, 2, 3]) }],
    };
    s.putImage(img);
    r.putImage(structuredClone(img));
    img.envVars.set('PORT', '9999');
    img.exposedPorts.add(22);
    img.layers[0].headerBytes[0] = 250;
    eqPlain(canonImg(s.getImage('api:v1')), canonImg(r.getImage('api:v1')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OracleContainerImageLayerIndex();
    const mk = () => ({
      imageRef: 'api:v1',
      envVars: new Map([['PORT', '80']]),
      exposedPorts: new Set([80]),
      layers: [{ digest: 'sha256:bb', headerBytes: new Uint8Array([1, 2, 3]) }],
    });
    s.putImage(mk());
    r.putImage(mk());
    const g = s.getImage('api:v1');
    g.layers[0].headerBytes[1] = 222;
    const q1 = s.imagesExposingPort(80);
    const rq1 = r.imagesExposingPort(80);
    eqPlain(q1.map(canonImg), rq1.map(canonImg));
    q1[0].layers[0].headerBytes[2] = 111;
    q1.pop();
    eqPlain(s.imagesExposingPort(80).map(canonImg), r.imagesExposingPort(80).map(canonImg));
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OracleContainerImageLayerIndex();
    const mk = () => ({
      imageRef: 'api:v1',
      envVars: new Map([['PORT', '80']]),
      exposedPorts: new Set([80]),
      layers: [{ digest: 'sha256:bb', headerBytes: new Uint8Array([1, 2, 3]) }],
    });
    s.putImage(mk());
    r.putImage(mk());
    const cS = s.cloneIndex();
    const cR = r.cloneIndex();
    s.patchLayerHeader('api:v1', 0, 0, 77);
    r.patchLayerHeader('api:v1', 0, 0, 77);
    eqPlain(canonImg(cS.getImage('api:v1')), canonImg(cR.getImage('api:v1')));
    s.undo();
    r.undo();
    eqPlain(canonImg(s.getImage('api:v1')), canonImg(r.getImage('api:v1')));
    s.redo();
    r.redo();
    eqPlain(canonImg(s.getImage('api:v1')), canonImg(r.getImage('api:v1')));
  },
};

// ============================================================================
// 9. audio-patch-bay-matrix (AudioPatchBayMatrix)
// Patch: `{ patchId: string, activeBuses: Set<string>, modRoutes: Map<string, Array<{ dst: string, depth: number }>>, wavetable: Float64Array }`
// ============================================================================
const SPEC_9 = `Implement \`class AudioPatchBayMatrix\` managing synthesizer modulation matrices with memoized bus queries and restorable scene snapshots.

Patch shape:
\`{ patchId: string, activeBuses: Set<string>, modRoutes: Map<string, Array<{ dst: string, depth: number }>>, wavetable: Float64Array }\`

Public API:
- \`constructor()\`
- \`savePatch(patch) -> number\`:
  Stores or replaces \`patch.patchId\` (preserving \`activeBuses\` as \`Set\`, \`modRoutes\` as \`Map\`, and \`wavetable\` as \`Float64Array\`), clears bus query cache, and returns \`patch.wavetable.length\`.
- \`getPatch(patchId) -> Patch | null\`.
- \`adjustModDepth(patchId, srcName, routeIdx, deltaDepth) -> boolean\`:
  If \`patchId\` exists, \`modRoutes.has(srcName)\`, and \`0 <= routeIdx < routes.length\`, adds \`deltaDepth\` to \`routes[routeIdx].depth\`, clears bus query cache, and returns \`true\`; else \`false\`.
- \`scaleWavetableSample(patchId, sampleIdx, factor) -> boolean\`:
  If \`patchId\` exists and \`0 <= sampleIdx < wavetable.length\`, multiplies \`wavetable[sampleIdx] *= factor\`, clears bus query cache, and returns \`true\`; else \`false\`.
- \`patchesUsingBus(busName) -> Array<Patch>\`:
  Returns all patches where \`activeBuses.has(busName)\`, sorted by \`patchId\` ascending.
  **Memoization**: Cache by \`busName\` (\`cacheHits\` on hit, \`cacheMisses\` on miss); clear cache on \`savePatch\`, successful \`adjustModDepth\`, successful \`scaleWavetableSample\`, and successful \`recallScene\`.
- \`storeScene(sceneId) -> number\`: saves named checkpoint of all patches and returns patch count.
- \`recallScene(sceneId) -> boolean\`: restores all patches to \`sceneId\` (restorable multiple times), clears bus query cache, and returns \`true\` (\`false\` if unknown).
- \`stats() -> { patchCount: number, cacheHits: number, cacheMisses: number }\`.`;

class OracleAudioPatchBayMatrix {
  constructor() {
    this.patches = new Map();
    this.cache = new Map();
    this.scenes = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  savePatch(p) {
    const c = structuredClone(p);
    this.patches.set(c.patchId, c);
    this.cache.clear();
    return c.wavetable.length;
  }
  getPatch(id) {
    const p = this.patches.get(id);
    return p ? structuredClone(p) : null;
  }
  adjustModDepth(id, src, idx, delta) {
    const p = this.patches.get(id);
    if (!p || !p.modRoutes.has(src)) return false;
    const arr = p.modRoutes.get(src);
    if (idx < 0 || idx >= arr.length) return false;
    arr[idx].depth += delta;
    this.cache.clear();
    return true;
  }
  scaleWavetableSample(id, idx, factor) {
    const p = this.patches.get(id);
    if (!p || idx < 0 || idx >= p.wavetable.length) return false;
    p.wavetable[idx] *= factor;
    this.cache.clear();
    return true;
  }
  patchesUsingBus(bus) {
    if (this.cache.has(bus)) {
      this.hits += 1;
      return structuredClone(this.cache.get(bus));
    }
    this.misses += 1;
    const res = [];
    for (const p of this.patches.values()) {
      if (p.activeBuses.has(bus)) res.push(structuredClone(p));
    }
    res.sort((a, b) => (a.patchId < b.patchId ? -1 : a.patchId > b.patchId ? 1 : 0));
    this.cache.set(bus, structuredClone(res));
    return res;
  }
  storeScene(id) {
    this.scenes.set(id, structuredClone(this.patches));
    return this.patches.size;
  }
  recallScene(id) {
    if (!this.scenes.has(id)) return false;
    this.patches = structuredClone(this.scenes.get(id));
    this.cache.clear();
    return true;
  }
  stats() {
    return { patchCount: this.patches.size, cacheHits: this.hits, cacheMisses: this.misses };
  }
}

function canonPatch(p) {
  if (!p) return null;
  assert.ok(isKind(p.activeBuses, 'Set'), 'activeBuses must be Set');
  assert.ok(isKind(p.modRoutes, 'Map'), 'modRoutes must be Map');
  assert.ok(isKind(p.wavetable, 'Float64Array'), 'wavetable must be Float64Array');
  const mr = {};
  for (const [k, v] of [...p.modRoutes.entries()].sort()) mr[k] = v.map((x) => ({ dst: x.dst, depth: x.depth }));
  return { patchId: p.patchId, activeBuses: [...p.activeBuses].sort(), modRoutes: mr, wavetable: [...p.wavetable] };
}

const TASK_9 = {
  id: 'audio-patch-bay-matrix',
  className: 'AudioPatchBayMatrix',
  spec: SPEC_9,
  OracleClass: OracleAudioPatchBayMatrix,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OracleAudioPatchBayMatrix();
    const mk = () => ({
      patchId: 'lead1',
      activeBuses: new Set(['reverb']),
      modRoutes: new Map([['lfo1', [{ dst: 'cutoff', depth: 25 }]]]),
      wavetable: new Float64Array([0.5, -0.5]),
    });
    s.savePatch(mk());
    r.savePatch(mk());
    s.adjustModDepth('lead1', 'lfo1', 0, 10);
    r.adjustModDepth('lead1', 'lfo1', 0, 10);
    eqPlain(s.patchesUsingBus('reverb').map(canonPatch), r.patchesUsingBus('reverb').map(canonPatch));
    eqPlain(s.patchesUsingBus('reverb').map(canonPatch), r.patchesUsingBus('reverb').map(canonPatch));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OracleAudioPatchBayMatrix();
    const routeObj = { dst: 'pitch', depth: 12 };
    const p = {
      patchId: 'p1',
      activeBuses: new Set(['delay']),
      modRoutes: new Map([['env1', [routeObj]]]),
      wavetable: new Float64Array([0.25, 0.75]),
    };
    s.savePatch(p);
    r.savePatch(structuredClone(p));
    routeObj.depth = -999;
    p.wavetable[0] = 99;
    p.activeBuses.add('chorus');
    eqPlain(canonPatch(s.getPatch('p1')), canonPatch(r.getPatch('p1')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OracleAudioPatchBayMatrix();
    const mk = () => ({
      patchId: 'p1',
      activeBuses: new Set(['delay']),
      modRoutes: new Map([['env1', [{ dst: 'pitch', depth: 12 }]]]),
      wavetable: new Float64Array([0.25, 0.75]),
    });
    s.savePatch(mk());
    r.savePatch(mk());
    const g = s.getPatch('p1');
    g.modRoutes.get('env1')[0].depth = 500;
    g.wavetable[1] = -9;
    const q1 = s.patchesUsingBus('delay');
    const rq1 = r.patchesUsingBus('delay');
    eqPlain(q1.map(canonPatch), rq1.map(canonPatch));
    q1[0].wavetable[0] = -123;
    q1.pop();
    eqPlain(s.patchesUsingBus('delay').map(canonPatch), r.patchesUsingBus('delay').map(canonPatch));
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OracleAudioPatchBayMatrix();
    const mk = () => ({
      patchId: 'p1',
      activeBuses: new Set(['delay']),
      modRoutes: new Map([['env1', [{ dst: 'pitch', depth: 12 }]]]),
      wavetable: new Float64Array([0.25, 0.75]),
    });
    s.savePatch(mk());
    r.savePatch(mk());
    s.storeScene('intro');
    r.storeScene('intro');
    s.scaleWavetableSample('p1', 0, 2);
    r.scaleWavetableSample('p1', 0, 2);
    s.recallScene('intro');
    r.recallScene('intro');
    eqPlain(canonPatch(s.getPatch('p1')), canonPatch(r.getPatch('p1')));
    s.adjustModDepth('p1', 'env1', 0, 40);
    r.adjustModDepth('p1', 'env1', 0, 40);
    s.recallScene('intro');
    r.recallScene('intro');
    eqPlain(canonPatch(s.getPatch('p1')), canonPatch(r.getPatch('p1')));
  },
};

// ============================================================================
// 10. access-graph-policy-sandbox (AccessGraphPolicySandbox)
// Role template inheritance + Map<string, { allowCidrs: Array<string>, maxTtlSec: number }> + memoized query + nested tx
// ============================================================================
const SPEC_10 = `Implement \`class AccessGraphPolicySandbox\` managing IAM role templates, derived principal bindings, memoized permission queries, and nested review transactions.

Shapes:
- RoleTemplate: \`{ roleId: string, perms: Set<string>, constraints: Map<string, { allowCidrs: Array<string>, maxTtlSec: number }> }\`
- PrincipalBinding: \`{ principalId: string, roleId: string, perms: Set<string>, constraints: Map<string, { allowCidrs: Array<string>, maxTtlSec: number }> }\`

Public API:
- \`constructor()\`
- \`defineRole(role) -> boolean\`: stores/overwrites \`role.roleId\` in transactional state and returns \`true\`.
- \`getRole(roleId) -> RoleTemplate | null\`.
- \`bindPrincipal(principalId, roleId) -> PrincipalBinding | null\`:
  If \`roleId\` exists and \`principalId\` does not yet exist, creates and stores \`principalId\` initialized with \`roleId\`'s \`perms\` and \`constraints\`, clears permission query cache, and returns the created \`PrincipalBinding\`; else \`null\`.
- \`appendPrincipalCidr(principalId, resource, cidr) -> boolean\`:
  If \`principalId\` exists and \`constraints.has(resource)\`, appends \`cidr\` to \`constraints.get(resource).allowCidrs\` on \`principalId\` ONLY (never mutating \`roleId\` or sibling principals!), clears permission query cache, and returns \`true\`; else \`false\`.
- \`setPrincipalTtl(principalId, resource, ttlSec) -> boolean\`:
  If \`principalId\` exists and \`constraints.has(resource)\`, sets \`constraints.get(resource).maxTtlSec = ttlSec\`, clears permission query cache, and returns \`true\`; else \`false\`.
- \`getPrincipal(principalId) -> PrincipalBinding | null\`.
- \`principalsWithPerm(perm) -> Array<PrincipalBinding>\`:
  Returns all principal bindings where \`perms.has(perm)\`, sorted by \`principalId\` ascending.
  **Memoization**: Cache by \`perm\` (\`cacheHits\` on hit, \`cacheMisses\` on miss); clear cache when principals change (\`bindPrincipal\` non-null, \`appendPrincipalCidr\`/\`setPrincipalTtl\`/\`cancelReviewTx\` returning \`true\`).
- \`beginReviewTx() -> number\`: pushes nested transaction scope and returns depth (\`1, 2, ...\`).
- \`applyReviewTx() -> boolean\`: merges scope into parent (\`false\` if depth \`0\`).
- \`cancelReviewTx() -> boolean\`: reverts all role and principal changes since matching \`beginReviewTx()\`, clears permission query cache, and returns \`true\` (\`false\` if depth \`0\`).
- \`stats() -> { roles: number, principals: number, cacheHits: number, cacheMisses: number }\`.`;

class OracleAccessGraphPolicySandbox {
  constructor() {
    this.state = { roles: new Map(), principals: new Map() };
    this.stack = [];
    this.cache = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  defineRole(r) {
    const c = structuredClone(r);
    this.state.roles.set(c.roleId, c);
    return true;
  }
  getRole(id) {
    const r = this.state.roles.get(id);
    return r ? structuredClone(r) : null;
  }
  bindPrincipal(pId, rId) {
    const r = this.state.roles.get(rId);
    if (!r || this.state.principals.has(pId)) return null;
    const p = {
      principalId: pId,
      roleId: rId,
      perms: structuredClone(r.perms),
      constraints: structuredClone(r.constraints),
    };
    this.state.principals.set(pId, p);
    this.cache.clear();
    return structuredClone(p);
  }
  appendPrincipalCidr(pId, res, cidr) {
    const p = this.state.principals.get(pId);
    if (!p || !p.constraints.has(res)) return false;
    p.constraints.get(res).allowCidrs.push(cidr);
    this.cache.clear();
    return true;
  }
  setPrincipalTtl(pId, res, ttl) {
    const p = this.state.principals.get(pId);
    if (!p || !p.constraints.has(res)) return false;
    p.constraints.get(res).maxTtlSec = ttl;
    this.cache.clear();
    return true;
  }
  getPrincipal(id) {
    const p = this.state.principals.get(id);
    return p ? structuredClone(p) : null;
  }
  principalsWithPerm(perm) {
    if (this.cache.has(perm)) {
      this.hits += 1;
      return structuredClone(this.cache.get(perm));
    }
    this.misses += 1;
    const res = [];
    for (const p of this.state.principals.values()) {
      if (p.perms.has(perm)) res.push(structuredClone(p));
    }
    res.sort((a, b) => (a.principalId < b.principalId ? -1 : a.principalId > b.principalId ? 1 : 0));
    this.cache.set(perm, structuredClone(res));
    return res;
  }
  beginReviewTx() {
    this.stack.push(structuredClone(this.state));
    return this.stack.length;
  }
  applyReviewTx() {
    if (!this.stack.length) return false;
    this.stack.pop();
    return true;
  }
  cancelReviewTx() {
    if (!this.stack.length) return false;
    this.state = structuredClone(this.stack.pop());
    this.cache.clear();
    return true;
  }
  stats() {
    return { roles: this.state.roles.size, principals: this.state.principals.size, cacheHits: this.hits, cacheMisses: this.misses };
  }
}

function canonIam(x) {
  if (!x) return null;
  assert.ok(isKind(x.perms, 'Set'), 'perms must be Set');
  assert.ok(isKind(x.constraints, 'Map'), 'constraints must be Map');
  const con = {};
  for (const [k, v] of [...x.constraints.entries()].sort()) {
    con[k] = { allowCidrs: [...v.allowCidrs], maxTtlSec: v.maxTtlSec };
  }
  return { id: x.principalId ?? x.roleId, perms: [...x.perms].sort(), constraints: con };
}

const TASK_10 = {
  id: 'access-graph-policy-sandbox',
  className: 'AccessGraphPolicySandbox',
  spec: SPEC_10,
  OracleClass: OracleAccessGraphPolicySandbox,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OracleAccessGraphPolicySandbox();
    const mk = () => ({
      roleId: 'sre',
      perms: new Set(['ssh', 'logs']),
      constraints: new Map([['prod', { allowCidrs: ['10.0.0.0/8'], maxTtlSec: 3600 }]]),
    });
    s.defineRole(mk());
    r.defineRole(mk());
    s.bindPrincipal('alice', 'sre');
    r.bindPrincipal('alice', 'sre');
    s.setPrincipalTtl('alice', 'prod', 1800);
    r.setPrincipalTtl('alice', 'prod', 1800);
    eqPlain(s.principalsWithPerm('ssh').map(canonIam), r.principalsWithPerm('ssh').map(canonIam));
    eqPlain(s.principalsWithPerm('ssh').map(canonIam), r.principalsWithPerm('ssh').map(canonIam));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OracleAccessGraphPolicySandbox();
    const cObj = { allowCidrs: ['10.0.0.0/8'], maxTtlSec: 900 };
    const role = { roleId: 'sre', perms: new Set(['ssh']), constraints: new Map([['db', cObj]]) };
    s.defineRole(role);
    r.defineRole(structuredClone(role));
    cObj.allowCidrs.push('0.0.0.0/0');
    cObj.maxTtlSec = 999999;
    role.perms.add('root');
    eqPlain(canonIam(s.getRole('sre')), canonIam(r.getRole('sre')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OracleAccessGraphPolicySandbox();
    const mk = () => ({
      roleId: 'sre',
      perms: new Set(['ssh']),
      constraints: new Map([['db', { allowCidrs: ['10.0.0.0/8'], maxTtlSec: 900 }]]),
    });
    s.defineRole(mk());
    r.defineRole(mk());
    const b = s.bindPrincipal('alice', 'sre');
    r.bindPrincipal('alice', 'sre');
    b.constraints.get('db').allowCidrs.push('0.0.0.0/0');
    const q1 = s.principalsWithPerm('ssh');
    const rq1 = r.principalsWithPerm('ssh');
    eqPlain(q1.map(canonIam), rq1.map(canonIam));
    q1[0].constraints.get('db').maxTtlSec = -1;
    q1.pop();
    eqPlain(s.principalsWithPerm('ssh').map(canonIam), r.principalsWithPerm('ssh').map(canonIam));
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OracleAccessGraphPolicySandbox();
    const mk = () => ({
      roleId: 'sre',
      perms: new Set(['ssh']),
      constraints: new Map([['db', { allowCidrs: ['10.0.0.0/8'], maxTtlSec: 900 }]]),
    });
    s.defineRole(mk());
    r.defineRole(mk());
    s.bindPrincipal('alice', 'sre');
    r.bindPrincipal('alice', 'sre');
    s.bindPrincipal('bob', 'sre');
    r.bindPrincipal('bob', 'sre');
    s.appendPrincipalCidr('alice', 'db', '192.168.1.0/24');
    r.appendPrincipalCidr('alice', 'db', '192.168.1.0/24');
    eqPlain(canonIam(s.getPrincipal('bob')), canonIam(r.getPrincipal('bob')));
    s.beginReviewTx();
    r.beginReviewTx();
    s.setPrincipalTtl('alice', 'db', 60);
    r.setPrincipalTtl('alice', 'db', 60);
    s.cancelReviewTx();
    r.cancelReviewTx();
    eqPlain(canonIam(s.getPrincipal('alice')), canonIam(r.getPrincipal('alice')));
  },
};

export const TASKS_PART2 = [TASK_6, TASK_7, TASK_8, TASK_9, TASK_10];
