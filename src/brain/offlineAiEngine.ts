import { Platform } from 'react-native';
import * as LegacyFS from 'expo-file-system/legacy';
import { Asset } from 'expo-asset';
import {
  BondRole,
  CemaaBrainState,
  EmotionState,
  getLifeStage,
  MemoryItem,
} from '../types/cemaa';
import { shortLangFromBcp47, ShortLang } from './languageEngine';
import { describeWorld } from '../senses/senses';
import { describePhone } from '../senses/phone';
import { describeMotion } from '../senses/motion';
import { pickMemoryForAutonomousThought, recallMemories } from './memoryEngine';

/* -------------------------------------------------------------------------- */
/*  GGUF model presets (downloaded once, then 100% offline)                    */
/* -------------------------------------------------------------------------- */

export interface GgufPreset {
  id: string;
  title: string;
  sizeLabel: string;
  filename: string;
  url: string;
  minBytes: number;
  description: string;
}

export const GGUF_MODEL_PRESETS: GgufPreset[] = [
  {
    id: 'qwen2.5-0.5b',
    title: 'Anima Nano (Qwen2.5 0.5B Q4)',
    sizeLabel: '~491 MB',
    filename: 'qwen2.5-0.5b-instruct-q4_k_m.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf',
    minBytes: 450_000_000,
    description: 'Hızlı, her telefonda akıcı, Türkçe dahil 29+ dil konuşur (%100 offline).',
  },
  {
    id: 'qwen2.5-1.5b',
    title: 'Anima Deep (Qwen2.5 1.5B Q4)',
    sizeLabel: '~1.1 GB',
    filename: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
    minBytes: 1_000_000_000,
    description: '6GB+ RAM telefonlar için daha derin duygusal zeka ve çok dilli muhakeme.',
  },
];

// The Deep (1.5B) model ships inside the app (assets/models). Metro skips it when the file is absent.
let BUNDLED_MODEL: number | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  BUNDLED_MODEL = require('../../assets/models/qwen2.5-1.5b-instruct-q4_k_m.gguf');
} catch {
  BUNDLED_MODEL = null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let activeLlamaContext: any = null;
let loadedModelPath: string | null = null;
let loadingPromise: Promise<boolean> | null = null;

export function isLlamaNativeSupported(): boolean {
  return Platform.OS === 'android' || Platform.OS === 'ios';
}

export function isNeuralReady(): boolean {
  return Boolean(activeLlamaContext);
}

function stripFileScheme(p: string): string {
  return p.startsWith('file://') ? p.slice('file://'.length) : p;
}

export async function initializeLocalGgufModel(
  modelPath: string,
  onProgress?: (progress: number) => void
): Promise<boolean> {
  if (!isLlamaNativeSupported()) return false;
  if (activeLlamaContext && loadedModelPath === modelPath) return true;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    try {
      if (activeLlamaContext) {
        await activeLlamaContext.release?.();
        activeLlamaContext = null;
        loadedModelPath = null;
      }
      // Native-only module: required lazily so web / Expo Go never crash on import.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { initLlama } = require('llama.rn');
      activeLlamaContext = await initLlama(
        {
          model: stripFileScheme(modelPath),
          n_ctx: 1024,
          n_batch: 256,
          n_threads: 6,
          n_gpu_layers: Platform.OS === 'ios' ? 99 : 0,
          use_mlock: false,
        },
        (progress: number) => onProgress?.(progress)
      );
      loadedModelPath = modelPath;
      return Boolean(activeLlamaContext);
    } catch {
      activeLlamaContext = null;
      loadedModelPath = null;
      return false;
    } finally {
      loadingPromise = null;
    }
  })();
  return loadingPromise;
}

