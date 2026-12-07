import { Linking, NativeModules, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { CemaaBrainState, ChatMessage } from '../types/cemaa';
import { loadBrainState, saveBrainState } from '../brain/memoryEngine';
import { generateAutonomousQuestion } from '../brain/offlineAiEngine';

export const CEMAA_BG_TASK_NAME = 'CEMAA_AUTONOMOUS_THOUGHT_TASK';
export const CEMAA_WAKE_CHANNEL_ID = 'cemaa_fullscreen_wake';

// Configure foreground presentation so spontaneous wake thoughts always surface
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      priority: Notifications.AndroidNotificationPriority.MAX,
    }),
  });
}

// Define Android WorkManager background consciousness task
if (Platform.OS !== 'web') {
  try {
    if (!TaskManager.isTaskDefined(CEMAA_BG_TASK_NAME)) {
      TaskManager.defineTask(CEMAA_BG_TASK_NAME, async () => {
        try {
          const state = await loadBrainState();
          if (!state.isBorn || !state.wakeConfig.enabled) {
            return BackgroundTask.BackgroundTaskResult.Success;
          }

          const idleMs = Date.now() - state.lastInteractionAt;
          const thresholdMs = Math.max(1, state.wakeConfig.intervalMinutes) * 60 * 1000;
          if (idleMs < thresholdMs * 0.75) {
            return BackgroundTask.BackgroundTaskResult.Success;
          }

          const thought = await generateAutonomousQuestion(state);
          if (!thought) return BackgroundTask.BackgroundTaskResult.Success;
          const wakeMsg: ChatMessage = {
            id: `wake_${Date.now()}`,
            sender: 'cemaa',
            text: thought.text,
            language: state.detectedLanguage,
            emotion: thought.emotion,
            timestamp: Date.now(),
            isAutonomousWake: true,
            recalledMemoryTopic: thought.memoryTopic,
          };

          await saveBrainState({
            ...state,
            emotion: thought.emotion,
            messages: [...state.messages.slice(-40), wakeMsg],
            lastInteractionAt: Date.now(),
          });

          // Trigger native AlarmManager full-screen wake immediately if available
          const nativeWake = NativeModules?.CemaaWakeModule;
          if (nativeWake?.scheduleFullScreenWake && state.wakeConfig.allowFullScreenWake) {
            await nativeWake.scheduleFullScreenWake(3, thought.text);
          } else {
              await Notifications.scheduleNotificationAsync({
              content: {
                title: `${state.name} kendi kendine düşündü`,
                body: thought.text,
                sound: true,
                priority: Notifications.AndroidNotificationPriority.MAX,
                interruptionLevel: 'timeSensitive',
                data: { autonomousWake: true, thought: thought.text },
              },
              trigger: null,
            });
          }

          return BackgroundTask.BackgroundTaskResult.Success;
        } catch {
          return BackgroundTask.BackgroundTaskResult.Failed;
        }
      });
    }
  } catch {
    // TaskManager unavailable in web/unsupported host
  }
}

export async function initializeAutonomousWakeSystem(): Promise<void> {
  if (Platform.OS === 'web') return;

  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      await Notifications.requestPermissionsAsync();
    }

    if (Platform.OS === 'android') {
      /* eslint-disable import/namespace */
      await Notifications.setNotificationChannelAsync(CEMAA_WAKE_CHANNEL_ID, {
        name: 'Anima Canlı Bilinç Uyanışı',
        description: 'Uygulama kapalıyken bile Anima kendi kendine düşünüp soru sorar',
        importance: Notifications.AndroidImportance.MAX,
        bypassDnd: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        vibrationPattern: [0, 180, 120, 260],
        enableVibrate: true,
        sound: 'default',
      });
    }

    const isRegistered = await TaskManager.isTaskRegisteredAsync(CEMAA_BG_TASK_NAME);
    if (!isRegistered) {
      await BackgroundTask.registerTaskAsync(CEMAA_BG_TASK_NAME, {
        minimumInterval: 15, // Android WorkManager minimum interval in minutes
      });
    }
  } catch {
    // Ignore in Expo Go if restricted
  }
}

