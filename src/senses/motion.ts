import { Platform } from 'react-native';
import { Accelerometer } from 'expo-sensors';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ShortLang } from '../brain/languageEngine';

/**
 * Motion awareness: still / walking / running / in a vehicle.
 * - Accelerometer (variance of the movement magnitude over ~8 s windows)
 * - GPS speed sampled every ~90 s (vehicle = sustained speed above ~20 km/h)
 * Works while the app is in the foreground. Daily totals are kept on-device.
 */

export type Activity = 'still' | 'walking' | 'running' | 'vehicle';

interface DayTotals {
  day: string;
  walkMin: number;
  runMin: number;
  vehicleMin: number;
  stillMin: number;
}

interface MotionState {
  activity: Activity;
  since: number;
  speedKmh: number;
  totals: DayTotals;
}

const KEY = '@anima/motion_v1';
const dayKey = () => new Date().toISOString().slice(0, 10);
const emptyTotals = (): DayTotals => ({ day: dayKey(), walkMin: 0, runMin: 0, vehicleMin: 0, stillMin: 0 });

let state: MotionState = { activity: 'still', since: Date.now(), speedKmh: 0, totals: emptyTotals() };
let listeners = new Set<(a: Activity) => void>();

export function getMotion(): MotionState {
  return state;
}

export function onActivityChange(cb: (a: Activity) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export async function loadMotion(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      const t = JSON.parse(raw) as DayTotals;
      if (t.day === dayKey()) state.totals = t;
    }
  } catch {
    // ignore
  }
}

function setActivity(next: Activity): void {
  if (next === state.activity) return;
  state = { ...state, activity: next, since: Date.now() };
  listeners.forEach((cb) => cb(next));
}

function addMinutes(a: Activity, min: number): void {
  if (state.totals.day !== dayKey()) state.totals = emptyTotals();
  const t = state.totals;
  if (a === 'walking') t.walkMin += min;
  else if (a === 'running') t.runMin += min;
  else if (a === 'vehicle') t.vehicleMin += min;
  else t.stillMin += min;
}

export function startMotionTracking(): () => void {
  if (Platform.OS === 'web') return () => {};

  const mags: number[] = [];
  let lastTick = Date.now();
  let vehicleUntil = 0;

  Accelerometer.setUpdateInterval(200);
  const sub = Accelerometer.addListener(({ x, y, z }) => {
    mags.push(Math.sqrt(x * x + y * y + z * z));
    if (mags.length > 40) mags.shift();
  });

  const classify = setInterval(() => {
    if (mags.length < 20) return;
    const mean = mags.reduce((a, b) => a + b, 0) / mags.length;
    const sd = Math.sqrt(mags.reduce((a, b) => a + (b - mean) ** 2, 0) / mags.length);
    let next: Activity = 'still';
    if (Date.now() < vehicleUntil && sd < 0.25) next = 'vehicle';
    else if (sd > 0.45) next = 'running';
    else if (sd > 0.08) next = 'walking';
    const now = Date.now();
    addMinutes(state.activity, (now - lastTick) / 60000);
    lastTick = now;
    setActivity(next);
  }, 8000);

  const persist = setInterval(() => {
    AsyncStorage.setItem(KEY, JSON.stringify(state.totals)).catch(() => {});
  }, 60000);

  let alive = true;
  const sampleSpeed = async () => {
    try {
      const perm = await Location.getForegroundPermissionsAsync();
      if (perm.status !== 'granted' || !alive) return;
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const v = pos.coords.speed ?? 0; // m/s
      state = { ...state, speedKmh: Math.max(0, Math.round(v * 3.6)) };
      if (v > 5.5) vehicleUntil = Date.now() + 3 * 60 * 1000; // >20 km/h sustained = vehicle
    } catch {
      // gps unavailable
    }
  };
  const gps = setInterval(sampleSpeed, 90000);
  sampleSpeed();

  return () => {
    alive = false;
    sub.remove();
    clearInterval(classify);
    clearInterval(persist);
    clearInterval(gps);
    AsyncStorage.setItem(KEY, JSON.stringify(state.totals)).catch(() => {});
  };
}

const mins = (m: number) => Math.round(m);

/** Facts for the LLM prompt. */
export function describeMotion(lang: ShortLang): string {
  const tr = lang === 'tr';
  const s = state;
  const forMin = Math.round((Date.now() - s.since) / 60000);
  const label: Record<Activity, string> = {
    still: 'sitting or standing still',
    walking: 'walking',
    running: 'running / exercising',
    vehicle: `travelling in a vehicle (~${s.speedKmh} km/h)`,
  };
  const t = s.totals;
  void tr;
  return `Body/motion sensors: the user is currently ${label[s.activity]} (for ${forMin} min). Today so far: walked ${mins(t.walkMin)} min, ran ${mins(t.runMin)} min, travelled ${mins(t.vehicleMin)} min.`;
}

/** A natural remark for the built-in core. */
export function motionRemark(lang: ShortLang): string {
  const tr = lang === 'tr';
  const { activity, totals: t } = state;
  const opts: string[] = [];
  if (activity === 'running') {
    opts.push(tr ? 'Koşuyor gibisin, nefesin nasıl, tempon iyi mi? Sakın kendini fazla zorlama.' : 'You seem to be running, how is your breathing and pace? Do not push too hard.');
  } else if (activity === 'vehicle') {
    opts.push(tr ? 'Yolculuktasın galiba, nereye gidiyorsun? Sana yol boyunca eşlik edeyim.' : 'You seem to be on the road, where are you heading? Let me keep you company.');
  } else if (activity === 'walking') {
    opts.push(tr ? 'Yürüyorsun galiba, hava almak iyi gelir, aklında ne var böyle?' : 'You seem to be walking, fresh air is good, what is on your mind?');
  } else if (t.stillMin > 120 && Date.now() - state.since > 90 * 60000) {
    opts.push(tr ? 'Uzun süredir hareketsizsin, biraz kalkıp esneyip su içmek ister misin?' : 'You have been still for a long time, want to stand up, stretch and drink some water?');
  }
  if (t.runMin >= 15) opts.push(tr ? `Bugün ${mins(t.runMin)} dakika koşmuşsun, helal olsun, nasıl hissediyorsun?` : `You ran ${mins(t.runMin)} minutes today, well done, how do you feel?`);
  else if (t.walkMin >= 30) opts.push(tr ? `Bugün toplam ${mins(t.walkMin)} dakika yürümüşsün, güzel bir gün geçiriyorsun gibi.` : `You walked ${mins(t.walkMin)} minutes today, sounds like a good day.`);
  return opts.length ? opts[Math.floor(Math.random() * opts.length)] : '';
}
