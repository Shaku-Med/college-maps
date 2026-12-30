import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { getPlace } from '@/data/campus';
import { walkGraph } from '@/data/walk-graph';
import { useClasses } from '@/lib/classes';
import { classReminders, isReminderLead, type ReminderLead } from '@/lib/class-reminders';
import { distanceMeters } from '@/lib/geo';
import { usePhonePrefs } from '@/lib/notifications';
import { setRefillNotice } from '@/lib/refill-notice';
import { findRoute } from '@/lib/routing';

// Scheduled on the phone itself, so the class list never leaves it.
const KEY = 'csimap.classReminders';
const ID_PREFIX = 'class-';
const CHANNEL = 'classes';
// iOS keeps 64 waiting notifications per app; this leaves room for the rest. Android holds a whole semester.
const MAX_SCHEDULED = Platform.OS === 'ios' ? 56 : 250;

export type ReminderPrefs = { on: boolean; lead: ReminderLead };
const DEFAULTS: ReminderPrefs = { on: false, lead: 15 };
const listeners = new Set<() => void>();

function load(): ReminderPrefs {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Partial<Record<keyof ReminderPrefs, unknown>>;
    return {
      on: typeof saved.on === 'boolean' ? saved.on : DEFAULTS.on,
      lead: isReminderLead(saved.lead) ? saved.lead : DEFAULTS.lead,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

let prefs = load();

function save(next: ReminderPrefs) {
  prefs = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Kept for this visit only.
  }
  for (const listener of listeners) listener();
}

export function useReminderPrefs() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => prefs,
    () => prefs,
  );
}

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Class reminders',
    importance: AndroidImportance.HIGH,
  });
}

/** Asks for permission the first time, from the switch the student flips. */
export async function turnOnClassReminders(): Promise<'on' | 'denied'> {
  await ensureChannel().catch(() => undefined);
  const current = await Notifications.getPermissionsAsync();
  const granted = current.granted || (current.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
  if (!granted) return 'denied';
  save({ ...prefs, on: true });
  return 'on';
}

export const turnOffClassReminders = () => save({ ...prefs, on: false });
export const setReminderLead = (lead: ReminderLead) => save({ ...prefs, lead });

function walkMeters(fromId: string, toId: string) {
  const from = getPlace(fromId);
  const to = getPlace(toId);
  if (!from || !to) return null;
  return findRoute(walkGraph(), from.coordinate, to.coordinate, { avoidStairs: false })?.distance ?? distanceMeters(from.coordinate, to.coordinate) * 1.3;
}

async function apply(classes: Parameters<typeof classReminders>[0], sound: boolean) {
  const granted = prefs.on && (await Notifications.getPermissionsAsync()).granted;
  // One more than fits, to know whether any are left over.
  const wanted = granted ? classReminders(classes, prefs.lead, walkMeters, new Date(), MAX_SCHEDULED + 1) : [];
  const more = wanted.length > MAX_SCHEDULED;
  const list = wanted.slice(0, MAX_SCHEDULED).map((reminder) => ({
    ...reminder,
    // Everything that shows, so one already waiting the same way is left alone.
    mark: JSON.stringify([reminder.at.getTime(), reminder.title, reminder.body, sound]),
  }));

  const keep = new Map(list.map((reminder) => [`${ID_PREFIX}${reminder.id}`, reminder.mark]));
  const waiting = new Set<string>();
  for (const { identifier, content } of await Notifications.getAllScheduledNotificationsAsync()) {
    if (!identifier.startsWith(ID_PREFIX)) continue;
    if (keep.has(identifier) && content.data?.mark === keep.get(identifier)) waiting.add(identifier);
    else await Notifications.cancelScheduledNotificationAsync(identifier);
  }

  if (list.length > 0) await ensureChannel();
  for (const reminder of list) {
    const identifier = `${ID_PREFIX}${reminder.id}`;
    if (waiting.has(identifier)) continue;
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: {
        title: reminder.title,
        body: reminder.body,
        sound,
        data: { kind: 'class', placeId: reminder.placeId, room: reminder.room, mark: reminder.mark },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: reminder.at, channelId: CHANNEL },
    });
  }
  // A few days before they run out, so there is time to open the app.
  const last = more ? list[Math.max(0, list.length - 8)] : undefined;
  await setRefillNotice('refill-reminders', last ? new Date(last.at.getTime() + 60 * 60_000) : null, 'Keep your class reminders coming');
}

// One at a time, so a quick run of edits cannot leave two sets scheduled.
let queue: Promise<void> = Promise.resolve();

/** Keeps the scheduled reminders matching the classes and the choices on this phone. Mounted once, at the root. */
export function useClassReminders() {
  const classes = useClasses();
  const { on, lead } = useReminderPrefs();
  const { sound } = usePhonePrefs();
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sync = () => {
      queue = queue.then(() => apply(classes, sound)).catch(() => undefined);
    };
    sync();
    // They are set by date now, so opening the app is what tops them up.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => sub.remove();
  }, [classes, on, lead, sound]);
}
