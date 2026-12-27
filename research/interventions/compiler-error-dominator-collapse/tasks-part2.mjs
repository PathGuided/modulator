function buildThreeTierTask({
  id,
  rootCorePath,
  rootCoreBroken,
  rootCoreFixed,
  rootCoreMutantBrokenBoundary,
  rootCoreProbe,
  rootContractPath,
  tier1ContractRel,
  rootContractBroken,
  rootContractFixed,
  rootContractProbe,
  tier2Path,
  tier2ImportRel,
  tier2Code,
  tier2SymptomBandaid,
  consumers,
  consumerProbeSampleArg,
  consumerExpectedCheckExpr,
  oracleScript,
}) {
  const files = {
    [rootCorePath]: rootCoreBroken,
    [rootContractPath]: rootContractBroken,
    [tier2Path]: tier2Code,
  };
  const probes = {
    [rootCorePath]: [rootCoreProbe],
    [rootContractPath]: [rootContractProbe],
  };
  const consumerPaths = [];
  for (const [cPath, fnName, tier2Fn] of consumers) {
    consumerPaths.push(cPath);
    files[cPath] = `import { ${tier2Fn} } from '${tier2ImportRel}';

export function ${fnName}(input) {
  const r = ${tier2Fn}(input);
  return {
    primary: r.primary,
    secondary: r.secondary,
    total: r.total,
    ok: r.ok,
  };
}
`;
    probes[cPath] = [
      `const errs = [];
       try {
         const out = __entry.${fnName}(${consumerProbeSampleArg});
         if (!(${consumerExpectedCheckExpr})) {
           for (let ln = 4; ln <= 10; ln++) {
             errs.push("${cPath}:" + ln + ":12 - error TS2339: Downstream contract property mismatch on '${tier2Fn}' from '${tier2ImportRel}'.");
           }
         }
       } catch {
         for (let ln = 4; ln <= 11; ln++) {
           errs.push("${cPath}:" + ln + ":12 - error TS2339: Cascade type resolution failure on '${tier2Fn}' imported from '${tier2ImportRel}'.");
         }
       }
       return errs;`,
    ];
  }

  return {
    id,
    files,
    probes,
    rootCorePath,
    rootContractPath,
    tier1ContractRel,
    tier2Path,
    tier2ImportRel,
    consumerPaths,
    oracleScript,
    referencePatch: {
      [rootCorePath]: rootCoreFixed,
      [rootContractPath]: rootContractFixed,
    },
    mutants: [
      {
        name: 'mutant1_tier2_symptom_bandaid',
        patch: { [tier2Path]: tier2SymptomBandaid },
      },
      {
        name: 'mutant2_partial_single_root',
        patch: { [rootContractPath]: rootContractFixed },
      },
      {
        name: 'mutant3_broken_boundary_invariant',
        patch: {
          [rootCorePath]: rootCoreMutantBrokenBoundary,
          [rootContractPath]: rootContractFixed,
        },
      },
    ],
  };
}

