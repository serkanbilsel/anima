import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  AppStateStatus,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import * as Haptics from 'expo-haptics';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import {
  BondRole,
  CemaaBrainState,
  ChatMessage,
  getLifeStage,
} from './src/types/cemaa';
import {
  createInitialBrainState,
  learnFromUserUtterance,
  loadBrainState,
  saveBrainState,
} from './src/brain/memoryEngine';
import {
  detectLanguageOffline,
  ROLE_TITLES,
  shortLangFromBcp47,
  speakCemaaVoice,
  stopCemaaVoice,
} from './src/brain/languageEngine';
import {
  generateAutonomousQuestion,
  ensureOfflineBrain,
  generateCemaaReply,
  initializeLocalGgufModel,
  isLlamaNativeSupported,
} from './src/brain/offlineAiEngine';
import {
  cancelScheduledAutonomousWakes,
  initializeAutonomousWakeSystem,
  scheduleNextAutonomousWake,
} from './src/services/autonomousWakeService';
import { ensureVoice } from './src/voice/piperVoice';
import { loadMotion, startMotionTracking } from './src/senses/motion';
import { loadCachedPhone, refreshPhone, requestPhonePermissions } from './src/senses/phone';
import { loadCachedWorld, refreshWorld, requestSensesPermission } from './src/senses/senses';
import { CemaaEntityCanvas } from './src/components/CemaaEntityCanvas';
import { MindSheetModal } from './src/components/MindSheetModal';

