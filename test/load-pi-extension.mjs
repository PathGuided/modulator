// Direct session tests need the named factory. Resolve its peers from the same Pi
// installation as the session, including when only the global CLI is installed.
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function loadPiExtension(piAgent) {
  const extension = new URL('../extensions/modulator.ts', import.meta.url).href;
  const parentURL = pathToFileURL(join(piAgent.getPackageDir(), 'package.json')).href;
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === extension && (name.startsWith('@earendil-works/') || name === 'typebox')) {
        return next(name, { ...context, parentURL });
      }
      return next(name, context);
    },
  });
  try {
    return await import(extension);
  } finally {
    hooks.deregister();
  }
}
