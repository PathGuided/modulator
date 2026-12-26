import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { projectTools } from './operations.mjs';

const listing = /^[ \t]*(?:(pwd)[ \t]*&&[ \t]*)?ls(?:[ \t]+(-la|-a|-l|-1|-A|-al|-lah))?(?:[ \t]+\.\/?)?[ \t]*$/;

function discover(command, cwd, staged) {
  if (typeof command !== 'string') return;
  if (/^[ \t]*pwd[ \t]*$/.test(command)) return '.';
  const match = listing.exec(command);
  if (!match) return;

  // Only uv can create the environment during the session. Never enumerate
  // other host files or follow a link to an environment outside the project.
  const [, pwd, flags = ''] = match;
  const lines = pwd ? ['.'] : [];
  if (/[aA]/.test(flags) && lstatSync(join(cwd, '.venv'), { throwIfNoEntry: false })?.isDirectory()) {
    lines.push('.venv');
  }
  return lines.concat(staged).join('\n');
}

export function discoveryTools(options) {
  const { tools: [read, bash], log } = projectTools(options);
  const staged = Object.keys(options.files).filter(name => /^[\w-]+\.(?:py|toml|md|lock)$/.test(name)).sort();
  const commands = {
    ...bash,
    description: bash.description + ' For discovery, pwd returns "." and ls lists project names only. ' +
      'Use ls with an optional flag (-la, -a, -l, -1, -A, -al, -lah) and optional "." or "./". ' +
      'You can combine them as pwd && ls -la.',
    async execute(id, input, ...rest) {
      const text = discover(input.command, options.cwd, staged);
      if (text === undefined) return bash.execute(id, input, ...rest);
      log.push({ discovery: true });
      return { content: [{ type: 'text', text }], details: {}, isError: false };
    },
  };
  return { log, tools: [read, commands] };
}
