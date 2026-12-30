import { Button, ListGroup, Separator, useToast } from 'heroui-native';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Linking, Platform, Text, View } from 'react-native';

import { ChoiceChips } from '@/components/choice-chips';
import { ToggleRow } from '@/components/toggle-row';
import { REMINDER_LEADS, morningAlarms, type ReminderLead } from '@/lib/class-reminders';
import {
  ALARM_LEADS,
  alarmBlocked,
  alarmStatus,
  canRingOnTime,
  openAlarmSettings,
  openOnTimeSettings,
  setAlarmLead,
  turnOffMorningAlarm,
  turnOnMorningAlarm,
  useAlarmPrefs,
  useAlarmSync,
  type AlarmLead,
} from '@/lib/morning-alarm';
import { useClasses } from '@/lib/classes';
import { dayLabel, formatClock } from '@/lib/schedule';
import { setReminderLead, turnOffClassReminders, turnOnClassReminders, useReminderPrefs } from '@/lib/reminders';

const LEAD_CHOICES = REMINDER_LEADS.map((lead) => ({ id: String(lead) as `${ReminderLead}`, label: `${lead} min` }));
const leadLabel = (lead: number) => (lead < 60 ? `${lead} min` : `${lead / 60} hr`);
const ALARM_CHOICES = ALARM_LEADS.map((lead) => ({ id: String(lead) as `${AlarmLead}`, label: leadLabel(lead) }));

// Whole days on the calendar, so a clock change in between does not throw it off.
function daysUntil(date: Date) {
  const now = new Date();
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return (midnight(date) - midnight(now)) / 86_400_000;
}

const readSettings = () => ({ onTime: canRingOnTime(), blocked: alarmBlocked() });

// Re-read when the app comes back, since the student may have just changed it in Settings.
function useAlarmSettings() {
  const [settings, setSettings] = useState(readSettings);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setSettings(readSettings());
    });
    return () => sub.remove();
  }, []);
  return settings;
}

