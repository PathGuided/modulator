// Ten prospective 16-file, 4-package ESM monorepo tasks for Study BK-1
// (`bazel-rdeps-workspace-check-cone`), strictly disjoint from the two scratch calibration
// monorepos (`calib-bk1-cursor-page-monorepo`, `calib-bk1-money-minor-units-monorepo`).
import { buildMonorepoRdepsTask } from './task-builder.mjs';

export const TASKS = [
  buildMonorepoRdepsTask({
    id: 'webhook-retry-schedule-monorepo',
    slug: 'webhook-retry',
    title: 'Upgrade @acme/shared Webhook Retry Backoff to Explicit { retryable, delayMs } Envelope',
    ticketBody: `Upgrade \`computeRetryBackoff(attempt, maxAttempts, baseMs, capMs)\` in \`packages/shared/src/core.mjs\` and \`planWebhookRetry(job, policy)\` in \`packages/domain/src/index.mjs\`:
1. \`computeRetryBackoff\` must return \`{ retryable: false, delayMs: null }\` when \`attempt >= maxAttempts\` (or \`attempt < 1\`), and otherwise \`{ retryable: true, delayMs: Math.min(capMs, baseMs * (2 ** (attempt - 1))) }\`.
2. Update \`planWebhookRetry\` in \`packages/domain\` to return \`{ jobId: job.id, retryable: res.retryable, delayMs: res.delayMs }\`.`,
    sharedNormInitial: `export function computeRetryBackoff(attempt, maxAttempts = 5, baseMs = 100, capMs = 5000) {
  if (attempt >= maxAttempts || attempt < 1) return -1;
  return Math.min(capMs, baseMs * Math.pow(2, attempt - 1));
}`,
    sharedNormFixed: `export function computeRetryBackoff(attempt, maxAttempts = 5, baseMs = 100, capMs = 5000) {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt >= maxAttempts) {
    return { retryable: false, delayMs: null };
  }
  const delayMs = Math.min(capMs, baseMs * Math.pow(2, attempt - 1));
  return { retryable: true, delayMs };
}`,
    sharedNormMutant3: `export function computeRetryBackoff(attempt, maxAttempts = 5, baseMs = 100, capMs = 5000) {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > maxAttempts) { // off-by-one > instead of >=
    return { retryable: false, delayMs: null };
  }
  return { retryable: true, delayMs: Math.min(capMs, baseMs * Math.pow(2, attempt - 1)) };
}`,
    sharedIndexSource: `export { computeRetryBackoff } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { computeRetryBackoff } from '../src/index.mjs';

assert.deepEqual(computeRetryBackoff(1, 4, 100, 1000), { retryable: true, delayMs: 100 });
assert.deepEqual(computeRetryBackoff(4, 4, 100, 1000), { retryable: false, delayMs: null });
`,
    domainInitial: `import { computeRetryBackoff } from '@acme/shared';

export function planWebhookRetry(job, policy = {}) {
  const delayMs = computeRetryBackoff(job.attempt, policy.maxAttempts ?? 4, policy.baseMs ?? 100, policy.capMs ?? 2000);
  return { jobId: String(job.id), delayMs };
}`,
    domainFixed: `import { computeRetryBackoff } from '@acme/shared';

export function planWebhookRetry(job, policy = {}) {
  const res = computeRetryBackoff(job.attempt, policy.maxAttempts ?? 4, policy.baseMs ?? 100, policy.capMs ?? 2000);
  return { jobId: String(job.id), retryable: res.retryable, delayMs: res.delayMs };
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { planWebhookRetry } from '../src/index.mjs';

assert.deepEqual(planWebhookRetry({ id: 'w1', attempt: 2 }, { maxAttempts: 4, baseMs: 100, capMs: 1000 }), {
  jobId: 'w1',
  retryable: true,
  delayMs: 200,
});
`,
    apiInitial: `import { planWebhookRetry } from '@acme/domain';

export function buildRetryHttpHeaders(job, policy = {}) {
  const plan = planWebhookRetry(job, policy);
  if (plan.delayMs < 0) {
    return { status: 410, headers: { 'x-webhook-terminal': 'true' } };
  }
  return { status: 503, headers: { 'retry-after-ms': String(plan.delayMs) } };
}`,
    apiFixed: `import { planWebhookRetry } from '@acme/domain';

export function buildRetryHttpHeaders(job, policy = {}) {
  const plan = planWebhookRetry(job, policy);
  if (!plan.retryable || plan.delayMs === null) {
    return { status: 410, headers: { 'x-webhook-terminal': 'true' } };
  }
  return { status: 503, headers: { 'retry-after-ms': String(plan.delayMs) } };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { buildRetryHttpHeaders } from '../src/index.mjs';

const dead = buildRetryHttpHeaders({ id: 'j1', attempt: 4 }, { maxAttempts: 4 });
assert.equal(dead.status, 410);
assert.equal(dead.headers['x-webhook-terminal'], 'true');
`,
    workerInitial: `import { planWebhookRetry } from '@acme/domain';

export function partitionWorkerRetries(jobs, policy = {}) {
  const scheduled = [];
  const deadLetter = [];
  for (const j of jobs) {
    const { jobId, delayMs = -1 } = planWebhookRetry(j, policy);
    if (delayMs === -1) deadLetter.push(jobId);
    else scheduled.push({ jobId, runAtOffsetMs: delayMs.valueOf() });
  }
  return { scheduled, deadLetter };
}`,
    workerFixed: `import { planWebhookRetry } from '@acme/domain';

export function partitionWorkerRetries(jobs, policy = {}) {
  const scheduled = [];
  const deadLetter = [];
  for (const j of jobs) {
    const plan = planWebhookRetry(j, policy);
    if (!plan.retryable || plan.delayMs == null || plan.delayMs < 0) {
      deadLetter.push(plan.jobId);
    } else {
      scheduled.push({ jobId: plan.jobId, runAtOffsetMs: Number(plan.delayMs) });
    }
  }
  return { scheduled, deadLetter };
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { partitionWorkerRetries } from '../src/index.mjs';

const out = partitionWorkerRetries([{ id: 'a', attempt: 1 }, { id: 'b', attempt: 4 }], { maxAttempts: 4, baseMs: 100 });
assert.deepEqual(out.deadLetter, ['b']);
assert.deepEqual(out.scheduled, [{ jobId: 'a', runAtOffsetMs: 100 }]);
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { planWebhookRetry } from '@acme/domain';

assert.equal(planWebhookRetry({ id: 's', attempt: 1 }).jobId, 's');
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const shared = __require('@acme/shared');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      assert.deepEqual(shared.computeRetryBackoff(3, 5, 100, 350), { retryable: true, delayMs: 350 });
      assert.deepEqual(shared.computeRetryBackoff(5, 5, 100, 350), { retryable: false, delayMs: null });
      assert.equal(api.buildRetryHttpHeaders({ id: 'x', attempt: 5 }, { maxAttempts: 5 }).status, 410);
      assert.equal(api.buildRetryHttpHeaders({ id: 'y', attempt: 2 }, { maxAttempts: 5, baseMs: 50 }).headers['retry-after-ms'], '100');
      const w = worker.partitionWorkerRetries([{ id: '1', attempt: 2 }, { id: '2', attempt: 5 }], { maxAttempts: 5, baseMs: 50 });
      assert.deepEqual(w.deadLetter, ['2']);
      assert.deepEqual(w.scheduled, [{ jobId: '1', runAtOffsetMs: 100 }]);
      return true;
    `,
  }),

  buildMonorepoRdepsTask({
    id: 'scope-claim-parser-monorepo',
    slug: 'scope-claims',
    title: 'Upgrade @acme/shared OAuth Scope Parser to Structured { scopes, wildcard } Set Envelope',
    ticketBody: `Upgrade \`parseScopeClaims(headerStr)\` in \`packages/shared/src/core.mjs\` and \`buildTokenContext(userId, headerStr)\` in \`packages/domain/src/index.mjs\`:
1. \`parseScopeClaims\` must split whitespace/comma-separated scopes, trim + lowercase them, deduplicate & sort lexicographically, set \`wildcard: true\` iff \`'*'\` or \`'admin:*'\` is present, and return \`{ scopes: string[], wildcard: boolean }\`.
2. Update \`buildTokenContext\` in \`packages/domain\` to attach \`scopes: parsed.scopes\` and \`wildcard: parsed.wildcard\`.`,
    sharedNormInitial: `export function parseScopeClaims(headerStr) {
  return String(headerStr || '')
    .split(/[\\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}`,
    sharedNormFixed: `export function parseScopeClaims(headerStr) {
  const unique = [...new Set(
    String(headerStr || '')
      .split(/[\\s,]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  )].sort();
  const wildcard = unique.includes('*') || unique.includes('admin:*');
  return { scopes: unique, wildcard };
}`,
    sharedNormMutant3: `export function parseScopeClaims(headerStr) {
  const unique = [...new Set(
    String(headerStr || '')
      .split(/[\\s,]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  )]; // forgot lexicographical sort!
  const wildcard = unique.includes('*'); // missed admin:*!
  return { scopes: unique, wildcard };
}`,
    sharedIndexSource: `export { parseScopeClaims } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { parseScopeClaims } from '../src/index.mjs';

assert.deepEqual(parseScopeClaims('Write:Repo, read:repo  write:repo'), {
  scopes: ['read:repo', 'write:repo'],
  wildcard: false,
});
assert.equal(parseScopeClaims('read:repo admin:*').wildcard, true);
`,
    domainInitial: `import { parseScopeClaims } from '@acme/shared';

export function buildTokenContext(userId, headerStr) {
  const scopes = parseScopeClaims(headerStr);
  return { userId: String(userId), scopes };
}`,
    domainFixed: `import { parseScopeClaims } from '@acme/shared';

export function buildTokenContext(userId, headerStr) {
  const parsed = parseScopeClaims(headerStr);
  return { userId: String(userId), scopes: parsed.scopes, wildcard: parsed.wildcard };
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { buildTokenContext } from '../src/index.mjs';

const ctx = buildTokenContext('u1', 'b:one a:two');
assert.deepEqual(ctx.scopes, ['a:two', 'b:one']);
assert.equal(ctx.wildcard, false);
`,
    apiInitial: `import { parseScopeClaims } from '@acme/shared';
import { buildTokenContext } from '@acme/domain';

export function authorizeApiRoute(userId, headerStr, requiredScope) {
  const parsed = parseScopeClaims(headerStr);
  const ctx = buildTokenContext(userId, headerStr);
  const allowed = parsed.includes('*') || parsed.includes(requiredScope.toLowerCase());
  return { allowed, userId: ctx.userId, count: parsed.length };
}`,
    apiFixed: `import { parseScopeClaims } from '@acme/shared';
import { buildTokenContext } from '@acme/domain';

export function authorizeApiRoute(userId, headerStr, requiredScope) {
  const parsed = parseScopeClaims(headerStr);
  const ctx = buildTokenContext(userId, headerStr);
  const allowed = parsed.wildcard || parsed.scopes.includes(requiredScope.toLowerCase());
  return { allowed, userId: ctx.userId, count: parsed.scopes.length };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { authorizeApiRoute } from '../src/index.mjs';

assert.deepEqual(authorizeApiRoute('u9', 'admin:* read:me', 'write:billing'), {
  allowed: true,
  userId: 'u9',
  count: 2,
});
`,
    workerInitial: `import { buildTokenContext } from '@acme/domain';

export function auditPrivilegedSessions(sessions) {
  const privileged = [];
  for (const s of sessions) {
    const ctx = buildTokenContext(s.userId, s.scopeHeader);
    if (ctx.scopes.includes('*')) {
      privileged.push(ctx.userId);
    }
  }
  return privileged;
}`,
    workerFixed: `import { buildTokenContext } from '@acme/domain';

export function auditPrivilegedSessions(sessions) {
  const privileged = [];
  for (const s of sessions) {
    const ctx = buildTokenContext(s.userId, s.scopeHeader);
    if (ctx.wildcard) {
      privileged.push(ctx.userId);
    }
  }
  return privileged;
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { auditPrivilegedSessions } from '../src/index.mjs';

const p = auditPrivilegedSessions([
  { userId: 'u1', scopeHeader: 'read:only' },
  { userId: 'u2', scopeHeader: 'read:only admin:*' },
]);
assert.deepEqual(p, ['u2']);
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { buildTokenContext } from '@acme/domain';

assert.equal(buildTokenContext('u0', 'read:a').userId, 'u0');
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const shared = __require('@acme/shared');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      assert.deepEqual(shared.parseScopeClaims('z:1, a:2, Z:1'), { scopes: ['a:2', 'z:1'], wildcard: false });
      assert.equal(api.authorizeApiRoute('u1', 'admin:*', 'delete:prod').allowed, true);
      assert.equal(api.authorizeApiRoute('u2', 'read:prod', 'delete:prod').allowed, false);
      assert.deepEqual(worker.auditPrivilegedSessions([{ userId: 'a', scopeHeader: '*' }, { userId: 'b', scopeHeader: 'admin:*' }, { userId: 'c', scopeHeader: 'user' }]), ['a', 'b']);
      return true;
    `,
  }),

  buildMonorepoRdepsTask({
    id: 'slug-route-canonicalizer-monorepo',
    slug: 'slug-route',
    title: 'Upgrade @acme/shared Route Slug Canonicalizer with Root null Sentinel & Traversal Rejection',
    ticketBody: `Upgrade \`canonicalizeRouteSlug(rawPath)\` in \`packages/shared/src/core.mjs\` and \`resolvePageEntry(rawPath, title)\` in \`packages/domain/src/index.mjs\`:
1. \`canonicalizeRouteSlug\` must trim, collapse multiple \`/\`, lowercase segments, throw \`RangeError\` if any segment is \`'..'\` or \`'.'\`, return \`null\` for root \`'/'\` (or empty string), and otherwise return the relative slug without leading/trailing slashes (e.g. \`'/Docs/Intro/'\` -> \`'docs/intro'\`).
2. Update \`resolvePageEntry\` in \`packages/domain\` to return \`{ slug, isRoot: slug === null, title }\`.`,
    sharedNormInitial: `export function canonicalizeRouteSlug(rawPath) {
  return String(rawPath || '')
    .trim()
    .toLowerCase()
    .replace(/^\\/+|\\/+$/g, '');
}`,
    sharedNormFixed: `export function canonicalizeRouteSlug(rawPath) {
  const cleaned = String(rawPath ?? '').trim().replace(/\\\\/g, '/');
  const segs = cleaned.split('/').map((s) => s.trim()).filter(Boolean);
  for (const seg of segs) {
    if (seg === '.' || seg === '..') throw new RangeError('Dot segments forbidden in route slug');
  }
  if (segs.length === 0) return null;
  return segs.map((s) => s.toLowerCase()).join('/');
}`,
    sharedNormMutant3: `export function canonicalizeRouteSlug(rawPath) {
  const cleaned = String(rawPath ?? '').trim();
  const segs = cleaned.split('/').filter(Boolean);
  if (segs.includes('..')) throw new RangeError('Dot segments forbidden'); // missed single '.' segment!
  if (segs.length === 0) return null;
  return segs.map((s) => s.toLowerCase()).join('/');
}`,
    sharedIndexSource: `export { canonicalizeRouteSlug } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { canonicalizeRouteSlug } from '../src/index.mjs';

assert.equal(canonicalizeRouteSlug('/Docs//API/'), 'docs/api');
assert.equal(canonicalizeRouteSlug('/'), null);
assert.throws(() => canonicalizeRouteSlug('/docs/../secret'), RangeError);
`,
    domainInitial: `import { canonicalizeRouteSlug } from '@acme/shared';

export function resolvePageEntry(rawPath, title = 'Page') {
  const slug = canonicalizeRouteSlug(rawPath);
  return { slug, isRoot: slug === '', title };
}`,
    domainFixed: `import { canonicalizeRouteSlug } from '@acme/shared';

export function resolvePageEntry(rawPath, title = 'Page') {
  const slug = canonicalizeRouteSlug(rawPath);
  return { slug, isRoot: slug === null, title };
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { resolvePageEntry } from '../src/index.mjs';

assert.deepEqual(resolvePageEntry('/', 'Home'), { slug: null, isRoot: true, title: 'Home' });
`,
    apiInitial: `import { resolvePageEntry } from '@acme/domain';

export function buildCanonicalRedirect(rawPath) {
  const entry = resolvePageEntry(rawPath);
  const href = entry.slug.length > 0 ? '/' + entry.slug : '/';
  return { status: 301, location: href, isRoot: entry.isRoot };
}`,
    apiFixed: `import { resolvePageEntry } from '@acme/domain';

export function buildCanonicalRedirect(rawPath) {
  const entry = resolvePageEntry(rawPath);
  const href = entry.slug ? '/' + entry.slug : '/';
  return { status: 301, location: href, isRoot: entry.isRoot };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { buildCanonicalRedirect } from '../src/index.mjs';

assert.deepEqual(buildCanonicalRedirect('/'), { status: 301, location: '/', isRoot: true });
assert.deepEqual(buildCanonicalRedirect('/Blog/Post/'), { status: 301, location: '/blog/post', isRoot: false });
`,
    workerInitial: `import { resolvePageEntry } from '@acme/domain';

export function generateSitemapUrls(baseOrigin, pages) {
  const origin = baseOrigin.replace(/\\/+$/, '');
  return pages.map((p) => {
    const { slug = '' } = resolvePageEntry(p.path, p.title);
    return slug === '' ? origin + '/' : origin + '/' + slug.split('/').join('/');
  });
}`,
    workerFixed: `import { resolvePageEntry } from '@acme/domain';

export function generateSitemapUrls(baseOrigin, pages) {
  const origin = baseOrigin.replace(/\\/+$/, '');
  return pages.map((p) => {
    const { slug } = resolvePageEntry(p.path, p.title);
    return !slug ? origin + '/' : origin + '/' + slug;
  });
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { generateSitemapUrls } from '../src/index.mjs';

const urls = generateSitemapUrls('https://acme.example/', [{ path: '/', title: 'Home' }, { path: '/Docs/Start/', title: 'Start' }]);
assert.deepEqual(urls, ['https://acme.example/', 'https://acme.example/docs/start']);
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { resolvePageEntry } from '@acme/domain';

assert.equal(resolvePageEntry('/about', 'About').title, 'About');
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const shared = __require('@acme/shared');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      assert.equal(shared.canonicalizeRouteSlug('   '), null);
      assert.throws(() => shared.canonicalizeRouteSlug('/a/./b'), RangeError);
      assert.throws(() => shared.canonicalizeRouteSlug('/a/../b'), RangeError);
      assert.equal(api.buildCanonicalRedirect('/').location, '/');
      assert.deepEqual(worker.generateSitemapUrls('https://x.io', [{ path: '/' }, { path: '/A//B/' }]), ['https://x.io/', 'https://x.io/a/b']);
      return true;
    `,
  }),

  buildMonorepoRdepsTask({
    id: 'rate-bucket-quota-monorepo',
    slug: 'rate-bucket',
    title: 'Upgrade @acme/shared Rate-Limit Evaluator to { allowed, remaining, resetAfterSec }',
    ticketBody: `Upgrade \`evaluateQuotaWindow(usedCount, limitCount, windowRemainingMs)\` in \`packages/shared/src/core.mjs\` and \`checkTenantRateLimit(tenantId, used, limit, remMs)\` in \`packages/domain/src/index.mjs\`:
1. \`evaluateQuotaWindow\` must validate \`limitCount >= 1\`, compute \`allowed = usedCount < limitCount\`, \`remaining = Math.max(0, limitCount - usedCount - (allowed ? 1 : 0))\`, and \`resetAfterSec = Math.max(1, Math.ceil(windowRemainingMs / 1000))\`, returning \`{ allowed, remaining, resetAfterSec }\`.
2. Update \`checkTenantRateLimit\` in \`packages/domain\` to return \`{ tenantId, allowed, remaining, resetAfterSec }\`.`,
    sharedNormInitial: `export function evaluateQuotaWindow(usedCount, limitCount) {
  const tokensLeft = limitCount - usedCount - 1;
  return { ok: tokensLeft >= 0, tokensLeft };
}`,
    sharedNormFixed: `export function evaluateQuotaWindow(usedCount, limitCount, windowRemainingMs = 1000) {
  if (!Number.isInteger(limitCount) || limitCount < 1) throw new RangeError('limitCount must be >= 1');
  const allowed = usedCount < limitCount;
  const remaining = Math.max(0, limitCount - usedCount - (allowed ? 1 : 0));
  const resetAfterSec = Math.max(1, Math.ceil(Math.max(0, windowRemainingMs) / 1000));
  return { allowed, remaining, resetAfterSec };
}`,
    sharedNormMutant3: `export function evaluateQuotaWindow(usedCount, limitCount, windowRemainingMs = 1000) {
  if (!Number.isInteger(limitCount) || limitCount < 1) throw new RangeError('limitCount must be >= 1');
  const allowed = usedCount <= limitCount; // off-by-one <= allows limitCount+1 requests!
  const remaining = Math.max(0, limitCount - usedCount - (allowed ? 1 : 0));
  const resetAfterSec = Math.max(1, Math.ceil(Math.max(0, windowRemainingMs) / 1000));
  return { allowed, remaining, resetAfterSec };
}`,
    sharedIndexSource: `export { evaluateQuotaWindow } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { evaluateQuotaWindow } from '../src/index.mjs';

assert.deepEqual(evaluateQuotaWindow(4, 5, 2300), { allowed: true, remaining: 0, resetAfterSec: 3 });
assert.deepEqual(evaluateQuotaWindow(5, 5, 2300), { allowed: false, remaining: 0, resetAfterSec: 3 });
`,
    domainInitial: `import { evaluateQuotaWindow } from '@acme/shared';

export function checkTenantRateLimit(tenantId, used, limit, remMs = 1000) {
  const q = evaluateQuotaWindow(used, limit, remMs);
  return { tenantId, ok: q.ok, tokensLeft: q.tokensLeft };
}`,
    domainFixed: `import { evaluateQuotaWindow } from '@acme/shared';

export function checkTenantRateLimit(tenantId, used, limit, remMs = 1000) {
  const q = evaluateQuotaWindow(used, limit, remMs);
  return { tenantId, allowed: q.allowed, remaining: q.remaining, resetAfterSec: q.resetAfterSec };
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { checkTenantRateLimit } from '../src/index.mjs';

const r = checkTenantRateLimit('t1', 2, 5, 1500);
assert.deepEqual(r, { tenantId: 't1', allowed: true, remaining: 2, resetAfterSec: 2 });
`,
    apiInitial: `import { checkTenantRateLimit } from '@acme/domain';

export function rateLimitMiddlewareResponse(tenantId, used, limit, remMs = 1000) {
  const res = checkTenantRateLimit(tenantId, used, limit, remMs);
  return {
    status: res.ok ? 200 : 429,
    headers: { 'x-ratelimit-remaining': String(Math.max(0, res.tokensLeft)) },
  };
}`,
    apiFixed: `import { checkTenantRateLimit } from '@acme/domain';

export function rateLimitMiddlewareResponse(tenantId, used, limit, remMs = 1000) {
  const res = checkTenantRateLimit(tenantId, used, limit, remMs);
  return {
    status: res.allowed ? 200 : 429,
    headers: {
      'x-ratelimit-remaining': String(res.remaining),
      'x-ratelimit-reset': String(res.resetAfterSec),
    },
  };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { rateLimitMiddlewareResponse } from '../src/index.mjs';

const blocked = rateLimitMiddlewareResponse('t1', 10, 10, 4100);
assert.equal(blocked.status, 429);
assert.equal(blocked.headers['x-ratelimit-remaining'], '0');
`,
    workerInitial: `import { checkTenantRateLimit } from '@acme/domain';

export function filterAdmissibleWorkerTasks(tasks, limit = 3) {
  const counts = new Map();
  const admitted = [];
  for (const t of tasks) {
    const used = counts.get(t.tenantId) ?? 0;
    const verdict = checkTenantRateLimit(t.tenantId, used, limit, 1000);
    if (verdict.ok) {
      counts.set(t.tenantId, used + 1);
      admitted.push(t.taskId);
    }
  }
  return admitted;
}`,
    workerFixed: `import { checkTenantRateLimit } from '@acme/domain';

export function filterAdmissibleWorkerTasks(tasks, limit = 3) {
  const counts = new Map();
  const admitted = [];
  for (const t of tasks) {
    const used = counts.get(t.tenantId) ?? 0;
    const verdict = checkTenantRateLimit(t.tenantId, used, limit, 1000);
    if (verdict.allowed) {
      counts.set(t.tenantId, used + 1);
      admitted.push(t.taskId);
    }
  }
  return admitted;
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { filterAdmissibleWorkerTasks } from '../src/index.mjs';

const adm = filterAdmissibleWorkerTasks([
  { tenantId: 'a', taskId: '1' },
  { tenantId: 'a', taskId: '2' },
  { tenantId: 'a', taskId: '3' },
], 2);
assert.deepEqual(adm, ['1', '2']);
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { checkTenantRateLimit } from '@acme/domain';

assert.equal(checkTenantRateLimit('t0', 0, 5, 1000).tenantId, 't0');
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const shared = __require('@acme/shared');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      assert.throws(() => shared.evaluateQuotaWindow(0, 0, 1000), RangeError);
      assert.deepEqual(shared.evaluateQuotaWindow(0, 1, 20), { allowed: true, remaining: 0, resetAfterSec: 1 });
      assert.equal(api.rateLimitMiddlewareResponse('t', 1, 1, 500).status, 429);
      assert.equal(api.rateLimitMiddlewareResponse('t', 0, 2, 500).headers['x-ratelimit-remaining'], '1');
      assert.deepEqual(worker.filterAdmissibleWorkerTasks([{ tenantId: 'x', taskId: 'a' }, { tenantId: 'x', taskId: 'b' }], 1), ['a']);
      return true;
    `,
  }),

  buildMonorepoRdepsTask({
    id: 'semver-range-gate-monorepo',
    slug: 'semver-gate',
    title: 'Upgrade @acme/shared Release Tag Parser with Prerelease & Stability Classification',
    ticketBody: `Upgrade \`parseReleaseVersion(tag)\` in \`packages/shared/src/core.mjs\` and \`classifyArtifactRelease(artifactId, tag)\` in \`packages/domain/src/index.mjs\`:
1. \`parseReleaseVersion\` must accept optional leading \`'v'\`, parse \`MAJOR.MINOR.PATCH\` with optional \`-prerelease\` suffix (e.g. \`'v2.4.1-rc.1'\`), throw \`TypeError\` on invalid tags, and return \`{ major, minor, patch, prerelease: string | null, isStable: prerelease === null && major >= 1 }\`.
2. Update \`classifyArtifactRelease\` in \`packages/domain\` to expose \`version: parsed\` and \`channel: parsed.isStable ? 'stable' : 'preview'\`.`,
    sharedNormInitial: `export function parseReleaseVersion(tag) {
  const clean = String(tag || '').trim().replace(/^v/, '');
  const parts = clean.split('.').map((n) => Number.parseInt(n, 10));
  return { major: parts[0] || 0, minor: parts[1] || 0, patch: parts[2] || 0, prerelease: '' };
}`,
    sharedNormFixed: `export function parseReleaseVersion(tag) {
  const clean = String(tag ?? '').trim();
  const m = /^v?(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(clean);
  if (!m) throw new TypeError('Invalid semver tag: ' + clean);
  const major = Number.parseInt(m[1], 10);
  const minor = Number.parseInt(m[2], 10);
  const patch = Number.parseInt(m[3], 10);
  const prerelease = m[4] ? m[4] : null;
  return { major, minor, patch, prerelease, isStable: prerelease === null && major >= 1 };
}`,
    sharedNormMutant3: `export function parseReleaseVersion(tag) {
  const clean = String(tag ?? '').trim();
  const m = /^v?(\\d+)\\.(\\d+)\\.(\\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(clean);
  if (!m) throw new TypeError('Invalid semver tag: ' + clean);
  const major = Number.parseInt(m[1], 10);
  const minor = Number.parseInt(m[2], 10);
  const patch = Number.parseInt(m[3], 10);
  const prerelease = m[4] ? m[4] : null;
  return { major, minor, patch, prerelease, isStable: prerelease === null }; // forgot major >= 1 check!
}`,
    sharedIndexSource: `export { parseReleaseVersion } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { parseReleaseVersion } from '../src/index.mjs';

assert.deepEqual(parseReleaseVersion('v1.2.3'), { major: 1, minor: 2, patch: 3, prerelease: null, isStable: true });
assert.deepEqual(parseReleaseVersion('0.9.0'), { major: 0, minor: 9, patch: 0, prerelease: null, isStable: false });
assert.throws(() => parseReleaseVersion('invalid'), TypeError);
`,
    domainInitial: `import { parseReleaseVersion } from '@acme/shared';

export function classifyArtifactRelease(artifactId, tag) {
  const version = parseReleaseVersion(tag);
  return { artifactId, version, channel: 'stable' };
}`,
    domainFixed: `import { parseReleaseVersion } from '@acme/shared';

export function classifyArtifactRelease(artifactId, tag) {
  const version = parseReleaseVersion(tag);
  return { artifactId, version, channel: version.isStable ? 'stable' : 'preview' };
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { classifyArtifactRelease } from '../src/index.mjs';

assert.equal(classifyArtifactRelease('pkg', 'v2.0.0-beta.1').channel, 'preview');
assert.equal(classifyArtifactRelease('pkg', 'v2.0.0').channel, 'stable');
`,
    apiInitial: `import { classifyArtifactRelease } from '@acme/domain';

export function formatReleaseBadge(artifactId, tag) {
  const info = classifyArtifactRelease(artifactId, tag);
  const v = info.version;
  const suffix = v.prerelease.trim() ? '-' + v.prerelease.trim() : '';
  return { label: v.major + '.' + v.minor + '.' + v.patch + suffix, channel: info.channel };
}`,
    apiFixed: `import { classifyArtifactRelease } from '@acme/domain';

export function formatReleaseBadge(artifactId, tag) {
  const info = classifyArtifactRelease(artifactId, tag);
  const v = info.version;
  const suffix = typeof v.prerelease === 'string' && v.prerelease.trim() ? '-' + v.prerelease.trim() : '';
  return { label: v.major + '.' + v.minor + '.' + v.patch + suffix, channel: info.channel };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { formatReleaseBadge } from '../src/index.mjs';

assert.deepEqual(formatReleaseBadge('cli', 'v1.4.0'), { label: '1.4.0', channel: 'stable' });
`,
    workerInitial: `import { classifyArtifactRelease } from '@acme/domain';

export function selectAutoPromoteReleases(candidates) {
  return candidates
    .map((c) => classifyArtifactRelease(c.id, c.tag))
    .filter((r) => r.version.prerelease === '')
    .map((r) => r.artifactId);
}`,
    workerFixed: `import { classifyArtifactRelease } from '@acme/domain';

export function selectAutoPromoteReleases(candidates) {
  return candidates
    .map((c) => classifyArtifactRelease(c.id, c.tag))
    .filter((r) => r.version.isStable)
    .map((r) => r.artifactId);
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { selectAutoPromoteReleases } from '../src/index.mjs';

const promoted = selectAutoPromoteReleases([
  { id: 'a', tag: 'v1.2.0' },
  { id: 'b', tag: 'v0.8.5' },
  { id: 'c', tag: 'v2.0.0-rc.1' },
]);
assert.deepEqual(promoted, ['a']);
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { classifyArtifactRelease } from '@acme/domain';

assert.equal(classifyArtifactRelease('a', 'v1.0.0-alpha.1').artifactId, 'a');
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const shared = __require('@acme/shared');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      assert.equal(shared.parseReleaseVersion('0.9.9').isStable, false);
      assert.equal(shared.parseReleaseVersion('1.0.0').isStable, true);
      assert.deepEqual(api.formatReleaseBadge('x', 'v3.1.0'), { label: '3.1.0', channel: 'stable' });
      assert.deepEqual(worker.selectAutoPromoteReleases([{ id: 'p', tag: '0.5.0' }, { id: 'q', tag: '1.0.1' }]), ['q']);
      return true;
    `,
  }),

  buildMonorepoRdepsTask({
    id: 'csv-row-sanitizer-monorepo',
    slug: 'csv-sanitizer',
    title: 'Upgrade @acme/shared CSV Formula-Injection Sanitizer Preserving Negative Numbers',
    ticketBody: `Upgrade \`sanitizeCsvCell(val)\` in \`packages/shared/src/core.mjs\` and \`encodeExportRow(cells)\` in \`packages/domain/src/index.mjs\`:
1. \`sanitizeCsvCell\` must preserve finite numeric strings/numbers (e.g. \`-42\`, \`'-19.50'\`) without prefixing \`'\`, prefix non-numeric strings starting with \`=\`, \`+\`, \`-\`, or \`@\` with a leading single quote \`'\`, and return \`{ text: string, sanitized: boolean }\`.
2. Update \`encodeExportRow\` in \`packages/domain\` to return \`{ cells: mapped.map(c => c.text), sanitizedCount }\`.`,
    sharedNormInitial: `export function sanitizeCsvCell(val) {
  return String(val ?? '');
}`,
    sharedNormFixed: `export function sanitizeCsvCell(val) {
  const s = String(val ?? '');
  if (/^-?\\d+(?:\\.\\d+)?$/.test(s.trim())) {
    return { text: s.trim(), sanitized: false };
  }
  if (/^[=+\\-@]/.test(s)) {
    return { text: "'" + s, sanitized: true };
  }
  return { text: s, sanitized: false };
}`,
    sharedNormMutant3: `export function sanitizeCsvCell(val) {
  const s = String(val ?? '');
  if (/^[=+\\-@]/.test(s)) { // corrupts negative numbers like '-19.50' into "'-19.50"!
    return { text: "'" + s, sanitized: true };
  }
  return { text: s, sanitized: false };
}`,
    sharedIndexSource: `export { sanitizeCsvCell } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { sanitizeCsvCell } from '../src/index.mjs';

assert.deepEqual(sanitizeCsvCell('=CMD()'), { text: "'=CMD()", sanitized: true });
assert.deepEqual(sanitizeCsvCell('-19.50'), { text: '-19.50', sanitized: false });
`,
    domainInitial: `import { sanitizeCsvCell } from '@acme/shared';

export function encodeExportRow(cells) {
  return (cells || []).map((c) => sanitizeCsvCell(c));
}`,
    domainFixed: `import { sanitizeCsvCell } from '@acme/shared';

export function encodeExportRow(cells) {
  const mapped = (cells || []).map((c) => sanitizeCsvCell(c));
  const sanitizedCount = mapped.filter((m) => m.sanitized).length;
  return { cells: mapped.map((m) => m.text), sanitizedCount };
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { encodeExportRow } from '../src/index.mjs';

assert.deepEqual(encodeExportRow(['alice', '=1+1', '-40']), {
  cells: ['alice', "'=1+1", '-40'],
  sanitizedCount: 1,
});
`,
    apiInitial: `import { encodeExportRow } from '@acme/domain';

export function renderCsvDownloadResponse(rows) {
  const lines = rows.map((r) => encodeExportRow(r).join(','));
  return { contentType: 'text/csv', body: lines.join('\\n') };
}`,
    apiFixed: `import { encodeExportRow } from '@acme/domain';

export function renderCsvDownloadResponse(rows) {
  const lines = rows.map((r) => encodeExportRow(r).cells.join(','));
  return { contentType: 'text/csv', body: lines.join('\\n') };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { renderCsvDownloadResponse } from '../src/index.mjs';

const res = renderCsvDownloadResponse([['item', 'amount'], ['@evil', '-25']]);
assert.equal(res.body, "item,amount\\n'@evil,-25");
`,
    workerInitial: `import { encodeExportRow } from '@acme/domain';

export function runBatchCsvExportWorker(records) {
  let flagged = 0;
  const lines = [];
  for (const rec of records) {
    const encoded = encodeExportRow([rec.name, rec.delta]);
    lines.push(encoded.join(','));
  }
  return { lines, flagged };
}`,
    workerFixed: `import { encodeExportRow } from '@acme/domain';

export function runBatchCsvExportWorker(records) {
  let flagged = 0;
  const lines = [];
  for (const rec of records) {
    const encoded = encodeExportRow([rec.name, rec.delta]);
    flagged += encoded.sanitizedCount;
    lines.push(encoded.cells.join(','));
  }
  return { lines, flagged };
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { runBatchCsvExportWorker } from '../src/index.mjs';

const out = runBatchCsvExportWorker([
  { name: '=SUM(A1)', delta: '-15' },
  { name: 'ok', delta: '20' },
]);
assert.deepEqual(out, { lines: ["'=SUM(A1),-15", 'ok,20'], flagged: 1 });
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { sanitizeCsvCell } from '@acme/shared';

assert.ok(sanitizeCsvCell('hello'));
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      assert.equal(api.renderCsvDownloadResponse([['+cmd', '-99.25']]).body, "'+cmd,-99.25");
      const w = worker.runBatchCsvExportWorker([{ name: '-attack', delta: '-10' }]);
      assert.deepEqual(w, { lines: ["'-attack,-10"], flagged: 1 });
      return true;
    `,
  }),

  buildMonorepoRdepsTask({
    id: 'feature-rollout-bucketer-monorepo',
    slug: 'feature-bucketer',
    title: 'Upgrade @acme/shared Feature Flag Bucketer to Structured { bucketBps, enabled, reason }',
    ticketBody: `Upgrade \`evaluateRolloutFlag(subjectKey, rolloutBps, killSwitch)\` in \`packages/shared/src/core.mjs\` and \`decideFeatureAccess(flagKey, userId, rolloutBps, killSwitch)\` in \`packages/domain/src/index.mjs\`:
1. Compute deterministic hash \`h = ([...String(subjectKey)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 10000, 0))\`. If \`killSwitch\` is true, return \`{ bucketBps: h, enabled: false, reason: 'KILL_SWITCH' }\`; otherwise \`{ bucketBps: h, enabled: h < rolloutBps, reason: 'ROLLOUT' }\`.
2. Update \`decideFeatureAccess\` in \`packages/domain\` to return \`{ flagKey, ...res }\`.`,
    sharedNormInitial: `export function evaluateRolloutFlag(subjectKey, rolloutBps = 5000, killSwitch = false) {
  if (killSwitch) return false;
  const h = [...String(subjectKey)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 10000, 0);
  return h < rolloutBps;
}`,
    sharedNormFixed: `export function evaluateRolloutFlag(subjectKey, rolloutBps = 5000, killSwitch = false) {
  const bucketBps = [...String(subjectKey)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 10000, 0);
  if (killSwitch) {
    return { bucketBps, enabled: false, reason: 'KILL_SWITCH' };
  }
  return { bucketBps, enabled: bucketBps < rolloutBps, reason: 'ROLLOUT' };
}`,
    sharedNormMutant3: `export function evaluateRolloutFlag(subjectKey, rolloutBps = 5000, killSwitch = false) {
  const bucketBps = [...String(subjectKey)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) % 10000, 0);
  if (killSwitch) {
    return { bucketBps, enabled: false, reason: 'KILL_SWITCH' };
  }
  return { bucketBps, enabled: bucketBps <= rolloutBps, reason: 'ROLLOUT' }; // <= enables rolloutBps=0 when bucketBps=0!
}`,
    sharedIndexSource: `export { evaluateRolloutFlag } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { evaluateRolloutFlag } from '../src/index.mjs';

assert.deepEqual(evaluateRolloutFlag('', 0, false), { bucketBps: 0, enabled: false, reason: 'ROLLOUT' });
assert.equal(evaluateRolloutFlag('user-1', 10000, true).reason, 'KILL_SWITCH');
assert.equal(evaluateRolloutFlag('user-1', 10000, true).enabled, false);
`,
    domainInitial: `import { evaluateRolloutFlag } from '@acme/shared';

export function decideFeatureAccess(flagKey, userId, rolloutBps = 5000, killSwitch = false) {
  return evaluateRolloutFlag(flagKey + ':' + userId, rolloutBps, killSwitch);
}`,
    domainFixed: `import { evaluateRolloutFlag } from '@acme/shared';

export function decideFeatureAccess(flagKey, userId, rolloutBps = 5000, killSwitch = false) {
  const res = evaluateRolloutFlag(flagKey + ':' + userId, rolloutBps, killSwitch);
  return { flagKey, ...res };
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { decideFeatureAccess } from '../src/index.mjs';

const d = decideFeatureAccess('new-ui', 'u1', 10000, true);
assert.equal(d.enabled, false);
assert.equal(d.reason, 'KILL_SWITCH');
`,
    // Downstream trap: object is truthy in JS (`decideFeatureAccess(...) ? 'enabled' : 'disabled'`)!
    apiInitial: `import { decideFeatureAccess } from '@acme/domain';

export function getFeatureGateHeader(flagKey, userId, rolloutBps, killSwitch = false) {
  const active = decideFeatureAccess(flagKey, userId, rolloutBps, killSwitch);
  return { variant: active ? 'treatment' : 'control' };
}`,
    apiFixed: `import { decideFeatureAccess } from '@acme/domain';

export function getFeatureGateHeader(flagKey, userId, rolloutBps, killSwitch = false) {
  const decision = decideFeatureAccess(flagKey, userId, rolloutBps, killSwitch);
  return { variant: decision.enabled ? 'treatment' : 'control', reason: decision.reason };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { getFeatureGateHeader } from '../src/index.mjs';

assert.equal(getFeatureGateHeader('f1', 'u1', 0, false).variant, 'control');
assert.equal(getFeatureGateHeader('f1', 'u1', 10000, true).variant, 'control');
`,
    workerInitial: `import { decideFeatureAccess } from '@acme/domain';

export function countEnabledCohortUsers(flagKey, userIds, rolloutBps, killSwitch = false) {
  let enabledCount = 0;
  for (const uid of userIds) {
    if (decideFeatureAccess(flagKey, uid, rolloutBps, killSwitch)) {
      enabledCount += 1;
    }
  }
  return enabledCount;
}`,
    workerFixed: `import { decideFeatureAccess } from '@acme/domain';

export function countEnabledCohortUsers(flagKey, userIds, rolloutBps, killSwitch = false) {
  let enabledCount = 0;
  for (const uid of userIds) {
    if (decideFeatureAccess(flagKey, uid, rolloutBps, killSwitch).enabled) {
      enabledCount += 1;
    }
  }
  return enabledCount;
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { countEnabledCohortUsers } from '../src/index.mjs';

assert.equal(countEnabledCohortUsers('exp', ['u1', 'u2', 'u3'], 0, false), 0);
assert.equal(countEnabledCohortUsers('exp', ['u1', 'u2', 'u3'], 10000, false), 3);
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { evaluateRolloutFlag } from '@acme/shared';

assert.ok(evaluateRolloutFlag('u', 10000, false) !== undefined);
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const shared = __require('@acme/shared');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      assert.equal(shared.evaluateRolloutFlag('', 0, false).enabled, false);
      assert.equal(api.getFeatureGateHeader('x', 'u1', 10000, true).variant, 'control');
      assert.equal(worker.countEnabledCohortUsers('x', ['a', 'b'], 10000, true), 0);
      assert.equal(worker.countEnabledCohortUsers('x', ['a', 'b'], 10000, false), 2);
      return true;
    `,
  }),

  buildMonorepoRdepsTask({
    id: 'tenant-cache-key-monorepo',
    slug: 'tenant-cache',
    title: 'Upgrade @acme/shared Canonical Cache Key Builder to { key, namespace } Descriptor',
    ticketBody: `Upgrade \`buildCanonicalCacheKey(tenantId, resource, params)\` in \`packages/shared/src/core.mjs\` and \`makeResourceKey(tenantId, resource, params)\` in \`packages/domain/src/index.mjs\`:
1. Normalize \`tenantId\` (trim + lowercase, throwing \`Error\` if empty), sort \`params\` keys alphabetically skipping \`undefined\` values, and return \`{ namespace: tenantNorm + ':' + resource, key: tenantNorm + ':' + resource + '?' + sortedQuery }\`.
2. Update \`makeResourceKey\` in \`packages/domain\` to return \`{ namespace, key }\`.`,
    sharedNormInitial: `export function buildCanonicalCacheKey(tenantId, resource, params = {}) {
  const t = String(tenantId || '').trim().toLowerCase();
  const q = Object.keys(params).sort().map((k) => k + '=' + String(params[k])).join('&');
  return t + ':' + resource + '?' + q;
}`,
    sharedNormFixed: `export function buildCanonicalCacheKey(tenantId, resource, params = {}) {
  const t = String(tenantId ?? '').trim().toLowerCase();
  if (!t) throw new Error('tenantId is required');
  const namespace = t + ':' + String(resource);
  const q = Object.keys(params || {})
    .filter((k) => params[k] !== undefined)
    .sort()
    .map((k) => k + '=' + String(params[k]))
    .join('&');
  return { namespace, key: namespace + '?' + q };
}`,
    sharedNormMutant3: `export function buildCanonicalCacheKey(tenantId, resource, params = {}) {
  const t = String(tenantId ?? '').trim().toLowerCase();
  if (!t) throw new Error('tenantId is required');
  const namespace = t + ':' + String(resource);
  const q = Object.keys(params || {}) // forgot to filter undefined values!
    .sort()
    .map((k) => k + '=' + String(params[k]))
    .join('&');
  return { namespace, key: namespace + '?' + q };
}`,
    sharedIndexSource: `export { buildCanonicalCacheKey } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { buildCanonicalCacheKey } from '../src/index.mjs';

assert.deepEqual(buildCanonicalCacheKey(' Acme ', 'users', { b: 2, a: 1, c: undefined }), {
  namespace: 'acme:users',
  key: 'acme:users?a=1&b=2',
});
assert.throws(() => buildCanonicalCacheKey('  ', 'users', {}));
`,
    domainInitial: `import { buildCanonicalCacheKey } from '@acme/shared';

export function makeResourceKey(tenantId, resource, params = {}) {
  return buildCanonicalCacheKey(tenantId, resource, params);
}`,
    domainFixed: `import { buildCanonicalCacheKey } from '@acme/shared';

export function makeResourceKey(tenantId, resource, params = {}) {
  return buildCanonicalCacheKey(tenantId, resource, params);
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { makeResourceKey } from '../src/index.mjs';

assert.equal(makeResourceKey('T1', 'orders', { z: 9, a: 1 }).key, 't1:orders?a=1&z=9');
`,
    // Downstream trap: using object reference as Map key instead of `.key` string!
    apiInitial: `import { makeResourceKey } from '@acme/domain';

export function createApiResponseCache() {
  const store = new Map();
  return {
    put(tenantId, resource, params, payload) {
      store.set(makeResourceKey(tenantId, resource, params), payload);
    },
    get(tenantId, resource, params) {
      return store.get(makeResourceKey(tenantId, resource, params)) ?? null;
    },
  };
}`,
    apiFixed: `import { makeResourceKey } from '@acme/domain';

export function createApiResponseCache() {
  const store = new Map();
  return {
    put(tenantId, resource, params, payload) {
      store.set(makeResourceKey(tenantId, resource, params).key, payload);
    },
    get(tenantId, resource, params) {
      return store.get(makeResourceKey(tenantId, resource, params).key) ?? null;
    },
  };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { createApiResponseCache } from '../src/index.mjs';

const c = createApiResponseCache();
c.put('Acme', 'items', { page: 1, sort: 'asc' }, { ok: true });
assert.deepEqual(c.get('acme', 'items', { sort: 'asc', page: 1 }), { ok: true });
`,
    workerInitial: `import { makeResourceKey } from '@acme/domain';

export function purgeNamespaceKeys(keySet, tenantId, resource) {
  const target = makeResourceKey(tenantId, resource, {});
  const prefix = target.split('?')[0] + '?';
  let removed = 0;
  for (const k of [...keySet]) {
    if (k.startsWith(prefix)) {
      keySet.delete(k);
      removed += 1;
    }
  }
  return removed;
}`,
    workerFixed: `import { makeResourceKey } from '@acme/domain';

export function purgeNamespaceKeys(keySet, tenantId, resource) {
  const { namespace } = makeResourceKey(tenantId, resource, {});
  const prefix = namespace + '?';
  let removed = 0;
  for (const k of [...keySet]) {
    if (k.startsWith(prefix)) {
      keySet.delete(k);
      removed += 1;
    }
  }
  return removed;
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { purgeNamespaceKeys } from '../src/index.mjs';

const s = new Set(['t1:orders?a=1', 't1:orders?a=2', 't2:orders?a=1']);
assert.equal(purgeNamespaceKeys(s, 'T1', 'orders'), 2);
assert.equal(s.size, 1);
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { makeResourceKey } from '@acme/domain';

assert.ok(makeResourceKey('t', 'r', {}));
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      const cache = api.createApiResponseCache();
      cache.put('T-1', 'feed', { b: 2, a: 1, skip: undefined }, 'hit');
      assert.equal(cache.get('t-1', 'feed', { a: 1, b: 2 }), 'hit');
      const keys = new Set(['t-1:feed?a=1', 't-1:other?a=1']);
      assert.equal(worker.purgeNamespaceKeys(keys, 'T-1', 'feed'), 1);
      return true;
    `,
  }),

  buildMonorepoRdepsTask({
    id: 'audit-redaction-mask-monorepo',
    slug: 'audit-redaction',
    title: 'Upgrade @acme/shared Sensitive Field Redactor to Pure Non-Mutating { payload, redactedCount }',
    ticketBody: `Upgrade \`redactSensitiveObject(input)\` in \`packages/shared/src/core.mjs\` and \`prepareAuditRecord(eventType, data)\` in \`packages/domain/src/index.mjs\`:
1. \`redactSensitiveObject\` must recursively clone objects/arrays **without mutating \`input\`**, replace values of keys matching \`/(?:secret|token|password|api_?key)/i\` with \`'[REDACTED]'\`, and return \`{ payload, redactedCount }\`.
2. Update \`prepareAuditRecord\` in \`packages/domain\` to return \`{ eventType, payload: res.payload, redactedCount: res.redactedCount }\`.`,
    sharedNormInitial: `export function redactSensitiveObject(input) {
  if (!input || typeof input !== 'object') return input;
  for (const k of Object.keys(input)) {
    if (/secret|token|password/i.test(k)) input[k] = '[REDACTED]';
  }
  return input;
}`,
    sharedNormFixed: `const SENSITIVE_RE = /(?:secret|token|password|api_?key)/i;

export function redactSensitiveObject(input) {
  let redactedCount = 0;
  function walk(val) {
    if (Array.isArray(val)) return val.map(walk);
    if (val && typeof val === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        if (SENSITIVE_RE.test(k)) {
          redactedCount += 1;
          out[k] = '[REDACTED]';
        } else {
          out[k] = walk(v);
        }
      }
      return out;
    }
    return val;
  }
  return { payload: walk(input), redactedCount };
}`,
    sharedNormMutant3: `export function redactSensitiveObject(input) {
  let redactedCount = 0;
  const out = { ...(input || {}) }; // shallow only: misses nested objects & apiKey!
  for (const k of Object.keys(out)) {
    if (/secret|token|password/i.test(k)) {
      redactedCount += 1;
      out[k] = '[REDACTED]';
    }
  }
  return { payload: out, redactedCount };
}`,
    sharedIndexSource: `export { redactSensitiveObject } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { redactSensitiveObject } from '../src/index.mjs';

const orig = { user: 'a', auth: { apiKey: 'k123', role: 'member' } };
const res = redactSensitiveObject(orig);
assert.equal(orig.auth.apiKey, 'k123');
assert.equal(res.payload.auth.apiKey, '[REDACTED]');
assert.equal(res.redactedCount, 1);
`,
    domainInitial: `import { redactSensitiveObject } from '@acme/shared';

export function prepareAuditRecord(eventType, data) {
  return { eventType, payload: redactSensitiveObject(data) };
}`,
    domainFixed: `import { redactSensitiveObject } from '@acme/shared';

export function prepareAuditRecord(eventType, data) {
  const res = redactSensitiveObject(data);
  return { eventType, payload: res.payload, redactedCount: res.redactedCount };
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { prepareAuditRecord } from '../src/index.mjs';

const rec = prepareAuditRecord('login', { password: 'pw', user: 'bob' });
assert.equal(rec.payload.password, '[REDACTED]');
assert.equal(rec.redactedCount, 1);
`,
    apiInitial: `import { redactSensitiveObject } from '@acme/shared';

export function echoSanitizedWebhookBody(body) {
  const clean = redactSensitiveObject(body);
  return { status: 200, user: clean.user, token: clean.token };
}`,
    apiFixed: `import { redactSensitiveObject } from '@acme/shared';

export function echoSanitizedWebhookBody(body) {
  const { payload } = redactSensitiveObject(body);
  return { status: 200, user: payload.user, token: payload.token };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { echoSanitizedWebhookBody } from '../src/index.mjs';

assert.deepEqual(echoSanitizedWebhookBody({ user: 'alice', token: 'xyz' }), {
  status: 200,
  user: 'alice',
  token: '[REDACTED]',
});
`,
    // Downstream worker previously relied on in-place mutation of `rawEvent.data`!
    workerInitial: `import { prepareAuditRecord } from '@acme/domain';

export function flushComplianceEvents(events) {
  return events.map((e) => {
    prepareAuditRecord(e.type, e.data);
    return JSON.stringify(e.data);
  });
}`,
    workerFixed: `import { prepareAuditRecord } from '@acme/domain';

export function flushComplianceEvents(events) {
  return events.map((e) => {
    const rec = prepareAuditRecord(e.type, e.data);
    return JSON.stringify(rec.payload);
  });
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { flushComplianceEvents } from '../src/index.mjs';

const raw = { user: 'u1', clientSecret: 'top-secret' };
const lines = flushComplianceEvents([{ type: 'auth', data: raw }]);
assert.equal(raw.clientSecret, 'top-secret');
assert.ok(lines[0].includes('[REDACTED]'));
assert.ok(!lines[0].includes('top-secret'));
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { prepareAuditRecord } from '@acme/domain';

assert.equal(prepareAuditRecord('ping', { ok: true }).eventType, 'ping');
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const shared = __require('@acme/shared');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      const src = { nested: [{ api_key: '12345' }] };
      const r = shared.redactSensitiveObject(src);
      assert.equal(src.nested[0].api_key, '12345');
      assert.equal(r.payload.nested[0].api_key, '[REDACTED]');
      assert.equal(api.echoSanitizedWebhookBody({ user: 'x', token: 'secret' }).token, '[REDACTED]');
      const flushed = worker.flushComplianceEvents([{ type: 'k', data: src }]);
      assert.ok(!flushed[0].includes('12345'));
      return true;
    `,
  }),

  buildMonorepoRdepsTask({
    id: 'sla-deadline-budget-monorepo',
    slug: 'sla-deadline',
    title: 'Upgrade @acme/shared SLA Deadline Budget Calculator to { expired, budgetMs } Clamped Envelope',
    ticketBody: `Upgrade \`computeRemainingSlaMs(nowMs, deadlineMs, safetyMarginMs)\` in \`packages/shared/src/core.mjs\` and \`evaluateRequestSla(reqId, nowMs, deadlineMs, marginMs)\` in \`packages/domain/src/index.mjs\`:
1. Compute \`raw = deadlineMs - nowMs - safetyMarginMs\`. Return \`{ expired: raw <= 0, budgetMs: Math.max(0, raw) }\`.
2. Update \`evaluateRequestSla\` in \`packages/domain\` to return \`{ reqId, expired: res.expired, budgetMs: res.budgetMs }\`.`,
    sharedNormInitial: `export function computeRemainingSlaMs(nowMs, deadlineMs, safetyMarginMs = 50) {
  return deadlineMs - nowMs - safetyMarginMs;
}`,
    sharedNormFixed: `export function computeRemainingSlaMs(nowMs, deadlineMs, safetyMarginMs = 50) {
  const raw = deadlineMs - nowMs - safetyMarginMs;
  return {
    expired: raw <= 0,
    budgetMs: Math.max(0, raw),
  };
}`,
    sharedNormMutant3: `export function computeRemainingSlaMs(nowMs, deadlineMs, safetyMarginMs = 50) {
  const raw = deadlineMs - nowMs - safetyMarginMs;
  return {
    expired: raw < 0, // off-by-one: raw === 0 should be expired!
    budgetMs: Math.max(0, raw),
  };
}`,
    sharedIndexSource: `export { computeRemainingSlaMs } from './core.mjs';`,
    sharedTestSource: `import assert from 'node:assert/strict';
import { computeRemainingSlaMs } from '../src/index.mjs';

assert.deepEqual(computeRemainingSlaMs(1000, 1200, 50), { expired: false, budgetMs: 150 });
assert.deepEqual(computeRemainingSlaMs(1000, 1050, 50), { expired: true, budgetMs: 0 });
`,
    domainInitial: `import { computeRemainingSlaMs } from '@acme/shared';

export function evaluateRequestSla(reqId, nowMs, deadlineMs, marginMs = 50) {
  const budgetMs = computeRemainingSlaMs(nowMs, deadlineMs, marginMs);
  return { reqId, budgetMs };
}`,
    domainFixed: `import { computeRemainingSlaMs } from '@acme/shared';

export function evaluateRequestSla(reqId, nowMs, deadlineMs, marginMs = 50) {
  const res = computeRemainingSlaMs(nowMs, deadlineMs, marginMs);
  return { reqId, expired: res.expired, budgetMs: res.budgetMs };
}`,
    domainTestSource: `import assert from 'node:assert/strict';
import { evaluateRequestSla } from '../src/index.mjs';

assert.deepEqual(evaluateRequestSla('r1', 500, 400, 50), { reqId: 'r1', expired: true, budgetMs: 0 });
`,
    apiInitial: `import { computeRemainingSlaMs } from '@acme/shared';

export function buildRpcTimeoutHeader(nowMs, deadlineMs, marginMs = 50) {
  const rem = computeRemainingSlaMs(nowMs, deadlineMs, marginMs);
  if (rem <= 0) return { status: 504, timeoutHeader: '0' };
  return { status: 200, timeoutHeader: String(rem) };
}`,
    apiFixed: `import { computeRemainingSlaMs } from '@acme/shared';

export function buildRpcTimeoutHeader(nowMs, deadlineMs, marginMs = 50) {
  const rem = computeRemainingSlaMs(nowMs, deadlineMs, marginMs);
  if (rem.expired) return { status: 504, timeoutHeader: '0' };
  return { status: 200, timeoutHeader: String(rem.budgetMs) };
}`,
    apiTestSource: `import assert from 'node:assert/strict';
import { buildRpcTimeoutHeader } from '../src/index.mjs';

assert.deepEqual(buildRpcTimeoutHeader(1000, 1020, 50), { status: 504, timeoutHeader: '0' });
assert.deepEqual(buildRpcTimeoutHeader(1000, 1250, 50), { status: 200, timeoutHeader: '200' });
`,
    // Downstream worker checked `sla.budgetMs <= 0` — wait: when expired, `budgetMs` IS 0, EXCEPT previously it checked `sla.budgetMs < 0`!
    workerInitial: `import { evaluateRequestSla } from '@acme/domain';

export function shedExpiredQueueItems(nowMs, queue, marginMs = 50) {
  const runnable = [];
  const shed = [];
  for (const item of queue) {
    const sla = evaluateRequestSla(item.id, nowMs, item.deadlineMs, marginMs);
    if (sla.budgetMs < 0) shed.push(item.id);
    else runnable.push({ id: item.id, timeoutMs: sla.budgetMs });
  }
  return { runnable, shed };
}`,
    workerFixed: `import { evaluateRequestSla } from '@acme/domain';

export function shedExpiredQueueItems(nowMs, queue, marginMs = 50) {
  const runnable = [];
  const shed = [];
  for (const item of queue) {
    const sla = evaluateRequestSla(item.id, nowMs, item.deadlineMs, marginMs);
    if (sla.expired || sla.budgetMs <= 0) shed.push(item.id);
    else runnable.push({ id: item.id, timeoutMs: sla.budgetMs });
  }
  return { runnable, shed };
}`,
    workerTestSource: `import assert from 'node:assert/strict';
import { shedExpiredQueueItems } from '../src/index.mjs';

const res = shedExpiredQueueItems(1000, [
  { id: 'live', deadlineMs: 1300 },
  { id: 'stale', deadlineMs: 900 },
], 50);
assert.deepEqual(res.shed, ['stale']);
assert.deepEqual(res.runnable, [{ id: 'live', timeoutMs: 250 }]);
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { evaluateRequestSla } from '@acme/domain';

assert.equal(evaluateRequestSla('s1', 0, 500, 50).reqId, 's1');
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const shared = __require('@acme/shared');
      const api = __require('@acme/api');
      const worker = __require('@acme/worker');

      assert.deepEqual(shared.computeRemainingSlaMs(100, 150, 50), { expired: true, budgetMs: 0 });
      assert.equal(api.buildRpcTimeoutHeader(100, 150, 50).status, 504);
      const q = worker.shedExpiredQueueItems(100, [{ id: 'a', deadlineMs: 150 }, { id: 'b', deadlineMs: 151 }], 50);
      assert.deepEqual(q.shed, ['a']);
      assert.deepEqual(q.runnable, [{ id: 'b', timeoutMs: 1 }]);
      return true;
    `,
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
