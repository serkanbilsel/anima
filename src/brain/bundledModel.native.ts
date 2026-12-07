// Native build: the Deep (1.5B) model ships inside the app. Metro skips it when the file is absent.
let model: number | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  model = require('../../assets/models/qwen2.5-1.5b-instruct-q4_k_m.gguf');
} catch {
  model = null;
}
export const BUNDLED_MODEL: number | null = model;
