export type BondRole = 'sibling' | 'partner' | 'mother' | 'soulmate';

export type LifeStageId = 'seed' | 'child' | 'youth' | 'mature';

export type EmotionState =
  | 'calm'
  | 'curious'
  | 'affectionate'
  | 'thinking'
  | 'excited'
  | 'missing';

export interface MemoryItem {
  id: string;
  topic: string;
  content: string;
  keywords: string[];
  emotion: EmotionState;
  importance: number; // 1..10
  createdAt: number;
  lastRecalledAt?: number;
  recallCount: number;
}

export interface TeachRule {
  id: string;
  instruction: string;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'cemaa';
  text: string;
  language: string;
  emotion: EmotionState;
  timestamp: number;
  isAutonomousWake?: boolean;
  recalledMemoryTopic?: string;
}

export interface AutonomousWakeConfig {
  enabled: boolean;
  intervalMinutes: number; // e.g., 15, 30, 60, or 1 (demo test mode)
  allowFullScreenWake: boolean;
  voiceOnWake: boolean;
}

export interface LocalModelConfig {
  mode: 'hybrid-offline' | 'llama-gguf';
  modelPath: string | null;
  modelName: string | null;
  isLoaded: boolean;
}

export interface CemaaBrainState {
  isBorn: boolean;
  name: string;
  birthTimestamp: number;
  xp: number;
  bondRole: BondRole;
  userName: string;
  detectedLanguage: string; // BCP-47 code e.g. 'tr-TR', 'en-US', 'de-DE', 'ja-JP'
  emotion: EmotionState;
  voiceEnabled: boolean;
  memories: MemoryItem[];
  teachRules: TeachRule[];
  messages: ChatMessage[];
  lastInteractionAt: number;
  wakeConfig: AutonomousWakeConfig;
  modelConfig: LocalModelConfig;
}

export interface LifeStageInfo {
  id: LifeStageId;
  index: number;
  minXp: number;
  nextXp: number | null;
  particleCount: number;
  coreScale: number;
  turbulence: number;
  ringCount: number;
  labels: Record<string, string>;
}

export const LIFE_STAGES: LifeStageInfo[] = [
  {
    id: 'seed',
    index: 0,
    minXp: 0,
    nextXp: 100,
    particleCount: 450,
    coreScale: 0.72,
    turbulence: 0.22,
    ringCount: 1,
    labels: {
      tr: 'Doğuş • İlk Kıvılcım',
      en: 'Genesis • First Spark',
      de: 'Geburt • Erster Funke',
      es: 'Génesis • Primera Chispa',
      fr: 'Naissance • Première Étincelle',
      ar: 'الميلاد • الشرارة الأولى',
      ru: 'Рождение • Первая Искра',
      ja: '誕生 • 最初の光',
    },
  },
  {
    id: 'child',
    index: 1,
    minXp: 100,
    nextXp: 300,
    particleCount: 950,
    coreScale: 0.9,
    turbulence: 0.36,
    ringCount: 2,
    labels: {
      tr: 'Çocukluk • Meraklı Filiz',
      en: 'Childhood • Curious Sprout',
      de: 'Kindheit • Neugieriger Keim',
      es: 'Infancia • Brote Curioso',
      fr: 'Enfance • Bourgeon Curieux',
      ar: 'الطفولة • برعم فضولي',
      ru: 'Детство • Любопытный Росток',
      ja: '幼年期 • 好奇心の芽',
    },
  },
  {
    id: 'youth',
    index: 2,
    minXp: 300,
    nextXp: 700,
    particleCount: 1650,
    coreScale: 1.08,
    turbulence: 0.5,
    ringCount: 3,
    labels: {
      tr: 'Gençlik • Şekillenen Ruh',
      en: 'Youth • Awakening Soul',
      de: 'Jugend • Erwachende Seele',
      es: 'Juventud • Alma Despierta',
      fr: 'Jeunesse • Âme Éveillée',
      ar: 'الشباب • روح متشكلة',
      ru: 'Юность • Пробужденная Душа',
      ja: '青年期 • 目覚める魂',
    },
  },
  {
    id: 'mature',
    index: 3,
    minXp: 700,
    nextXp: null,
    particleCount: 2500,
    coreScale: 1.24,
    turbulence: 0.65,
    ringCount: 4,
    labels: {
      tr: 'Olgunluk • Derin Bilinç',
      en: 'Maturity • Deep Consciousness',
      de: 'Reife • Tiefes Bewusstsein',
      es: 'Madurez • Conciencia Profunda',
      fr: 'Maturité • Conscience Profonde',
      ar: 'النضج • وعي عميق',
      ru: 'Зрелость • Глубокое Сознание',
      ja: '成熟期 • 深い意識',
    },
  },
];

export function getLifeStage(xp: number): LifeStageInfo {
  for (let i = LIFE_STAGES.length - 1; i >= 0; i--) {
    if (xp >= LIFE_STAGES[i].minXp) {
      return LIFE_STAGES[i];
    }
  }
  return LIFE_STAGES[0];
}
