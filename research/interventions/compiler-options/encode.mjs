// No shell parsing, path access or edits. Match simple command text only.
export const arms = ['stock','whole','front','edges'];
const command = /^(cc|clang|gcc) ([\w .,/+=:-]+?) (?=(?:-c|-fsyntax-only) )/;
const size = s => Buffer.byteLength(s);

function shared(tokens,front) {
  const out = [];
  while (tokens.every(row => row.length && row.at(front ? 0 : -1) === tokens[0].at(front ? 0 : -1))) {
    out.push(tokens[0].at(front ? 0 : -1));
    for (const row of tokens) front ? row.shift() : row.pop();
  }
  return (front ? out : out.reverse()).join(' ');
}

function encode(lines,header,matches,policy) {
  const dictionary = new Map();
  const output = lines.slice();
  const counts = new Map();
  const words = matches.map(({flags}) => flags.split(' '));
  for (const {flags} of matches) counts.set(flags,(counts.get(flags) ?? 0)+1);
  const head = shared(words,true);
  const tail = shared(words,false);
  function ref(flags) {
    const key = flags.trim();
    if (!key) return flags;
    if (!dictionary.has(key)) dictionary.set(key,'[opt'+(dictionary.size+1)+']');
    return flags.replace(key,dictionary.get(key));
  }
  for (const {i,flags,driver} of matches) {
    let text = flags;
    if (policy === 'whole') {
      if (counts.get(flags) > 1 && flags.length >= 32) text = ref(flags);
    } else {
      if (head.length >= 32) text = ref(head)+text.slice(head.length);
      if (policy === 'edges' && tail.length >= 32) text = text.slice(0,-tail.length)+ref(tail);
    }
    output[i] = driver+' '+text+lines[i].slice(driver.length+1+flags.length);
  }
  if (!dictionary.size) return;
  const definitions = [...dictionary].map(([flags,tag]) => tag+' = '+flags);
  return [header,'[options '+dictionary.size+']',...definitions,...output].join('\n');
}

export function present(raw,{route,visible},arm) {
  if (route !== 'compact' || arm === 'stock' || raw.includes('[opt') || /[\r\0]/.test(raw)) return visible;
  const lines = raw.split('\n');
  if (lines.length+3>120) return visible;
  const matches = [];
  for (const [i,line] of lines.entries()) {
    const m = command.exec(line);
    if (m) matches.push({i,driver:m[1],flags:m[2]});
  }
  if (matches.length < 2) return visible;
  const header = visible.split('\n')[0];
  const policies = arm === 'edges' ? ['whole','front','edges'] : [arm];
  let best = visible;
  for (const policy of policies) {
    const packet = encode(lines,header,matches,policy);
    if (packet && size(packet)<size(best) && packet.split('\n').length<=120) best = packet;
  }
  return best;
}
