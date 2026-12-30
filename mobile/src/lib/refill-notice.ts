import * as Notifications from 'expo-notifications';

/** A phone only holds so many alarms and reminders, so past that the student hears that opening the app sets the rest. */
export async function setRefillNotice(id: 'refill-alarms' | 'refill-reminders', at: Date | null, title: string) {
  await Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined);
  if (!at || at <= new Date() || !(await Notifications.getPermissionsAsync()).granted) return;
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { title, body: 'Open CSI Map once and it sets the next few weeks.', data: { kind: 'classes' } },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: 'classes' },
  });
}
