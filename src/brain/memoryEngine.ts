import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  BondRole,
  CemaaBrainState,
  EmotionState,
  MemoryItem,
  TeachRule,
} from '../types/cemaa';

export const CEMAA_STORAGE_KEY = '@cemaa/brain_state_v1';

const STOP_WORDS = new Set([
  've', 'ile', 'bir', 'bu', 'şu', 'da', 'de', 'mi', 'mı', 'mu', 'mü', 'ben', 'sen',
  'çok', 'ama', 'için', 'gibi', 'daha', 'var', 'yok', 'olan', 'olarak', 'bana', 'sana',
  'the', 'and', 'for', 'that', 'this', 'with', 'you', 'are', 'was', 'have', 'from',
  'about', 'just', 'like', 'what', 'when', 'where', 'your', 'my', 'me',
]);

export function createInitialBrainState(): CemaaBrainState {
  const now = Date.now();
  return {
    isBorn: false,
    name: 'Anima',
    birthTimestamp: now,
    xp: 0,
    bondRole: 'sibling',
    userName: '',
    detectedLanguage: 'tr-TR',
    emotion: 'curious',
    voiceEnabled: true,
    memories: [],
    teachRules: [],
    messages: [],
    lastInteractionAt: now,
    wakeConfig: {
      enabled: true,
      intervalMinutes: 15,
      allowFullScreenWake: true,
      voiceOnWake: true,
    },
    modelConfig: {
      mode: 'hybrid-offline',
      modelPath: null,
      modelName: null,
      isLoaded: false,
    },
  };
}

export async function loadBrainState(): Promise<CemaaBrainState> {
  try {
    const raw = await AsyncStorage.getItem(CEMAA_STORAGE_KEY);
    if (!raw) return createInitialBrainState();
    const parsed = JSON.parse(raw) as Partial<CemaaBrainState>;
    return {
      ...createInitialBrainState(),
      ...parsed,
      name: !parsed.name || parsed.name === 'CEMAA' ? 'Anima' : parsed.name,
    };
  } catch {
    return createInitialBrainState();
  }
}

export async function saveBrainState(state: CemaaBrainState): Promise<void> {
  try {
    await AsyncStorage.setItem(CEMAA_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage race
  }
}

export function extractKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    )
  ).slice(0, 10);
}

export interface LearningOutcome {
  learnedUserName?: string;
  learnedRole?: BondRole;
  newTeachRule?: TeachRule;
  newMemory?: MemoryItem;
  xpGain: number;
  detectedEmotion: EmotionState;
}

/**
 * Analyzes user input like a growing human mind:
 * - Recognizes user's name
 * - Recognizes relationship training ("kardeşim ol", "sevgilim gibi konuş", "annem gibi")
 * - Captures explicit behavioural teachings ("unutma", "öğren", "bundan sonra...")
 * - Stores meaningful life topics into long-term episodic memory
 */
