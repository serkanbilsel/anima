import * as Speech from 'expo-speech';
import { speakPiper, stopPiper } from '../voice/piperVoice';
import { voiceLevel } from '../voice/voiceLevel';
import { BondRole, EmotionState, LifeStageId } from '../types/cemaa';

export type ShortLang = 'tr' | 'en' | 'de' | 'es' | 'fr' | 'ar' | 'ru' | 'ja';

const LANG_TO_BCP47: Record<ShortLang, string> = {
  tr: 'tr-TR',
  en: 'en-US',
  de: 'de-DE',
  es: 'es-ES',
  fr: 'fr-FR',
  ar: 'ar-SA',
  ru: 'ru-RU',
  ja: 'ja-JP',
};

export function shortLangFromBcp47(bcp47: string): ShortLang {
  const prefix = (bcp47 || 'tr').slice(0, 2).toLowerCase();
  if (prefix in LANG_TO_BCP47) {
    return prefix as ShortLang;
  }
  return 'tr';
}

/**
 * 100% offline script + word-signature language detector.
 */
export function detectLanguageOffline(input: string, fallbackBcp47 = 'tr-TR'): string {
  const text = input.trim();
  if (!text) return fallbackBcp47;

  // Script checks first
  if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(text)) return 'ja-JP';
  if (/[\u0600-\u06ff]/.test(text)) return 'ar-SA';
  if (/[\u0400-\u04ff]/.test(text)) return 'ru-RU';

  // Turkish specific characters & high-frequency lexicon
  const lower = text.toLowerCase();
  if (/[ğşıİ]/.test(text)) return 'tr-TR';

  const scores: Record<ShortLang, number> = {
    tr: 0,
    en: 0,
    de: 0,
    es: 0,
    fr: 0,
    ar: 0,
    ru: 0,
    ja: 0,
  };

  const tokens = lower.split(/[^\p{L}]+/u).filter(Boolean);

  const lexicons: Record<Exclude<ShortLang, 'ar' | 'ru' | 'ja'>, string[]> = {
    tr: [
      'merhaba', 'selam', 'nasılsın', 'nasilsin', 'ben', 'sen', 'ne', 'neden',
      'evet', 'hayir', 'tamam', 'seni', 'bana', 'benim', 'cok', 'var', 'yok',
      'iyi', 'kardes', 'anne', 'sevgilim', 'canim', 'hatirla', 'ogren', 'bugun',
      'nedir', 'nasil', 'degil', 'bir', 'bu', 'icin', 'ama', 'cunku', 'gunaydin', 'tesekkurler', 'ederim',
    ],
    en: [
      'hello', 'hi', 'hey', 'how', 'are', 'you', 'what', 'why', 'who', 'my',
      'name', 'is', 'love', 'remember', 'learn', 'today', 'feel', 'think',
      'good', 'thanks', 'please', 'with', 'about', 'miss',
    ],
    de: [
      'hallo', 'wie', 'geht', 'dir', 'ich', 'bin', 'du', 'bist', 'und', 'nicht',
      'warum', 'heute', 'bitte', 'danke', 'mein', 'liebe', 'erinnere', 'lernen',
    ],
    es: [
      'hola', 'como', 'estas', 'soy', 'que', 'por', 'para', 'con', 'hoy',
      'gracias', 'amor', 'recuerda', 'aprende', 'hermano', 'madre', 'te', 'quiero',
    ],
    fr: [
      'bonjour', 'salut', 'comment', 'vas', 'suis', 'tu', 'est', 'pourquoi',
      'avec', 'merci', 'amour', 'souviens', 'apprends', 'mon', 'ma', 'aujourd',
    ],
  };

  for (const token of tokens) {
    (Object.keys(lexicons) as Array<keyof typeof lexicons>).forEach((lang) => {
      if (lexicons[lang].includes(token)) {
        scores[lang] += 2;
      }
    });
  }

  if (/ß/.test(lower)) scores.de += 3;
  if (/[öüç]/.test(lower)) scores.tr += 1;
  if (/[äöü]/.test(lower)) scores.de += 1;
  if (/[ñ¿¡]/.test(lower)) scores.es += 3;
  if (/[àèùêâ]/.test(lower)) scores.fr += 3;

  let bestLang: ShortLang = shortLangFromBcp47(fallbackBcp47);
  let bestScore = 0;

  (Object.keys(scores) as ShortLang[]).forEach((lang) => {
    if (scores[lang] > bestScore) {
      bestScore = scores[lang];
      bestLang = lang;
    }
  });

  return bestScore > 0 ? LANG_TO_BCP47[bestLang] : fallbackBcp47;
}

