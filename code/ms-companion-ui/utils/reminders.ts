import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { doseTimeLabel } from '@/constants/medication';
import type { BloodTest, DoseTime, Medication } from '@/types/health';
import { isFinished, reminderDate } from '@/utils/bloodTest';
import { getConsents, listBloodTests, listMedications, onDataChange } from '@/utils/storage';

// N5 / E3: all of the app's reminders, in one place. Screens never schedule anything themselves:
// storage announces when medicines, blood tests or consents change, and this file reschedules.
//
//   - every medication time (one notification per time, listing the medicines due then)
//   - every blood test on its reminder date (utils/bloodTest.ts works out the date)
//   - one daily check-in nudge
//
// Only while the Reminders consent is on. Medicine and blood-test reminders also need the
// Medication consent (they are medication data). Turning a consent off, logging out or deleting
// all data cancels the reminders that depend on it. These are local notifications: they work in Expo Go (only push
// notifications from a server need a development build).

const CHANNEL_ID = 'reminders';
/** Blood-test reminders go off at this time on their reminder day. */
const BLOOD_TEST_HOUR = 9;
/** The daily check-in nudge. */
const CHECK_IN_TIME = { hour: 20, minute: 0 };

const supported = Platform.OS !== 'web';

// Show reminders while the app is open too (as a banner and in the notification list).
if (supported) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

/** null until the first attempt; then whether our own Android channel exists. */
let channelReady: boolean | null = null;

/**
 * Android shows notifications in a channel, and from Android 13 asks for permission only once a
 * channel exists. If creating ours fails (seen in Expo Go), reminders still go out in Android's
 * default channel instead of failing altogether.
 */
async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android' || channelReady !== null) return;
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
    channelReady = true;
  } catch (e) {
    console.warn('Could not create the reminders channel; using the default channel', e);
    channelReady = false;
  }
}

/** The channel to put in a trigger: ours when it exists, otherwise none (Android's default). */
function channel(): { channelId?: string } {
  return channelReady ? { channelId: CHANNEL_ID } : {};
}

function isAllowed(p: Notifications.NotificationPermissionsStatus): boolean {
  return p.granted || p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

/**
 * Asks for the phone's notification permission. Call it only when the user switches Reminders on
 * (not when the app starts). Returns true when reminders can be shown.
 */
export async function requestReminderPermission(): Promise<boolean> {
  if (!supported) return false;
  await ensureChannel(); // never throws
  try {
    const current = await Notifications.getPermissionsAsync();
    if (isAllowed(current)) return true;
    if (!current.canAskAgain) return false;
    return isAllowed(await Notifications.requestPermissionsAsync());
  } catch (e) {
    console.warn('Could not check the notification permission', e);
    return false;
  }
}

// ---------- Scheduling ----------

/** "08:00" -> { hour: 8, minute: 0 } */
function parseTime(time: string): { hour: number; minute: number } {
  const [hour, minute] = time.split(':').map(Number);
  return { hour, minute };
}

function medicationReminders(medications: Medication[]): Notifications.NotificationRequestInput[] {
  const byTime = new Map<string, Medication[]>();
  for (const m of medications) {
    for (const time of m.times) byTime.set(time, [...(byTime.get(time) ?? []), m]);
  }
  return [...byTime.entries()].map(([time, meds]) => ({
    content: {
      // e.g. "Morning medicines": the app names slots, not clock times.
      title: `${doseTimeLabel(time as DoseTime)} ${meds.length === 1 ? 'medicine' : 'medicines'}`,
      body: meds.map((m) => (m.dose ? `${m.name}, ${m.dose}` : m.name)).join(' · '),
      data: { kind: 'medication', time },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      ...parseTime(time),
      ...channel(),
    },
  }));
}

function bloodTestReminders(
  tests: BloodTest[],
  now: Date,
): Notifications.NotificationRequestInput[] {
  const requests: Notifications.NotificationRequestInput[] = [];
  for (const test of tests) {
    if (isFinished(test)) continue;
    const [y, m, d] = reminderDate(test).split('-').map(Number);
    const at = new Date(y, m - 1, d, BLOOD_TEST_HOUR, 0);
    if (at <= now) continue; // the reminder day has passed; the app shows it as due or overdue
    const onTheDay = reminderDate(test) === test.dueDate;
    requests.push({
      content: {
        title: onTheDay ? 'Blood test today' : 'Blood test coming up',
        body: onTheDay ? test.name : `${test.name} is due soon. Open the app to see the date.`,
        data: { kind: 'bloodTest', id: test.id },
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, ...channel() },
    });
  }
  return requests;
}

const checkInReminder = (): Notifications.NotificationRequestInput => ({
  content: {
    title: 'Daily check-in',
    body: 'How are you today? It takes about a minute.',
    data: { kind: 'checkIn' },
  },
  trigger: {
    type: Notifications.SchedulableTriggerInputTypes.DAILY,
    ...CHECK_IN_TIME,
    ...channel(),
  },
});

// Runs one reschedule at a time, so two quick changes can't interleave cancel and schedule.
let queue: Promise<void> = Promise.resolve();
function serial(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task, task).catch((e) => console.warn('Reminders were not updated', e));
  return queue;
}

/** Cancels every reminder this app scheduled. */
export function cancelAllReminders(): Promise<void> {
  if (!supported) return Promise.resolve();
  return serial(() => Notifications.cancelAllScheduledNotificationsAsync());
}

/**
 * Replaces all reminders with the current ones. Does nothing but cancel when the Reminders
 * consent is off or the phone does not allow notifications. Never asks for permission.
 */
export function syncReminders(): Promise<void> {
  if (!supported) return Promise.resolve();
  return serial(async () => {
    await Notifications.cancelAllScheduledNotificationsAsync();
    const consents = await getConsents();
    if (!consents.notifications) return;
    if (!isAllowed(await Notifications.getPermissionsAsync())) return;
    await ensureChannel();
    const requests: Notifications.NotificationRequestInput[] = [checkInReminder()];
    if (consents.medication) {
      const [medications, tests] = await Promise.all([listMedications(), listBloodTests()]);
      requests.push(...medicationReminders(medications), ...bloodTestReminders(tests, new Date()));
    }
    for (const request of requests) await Notifications.scheduleNotificationAsync(request);
  });
}

/** For testing on a phone: one reminder in 2 minutes (switching Reminders off cancels it). */
export function scheduleTestReminder(): Promise<void> {
  if (!supported) return Promise.resolve();
  return serial(async () => {
    await ensureChannel();
    await Notifications.scheduleNotificationAsync({
      content: { title: 'Test reminder', body: 'Reminders are working.', data: { kind: 'test' } },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: 120,
        ...channel(),
      },
    });
  });
}

/**
 * Keeps reminders in step with the login state. Used once, in app/_layout.tsx.
 * Signed in: schedule now and again after every change to medicines, blood tests or consents.
 * Signed out (logout, deleted account): cancel everything.
 */
export function useReminderSync(status: 'loading' | 'signedIn' | 'signedOut'): void {
  useEffect(() => {
    if (status === 'loading') return;
    if (status === 'signedOut') {
      void cancelAllReminders();
      return;
    }
    void syncReminders();
    return onDataChange((change) => {
      void (change === 'cleared' ? cancelAllReminders() : syncReminders());
    });
  }, [status]);
}