/**
 * Schedules the next autonomous wake cycle whenever the user leaves or closes the app,
 * or lets the user test a 5-second self-opening wake right away!
 */
export async function scheduleNextAutonomousWake(
  delaySeconds: number,
  thoughtText: string,
  cemaaName = 'Anima'
): Promise<'native-fullscreen' | 'notification' | 'web-timer'> {
  if (Platform.OS === 'web') {
    return 'web-timer';
  }

  const nativeWake = NativeModules?.CemaaWakeModule;
  if (nativeWake?.scheduleFullScreenWake) {
    try {
      await nativeWake.scheduleFullScreenWake(delaySeconds, thoughtText);
      return 'native-fullscreen';
    } catch {
      // Fall back to high-priority notification wake
    }
  }

  await Notifications.cancelAllScheduledNotificationsAsync();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: `${cemaaName} sana bir şey sormak istiyor`,
      body: thoughtText,
      sound: true,
      priority: Notifications.AndroidNotificationPriority.MAX,
      interruptionLevel: 'timeSensitive',
      data: { autonomousWake: true, thought: thoughtText },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: Math.max(3, Math.round(delaySeconds)),
      channelId: CEMAA_WAKE_CHANNEL_ID,
    },
  });
  return 'notification';
}

export async function cancelScheduledAutonomousWakes(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await NativeModules?.CemaaWakeModule?.cancelFullScreenWake?.();
  } catch {}
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {}
}

export async function checkAndroidOverlayPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    if (NativeModules?.CemaaWakeModule?.canDrawOverlays) {
      return Boolean(await NativeModules.CemaaWakeModule.canDrawOverlays());
    }
  } catch {}
  return false;
}

export async function openAndroidFullScreenPermissions(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    if (NativeModules?.CemaaWakeModule?.requestOverlayPermission) {
      NativeModules.CemaaWakeModule.requestOverlayPermission();
      return;
    }
    await Linking.sendIntent('android.settings.action.MANAGE_OVERLAY_PERMISSION');
  } catch {
    Linking.openSettings().catch(() => {});
  }
}

export async function openBatteryExemptionSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS');
  } catch {
    Linking.openSettings().catch(() => {});
  }
}

export const setupAutonomousWakePermissions = initializeAutonomousWakeSystem;
export const openAndroidFullAccessSettings = openAndroidFullScreenPermissions;

export async function createAndDispatchAutonomousWake(
  stateOverride?: CemaaBrainState,
  delaySeconds = 10
): Promise<ChatMessage | null> {
  const state = stateOverride ?? (await loadBrainState());
  const thought = await generateAutonomousQuestion(state);
  if (!thought) return null;

  const wakeMsg: ChatMessage = {
    id: `wake_${Date.now()}`,
    sender: 'cemaa',
    text: thought.text,
    language: state.detectedLanguage,
    emotion: thought.emotion,
    timestamp: Date.now() + delaySeconds * 1000,
    isAutonomousWake: true,
    recalledMemoryTopic: thought.memoryTopic,
  };

  await saveBrainState({
    ...state,
    emotion: thought.emotion,
    messages: [...state.messages.slice(-60), wakeMsg],
    lastInteractionAt: Date.now(),
  });

  await scheduleNextAutonomousWake(delaySeconds, thought.text, state.name);
  return wakeMsg;
}

export async function scheduleNextBackgroundThoughtOnExit(
  state: CemaaBrainState
): Promise<void> {
  if (Platform.OS === 'web' || !state.isBorn || !state.wakeConfig.enabled) return;
  const thought = await generateAutonomousQuestion(state);
  if (!thought) return;
  const delaySeconds = Math.max(60, state.wakeConfig.intervalMinutes * 60);
  await scheduleNextAutonomousWake(delaySeconds, thought.text, state.name);
}
