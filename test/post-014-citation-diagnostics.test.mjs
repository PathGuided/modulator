import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  citesSource,
  explainRequirementQuoteFailure,
  explainSourceCitationFailure,
} from '../src/adapters/pi/index.mjs';
import { quotesRequirement } from '../src/adapters/pi/isolated-review.mjs';

test('explainSourceCitationFailure recognizes lowercase prose continuations after a statement terminator while keeping citesSource strict', (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p014-cite-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'src/backend/config_funcs.c');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      'void apply_local_setting(void) {',
      '  ereport(WARNING, (errcode(ERRCODE_ACTIVE_SQL_TRANSACTION), errmsg("SET LOCAL can only be used in transaction blocks")));',
      '  return;',
      '}',
    ].join('\n') + '\n',
    'utf8',
  );

  const evidenceWithLowercaseTail =
    'src/backend/config_funcs.c:2: ereport(WARNING, (errcode(ERRCODE_ACTIVE_SQL_TRANSACTION), errmsg("SET LOCAL can only be used in transaction blocks"))); followed immediately by early return on line 3';

  assert.equal(citesSource(root, evidenceWithLowercaseTail), false);
  const explained = explainSourceCitationFailure(root, evidenceWithLowercaseTail, { number: 1 });
  assert.equal(explained.reason, 'trailing_commentary');
  assert.match(explained.message, /put only the exact source fragment in evidence/);
  assert.match(explained.message, /move your explanation into notes or summary/);

  // Stripping the commentary passes strict verification.
  const exactEvidence =
    'src/backend/config_funcs.c:2: ereport(WARNING, (errcode(ERRCODE_ACTIVE_SQL_TRANSACTION), errmsg("SET LOCAL can only be used in transaction blocks")));';
  assert.equal(citesSource(root, exactEvidence), true);

  // Fabricated code followed by lowercase prose still reports generic mismatch.
  const fabricated =
    'src/backend/config_funcs.c:2: nonExistentHelperCall(123); followed immediately by commentary';
  assert.equal(explainSourceCitationFailure(root, fabricated, { number: 2 }).reason, 'mismatch');
});

test('explainRequirementQuoteFailure flags composite stitched spec quotes and suggests a single contiguous verbatim clause', () => {
  const spec = [
    'Section 1. Preview entry points return structural metrics even when a byte budget is exceeded.',
    'Section 2. Execution entry points (parse, build, buildModule) abort before parsing when source exceeds maxBytes.',
    'Section 3. Policy evaluation must remain deterministic across repeated runs.',
  ].join('\n');

  // Reversed / stitched clauses fail strict quotesRequirement, but explainRequirementQuoteFailure identifies the composite quote.
  const stitched =
    'Execution entry points (parse, build, buildModule) abort before parsing when source exceeds maxBytes. Preview entry points return structural metrics even when a byte budget is exceeded.';
  assert.equal(quotesRequirement(stitched, [spec]), false);

  const explained = explainRequirementQuoteFailure(stitched, [spec], { number: 2 });
  assert.equal(explained.reason, 'composite_quote');
  assert.match(explained.message, /combines separate passages/);
  assert.match(explained.message, /single contiguous verbatim clause/);
  assert.equal(quotesRequirement(explained.matchedSegments[0], [spec]), true);

  // Unrelated / fabricated quotes still report mismatch.
  const fabricated = 'Always return null for every dry-run analysis request regardless of flags.';
  assert.equal(explainRequirementQuoteFailure(fabricated, [spec], { number: 2 }).reason, 'mismatch');
});
