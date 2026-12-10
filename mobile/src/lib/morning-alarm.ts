import { NativeModule, requireOptionalNativeModule } from 'expo';
import * as Notifications from 'expo-notifications';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Linking, Platform } from 'react-native';

import { useClasses } from '@/lib/classes';
import { DAYS, classesOn, formatClock, type ClassEntry } from '@/lib/schedule';

export type AlarmStatus = 'authorized' | 'denied' | 'notDetermined' | 'unsupported';
/** `weekday` counts from 1 for Sunday, the way both phones number days. */
export type MorningAlarm = { weekday: number; hour: number; minute: number; title: string };

declare class ClassAlarmModule extends NativeModule<Record<never, never>> {
  status(): AlarmStatus;
  requestAccess(): Promise<AlarmStatus>;
  setAlarms(alarms: MorningAlarm[]): Promise<void>;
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

/** One alarm for each day with class, `lead` minutes before the first one starts. */
export function morningAlarms(classes: ClassEntry[], lead: AlarmLead): MorningAlarm[] {
  const alarms: MorningAlarm[] = [];
  DAYS.forEach((day, index) => {
    const first = classesOn(classes, day)[0];
    if (!first || first.start - lead < 0) return;
    const at = first.start - lead;
    alarms.push({
      weekday: ((index + 1) % 7) + 1,
      hour: Math.floor(at / 60),
      minute: at % 60,
      title: `${first.name} at ${formatClock(first.start)}, ${first.placeId}-${first.room}`,
    });
  });
  return alarms;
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

// One at a time, so a quick run of edits cannot leave two sets of alarms.
let queue: Promise<void> = Promise.resolve();

/** Keeps the phone's alarms matching the classes and the choices here. Mounted once, at the root. */
export function useMorningAlarm() {
  const classes = useClasses();
  const { on, lead } = useAlarmPrefs();
  useEffect(() => {
    if (!native) return;
    const sync = () => {
      queue = queue.then(() => native.setAlarms(on ? morningAlarms(classes, lead) : [])).catch(() => undefined);
    };
    sync();
    // Settings may have changed while the app was away, like alarms allowed again on iPhone.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => sub.remove();
  }, [classes, on, lead]);
}