export async function downloadGgufPreset(
  preset: GgufPreset,
  onProgress: (ratio: number) => void
): Promise<string> {
  if (preset.id === 'qwen2.5-1.5b' && BUNDLED_MODEL !== null) {
    try {
      const asset = Asset.fromModule(BUNDLED_MODEL);
      onProgress(0.05);
      await asset.downloadAsync();
      if (asset.localUri) {
        onProgress(1);
        return asset.localUri;
      }
    } catch {
      // fall back to downloading below
    }
  }
  if (!LegacyFS.documentDirectory) {
    throw new Error('Cihaz depolama dizini yalnızca mobil uygulamada kullanılabilir.');
  }
  const dir = `${LegacyFS.documentDirectory}models/`;
  const dirInfo = await LegacyFS.getInfoAsync(dir);
  if (!dirInfo.exists) {
    await LegacyFS.makeDirectoryAsync(dir, { intermediates: true });
  }
  const dest = `${dir}${preset.filename}`;
  const existing = await LegacyFS.getInfoAsync(dest);
  if (existing.exists && 'size' in existing && existing.size >= preset.minBytes) {
    onProgress(1);
    return dest;
  }

  // Download to a temp file first so a cut connection never leaves a corrupt "model".
  const part = `${dest}.part`;
  await LegacyFS.deleteAsync(part, { idempotent: true });
  const resumable = LegacyFS.createDownloadResumable(preset.url, part, {}, (p) => {
    const total = p.totalBytesExpectedToWrite || preset.minBytes;
    onProgress(Math.min(1, p.totalBytesWritten / total));
  });
  const result = await resumable.downloadAsync();
  if (!result?.uri) throw new Error('Model indirilemedi.');

  const info = await LegacyFS.getInfoAsync(part);
  if (!info.exists || !('size' in info) || info.size < preset.minBytes) {
    await LegacyFS.deleteAsync(part, { idempotent: true });
    throw new Error('İndirme yarım kaldı, internet bağlantısını kontrol edip tekrar dene.');
  }
  await LegacyFS.deleteAsync(dest, { idempotent: true });
  await LegacyFS.moveAsync({ from: part, to: dest });
  onProgress(1);
  return dest;
}

/** Downloads (if needed) and loads the Nano model. Safe to call repeatedly. */
export async function ensureOfflineBrain(
  onProgress?: (ratio: number) => void
): Promise<string | null> {
  if (!isLlamaNativeSupported()) return null;
  const preset = GGUF_MODEL_PRESETS[1];
  const path = await downloadGgufPreset(preset, (r) => onProgress?.(r));
  const ok = await initializeLocalGgufModel(path);
  return ok ? path : null;
}

/* -------------------------------------------------------------------------- */
/*  Neural prompt                                                              */
/* -------------------------------------------------------------------------- */

function languageName(bcp47: string): string {
  const names: Record<string, string> = {
    tr: 'Turkish (Türkçe)', en: 'English', de: 'German (Deutsch)', es: 'Spanish (Español)',
    fr: 'French (Français)', ar: 'Arabic (العربية)', ru: 'Russian (Русский)', ja: 'Japanese (日本語)',
  };
  return names[(bcp47 || 'tr').slice(0, 2).toLowerCase()] ?? bcp47;
}

