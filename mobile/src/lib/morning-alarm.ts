import { NativeModule, requireOptionalNativeModule } from 'expo';
import * as Notifications from 'expo-notifications';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Linking, Platform } from 'react-native';

import { morningAlarms, type MorningAlarm } from '@/lib/class-reminders';
import { useClasses } from '@/lib/classes';
import { setRefillNotice } from '@/lib/refill-notice';

export type AlarmStatus = 'authorized' | 'denied' | 'notDetermined' | 'unsupported';
type AlarmSpec = Omit<MorningAlarm, 'at' | 'date'> & { date?: string };

declare class ClassAlarmModule extends NativeModule<Record<never, never>> {
  status(): AlarmStatus;
  requestAccess(): Promise<AlarmStatus>;
  setAlarms(alarms: AlarmSpec[]): Promise<number | null>;
  takesDates?(): boolean;
  canRingOnTime?(): boolean;
  openOnTimeSettings?(): void;
  isBlocked?(): boolean;
  openAlarmSettings?(): void;
}

// Only in builds made after this module was added.
const native = requireOptionalNativeModule<ClassAlarmModule>('ClassAlarm');

export const ALARM_LEADS = [45, 60, 90, 120] as const;
export type AlarmLead = (typeof ALARM_LEADS)[number];
const isAlarmLead = (value: unknown): value is AlarmLead => (ALARM_LEADS as readonly unknown[]).includes(value);

// More than a semester of class days; a phone that holds fewer keeps the soonest.
export const MAX_ALARMS = 120;
const WEEK_MS = 7 * 24 * 60 * 60_000;
const HOUR_MS = 60 * 60_000;

const KEY = 'csimap.morningAlarm';
export type AlarmPrefs = { on: boolean; lead: AlarmLead };
const DEFAULTS: AlarmPrefs = { on: false, lead: 90 };
const listeners = new Set<() => void>();

function load(): AlarmPrefs {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Partial<Record<keyof AlarmPrefs, unknown>>;
    return {
      on: typeof saved.on === 'boolean' ? saved.on : DEFAULTS.on,
      lead: isAlarmLead(saved.lead) ? saved.lead : DEFAULTS.lead,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

let prefs = load();

function save(next: AlarmPrefs) {
  prefs = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Kept for this visit only.
  }
  for (const listener of listeners) listener();
}

export function useAlarmPrefs() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => prefs,
    () => prefs,
  );
}

export const alarmStatus = (): AlarmStatus => native?.status() ?? 'unsupported';
/** Android may hold an alarm back a few minutes unless the student allows exact alarms. */
export const canRingOnTime = () => native?.canRingOnTime?.() ?? true;
export const openOnTimeSettings = () => native?.openOnTimeSettings?.();
/** Turned off in the phone's own Settings after the student switched it on here. */
export const alarmBlocked = () => alarmStatus() === 'denied' || (native?.isBlocked?.() ?? false);
export const openAlarmSettings = () => (native?.openAlarmSettings ? native.openAlarmSettings() : void Linking.openSettings());

/** What this build can take. Before 1.2.0 (27) alarms only repeat weekly, so it gets the week ahead and is corrected each time the app opens. */
function specs(alarms: MorningAlarm[]): AlarmSpec[] {
  if (native?.takesDates?.()) return alarms.map(({ date, weekday, hour, minute, title }) => ({ date, weekday, hour, minute, title }));
  const limit = Date.now() + WEEK_MS;
  return alarms.filter((alarm) => alarm.at.getTime() < limit).map(({ weekday, hour, minute, title }) => ({ weekday, hour, minute, title }));
}

/** Asks for what the phone needs the first time, from the switch the student flips. */
export async function turnOnMorningAlarm(): Promise<AlarmStatus> {
  if (!native) return 'unsupported';
  let status = native.status();
  if (status === 'unsupported') return status;
  if (status === 'notDetermined') status = await native.requestAccess();
  if (status !== 'authorized') return 'denied';
  if (Platform.OS === 'android') {
    const current = await Notifications.getPermissionsAsync();
    const granted = current.granted || (current.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
    if (!granted) return 'denied';
  }
  save({ ...prefs, on: true });
  return 'authorized';
}

export const turnOffMorningAlarm = () => save({ ...prefs, on: false });
export const setAlarmLead = (lead: AlarmLead) => save({ ...prefs, lead });

/** What the phone said the last time the alarms were set, so a silent failure shows up on the switch. */
export type AlarmSync = { wanted: number; set: number | null; error?: string };
let lastSync: AlarmSync | null = null;
const syncListeners = new Set<() => void>();

export function useAlarmSync() {
  return useSyncExternalStore(
    (listener) => {
      syncListeners.add(listener);
      return () => void syncListeners.delete(listener);
    },
    () => lastSync,
    () => lastSync,
  );
}

function report(next: AlarmSync) {
  lastSync = next;
  if (next.error && __DEV__) console.warn('Morning alarm could not be set:', next.error);
  for (const listener of syncListeners) listener();
}

// One at a time, so a quick run of edits cannot leave two sets of alarms.
let queue: Promise<void> = Promise.resolve();

/** Keeps the phone's alarms matching the classes and the choices here. Mounted once, at the root. */
export function useMorningAlarm() {
  const classes = useClasses();
  const { on, lead } = useAlarmPrefs();
  useEffect(() => {
    if (!native) return;
    const sync = () => {
      const alarms = on ? morningAlarms(classes, lead, new Date(), MAX_ALARMS) : [];
      const wanted = specs(alarms);
      queue = queue
        .then(() => native.setAlarms(wanted))
        .then((set) => {
          const count = typeof set === 'number' ? set : null;
          report({ wanted: wanted.length, set: count });
          // A few before the last one that fits, so there is time to open the app.
          const last = count && count < alarms.length ? alarms[Math.max(0, count - 4)] : undefined;
          return setRefillNotice('refill-alarms', last ? new Date(last.at.getTime() + HOUR_MS) : null, 'Keep your morning alarm going').catch(() => undefined);
        })
        .catch((error: unknown) => report({ wanted: wanted.length, set: null, error: error instanceof Error ? error.message : String(error) }));
    };
    sync();
    // Settings may have changed while the app was away, like alarms allowed again on iPhone.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => sub.remove();
  }, [classes, on, lead]);
}
