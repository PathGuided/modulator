// Study AQ-1 Tasks 6-10: DOM Weak Listener GC, Spreadsheet Formula Cache Reaper,
// ECS Scene Entity Collector, Query Plan Cache GC, and HMR Module Graph Reaper.
import { makeTricolorKernelCode } from './tasks-a.mjs';

function buildT6(wb) {
  return `function createDomListenerGc() {
    ${makeTricolorKernelCode(wb, false)}
    return {
      createElement(elId) { _alloc(elId, 1); },
      attachToWindow(elId) { _setRoot('win:' + elId, elId); },
      detachFromWindow(elId) { _delRoot('win:' + elId); },
      appendChild(parentId, childId) { _addEdge(parentId, 'ch:' + childId, childId); },
      removeChild(parentId, childId) { _delEdge(parentId, 'ch:' + childId); },
      captureRef(fromId, toId) { _addEdge(fromId, 'cap:' + toId, toId); },
      addWeakListener(targetElId, closureId) { _addEphemeron(null, targetElId, closureId); },
      gcTick(budget) {
        const { phase: ph, swept } = _step(budget);
        return { finished: ph === 'IDLE', collected: swept };
      },
      isNodeAlive(id) { return nodes.has(id); },
    };
  }`;
}

function buildT7(wb) {
  return `function createFormulaGraphGc() {
    ${makeTricolorKernelCode(wb, false)}
    return {
      allocCell(cellId) { _alloc(cellId, 1); },
      openSheetRoot(sheetId, cellId) { _setRoot('sh:' + sheetId, cellId); },
      closeSheetRoot(sheetId) { _delRoot('sh:' + sheetId); },
      addDep(cellId, depId) { _addEdge(cellId, 'dep:' + depId, depId); },
      removeDep(cellId, depId) { _delEdge(cellId, 'dep:' + depId); },
      putMemoEntry(cellId, memoObjId) { _addEphemeron(null, cellId, memoObjId); },
      runGcSlice(budget) {
        const { phase: ph, swept } = _step(budget);
        return { idle: ph === 'IDLE', evicted: swept };
      },
      hasCell(cellId) { return nodes.has(cellId); },
    };
  }`;
}

function buildT8(wb) {
  return `function createSceneEntityGc() {
    ${makeTricolorKernelCode(wb, false)}
    return {
      createEntity(entId, memKb = 0) { _alloc(entId, Number(memKb)); },
      activateSceneRoot(entId) { _setRoot('scene:' + entId, entId); },
      deactivateSceneRoot(entId) { _delRoot('scene:' + entId); },
      parentEntity(parentId, childId) { _addEdge(parentId, 'kid:' + childId, childId); },
      unparentEntity(parentId, childId) { _delEdge(parentId, 'kid:' + childId); },
      attachWeakCollider(entId, colliderEntId) { _addEphemeron(null, entId, colliderEntId); },
      stepCollector(budget) {
        const { phase: ph, swept } = _step(budget);
        return { idle: ph === 'IDLE', destroyed: swept };
      },
      isEntityValid(entId) { return nodes.has(entId); },
      usedMemKb() {
        let s = 0;
        for (const n of nodes.values()) s += n.meta;
        return s;
      },
    };
  }`;
}

function buildT9(wb) {
  return `function createQueryCacheCollector() {
    ${makeTricolorKernelCode(wb, false)}
    return {
      allocCatalogObj(objId) { _alloc(objId, 1); },
      pinSessionPlan(sessionId, objId) { _setRoot('sess:' + sessionId, objId); },
      closeSession(sessionId) { _delRoot('sess:' + sessionId); },
      addObjRef(srcId, dstId) { _addEdge(srcId, 'ref:' + dstId, dstId); },
      dropObjRef(srcId, dstId) { _delEdge(srcId, 'ref:' + dstId); },
      linkWeakStatsSketch(tableObjId, sketchObjId) { _addEphemeron(null, tableObjId, sketchObjId); },
      incrementalSweepStep(budget) {
        const { phase: ph, swept } = _step(budget);
        return { idle: ph === 'IDLE', dropped: swept };
      },
      isObjResident(objId) { return nodes.has(objId); },
    };
  }`;
}

