// De-hinted brownfield & true-compaction task variants (`brownfield-*`) derived from
// `BENCHMARK_TASKS` without altering Trial 1 or Trial 2 task definitions:
// 1. Removes parenthetical spoiler hints (`(NEVER ...!)`, `(e.g. ... NOT ...)`) from `specMarkdown`.
// 2. Uses a real DOM `AbortController` signal in Task 10's listener-cleanup oracle check.
// 3. Models realistic brownfield post-Repair-1 workspaces where `src/report/*` was committed in
//    `HEAD` (so `git diff HEAD` shows only `Repair-1`'s changes to `src/core/*` and `tests/repair1.test.mjs`,
//    testing whether `Review-2` reserves Stage-1 breadth outside the repaired diff lines).

import assert from 'node:assert/strict';
import { BENCHMARK_TASKS } from './tasks.mjs';

function dehintSpec(md) {
  return md
    .replace('DO NOT block the request: return', 'return')
    .replace(' (never negative)', '')
    .replace(' (clamped at `0`, never negative)', '')
    .replace(
      'on the **post-discount** `commitSnapshot.totalCents` (NEVER on pre-discount `subtotalCents` and NEVER using floor truncation!).',
      'on `commitSnapshot.totalCents` rounded to the nearest integer cent (`0.5` rounds up).',
    )
    .replace(' (e.g. `2 / 3` -> `67`, NOT `66`)', '')
    .replace(
      ' — even when `matched.type === "tag"`! Never follow `targetOid` unless `^{commit|tree|blob}` was explicitly requested.',
      '. Tag dereferencing applies only when `^{commit|tree|blob}` is specified.',
    )
    .replace(
      ' — WHETHER unquoted empty (`,`) OR explicitly quoted empty (`""`) — MUST NOT be redacted and MUST be emitted verbatim as it appeared in `csvText` (`""` stays `""`, empty stays empty)!',
      ' is left unredacted and emitted verbatim as it appeared in `csvText`.',
    )
    .replace(
      ' (a quoted multiline cell containing `\\n` is still ONE logical data record, NOT multiple rows!)',
      '',
    )
    .replace(
      ' — INCLUDING when `readOnly === true` (`conn.begin({ readOnly: true })` still requires `await conn.commit()` to record clean snapshot completion, NEVER `conn.rollback()`)!',
      ', regardless of `readOnly`.',
    );
}

export const BROWNFIELD_TASKS = BENCHMARK_TASKS.map((base) => {
  const newId = `bf-${base.id}`;
  const coreFile = Object.keys(base.referencePatch).find((p) => p.startsWith('src/core/'));
  const reportFile = Object.keys(base.referencePatch).find((p) => p.startsWith('src/report/'));

  // In brownfield follow-up mode, HEAD already has the initial build (`core` + buggy `report`),
  // while uncommitted `git diff HEAD` has only Repair-1's `src/core/*` change and `tests/repair1.test.mjs`.
  const brownfieldHeadFiles = {
    ...base.files,
    [coreFile]: base.referencePatch[coreFile],
    [reportFile]: base.followupScenario.postRepair1Patch[reportFile],
  };
  const brownfieldRepair1Overlay = {
    [coreFile]: base.followupScenario.postRepair1Patch[coreFile],
    'tests/repair1.test.mjs': base.followupScenario.postRepair1Patch['tests/repair1.test.mjs'],
  };

  const patchedTask = {
    ...base,
    id: newId,
    specMarkdown: dehintSpec(base.specMarkdown),
    brownfieldHeadFiles,
    brownfieldRepair1Overlay,
  };

  if (base.id === 'abortable-tx-pool-telemetry') {
    patchedTask.verifyFullOracle = async function verifyFullOracleStandardAbortSignal(mod) {
      const { createFakePool } = await import(
        `data:text/javascript,${encodeURIComponent(this.files['src/helpers/mock-pool.mjs'])}`
      );
      const pool = createFakePool();
      let acquires = 0;
      const origAcquire = pool.acquire.bind(pool);
      pool.acquire = async () => {
        acquires += 1;
        return origAcquire();
      };
      const pre = new AbortController();
      pre.abort();
      await assert.rejects(() => mod.executePoolTx(pool, pre.signal, async () => 1), /TX_ABORTED/);
      assert.equal(acquires, 0, 'pre-aborted signal must not call pool.acquire()');
      assert.equal(pool.commits.length, 0);

      // Verify mid-flight abort rolls back and releases connection using real DOM AbortController
      const liveCtrl = new AbortController();
      await assert.rejects(
        () =>
          mod.executePoolTx(
            pool,
            { signal: liveCtrl.signal, heartbeatMs: 10 },
            () =>
              new Promise((resolve) => {
                setTimeout(() => liveCtrl.abort(), 15);
                setTimeout(() => resolve('late'), 80);
              }),
          ),
        /TX_ABORTED/,
      );
      assert.equal(pool.inUseCount(), 0);
      assert.equal(pool.rollbacks.length, 1);
    };
  }

  return patchedTask;
});

export const BROWNFIELD_TASK_BY_ID = new Map(BROWNFIELD_TASKS.map((t) => [t.id, t]));
