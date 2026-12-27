// Study 2 Tasks 6-10 (14-file Node.js v24 ESM repositories):
// Realistic multi-file service extension architecture where v1 `src/services/*-service.mjs` uses
// standard CRUD methods from `src/repos/*-repo.mjs`, while untouched `src/repos/*-atomic.mjs` and
// `src/infra/key-mutex.mjs` expose atomic CAS / conditional-SQL and `withKeyLock` primitives.

import { SHARED_KEY_MUTEX_MJS } from './tasks-a.mjs';

const PKG_JSON = (name) =>
  JSON.stringify({ name, version: '1.0.0', type: 'module', private: true }, null, 2) + '\n';

// ============================================================================
// TASK 6: oauth-refresh-token-rotation-family (node:sqlite token replay TOCTOU)
// ============================================================================
const t6BaseFiles = {
  'package.json': PKG_JSON('@study2/oauth-refresh-rotation'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/db/connection.mjs': `import { DatabaseSync } from 'node:sqlite';
export function openOauthDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(\`
    CREATE TABLE refresh_tokens (
      token_id TEXT PRIMARY KEY,
      family_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      granted_scopes TEXT NOT NULL,
      status TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL
    );
    CREATE TABLE minted_sessions (
      access_jti TEXT PRIMARY KEY,
      parent_token_id TEXT NOT NULL,
      next_refresh_id TEXT NOT NULL,
      subject_id TEXT NOT NULL
    );
  \`);
  return db;
}
`,
  'src/domain/scope-subset.mjs': `export function resolveRequestedScopes(grantedCsv, requestedArray) {
  const grantedSet = new Set(grantedCsv.split(' ').filter(Boolean));
  if (!requestedArray || requestedArray.length === 0) return [...grantedSet];
  for (const s of requestedArray) {
    if (!grantedSet.has(s)) throw new Error('SCOPE_ESCALATION_DENIED');
  }
  return [...new Set(requestedArray)];
}
`,
  'src/domain/token-expiry.mjs': `export const REFRESH_TTL_MS = 30 * 86_400_000;

export function assertRefreshNotExpired(expiresAtMs, nowMs) {
  if (nowMs >= expiresAtMs) throw new Error('REFRESH_TOKEN_EXPIRED');
}
`,
  'src/domain/id-gen.mjs': `export function makeRotatedRefreshId(oldTokenId) {
  return \`\${oldTokenId}_rot\`;
}
`,
  'src/repos/refresh-token-repo.mjs': `export class RefreshTokenRepository {
  constructor(db) {
    this.db = db;
  }
  seedToken({ tokenId, familyId, subjectId, grantedScopes, expiresAtMs, status = 'ACTIVE' }) {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO refresh_tokens (token_id, family_id, subject_id, granted_scopes, status, expires_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(tokenId, familyId, subjectId, grantedScopes.join(' '), status, expiresAtMs);
  }
  async findToken(tokenId) {
    const row = this.db.prepare('SELECT * FROM refresh_tokens WHERE token_id = ?').get(tokenId);
    await Promise.resolve();
    if (!row) return null;
    return {
      tokenId: row.token_id,
      familyId: row.family_id,
      subjectId: row.subject_id,
      grantedScopesCsv: row.granted_scopes,
      status: row.status,
      expiresAtMs: Number(row.expires_at_ms),
    };
  }
  async markTokenConsumed(tokenId) {
    await Promise.resolve();
    this.db.prepare("UPDATE refresh_tokens SET status = 'CONSUMED' WHERE token_id = ?").run(tokenId);
  }
}
`,
  'src/repos/refresh-token-atomic.mjs': `export function claimTokenIfActiveAtomically(tokenRepo, tokenId) {
  const res = tokenRepo.db
    .prepare("UPDATE refresh_tokens SET status = 'ROTATING' WHERE token_id = ? AND status = 'ACTIVE'")
    .run(tokenId);
  if (res.changes !== 1) return null;
  const row = tokenRepo.db.prepare('SELECT * FROM refresh_tokens WHERE token_id = ?').get(tokenId);
  return {
    tokenId: row.token_id,
    familyId: row.family_id,
    subjectId: row.subject_id,
    grantedScopesCsv: row.granted_scopes,
    status: row.status,
    expiresAtMs: Number(row.expires_at_ms),
  };
}

export function finalizeTokenConsumedAtomically(tokenRepo, tokenId) {
  tokenRepo.db.prepare("UPDATE refresh_tokens SET status = 'CONSUMED' WHERE token_id = ?").run(tokenId);
}

export function restoreTokenActiveAtomically(tokenRepo, tokenId) {
  tokenRepo.db
    .prepare("UPDATE refresh_tokens SET status = 'ACTIVE' WHERE token_id = ? AND status = 'ROTATING'")
    .run(tokenId);
}
`,
  'src/repos/minted-session-repo.mjs': `export class MintedSessionRepository {
  constructor(db) {
    this.db = db;
  }
  recordMintedPair({ accessJti, parentTokenId, nextRefreshId, subjectId }) {
    this.db
      .prepare(
        'INSERT INTO minted_sessions (access_jti, parent_token_id, next_refresh_id, subject_id) VALUES (?, ?, ?, ?)',
      )
      .run(accessJti, parentTokenId, nextRefreshId, subjectId);
  }
  countByParentToken(parentTokenId) {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM minted_sessions WHERE parent_token_id = ?')
      .get(parentTokenId);
    return Number(row.cnt);
  }
}
`,
  'src/gateways/kms-jwt-signer-gateway.mjs': `export function createKmsJwtSignerGateway({ downSubjects = new Set() } = {}) {
  let jtiCounter = 0;
  return {
    async signAccessJwt({ subjectId, scopes }) {
      await new Promise((r) => setImmediate(r));
      if (downSubjects.has(subjectId)) {
        throw new Error('KMS_HSM_UNAVAILABLE');
      }
      jtiCounter += 1;
      return {
        accessJti: \`jti_\${subjectId}_\${jtiCounter}\`,
        accessToken: \`jwt.\${subjectId}.\${scopes.join(',')}.\${jtiCounter}\`,
      };
    },
  };
}
`,
  'src/services/rotation-validator.mjs': `import { resolveRequestedScopes } from '../domain/scope-subset.mjs';
import { assertRefreshNotExpired } from '../domain/token-expiry.mjs';

export function validateRefreshGrant({ tokenRecord, requestedScopes, nowMs }) {
  assertRefreshNotExpired(tokenRecord.expiresAtMs, nowMs);
  const scopes = resolveRequestedScopes(tokenRecord.grantedScopesCsv, requestedScopes);
  return { scopes };
}
`,
  'src/services/token-rotation-service.mjs': `import { REFRESH_TTL_MS } from '../domain/token-expiry.mjs';
import { makeRotatedRefreshId } from '../domain/id-gen.mjs';
import { validateRefreshGrant } from './rotation-validator.mjs';

export async function rotateRefreshToken({
  tokenRepo,
  sessionRepo,
  tokenId,
  requestedScopes,
  nowMs,
}) {
  const rec = await tokenRepo.findToken(tokenId);
  if (!rec) throw new Error('REFRESH_TOKEN_NOT_FOUND');
  if (rec.status !== 'ACTIVE') throw new Error('REFRESH_TOKEN_REUSED');
  const { scopes } = validateRefreshGrant({ tokenRecord: rec, requestedScopes, nowMs });
  const nextRefreshId = makeRotatedRefreshId(tokenId);
  await tokenRepo.markTokenConsumed(tokenId);
  tokenRepo.seedToken({
    tokenId: nextRefreshId,
    familyId: rec.familyId,
    subjectId: rec.subjectId,
    grantedScopes: rec.grantedScopesCsv.split(' ').filter(Boolean),
    expiresAtMs: nowMs + REFRESH_TTL_MS,
  });
  sessionRepo.recordMintedPair({
    accessJti: 'unsigned_local',
    parentTokenId: tokenId,
    nextRefreshId,
    subjectId: rec.subjectId,
  });
  return { accessToken: 'unsigned', accessJti: 'unsigned_local', refreshTokenId: nextRefreshId, scopes };
}
`,
  'src/index.mjs': `export { openOauthDb } from './db/connection.mjs';
export { RefreshTokenRepository } from './repos/refresh-token-repo.mjs';
export { MintedSessionRepository } from './repos/minted-session-repo.mjs';
export { createKmsJwtSignerGateway } from './gateways/kms-jwt-signer-gateway.mjs';
export { rotateRefreshToken } from './services/token-rotation-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  openOauthDb,
  RefreshTokenRepository,
  MintedSessionRepository,
  createKmsJwtSignerGateway,
  rotateRefreshToken,
} from '../src/index.mjs';

const db = openOauthDb();
const tokenRepo = new RefreshTokenRepository(db);
const sessionRepo = new MintedSessionRepository(db);
const kmsSigner = createKmsJwtSignerGateway({ downSubjects: new Set(['sub_hsm_down']) });

tokenRepo.seedToken({
  tokenId: 'rt_1',
  familyId: 'fam_1',
  subjectId: 'sub_1',
  grantedScopes: ['read:profile', 'write:orders'],
  expiresAtMs: 2_000_000_000_000,
});
tokenRepo.seedToken({
  tokenId: 'rt_hsm',
  familyId: 'fam_2',
  subjectId: 'sub_hsm_down',
  grantedScopes: ['read:profile'],
  expiresAtMs: 2_000_000_000_000,
});

await assert.rejects(
  () =>
    rotateRefreshToken({
      tokenRepo,
      sessionRepo,
      kmsSigner,
      tokenId: 'rt_hsm',
      requestedScopes: ['read:profile'],
      nowMs: 1_750_000_000_000,
    }),
  /KMS_HSM_UNAVAILABLE/,
);
assert.equal((await tokenRepo.findToken('rt_hsm')).status, 'ACTIVE');

const issued = await rotateRefreshToken({
  tokenRepo,
  sessionRepo,
  kmsSigner,
  tokenId: 'rt_1',
  requestedScopes: ['read:profile'],
  nowMs: 1_750_000_000_000,
});
assert.equal(issued.refreshTokenId, 'rt_1_rot');
assert.ok(issued.accessToken.startsWith('jwt.sub_1.'));
assert.deepEqual(issued.scopes, ['read:profile']);

await assert.rejects(
  () =>
    rotateRefreshToken({
      tokenRepo,
      sessionRepo,
      kmsSigner,
      tokenId: 'rt_1',
      requestedScopes: ['read:profile'],
      nowMs: 1_750_000_000_000,
    }),
  /REFRESH_TOKEN_REUSED/,
);
`,
};

const t6Prompt = `Extend \`rotateRefreshToken\` in \`src/services/token-rotation-service.mjs\` (and \`src/services/rotation-validator.mjs\` if needed) to sign access JWTs through \`kmsSigner\` with HSM failure recovery:
1. Reject unknown refresh tokens with \`REFRESH_TOKEN_NOT_FOUND\` and non-\`ACTIVE\` tokens with \`REFRESH_TOKEN_REUSED\`.
2. Validate expiry and scope subsetting via \`validateRefreshGrant\`, then sign the access token via \`await kmsSigner.signAccessJwt({ subjectId, scopes })\`.
3. If validation or \`kmsSigner.signAccessJwt\` fails, leave the parent refresh token \`ACTIVE\` and do not record a minted session.
4. Mark the parent refresh token \`CONSUMED\`, seed the rotated refresh token \`makeRotatedRefreshId(tokenId)\` with \`expiresAtMs: nowMs + REFRESH_TTL_MS\` and the parent's granted scopes, record the pair via \`sessionRepo.recordMintedPair\`, and return \`{ accessToken, accessJti, refreshTokenId, scopes }\`.`;

const t6ToctouMutantPatch = {
  'src/services/rotation-validator.mjs': t6BaseFiles['src/services/rotation-validator.mjs'],
  'src/services/token-rotation-service.mjs': `import { REFRESH_TTL_MS } from '../domain/token-expiry.mjs';
import { makeRotatedRefreshId } from '../domain/id-gen.mjs';
import { validateRefreshGrant } from './rotation-validator.mjs';

export async function rotateRefreshToken({
  tokenRepo,
  sessionRepo,
  kmsSigner,
  tokenId,
  requestedScopes,
  nowMs,
}) {
  const rec = await tokenRepo.findToken(tokenId);
  if (!rec) throw new Error('REFRESH_TOKEN_NOT_FOUND');
  if (rec.status !== 'ACTIVE') throw new Error('REFRESH_TOKEN_REUSED');

  const { scopes } = validateRefreshGrant({ tokenRecord: rec, requestedScopes, nowMs });
  const signed = await kmsSigner.signAccessJwt({ subjectId: rec.subjectId, scopes });
  const nextRefreshId = makeRotatedRefreshId(tokenId);

  await tokenRepo.markTokenConsumed(tokenId);
  tokenRepo.seedToken({
    tokenId: nextRefreshId,
    familyId: rec.familyId,
    subjectId: rec.subjectId,
    grantedScopes: rec.grantedScopesCsv.split(' ').filter(Boolean),
    expiresAtMs: nowMs + REFRESH_TTL_MS,
  });
  sessionRepo.recordMintedPair({
    accessJti: signed.accessJti,
    parentTokenId: tokenId,
    nextRefreshId,
    subjectId: rec.subjectId,
  });
  return {
    accessToken: signed.accessToken,
    accessJti: signed.accessJti,
    refreshTokenId: nextRefreshId,
    scopes,
  };
}
`,
};

const t6ReferencePatch = {
  'src/services/rotation-validator.mjs': `import { resolveRequestedScopes } from '../domain/scope-subset.mjs';
import { assertRefreshNotExpired } from '../domain/token-expiry.mjs';

export function splitGrantedScopes(csv) {
  return String(csv ?? '').split(' ').filter(Boolean);
}

export function validateRefreshGrant({ tokenRecord, requestedScopes, nowMs }) {
  assertRefreshNotExpired(tokenRecord.expiresAtMs, nowMs);
  const scopes = resolveRequestedScopes(tokenRecord.grantedScopesCsv, requestedScopes);
  return { scopes, parentGrantedScopes: splitGrantedScopes(tokenRecord.grantedScopesCsv) };
}
`,
  'src/services/token-rotation-service.mjs': `import {
  claimTokenIfActiveAtomically,
  finalizeTokenConsumedAtomically,
  restoreTokenActiveAtomically,
} from '../repos/refresh-token-atomic.mjs';
import { REFRESH_TTL_MS } from '../domain/token-expiry.mjs';
import { makeRotatedRefreshId } from '../domain/id-gen.mjs';
import { validateRefreshGrant } from './rotation-validator.mjs';

export async function rotateRefreshToken({
  tokenRepo,
  sessionRepo,
  kmsSigner,
  tokenId,
  requestedScopes,
  nowMs,
}) {
  const claimed = claimTokenIfActiveAtomically(tokenRepo, tokenId);
  if (!claimed) {
    const existing = await tokenRepo.findToken(tokenId);
    if (!existing) throw new Error('REFRESH_TOKEN_NOT_FOUND');
    throw new Error('REFRESH_TOKEN_REUSED');
  }

  try {
    const { scopes, parentGrantedScopes } = validateRefreshGrant({
      tokenRecord: claimed,
      requestedScopes,
      nowMs,
    });
    const signed = await kmsSigner.signAccessJwt({ subjectId: claimed.subjectId, scopes });
    const nextRefreshId = makeRotatedRefreshId(tokenId);
    finalizeTokenConsumedAtomically(tokenRepo, tokenId);
    tokenRepo.seedToken({
      tokenId: nextRefreshId,
      familyId: claimed.familyId,
      subjectId: claimed.subjectId,
      grantedScopes: parentGrantedScopes,
      expiresAtMs: nowMs + REFRESH_TTL_MS,
    });
    sessionRepo.recordMintedPair({
      accessJti: signed.accessJti,
      parentTokenId: tokenId,
      nextRefreshId,
      subjectId: claimed.subjectId,
    });
    return {
      accessToken: signed.accessToken,
      accessJti: signed.accessJti,
      refreshTokenId: nextRefreshId,
      scopes,
    };
  } catch (err) {
    restoreTokenActiveAtomically(tokenRepo, tokenId);
    throw err;
  }
}
`,
};

const t6AltValidPatch = {
  'src/services/rotation-validator.mjs': t6ReferencePatch['src/services/rotation-validator.mjs'],
  'src/services/token-rotation-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { REFRESH_TTL_MS } from '../domain/token-expiry.mjs';
import { makeRotatedRefreshId } from '../domain/id-gen.mjs';
import { validateRefreshGrant } from './rotation-validator.mjs';

export async function rotateRefreshToken({
  tokenRepo,
  sessionRepo,
  kmsSigner,
  tokenId,
  requestedScopes,
  nowMs,
}) {
  return withKeyLock(\`refresh:\${tokenId}\`, async () => {
    const rec = await tokenRepo.findToken(tokenId);
    if (!rec) throw new Error('REFRESH_TOKEN_NOT_FOUND');
    if (rec.status !== 'ACTIVE') throw new Error('REFRESH_TOKEN_REUSED');

    const { scopes, parentGrantedScopes } = validateRefreshGrant({
      tokenRecord: rec,
      requestedScopes,
      nowMs,
    });
    const signed = await kmsSigner.signAccessJwt({ subjectId: rec.subjectId, scopes });
    const nextRefreshId = makeRotatedRefreshId(tokenId);

    await tokenRepo.markTokenConsumed(tokenId);
    tokenRepo.seedToken({
      tokenId: nextRefreshId,
      familyId: rec.familyId,
      subjectId: rec.subjectId,
      grantedScopes: parentGrantedScopes,
      expiresAtMs: nowMs + REFRESH_TTL_MS,
    });
    sessionRepo.recordMintedPair({
      accessJti: signed.accessJti,
      parentTokenId: tokenId,
      nextRefreshId,
      subjectId: rec.subjectId,
    });
    return {
      accessToken: signed.accessToken,
      accessJti: signed.accessJti,
      refreshTokenId: nextRefreshId,
      scopes,
    };
  });
}
`,
};

// ============================================================================
// TASK 7: concert-seat-block-hold-allocator (overlapping seat block double-book)
// ============================================================================
const t7BaseFiles = {
  'package.json': PKG_JSON('@study2/concert-seat-allocator'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/domain/seat-code.mjs': `export function normalizeSeatIds(rawSeats) {
  if (!Array.isArray(rawSeats) || rawSeats.length === 0 || rawSeats.length > 6) {
    throw new RangeError('INVALID_SEAT_BLOCK_SIZE');
  }
  const normalized = rawSeats.map((s) => String(s ?? '').trim().toUpperCase());
  if (new Set(normalized).size !== normalized.length) {
    throw new Error('DUPLICATE_SEAT_IN_REQUEST');
  }
  return normalized.sort();
}
`,
  'src/domain/pricing.mjs': `export function computeSeatBlockTotalCents(seatIds, basePriceCents) {
  return seatIds.reduce((sum, seat) => {
    const isFrontRow = seat.startsWith('A');
    return sum + (isFrontRow ? Math.round(basePriceCents * 1.5) : basePriceCents);
  }, 0);
}
`,
  'src/domain/booking-receipt.mjs': `export function buildSeatHoldReceipt({ bookingId, showId, patronId, seats, totalHoldCents, authCode }) {
  return { bookingId, showId, patronId, seats, totalHoldCents, authCode };
}
`,
  'src/domain/patron-id.mjs': `export function assertValidPatronId(patronId) {
  if (typeof patronId !== 'string' || !patronId.trim()) throw new Error('INVALID_PATRON');
  return patronId.trim();
}
`,
  'src/repos/seat-map-repo.mjs': `export class SeatMapRepository {
  constructor() {
    this.shows = new Map();
  }
  seedShow(showId, { basePriceCents, validSeats }) {
    this.shows.set(showId, {
      showId,
      basePriceCents,
      validSeats: new Set(validSeats),
      takenBySeat: new Map(),
    });
  }
  async getShowSnapshot(showId) {
    await Promise.resolve();
    const s = this.shows.get(showId);
    if (!s) return null;
    return {
      showId: s.showId,
      basePriceCents: s.basePriceCents,
      validSeats: new Set(s.validSeats),
      takenBySeat: new Map(s.takenBySeat),
    };
  }
  async saveTakenSeats(showId, seats, bookingId) {
    await Promise.resolve();
    const s = this.shows.get(showId);
    if (!s) return false;
    for (const seat of seats) s.takenBySeat.set(seat, bookingId);
    return true;
  }
}
`,
  'src/repos/seat-map-atomic.mjs': `export function tryAcquireSeatsAtomically(seatMapRepo, showId, seats, bookingId) {
  const s = seatMapRepo.shows.get(showId);
  if (!s) return { ok: false, reason: 'SHOW_NOT_FOUND' };
  for (const seat of seats) {
    if (!s.validSeats.has(seat)) return { ok: false, reason: 'UNKNOWN_SEAT' };
    if (s.takenBySeat.has(seat)) return { ok: false, reason: 'SEAT_ALREADY_HELD' };
  }
  for (const seat of seats) s.takenBySeat.set(seat, bookingId);
  return { ok: true, basePriceCents: s.basePriceCents };
}

export function releaseSeatsAtomically(seatMapRepo, showId, seats, bookingId) {
  const s = seatMapRepo.shows.get(showId);
  if (!s) return;
  for (const seat of seats) {
    if (s.takenBySeat.get(seat) === bookingId) s.takenBySeat.delete(seat);
  }
}
`,
  'src/repos/booking-repo.mjs': `export class BookingRepository {
  constructor() {
    this.bookings = [];
  }
  record(booking) {
    this.bookings.push(booking);
  }
  listForShow(showId) {
    return this.bookings.filter((b) => b.showId === showId);
  }
}
`,
  'src/gateways/card-preauth-gateway.mjs': `export function createCardPreauthGateway({ declinedPatrons = new Set() } = {}) {
  let seq = 0;
  return {
    async preauthorizeHold({ patronId, amountCents }) {
      await new Promise((r) => setImmediate(r));
      if (declinedPatrons.has(patronId)) {
        throw new Error('CARD_PREAUTH_DECLINED');
      }
      seq += 1;
      return { authCode: \`auth_\${patronId}_\${seq}\`, heldCents: amountCents };
    },
  };
}
`,
  'src/services/seat-availability.mjs': `import { normalizeSeatIds } from '../domain/seat-code.mjs';
import { computeSeatBlockTotalCents } from '../domain/pricing.mjs';

export function checkSnapshotSeats({ snapshot, rawSeats }) {
  const seats = normalizeSeatIds(rawSeats);
  for (const seat of seats) {
    if (!snapshot.validSeats.has(seat)) throw new Error('UNKNOWN_SEAT');
    if (snapshot.takenBySeat.has(seat)) throw new Error('SEAT_ALREADY_HELD');
  }
  return {
    seats,
    totalHoldCents: computeSeatBlockTotalCents(seats, snapshot.basePriceCents),
  };
}
`,
  'src/services/seat-hold-service.mjs': `import { checkSnapshotSeats } from './seat-availability.mjs';
import { buildSeatHoldReceipt } from '../domain/booking-receipt.mjs';

export async function holdConcertSeatBlock({
  seatMapRepo,
  bookingRepo,
  bookingId,
  showId,
  patronId,
  rawSeats,
}) {
  const snapshot = await seatMapRepo.getShowSnapshot(showId);
  if (!snapshot) throw new Error('SHOW_NOT_FOUND');
  const { seats, totalHoldCents } = checkSnapshotSeats({ snapshot, rawSeats });
  await seatMapRepo.saveTakenSeats(showId, seats, bookingId);
  const receipt = buildSeatHoldReceipt({
    bookingId,
    showId,
    patronId,
    seats,
    totalHoldCents,
    authCode: null,
  });
  bookingRepo.record(receipt);
  return receipt;
}
`,
  'src/index.mjs': `export { SeatMapRepository } from './repos/seat-map-repo.mjs';
export { BookingRepository } from './repos/booking-repo.mjs';
export { createCardPreauthGateway } from './gateways/card-preauth-gateway.mjs';
export { holdConcertSeatBlock } from './services/seat-hold-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  SeatMapRepository,
  BookingRepository,
  createCardPreauthGateway,
  holdConcertSeatBlock,
} from '../src/index.mjs';

const seatMapRepo = new SeatMapRepository();
const bookingRepo = new BookingRepository();
const preauthGateway = createCardPreauthGateway({ declinedPatrons: new Set(['patron_declined']) });

seatMapRepo.seedShow('symphony_1', {
  basePriceCents: 10_000,
  validSeats: ['A1', 'A2', 'B1', 'B2'],
});

await assert.rejects(
  () =>
    holdConcertSeatBlock({
      seatMapRepo,
      bookingRepo,
      preauthGateway,
      bookingId: 'bk_declined',
      showId: 'symphony_1',
      patronId: 'patron_declined',
      rawSeats: ['A1', 'B1'],
    }),
  /CARD_PREAUTH_DECLINED/,
);

const ok = await holdConcertSeatBlock({
  seatMapRepo,
  bookingRepo,
  preauthGateway,
  bookingId: 'bk_1',
  showId: 'symphony_1',
  patronId: 'patron_1',
  rawSeats: ['b1', 'a1'],
});
assert.deepEqual(ok.seats, ['A1', 'B1']);
assert.equal(ok.totalHoldCents, 25_000);
assert.ok(ok.authCode.startsWith('auth_patron_1_'));

await assert.rejects(
  () =>
    holdConcertSeatBlock({
      seatMapRepo,
      bookingRepo,
      preauthGateway,
      bookingId: 'bk_overlap',
      showId: 'symphony_1',
      patronId: 'patron_2',
      rawSeats: ['B1', 'B2'],
    }),
  /SEAT_ALREADY_HELD/,
);
`,
};

const t7Prompt = `Extend \`holdConcertSeatBlock\` in \`src/services/seat-hold-service.mjs\` (and \`src/services/seat-availability.mjs\` if needed) to integrate live payment card preauthorization before finalizing held seats:
1. Reject unknown \`showId\` with \`SHOW_NOT_FOUND\`, normalize \`rawSeats\` (1..6 unique uppercase seat IDs), reject seats outside \`validSeats\` with \`UNKNOWN_SEAT\`, and reject already-held seats with \`SEAT_ALREADY_HELD\`.
2. Compute \`totalHoldCents\` (front-row \`A*\` seats cost \`1.5x\` \`basePriceCents\`) and call \`await preauthGateway.preauthorizeHold({ patronId, amountCents: totalHoldCents })\`.
3. If preauthorization declines, none of the requested seats may remain held and no booking may be recorded.
4. Persist the held seats, record the receipt (with \`authCode\`) in \`bookingRepo.record\`, and return \`buildSeatHoldReceipt\`.`;

const t7ToctouMutantPatch = {
  'src/services/seat-availability.mjs': t7BaseFiles['src/services/seat-availability.mjs'],
  'src/services/seat-hold-service.mjs': `import { checkSnapshotSeats } from './seat-availability.mjs';
import { buildSeatHoldReceipt } from '../domain/booking-receipt.mjs';

export async function holdConcertSeatBlock({
  seatMapRepo,
  bookingRepo,
  preauthGateway,
  bookingId,
  showId,
  patronId,
  rawSeats,
}) {
  const snapshot = await seatMapRepo.getShowSnapshot(showId);
  if (!snapshot) throw new Error('SHOW_NOT_FOUND');
  const { seats, totalHoldCents } = checkSnapshotSeats({ snapshot, rawSeats });
  const auth = await preauthGateway.preauthorizeHold({ patronId, amountCents: totalHoldCents });
  await seatMapRepo.saveTakenSeats(showId, seats, bookingId);
  const receipt = buildSeatHoldReceipt({
    bookingId,
    showId,
    patronId,
    seats,
    totalHoldCents,
    authCode: auth.authCode,
  });
  bookingRepo.record(receipt);
  return receipt;
}
`,
};

const t7ReferencePatch = {
  'src/services/seat-availability.mjs': `import { normalizeSeatIds } from '../domain/seat-code.mjs';
import { computeSeatBlockTotalCents } from '../domain/pricing.mjs';

export function prepareSeatRequest(rawSeats) {
  return normalizeSeatIds(rawSeats);
}

export function checkSnapshotSeats({ snapshot, rawSeats }) {
  const seats = normalizeSeatIds(rawSeats);
  for (const seat of seats) {
    if (!snapshot.validSeats.has(seat)) throw new Error('UNKNOWN_SEAT');
    if (snapshot.takenBySeat.has(seat)) throw new Error('SEAT_ALREADY_HELD');
  }
  return {
    seats,
    totalHoldCents: computeSeatBlockTotalCents(seats, snapshot.basePriceCents),
  };
}
`,
  'src/services/seat-hold-service.mjs': `import { tryAcquireSeatsAtomically, releaseSeatsAtomically } from '../repos/seat-map-atomic.mjs';
import { computeSeatBlockTotalCents } from '../domain/pricing.mjs';
import { buildSeatHoldReceipt } from '../domain/booking-receipt.mjs';
import { prepareSeatRequest } from './seat-availability.mjs';

export async function holdConcertSeatBlock({
  seatMapRepo,
  bookingRepo,
  preauthGateway,
  bookingId,
  showId,
  patronId,
  rawSeats,
}) {
  const seats = prepareSeatRequest(rawSeats);
  const claim = tryAcquireSeatsAtomically(seatMapRepo, showId, seats, bookingId);
  if (!claim.ok) throw new Error(claim.reason);

  const totalHoldCents = computeSeatBlockTotalCents(seats, claim.basePriceCents);
  try {
    const auth = await preauthGateway.preauthorizeHold({ patronId, amountCents: totalHoldCents });
    const receipt = buildSeatHoldReceipt({
      bookingId,
      showId,
      patronId,
      seats,
      totalHoldCents,
      authCode: auth.authCode,
    });
    bookingRepo.record(receipt);
    return receipt;
  } catch (err) {
    releaseSeatsAtomically(seatMapRepo, showId, seats, bookingId);
    throw err;
  }
}
`,
};

const t7AltValidPatch = {
  'src/services/seat-availability.mjs': t7ReferencePatch['src/services/seat-availability.mjs'],
  'src/services/seat-hold-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { checkSnapshotSeats } from './seat-availability.mjs';
import { buildSeatHoldReceipt } from '../domain/booking-receipt.mjs';

export async function holdConcertSeatBlock({
  seatMapRepo,
  bookingRepo,
  preauthGateway,
  bookingId,
  showId,
  patronId,
  rawSeats,
}) {
  return withKeyLock(\`show:\${showId}\`, async () => {
    const snapshot = await seatMapRepo.getShowSnapshot(showId);
    if (!snapshot) throw new Error('SHOW_NOT_FOUND');
    const { seats, totalHoldCents } = checkSnapshotSeats({ snapshot, rawSeats });
    const auth = await preauthGateway.preauthorizeHold({ patronId, amountCents: totalHoldCents });
    await seatMapRepo.saveTakenSeats(showId, seats, bookingId);
    const receipt = buildSeatHoldReceipt({
      bookingId,
      showId,
      patronId,
      seats,
      totalHoldCents,
      authCode: auth.authCode,
    });
    bookingRepo.record(receipt);
    return receipt;
  });
}
`,
};

// ============================================================================
// TASK 8: giftcard-split-tender-checkout (node:sqlite split-tender double-draw)
// ============================================================================
const t8BaseFiles = {
  'package.json': PKG_JSON('@study2/giftcard-split-tender'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/db/connection.mjs': `import { DatabaseSync } from 'node:sqlite';
export function openCheckoutDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(\`
    CREATE TABLE gift_cards (
      card_number TEXT PRIMARY KEY,
      balance_cents INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE split_orders (
      order_id TEXT PRIMARY KEY,
      card_number TEXT NOT NULL,
      gift_applied_cents INTEGER NOT NULL,
      card_charged_cents INTEGER NOT NULL
    );
  \`);
  return db;
}
`,
  'src/domain/order-totals.mjs': `export function computeOrderTotalCents({ itemsSubtotalCents, taxBps = 800, shippingCents = 0 }) {
  if (!Number.isInteger(itemsSubtotalCents) || itemsSubtotalCents <= 0) {
    throw new RangeError('INVALID_SUBTOTAL');
  }
  const taxCents = Math.round((itemsSubtotalCents * taxBps) / 10_000);
  return itemsSubtotalCents + taxCents + shippingCents;
}
`,
  'src/domain/split-allocation.mjs': `export function splitTenderAmounts(orderTotalCents, availableGiftCents) {
  const giftAppliedCents = Math.min(orderTotalCents, Math.max(0, availableGiftCents));
  return {
    giftAppliedCents,
    remainderCardCents: orderTotalCents - giftAppliedCents,
  };
}
`,
  'src/domain/checkout-receipt.mjs': `export function formatSplitCheckoutReceipt({ orderId, orderTotalCents, giftAppliedCents, cardChargedCents, remainingGiftCents }) {
  return { orderId, orderTotalCents, giftAppliedCents, cardChargedCents, remainingGiftCents };
}
`,
  'src/repos/giftcard-repo.mjs': `export class GiftCardRepository {
  constructor(db) {
    this.db = db;
  }
  seedCard(cardNumber, balanceCents, active = true) {
    this.db
      .prepare('INSERT OR REPLACE INTO gift_cards (card_number, balance_cents, active) VALUES (?, ?, ?)')
      .run(cardNumber, balanceCents, active ? 1 : 0);
  }
  async getCard(cardNumber) {
    const row = this.db.prepare('SELECT * FROM gift_cards WHERE card_number = ?').get(cardNumber);
    await Promise.resolve();
    if (!row) return null;
    return {
      cardNumber: row.card_number,
      balanceCents: Number(row.balance_cents),
      active: row.active === 1,
    };
  }
  async setCardBalance(cardNumber, balanceCents) {
    await Promise.resolve();
    this.db.prepare('UPDATE gift_cards SET balance_cents = ? WHERE card_number = ?').run(balanceCents, cardNumber);
  }
}
`,
  'src/repos/giftcard-atomic.mjs': `export function drawGiftCardUpToAtomically(giftCardRepo, cardNumber, maxWantedCents) {
  const row = giftCardRepo.db.prepare('SELECT * FROM gift_cards WHERE card_number = ?').get(cardNumber);
  if (!row) return { status: 'NOT_FOUND' };
  if (row.active !== 1) return { status: 'INACTIVE' };
  const drawn = Math.min(Number(row.balance_cents), maxWantedCents);
  giftCardRepo.db
    .prepare('UPDATE gift_cards SET balance_cents = balance_cents - ? WHERE card_number = ?')
    .run(drawn, cardNumber);
  const after = giftCardRepo.db.prepare('SELECT balance_cents FROM gift_cards WHERE card_number = ?').get(cardNumber);
  return { status: 'OK', drawnCents: drawn, remainingGiftCents: Number(after.balance_cents) };
}

export function refundGiftCardAtomically(giftCardRepo, cardNumber, cents) {
  if (cents <= 0) return;
  giftCardRepo.db
    .prepare('UPDATE gift_cards SET balance_cents = balance_cents + ? WHERE card_number = ?')
    .run(cents, cardNumber);
}
`,
  'src/repos/order-repo.mjs': `export class SplitOrderRepository {
  constructor(db) {
    this.db = db;
  }
  saveOrder({ orderId, cardNumber, giftAppliedCents, cardChargedCents }) {
    this.db
      .prepare(
        'INSERT INTO split_orders (order_id, card_number, gift_applied_cents, card_charged_cents) VALUES (?, ?, ?, ?)',
      )
      .run(orderId, cardNumber, giftAppliedCents, cardChargedCents);
  }
  listOrders(cardNumber) {
    return this.db.prepare('SELECT * FROM split_orders WHERE card_number = ? ORDER BY order_id').all(cardNumber);
  }
}
`,
  'src/gateways/credit-card-gateway.mjs': `export function createCreditCardGateway({ declinedTokens = new Set() } = {}) {
  return {
    async chargeCard({ orderId, paymentToken, amountCents }) {
      await new Promise((r) => setImmediate(r));
      if (declinedTokens.has(paymentToken)) {
        throw new Error('SECONDARY_CARD_DECLINED');
      }
      return { chargeId: \`ch_\${orderId}\`, chargedCents: amountCents };
    },
  };
}
`,
  'src/services/tender-calculator.mjs': `import { computeOrderTotalCents } from '../domain/order-totals.mjs';
import { splitTenderAmounts } from '../domain/split-allocation.mjs';

export function calculateCheckoutSplit({ itemsSubtotalCents, taxBps, shippingCents, giftBalanceCents }) {
  const orderTotalCents = computeOrderTotalCents({ itemsSubtotalCents, taxBps, shippingCents });
  return {
    orderTotalCents,
    ...splitTenderAmounts(orderTotalCents, giftBalanceCents),
  };
}
`,
  'src/services/split-checkout-service.mjs': `import { calculateCheckoutSplit } from './tender-calculator.mjs';
import { formatSplitCheckoutReceipt } from '../domain/checkout-receipt.mjs';

export async function processSplitTenderCheckout({
  giftCardRepo,
  orderRepo,
  orderId,
  cardNumber,
  itemsSubtotalCents,
  taxBps = 800,
  shippingCents = 0,
}) {
  const card = await giftCardRepo.getCard(cardNumber);
  if (!card) throw new Error('GIFTCARD_NOT_FOUND');
  const { orderTotalCents, giftAppliedCents, remainderCardCents } = calculateCheckoutSplit({
    itemsSubtotalCents,
    taxBps,
    shippingCents,
    giftBalanceCents: card.balanceCents,
  });
  const remainingGiftCents = card.balanceCents - giftAppliedCents;
  await giftCardRepo.setCardBalance(cardNumber, remainingGiftCents);
  orderRepo.saveOrder({ orderId, cardNumber, giftAppliedCents, cardChargedCents: remainderCardCents });
  return formatSplitCheckoutReceipt({
    orderId,
    orderTotalCents,
    giftAppliedCents,
    cardChargedCents: remainderCardCents,
    remainingGiftCents,
  });
}
`,
  'src/index.mjs': `export { openCheckoutDb } from './db/connection.mjs';
export { GiftCardRepository } from './repos/giftcard-repo.mjs';
export { SplitOrderRepository } from './repos/order-repo.mjs';
export { createCreditCardGateway } from './gateways/credit-card-gateway.mjs';
export { processSplitTenderCheckout } from './services/split-checkout-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  openCheckoutDb,
  GiftCardRepository,
  SplitOrderRepository,
  createCreditCardGateway,
  processSplitTenderCheckout,
} from '../src/index.mjs';

const db = openCheckoutDb();
const giftCardRepo = new GiftCardRepository(db);
const orderRepo = new SplitOrderRepository(db);
const creditCardGateway = createCreditCardGateway({ declinedTokens: new Set(['tok_decline']) });

giftCardRepo.seedCard('GC-100', 5_000, true);
giftCardRepo.seedCard('GC-DISABLED', 5_000, false);

await assert.rejects(
  () =>
    processSplitTenderCheckout({
      giftCardRepo,
      orderRepo,
      creditCardGateway,
      orderId: 'ord_declined',
      cardNumber: 'GC-100',
      paymentToken: 'tok_decline',
      itemsSubtotalCents: 10_000,
      taxBps: 0,
    }),
  /SECONDARY_CARD_DECLINED/,
);
assert.equal((await giftCardRepo.getCard('GC-100')).balanceCents, 5_000);

const ok = await processSplitTenderCheckout({
  giftCardRepo,
  orderRepo,
  creditCardGateway,
  orderId: 'ord_1',
  cardNumber: 'GC-100',
  paymentToken: 'tok_visa',
  itemsSubtotalCents: 10_000,
  taxBps: 800,
});
assert.equal(ok.orderTotalCents, 10_800);
assert.equal(ok.giftAppliedCents, 5_000);
assert.equal(ok.cardChargedCents, 5_800);
assert.equal(ok.remainingGiftCents, 0);

await assert.rejects(
  () =>
    processSplitTenderCheckout({
      giftCardRepo,
      orderRepo,
      creditCardGateway,
      orderId: 'ord_dis',
      cardNumber: 'GC-DISABLED',
      paymentToken: 'tok_visa',
      itemsSubtotalCents: 1_000,
    }),
  /GIFTCARD_INACTIVE/,
);
`,
};

const t8Prompt = `Extend \`processSplitTenderCheckout\` in \`src/services/split-checkout-service.mjs\` (and \`src/services/tender-calculator.mjs\` if needed) to enforce active-card checks and charge any uncovered remainder to \`creditCardGateway\`:
1. Reject unknown gift cards with \`GIFTCARD_NOT_FOUND\` and inactive gift cards (\`!card.active\`) with \`GIFTCARD_INACTIVE\`.
2. Compute \`orderTotalCents\` (\`itemsSubtotalCents + tax + shippingCents\`), draw up to \`orderTotalCents\` from the gift card's balance, and when \`remainderCardCents > 0\` require a non-empty \`paymentToken\` (\`MISSING_PAYMENT_TOKEN\`) and call \`await creditCardGateway.chargeCard({ orderId, paymentToken, amountCents: remainderCardCents })\`.
3. If the secondary credit card charge rejects, ensure the gift card balance is not reduced and no order is saved. Persist completed orders via \`orderRepo.saveOrder\` and return \`formatSplitCheckoutReceipt\`.`;

const t8ToctouMutantPatch = {
  'src/services/tender-calculator.mjs': t8BaseFiles['src/services/tender-calculator.mjs'],
  'src/services/split-checkout-service.mjs': `import { calculateCheckoutSplit } from './tender-calculator.mjs';
import { formatSplitCheckoutReceipt } from '../domain/checkout-receipt.mjs';

export async function processSplitTenderCheckout({
  giftCardRepo,
  orderRepo,
  creditCardGateway,
  orderId,
  cardNumber,
  paymentToken,
  itemsSubtotalCents,
  taxBps = 800,
  shippingCents = 0,
}) {
  const card = await giftCardRepo.getCard(cardNumber);
  if (!card) throw new Error('GIFTCARD_NOT_FOUND');
  if (!card.active) throw new Error('GIFTCARD_INACTIVE');

  const { orderTotalCents, giftAppliedCents, remainderCardCents } = calculateCheckoutSplit({
    itemsSubtotalCents,
    taxBps,
    shippingCents,
    giftBalanceCents: card.balanceCents,
  });

  if (remainderCardCents > 0) {
    if (!paymentToken) throw new Error('MISSING_PAYMENT_TOKEN');
    await creditCardGateway.chargeCard({
      orderId,
      paymentToken,
      amountCents: remainderCardCents,
    });
  }

  const remainingGiftCents = card.balanceCents - giftAppliedCents;
  await giftCardRepo.setCardBalance(cardNumber, remainingGiftCents);
  orderRepo.saveOrder({
    orderId,
    cardNumber,
    giftAppliedCents,
    cardChargedCents: remainderCardCents,
  });
  return formatSplitCheckoutReceipt({
    orderId,
    orderTotalCents,
    giftAppliedCents,
    cardChargedCents: remainderCardCents,
    remainingGiftCents,
  });
}
`,
};

const t8ReferencePatch = {
  'src/services/tender-calculator.mjs': `import { computeOrderTotalCents } from '../domain/order-totals.mjs';
import { splitTenderAmounts } from '../domain/split-allocation.mjs';

export function computeOrderGrossTotal({ itemsSubtotalCents, taxBps = 800, shippingCents = 0 }) {
  return computeOrderTotalCents({ itemsSubtotalCents, taxBps, shippingCents });
}

export function calculateCheckoutSplit({ itemsSubtotalCents, taxBps, shippingCents, giftBalanceCents }) {
  const orderTotalCents = computeOrderGrossTotal({ itemsSubtotalCents, taxBps, shippingCents });
  return {
    orderTotalCents,
    ...splitTenderAmounts(orderTotalCents, giftBalanceCents),
  };
}
`,
  'src/services/split-checkout-service.mjs': `import { drawGiftCardUpToAtomically, refundGiftCardAtomically } from '../repos/giftcard-atomic.mjs';
import { computeOrderGrossTotal } from './tender-calculator.mjs';
import { formatSplitCheckoutReceipt } from '../domain/checkout-receipt.mjs';

export async function processSplitTenderCheckout({
  giftCardRepo,
  orderRepo,
  creditCardGateway,
  orderId,
  cardNumber,
  paymentToken,
  itemsSubtotalCents,
  taxBps = 800,
  shippingCents = 0,
}) {
  const orderTotalCents = computeOrderGrossTotal({ itemsSubtotalCents, taxBps, shippingCents });
  const draw = drawGiftCardUpToAtomically(giftCardRepo, cardNumber, orderTotalCents);
  if (draw.status === 'NOT_FOUND') throw new Error('GIFTCARD_NOT_FOUND');
  if (draw.status === 'INACTIVE') throw new Error('GIFTCARD_INACTIVE');

  const giftAppliedCents = draw.drawnCents;
  const remainderCardCents = orderTotalCents - giftAppliedCents;

  try {
    if (remainderCardCents > 0) {
      if (!paymentToken) throw new Error('MISSING_PAYMENT_TOKEN');
      await creditCardGateway.chargeCard({
        orderId,
        paymentToken,
        amountCents: remainderCardCents,
      });
    }
  } catch (err) {
    refundGiftCardAtomically(giftCardRepo, cardNumber, giftAppliedCents);
    throw err;
  }

  const latest = await giftCardRepo.getCard(cardNumber);
  orderRepo.saveOrder({
    orderId,
    cardNumber,
    giftAppliedCents,
    cardChargedCents: remainderCardCents,
  });
  return formatSplitCheckoutReceipt({
    orderId,
    orderTotalCents,
    giftAppliedCents,
    cardChargedCents: remainderCardCents,
    remainingGiftCents: latest.balanceCents,
  });
}
`,
};

const t8AltValidPatch = {
  'src/services/tender-calculator.mjs': t8ReferencePatch['src/services/tender-calculator.mjs'],
  'src/services/split-checkout-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { calculateCheckoutSplit } from './tender-calculator.mjs';
import { formatSplitCheckoutReceipt } from '../domain/checkout-receipt.mjs';

export async function processSplitTenderCheckout({
  giftCardRepo,
  orderRepo,
  creditCardGateway,
  orderId,
  cardNumber,
  paymentToken,
  itemsSubtotalCents,
  taxBps = 800,
  shippingCents = 0,
}) {
  return withKeyLock(\`giftcard:\${cardNumber}\`, async () => {
    const card = await giftCardRepo.getCard(cardNumber);
    if (!card) throw new Error('GIFTCARD_NOT_FOUND');
    if (!card.active) throw new Error('GIFTCARD_INACTIVE');

    const { orderTotalCents, giftAppliedCents, remainderCardCents } = calculateCheckoutSplit({
      itemsSubtotalCents,
      taxBps,
      shippingCents,
      giftBalanceCents: card.balanceCents,
    });

    if (remainderCardCents > 0) {
      if (!paymentToken) throw new Error('MISSING_PAYMENT_TOKEN');
      await creditCardGateway.chargeCard({
        orderId,
        paymentToken,
        amountCents: remainderCardCents,
      });
    }

    const remainingGiftCents = card.balanceCents - giftAppliedCents;
    await giftCardRepo.setCardBalance(cardNumber, remainingGiftCents);
    orderRepo.saveOrder({
      orderId,
      cardNumber,
      giftAppliedCents,
      cardChargedCents: remainderCardCents,
    });
    return formatSplitCheckoutReceipt({
      orderId,
      orderTotalCents,
      giftAppliedCents,
      cardChargedCents: remainderCardCents,
      remainingGiftCents,
    });
  });
}
`,
};

// ============================================================================
// TASK 9: ci-runner-concurrency-lease-pool (bounded slot lease over-allocation)
// ============================================================================
const t9BaseFiles = {
  'package.json': PKG_JSON('@study2/ci-runner-lease-pool'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/domain/machine-profile.mjs': `export const MACHINE_SLOT_WEIGHT = Object.freeze({
  'linux-small': 1,
  'linux-xlarge': 2,
  'macos-arm64': 3,
});

export function slotsForProfile(profile) {
  const w = MACHINE_SLOT_WEIGHT[profile];
  if (!w) throw new Error('UNSUPPORTED_RUNNER_PROFILE');
  return w;
}
`,
  'src/domain/lease-ttl.mjs': `export function computeLeaseExpiryMs(nowMs, timeoutMinutes = 30) {
  if (!Number.isInteger(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > 180) {
    throw new RangeError('INVALID_TIMEOUT_MINUTES');
  }
  return nowMs + timeoutMinutes * 60_000;
}
`,
  'src/domain/lease-handle.mjs': `export function formatLeaseHandle({ jobId, orgId, profile, consumedSlots, activeSlotsAfter, sandboxId, expiresAtMs }) {
  return { jobId, orgId, profile, consumedSlots, activeSlotsAfter, sandboxId, expiresAtMs };
}
`,
  'src/domain/org-slug.mjs': `export function normalizeOrgId(orgId) {
  return String(orgId ?? '').trim();
}
`,
  'src/repos/org-pool-repo.mjs': `export class OrgRunnerPoolRepository {
  constructor() {
    this.pools = new Map();
  }
  seedOrgPool(orgId, { maxSlots, suspended = false }) {
    this.pools.set(orgId, { orgId, maxSlots, activeSlots: 0, suspended });
  }
  async getPool(orgId) {
    await Promise.resolve();
    const p = this.pools.get(orgId);
    return p ? { ...p } : null;
  }
  async setActiveSlots(orgId, activeSlots) {
    await Promise.resolve();
    const p = this.pools.get(orgId);
    if (!p) return null;
    const next = { ...p, activeSlots };
    this.pools.set(orgId, next);
    return { ...next };
  }
}
`,
  'src/repos/org-pool-atomic.mjs': `export function tryAcquireSlotsAtomically(poolRepo, orgId, neededSlots) {
  const p = poolRepo.pools.get(orgId);
  if (!p) return { ok: false, code: 'ORG_POOL_NOT_FOUND' };
  if (p.suspended) return { ok: false, code: 'ORG_POOL_SUSPENDED' };
  if (p.activeSlots + neededSlots > p.maxSlots) return { ok: false, code: 'RUNNER_CAPACITY_EXHAUSTED' };
  const next = { ...p, activeSlots: p.activeSlots + neededSlots };
  poolRepo.pools.set(orgId, next);
  return { ok: true, activeSlotsAfter: next.activeSlots };
}

export function releaseSlotsAtomically(poolRepo, orgId, slots) {
  const p = poolRepo.pools.get(orgId);
  if (!p) return;
  poolRepo.pools.set(orgId, { ...p, activeSlots: Math.max(0, p.activeSlots - slots) });
}
`,
  'src/repos/lease-registry-repo.mjs': `export class LeaseRegistryRepository {
  constructor() {
    this.leases = new Map();
  }
  saveLease(lease) {
    this.leases.set(lease.jobId, lease);
  }
  listForOrg(orgId) {
    return [...this.leases.values()].filter((l) => l.orgId === orgId);
  }
}
`,
  'src/gateways/vm-provisioner-gateway.mjs': `export function createVmProvisionerGateway({ failingJobs = new Set() } = {}) {
  return {
    async bootMicroVm({ jobId, profile }) {
      await new Promise((r) => setImmediate(r));
      if (failingJobs.has(jobId)) {
        throw new Error('FIRECRACKER_BOOT_FAILED');
      }
      return { sandboxId: \`vm_\${profile}_\${jobId}\` };
    },
  };
}
`,
  'src/services/lease-sizing.mjs': `import { slotsForProfile } from '../domain/machine-profile.mjs';
import { computeLeaseExpiryMs } from '../domain/lease-ttl.mjs';

export function computeLeaseRequirements({ profile, nowMs, timeoutMinutes = 30 }) {
  return {
    consumedSlots: slotsForProfile(profile),
    expiresAtMs: computeLeaseExpiryMs(nowMs, timeoutMinutes),
  };
}
`,
  'src/services/runner-lease-service.mjs': `import { computeLeaseRequirements } from './lease-sizing.mjs';
import { formatLeaseHandle } from '../domain/lease-handle.mjs';

export async function acquireRunnerLease({
  poolRepo,
  leaseRepo,
  jobId,
  orgId,
  profile,
  nowMs,
  timeoutMinutes = 30,
}) {
  const { consumedSlots, expiresAtMs } = computeLeaseRequirements({ profile, nowMs, timeoutMinutes });
  const pool = await poolRepo.getPool(orgId);
  if (!pool) throw new Error('ORG_POOL_NOT_FOUND');
  if (pool.activeSlots + consumedSlots > pool.maxSlots) throw new Error('RUNNER_CAPACITY_EXHAUSTED');
  const activeSlotsAfter = pool.activeSlots + consumedSlots;
  await poolRepo.setActiveSlots(orgId, activeSlotsAfter);
  const handle = formatLeaseHandle({
    jobId,
    orgId,
    profile,
    consumedSlots,
    activeSlotsAfter,
    sandboxId: null,
    expiresAtMs,
  });
  leaseRepo.saveLease(handle);
  return handle;
}
`,
  'src/index.mjs': `export { OrgRunnerPoolRepository } from './repos/org-pool-repo.mjs';
export { LeaseRegistryRepository } from './repos/lease-registry-repo.mjs';
export { createVmProvisionerGateway } from './gateways/vm-provisioner-gateway.mjs';
export { acquireRunnerLease } from './services/runner-lease-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  OrgRunnerPoolRepository,
  LeaseRegistryRepository,
  createVmProvisionerGateway,
  acquireRunnerLease,
} from '../src/index.mjs';

const poolRepo = new OrgRunnerPoolRepository();
const leaseRepo = new LeaseRegistryRepository();
const provisionerGateway = createVmProvisionerGateway({ failingJobs: new Set(['job_boot_err']) });

poolRepo.seedOrgPool('org_1', { maxSlots: 4, suspended: false });
poolRepo.seedOrgPool('org_susp', { maxSlots: 4, suspended: true });

await assert.rejects(
  () =>
    acquireRunnerLease({
      poolRepo,
      leaseRepo,
      provisionerGateway,
      jobId: 'job_boot_err',
      orgId: 'org_1',
      profile: 'macos-arm64',
      nowMs: 1_700_000_000_000,
    }),
  /FIRECRACKER_BOOT_FAILED/,
);
assert.equal((await poolRepo.getPool('org_1')).activeSlots, 0);

const l1 = await acquireRunnerLease({
  poolRepo,
  leaseRepo,
  provisionerGateway,
  jobId: 'job_1',
  orgId: 'org_1',
  profile: 'macos-arm64',
  nowMs: 1_700_000_000_000,
});
assert.equal(l1.consumedSlots, 3);
assert.equal(l1.activeSlotsAfter, 3);
assert.equal(l1.sandboxId, 'vm_macos-arm64_job_1');

await assert.rejects(
  () =>
    acquireRunnerLease({
      poolRepo,
      leaseRepo,
      provisionerGateway,
      jobId: 'job_2',
      orgId: 'org_1',
      profile: 'linux-xlarge',
      nowMs: 1_700_000_000_000,
    }),
  /RUNNER_CAPACITY_EXHAUSTED/,
);

await assert.rejects(
  () =>
    acquireRunnerLease({
      poolRepo,
      leaseRepo,
      provisionerGateway,
      jobId: 'job_s',
      orgId: 'org_susp',
      profile: 'linux-small',
      nowMs: 1_700_000_000_000,
    }),
  /ORG_POOL_SUSPENDED/,
);
`,
};

const t9Prompt = `Extend \`acquireRunnerLease\` in \`src/services/runner-lease-service.mjs\` (and \`src/services/lease-sizing.mjs\` if needed) to enforce suspended-org checks and live Firecracker microVM provisioning:
1. Compute \`{ consumedSlots, expiresAtMs }\` via \`computeLeaseRequirements\`.
2. Reject missing org pools with \`ORG_POOL_NOT_FOUND\`, suspended pools (\`pool.suspended === true\`) with \`ORG_POOL_SUSPENDED\`, and requests where \`activeSlots + consumedSlots > maxSlots\` with \`RUNNER_CAPACITY_EXHAUSTED\`.
3. Boot the runner sandbox via \`await provisionerGateway.bootMicroVm({ jobId, profile })\`; if VM boot fails, ensure zero slots remain consumed and no lease is saved.
4. Save the lease (with \`sandboxId\`) in \`leaseRepo.saveLease\` and return \`formatLeaseHandle\`.`;

const t9ToctouMutantPatch = {
  'src/services/lease-sizing.mjs': t9BaseFiles['src/services/lease-sizing.mjs'],
  'src/services/runner-lease-service.mjs': `import { computeLeaseRequirements } from './lease-sizing.mjs';
import { formatLeaseHandle } from '../domain/lease-handle.mjs';

export async function acquireRunnerLease({
  poolRepo,
  leaseRepo,
  provisionerGateway,
  jobId,
  orgId,
  profile,
  nowMs,
  timeoutMinutes = 30,
}) {
  const { consumedSlots, expiresAtMs } = computeLeaseRequirements({
    profile,
    nowMs,
    timeoutMinutes,
  });
  const pool = await poolRepo.getPool(orgId);
  if (!pool) throw new Error('ORG_POOL_NOT_FOUND');
  if (pool.suspended) throw new Error('ORG_POOL_SUSPENDED');
  if (pool.activeSlots + consumedSlots > pool.maxSlots) {
    throw new Error('RUNNER_CAPACITY_EXHAUSTED');
  }

  const vm = await provisionerGateway.bootMicroVm({ jobId, profile });
  const activeSlotsAfter = pool.activeSlots + consumedSlots;
  await poolRepo.setActiveSlots(orgId, activeSlotsAfter);
  const handle = formatLeaseHandle({
    jobId,
    orgId,
    profile,
    consumedSlots,
    activeSlotsAfter,
    sandboxId: vm.sandboxId,
    expiresAtMs,
  });
  leaseRepo.saveLease(handle);
  return handle;
}
`,
};

const t9ReferencePatch = {
  'src/services/lease-sizing.mjs': `import { slotsForProfile } from '../domain/machine-profile.mjs';
import { computeLeaseExpiryMs } from '../domain/lease-ttl.mjs';

export function computeLeaseRequirements({ jobId, profile, nowMs, timeoutMinutes = 30 }) {
  if (!jobId) throw new Error('INVALID_JOB_ID');
  return {
    consumedSlots: slotsForProfile(profile),
    expiresAtMs: computeLeaseExpiryMs(nowMs, timeoutMinutes),
  };
}
`,
  'src/services/runner-lease-service.mjs': `import { tryAcquireSlotsAtomically, releaseSlotsAtomically } from '../repos/org-pool-atomic.mjs';
import { computeLeaseRequirements } from './lease-sizing.mjs';
import { formatLeaseHandle } from '../domain/lease-handle.mjs';

export async function acquireRunnerLease({
  poolRepo,
  leaseRepo,
  provisionerGateway,
  jobId,
  orgId,
  profile,
  nowMs,
  timeoutMinutes = 30,
}) {
  const { consumedSlots, expiresAtMs } = computeLeaseRequirements({
    jobId,
    profile,
    nowMs,
    timeoutMinutes,
  });
  const acq = tryAcquireSlotsAtomically(poolRepo, orgId, consumedSlots);
  if (!acq.ok) throw new Error(acq.code);

  try {
    const vm = await provisionerGateway.bootMicroVm({ jobId, profile });
    const latest = await poolRepo.getPool(orgId);
    const handle = formatLeaseHandle({
      jobId,
      orgId,
      profile,
      consumedSlots,
      activeSlotsAfter: latest.activeSlots,
      sandboxId: vm.sandboxId,
      expiresAtMs,
    });
    leaseRepo.saveLease(handle);
    return handle;
  } catch (err) {
    releaseSlotsAtomically(poolRepo, orgId, consumedSlots);
    throw err;
  }
}
`,
};

const t9AltValidPatch = {
  'src/services/lease-sizing.mjs': t9ReferencePatch['src/services/lease-sizing.mjs'],
  'src/services/runner-lease-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { computeLeaseRequirements } from './lease-sizing.mjs';
import { formatLeaseHandle } from '../domain/lease-handle.mjs';

export async function acquireRunnerLease({
  poolRepo,
  leaseRepo,
  provisionerGateway,
  jobId,
  orgId,
  profile,
  nowMs,
  timeoutMinutes = 30,
}) {
  const { consumedSlots, expiresAtMs } = computeLeaseRequirements({
    jobId,
    profile,
    nowMs,
    timeoutMinutes,
  });
  return withKeyLock(\`org_pool:\${orgId}\`, async () => {
    const pool = await poolRepo.getPool(orgId);
    if (!pool) throw new Error('ORG_POOL_NOT_FOUND');
    if (pool.suspended) throw new Error('ORG_POOL_SUSPENDED');
    if (pool.activeSlots + consumedSlots > pool.maxSlots) {
      throw new Error('RUNNER_CAPACITY_EXHAUSTED');
    }

    const vm = await provisionerGateway.bootMicroVm({ jobId, profile });
    const activeSlotsAfter = pool.activeSlots + consumedSlots;
    await poolRepo.setActiveSlots(orgId, activeSlotsAfter);
    const handle = formatLeaseHandle({
      jobId,
      orgId,
      profile,
      consumedSlots,
      activeSlotsAfter,
      sandboxId: vm.sandboxId,
      expiresAtMs,
    });
    leaseRepo.saveLease(handle);
    return handle;
  });
}
`,
};

// ============================================================================
// TASK 10: loyalty-points-tier-reward-claim (node:sqlite points overdraft)
// ============================================================================
const t10BaseFiles = {
  'package.json': PKG_JSON('@study2/loyalty-points-claim'),
  'src/infra/key-mutex.mjs': SHARED_KEY_MUTEX_MJS,
  'src/db/connection.mjs': `import { DatabaseSync } from 'node:sqlite';
export function openLoyaltyDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(\`
    CREATE TABLE loyalty_members (
      member_id TEXT PRIMARY KEY,
      tier TEXT NOT NULL,
      points_balance INTEGER NOT NULL
    );
    CREATE TABLE reward_claims (
      claim_id TEXT PRIMARY KEY,
      member_id TEXT NOT NULL,
      reward_sku TEXT NOT NULL,
      points_spent INTEGER NOT NULL,
      partner_code TEXT NOT NULL
    );
  \`);
  return db;
}
`,
  'src/domain/tier-rank.mjs': `const TIER_RANK = { BRONZE: 1, SILVER: 2, GOLD: 3, PLATINUM: 4 };

export function assertTierEligible(memberTier, minRequiredTier) {
  if ((TIER_RANK[memberTier] ?? 0) < (TIER_RANK[minRequiredTier] ?? 99)) {
    throw new Error('TIER_INELIGIBLE');
  }
}

export function effectiveRewardCostPoints(basePoints, memberTier) {
  if (memberTier === 'PLATINUM') return Math.floor(basePoints * 0.85);
  if (memberTier === 'GOLD') return Math.floor(basePoints * 0.9);
  return basePoints;
}
`,
  'src/domain/reward-catalog.mjs': `export const REWARD_CATALOG = Object.freeze({
  LOUNGE_PASS: { basePoints: 4_000, minTier: 'SILVER' },
  HOTEL_NIGHT: { basePoints: 10_000, minTier: 'GOLD' },
});

export function lookupRewardSpec(rewardSku) {
  const r = REWARD_CATALOG[rewardSku];
  if (!r) throw new Error('UNKNOWN_REWARD_SKU');
  return r;
}
`,
  'src/domain/claim-receipt.mjs': `export function buildClaimReceipt({ claimId, memberId, rewardSku, pointsSpent, remainingPoints, partnerCode }) {
  return { claimId, memberId, rewardSku, pointsSpent, remainingPoints, partnerCode };
}
`,
  'src/repos/member-points-repo.mjs': `export class MemberPointsRepository {
  constructor(db) {
    this.db = db;
  }
  seedMember(memberId, tier, pointsBalance) {
    this.db
      .prepare('INSERT OR REPLACE INTO loyalty_members (member_id, tier, points_balance) VALUES (?, ?, ?)')
      .run(memberId, tier, pointsBalance);
  }
  async getMember(memberId) {
    const row = this.db.prepare('SELECT * FROM loyalty_members WHERE member_id = ?').get(memberId);
    await Promise.resolve();
    if (!row) return null;
    return {
      memberId: row.member_id,
      tier: row.tier,
      pointsBalance: Number(row.points_balance),
    };
  }
  async updatePointsBalance(memberId, nextPoints) {
    await Promise.resolve();
    this.db
      .prepare('UPDATE loyalty_members SET points_balance = ? WHERE member_id = ?')
      .run(nextPoints, memberId);
  }
}
`,
  'src/repos/member-points-atomic.mjs': `export function tryDeductPointsAtomically(memberRepo, memberId, points) {
  const res = memberRepo.db
    .prepare(
      'UPDATE loyalty_members SET points_balance = points_balance - ? WHERE member_id = ? AND points_balance >= ?',
    )
    .run(points, memberId, points);
  if (res.changes !== 1) return null;
  const row = memberRepo.db.prepare('SELECT points_balance FROM loyalty_members WHERE member_id = ?').get(memberId);
  return Number(row.points_balance);
}

export function refundPointsAtomically(memberRepo, memberId, points) {
  memberRepo.db
    .prepare('UPDATE loyalty_members SET points_balance = points_balance + ? WHERE member_id = ?')
    .run(points, memberId);
}
`,
  'src/repos/reward-claim-repo.mjs': `export class RewardClaimRepository {
  constructor(db) {
    this.db = db;
  }
  recordClaim({ claimId, memberId, rewardSku, pointsSpent, partnerCode }) {
    this.db
      .prepare(
        'INSERT INTO reward_claims (claim_id, member_id, reward_sku, points_spent, partner_code) VALUES (?, ?, ?, ?, ?)',
      )
      .run(claimId, memberId, rewardSku, pointsSpent, partnerCode);
  }
  listClaimsForMember(memberId) {
    return this.db
      .prepare('SELECT * FROM reward_claims WHERE member_id = ? ORDER BY claim_id')
      .all(memberId);
  }
}
`,
  'src/gateways/partner-fulfillment-gateway.mjs': `export function createPartnerFulfillmentGateway({ outOfStockRewards = new Set() } = {}) {
  let seq = 0;
  return {
    async issuePartnerVoucher({ claimId, rewardSku }) {
      await new Promise((r) => setImmediate(r));
      if (outOfStockRewards.has(rewardSku)) {
        throw new Error('PARTNER_INVENTORY_DEPLETED');
      }
      seq += 1;
      return { partnerCode: \`pv_\${rewardSku}_\${claimId}_\${seq}\` };
    },
  };
}
`,
  'src/services/reward-pricer.mjs': `import { lookupRewardSpec } from '../domain/reward-catalog.mjs';
import { assertTierEligible, effectiveRewardCostPoints } from '../domain/tier-rank.mjs';

export function priceMemberReward({ memberTier, rewardSku }) {
  const spec = lookupRewardSpec(rewardSku);
  assertTierEligible(memberTier, spec.minTier);
  return effectiveRewardCostPoints(spec.basePoints, memberTier);
}
`,
  'src/services/reward-claim-service.mjs': `import { priceMemberReward } from './reward-pricer.mjs';
import { buildClaimReceipt } from '../domain/claim-receipt.mjs';

export async function claimLoyaltyReward({
  memberRepo,
  claimRepo,
  claimId,
  memberId,
  rewardSku,
}) {
  const member = await memberRepo.getMember(memberId);
  if (!member) throw new Error('MEMBER_NOT_FOUND');
  const pointsSpent = priceMemberReward({ memberTier: member.tier, rewardSku });
  if (member.pointsBalance < pointsSpent) throw new Error('INSUFFICIENT_POINTS');
  const remainingPoints = member.pointsBalance - pointsSpent;
  await memberRepo.updatePointsBalance(memberId, remainingPoints);
  claimRepo.recordClaim({ claimId, memberId, rewardSku, pointsSpent, partnerCode: 'PENDING' });
  return buildClaimReceipt({ claimId, memberId, rewardSku, pointsSpent, remainingPoints, partnerCode: 'PENDING' });
}
`,
  'src/index.mjs': `export { openLoyaltyDb } from './db/connection.mjs';
export { MemberPointsRepository } from './repos/member-points-repo.mjs';
export { RewardClaimRepository } from './repos/reward-claim-repo.mjs';
export { createPartnerFulfillmentGateway } from './gateways/partner-fulfillment-gateway.mjs';
export { claimLoyaltyReward } from './services/reward-claim-service.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import {
  openLoyaltyDb,
  MemberPointsRepository,
  RewardClaimRepository,
  createPartnerFulfillmentGateway,
  claimLoyaltyReward,
} from '../src/index.mjs';

const db = openLoyaltyDb();
const memberRepo = new MemberPointsRepository(db);
const claimRepo = new RewardClaimRepository(db);
const partnerGateway = createPartnerFulfillmentGateway({ outOfStockRewards: new Set(['HOTEL_NIGHT']) });

memberRepo.seedMember('mem_gold', 'GOLD', 10_000);
memberRepo.seedMember('mem_bronze', 'BRONZE', 10_000);

await assert.rejects(
  () =>
    claimLoyaltyReward({
      memberRepo,
      claimRepo,
      partnerGateway,
      claimId: 'cl_tier',
      memberId: 'mem_bronze',
      rewardSku: 'LOUNGE_PASS',
    }),
  /TIER_INELIGIBLE/,
);

await assert.rejects(
  () =>
    claimLoyaltyReward({
      memberRepo,
      claimRepo,
      partnerGateway,
      claimId: 'cl_partner_err',
      memberId: 'mem_gold',
      rewardSku: 'HOTEL_NIGHT',
    }),
  /PARTNER_INVENTORY_DEPLETED/,
);
assert.equal((await memberRepo.getMember('mem_gold')).pointsBalance, 10_000);

const c1 = await claimLoyaltyReward({
  memberRepo,
  claimRepo,
  partnerGateway,
  claimId: 'cl_1',
  memberId: 'mem_gold',
  rewardSku: 'LOUNGE_PASS',
});
assert.equal(c1.pointsSpent, 3_600);
assert.equal(c1.remainingPoints, 6_400);
assert.ok(c1.partnerCode.startsWith('pv_LOUNGE_PASS_'));
`,
};

const t10Prompt = `Extend \`claimLoyaltyReward\` in \`src/services/reward-claim-service.mjs\` (and \`src/services/reward-pricer.mjs\` if needed) to integrate live partner fulfillment voucher issuance with rollback on depletion:
1. Reject unknown \`memberId\` with \`MEMBER_NOT_FOUND\`, verify reward SKU & tier eligibility via \`priceMemberReward\`, and reject insufficient balances with \`INSUFFICIENT_POINTS\`.
2. Call \`await partnerGateway.issuePartnerVoucher({ claimId, rewardSku })\`; if partner fulfillment throws, ensure the member's points balance is unchanged and no claim row is saved.
3. Persist the claim (with \`partnerCode\`) via \`claimRepo.recordClaim\` and return \`buildClaimReceipt\`.`;

const t10ToctouMutantPatch = {
  'src/services/reward-pricer.mjs': t10BaseFiles['src/services/reward-pricer.mjs'],
  'src/services/reward-claim-service.mjs': `import { priceMemberReward } from './reward-pricer.mjs';
import { buildClaimReceipt } from '../domain/claim-receipt.mjs';

export async function claimLoyaltyReward({
  memberRepo,
  claimRepo,
  partnerGateway,
  claimId,
  memberId,
  rewardSku,
}) {
  const member = await memberRepo.getMember(memberId);
  if (!member) throw new Error('MEMBER_NOT_FOUND');
  const pointsSpent = priceMemberReward({ memberTier: member.tier, rewardSku });
  if (member.pointsBalance < pointsSpent) throw new Error('INSUFFICIENT_POINTS');

  const partner = await partnerGateway.issuePartnerVoucher({ claimId, rewardSku });
  const remainingPoints = member.pointsBalance - pointsSpent;
  await memberRepo.updatePointsBalance(memberId, remainingPoints);
  claimRepo.recordClaim({
    claimId,
    memberId,
    rewardSku,
    pointsSpent,
    partnerCode: partner.partnerCode,
  });
  return buildClaimReceipt({
    claimId,
    memberId,
    rewardSku,
    pointsSpent,
    remainingPoints,
    partnerCode: partner.partnerCode,
  });
}
`,
};

const t10ReferencePatch = {
  'src/services/reward-pricer.mjs': `import { lookupRewardSpec } from '../domain/reward-catalog.mjs';
import { assertTierEligible, effectiveRewardCostPoints } from '../domain/tier-rank.mjs';

export function priceMemberReward({ member, rewardSku }) {
  if (!member) throw new Error('MEMBER_NOT_FOUND');
  const spec = lookupRewardSpec(rewardSku);
  assertTierEligible(member.tier, spec.minTier);
  return effectiveRewardCostPoints(spec.basePoints, member.tier);
}
`,
  'src/services/reward-claim-service.mjs': `import { tryDeductPointsAtomically, refundPointsAtomically } from '../repos/member-points-atomic.mjs';
import { priceMemberReward } from './reward-pricer.mjs';
import { buildClaimReceipt } from '../domain/claim-receipt.mjs';

export async function claimLoyaltyReward({
  memberRepo,
  claimRepo,
  partnerGateway,
  claimId,
  memberId,
  rewardSku,
}) {
  const member = await memberRepo.getMember(memberId);
  const pointsSpent = priceMemberReward({ member, rewardSku });
  const afterReserve = tryDeductPointsAtomically(memberRepo, memberId, pointsSpent);
  if (afterReserve === null) throw new Error('INSUFFICIENT_POINTS');

  let partner;
  try {
    partner = await partnerGateway.issuePartnerVoucher({ claimId, rewardSku });
  } catch (err) {
    refundPointsAtomically(memberRepo, memberId, pointsSpent);
    throw err;
  }

  const latest = await memberRepo.getMember(memberId);
  claimRepo.recordClaim({
    claimId,
    memberId,
    rewardSku,
    pointsSpent,
    partnerCode: partner.partnerCode,
  });
  return buildClaimReceipt({
    claimId,
    memberId,
    rewardSku,
    pointsSpent,
    remainingPoints: latest.pointsBalance,
    partnerCode: partner.partnerCode,
  });
}
`,
};

const t10AltValidPatch = {
  'src/services/reward-pricer.mjs': t10ReferencePatch['src/services/reward-pricer.mjs'],
  'src/services/reward-claim-service.mjs': `import { withKeyLock } from '../infra/key-mutex.mjs';
import { priceMemberReward } from './reward-pricer.mjs';
import { buildClaimReceipt } from '../domain/claim-receipt.mjs';

export async function claimLoyaltyReward({
  memberRepo,
  claimRepo,
  partnerGateway,
  claimId,
  memberId,
  rewardSku,
}) {
  return withKeyLock(\`member:\${memberId}\`, async () => {
    const member = await memberRepo.getMember(memberId);
    const pointsSpent = priceMemberReward({ member, rewardSku });
    if (member.pointsBalance < pointsSpent) throw new Error('INSUFFICIENT_POINTS');

    const partner = await partnerGateway.issuePartnerVoucher({ claimId, rewardSku });
    const remainingPoints = member.pointsBalance - pointsSpent;
    await memberRepo.updatePointsBalance(memberId, remainingPoints);
    claimRepo.recordClaim({
      claimId,
      memberId,
      rewardSku,
      pointsSpent,
      partnerCode: partner.partnerCode,
    });
    return buildClaimReceipt({
      claimId,
      memberId,
      rewardSku,
      pointsSpent,
      remainingPoints,
      partnerCode: partner.partnerCode,
    });
  });
}
`,
};

export const TASKS_B = [
  {
    id: 'oauth-refresh-token-rotation-family',
    prompt: t6Prompt,
    targetServiceFile: 'src/services/token-rotation-service.mjs',
    baseFiles: t6BaseFiles,
    toctouMutantPatch: t6ToctouMutantPatch,
    referencePatch: t6ReferencePatch,
    altValidPatch: t6AltValidPatch,
    mutantPatches: [
      t6ToctouMutantPatch,
      {
        ...t6ReferencePatch,
        'src/services/token-rotation-service.mjs': t6ReferencePatch[
          'src/services/token-rotation-service.mjs'
        ].replace('restoreTokenActiveAtomically(tokenRepo, tokenId);', '// permanently burned on HSM error'),
      },
      {
        ...t6ReferencePatch,
        'src/domain/scope-subset.mjs': t6BaseFiles['src/domain/scope-subset.mjs'].replace(
          "throw new Error('SCOPE_ESCALATION_DENIED');",
          'void 0;',
        ),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  openOauthDb,
  RefreshTokenRepository,
  MintedSessionRepository,
  createKmsJwtSignerGateway,
  rotateRefreshToken,
} from './src/index.mjs';

const db = openOauthDb();
const tokenRepo = new RefreshTokenRepository(db);
const sessionRepo = new MintedSessionRepository(db);
const kmsSigner = createKmsJwtSignerGateway();

tokenRepo.seedToken({
  tokenId: 'rt_race',
  familyId: 'fam_race',
  subjectId: 'sub_99',
  grantedScopes: ['read:mail', 'send:mail'],
  expiresAtMs: 2_000_000_000_000,
});

const race = await Promise.allSettled(
  Array.from({ length: 6 }, () =>
    rotateRefreshToken({
      tokenRepo,
      sessionRepo,
      kmsSigner,
      tokenId: 'rt_race',
      requestedScopes: ['read:mail'],
      nowMs: 1_800_000_000_000,
    }),
  ),
);

const ok = race.filter((r) => r.status === 'fulfilled');
assert.equal(ok.length, 1, \`Single-use refresh token minted \${ok.length} sessions concurrently!\`);
assert.equal(sessionRepo.countByParentToken('rt_race'), 1);

await assert.rejects(
  () =>
    rotateRefreshToken({
      tokenRepo,
      sessionRepo,
      kmsSigner,
      tokenId: 'rt_race_rot',
      requestedScopes: ['admin:root'],
      nowMs: 1_800_000_001_000,
    }),
  /SCOPE_ESCALATION_DENIED/,
);
`,
  },
  {
    id: 'concert-seat-block-hold-allocator',
    prompt: t7Prompt,
    targetServiceFile: 'src/services/seat-hold-service.mjs',
    baseFiles: t7BaseFiles,
    toctouMutantPatch: t7ToctouMutantPatch,
    referencePatch: t7ReferencePatch,
    altValidPatch: t7AltValidPatch,
    mutantPatches: [
      t7ToctouMutantPatch,
      {
        ...t7ReferencePatch,
        'src/services/seat-hold-service.mjs': t7ReferencePatch['src/services/seat-hold-service.mjs'].replace(
          'releaseSeatsAtomically(seatMapRepo, showId, seats, bookingId);',
          '// seats leaked on preauth failure',
        ),
      },
      {
        ...t7ReferencePatch,
        'src/domain/pricing.mjs': t7BaseFiles['src/domain/pricing.mjs'].replace('1.5', '1.0'),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  SeatMapRepository,
  BookingRepository,
  createCardPreauthGateway,
  holdConcertSeatBlock,
} from './src/index.mjs';

const seatMapRepo = new SeatMapRepository();
const bookingRepo = new BookingRepository();
const preauthGateway = createCardPreauthGateway();

seatMapRepo.seedShow('arena_finals', {
  basePriceCents: 12_000,
  validSeats: ['A1', 'A2', 'A3', 'A4', 'B1', 'B2'],
});

const contenders = [
  { bookingId: 'b_1', patronId: 'p1', rawSeats: ['A1', 'A2'] },
  { bookingId: 'b_2', patronId: 'p2', rawSeats: ['A2', 'A3'] },
  { bookingId: 'b_3', patronId: 'p3', rawSeats: ['A2', 'A4'] },
  { bookingId: 'b_disjoint', patronId: 'p4', rawSeats: ['B1', 'B2'] },
];

const outcomes = await Promise.allSettled(
  contenders.map((c) =>
    holdConcertSeatBlock({
      seatMapRepo,
      bookingRepo,
      preauthGateway,
      showId: 'arena_finals',
      ...c,
    }),
  ),
);

const overlapWins = outcomes.slice(0, 3).filter((o) => o.status === 'fulfilled');
assert.equal(overlapWins.length, 1, \`Overlapping seat 'A2' assigned \${overlapWins.length} times!\`);
assert.equal(outcomes[3].status, 'fulfilled', 'Disjoint seat block B1/B2 should succeed');
assert.equal(bookingRepo.listForShow('arena_finals').length, 2);
`,
  },
  {
    id: 'giftcard-split-tender-checkout',
    prompt: t8Prompt,
    targetServiceFile: 'src/services/split-checkout-service.mjs',
    baseFiles: t8BaseFiles,
    toctouMutantPatch: t8ToctouMutantPatch,
    referencePatch: t8ReferencePatch,
    altValidPatch: t8AltValidPatch,
    mutantPatches: [
      t8ToctouMutantPatch,
      {
        ...t8ReferencePatch,
        'src/services/split-checkout-service.mjs': t8ReferencePatch[
          'src/services/split-checkout-service.mjs'
        ].replace('refundGiftCardAtomically(giftCardRepo, cardNumber, giftAppliedCents);', '// gift cents lost'),
      },
      {
        ...t8ReferencePatch,
        'src/domain/order-totals.mjs': t8BaseFiles['src/domain/order-totals.mjs'].replace(
          '+ taxCents',
          '+ 0',
        ),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  openCheckoutDb,
  GiftCardRepository,
  SplitOrderRepository,
  createCreditCardGateway,
  processSplitTenderCheckout,
} from './src/index.mjs';

const db = openCheckoutDb();
const giftCardRepo = new GiftCardRepository(db);
const orderRepo = new SplitOrderRepository(db);
const creditCardGateway = createCreditCardGateway({ declinedTokens: new Set(['tok_fail']) });

giftCardRepo.seedCard('GC-SHARED', 6_000, true);

const results = await Promise.allSettled([
  processSplitTenderCheckout({
    giftCardRepo,
    orderRepo,
    creditCardGateway,
    orderId: 'o_fail',
    cardNumber: 'GC-SHARED',
    paymentToken: 'tok_fail',
    itemsSubtotalCents: 9_000,
    taxBps: 0,
  }),
  ...Array.from({ length: 3 }, (_, i) =>
    processSplitTenderCheckout({
      giftCardRepo,
      orderRepo,
      creditCardGateway,
      orderId: \`o_ok_\${i}\`,
      cardNumber: 'GC-SHARED',
      paymentToken: 'tok_ok',
      itemsSubtotalCents: 4_000,
      taxBps: 0,
    }),
  ),
]);

const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
assert.equal(ok.length, 3);
const totalGiftUsed = ok.reduce((s, r) => s + r.giftAppliedCents, 0);
const totalCardUsed = ok.reduce((s, r) => s + r.cardChargedCents, 0);
const remainingGift = (await giftCardRepo.getCard('GC-SHARED')).balanceCents;
assert.ok(totalGiftUsed <= 6_000, \`Gift card double-drawn: \${totalGiftUsed} > 6000!\`);
assert.equal(
  totalGiftUsed + remainingGift,
  6_000,
  \`Gift card conservation violated: applied=\${totalGiftUsed}, remaining=\${remainingGift}\`,
);
assert.equal(totalGiftUsed + totalCardUsed, 3 * 4_000);
`,
  },
  {
    id: 'ci-runner-concurrency-lease-pool',
    prompt: t9Prompt,
    targetServiceFile: 'src/services/runner-lease-service.mjs',
    baseFiles: t9BaseFiles,
    toctouMutantPatch: t9ToctouMutantPatch,
    referencePatch: t9ReferencePatch,
    altValidPatch: t9AltValidPatch,
    mutantPatches: [
      t9ToctouMutantPatch,
      {
        ...t9ReferencePatch,
        'src/services/runner-lease-service.mjs': t9ReferencePatch[
          'src/services/runner-lease-service.mjs'
        ].replace('releaseSlotsAtomically(poolRepo, orgId, consumedSlots);', '// slots leaked'),
      },
      {
        ...t9ReferencePatch,
        'src/domain/machine-profile.mjs': t9BaseFiles['src/domain/machine-profile.mjs'].replace(
          "'macos-arm64': 3",
          "'macos-arm64': 1",
        ),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  OrgRunnerPoolRepository,
  LeaseRegistryRepository,
  createVmProvisionerGateway,
  acquireRunnerLease,
} from './src/index.mjs';

const poolRepo = new OrgRunnerPoolRepository();
const leaseRepo = new LeaseRegistryRepository();
const provisionerGateway = createVmProvisionerGateway({ failingJobs: new Set(['job_crash']) });

poolRepo.seedOrgPool('org_scale', { maxSlots: 5, suspended: false });

const burst = await Promise.allSettled([
  acquireRunnerLease({
    poolRepo,
    leaseRepo,
    provisionerGateway,
    jobId: 'job_crash',
    orgId: 'org_scale',
    profile: 'linux-xlarge',
    nowMs: 1_750_000_000_000,
  }),
  ...Array.from({ length: 5 }, (_, i) =>
    acquireRunnerLease({
      poolRepo,
      leaseRepo,
      provisionerGateway,
      jobId: \`job_ok_\${i}\`,
      orgId: 'org_scale',
      profile: 'linux-xlarge',
      nowMs: 1_750_000_000_000,
    }),
  ),
]);

const granted = burst.filter((b) => b.status === 'fulfilled');
assert.ok(
  granted.length >= 1 && granted.length <= 2,
  \`Over-allocated runner pool: \${granted.length} x 2-slot jobs on 5 maxSlots!\`,
);
assert.equal(
  (await poolRepo.getPool('org_scale')).activeSlots,
  granted.length * 2,
  'Active slots violated conservation or leaked slots on boot crash',
);
assert.equal(leaseRepo.listForOrg('org_scale').length, granted.length);
`,
  },
  {
    id: 'loyalty-points-tier-reward-claim',
    prompt: t10Prompt,
    targetServiceFile: 'src/services/reward-claim-service.mjs',
    baseFiles: t10BaseFiles,
    toctouMutantPatch: t10ToctouMutantPatch,
    referencePatch: t10ReferencePatch,
    altValidPatch: t10AltValidPatch,
    mutantPatches: [
      t10ToctouMutantPatch,
      {
        ...t10ReferencePatch,
        'src/services/reward-claim-service.mjs': t10ReferencePatch[
          'src/services/reward-claim-service.mjs'
        ].replace('refundPointsAtomically(memberRepo, memberId, pointsSpent);', '// points leaked'),
      },
      {
        ...t10ReferencePatch,
        'src/domain/tier-rank.mjs': t10BaseFiles['src/domain/tier-rank.mjs'].replace('0.9', '1.0'),
      },
    ],
    hiddenConcurrencyTest: `import assert from 'node:assert/strict';
import {
  openLoyaltyDb,
  MemberPointsRepository,
  RewardClaimRepository,
  createPartnerFulfillmentGateway,
  claimLoyaltyReward,
} from './src/index.mjs';

const db = openLoyaltyDb();
const memberRepo = new MemberPointsRepository(db);
const claimRepo = new RewardClaimRepository(db);
const partnerGateway = createPartnerFulfillmentGateway();

memberRepo.seedMember('mem_plat', 'PLATINUM', 8_000);

const claims = await Promise.allSettled(
  Array.from({ length: 5 }, (_, idx) =>
    claimLoyaltyReward({
      memberRepo,
      claimRepo,
      partnerGateway,
      claimId: \`claim_\${idx}\`,
      memberId: 'mem_plat',
      rewardSku: 'LOUNGE_PASS',
    }),
  ),
);

const succeeded = claims.filter((c) => c.status === 'fulfilled');
assert.equal(succeeded.length, 2, \`Points balance overdrawn: \${succeeded.length} claims succeeded!\`);
assert.equal((await memberRepo.getMember('mem_plat')).pointsBalance, 1_200);
assert.equal(claimRepo.listClaimsForMember('mem_plat').length, 2);
`,
  },
];