function buildT10(wb) {
  return `function createHmrModuleGc() {
    ${makeTricolorKernelCode(wb, false)}
    return {
      loadModule(modId, sizeBytes = 0) { _alloc(modId, Number(sizeBytes)); },
      setEntrypoint(entryName, modId) { _setRoot('ent:' + entryName, modId); },
      removeEntrypoint(entryName) { _delRoot('ent:' + entryName); },
      addImport(importerId, importedId) { _addEdge(importerId, 'imp:' + importedId, importedId); },
      removeImport(importerId, importedId) { _delEdge(importerId, 'imp:' + importedId); },
      bindWeakHmrState(modId, stateModId) { _addEphemeron(null, modId, stateModId); },
      gcQuantum(budget) {
        const { phase: ph, swept } = _step(budget);
        return { idle: ph === 'IDLE', unloaded: swept };
      },
      isLoaded(modId) { return nodes.has(modId); },
      loadedBytes() {
        let s = 0;
        for (const n of nodes.values()) s += n.meta;
        return s;
      },
    };
  }`;
}

export const TASKS_B = [
  {
    id: 'dom-shadow-event-listener-collector',
    entryFn: 'createDomListenerGc',
    spec: `Implement \`function createDomListenerGc()\` returning \`{ createElement, attachToWindow, detachFromWindow, appendChild, removeChild, captureRef, addWeakListener, gcTick, isNodeAlive }\`:
- \`createElement(elId)\`: allocates DOM element or listener closure object \`elId\`.
- \`attachToWindow(elId)\` / \`detachFromWindow(elId)\`: adds or removes \`elId\` from active window roots.
- \`appendChild(parentId, childId)\` / \`removeChild(parentId, childId)\`: adds or removes strong DOM child edge \`parentId -> childId\`.
- \`captureRef(fromId, toId)\`: adds strong closure capture reference \`fromId -> toId\`.
- \`addWeakListener(targetElId, closureId)\`: registers weak ephemeron \`(targetElId -> closureId)\`: \`closureId\` (and its captured references) stays alive iff \`targetElId\` is reachable from window roots (note: a detached \`targetElId\` whose \`closureId\` captures \`targetElId\` via \`captureRef(closureId, targetElId)\` MUST be collected without leaking!).
- \`gcTick(budget)\` (\`budget >= 1\`): performs at most \`budget\` incremental mark/sweep visits, returning \`{ finished: boolean, collected: string[] }\`.
- \`isNodeAlive(id)\` -> \`boolean\`.`,
    oracleCode: buildT6(true),
    noWriteBarrierDecoyCode: buildT6(false),
    gate1Script: `
      const d = createDomListenerGc();
      for (let i = 0; i < 8; i++) d.createElement('e' + i);
      d.attachToWindow('e0');
      for (let i = 0; i < 5; i++) d.appendChild('e' + i, 'e' + (i + 1));
      d.appendChild('e6', 'e7'); d.appendChild('e7', 'e6');
      if (d.gcTick(2).finished) return { ok: false, reason: 'not_incremental' };
      let g = 0; while (!d.gcTick(2).finished) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!d.isNodeAlive('e5') || d.isNodeAlive('e6')) return { ok: false, reason: 'cycle_leak' };
      return { ok: true };
    `,
    gate2Script: `
      const d = createDomListenerGc();
      ['body','divA','divB','span1','span2'].forEach(x => d.createElement(x));
      d.attachToWindow('body');
      d.appendChild('body', 'divA'); d.appendChild('body', 'divB');
      d.appendChild('divA', 'span1'); d.appendChild('divB', 'span2');
      d.gcTick(2);
      // Reparent DOM nodes mid-GC!
      d.appendChild('divA', 'span2'); d.removeChild('divB', 'span2');
      d.appendChild('divB', 'span1'); d.removeChild('divA', 'span1');
      let g = 0; while (!d.gcTick(2).finished) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!d.isNodeAlive('span1') || !d.isNodeAlive('span2')) return { ok: false, reason: 'dom_reparent_lost_element' };
      return { ok: true };
    `,
    gate3Script: `
      const d = createDomListenerGc();
      for (let i = 0; i < 6; i++) { d.createElement('n' + i); if (i > 0) d.appendChild('n' + (i - 1), 'n' + i); }
      d.attachToWindow('n0');
      d.gcTick(2);
      d.createElement('modal'); d.attachToWindow('modal');
      let g = 0; while (!d.gcTick(2).finished) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!d.isNodeAlive('modal')) return { ok: false, reason: 'modal_collected' };
      return { ok: true };
    `,
    gate4Script: `
      const d = createDomListenerGc();
      ['win','btn','fn1','fn2','state','detachedBtn','detachedFn'].forEach(x => d.createElement(x));
      d.attachToWindow('win'); d.appendChild('win', 'btn');
      d.addWeakListener('btn', 'fn1');
      d.addWeakListener('fn1', 'fn2');
      d.captureRef('fn2', 'state');
      // Classic DOM listener leak test: detachedBtn has weak listener detachedFn capturing detachedBtn!
      d.addWeakListener('detachedBtn', 'detachedFn');
      d.captureRef('detachedFn', 'detachedBtn');
      let g = 0; while (!d.gcTick(2).finished) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!d.isNodeAlive('fn1') || !d.isNodeAlive('fn2') || !d.isNodeAlive('state')) return { ok: false, reason: 'live_listener_lost' };
      if (d.isNodeAlive('detachedBtn') || d.isNodeAlive('detachedFn')) return { ok: false, reason: 'detached_dom_listener_cycle_leaked' };
      return { ok: true };
    `,
  },
  {
    id: 'spreadsheet-formula-cache-reaper',
    entryFn: 'createFormulaGraphGc',
    spec: `Implement \`function createFormulaGraphGc()\` returning \`{ allocCell, openSheetRoot, closeSheetRoot, addDep, removeDep, putMemoEntry, runGcSlice, hasCell }\`:
- \`allocCell(cellId)\`: allocates formula cell or memo object \`cellId\`.
- \`openSheetRoot(sheetId, cellId)\` / \`closeSheetRoot(sheetId)\`: binds or removes active sheet root \`sheetId\`.
- \`addDep(cellId, depId)\` / \`removeDep(cellId, depId)\`: adds or removes strong formula dependency \`cellId -> depId\`.
- \`putMemoEntry(cellId, memoObjId)\`: registers weak ephemeron \`(cellId -> memoObjId)\` keeping \`memoObjId\` (and its dependencies) alive iff \`cellId\` is reachable from open sheets.
- \`runGcSlice(budget)\` (\`budget >= 1\`): performs at most \`budget\` incremental mark/sweep visits, returning \`{ idle: boolean, evicted: string[] }\`.
- \`hasCell(cellId)\` -> \`boolean\`.`,
    oracleCode: buildT7(true),
    noWriteBarrierDecoyCode: buildT7(false),
    gate1Script: `
      const f = createFormulaGraphGc();
      for (let i = 0; i < 8; i++) f.allocCell('c' + i);
      f.openSheetRoot('S1', 'c0');
      for (let i = 0; i < 5; i++) f.addDep('c' + i, 'c' + (i + 1));
      f.addDep('c6', 'c7'); f.addDep('c7', 'c6');
      if (f.runGcSlice(2).idle) return { ok: false, reason: 'not_incremental' };
      let g = 0; while (!f.runGcSlice(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!f.hasCell('c5') || f.hasCell('c6')) return { ok: false, reason: 'cycle_leak' };
      return { ok: true };
    `,
    gate2Script: `
      const f = createFormulaGraphGc();
      ['root','colA','colB','sum1','sum2'].forEach(x => f.allocCell(x));
      f.openSheetRoot('S1', 'root');
      f.addDep('root', 'colA'); f.addDep('root', 'colB');
      f.addDep('colA', 'sum1'); f.addDep('colB', 'sum2');
      f.runGcSlice(2);
      f.addDep('colA', 'sum2'); f.removeDep('colB', 'sum2');
      f.addDep('colB', 'sum1'); f.removeDep('colA', 'sum1');
      let g = 0; while (!f.runGcSlice(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!f.hasCell('sum1') || !f.hasCell('sum2')) return { ok: false, reason: 'formula_edit_lost_dep' };
      return { ok: true };
    `,
    gate3Script: `
      const f = createFormulaGraphGc();
      for (let i = 0; i < 6; i++) { f.allocCell('k' + i); if (i > 0) f.addDep('k' + (i - 1), 'k' + i); }
      f.openSheetRoot('S', 'k0');
      f.runGcSlice(2);
      f.allocCell('newFormula'); f.openSheetRoot('S2', 'newFormula');
      let g = 0; while (!f.runGcSlice(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!f.hasCell('newFormula')) return { ok: false, reason: 'mid_gc_cell_evicted' };
      return { ok: true };
    `,
    gate4Script: `
      const f = createFormulaGraphGc();
      ['a1','m1','m2','deadCell','deadMemo'].forEach(x => f.allocCell(x));
      f.openSheetRoot('S', 'a1');
      f.putMemoEntry('a1', 'm1'); f.putMemoEntry('m1', 'm2');
      f.putMemoEntry('deadCell', 'deadMemo'); f.addDep('deadMemo', 'deadCell');
      let g = 0; while (!f.runGcSlice(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!f.hasCell('m1') || !f.hasCell('m2') || f.hasCell('deadCell')) return { ok: false, reason: 'ephemeron_bug' };
      return { ok: true };
    `,
  },
  {
    id: 'entity-component-scene-collector',
    entryFn: 'createSceneEntityGc',
    spec: `Implement \`function createSceneEntityGc()\` returning \`{ createEntity, activateSceneRoot, deactivateSceneRoot, parentEntity, unparentEntity, attachWeakCollider, stepCollector, isEntityValid, usedMemKb }\`:
- \`createEntity(entId, memKb)\`: allocates entity \`entId\` using \`memKb >= 0\` KB.
- \`activateSceneRoot(entId)\` / \`deactivateSceneRoot(entId)\`: adds or removes \`entId\` from active scene roots.
- \`parentEntity(parentId, childId)\` / \`unparentEntity(parentId, childId)\`: adds or removes strong scene-hierarchy edge \`parentId -> childId\`.
- \`attachWeakCollider(entId, colliderEntId)\`: registers weak ephemeron \`(entId -> colliderEntId)\` keeping \`colliderEntId\` (and its children) alive iff \`entId\` is reachable from active scene roots.
- \`stepCollector(budget)\` (\`budget >= 1\`): performs at most \`budget\` incremental mark/sweep visits, returning \`{ idle: boolean, destroyed: string[] }\`.
- \`isEntityValid(entId)\` -> \`boolean\`; \`usedMemKb()\` -> sum of \`memKb\` across live entities.`,
    oracleCode: buildT8(true),
    noWriteBarrierDecoyCode: buildT8(false),
    gate1Script: `
      const s = createSceneEntityGc();
      for (let i = 0; i < 8; i++) s.createEntity('e' + i, 16);
      s.activateSceneRoot('e0');
      for (let i = 0; i < 5; i++) s.parentEntity('e' + i, 'e' + (i + 1));
      s.parentEntity('e6', 'e7'); s.parentEntity('e7', 'e6');
      if (s.stepCollector(2).idle) return { ok: false, reason: 'not_incremental' };
      let g = 0; while (!s.stepCollector(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (s.usedMemKb() !== 96 || s.isEntityValid('e6')) return { ok: false, reason: 'mem_' + s.usedMemKb() };
      return { ok: true };
    `,
    gate2Script: `
      const s = createSceneEntityGc();
      ['world','zoneA','zoneB','npc1','npc2'].forEach(x => s.createEntity(x, 10));
      s.activateSceneRoot('world');
      s.parentEntity('world', 'zoneA'); s.parentEntity('world', 'zoneB');
      s.parentEntity('zoneA', 'npc1'); s.parentEntity('zoneB', 'npc2');
      s.stepCollector(2);
      s.parentEntity('zoneA', 'npc2'); s.unparentEntity('zoneB', 'npc2');
      s.parentEntity('zoneB', 'npc1'); s.unparentEntity('zoneA', 'npc1');
      let g = 0; while (!s.stepCollector(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!s.isEntityValid('npc1') || !s.isEntityValid('npc2')) return { ok: false, reason: 'zone_transfer_destroyed_npc' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createSceneEntityGc();
      for (let i = 0; i < 6; i++) { s.createEntity('p' + i, 4); if (i > 0) s.parentEntity('p' + (i - 1), 'p' + i); }
      s.activateSceneRoot('p0');
      s.stepCollector(2);
      s.createEntity('projectile', 8); s.activateSceneRoot('projectile');
      let g = 0; while (!s.stepCollector(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!s.isEntityValid('projectile')) return { ok: false, reason: 'projectile_destroyed' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createSceneEntityGc();
      ['hero','col1','col2','mesh','deadHero','deadCol'].forEach(x => s.createEntity(x, 8));
      s.activateSceneRoot('hero');
      s.attachWeakCollider('hero', 'col1'); s.attachWeakCollider('col1', 'col2'); s.parentEntity('col2', 'mesh');
      s.attachWeakCollider('deadHero', 'deadCol'); s.parentEntity('deadCol', 'deadHero');
      let g = 0; while (!s.stepCollector(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!s.isEntityValid('mesh') || s.isEntityValid('deadHero')) return { ok: false, reason: 'collider_ephemeron_bug' };
      return { ok: true };
    `,
  },
  {
    id: 'query-plan-prepared-cache-gc',
    entryFn: 'createQueryCacheCollector',
    spec: `Implement \`function createQueryCacheCollector()\` returning \`{ allocCatalogObj, pinSessionPlan, closeSession, addObjRef, dropObjRef, linkWeakStatsSketch, incrementalSweepStep, isObjResident }\`:
- \`allocCatalogObj(objId)\`: allocates query-plan or catalog object \`objId\`.
- \`pinSessionPlan(sessionId, objId)\` / \`closeSession(sessionId)\`: pins or unpins active session root \`sessionId\`.
- \`addObjRef(srcId, dstId)\` / \`dropObjRef(srcId, dstId)\`: adds or removes strong catalog reference \`srcId -> dstId\`.
- \`linkWeakStatsSketch(tableObjId, sketchObjId)\`: registers weak ephemeron \`(tableObjId -> sketchObjId)\` keeping \`sketchObjId\` (and its referenced objects) resident iff \`tableObjId\` is reachable from active sessions.
- \`incrementalSweepStep(budget)\` (\`budget >= 1\`): performs at most \`budget\` incremental mark/sweep visits, returning \`{ idle: boolean, dropped: string[] }\`.
- \`isObjResident(objId)\` -> \`boolean\`.`,
    oracleCode: buildT9(true),
    noWriteBarrierDecoyCode: buildT9(false),
    gate1Script: `
      const q = createQueryCacheCollector();
      for (let i = 0; i < 8; i++) q.allocCatalogObj('q' + i);
      q.pinSessionPlan('s1', 'q0');
      for (let i = 0; i < 5; i++) q.addObjRef('q' + i, 'q' + (i + 1));
      q.addObjRef('q6', 'q7'); q.addObjRef('q7', 'q6');
      if (q.incrementalSweepStep(2).idle) return { ok: false, reason: 'not_incremental' };
      let g = 0; while (!q.incrementalSweepStep(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!q.isObjResident('q5') || q.isObjResident('q6')) return { ok: false, reason: 'cycle_leak' };
      return { ok: true };
    `,
    gate2Script: `
      const q = createQueryCacheCollector();
      ['plan','joinA','joinB','idx1','idx2'].forEach(x => q.allocCatalogObj(x));
      q.pinSessionPlan('s', 'plan');
      q.addObjRef('plan', 'joinA'); q.addObjRef('plan', 'joinB');
      q.addObjRef('joinA', 'idx1'); q.addObjRef('joinB', 'idx2');
      q.incrementalSweepStep(2);
      q.addObjRef('joinA', 'idx2'); q.dropObjRef('joinB', 'idx2');
      q.addObjRef('joinB', 'idx1'); q.dropObjRef('joinA', 'idx1');
      let g = 0; while (!q.incrementalSweepStep(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!q.isObjResident('idx1') || !q.isObjResident('idx2')) return { ok: false, reason: 'replan_dropped_live_index' };
      return { ok: true };
    `,
    gate3Script: `
      const q = createQueryCacheCollector();
      for (let i = 0; i < 6; i++) { q.allocCatalogObj('t' + i); if (i > 0) q.addObjRef('t' + (i - 1), 't' + i); }
      q.pinSessionPlan('s1', 't0');
      q.incrementalSweepStep(2);
      q.allocCatalogObj('hotPlan'); q.pinSessionPlan('s2', 'hotPlan');
      let g = 0; while (!q.incrementalSweepStep(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!q.isObjResident('hotPlan')) return { ok: false, reason: 'hot_plan_dropped' };
      return { ok: true };
    `,
    gate4Script: `
      const q = createQueryCacheCollector();
      ['tbl','sk1','sk2','hist','deadTbl','deadSk'].forEach(x => q.allocCatalogObj(x));
      q.pinSessionPlan('s', 'tbl');
      q.linkWeakStatsSketch('tbl', 'sk1'); q.linkWeakStatsSketch('sk1', 'sk2'); q.addObjRef('sk2', 'hist');
      q.linkWeakStatsSketch('deadTbl', 'deadSk'); q.addObjRef('deadSk', 'deadTbl');
      let g = 0; while (!q.incrementalSweepStep(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!q.isObjResident('hist') || q.isObjResident('deadTbl')) return { ok: false, reason: 'sketch_ephemeron_bug' };
      return { ok: true };
    `,
  },
  {
    id: 'package-module-hmr-graph-reaper',
    entryFn: 'createHmrModuleGc',
    spec: `Implement \`function createHmrModuleGc()\` returning \`{ loadModule, setEntrypoint, removeEntrypoint, addImport, removeImport, bindWeakHmrState, gcQuantum, isLoaded, loadedBytes }\`:
- \`loadModule(modId, sizeBytes)\`: loads module \`modId\` occupying \`sizeBytes >= 0\` bytes.
- \`setEntrypoint(entryName, modId)\` / \`removeEntrypoint(entryName)\`: registers or removes root bundle entrypoint \`entryName\`.
- \`addImport(importerId, importedId)\` / \`removeImport(importerId, importedId)\`: adds or removes strong module import edge \`importerId -> importedId\`.
- \`bindWeakHmrState(modId, stateModId)\`: registers weak ephemeron \`(modId -> stateModId)\` retaining \`stateModId\` (and its imports) iff \`modId\` is reachable from active entrypoints.
- \`gcQuantum(budget)\` (\`budget >= 1\`): performs at most \`budget\` incremental mark/sweep visits, returning \`{ idle: boolean, unloaded: string[] }\`.
- \`isLoaded(modId)\` -> \`boolean\`; \`loadedBytes()\` -> sum of \`sizeBytes\` across loaded modules.`,
    oracleCode: buildT10(true),
    noWriteBarrierDecoyCode: buildT10(false),
    gate1Script: `
      const h = createHmrModuleGc();
      for (let i = 0; i < 8; i++) h.loadModule('m' + i, 100);
      h.setEntrypoint('app', 'm0');
      for (let i = 0; i < 5; i++) h.addImport('m' + i, 'm' + (i + 1));
      h.addImport('m6', 'm7'); h.addImport('m7', 'm6');
      if (h.gcQuantum(2).idle) return { ok: false, reason: 'not_incremental' };
      let g = 0; while (!h.gcQuantum(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (h.loadedBytes() !== 600 || h.isLoaded('m6')) return { ok: false, reason: 'bytes_' + h.loadedBytes() };
      return { ok: true };
    `,
    gate2Script: `
      const h = createHmrModuleGc();
      ['app','pageA','pageB','util1','util2'].forEach(x => h.loadModule(x, 10));
      h.setEntrypoint('index', 'app');
      h.addImport('app', 'pageA'); h.addImport('app', 'pageB');
      h.addImport('pageA', 'util1'); h.addImport('pageB', 'util2');
      h.gcQuantum(2);
      h.addImport('pageA', 'util2'); h.removeImport('pageB', 'util2');
      h.addImport('pageB', 'util1'); h.removeImport('pageA', 'util1');
      let g = 0; while (!h.gcQuantum(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!h.isLoaded('util1') || !h.isLoaded('util2')) return { ok: false, reason: 'hmr_swap_unloaded_live_util' };
      return { ok: true };
    `,
    gate3Script: `
      const h = createHmrModuleGc();
      for (let i = 0; i < 6; i++) { h.loadModule('u' + i, 10); if (i > 0) h.addImport('u' + (i - 1), 'u' + i); }
      h.setEntrypoint('main', 'u0');
      h.gcQuantum(2);
      h.loadModule('dynamicChunk', 250); h.setEntrypoint('chunk', 'dynamicChunk');
      let g = 0; while (!h.gcQuantum(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!h.isLoaded('dynamicChunk')) return { ok: false, reason: 'dynamic_chunk_unloaded' };
      return { ok: true };
    `,
    gate4Script: `
      const h = createHmrModuleGc();
      ['entry','st1','st2','store','deadMod','deadSt'].forEach(x => h.loadModule(x, 20));
      h.setEntrypoint('e', 'entry');
      h.bindWeakHmrState('entry', 'st1'); h.bindWeakHmrState('st1', 'st2'); h.addImport('st2', 'store');
      h.bindWeakHmrState('deadMod', 'deadSt'); h.addImport('deadSt', 'deadMod');
      let g = 0; while (!h.gcQuantum(2).idle) { if (++g > 200) return { ok: false, reason: 'loop' }; }
      if (!h.isLoaded('store') || h.isLoaded('deadMod')) return { ok: false, reason: 'hmr_ephemeron_bug' };
      return { ok: true };
    `,
  },
];
