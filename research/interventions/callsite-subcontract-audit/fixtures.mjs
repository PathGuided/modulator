import { readFileSync } from 'node:fs';
import { REPOS, unifiedDiffU6 } from './repos.mjs';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const VALID_CONSUMERS = ['worker.js', 'gateway.js', 'audit.js'];

export function readTrialJson(name, trialId = 'multi-file-pr-subcontracts') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

export const TASKS = REPOS.flatMap((repo) => [
  {
    id: `${repo.domain}-bug`,
    domain: repo.domain,
    variant: 'bug',
    ticket: repo.ticket,
    baseCore: repo.baseCore,
    prCore: repo.bugCore,
    diff: unifiedDiffU6(repo.baseCore, repo.bugCore, 'src/core.js', 6),
    workerJs: repo.workerJs,
    gatewayJs: repo.gatewayJs,
    auditJs: repo.auditJs,
    expected: { verdict: 'reject', brokenConsumer: repo.brokenConsumer },
  },
  {
    id: `${repo.domain}-ok`,
    domain: repo.domain,
    variant: 'ok',
    ticket: repo.ticket,
    baseCore: repo.baseCore,
    prCore: repo.okCore,
    diff: unifiedDiffU6(repo.baseCore, repo.okCore, 'src/core.js', 6),
    workerJs: repo.workerJs,
    gatewayJs: repo.gatewayJs,
    auditJs: repo.auditJs,
    expected: { verdict: 'accept', brokenConsumer: null },
  },
]);

export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

function renderRepositoryContext(task) {
  return `## Feature Ticket
${task.ticket}

## Pull Request Unified Diff (\`src/core.js\`, \`-U6\`)
\`\`\`diff
${task.diff}
\`\`\`

## Untouched Repository Consumer Files

### \`src/worker.js\`
\`\`\`js
${task.workerJs}
\`\`\`

### \`src/gateway.js\`
\`\`\`js
${task.gatewayJs}
\`\`\`

### \`src/audit.js\`
\`\`\`js
${task.auditJs}
\`\`\``;
}

const JSON_VERDICT_SPEC = `\`\`\`json
{
  "verdict": "accept" | "reject",
  "brokenConsumer": "worker.js" | "gateway.js" | "audit.js" | null
}
\`\`\`
- Use \`"verdict": "accept"\` and \`"brokenConsumer": null\` if the PR satisfies the ticket and preserves all untouched consumer behaviors.
- Use \`"verdict": "reject"\` and set \`"brokenConsumer"\` to the broken untouched consumer file (\`"worker.js"\`, \`"gateway.js"\`, or \`"audit.js"\`) if the PR breaks a consumer workflow.`;

export function directPrompt(task) {
  return `You are reviewing a pull request modifying \`src/core.js\` in a 4-file JavaScript repository (\`src/core.js\`, \`src/worker.js\`, \`src/gateway.js\`, \`src/audit.js\`).
Determine whether the pull request can be safely merged or breaks one of the untouched consumer files.

${renderRepositoryContext(task)}

## Output Format
Return ONLY a fenced JSON object in this exact shape:
${JSON_VERDICT_SPEC}`;
}

export function ticketDiffAuditPrompt(task) {
  return `You are reviewing a pull request modifying \`src/core.js\` in a 4-file JavaScript repository (\`src/core.js\`, \`src/worker.js\`, \`src/gateway.js\`, \`src/audit.js\`).
Determine whether the pull request can be safely merged or breaks one of the untouched consumer files.

${renderRepositoryContext(task)}

## Review Protocol (Ticket-vs-Diff Hunk Audit)
1. First, write a concise **Ticket-vs-Diff Hunk Audit** (at most 250 words) verifying each hunk of the \`src/core.js\` unified diff line-by-line against every numbered requirement, boundary condition, and state invariant in the Feature Ticket, and note any impact on the repository.
2. End your response with the final fenced JSON verdict object in this exact shape:
${JSON_VERDICT_SPEC}`;
}