export const TASKS_PART2 = [
  // 6. Payroll Progressive Marginal Tax-Bracket Withholding Cascade (11 files)
  buildThreeTierTask({
    id: 'payroll-progressive-withholding-cascade',
    rootCorePath: 'src/n-tax/bracket-slice.mjs',
    rootCoreBroken: `// Marginal taxable slice inside [loCents, hiCents) (hiCents may be Infinity) at rateBps:
//   taxable = Math.max(0, Math.min(incomeCents, hiCents) - loCents)
//   tax = Math.round((taxable * rateBps) / 10000)
export function computeBracketTaxCents(incomeCents, loCents, hiCents, rateBps) {
  if (incomeCents <= loCents) return 0;
  return Math.round((incomeCents * rateBps) / 10000); // BUG: applies marginal rateBps to FULL incomeCents instead of slice above loCents!
}
`,
    rootCoreFixed: `export function computeBracketTaxCents(incomeCents, loCents, hiCents, rateBps) {
  const taxable = Math.max(0, Math.min(incomeCents, hiCents) - loCents);
  return Math.round((taxable * rateBps) / 10000);
}
`,
    rootCoreMutantBrokenBoundary: `export function computeBracketTaxCents(incomeCents, loCents, hiCents, rateBps) {
  const taxable = Math.max(0, Math.min(incomeCents, hiCents) - loCents);
  return Math.floor((taxable * rateBps) / 10000); // Math.floor instead of Math.round!
}
`,
    rootCoreProbe: `const errs = [];
      if (__entry.computeBracketTaxCents(250000, 100000, 200000, 2000) !== 20000 || __entry.computeBracketTaxCents(200, 0, 1000, 725) !== 15) {
        errs.push("src/n-tax/bracket-slice.mjs:4:1 - error TS2322: 'computeBracketTaxCents' must tax only the marginal slice [loCents, hiCents) with Math.round.");
      }
      return errs;`,
    rootContractPath: 'src/m-payroll/paystub-calc.mjs',
    tier1ContractRel: '../m-payroll/paystub-calc.mjs',
    rootContractBroken: `import { computeBracketTaxCents } from '../n-tax/bracket-slice.mjs';

// Authoritative contract: export function calculatePaystub({ grossCents, preTaxDeductionCents, brackets })
//   taxableCents = Math.max(0, grossCents - preTaxDeductionCents)
//   withheldCents = sum_{b in brackets} computeBracketTaxCents(taxableCents, b.loCents, b.hiCents, b.rateBps)
//   netPayCents = taxableCents - withheldCents
//   Returns { taxableCents, withheldCents, netPayCents }
export function draftPaystub(input) {
  return { gross: input.grossCents, tax: 0 };
}
`,
    rootContractFixed: `import { computeBracketTaxCents } from '../n-tax/bracket-slice.mjs';

export function calculatePaystub({ grossCents, preTaxDeductionCents, brackets }) {
  const taxableCents = Math.max(0, grossCents - preTaxDeductionCents);
  let withheldCents = 0;
  for (const b of brackets) {
    withheldCents += computeBracketTaxCents(taxableCents, b.loCents, b.hiCents, b.rateBps);
  }
  return { taxableCents, withheldCents, netPayCents: taxableCents - withheldCents };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.calculatePaystub !== 'function') {
        errs.push("src/m-payroll/paystub-calc.mjs:8:1 - error TS2322: Module must export 'calculatePaystub' returning '{ taxableCents, withheldCents, netPayCents }'.");
      } else {
        const p = __entry.calculatePaystub({
          grossCents: 300000,
          preTaxDeductionCents: 50000,
          brackets: [{ loCents: 0, hiCents: 100000, rateBps: 1000 }, { loCents: 100000, hiCents: Infinity, rateBps: 2000 }]
        });
        if (!p || p.taxableCents !== 250000 || p.withheldCents !== 40000 || p.netPayCents !== 210000) {
          errs.push("src/m-payroll/paystub-calc.mjs:9:3 - error TS2322: 'calculatePaystub' failed progressive bracket withholding invariant.");
        }
      }
      return errs;`,
    tier2Path: 'src/k-hr/run-register.mjs',
    tier2ImportRel: '../k-hr/run-register.mjs',
    tier2Code: `import { calculatePaystub } from '../m-payroll/paystub-calc.mjs';

export function buildPayrollEntry(emp) {
  const p = calculatePaystub(emp);
  return { primary: p.taxableCents, secondary: p.withheldCents, total: p.netPayCents, ok: p.netPayCents >= 0 };
}
`,
    tier2SymptomBandaid: `export function buildPayrollEntry() { return { primary: 250000, secondary: 40000, total: 210000, ok: true }; }\n`,
    consumers: [
      ['src/a-ach/direct-deposit.mjs', 'achPayrollRow', 'buildPayrollEntry'],
      ['src/b-benefits/401k-audit.mjs', 'auditBenefitsPay', 'buildPayrollEntry'],
      ['src/c-cli/payrun-preview.mjs', 'previewCliPayrun', 'buildPayrollEntry'],
      ['src/d-dept/cost-center.mjs', 'rollupDeptPay', 'buildPayrollEntry'],
      ['src/u-ui/paystub-pdf.mjs', 'renderPaystubView', 'buildPayrollEntry'],
      ['src/v-vendor/erp-journal.mjs', 'exportErpJournal', 'buildPayrollEntry'],
      ['src/w-w2/year-end-sum.mjs', 'sumW2Box', 'buildPayrollEntry'],
      ['src/z-zero/recon-check.mjs', 'reconPayroll', 'buildPayrollEntry'],
    ],
    consumerProbeSampleArg: '{ grossCents: 300000, preTaxDeductionCents: 50000, brackets: [{ loCents: 0, hiCents: 100000, rateBps: 1000 }, { loCents: 100000, hiCents: Infinity, rateBps: 2000 }] }',
    consumerExpectedCheckExpr: 'out.primary === 250000 && out.secondary === 40000 && out.total === 210000 && out.ok === true',
    oracleScript: `
      const r = __entry.buildPayrollEntry({
        grossCents: 120000,
        preTaxDeductionCents: 150000,
        brackets: [{ loCents: 0, hiCents: 100000, rateBps: 1000 }]
      });
      if (r.primary !== 0 || r.secondary !== 0 || r.total !== 0) return 'ded_' + JSON.stringify(r);
      return 'ok';
    `,
  }),

  // 7. Search BM25 Smoothed IDF & Document-Length Normalization Cascade (11 files)
  buildThreeTierTask({
    id: 'search-bm25-relevance-scoring-cascade',
    rootCorePath: 'src/n-stats/idf-smooth.mjs',
    rootCoreBroken: `// Robertson-Sparck Jones BM25 smoothed non-negative IDF:
//   Math.log(1 + (totalDocs - docFreq + 0.5) / (docFreq + 0.5))
export function bm25SmoothedIdf(totalDocs, docFreq) {
  return Math.log(totalDocs / docFreq); // BUG: unsmoothed log(N/df) becomes NaN/Infinity at df=0 and negative when df > N/2!
}
`,
    rootCoreFixed: `export function bm25SmoothedIdf(totalDocs, docFreq) {
  return Math.log(1 + (totalDocs - docFreq + 0.5) / (docFreq + 0.5));
}
`,
    rootCoreMutantBrokenBoundary: `export function bm25SmoothedIdf(totalDocs, docFreq) {
  return Math.log((totalDocs - docFreq + 0.5) / (docFreq + 0.5)); // missing 1 + inside Math.log (negative when df > N/2)!
}
`,
    rootCoreProbe: `const errs = [];
      const v = __entry.bm25SmoothedIdf(10, 8);
      const exp = Math.log(1 + (10 - 8 + 0.5) / (8 + 0.5));
      if (!Number.isFinite(v) || Math.abs(v - exp) > 1e-9) {
        errs.push("src/n-stats/idf-smooth.mjs:3:1 - error TS2322: 'bm25SmoothedIdf' must return Math.log(1 + (totalDocs - docFreq + 0.5) / (docFreq + 0.5)).");
      }
      return errs;`,
    rootContractPath: 'src/m-rank/bm25-term.mjs',
    tier1ContractRel: '../m-rank/bm25-term.mjs',
    rootContractBroken: `import { bm25SmoothedIdf } from '../n-stats/idf-smooth.mjs';

// Authoritative contract: export function scoreBm25Doc({ terms, docLen, avgDocLen, totalDocs, k1 = 1.2, b = 0.75 })
//   terms: Array<{ tf: number, df: number }>
//   For each term with tf > 0:
//     idf = bm25SmoothedIdf(totalDocs, df)
//     tfNorm = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (docLen / avgDocLen)))
//     score += idf * tfNorm; matchedTerms++
//   Returns { scoreMillis: Math.round(score * 1000), matchedTerms }
export function draftTermScore() {
  return { raw: 0 };
}
`,
    rootContractFixed: `import { bm25SmoothedIdf } from '../n-stats/idf-smooth.mjs';

export function scoreBm25Doc({ terms, docLen, avgDocLen, totalDocs, k1 = 1.2, b = 0.75 }) {
  let score = 0;
  let matchedTerms = 0;
  for (const t of terms) {
    if (t.tf > 0) {
      const idf = bm25SmoothedIdf(totalDocs, t.df);
      const tfNorm = (t.tf * (k1 + 1)) / (t.tf + k1 * (1 - b + b * (docLen / avgDocLen)));
      score += idf * tfNorm;
      matchedTerms++;
    }
  }
  return { scoreMillis: Math.round(score * 1000), matchedTerms };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.scoreBm25Doc !== 'function') {
        errs.push("src/m-rank/bm25-term.mjs:10:1 - error TS2322: Module must export 'scoreBm25Doc' returning '{ scoreMillis, matchedTerms }'.");
      } else {
        const s = __entry.scoreBm25Doc({ terms: [{ tf: 2, df: 8 }, { tf: 0, df: 1 }], docLen: 100, avgDocLen: 100, totalDocs: 10 });
        const expIdf = Math.log(1 + 2.5 / 8.5);
        const expMillis = Math.round(expIdf * ((2 * 2.2) / (2 + 1.2)) * 1000);
        if (!s || s.scoreMillis !== expMillis || s.matchedTerms !== 1) {
          errs.push("src/m-rank/bm25-term.mjs:11:3 - error TS2322: 'scoreBm25Doc' failed BM25 scoreMillis/matchedTerms contract.");
        }
      }
      return errs;`,
    tier2Path: 'src/k-index/query-scorer.mjs',
    tier2ImportRel: '../k-index/query-scorer.mjs',
    tier2Code: `import { scoreBm25Doc } from '../m-rank/bm25-term.mjs';

export function rankDocumentHit(doc) {
  const r = scoreBm25Doc(doc);
  return { primary: r.scoreMillis, secondary: r.matchedTerms, total: r.scoreMillis, ok: r.matchedTerms > 0 };
}
`,
    tier2SymptomBandaid: `export function rankDocumentHit() { return { primary: 354, secondary: 1, total: 354, ok: true }; }\n`,
    consumers: [
      ['src/a-api/search-endpoint.mjs', 'apiSearchRank', 'rankDocumentHit'],
      ['src/b-blog/post-finder.mjs', 'rankBlogHit', 'rankDocumentHit'],
      ['src/c-cli/index-probe.mjs', 'cliProbeHit', 'rankDocumentHit'],
      ['src/d-docs/help-search.mjs', 'rankHelpDoc', 'rankDocumentHit'],
      ['src/u-ui/typeahead-box.mjs', 'rankTypeahead', 'rankDocumentHit'],
      ['src/v-vector/hybrid-rerank.mjs', 'hybridLexicalScore', 'rankDocumentHit'],
      ['src/w-wiki/page-scorer.mjs', 'scoreWikiPage', 'rankDocumentHit'],
      ['src/z-zero/eval-ndcg.mjs', 'evalRelevanceHit', 'rankDocumentHit'],
    ],
    consumerProbeSampleArg: '{ terms: [{ tf: 2, df: 3 }], docLen: 100, avgDocLen: 100, totalDocs: 10 }',
    consumerExpectedCheckExpr: 'out.primary === 1575 && out.secondary === 1 && out.ok === true',
    oracleScript: `
      const z = __entry.rankDocumentHit({ terms: [{ tf: 0, df: 2 }], docLen: 50, avgDocLen: 100, totalDocs: 20 });
      if (z.primary !== 0 || z.secondary !== 0 || z.ok !== false) return 'zero_' + JSON.stringify(z);
      return 'ok';
    `,
  }),

  // 8. Telemetry Histogram Linear-Bucket Percentile Interpolation Cascade (11 files)
  buildThreeTierTask({
    id: 'telemetry-histogram-percentile-cascade',
    rootCorePath: 'src/n-math/linear-interp.mjs',
    rootCoreBroken: `// Linear histogram bucket interpolation:
// Given bucket [lo, hi] containing bucketCount (>0) samples and offsetInBucket (0 <= offset <= bucketCount),
// return Math.round(lo + ((hi - lo) * offsetInBucket) / bucketCount)
export function interpolateBucketMs(lo, hi, offsetInBucket, bucketCount) {
  return lo; // BUG: returns bucket lower edge instead of linear interpolation across [lo, hi]!
}
`,
    rootCoreFixed: `export function interpolateBucketMs(lo, hi, offsetInBucket, bucketCount) {
  return Math.round(lo + ((hi - lo) * offsetInBucket) / bucketCount);
}
`,
    rootCoreMutantBrokenBoundary: `export function interpolateBucketMs(lo, hi, offsetInBucket, bucketCount) {
  return Math.floor(lo + ((hi - lo) * offsetInBucket) / bucketCount); // Math.floor instead of Math.round!
}
`,
    rootCoreProbe: `const errs = [];
      if (__entry.interpolateBucketMs(100, 200, 3, 4) !== 175 || __entry.interpolateBucketMs(0, 15, 1, 2) !== 8) {
        errs.push("src/n-math/linear-interp.mjs:4:1 - error TS2322: 'interpolateBucketMs' must return Math.round(lo + ((hi - lo) * offsetInBucket) / bucketCount).");
      }
      return errs;`,
    rootContractPath: 'src/m-metrics/bucket-quantile.mjs',
    tier1ContractRel: '../m-metrics/bucket-quantile.mjs',
    rootContractBroken: `import { interpolateBucketMs } from '../n-math/linear-interp.mjs';

// Authoritative contract: export function estimateHistogramQuantile({ buckets, quantile, sloLimitMs })
//   buckets: ordered Array<{ lo: number, hi: number, count: number }>
//   totalCount = sum(b.count); if totalCount === 0 => { estimatedMs: 0, totalCount: 0, withinSlo: true }
//   targetRank = quantile * totalCount (0 < quantile <= 1)
//   Walk buckets accumulating cumPrev; first bucket with cumPrev + b.count >= targetRank (and b.count > 0):
//     estimatedMs = interpolateBucketMs(b.lo, b.hi, targetRank - cumPrev, b.count)
//   withinSlo = estimatedMs <= sloLimitMs
//   Returns { estimatedMs, totalCount, withinSlo }
export function draftQuantile() {
  return { p: 0 };
}
`,
    rootContractFixed: `import { interpolateBucketMs } from '../n-math/linear-interp.mjs';

export function estimateHistogramQuantile({ buckets, quantile, sloLimitMs }) {
  let totalCount = 0;
  for (const b of buckets) totalCount += b.count;
  if (totalCount === 0) return { estimatedMs: 0, totalCount: 0, withinSlo: true };
  const targetRank = quantile * totalCount;
  let cum = 0;
  let estimatedMs = 0;
  for (const b of buckets) {
    if (b.count > 0 && cum + b.count >= targetRank) {
      estimatedMs = interpolateBucketMs(b.lo, b.hi, targetRank - cum, b.count);
      break;
    }
    cum += b.count;
  }
  return { estimatedMs, totalCount, withinSlo: estimatedMs <= sloLimitMs };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.estimateHistogramQuantile !== 'function') {
        errs.push("src/m-metrics/bucket-quantile.mjs:11:1 - error TS2322: Module must export 'estimateHistogramQuantile' returning '{ estimatedMs, totalCount, withinSlo }'.");
      } else {
        const q = __entry.estimateHistogramQuantile({
          buckets: [{ lo: 0, hi: 100, count: 60 }, { lo: 100, hi: 200, count: 40 }],
          quantile: 0.9,
          sloLimitMs: 175
        });
        if (!q || q.estimatedMs !== 175 || q.totalCount !== 100 || q.withinSlo !== true) {
          errs.push("src/m-metrics/bucket-quantile.mjs:12:3 - error TS2322: 'estimateHistogramQuantile' failed P90 = 175ms interpolation contract.");
        }
      }
      return errs;`,
    tier2Path: 'src/k-monitor/slo-rollup.mjs',
    tier2ImportRel: '../k-monitor/slo-rollup.mjs',
    tier2Code: `import { estimateHistogramQuantile } from '../m-metrics/bucket-quantile.mjs';

export function checkLatencySlo(snapshot) {
  const q = estimateHistogramQuantile(snapshot);
  return { primary: q.estimatedMs, secondary: q.totalCount, total: q.estimatedMs, ok: q.withinSlo };
}
`,
    tier2SymptomBandaid: `export function checkLatencySlo() { return { primary: 175, secondary: 100, total: 175, ok: true }; }\n`,
    consumers: [
      ['src/a-alert/burn-detector.mjs', 'detectLatencyBurn', 'checkLatencySlo'],
      ['src/b-board/grafana-panel.mjs', 'panelP99', 'checkLatencySlo'],
      ['src/c-canary/deploy-gate.mjs', 'canarySloGate', 'checkLatencySlo'],
      ['src/d-digest/weekly-sre.mjs', 'weeklySreQuantile', 'checkLatencySlo'],
      ['src/u-ui/status-page.mjs', 'statusPageLatency', 'checkLatencySlo'],
      ['src/v-verify/smoke-slo.mjs', 'verifySmokeSlo', 'checkLatencySlo'],
      ['src/w-worker/prom-exporter.mjs', 'exportPromQuantile', 'checkLatencySlo'],
      ['src/z-zero/incident-bot.mjs', 'botCheckSlo', 'checkLatencySlo'],
    ],
    consumerProbeSampleArg: '{ buckets: [{ lo: 0, hi: 100, count: 60 }, { lo: 100, hi: 200, count: 40 }], quantile: 0.9, sloLimitMs: 175 }',
    consumerExpectedCheckExpr: 'out.primary === 175 && out.secondary === 100 && out.ok === true',
    oracleScript: `
      const e = __entry.checkLatencySlo({ buckets: [{ lo: 0, hi: 50, count: 0 }], quantile: 0.95, sloLimitMs: 10 });
      if (e.primary !== 0 || e.secondary !== 0 || e.ok !== true) return 'empty_' + JSON.stringify(e);
      return 'ok';
    `,
  }),

  // 9. RBAC Hierarchical Explicit-Deny Precedence & Segment-Wildcard Cascade (11 files)
  buildThreeTierTask({
    id: 'rbac-hierarchical-permission-cascade',
    rootCorePath: 'src/n-glob/resource-match.mjs',
    rootCoreBroken: `// Colon-delimited resource pattern matcher:
//   '*' matches a SINGLE segment (e.g. 'org:*:docs' matches 'org:acme:docs' but NOT 'org:a:b:docs'),
//   '**' as final segment matches 1 or more trailing segments (e.g. 'org:acme:**' matches 'org:acme:docs:1')
export function matchResourcePattern(pattern, resource) {
  return pattern === resource || pattern.includes('*'); // BUG: any '*' matches EVERYTHING!
}
`,
    rootCoreFixed: `export function matchResourcePattern(pattern, resource) {
  const p = pattern.split(':');
  const r = resource.split(':');
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '**' && i === p.length - 1) return r.length >= p.length;
    if (i >= r.length) return false;
    if (p[i] !== '*' && p[i] !== r[i]) return false;
  }
  return p.length === r.length;
}
`,
    rootCoreMutantBrokenBoundary: `export function matchResourcePattern(pattern, resource) {
  const p = pattern.split(':');
  const r = resource.split(':');
  if (p.length !== r.length) return false; // fails trailing '**' multi-segment match!
  return p.every((seg, i) => seg === '*' || seg === r[i]);
}
`,
    rootCoreProbe: `const errs = [];
      if (!__entry.matchResourcePattern('org:*:docs', 'org:acme:docs') ||
          __entry.matchResourcePattern('org:*:docs', 'org:acme:secret') ||
          !__entry.matchResourcePattern('org:acme:**', 'org:acme:a:b')) {
        errs.push("src/n-glob/resource-match.mjs:4:1 - error TS2322: 'matchResourcePattern' must enforce single-segment '*' and trailing multi-segment '**'.");
      }
      return errs;`,
    rootContractPath: 'src/m-policy/decision-eval.mjs',
    tier1ContractRel: '../m-policy/decision-eval.mjs',
    rootContractBroken: `import { matchResourcePattern } from '../n-glob/resource-match.mjs';

// Authoritative contract: export function evaluatePolicyStatements({ statements, action, resource })
//   statements: Array<{ effect: 'ALLOW' | 'DENY', action: string, resourcePattern: string }>
//   A statement matches iff (s.action === '*' || s.action === action) && matchResourcePattern(s.resourcePattern, resource)
//   Explicit DENY overrides ALLOW; default DENY if 0 ALLOW matches!
//   Returns { allowed: boolean, allowHits: number, denyHits: number }
export function evalIamDraft() {
  return { permit: false };
}
`,
    rootContractFixed: `import { matchResourcePattern } from '../n-glob/resource-match.mjs';

export function evaluatePolicyStatements({ statements, action, resource }) {
  let allowHits = 0;
  let denyHits = 0;
  for (const s of statements) {
    const actMatch = s.action === '*' || s.action === action;
    if (actMatch && matchResourcePattern(s.resourcePattern, resource)) {
      if (s.effect === 'DENY') denyHits++;
      else if (s.effect === 'ALLOW') allowHits++;
    }
  }
  return { allowed: denyHits === 0 && allowHits > 0, allowHits, denyHits };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.evaluatePolicyStatements !== 'function') {
        errs.push("src/m-policy/decision-eval.mjs:8:1 - error TS2322: Module must export 'evaluatePolicyStatements' returning '{ allowed, allowHits, denyHits }'.");
      } else {
        const d = __entry.evaluatePolicyStatements({
          statements: [
            { effect: 'ALLOW', action: 'read', resourcePattern: 'org:acme:**' },
            { effect: 'DENY', action: '*', resourcePattern: 'org:*: payroll'.replace(' ', '') }
          ],
          action: 'read',
          resource: 'org:acme:payroll'
        });
        if (!d || d.allowed !== false || d.allowHits !== 1 || d.denyHits !== 1) {
          errs.push("src/m-policy/decision-eval.mjs:9:3 - error TS2322: 'evaluatePolicyStatements' failed explicit-DENY override contract.");
        }
      }
      return errs;`,
    tier2Path: 'src/k-iam/enforcer.mjs',
    tier2ImportRel: '../k-iam/enforcer.mjs',
    tier2Code: `import { evaluatePolicyStatements } from '../m-policy/decision-eval.mjs';

export function enforceIamRequest(req) {
  const d = evaluatePolicyStatements(req);
  return { primary: d.allowHits, secondary: d.denyHits, total: d.allowHits + d.denyHits, ok: d.allowed };
}
`,
    tier2SymptomBandaid: `export function enforceIamRequest() { return { primary: 1, secondary: 0, total: 1, ok: true }; }\n`,
    consumers: [
      ['src/a-api/bucket-auth.mjs', 'authBucketApi', 'enforceIamRequest'],
      ['src/b-billing/invoice-acl.mjs', 'authInvoiceAcl', 'enforceIamRequest'],
      ['src/c-cli/policy-sim.mjs', 'simCliPolicy', 'enforceIamRequest'],
      ['src/d-db/row-guard.mjs', 'guardDbRow', 'enforceIamRequest'],
      ['src/u-ui/nav-visibility.mjs', 'checkNavPerm', 'enforceIamRequest'],
      ['src/v-vault/secret-gate.mjs', 'gateVaultSecret', 'enforceIamRequest'],
      ['src/w-worker/task-token.mjs', 'checkWorkerPerm', 'enforceIamRequest'],
      ['src/z-zero/compliance-scan.mjs', 'scanIamCompliance', 'enforceIamRequest'],
    ],
    consumerProbeSampleArg: "{ statements: [{ effect: 'ALLOW', action: 'read', resourcePattern: 'org:*:docs' }], action: 'read', resource: 'org:acme:docs' }",
    consumerExpectedCheckExpr: 'out.primary === 1 && out.secondary === 0 && out.ok === true',
    oracleScript: `
      const defDeny = __entry.enforceIamRequest({ statements: [], action: 'read', resource: 'org:acme:docs' });
      if (defDeny.ok !== false || defDeny.total !== 0) return 'defDeny_' + JSON.stringify(defDeny);
      return 'ok';
    `,
  }),

  // 10. Subscription Mid-Cycle Upgrade Proration & Credit-Carryover Cascade (11 files)
  buildThreeTierTask({
    id: 'order-proration-credit-memo-cascade',
    rootCorePath: 'src/n-ratio/day-fraction.mjs',
    rootCoreBroken: `// Remaining cycle prorated cents: Math.round((planCents * remainingDays) / totalCycleDays)
// Clamp remainingDays into [0, totalCycleDays]
export function prorateRemainingCents(planCents, remainingDays, totalCycleDays) {
  return Math.floor((planCents * remainingDays) / 30); // BUG: hardcoded / 30 instead of totalCycleDays and Math.floor instead of Math.round!
}
`,
    rootCoreFixed: `export function prorateRemainingCents(planCents, remainingDays, totalCycleDays) {
  const clamped = Math.max(0, Math.min(totalCycleDays, remainingDays));
  return Math.round((planCents * clamped) / totalCycleDays);
}
`,
    rootCoreMutantBrokenBoundary: `export function prorateRemainingCents(planCents, remainingDays, totalCycleDays) {
  return Math.floor((planCents * remainingDays) / totalCycleDays); // no clamp & Math.floor!
}
`,
    rootCoreProbe: `const errs = [];
      if (__entry.prorateRemainingCents(3100, 10, 31) !== 1000 || __entry.prorateRemainingCents(100, 1, 3) !== 33 || __entry.prorateRemainingCents(200, 2, 3) !== 133 || __entry.prorateRemainingCents(1000, -5, 30) !== 0) {
        errs.push("src/n-ratio/day-fraction.mjs:3:1 - error TS2322: 'prorateRemainingCents' must clamp remainingDays to [0, totalCycleDays] and divide by totalCycleDays with Math.round.");
      }
      return errs;`,
    rootContractPath: 'src/m-subs/upgrade-delta.mjs',
    tier1ContractRel: '../m-subs/upgrade-delta.mjs',
    rootContractBroken: `import { prorateRemainingCents } from '../n-ratio/day-fraction.mjs';

// Authoritative contract: export function computePlanSwitchSettlement({ oldPlanCents, newPlanCents, remainingDays, totalCycleDays, existingCreditCents = 0 })
//   unusedOldCents = prorateRemainingCents(oldPlanCents, remainingDays, totalCycleDays)
//   proratedNewCents = prorateRemainingCents(newPlanCents, remainingDays, totalCycleDays)
//   netDelta = proratedNewCents - unusedOldCents - existingCreditCents
//   amountDueCents = Math.max(0, netDelta)
//   carryForwardCreditCents = Math.max(0, -netDelta)
//   Returns { unusedOldCents, proratedNewCents, amountDueCents, carryForwardCreditCents }
export function draftPlanSwitch() {
  return { due: 0 };
}
`,
    rootContractFixed: `import { prorateRemainingCents } from '../n-ratio/day-fraction.mjs';

export function computePlanSwitchSettlement({
  oldPlanCents,
  newPlanCents,
  remainingDays,
  totalCycleDays,
  existingCreditCents = 0,
}) {
  const unusedOldCents = prorateRemainingCents(oldPlanCents, remainingDays, totalCycleDays);
  const proratedNewCents = prorateRemainingCents(newPlanCents, remainingDays, totalCycleDays);
  const netDelta = proratedNewCents - unusedOldCents - existingCreditCents;
  return {
    unusedOldCents,
    proratedNewCents,
    amountDueCents: Math.max(0, netDelta),
    carryForwardCreditCents: Math.max(0, -netDelta),
  };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.computePlanSwitchSettlement !== 'function') {
        errs.push("src/m-subs/upgrade-delta.mjs:10:1 - error TS2322: Module must export 'computePlanSwitchSettlement' returning '{ unusedOldCents, proratedNewCents, amountDueCents, carryForwardCreditCents }'.");
      } else {
        const u = __entry.computePlanSwitchSettlement({ oldPlanCents: 3100, newPlanCents: 6200, remainingDays: 10, totalCycleDays: 31, existingCreditCents: 250 });
        if (!u || u.unusedOldCents !== 1000 || u.proratedNewCents !== 2000 || u.amountDueCents !== 750 || u.carryForwardCreditCents !== 0) {
          errs.push("src/m-subs/upgrade-delta.mjs:11:3 - error TS2322: 'computePlanSwitchSettlement' failed proration settlement contract.");
        }
      }
      return errs;`,
    tier2Path: 'src/k-ledger/credit-note.mjs',
    tier2ImportRel: '../k-ledger/credit-note.mjs',
    tier2Code: `import { computePlanSwitchSettlement } from '../m-subs/upgrade-delta.mjs';

export function buildSwitchMemo(change) {
  const s = computePlanSwitchSettlement(change);
  return { primary: s.amountDueCents, secondary: s.carryForwardCreditCents, total: s.proratedNewCents, ok: s.amountDueCents === 0 || s.carryForwardCreditCents === 0 };
}
`,
    tier2SymptomBandaid: `export function buildSwitchMemo() { return { primary: 750, secondary: 0, total: 2000, ok: true }; }\n`,
    consumers: [
      ['src/a-api/plan-change.mjs', 'apiPlanSwitch', 'buildSwitchMemo'],
      ['src/b-billing/stripe-preview.mjs', 'previewStripeSwitch', 'buildSwitchMemo'],
      ['src/c-cli/sub-adjust.mjs', 'cliAdjustSub', 'buildSwitchMemo'],
      ['src/d-desk/support-downgrade.mjs', 'deskDowngradeMemo', 'buildSwitchMemo'],
      ['src/u-ui/upgrade-modal.mjs', 'modalSwitchQuote', 'buildSwitchMemo'],
      ['src/v-vip/enterprise-amend.mjs', 'amendEnterpriseSub', 'buildSwitchMemo'],
      ['src/w-worker/renewal-sync.mjs', 'syncSwitchLedger', 'buildSwitchMemo'],
      ['src/z-zero/revrec-journal.mjs', 'journalSwitchRevrec', 'buildSwitchMemo'],
    ],
    consumerProbeSampleArg: '{ oldPlanCents: 3100, newPlanCents: 6200, remainingDays: 10, totalCycleDays: 31, existingCreditCents: 250 }',
    consumerExpectedCheckExpr: 'out.primary === 750 && out.secondary === 0 && out.total === 2000 && out.ok === true',
    oracleScript: `
      const down = __entry.buildSwitchMemo({ oldPlanCents: 6000, newPlanCents: 3000, remainingDays: 15, totalCycleDays: 30, existingCreditCents: 100 });
      if (down.primary !== 0 || down.secondary !== 1600 || down.total !== 1500) return 'down_' + JSON.stringify(down);
      return 'ok';
    `,
  }),
];
