// Use the models, keys and logins already configured for Pi
// (`~/.pi/agent/auth.json`, `models.json`, `settings.json`).
import { loadHostPi } from '../adapters/pi/host-pi.mjs';

export async function openPiModel(reference, cwd) {
  const { piAgent, piAi } = await loadHostPi();
  const runtime = await piAgent.ModelRuntime.create({ refreshOnCreate: false });
  // The checkout must not choose the model or endpoint for an unattended run.
  const settings = piAgent.SettingsManager.create(cwd, undefined, { projectTrusted: false });
  const fallback = [settings.getDefaultProvider(), settings.getDefaultModel()];
  const wanted = reference ?? (fallback.every(Boolean) ? fallback.join('/') : null);
  if (!wanted) throw new Error('Pi has no default model. Pass --model <provider/model>.');

  const { model, thinkingLevel, warning, error } = piAgent.resolveCliModel({ cliModel: wanted, modelRuntime: runtime });
  if (!model) throw new Error(error ?? `Model "${wanted}" not found.`);
  if (!await runtime.checkAuth(model.provider)) throw new Error(`Pi has no credentials for provider "${model.provider}".`);

  const level = piAi.clampThinkingLevel(model, thinkingLevel ??
    settings.getModelThinkingLevel(model.provider, model.id) ?? settings.getDefaultThinkingLevel() ?? 'medium');
  const retry = settings.getRetrySettings();
  return {
    label: `${model.provider}/${model.id}`,
    contextWindow: model.contextWindow,
    priced: Boolean(model.cost?.input || model.cost?.output),
    warning,
    retry: (request, signal) => piAi.retryAssistantCall(request, retry, signal),
    complete: (context, { signal, sessionId }) => runtime.completeSimple(model, context, {
      signal, sessionId, ...(level === 'off' ? {} : { reasoning: level }),
    }),
    close: () => runtime.settleCredentialWrites(),
  };
}
