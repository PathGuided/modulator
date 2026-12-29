// Model family classification shared across runtime policy resolution and CLI model selection.
// Re-exported from core contracts so lower-layer contract matchers share one canonical classifier.
export { modelFamily, providerFamily } from '../contracts/model-id.mjs';
