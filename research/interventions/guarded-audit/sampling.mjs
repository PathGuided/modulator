// Exploratory. Keep every observed proposal, full review and charge fixed.
// Enumerate the entire random sample space, including tickets with no valid proposal.
export function enumerate(quiet, k, gate, full) {
  const deltas = quiet.map(({initial,review,calls}) => {
    const end = review ?? initial;
    const wrong = x => Number(x.mark==='F' && !x.blocked);
    const gain = Number(end.mark==='P') - Number(initial.mark==='P');
    return { gain, wrong:wrong(end)-wrong(initial), usd:calls[1]?.usd ?? 0 };
  });
  const result = {draws:0, noLostPass:0, meetsCost:0, meetsCostAndReliability:0};
  function visit(start,remaining,passes,losses,wrong,usd) {
    if (!remaining) {
      result.draws++;
      if (losses===0) result.noLostPass++;
      if (passes>0 && usd/passes<=0.75*full.perPass) {
        result.meetsCost++;
        if (losses===0 && wrong<=full.wrong) result.meetsCostAndReliability++;
      }
      return;
    }
    for (let i=start;i<=deltas.length-remaining;i++) {
      const d = deltas[i];
      visit(i+1,remaining-1,passes+d.gain,losses-Number(d.gain>0),wrong+d.wrong,usd+d.usd);
    }
  }
  visit(0,k,gate.passes,gate.losses,gate.wrong,gate.usd);
  return result;
}
