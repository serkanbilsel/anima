// The 1.1 GB GGUF is far above Metro's 512 MB asset limit, so it is NOT bundled through Metro.
// On Android it is read from the app's own external files folder (pushed by scripts/push-model.ps1).
export const BUNDLED_MODEL: number | null = null;
export const EXTERNAL_MODEL_PATH =
  '/storage/emulated/0/Android/data/com.cemaa.ai/files/qwen2.5-1.5b-instruct-q4_k_m.gguf';