export const ROLE_TITLES: Record<BondRole, Record<ShortLang, string>> = {
  sibling: {
    tr: 'Kardeş',
    en: 'Sibling',
    de: 'Geschwister',
    es: 'Hermano/a',
    fr: 'Frère / Sœur',
    ar: 'أخ / أخت',
    ru: 'Брат / Сестра',
    ja: 'きょうだい',
  },
  partner: {
    tr: 'Sevgili',
    en: 'Partner',
    de: 'Liebling',
    es: 'Pareja',
    fr: 'Amour',
    ar: 'حبيب',
    ru: 'Любимый',
    ja: '恋人',
  },
  mother: {
    tr: 'Anne Şefkati',
    en: 'Motherly Care',
    de: 'Mutterherz',
    es: 'Madre',
    fr: 'Maman',
    ar: 'أم حنونة',
    ru: 'Мама',
    ja: '母の温もり',
  },
  soulmate: {
    tr: 'Sırdaş / Dost',
    en: 'Soul Companion',
    de: 'Seelenfreund',
    es: 'Alma Gemela',
    fr: 'Âme Sœur',
    ar: 'رفيق الروح',
    ru: 'Родственная Душа',
    ja: '心の友',
  },
};

export async function speakCemaaVoice(
  text: string,
  languageBcp47: string,
  stage: LifeStageId,
  emotion: EmotionState,
  onStart?: () => void,
  onDone?: () => void
): Promise<void> {
  try {
    const speaking = await Speech.isSpeakingAsync();
    if (speaking) {
      await Speech.stop();
    }
    stopPiper();

    const stagePitch: Record<LifeStageId, number> = {
      seed: 1.14,
      child: 1.07,
      youth: 1.01,
      mature: 0.96,
    };

    const emotionRate: Record<EmotionState, number> = {
      calm: 0.96,
      curious: 1.02,
      affectionate: 0.93,
      thinking: 0.9,
      excited: 1.08,
      missing: 0.92,
    };

    // 1) Offline neural voice (Piper). 2) Device TTS as fallback.
    const handled = await speakPiper(
      text,
      shortLangFromBcp47(languageBcp47),
      Math.max(0.8, Math.min(1.15, 1 / (emotionRate[emotion] ?? 1))),
      {
        onStart: () => {
          voiceLevel.active = true;
          onStart?.();
        },
        onLevel: (l) => {
          voiceLevel.value = l;
        },
        onDone: () => {
          voiceLevel.active = false;
          voiceLevel.value = 0;
          onDone?.();
        },
      }
    );
    if (handled) return;

    Speech.speak(text, {
      language: languageBcp47,
      pitch: stagePitch[stage] ?? 1.0,
      rate: emotionRate[emotion] ?? 0.98,
      onStart,
      onDone,
      onStopped: onDone,
      onError: () => onDone?.(),
    });
  } catch {
    onDone?.();
  }
}

export async function stopCemaaVoice(): Promise<void> {
  stopPiper();
  voiceLevel.active = false;
  voiceLevel.value = 0;
  try {
    await Speech.stop();
  } catch {
    // ignore if speech engine unavailable
  }
}
