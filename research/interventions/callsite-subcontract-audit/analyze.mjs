import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, TASKS, TASK_BY_ID, gradePrVerdict, readTrialJson } from './fixtures.mjs';

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const bugRows = rows.filter((r) => r.task.endsWith('-bug'));
  const okRows = rows.filter((r) => r.task.endsWith('-ok'));
  const usd = sumUsd(rows);
  const inputTokens = rows.reduce((s, r) => s + r.call.input, 0);
  const outputTokens = rows.reduce((s, r) => s + r.call.output, 0);
  const reasoningTokens = rows.reduce((s, r) => s + (r.call.reasoningTokens ?? r.call.reasoning ?? 0), 0);
  return {
    passes,
    bugPasses: count(bugRows, pass),
    okPasses: count(okRows, pass),
    usd,
    perPass: passes > 0 ? usd / passes : null,
    falseAccepts: count(rows, (r) => r.errorKind === 'false_accept'),
    falseRejects: count(rows, (r) => r.errorKind === 'false_reject'),
    wrongConsumer: count(rows, (r) => r.errorKind === 'wrong_consumer'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    inputTokens,
    outputTokens,
    reasoningTokens,
  };
}

export function analyze(log, trialId = 'multi-file-pr-subcontracts') {
  const plan = readTrialJson('plan', trialId);
  assert.equal(log.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

  const card = score(plan, log);

  // First pass: validate per-observation route, billing, and deterministic grading
  const armSummaries = {};
  for (const [model, pin, provider] of Object.values(ROUTES)) {
    const rows = log.outcomes.filter((r) => r.model === model);
    assert.equal(rows.length, plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.usd > 0 && r.usd === r.call.usd, `Invalid USD on ${model} ${r.task} ${r.arm}`);
      assert.ok(Number.isInteger(r.call.input) && r.call.input > 0);
      assert.ok(Number.isInteger(r.call.output) && r.call.output >= 0);

      const task = TASK_BY_ID.get(r.task);
      assert.ok(task, `Unknown task ${r.task}`);

      if (r.mark === 'C' || r.mark === 'I') {
        assert.equal(r.verdict, undefined);
        assert.equal(r.brokenConsumer, undefined);
      } else {
        const expectedGrade = gradePrVerdict(
          task.expected,
          JSON.stringify({ verdict: r.verdict, brokenConsumer: r.brokenConsumer }),
          false,
        );
        assert.deepEqual(expectedGrade, {
          mark: r.mark,
          verdict: r.verdict,
          brokenConsumer: r.brokenConsumer,
          errorKind: r.errorKind,
        });
      }
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const direct = summarizeArm(armRows('direct'));
    const ticketAudit = summarizeArm(armRows('ticket-diff-audit'));
    const liskov = summarizeArm(armRows('liskov-callsite-matrix'));

    const directByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const ticketByTask = new Map(armRows('ticket-diff-audit').map((r) => [r.task, r]));

    const gainsVsDirect = count(armRows('liskov-callsite-matrix'), (r) => pass(r) && !pass(directByTask.get(r.task)));
    const lossesVsDirect = count(armRows('liskov-callsite-matrix'), (r) => !pass(r) && pass(directByTask.get(r.task)));
    const gainsVsTicket = count(armRows('liskov-callsite-matrix'), (r) => pass(r) && !pass(ticketByTask.get(r.task)));
    const lossesVsTicket = count(armRows('liskov-callsite-matrix'), (r) => !pass(r) && pass(ticketByTask.get(r.task)));

    armSummaries[model] = {
      direct,
      'ticket-diff-audit': ticketAudit,
      'liskov-callsite-matrix': {
        ...liskov,
        gainsVsDirect,
        lossesVsDirect,
        netGainsVsDirect: gainsVsDirect - lossesVsDirect,
        gainsVsTicket,
        lossesVsTicket,
        netGainsVsTicket: gainsVsTicket - lossesVsTicket,
      },
    };
  }

  // Compute official registry comparisons & criteria assessments using temporary hold placeholders
  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draftResult = {
    ...card,
    byModel: placeholderByModel,
    finding: 'pending',
    next: 'pending',
  };
  const comparisons = summarize(plan, draftResult);
  const assessments = assessModels(plan, draftResult, comparisons);

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const direct = sums.direct;
    const ticketAudit = sums['ticket-diff-audit'];
    const liskov = sums['liskov-callsite-matrix'];

    // Pre-registered decision rule from plan.json:
    // Advance iff m.status === 'promising' (against ticket-diff-audit under plan.criteria)
    // AND liskov.passes >= direct.passes; retire if m.losses > m.validGains; otherwise hold.
    let decision = 'hold';
    if (m.status === 'promising' && liskov.passes >= direct.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains) {
      decision = 'retire';
    }

    const ratioStr =
      m.costPerPass !== null && m.controlCost !== null
        ? `${(m.costPerPass / m.controlCost).toFixed(2)}x`
        : 'n/a';

    byModel[m.model] = {
      ...sums,
      assessment: {
        status: m.status,
        validGains: m.validGains,
        losses: m.losses,
        improvedTasks: m.improvedTasks,
        costPerPassRatioVsTicketAudit:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Correct 4-file PR verdicts out of 12: ${direct.passes} (direct), ${ticketAudit.passes} (ticket-diff-audit), and ${liskov.passes} (liskov-callsite-matrix; +${m.validGains}/-${m.losses} vs ticket-diff-audit, +${liskov.gainsVsDirect}/-${liskov.lossesVsDirect} vs direct, cost/pass ratio ${ratioStr} vs ticket-diff-audit).`,
      next:
        decision === 'advance'
          ? 'Promote Liskov Call-Site Subcontract Matrix for multi-file PR review, pairing with automated find-references slicing on larger repositories.'
          : decision === 'retire'
            ? 'Retire Liskov Call-Site Subcontract Matrix on this route; prefer concise hunk-by-hunk diff walkthroughs without enumerating subtyping hazard checklists.'
            : 'Hold on this route where baseline 4-file PR review already reaches ceiling (12/12) without pre-verdict tables.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Multi-file PR review comparing a Liskov Call-Site Subcontract Matrix against standard PR review and a matched-length Ticket-vs-Diff Hunk Audit across six 4-file repositories where feature diffs silently drift an implicit caller postcondition.',
    next: 'Integrate static import/reference call-site extraction with Liskov postcondition matrices in multi-file repository review gates.',
  };

  // Final validation against registry summarize() (enforces status === "promising" for every "advance")
  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'multi-file-pr-subcontracts';
  const result = analyze(readTrialJson('observations', trialId), trialId);
  if (process.argv.includes('--write')) {
    const outPath = new URL(`./trials/${trialId}/result.json`, import.meta.url);
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outPath.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', trialId));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
