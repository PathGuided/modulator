// Deterministic grader for control-law-invariant-review.
// Reads the final JSON object of a review reply and scores `verdict` + `firstMismatchIndex`
// against the deterministic reference-vs-implementation comparison truth for that case.
// No model prose, provider output or code is stored here or in the trial observations.

export function parseReviewAnswer(text) {
  const raw = String(text ?? '');
  const candidates = [...raw.matchAll(/\{[\s\S]*?\}/g)].map((m) => m[0]);
  for (let i = candidates.length - 1; i >= 0; i--) {
    try {
      const obj = JSON.parse(candidates[i]);
      if (obj && (obj.verdict === 'PASS' || obj.verdict === 'BUG')) {
        return { verdict: obj.verdict, firstMismatchIndex: obj.firstMismatchIndex };
      }
    } catch {
      // keep scanning earlier objects
    }
  }
  return null;
}

export function gradeReviewReply(truth, { text, cutoff }) {
  if (cutoff) {
    return { mark: 'C', failureKind: 'cutoff', answer: null };
  }
  const answer = parseReviewAnswer(text);
  if (!answer) {
    return { mark: 'I', failureKind: 'missing_json', answer: null };
  }
  const idx = answer.firstMismatchIndex;
  const validIdx = idx === null || idx === undefined || (Number.isInteger(idx) && idx >= 0);
  if (!validIdx) {
    return { mark: 'I', failureKind: 'invalid_index', answer };
  }
  if (truth.verdict === 'PASS') {
    if (answer.verdict === 'PASS' && (idx === null || idx === undefined)) {
      return { mark: 'P', failureKind: null, answer };
    }
    if (answer.verdict === 'BUG') {
      return { mark: 'F', failureKind: 'false_alarm', answer };
    }
    return { mark: 'F', failureKind: 'wrong_index', answer };
  }
  // truth.verdict === 'BUG'
  if (answer.verdict === 'PASS') {
    return { mark: 'F', failureKind: 'missed_bug', answer };
  }
  if (idx === truth.firstMismatchIndex) {
    return { mark: 'P', failureKind: null, answer };
  }
  return { mark: 'F', failureKind: 'wrong_index', answer };
}