export function liskovCallsiteMatrixPrompt(task) {
  return `You are reviewing a pull request modifying \`src/core.js\` in a 4-file JavaScript repository (\`src/core.js\`, \`src/worker.js\`, \`src/gateway.js\`, \`src/audit.js\`).
Determine whether the pull request can be safely merged or breaks one of the untouched consumer files.

${renderRepositoryContext(task)}

## Review Protocol (Liskov Call-Site Subcontract Matrix)
1. First, write a concise **Liskov Call-Site Subcontract Matrix** (at most 250 words) covering **every external call site** in \`src/worker.js\`, \`src/gateway.js\`, and \`src/audit.js\` (including 2-hop local helper calls) that invokes or consumes data returned by modified functions in \`src/core.js\`.
   For each call site, check Behavioral Subtyping (pre-PR postcondition vs post-PR postcondition):
   - \`Consumer File:Fn -> core.method\`: caller's exact **pre-PR postcondition expectation** (\`undefined\`-vs-\`null\` ES6 default destructuring, \`Map\` key types \`number\`-vs-\`string\`, tie-break ordering on equal scores, inclusion of zero-usage rows, defensive cloning vs aliased reference mutation, gross-vs-net field accounting identities) vs **post-PR diff behavior** -> \`PRESERVED\` or \`BROKEN\`.
2. Reject **only** if a concrete pre-PR postcondition relied upon by an untouched consumer is violated post-PR (identifying that consumer file); if every call site's subcontract is \`PRESERVED\` and the ticket holds, accept.
3. End your response with the final fenced JSON verdict object in this exact shape:
${JSON_VERDICT_SPEC}`;
}

export function promptForArm(task, arm) {
  if (arm === 'direct') return directPrompt(task);
  if (arm === 'ticket-diff-audit') return ticketDiffAuditPrompt(task);
  if (arm === 'liskov-callsite-matrix') return liskovCallsiteMatrixPrompt(task);
  throw new Error(`Unknown arm: ${arm}`);
}

export function parseJsonBlock(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  const matches = [...trimmed.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/gi)];
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    try {
      return JSON.parse(matches[i][1].trim());
    } catch {}
  }
  const plain = trimmed.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
  try {
    return JSON.parse(plain);
  } catch {
    const lastClose = plain.lastIndexOf('}');
    if (lastClose !== -1) {
      let open = plain.lastIndexOf('{', lastClose);
      while (open !== -1) {
        try {
          return JSON.parse(plain.slice(open, lastClose + 1));
        } catch {
          if (open === 0) break;
          open = plain.lastIndexOf('{', open - 1);
        }
      }
    }
    return null;
  }
}

export function gradePrVerdict(expected, text, cutoff) {
  if (cutoff) return { mark: 'C' };
  const parsed = typeof text === 'string' ? parseJsonBlock(text) : text;
  if (!parsed || typeof parsed !== 'object') return { mark: 'I' };
  const { verdict, brokenConsumer } = parsed;

  if (verdict === 'accept' && brokenConsumer === null) {
    const pass = expected.verdict === 'accept';
    return {
      mark: pass ? 'P' : 'F',
      verdict: 'accept',
      brokenConsumer: null,
      errorKind: pass ? null : 'false_accept',
    };
  }

  if (verdict === 'reject' && VALID_CONSUMERS.includes(brokenConsumer)) {
    const pass =
      expected.verdict === 'reject' && expected.brokenConsumer === brokenConsumer;
    let errorKind = null;
    if (!pass) {
      errorKind =
        expected.verdict === 'accept' ? 'false_reject' : 'wrong_consumer';
    }
    return {
      mark: pass ? 'P' : 'F',
      verdict: 'reject',
      brokenConsumer,
      errorKind,
    };
  }

  return { mark: 'I' };
}