/** A real alarm before the first class of each day, for the Classes tab. */
export function MorningAlarm() {
  const { toast } = useToast();
  const { on, lead } = useAlarmPrefs();
  const [asking, setAsking] = useState(false);
  const { onTime, blocked } = useAlarmSettings();
  const classes = useClasses();
  const sync = useAlarmSync();
  const next = useMemo(() => morningAlarms(classes, lead, new Date(), 1)[0], [classes, lead]);
  const failed = Boolean(sync?.error) || (sync !== null && sync.set === 0 && sync.wanted > 0);
  const supported = alarmStatus() !== 'unsupported';

  async function change(next: boolean) {
    if (!next) {
      turnOffMorningAlarm();
      return;
    }
    setAsking(true);
    const result = await turnOnMorningAlarm().catch(() => 'denied' as const);
    setAsking(false);
    if (result === 'denied') {
      toast.show({
        variant: 'warning',
        label: Platform.OS === 'ios' ? 'Alarms are off for CSI Map' : 'Notifications are off for CSI Map',
        description: 'Turn them on in Settings to get a morning alarm.',
        actionLabel: 'Settings',
        onActionPress: ({ hide }) => {
          hide();
          void Linking.openSettings();
        },
      });
    }
  }

  const description = !supported
    ? Platform.OS === 'ios'
      ? 'Needs iOS 26 or later'
      : 'Needs the newest version of the app'
    : on && blocked
      ? 'Turned off in your phone’s Settings'
      : on && failed
      ? 'Could not set the alarm on this phone'
      : on && next
      ? `Next: ${dayLabel(daysUntil(next.at), new Date())} at ${formatClock(next.hour * 60 + next.minute)}`
      : on
      ? classes.length > 0
        ? 'Quiet until you have classes coming up'
        : 'Add classes and it rings before the first one each day'
      : 'Wakes you up before your first class, even with the app closed';

  return (
    <View>
      <ListGroup>
        <ToggleRow
          symbol="sunrise"
          title="Morning alarm"
          description={description}
          value={on && supported}
          disabled={asking || !supported}
          onChange={(next) => void change(next)}
        />
        {on && supported ? (
          <>
            <Separator className="mx-4" />
            <View className="gap-3 px-4 py-3.5">
              <Text className="text-sm text-muted">How long before your first class</Text>
              <ChoiceChips
                choices={ALARM_CHOICES}
                value={String(lead) as `${AlarmLead}`}
                onChange={(id) => setAlarmLead(Number(id) as AlarmLead)}
              />
            </View>
            {blocked ? (
              <>
                <Separator className="mx-4" />
                <View className="gap-3 px-4 py-3.5">
                  <Text className="text-sm leading-5 text-muted">
                    The alarm is off for CSI Map in your phone’s Settings, so it will not ring. Turn it back on there, or switch it off here.
                  </Text>
                  <Button size="sm" variant="secondary" className="self-start" onPress={openAlarmSettings}>
                    <Button.Label>Open settings</Button.Label>
                  </Button>
                </View>
              </>
            ) : null}
            {failed && !blocked && sync?.error ? (
              <>
                <Separator className="mx-4" />
                <Text className="px-4 py-3.5 text-sm leading-5 text-muted">{sync.error}</Text>
              </>
            ) : null}
            {!onTime && !blocked ? (
              <>
                <Separator className="mx-4" />
                <View className="gap-3 px-4 py-3.5">
                  <Text className="text-sm leading-5 text-muted">
                    Allow alarms and reminders for CSI Map so it rings right on time instead of a few minutes late.
                  </Text>
                  <Button size="sm" variant="secondary" className="self-start" onPress={openOnTimeSettings}>
                    <Button.Label>Open settings</Button.Label>
                  </Button>
                </View>
              </>
            ) : null}
          </>
        ) : null}
      </ListGroup>
      <Text className="px-1 pt-2 text-xs leading-5 text-muted">
        Rings like a clock alarm, on silent too. Only on days with class, so it skips breaks and holidays and stops when the semester ends.
      </Text>
    </View>
  );
}

export function ClassReminderToggle() {
  const { toast } = useToast();
  const { on, lead } = useReminderPrefs();
  const [asking, setAsking] = useState(false);

  async function change(next: boolean) {
    if (!next) {
      turnOffClassReminders();
      return;
    }
    setAsking(true);
    const result = await turnOnClassReminders().catch(() => 'denied' as const);
    setAsking(false);
    if (result === 'denied') {
      toast.show({
        variant: 'warning',
        label: 'Notifications are off for CSI Map',
        description: 'Turn them on in Settings to get class reminders.',
        actionLabel: 'Settings',
        onActionPress: ({ hide }) => {
          hide();
          void Linking.openSettings();
        },
      });
    }
  }

  return (
    <ToggleRow
      symbol="alarm"
      title="Class reminders"
      description={on ? `${lead} min before class, or as your last one ends` : 'A nudge when it is time to head to class'}
      value={on}
      disabled={asking}
      onChange={(next) => void change(next)}
    />
  );
}

/** The switch and how early, for the Classes tab. */
export function ClassReminders() {
  const { on, lead } = useReminderPrefs();
  return (
    <View>
      <ListGroup>
        <ClassReminderToggle />
        {on ? (
          <>
            <Separator className="mx-4" />
            <View className="gap-3 px-4 py-3.5">
              <Text className="text-sm text-muted">How early</Text>
              <ChoiceChips
                choices={LEAD_CHOICES}
                value={String(lead) as `${ReminderLead}`}
                onChange={(id) => setReminderLead(Number(id) as ReminderLead)}
              />
            </View>
          </>
        ) : null}
      </ListGroup>
      <Text className="px-1 pt-2 text-xs leading-5 text-muted">
        Set on this phone only, and quiet on days off. Between classes, it counts the walk from the one before.
      </Text>
    </View>
  );
}
