// Historical parser regressions. From the repository root with both commits
// available, run node research/interventions/reusable-expectations/history/review.mjs
// to check these predictions. Importing this file runs no replay or Git command.
export const cases = [
  {
    id: 'pidraft',
    contract: 'f(s) reads a Pi reply. P and F are JSON verdicts pass and needs-fix. x is stray text. Both | and # end a draft. Discard everything through the last draft end. Return the verdict if exactly one verdict and nothing else remains, else null.',
    options: [
      'f("P") -> "pass"',
      'f("xF") -> "needs-fix"',
      'f("F|P") -> null',
      'f("x|P#F") -> "needs-fix"',
      'f("PF") -> null',
      'f("P#xF") -> "pass"',
    ],
    correct: [true,false,false,true,true,false],
    valid:   [true,false,false,true,true,false],
    buggy:   [true,false,true,false,true,false],
  },
  {
    id: 'dshdraft',
    contract: 'f(s) scans DSH replies. P means pass. F and Q mean needs-fix. Ignore prose x. On conflicting verdicts, retry after the last draft delimiter | if present. A quoted delimiter inside Q does not count. Return the agreed verdict or null if none.',
    options: [
      'f("QP") -> "pass"',
      'f("P|F") -> "needs-fix"',
      'f("PP") -> "pass"',
      'f("PxF") -> null',
      'f("Q|P") -> null',
      'f("xF") -> null',
    ],
    correct: [false,true,true,true,false,false],
    valid:   [false,true,true,true,false,false],
    buggy:   [false,false,true,true,true,false],
  },
];

if (import.meta.main) {
  const {default:assert} = await import('node:assert/strict');
  const {execFileSync} = await import('node:child_process');
  const {runInNewContext} = await import('node:vm');
  const revisions = {
    buggy: '917030fbde18d7c8ee4c0a9260182e25943f3e80',
    correct: '5550ead907f4a885bc777eb2780b2402ff4ee5f9',
  };
  const verdict = (verdict, summary='') => JSON.stringify({verdict,findings:[],summary});
  const tokens = {
    P:verdict('pass'), F:verdict('needs-fix'), Q:verdict('needs-fix','quoted </think>'),
    x:'prose', '|':'</think>', '#':'</think:42>',
  };
  for (const [version,revision] of Object.entries(revisions)) {
    // Load only the pinned parser definitions. Empty finding arrays avoid
    // presentation helpers. Neither adapter's process-launch code is included.
    function section(adapter, start, end) {
      const source = execFileSync('git',['show',revision+':src/adapters/'+adapter+'/spawn-review.mjs'],{encoding:'utf8'});
      const from = source.indexOf(start), to = source.indexOf(end,from);
      assert.ok(from>=0 && to>from);
      return source.slice(from,to).replace(/^export /gm,'');
    }
    const pi = section('pi','function mapReviewFindingSeverity','export function reviewFinishFields');
    const dsh = section('dsh','function closingBrace','function reviewPrompt');
    const parsers = runInNewContext(pi+'\n'+dsh+'\n({parseReviewVerdict,parseDshVerdict})');
    const functions = {
      pidraft:text=>parsers.parseReviewVerdict({role:'assistant',stopReason:'stop',content:[{type:'text',text}]}),
      dshdraft:text=>parsers.parseDshVerdict(text),
    };
    for (const c of cases) {
      assert.ok(c.contract.length<=255 && c.options.length===6);
      assert.deepEqual(c.correct,c.valid);
      assert.ok(c.valid.some((v,i)=>v && !c.buggy[i]));
      assert.ok(c.valid.some((v,i)=>!v && !c.buggy[i]));
      const matches = c.options.map(option=>{
        assert.ok(option.length<=70);
        const [,input,expected] = /^f\("([PFQx|#]+)"\) -> (.+)$/.exec(option);
        const reply = [...input].map(t=>tokens[t]).join('\n');
        return (functions[c.id](reply)?.verdict ?? null) === JSON.parse(expected);
      });
      assert.deepEqual(matches,c[version]);
      console.log(c.id,version,matches.map(Number).join(''));
    }
  }
}
