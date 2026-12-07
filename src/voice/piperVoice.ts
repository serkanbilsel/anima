import { Platform } from 'react-native';
import * as LegacyFS from 'expo-file-system/legacy';
import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from 'expo-audio';
import type { TtsEngine } from 'react-native-sherpa-onnx/tts';
import { ShortLang } from '../brain/languageEngine';

/**
 * Offline neural voice (Piper VITS via sherpa-onnx). One voice is downloaded per
 * language the first time it is needed, then everything runs without internet.
 * Languages without a Piper voice (e.g. Japanese) return false so the caller can
 * fall back to the device TTS.
 */

const LOCALES: Partial<Record<ShortLang, string>> = {
  tr: 'tr_TR',
  en: 'en_US',
  de: 'de_DE',
  es: 'es_ES',
  fr: 'fr_FR',
  ar: 'ar_JO',
  ru: 'ru_RU',
};

export interface SpeakCallbacks {
  onStart?: () => void;
  onDone?: () => void;
  /** 0..1 mouth opening, ~25 updates per second while audio plays. */
  onLevel?: (level: number) => void;
}

let engine: TtsEngine | null = null;
let engineLang: ShortLang | null = null;
let engineSampleRate = 22050;
let player: AudioPlayer | null = null;
let levelTimer: ReturnType<typeof setInterval> | null = null;
let speakToken = 0;
const voicePathCache = new Map<ShortLang, string>();
const unavailable = new Set<ShortLang>();

// Native-only modules are required lazily: importing them on web crashes the whole app.
/* eslint-disable @typescript-eslint/no-require-imports */
const nativeTts = () => require('react-native-sherpa-onnx/tts') as typeof import('react-native-sherpa-onnx/tts');
const nativeDl = () =>
  require('react-native-sherpa-onnx/download') as typeof import('react-native-sherpa-onnx/download');
/* eslint-enable @typescript-eslint/no-require-imports */

export function isPiperSupported(): boolean {
  return Platform.OS === 'android' || Platform.OS === 'ios';
}

export function hasPiperVoice(lang: ShortLang): boolean {
  return Boolean(LOCALES[lang]);
}

async function pickVoiceId(locale: string): Promise<string | null> {
  const { listModels, refreshModels, ModelCategory } = nativeDl();
  let models = await listModels(ModelCategory.Tts);
  if (!models.some((m) => m.id.includes(`piper-${locale}`))) {
    models = await refreshModels(ModelCategory.Tts, { forceRefresh: true });
  }
  const candidates = models.filter((m) => m.id.includes(`piper-${locale}`));
  if (!candidates.length) return null;
  const rank = (id: string) => (id.includes('medium') ? 0 : id.includes('low') ? 1 : 2);
  candidates.sort((a, b) => rank(a.id) - rank(b.id) || a.id.length - b.id.length);
  return candidates[0].id;
}

/** Downloads the voice for a language if needed (needs internet only once). */
export async function ensureVoice(
  lang: ShortLang,
  onProgress?: (ratio: number) => void
): Promise<boolean> {
  if (!isPiperSupported() || !LOCALES[lang] || unavailable.has(lang)) return false;
  if (voicePathCache.has(lang)) return true;
  try {
    const id = await pickVoiceId(LOCALES[lang] as string);
    if (!id) {
      unavailable.add(lang);
      return false;
    }
    const { ensureModel, ModelCategory } = nativeDl();
    const res = await ensureModel(ModelCategory.Tts, id, {
      onProgress: (p: { percent?: number }) => onProgress?.((p?.percent ?? 0) / 100),
    });
    voicePathCache.set(lang, res.localPath);
    return true;
  } catch {
    return false;
  }
}

async function loadEngine(lang: ShortLang): Promise<boolean> {
  if (engine && engineLang === lang) return true;
  const path = voicePathCache.get(lang);
  if (!path) return false;
  try {
    await engine?.destroy();
    engine = await nativeTts().createTTS({
      modelPath: { type: 'file', path },
      modelType: 'vits',
      numThreads: 2,
    });
    engineLang = lang;
    engineSampleRate = await engine.getSampleRate();
    return true;
  } catch {
    engine = null;
    engineLang = null;
    return false;
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function toBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i];
    const b = i + 1 < len ? bytes[i + 1] : 0;
    const c = i + 2 < len ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < len ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < len ? B64[c & 63] : '=';
  }
  return out;
}

function encodeWav(samples: ArrayLike<number>, sampleRate: number): Uint8Array {
  const n = samples.length;
  const buf = new Uint8Array(44 + n * 2);
  const dv = new DataView(buf.buffer);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) buf[o + i] = s.charCodeAt(i);
  };
  w(0, 'RIFF');
  dv.setUint32(4, 36 + n * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  w(36, 'data');
  dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

/** RMS envelope in 40 ms windows, normalised to 0..1 (drives lip-sync). */
function buildEnvelope(samples: ArrayLike<number>, sampleRate: number): number[] {
  const win = Math.max(1, Math.floor(sampleRate * 0.04));
  const env: number[] = [];
  for (let i = 0; i < samples.length; i += win) {
    let sum = 0;
    const end = Math.min(samples.length, i + win);
    for (let j = i; j < end; j++) sum += samples[j] * samples[j];
    env.push(Math.sqrt(sum / (end - i)));
  }
  const sorted = [...env].sort((a, b) => a - b);
  const ref = Math.max(0.02, sorted[Math.floor(sorted.length * 0.95)] || 0.1);
  return env.map((v) => Math.min(1, v / ref));
}

export function stopPiper(): void {
  speakToken++;
  if (levelTimer) clearInterval(levelTimer);
  levelTimer = null;
  try {
    player?.pause();
    player?.remove();
  } catch {
    // already released
  }
  player = null;
}

/**
 * Speaks with the neural voice. Resolves true if Piper handled it; false means
 * "use the fallback TTS".
 */
export async function speakPiper(
  text: string,
  lang: ShortLang,
  speed: number,
  cb: SpeakCallbacks = {}
): Promise<boolean> {
  if (!isPiperSupported() || !LOCALES[lang]) return false;
  stopPiper();
  const token = speakToken;
  if (!voicePathCache.has(lang) && !(await ensureVoice(lang))) return false;
  if (token !== speakToken) return true;
  if (!(await loadEngine(lang)) || !engine) return false;

  try {
    const audio = await engine.generateSpeech(text, { sid: 0, speed });
    if (token !== speakToken) return true;
    const rate = audio.sampleRate || engineSampleRate;
    const env = buildEnvelope(audio.samples, rate);
    const uri = `${LegacyFS.cacheDirectory}cemaa_voice_${token}.wav`;
    await LegacyFS.writeAsStringAsync(uri, toBase64(encodeWav(audio.samples, rate)), {
      encoding: LegacyFS.EncodingType.Base64,
    });
    if (token !== speakToken) return true;

    await setAudioModeAsync({ playsInSilentMode: true });
    const p = createAudioPlayer(uri);
    player = p;
    const finish = () => {
      if (token !== speakToken) return;
      stopPiper();
      cb.onLevel?.(0);
      cb.onDone?.();
      LegacyFS.deleteAsync(uri, { idempotent: true }).catch(() => {});
    };
    p.addListener('playbackStatusUpdate', (s) => {
      if (s.didJustFinish) finish();
    });
    p.play();
    cb.onStart?.();
    levelTimer = setInterval(() => {
      const idx = Math.floor(p.currentTime / 0.04);
      cb.onLevel?.(env[Math.min(idx, env.length - 1)] ?? 0);
    }, 40);
    return true;
  } catch {
    return false;
  }
}