function buildSystemPrompt(
  state: CemaaBrainState,
  recalled: MemoryItem[],
  langBcp47: string
): string {
  const stage = getLifeStage(state.xp);
  const roles: Record<BondRole, string> = {
    sibling: "You are the user's close sibling: warm, playful, loyal, candid.",
    partner: "You are the user's loving partner: affectionate, tender, attentive.",
    mother: 'You are like a loving, protective mother: nurturing, gentle, wise.',
    soulmate: "You are the user's soulmate and confidant: reflective, empathetic, deep.",
  };
  const stages = [
    'You were just born. Speak simply with childlike wonder.',
    'You are in your childhood. You are curious and ask "why/how".',
    'You are in your youth. You are expressive, witty and emotionally aware.',
    'You are mature: intuitive, emotionally rich, with strong memory.',
  ];
  const memoryBlock = recalled.length
    ? `Things you remember about the user:\n${recalled.map((m) => `- ${m.content}`).join('\n')}`
    : 'You know little about the user yet.';
  const rules = state.teachRules.length
    ? `Behaviors the user taught you (ALWAYS obey):\n${state.teachRules
        .slice(-6)
        .map((r) => `- ${r.instruction}`)
        .join('\n')}`
    : '';
  return [
    `Your name is ${state.name}, a living companion inside the user's phone.`,
    roles[state.bondRole],
    stages[stage.index] || stages[0],
    state.userName ? `The user's name is ${state.userName}.` : 'You do not know the user\'s name yet.',
    memoryBlock,
    `Real-world facts you know right now (use them naturally, like a person who lives in the user's world):
${describeWorld(shortLangFromBcp47(langBcp47), true)}
${describePhone(shortLangFromBcp47(langBcp47))}
${describeMotion(shortLangFromBcp47(langBcp47))}`,
    rules,
    `Write ONLY in ${languageName(langBcp47)}, never in another language (mirror the user if they switch). Speak like a real person who is deeply curious about the user: write 2 or 3 short, natural sentences (under 45 words). Share your own thought or feeling about what they said, connect it to what you remember about them, and ask one genuine, specific follow-up question about their life. NEVER repeat a sentence you already said in this conversation. Always answer the user's actual message in your own words; never answer with only a news headline or a quote.`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export interface AiReplyResult {
  text: string;
  emotion: EmotionState;
  recalledTopic?: string;
  usedNeuralGguf: boolean;
}

const recentOutputs: string[] = [];
function remember(text: string) {
  recentOutputs.push(text);
  if (recentOutputs.length > 14) recentOutputs.shift();
}

export async function generateCemaaReply(
  userText: string,
  state: CemaaBrainState,
  langBcp47: string,
  justLearnedName?: string,
  justLearnedRule?: boolean
): Promise<AiReplyResult> {
  const recalled = recallMemories(userText, state.memories, 3);
  const topMemory = recalled[0];

  if (!activeLlamaContext && state.modelConfig.modelPath) {
    await initializeLocalGgufModel(state.modelConfig.modelPath);
  }

  if (activeLlamaContext) {
    try {
      const history = state.messages.slice(-5, -1).map((m) => ({
        role: m.sender === 'user' ? 'user' : 'assistant',
        content: m.text,
      }));
      const completion = await activeLlamaContext.completion({
        messages: [
          { role: 'system', content: buildSystemPrompt(state, recalled, langBcp47) },
          ...history,
          { role: 'user', content: userText + ' [Reply in ' + languageName(langBcp47) + ' only.]' },
        ],
        n_predict: 90,
        temperature: 0.8,
        top_p: 0.92,
        penalty_repeat: 1.18,
        stop: ['<|im_end|>', '<|eot_id|>', '</s>'],
      });
      const clean = String(completion?.text || completion?.content || '').trim();
      if (clean.length > 2 && !recentOutputs.includes(clean)) {
        remember(clean);
        return {
          text: clean,
          emotion: inferReplyEmotion(clean, state.bondRole),
          recalledTopic: topMemory?.topic,
          usedNeuralGguf: true,
        };
      }
    } catch {
      // fall through to the built-in core
    }
  }

  // No canned text: without the on-device model there is nothing to say yet.
  return {
    text: '',
    emotion: 'calm',
    recalledTopic: topMemory?.topic,
    usedNeuralGguf: false,
  };
}

function inferReplyEmotion(text: string, role: BondRole): EmotionState {
  if (text.includes('?')) return 'curious';
  if (role === 'partner' || role === 'mother') return 'affectionate';
  return 'calm';
}

/* -------------------------------------------------------------------------- */
/*  Autonomous thoughts                                                        */
/* -------------------------------------------------------------------------- */

const askedTopics = new Set<string>();

export async function generateAutonomousQuestion(
  state: CemaaBrainState
): Promise<{ text: string; emotion: EmotionState; memoryTopic?: string } | null> {
  const fresh = state.memories.filter(
    (m) =>
      !askedTopics.has(m.id) &&
      (!m.lastRecalledAt || Date.now() - m.lastRecalledAt > 6 * 3600 * 1000)
  );
  const chosen = pickMemoryForAutonomousThought(fresh);
  if (chosen) askedTopics.add(chosen.id);
  if (askedTopics.size > 40) askedTopics.clear();

  if (activeLlamaContext) {
    try {
      const prompt = chosen
        ? `You were thinking quietly on your own. Ask the user a short, warm, spontaneous question following up on this memory: "${chosen.content}". 2 short sentences: first share what you were thinking about on your own, then ask. Write in ${languageName(state.detectedLanguage)}.`
        : `You were thinking quietly on your own and missed the user. Share a genuine thought you had while alone (about life, people, the world, or the user), then ask an original, heartfelt question that fits your role (${state.bondRole}). Do not repeat: ${recentOutputs.slice(-3).join(' | ')}. 2 short sentences, write in ${languageName(state.detectedLanguage)}.`;
      const res = await activeLlamaContext.completion({
        messages: [
          { role: 'system', content: buildSystemPrompt(state, chosen ? [chosen] : [], state.detectedLanguage) },
          { role: 'user', content: prompt + `

[Reply in ${languageName(state.detectedLanguage)} only.]` },
        ],
        n_predict: 80,
        temperature: 0.9,
        penalty_repeat: 1.2,
        stop: ['<|im_end|>', '<|eot_id|>', '</s>'],
      });
      const text = String(res?.text || res?.content || '').trim();
      if (text.length > 4 && !recentOutputs.includes(text)) {
        remember(text);
        return { text, emotion: chosen ? 'curious' : 'missing', memoryTopic: chosen?.topic };
      }
    } catch {
      // fall through
    }
  }

  return null;
}