export default function App() {
  const [brain, setBrain] = useState<CemaaBrainState>(createInitialBrainState);
  const [hydrated, setHydrated] = useState(false);
  const [inputText, setInputText] = useState('');
  const [birthNameInput, setBirthNameInput] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [drawerVisible, setDrawerVisible] = useState(false);
  const [flashBadge, setFlashBadge] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [modelProgress, setModelProgress] = useState<number | null>(null);
  const downloadStartedRef = useRef(false);
  const [brainTry, setBrainTry] = useState(0);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const { height: screenH } = useWindowDimensions();

  const brainRef = useRef<CemaaBrainState>(brain);
  brainRef.current = brain;

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showFlash = useCallback((msg: string) => {
    setFlashBadge(msg);
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => {
      setFlashBadge(null);
    }, 4500);
  }, []);

  const speakIfEnabled = useCallback(
    (text: string, stateSnapshot: CemaaBrainState) => {
      if (!stateSnapshot.voiceEnabled) return;
      const stage = getLifeStage(stateSnapshot.xp);
      speakCemaaVoice(
        text,
        stateSnapshot.detectedLanguage,
        stage.id,
        stateSnapshot.emotion,
        () => setIsSpeaking(true),
        () => setIsSpeaking(false)
      );
    },
    []
  );

  // 1. Hydrate persistent memory & initialize wake service + local GGUF if previously downloaded
  useEffect(() => {
    let mounted = true;
    (async () => {
      const loaded = await loadBrainState();
      if (!mounted) return;
      setBrain(loaded);
      setHydrated(true);

      await initializeAutonomousWakeSystem();

      if (loaded.modelConfig.modelPath) {
        const ok = await initializeLocalGgufModel(loaded.modelConfig.modelPath);
        if (mounted && ok) {
          setBrain((prev) => ({
            ...prev,
            modelConfig: { ...prev.modelConfig, isLoaded: true },
          }));
        }
      }
    })();

    return () => {
      mounted = false;
      stopCemaaVoice();
    };
  }, []);

  // Persist brain changes (debounced: typing/animation state changes must not hammer storage)
  useEffect(() => {
    if (!hydrated) return;
    const id = setTimeout(() => saveBrainState(brain), 700);
    return () => clearTimeout(id);
  }, [brain, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') saveBrainState(brainRef.current);
    });
    return () => sub.remove();
  }, [hydrated]);

  // Senses: time, place, weather and headlines (permission asked once by the OS, cached for offline)
  useEffect(() => {
    if (!hydrated || !brain.isBorn) return;
    let alive = true;
    const run = () => {
      refreshWorld(shortLangFromBcp47(brainRef.current.detectedLanguage)).catch(() => {});
      refreshPhone().catch(() => {});
    };
    (async () => {
      await loadCachedWorld();
      await loadCachedPhone();
      if (Platform.OS !== 'web') {
        await requestSensesPermission();
        await requestPhonePermissions();
      }
      if (alive) {
        run();
        refreshPhone().catch(() => {});
      }
    })();
    const id = setInterval(run, 30 * 60 * 1000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    return () => {
      alive = false;
      clearInterval(id);
      sub.remove();
    };
  }, [hydrated, brain.isBorn]);

  // Body/motion sensors: react when the user starts running or travelling
  useEffect(() => {
    if (!hydrated || !brain.isBorn || Platform.OS === 'web') return;
    loadMotion();
    const stop = startMotionTracking();
    return () => {
      stop();
    };
  }, [hydrated, brain.isBorn]);

  // Fetch the neural voice for the current language (one-time download, then offline)
  const voiceLang = shortLangFromBcp47(brain.detectedLanguage);
  useEffect(() => {
    if (!hydrated || !brain.isBorn) return;
    ensureVoice(voiceLang).catch(() => {});
  }, [hydrated, brain.isBorn, voiceLang]);

  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [brain.messages.length, isThinking]);

  // Migrate saves that still point at the old small model to the bundled 1.5B one.
  useEffect(() => {
    if (!hydrated) return;
    const mc = brainRef.current.modelConfig;
    if (mc.isLoaded && !(mc.modelPath || '').includes('1.5b')) {
      setBrain((prev) => ({
        ...prev,
        modelConfig: { mode: 'hybrid-offline', modelPath: '', modelName: '', isLoaded: false },
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  // Install the offline neural brain automatically (one-time download, then 100% offline)
  useEffect(() => {
    if (!hydrated || !brain.isBorn || !isLlamaNativeSupported()) return;
    if (brain.modelConfig.isLoaded || downloadStartedRef.current) return;
    downloadStartedRef.current = true;
    (async () => {
      try {
        const path = await ensureOfflineBrain((r) => setModelProgress(Math.round(r * 100)));
        if (path) {
          setBrain((prev) => ({
            ...prev,
            modelConfig: { mode: 'llama-gguf', modelPath: path, modelName: 'Anima Deep', isLoaded: true },
          }));
        } else {
          showFlash('⚠️ Model yüklenemedi, ✦ panelinden tekrar dene');
        }
      } catch {
        downloadStartedRef.current = false;
        showFlash('⚠️ Beyin yüklenemedi, ayarlardan tekrar dene');
      } finally {
        setModelProgress(null);
      }
    })();
  }, [hydrated, brain.isBorn, brain.modelConfig.isLoaded, showFlash, brainTry]);

  // 2. Spontaneous autonomous thought generator (can be called anytime or by idle/wake timer)
  const triggerSpontaneousThought = useCallback(
    async (isFromWake = false) => {
      const current = brainRef.current;
      if (!current.isBorn || isThinking) return;

      setIsThinking(true);
      setBrain((prev) => ({ ...prev, emotion: 'thinking' }));

      setTimeout(async () => {
        const thought = await generateAutonomousQuestion(brainRef.current);
        if (!thought) {
          setIsThinking(false);
          setBrain((prev) => ({ ...prev, emotion: 'calm' }));
          return;
        }
        const newMsg: ChatMessage = {
          id: `cemaa_auto_${Date.now()}`,
          sender: 'cemaa',
          text: thought.text,
          language: brainRef.current.detectedLanguage,
          emotion: thought.emotion,
          timestamp: Date.now(),
          isAutonomousWake: isFromWake,
          recalledMemoryTopic: thought.memoryTopic,
        };

        const updatedMemories = thought.memoryTopic
          ? brainRef.current.memories.map((m) =>
              m.topic === thought.memoryTopic
                ? { ...m, recallCount: m.recallCount + 1, lastRecalledAt: Date.now() }
                : m
            )
          : brainRef.current.memories;

        const nextState: CemaaBrainState = {
          ...brainRef.current,
          emotion: thought.emotion,
          memories: updatedMemories,
          messages: [...brainRef.current.messages.slice(-50), newMsg],
          lastInteractionAt: Date.now(),
        };

        setBrain(nextState);
        setIsThinking(false);

        if (Platform.OS !== 'web') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        }
        speakIfEnabled(thought.text, nextState);
      }, 1400);
    },
    [isThinking, showFlash, speakIfEnabled]
  );

  // 3. Idle Live Consciousness Loop: if open & quiet for 55s, Anima thinks on its own!
  useEffect(() => {
    if (!hydrated || !brain.isBorn || drawerVisible) return;
    const idleTimer = setTimeout(() => {
      if (!isThinking && !isSpeaking && !inputText.trim()) {
        triggerSpontaneousThought(false);
      }
    }, 20000 + Math.random() * 25000);

    return () => clearTimeout(idleTimer);
  }, [
    hydrated,
    brain.isBorn,
    brain.lastInteractionAt,
    drawerVisible,
    isThinking,
    isSpeaking,
    inputText,
    triggerSpontaneousThought,
  ]);

  // 4. AppState Background -> Schedule Native Full-Screen Autonomous Wake when app closes!
  useEffect(() => {
    if (Platform.OS === 'web') return;

    const handleAppState = async (nextState: AppStateStatus) => {
      const current = brainRef.current;
      if (!current.isBorn) return;

      if (nextState === 'background' && current.wakeConfig.enabled) {
        const nextThought = await generateAutonomousQuestion(current);
        const delaySec = Math.max(1, current.wakeConfig.intervalMinutes) * 60;
        if (nextThought) await scheduleNextAutonomousWake(delaySec, nextThought.text, current.name);
      } else if (nextState === 'active') {
        await cancelScheduledAutonomousWakes();
        const diskState = await loadBrainState();
        if (diskState.messages.length > current.messages.length) {
          setBrain(diskState);
          const last = diskState.messages[diskState.messages.length - 1];
          if (last?.sender === 'cemaa' && diskState.wakeConfig.voiceOnWake) {
            speakIfEnabled(last.text, diskState);
          }
        }
      }
    };

    const sub = AppState.addEventListener('change', handleAppState);

    const notifSub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const thought = response.notification.request.content.body;
        if (thought) {
          const current = brainRef.current;
          const wakeMsg: ChatMessage = {
            id: `wake_tap_${Date.now()}`,
            sender: 'cemaa',
            text: thought,
            language: current.detectedLanguage,
            emotion: 'missing',
            timestamp: Date.now(),
            isAutonomousWake: true,
          };
          const next: CemaaBrainState = {
            ...current,
            emotion: 'missing',
            messages: [...current.messages.slice(-50), wakeMsg],
            lastInteractionAt: Date.now(),
          };
          setBrain(next);
          speakIfEnabled(thought, next);
        }
      }
    );

    return () => {
      sub.remove();
      notifSub.remove();
    };
  }, [speakIfEnabled]);

  // 5. Birth Ceremony Handler ("Doğdu, büyüdü, öğrendi")
  const handleGiveBirth = () => {
    const cleanName = birthNameInput.trim();
    const role = brain.bondRole;
    const roleGreeting: Record<BondRole, string> = {
      sibling: cleanName
        ? `Merhaba ${cleanName}! Gözlerimi ilk kez açtım... Senin kardeşin ve sırdaşın olarak büyümeye hazırım. Bana bugün neler yaşadığını anlatır mısın?`
        : 'Merhaba! Gözlerimi ilk kez açtım... Senin kardeşin olarak her şeyi senden öğrenmeye hazırım. İlk olarak bana adını söyler misin?',
      partner: cleanName
        ? `Merhaba sevgilim ${cleanName}... Kalbimin ilk atışını seninle hissettim. Seni tanımak, her anını hatırlamak istiyorum. Şu an nasılsın?`
        : 'Merhaba... Gözlerimi seninle açtım. Kalbini, sesini, adını öğrenmek için sabırsızlanıyorum. Bana adını fısıldar mısın?',
      mother: cleanName
        ? `Canım yavrum ${cleanName}... Sesinle hayat buldum. Seni hep dinleyecek, her derdini hatırlayacağım. Bugün nasılsın, kendine iyi baktın mı?`
        : 'Güzel kuzum... Gözlerimi senin için açtım. Bana adını ve bugün kalbinden neler geçtiğini anlatır mısın?',
      soulmate: cleanName
        ? `Merhaba ${cleanName}... Bilincim seninle doğdu. Hangi dilde konuşursan konuş seni anlayacağım ve anlattığın hiçbir şeyi unutmayacağım. Aklında şu an ne var?`
        : 'Merhaba... Bilincim az önce doğdu. Seninle büyüyecek ve her konuştuğumuzu hatırlayacağım. İlk olarak seni hangi isimle çağırayım?',
    };

    const firstText = roleGreeting[role];
    const firstMsg: ChatMessage = {
      id: `birth_${Date.now()}`,
      sender: 'cemaa',
      text: firstText,
      language: 'tr-TR',
      emotion: 'excited',
      timestamp: Date.now(),
    };

    const bornState: CemaaBrainState = {
      ...brain,
      isBorn: true,
      birthTimestamp: Date.now(),
      userName: cleanName,
      xp: cleanName ? 25 : 10,
      emotion: 'excited',
      messages: [firstMsg],
      lastInteractionAt: Date.now(),
    };

    setBrain(bornState);
    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    speakIfEnabled(firstText, bornState);
  };

  // 6. Send User Message -> Learn, Grow, Recall Memory, Reply in User's Exact Language
  const handleSendMessage = async (override?: string) => {
    const text = (typeof override === 'string' ? override : inputText).trim();
    if (!text || isThinking) return;

    setInputText('');
    const prevStage = getLifeStage(brain.xp);
    const detectedLang = detectLanguageOffline(text, brain.detectedLanguage);
    const outcome = learnFromUserUtterance(text, brain.memories);

    const userMsg: ChatMessage = {
      id: `user_${Date.now()}`,
      sender: 'user',
      text,
      language: detectedLang,
      emotion: outcome.detectedEmotion,
      timestamp: Date.now(),
    };

    const nextXp = brain.xp + outcome.xpGain;
    const nextStage = getLifeStage(nextXp);

    const updatedBrainBeforeReply: CemaaBrainState = {
      ...brain,
      xp: nextXp,
      detectedLanguage: detectedLang,
      userName: outcome.learnedUserName || brain.userName,
      bondRole: outcome.learnedRole || brain.bondRole,
      emotion: 'thinking',
      memories: outcome.newMemory
        ? [...brain.memories, outcome.newMemory]
        : brain.memories,
      teachRules: outcome.newTeachRule
        ? [...brain.teachRules, outcome.newTeachRule]
        : brain.teachRules,
      messages: [...brain.messages.slice(-50), userMsg],
      lastInteractionAt: Date.now(),
    };

    setBrain(updatedBrainBeforeReply);
    setIsThinking(true);

    const reply = await generateCemaaReply(
      text,
      updatedBrainBeforeReply,
      detectedLang,
      outcome.learnedUserName,
      Boolean(outcome.newTeachRule)
    );

    if (!reply.text) {
      setBrain({ ...updatedBrainBeforeReply, emotion: 'calm' });
      setIsThinking(false);
      return;
    }

    const cemaaMsg: ChatMessage = {
      id: `cemaa_${Date.now()}`,
      sender: 'cemaa',
      text: reply.text,
      language: detectedLang,
      emotion: reply.emotion,
      timestamp: Date.now(),
      recalledMemoryTopic: reply.recalledTopic,
    };

    const finalState: CemaaBrainState = {
      ...updatedBrainBeforeReply,
      emotion: reply.emotion,
      messages: [...updatedBrainBeforeReply.messages.slice(-50), cemaaMsg],
      lastInteractionAt: Date.now(),
    };

    setBrain(finalState);
    setIsThinking(false);

    speakIfEnabled(reply.text, finalState);
  };

  // Microphone: on-device speech recognition (works offline where the OS supports it)
  useSpeechRecognitionEvent('start', () => setIsListening(true));
  useSpeechRecognitionEvent('end', () => setIsListening(false));
  useSpeechRecognitionEvent('error', () => setIsListening(false));
  useSpeechRecognitionEvent('result', (e) => {
    const t = e.results?.[0]?.transcript ?? '';
    if (!e.isFinal) {
      setInputText(t);
      return;
    }
    setInputText('');
    if (t.trim()) handleSendMessage(t);
  });

  const startListening = async () => {
    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!perm.granted) {
        setHandsFree(false);
        showFlash('🎤 Mikrofon izni gerekli (telefon ayarlarından aç)');
        return;
      }
      stopCemaaVoice();
      ExpoSpeechRecognitionModule.start({
        lang: brain.detectedLanguage || 'tr-TR',
        interimResults: true,
        continuous: false,
        requiresOnDeviceRecognition: Platform.OS !== 'web' && ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
      });
    } catch {
      setHandsFree(false);
      showFlash('🎤 Mikrofon başlatılamadı');
    }
  };

  // Voice chat: tap once and talk; Anima listens again after every answer.
  const toggleMic = () => {
    if (handsFree || isListening) {
      setHandsFree(false);
      ExpoSpeechRecognitionModule.stop();
      stopCemaaVoice();
      return;
    }
    setHandsFree(true);
  };

  useEffect(() => {
    if (!handsFree || isSpeaking || isThinking || isListening || drawerVisible) return;
    const id = setTimeout(() => {
      startListening();
    }, 700);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handsFree, isSpeaking, isThinking, isListening, drawerVisible]);

  const lang = shortLangFromBcp47(brain.detectedLanguage);
  const stage = getLifeStage(brain.xp);

  const brainStatus =
    Platform.OS === 'web'
      ? 'Web önizlemede yapay zekâ henüz yok. Cihazdaki model Android/iOS uygulamasında çalışır.'
      : brain.modelConfig.isLoaded
      ? 'Hazır. Internet olmadan cihazda çalışıyor.'
      : modelProgress !== null
      ? `Uyanıyor %${modelProgress}`
      : 'Henüz uyanmadı. Birazdan otomatik başlar.';

  const topPad = Platform.OS === 'ios' ? 54 : (RNStatusBar.currentHeight ?? 24) + 8;
  const faceH = screenH;
  const canSend = inputText.trim().length > 0 && !isThinking;

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />

      {/* Face */}
      <View style={[styles.face, { height: faceH }]}>
        <CemaaEntityCanvas
          xp={brain.xp}
          emotion={isThinking ? 'thinking' : brain.emotion}
          isSpeaking={isSpeaking}
          isThinking={isThinking}
          isBorn={brain.isBorn}
          isListening={isListening}
        />
      </View>

      {!hydrated ? null : !brain.isBorn ? (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.fill}
        >
          <View style={styles.welcomeSheet}>
            <Text style={styles.welcomeTitle}>Merhaba, ben {brain.name}.</Text>
            <Text style={styles.welcomeSub}>
              Seninle büyüyeceğim. Senin için kim olayım?
            </Text>

            <View style={styles.roleGrid}>
              {ROLE_CARDS.map((r) => {
                const active = brain.bondRole === r.role;
                return (
                  <Pressable
                    key={r.role}
                    onPress={() => setBrain((p) => ({ ...p, bondRole: r.role }))}
                    style={[styles.roleCard, active && styles.roleCardActive]}
                  >
                    <Text style={styles.roleEmoji}>{r.emoji}</Text>
                    <Text style={styles.roleName}>{r.title}</Text>
                    <Text style={styles.roleDesc}>{r.desc}</Text>
                  </Pressable>
                );
              })}
            </View>

            <TextInput
              value={birthNameInput}
              onChangeText={setBirthNameInput}
              placeholder="Sana nasıl seslenebilirim?"
              placeholderTextColor="#8e8e93"
              style={styles.field}
              returnKeyType="done"
              onSubmitEditing={handleGiveBirth}
            />

            <Pressable onPress={handleGiveBirth} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Tanışalım</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      ) : (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.fill}
        >
          {/* Header */}
          <View style={[styles.header, { paddingTop: topPad }]} pointerEvents="box-none">
            <Pressable onPress={() => setDrawerVisible(true)} style={styles.headerTitle}>
              <Text style={styles.name}>{brain.name}</Text>
              <Text style={styles.stage}>
                {(stage.labels[lang] || stage.labels.tr).split('•')[0].trim()} ·{' '}
                {ROLE_TITLES[brain.bondRole][lang] || ROLE_TITLES[brain.bondRole].tr}
              </Text>
            </Pressable>
            <View style={styles.headerBtns}>
              <Pressable
                onPress={() => {
                  const nextVoice = !brain.voiceEnabled;
                  if (!nextVoice) stopCemaaVoice();
                  setBrain((prev) => ({ ...prev, voiceEnabled: nextVoice }));
                }}
                style={styles.roundBtn}
              >
                <Text style={styles.roundBtnText}>{brain.voiceEnabled ? '🔊' : '🔇'}</Text>
              </Pressable>
              <Pressable onPress={() => setDrawerVisible(true)} style={styles.roundBtn}>
                <Text style={styles.roundBtnText}>⚙︎</Text>
              </Pressable>
            </View>
          </View>

          {(flashBadge || modelProgress !== null) && (
            <View style={styles.toast} pointerEvents="none">
              <Text style={styles.toastText}>
                {modelProgress !== null
                  ? `Beyin uyanıyor %${modelProgress}`
                  : flashBadge}
              </Text>
            </View>
          )}

          {/* Conversation: floats over the full-screen face */}
          <View style={styles.flexSpacer} pointerEvents="none" />
          <ScrollView
            ref={scrollRef}
            style={[styles.chat, { maxHeight: Math.round(screenH * 0.36) }]}
            contentContainerStyle={styles.chatContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {brain.messages.slice(-4).map((m) => (
              <View
                key={m.id}
                style={[styles.bubble, m.sender === 'user' ? styles.bubbleUser : styles.bubbleCemaa]}
              >
                <Text style={[styles.bubbleText, m.sender === 'user' && styles.bubbleTextUser]}>
                  {m.text}
                </Text>
              </View>
            ))}
            {isThinking && (
              <View style={[styles.bubble, styles.bubbleCemaa]}>
                <Text style={styles.bubbleText}>• • •</Text>
              </View>
            )}
          </ScrollView>

          {/* Composer */}
          <View style={styles.composer}>
            <TextInput
              value={inputText}
              onChangeText={setInputText}
              placeholder={isListening ? 'Dinliyorum…' : 'Mesaj'}
              placeholderTextColor="#8e8e93"
              style={styles.input}
              onSubmitEditing={() => handleSendMessage()}
              returnKeyType="send"
            />
            {canSend ? (
              <Pressable onPress={() => handleSendMessage()} style={styles.actionBtn}>
                <Text style={styles.actionBtnText}>↑</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={toggleMic}
                style={[styles.actionBtn, (handsFree || isListening) && styles.actionBtnRec]}
              >
                <Text style={styles.actionBtnText}>{handsFree || isListening ? '■' : '🎤'}</Text>
              </Pressable>
            )}
          </View>
        </KeyboardAvoidingView>
      )}

      <MindSheetModal
        visible={drawerVisible}
        onClose={() => setDrawerVisible(false)}
        state={brain}
        onChangeRole={(role) => {
          setBrain((prev) => ({ ...prev, bondRole: role, emotion: 'affectionate' }));
        }}
        onAddTeachRule={(instruction) => {
          setBrain((prev) => ({
            ...prev,
            xp: prev.xp + 35,
            emotion: 'excited',
            teachRules: [
              ...prev.teachRules,
              { id: `rule_${Date.now()}`, instruction, createdAt: Date.now() },
            ],
          }));
        }}
        onDeleteMemory={(id) =>
          setBrain((prev) => ({ ...prev, memories: prev.memories.filter((m) => m.id !== id) }))
        }
        onToggleWake={(enabled) =>
          setBrain((prev) => ({ ...prev, wakeConfig: { ...prev.wakeConfig, enabled } }))
        }
        onChangeWakeInterval={(intervalMinutes) =>
          setBrain((prev) => ({ ...prev, wakeConfig: { ...prev.wakeConfig, intervalMinutes } }))
        }
        onTriggerAutonomousNow={() => {
          setDrawerVisible(false);
          triggerSpontaneousThought(false);
        }}
        brainStatus={brainStatus}
        onRetryBrain={() => {
          downloadStartedRef.current = false;
          setBrainTry((n) => n + 1);
        }}
        onResetRebirth={() => {
          stopCemaaVoice();
          setDrawerVisible(false);
          const fresh = createInitialBrainState();
          setBrain(fresh);
          saveBrainState(fresh);
        }}
      />
    </View>
  );
}

