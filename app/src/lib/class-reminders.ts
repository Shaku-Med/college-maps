import { getPlace } from "@/data/campus";
import { WALK_SPEED_MPS } from "@/lib/geo";
import { classesOnDate, formatClock, type ClassEntry } from "@/lib/schedule";
import { calendarDay } from "@/lib/semesters";

export const REMINDER_LEADS = [10, 15, 30] as const;
export type ReminderLead = (typeof REMINDER_LEADS)[number];

const BUFFER_MINUTES = 3;
// Longer than any break plus a semester, so nothing set today runs short.
const LOOK_AHEAD_DAYS = 180;
// Too close to set on the phone in time.
const TOO_SOON_MS = 30_000;

export type ClassReminder = {
  id: string;
  at: Date;
  title: string;
  body: string;
  placeId: string;
  room: string;
};

export function isReminderLead(value: unknown): value is ReminderLead {
  return (REMINDER_LEADS as readonly unknown[]).includes(value);
}

const dayAfter = (now: Date, days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
const timeOn = (day: Date, minutes: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);

/**
 * The next `max` reminders on days that really have class, soonest first.
 * Straight after a class, the walk from it decides the time; never during it, and never later than `lead` before the start.
 */
export function classReminders(
  classes: ClassEntry[],
  lead: ReminderLead,
  walkMeters: (fromPlaceId: string, toPlaceId: string) => number | null,
  now: Date,
  max: number,
): ClassReminder[] {
  const walks = new Map<string, number | null>();
  const metersBetween = (from: string, to: string) => {
    const key = `${from}>${to}`;
    if (!walks.has(key)) walks.set(key, walkMeters(from, to));
    return walks.get(key) ?? null;
  };

  const reminders: ClassReminder[] = [];
  for (let ahead = 0; ahead < LOOK_AHEAD_DAYS && reminders.length < max; ahead++) {
    const day = dayAfter(now, ahead);
    const list = classesOnDate(classes, day);
    list.forEach((entry, index) => {
      const before = index > 0 ? list[index - 1] : undefined;
      const previous = before && before.end <= entry.start ? before : undefined;
      const meters = previous && previous.placeId !== entry.placeId ? metersBetween(previous.placeId, entry.placeId) : null;
      const walk = meters === null ? null : Math.max(1, Math.round(meters / WALK_SPEED_MPS / 60));
      const minutes = Math.max(entry.start - Math.max(lead, (walk ?? 0) + BUFFER_MINUTES), previous?.end ?? -Infinity);
      const at = timeOn(day, minutes);
      if (minutes >= entry.start || at.getTime() < now.getTime() + TOO_SOON_MS) return;

      const place = getPlace(entry.placeId);
      const where = `${entry.placeId}-${entry.room}`;
      const starts = formatClock(entry.start);
      reminders.push({
        id: `${entry.id}-${calendarDay(day)}`,
        at,
        title: walk !== null && previous ? `Time to head to ${entry.name}` : `${entry.name} at ${starts}`,
        body:
          walk !== null && previous
            ? `${where} at ${starts} · ${walk} min walk from ${previous.placeId}`
            : `${where}${place ? ` in ${place.name}` : ""} · Tap for directions`,
        placeId: entry.placeId,
        room: entry.room,
      });
    });
  }
  return reminders.slice(0, max);
}

/** `weekday` counts from 1 for Sunday, the way both phones number days. `date` is "2027-01-28". */
export type MorningAlarm = { date: string; weekday: number; hour: number; minute: number; title: string; at: Date };

/** The next `max` wake ups, `lead` minutes before the first class of each day that has one. */
export function morningAlarms(classes: ClassEntry[], lead: number, now: Date, max: number): MorningAlarm[] {
  const alarms: MorningAlarm[] = [];
  for (let ahead = 0; ahead < LOOK_AHEAD_DAYS && alarms.length < max; ahead++) {
    const day = dayAfter(now, ahead);
    const first = classesOnDate(classes, day)[0];
    if (!first || first.start < lead) continue;
    const minutes = first.start - lead;
    const at = timeOn(day, minutes);
    if (at.getTime() < now.getTime() + TOO_SOON_MS) continue;
    alarms.push({
      date: calendarDay(day),
      weekday: day.getDay() + 1,
      hour: Math.floor(minutes / 60),
      minute: minutes % 60,
      title: `${first.name} at ${formatClock(first.start)}, ${first.placeId}-${first.room}`,
      at,
    });
  }
  return alarms;
}
