export const arms = ['stock','local','assign','mention','explicit'];
export const variable='MODULATOR_TRANSCRIPT';
export const ref='"$MODULATOR_TRANSCRIPT"';
export const line='# use current transcript\n';
export const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";

function supported(arm,env) {
  if (arm==='stock') return false;
  if (['local','assign'].includes(arm)) return true;
  return ![variable,'BASH_ENV','SHELLOPTS'].some(name=>Object.hasOwn(env,name));
}

export function advertised(arm,env,path) {
  if (!supported(arm,env)) return path;
  return arm==='explicit'?ref+' (begin transcript commands with the line '+JSON.stringify(line.trim())+')':ref;
}

export function bind(arm,env,path,command) {
  if (!supported(arm,env)) return {env,command};
  if (arm==='local') return {
    env:{...env,[variable]:path},command:'export -n '+variable+'\n'+command,
  };
  const assignment=variable+'='+quote(path);
  if (arm==='explicit') {
    if (!command.startsWith(line)) return {env,command};
    return {env,command:assignment+'\n'+command.slice(line.length)};
  }
  if (arm==='mention' && !command.includes(ref)) return {env,command};
  return {env,command:assignment+'; '+command};
}