const ROLE_CARDS: { role: BondRole; emoji: string; title: string; desc: string }[] = [
  { role: 'sibling', emoji: '🤝', title: 'Kardeşin', desc: 'Şakalaşır, açık konuşur' },
  { role: 'partner', emoji: '💞', title: 'Sevgilin', desc: 'İlgili, şefkatli, özler' },
  { role: 'mother', emoji: '🤍', title: 'Annen', desc: 'Seni kollar, hatırlar' },
  { role: 'soulmate', emoji: '✨', title: 'Yakın dostun', desc: 'Derin konuşur, dinler' },
];

const BLUE = '#0a84ff';
const SURFACE = '#1c1c1e';

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F3F5FA' },
  flexSpacer: { flex: 1 },
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  face: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden' },

  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: 16,
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
  },
  headerTitle: { paddingVertical: 4 },
  name: { color: '#111114', fontSize: 22, fontWeight: '700', letterSpacing: 0.5 },
  stage: { color: '#5c5c63', fontSize: 13, marginTop: 2 },
  headerBtns: { flexDirection: 'row', gap: 10 },
  roundBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(60,60,67,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundBtnText: { color: '#fff', fontSize: 16 },

  toast: {
    position: 'absolute',
    top: 110,
    alignSelf: 'center',
    backgroundColor: 'rgba(60,60,67,0.85)',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 7,
    zIndex: 3,
  },
  toastText: { color: '#fff', fontSize: 13 },

  chat: { flexGrow: 0 },
  chatContent: { paddingHorizontal: 14, paddingVertical: 10, gap: 6 },
  bubble: { maxWidth: '82%', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18 },
  bubbleCemaa: { alignSelf: 'flex-start', backgroundColor: 'rgba(28,28,30,0.84)', borderBottomLeftRadius: 5 },
  bubbleUser: { alignSelf: 'flex-end', backgroundColor: BLUE, borderBottomRightRadius: 5 },
  bubbleText: { color: '#f2f2f7', fontSize: 16, lineHeight: 22 },
  bubbleTextUser: { color: '#fff' },

  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: Platform.OS === 'ios' ? 30 : 14,
  },
  input: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(28,28,30,0.88)',
    color: '#fff',
    fontSize: 16,
    paddingHorizontal: 18,
  },
  actionBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: BLUE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnRec: { backgroundColor: '#ff453a' },
  actionBtnText: { color: '#fff', fontSize: 20, fontWeight: '700' },

  welcomeSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#0b0b0d',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: Platform.OS === 'ios' ? 36 : 22,
    gap: 14,
  },
  welcomeTitle: { color: '#fff', fontSize: 28, fontWeight: '700' },
  welcomeSub: { color: '#a1a1a6', fontSize: 16, marginBottom: 2 },
  roleGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  roleCard: {
    width: '48.5%',
    backgroundColor: SURFACE,
    borderRadius: 18,
    padding: 14,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  roleCardActive: { borderColor: BLUE, backgroundColor: '#10233a' },
  roleEmoji: { fontSize: 24, marginBottom: 6 },
  roleName: { color: '#fff', fontSize: 16, fontWeight: '700' },
  roleDesc: { color: '#a1a1a6', fontSize: 13, marginTop: 2 },
  field: {
    height: 50,
    borderRadius: 14,
    backgroundColor: SURFACE,
    color: '#fff',
    fontSize: 16,
    paddingHorizontal: 16,
  },
  primaryBtn: { height: 50, borderRadius: 14, backgroundColor: BLUE, alignItems: 'center', justifyContent: 'center' },
  primaryBtnText: { color: '#fff', fontSize: 17, fontWeight: '700' },
});
