// Tasks 6-10 for roaring-hybrid-bitmap-containers (strictly disjoint from all calibration tasks).
import { makeTask } from './tasks-a.mjs';

export const TASKS_B = [
  makeTask('feature-flag-cohort-uid-rollout-bitmap', 'createCohortUidBitmap', 'user cohort UIDs', 'uid', {
    add: 'enrollUid', remove: 'unenrollUid', addRange: 'enrollUidRange', has: 'isEnrolled', count: 'cohortSize',
    rank: 'rankUid', select: 'selectUid', opA: 'intersectCohort', opAName: 'and', opB: 'excludeCohort', opBName: 'andNot', bufs: 'chunkBuffers',
  }),
  makeTask('genomic-variant-locus-coordinate-bitmap', 'createLocusCoordinateBitmap', 'genome base-pair coordinates', 'locus', {
    add: 'markLocus', remove: 'unmarkLocus', addRange: 'markRegion', has: 'hasLocus', count: 'locusCount',
    rank: 'rankLocus', select: 'selectLocus', opA: 'overlapLoci', opAName: 'and', opB: 'symmetricDiffLoci', opBName: 'xor', bufs: 'chunkBuffers',
  }),
  makeTask('packet-sequence-sack-reassembly-bitmap', 'createTcpSackSeqBitmap', 'TCP SACK sequence numbers', 'seq', {
    add: 'ackSeq', remove: 'revokeSeq', addRange: 'ackRange', has: 'isAcked', count: 'ackedCount',
    rank: 'rankSeq', select: 'selectSeq', opA: 'mergeSack', opAName: 'or', opB: 'unackedFromMask', opBName: 'andNot', bufs: 'chunkBuffers',
  }),
  makeTask('ecommerce-sku-inventory-warehouse-bitmap', 'createSkuAvailabilityBitmap', 'warehouse catalog SKU IDs', 'skuId', {
    add: 'stockSku', remove: 'destockSku', addRange: 'stockSkuRange', has: 'inStock', count: 'skuCount',
    rank: 'rankSku', select: 'selectSku', opA: 'inBothWarehouses', opAName: 'and', opB: 'onlyInThisWarehouse', opBName: 'andNot', bufs: 'chunkBuffers',
  }),
  makeTask('audit-event-offset-compaction-bitmap', 'createLogOffsetLiveBitmap', 'partition log offsets', 'offset', {
    add: 'markLive', remove: 'markTombstone', addRange: 'markLiveSpan', has: 'isLive', count: 'liveCount',
    rank: 'rankOffset', select: 'selectOffset', opA: 'retainOffsets', opAName: 'and', opB: 'deltaOffsets', opBName: 'xor', bufs: 'chunkBuffers',
  }),
];
