import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

const BASE_TASKS = [...TASKS_PART1, ...TASKS_PART2];

const TRANSFORMS = {
  'entity-session-refresh-rollback-retry': {
    id: 'retention-entity-session-rollback',
    modB: 'src/entity/unique-slug-index.mjs',
    oldHelper: 'clearAll',
    newHelper: 'releaseClaims',
    stripSentence: 'Slug uniqueness across committed and staged entities must hold at all times. ',
  },
  'package-alias-rename-consumer-graph': {
    id: 'retention-package-alias-consumer-graph',
    modB: 'src/pkg/consumer-resolution-cache.mjs',
    oldHelper: 'wipe',
    newHelper: 'clearStagedAliases',
    stripSentence: 'Target-alias conflict checks must remain consistent with committed aliases at all times. ',
  },
  'quota-ledger-lease-abort-reacquire': {
    id: 'retention-quota-ledger-lease-abort',
    modB: 'src/quota/reservation-book.mjs',
    oldHelper: 'zero',
    newHelper: 'releaseHolds',
    stripSentence: 'Total committed plus staged bytes must never exceed `limitBytes`. ',
  },
  'query-plan-schema-reload-fallback': {
    id: 'retention-query-plan-schema-revert',
    modB: 'src/ddl/prepared-plan-cache.mjs',
    oldHelper: 'resetEmpty',
    newHelper: 'discardStagedPlan',
    stripSentence: 'Column existence checks and `planDigest` must stay consistent at all times. ',
  },
  'workflow-saga-compensate-resubmit': {
    id: 'retention-workflow-saga-rollback',
    modB: 'src/saga/idempotency-ledger.mjs',
    oldHelper: 'flushAll',
    newHelper: 'releaseStagedLocks',
    stripSentence: 'Completed keys must never be re-staged. ',
  },
  'feature-flag-canary-abort-promote': {
    id: 'retention-feature-flag-canary-abort',
    modB: 'src/canary/slot-mutex-table.mjs',
    oldHelper: 'unlockAll',
    newHelper: 'releaseStagedLocks',
    stripSentence: 'Exclusive segment ownership across live and staged flags must hold at all times. ',
  },
  'stream-offset-seek-abort-replay': {
    id: 'retention-stream-offset-abort-replay',
    modB: 'src/stream/cursor-book.mjs',
    oldHelper: 'clearBook',
    newHelper: 'discardStagedCursors',
    stripSentence: "Offsets on any partition must strictly increase above the partition's active high-water mark. ",
  },
  'cart-voucher-reprice-cancel-reapply': {
    id: 'retention-cart-voucher-cancel-reapply',
    modB: 'src/cart/voucher-hold-registry.mjs',
    oldHelper: 'clearHolds',
    newHelper: 'clearHolds',
    stripSentence: '',
  },
  'dns-zone-record-stage-revert-publish': {
    id: 'retention-dns-zone-discard-publish',
    modB: 'src/dns/cname-exclusivity-index.mjs',
    oldHelper: 'resetAll',
    newHelper: 'clearStagedRecords',
    stripSentence: 'A host with a `CNAME` record cannot coexist with any other record type. ',
  },
  'auth-session-rotate-revoke-reissue': {
    id: 'retention-auth-session-abort-rotation',
    modB: 'src/auth/family-nonce-tracker.mjs',
    oldHelper: 'clearNonces',
    newHelper: 'releaseStagedNonces',
    stripSentence: "Each staged rotation must advance a family's nonce by exactly `+1`. ",
  },
};

function renameHelperInFiles(fileMap, modB, oldHelper, newHelper) {
  if (oldHelper === newHelper) return structuredClone(fileMap);
  const out = structuredClone(fileMap);
  const re = new RegExp(`\\b${oldHelper}\\b`, 'g');
  for (const k of Object.keys(out)) {
    if (k === modB || (k.startsWith('src/') && k.endsWith('.mjs'))) {
      out[k] = out[k].replace(re, newHelper);
    }
  }
  return out;
}

export const TASKS_TRIAL2 = BASE_TASKS.map((baseTask) => {
  const cfg = TRANSFORMS[baseTask.id];
  const files = renameHelperInFiles(baseTask.files, cfg.modB, cfg.oldHelper, cfg.newHelper);
  const userSpec = cfg.stripSentence ? baseTask.userSpec.replace(cfg.stripSentence, '') : baseTask.userSpec;

  return {
    ...baseTask,
    id: cfg.id,
    files,
    userSpec,
    requireBaselineRetention: true,
    referencePatch(inputFiles) {
      let ref = baseTask.referencePatch(
        renameHelperInFiles(inputFiles, cfg.modB, cfg.newHelper, cfg.oldHelper),
      );
      ref = renameHelperInFiles(ref, cfg.modB, cfg.oldHelper, cfg.newHelper);
      if (baseTask.id === 'package-alias-rename-consumer-graph') {
        ref['tests/lifecycle.test.mjs'] = ref['tests/lifecycle.test.mjs']
          .replace(
            'import { CatalogMigrator } from "../src/index.mjs";',
            'import { CatalogMigrator, ConflictError } from "../src/index.mjs";',
          )
          .replace(
            '  m.abortStaging();\n',
            '  m.abortStaging();\n  assert.throws(() => m.stageRename("other/1.0", "core/1.1"), ConflictError);\n',
          );
      }
      return ref;
    },
    buildMutants(inputFiles) {
      const origBase = renameHelperInFiles(inputFiles, cfg.modB, cfg.newHelper, cfg.oldHelper);
      return baseTask
        .buildMutants(origBase)
        .map((m) => renameHelperInFiles(m, cfg.modB, cfg.oldHelper, cfg.newHelper));
    },
  };
});