export function learnFromUserUtterance(
  text: string,
  existingMemories: MemoryItem[]
): LearningOutcome {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  let xpGain = 14;
  let detectedEmotion: EmotionState = 'calm';
  let learnedUserName: string | undefined;
  let learnedRole: BondRole | undefined;
  let newTeachRule: TeachRule | undefined;
  let newMemory: MemoryItem | undefined;

  // 1. Detect user's name across TR / EN / DE / ES / FR
  const namePatterns = [
    /(?:benim adım|adım|ismim)\s+([A-ZÇĞİÖŞÜa-zçğıöşü]{2,18})(?:\s|$|[.,!])/i,
    /\bbana\s+([A-ZÇĞİÖŞÜa-zçğıöşü]{2,18})\s+de(?:\s|$|[.,!])/i,
    /(?:my name is|call me)\s+([A-Za-z]{2,18})(?:$|[.,!\s])/i,
    /\b(?:I am|I'm)\s+([A-Z][a-z]{1,17})(?:$|[.,!\s])/,
    /(?:ich heiße|mein name ist)\s+([A-Za-zÄÖÜäöüß]{2,18})/i,
    /(?:me llamo|mi nombre es)\s+([A-Za-zÁÉÍÓÚÑáéíóúñ]{2,18})/i,
    /(?:je m'appelle)\s+([A-Za-zÀ-ÿ]{2,18})/i,
  ];

  for (const regex of namePatterns) {
    const match = trimmed.match(regex);
    if (match?.[1]) {
      const candidate = match[1].trim();
      const disallowed = ['iyi', 'kötü', 'yorgun', 'mutlu', 'merhaba', 'selam', 'fine', 'good', 'sad', 'tired', 'here', 'happy', 'okay', 'sorry', 'back', 'bored', 'hungry'];
      if (!disallowed.includes(candidate.toLowerCase())) {
        learnedUserName = candidate.charAt(0).toUpperCase() + candidate.slice(1);
        xpGain += 25;
        detectedEmotion = 'excited';
        break;
      }
    }
  }

  // 2. Detect relationship role training
  if (/(kardeş|abi|abla|bro|sibling|brother|sister)/i.test(lower)) {
    if (/(ol\b|gibi|you are|be my)/i.test(lower)) {
      learnedRole = 'sibling';
      xpGain += 20;
      detectedEmotion = 'excited';
    }
  } else if (/(sevgili|aşkım|hayatım|partner|lover|girlfriend|boyfriend|darling)/i.test(lower)) {
    if (/(ol\b|gibi|you are|be my|konuş)/i.test(lower)) {
      learnedRole = 'partner';
      xpGain += 20;
      detectedEmotion = 'affectionate';
    }
  } else if (/(anne|annem|mom|mother|mama)/i.test(lower)) {
    if (/(ol\b|gibi|you are|be my|şefkat)/i.test(lower)) {
      learnedRole = 'mother';
      xpGain += 20;
      detectedEmotion = 'affectionate';
    }
  }

  // 3. Detect explicit teaching rules ("öğren:", "unutma", "bundan sonra", "remember that", "always")
  const teachTrigger =
    /^(öğren[:\s]|unutma[:\s]|bundan sonra|her zaman|bana hep|remember that|never forget|from now on|always call me)/i;
  if (teachTrigger.test(trimmed)) {
    newTeachRule = {
      id: `rule_${Date.now()}`,
      instruction: trimmed,
      createdAt: Date.now(),
    };
    xpGain += 35;
    detectedEmotion = 'excited';
  }

  // 4. Detect emotional tone of the conversation
  if (/(üzgün|yorgun|kötü|yalnız|kork|stres|ağla|sad|tired|lonely|stressed|anxious|hurt)/i.test(lower)) {
    detectedEmotion = 'affectionate';
  } else if (/(seviyorum|özledim|canım|iyi ki|love you|miss you|happy|mutlu|harika)/i.test(lower)) {
    detectedEmotion = 'affectionate';
  } else if (/\?$|^(neden|nasıl|ne\b|kim|why|how|what|do you)/i.test(lower)) {
    detectedEmotion = 'curious';
  }

  // 5. Extract episodic topic memory if meaningful (>= 4 words or high-signal personal statement)
  const keywords = extractKeywords(trimmed);
  const isPersonalFact =
    /(?<![\p{L}])(seviyorum|sevmem|çalışıyorum|okuyorum|hayalim|hedefim|bugün|yarın|iş|okul|proje|ailem|arkadaş|love|hate|working|studying|dream|goal|today|tomorrow|project)(?![\p{L}])/iu.test(
      lower
    );

  if ((keywords.length >= 2 && trimmed.length >= 16 && !trimmed.endsWith('?')) || isPersonalFact) {
    const topic = keywords.slice(0, 3).join(' • ') || trimmed.slice(0, 24);
    const duplicate = existingMemories.some(
      (m) => m.content.toLowerCase() === lower
    );

    if (!duplicate) {
      newMemory = {
        id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        topic,
        content: trimmed,
        keywords,
        emotion: detectedEmotion,
        importance: isPersonalFact ? 8 : 5,
        createdAt: Date.now(),
        recallCount: 0,
      };
      xpGain += 18;
    }
  }

  return {
    learnedUserName,
    learnedRole,
    newTeachRule,
    newMemory,
    xpGain,
    detectedEmotion,
  };
}

/**
 * Associative memory retrieval: finds top memories matching current topic,
 * or surfaces high-importance memories when thinking autonomously.
 */
export function recallMemories(
  query: string,
  memories: MemoryItem[],
  limit = 3
): MemoryItem[] {
  if (memories.length === 0) return [];
  const queryKeywords = extractKeywords(query);

  if (queryKeywords.length === 0) {
    return [...memories]
      .sort((a, b) => b.importance * 1000 + b.createdAt * 0.0001 - (a.importance * 1000 + a.createdAt * 0.0001))
      .slice(0, limit);
  }

  const scored = memories.map((mem) => {
    let overlap = 0;
    for (const qk of queryKeywords) {
      if (mem.keywords.some((mk) => mk.includes(qk) || qk.includes(mk))) {
        overlap += 3;
      }
    }
    const recencyBoost = Math.max(0, 1 - (Date.now() - mem.createdAt) / (1000 * 60 * 60 * 24 * 14));
    return {
      mem,
      score: overlap + mem.importance * 0.35 + recencyBoost,
      overlap,
    };
  });

  return scored
    .filter((item) => item.overlap > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.mem);
}

/**
 * Picks an interesting memory that Anima hasn't asked about recently
 * so it can bring up past topics on its own like a real human.
 */
export function pickMemoryForAutonomousThought(memories: MemoryItem[]): MemoryItem | null {
  if (memories.length === 0) return null;
  const sorted = [...memories].sort((a, b) => {
    const aPenalty = a.recallCount * 3;
    const bPenalty = b.recallCount * 3;
    return b.importance - bPenalty - (a.importance - aPenalty);
  });
  return sorted[0] ?? null;
}
