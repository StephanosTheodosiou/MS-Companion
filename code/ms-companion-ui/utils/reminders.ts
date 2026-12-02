import { router, useRootNavigationState, type Href } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { doseTimeLabel } from '@/constants/medication';
import type { BloodTest, DoseTime, Medication, TestSession } from '@/types/health';
import { isFinished, reminderDate } from '@/utils/bloodTest';
import { todayKey } from '@/utils/date';
import { countsForTrend } from '@/utils/functionTests';
import {
  getCheckIn,
  getConsents,
  getDoseLogs,
  listBloodTests,
  listMedications,
  listTestSessions,
  onDataChange,
} from '@/utils/storage';

// N5 / E3: all of the app's reminders, in one place. Screens never schedule anything themselves:
// storage announces when medicines, blood tests, consents, check-ins, dose logs or test results
// change, and this file reschedules.
//
//   - every medication time (one notification per time, listing the medicines still to take then)
//   - every blood test on its reminder date (utils/bloodTest.ts works out the date)
//   - one check-in nudge a day
//   - one weekly nudge for the function tests
//   - one last reminder at the end of the window, asking to open the app again
//
// The check-in nudge, the medicine reminders and the weekly test nudge are NOT repeating
// notifications: a repeating one cannot be told to stay quiet. Instead each occurrence for the
// next few days is scheduled on its own, and today's is left out once it has been done (check-in
// saved, every dose at that time logged, a test done in the last week). Every change above, and
// every time the app comes back to the front, schedules again, so the window keeps moving forward.
//
// Tapping a reminder opens the screen it is about (see useReminderTaps).
//
// Only while the Reminders consent is on. Medicine and blood-test reminders also need the
// Medication consent (they are medication data), and the weekly test nudge needs the Function
// tests consent. Turning a consent off, logging out or deleting all data cancels the reminders
// that depend on it. These are local notifications: they work in Expo Go (only push
// notifications from a server need a development build).

const CHANNEL_ID = 'reminders';
/** Blood-test reminders go off at this time on their reminder day. */
const BLOOD_TEST_HOUR = 9;
/** The daily check-in nudge. */
const CHECK_IN_TIME = { hour: 20, minute: 0 };
/** The weekly function-test nudge: Mondays (0 = Sunday ... 6 = Saturday) at 10:00. */
const TEST_REMINDER = { weekday: 1, hour: 10, minute: 0 };
/** A test done within this many days before the nudge counts as this week's test. */
const TEST_REMINDER_QUIET_DAYS = 6;
/** The last reminder of the window, at this hour, asks the person to open the app again. */
const RENEW_HOUR = 12;
/** How many weekly test nudges are scheduled ahead. */
const TEST_REMINDER_WEEKS = 4;
/**
 * iPhones keep at most 64 scheduled notifications (the soonest ones). We stay a little below, and
 * look ahead as many days as that allows (at least 3, at most 14).
 */
const MAX_SCHEDULED = 60;
const MIN_DAYS_AHEAD = 3;
const MAX_DAYS_AHEAD = 14;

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

/** A reminder and the moment it goes off. */
interface Planned {
  at: Date;
  content: Notifications.NotificationContentInput;
}

/** "08:00" -> { hour: 8, minute: 0 } */
function parseTime(time: string): { hour: number; minute: number } {
  const [hour, minute] = time.split(':').map(Number);
  return { hour, minute };
}

/** `daysAhead` days after today, at the given time (local time, so clock changes are fine). */
function dayAt(now: Date, daysAhead: number, hour: number, minute: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead, hour, minute);
}

function medicationReminders(
  medications: Medication[],
  /** Doses already logged today, as "medicationId|time". */
  loggedToday: Set<string>,
  now: Date,
  daysAhead: number,
): Planned[] {
  const byTime = new Map<string, Medication[]>();
  for (const m of medications) {
    for (const time of m.times) byTime.set(time, [...(byTime.get(time) ?? []), m]);
  }
  const planned: Planned[] = [];
  for (const [time, meds] of byTime) {
    const { hour, minute } = parseTime(time);
    for (let day = 0; day < daysAhead; day++) {
      const at = dayAt(now, day, hour, minute);
      if (at <= now) continue;
      // Today only the medicines not logged yet; if all are logged there is nothing to remind.
      const due = day === 0 ? meds.filter((m) => !loggedToday.has(`${m.id}|${time}`)) : meds;
      if (due.length === 0) continue;
      planned.push({
        at,
        content: {
          // e.g. "Morning medicines": the app names slots, not clock times.
          title: `${doseTimeLabel(time as DoseTime)} ${due.length === 1 ? 'medicine' : 'medicines'}`,
          body: due.map((m) => (m.dose ? `${m.name}, ${m.dose}` : m.name)).join(' · '),
          data: { kind: 'medication', time },
        },
      });
    }
  }
  return planned;
}

function bloodTestReminders(tests: BloodTest[], now: Date): Planned[] {
  const planned: Planned[] = [];
  for (const test of tests) {
    if (isFinished(test)) continue;
    const [y, m, d] = reminderDate(test).split('-').map(Number);
    const at = new Date(y, m - 1, d, BLOOD_TEST_HOUR, 0);
    if (at <= now) continue; // the reminder day has passed; the app shows it as due or overdue
    const onTheDay = reminderDate(test) === test.dueDate;
    planned.push({
      at,
      content: {
        title: onTheDay ? 'Blood test today' : 'Blood test coming up',
        body: onTheDay ? test.name : `${test.name} is due soon. Open the app to see the date.`,
        data: { kind: 'bloodTest', id: test.id },
      },
    });
  }
  return planned;
}

/**
 * Reminders only cover the next few days, and they are scheduled again whenever the app opens.
 * For someone who stops opening the app they would end without a word, so the last day of the
 * window gets one more notification asking them to open it. Opening the app schedules a new
 * window, and this one moves forward with it.
 */
function renewalReminder(now: Date, daysAhead: number): Planned {
  return {
    at: dayAt(now, daysAhead - 1, RENEW_HOUR, 0),
    content: {
      title: 'Keep your reminders coming',
      body: 'Open MS Companion to keep your reminders coming.',
      data: { kind: 'renew' },
    },
  };
}

function checkInReminders(checkedInToday: boolean, now: Date, daysAhead: number): Planned[] {
  const planned: Planned[] = [];
  for (let day = 0; day < daysAhead; day++) {
    if (day === 0 && checkedInToday) continue;
    const at = dayAt(now, day, CHECK_IN_TIME.hour, CHECK_IN_TIME.minute);
    if (at <= now) continue;
    planned.push({
      at,
      content: {
        title: 'Daily check-in',
        body: 'How are you today? It takes about a minute.',
        data: { kind: 'checkIn' },
      },
    });
  }
  return planned;
}

/** The test screens ask for the tests once a week; this is the nudge for it. */
function testReminders(sessions: TestSession[], now: Date): Planned[] {
  const done = sessions.filter(countsForTrend).map((s) => new Date(s.startedAt).getTime());
  const planned: Planned[] = [];
  for (let day = 0; day < TEST_REMINDER_WEEKS * 7; day++) {
    const at = dayAt(now, day, TEST_REMINDER.hour, TEST_REMINDER.minute);
    if (at.getDay() !== TEST_REMINDER.weekday || at <= now) continue;
    // A test done in the last few days is this week's test already.
    const quietFrom = at.getTime() - TEST_REMINDER_QUIET_DAYS * 86400000;
    if (done.some((t) => t >= quietFrom)) continue;
    planned.push({
      at,
      content: {
        title: 'Weekly tests',
        body: 'Time for this week\u2019s tests. They show how your hands, thinking and walking change over time.',
        data: { kind: 'tests' },
      },
    });
  }
  return planned;
}

// ---------- Tapping a reminder ----------

/** Where a tapped reminder leads. `tab` screens are switched to; the others open on top. */
function reminderTarget(data: unknown): { href: Href; tab?: boolean } | null {
  const kind = (data as { kind?: unknown } | null | undefined)?.kind;
  switch (kind) {
    case 'checkIn':
      return { href: '/check-in' };
    case 'medication':
      return { href: '/home', tab: true }; // Today's medicines are logged on Home
    case 'bloodTest':
      return { href: '/blood-tests' };
    case 'tests':
      return { href: '/tests', tab: true };
    default:
      return null; // e.g. the test reminder or "keep your reminders coming": just opens the app
  }
}

/** Taps already acted on, so a tap is never handled twice (e.g. after logging out and in). */
const handledTaps = new Set<string>();

/** The screen a tap should open, kept until the app is ready to navigate. */
let pendingTarget: { href: Href; tab?: boolean } | null = null;

function rememberTap(response: Notifications.NotificationResponse): void {
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
  const { identifier, content } = response.notification.request;
  const id = `${identifier}|${response.notification.date}`;
  if (handledTaps.has(id)) return;
  handledTaps.add(id);
  pendingTarget = reminderTarget(content.data);
}

/** Opens the remembered screen. Never throws: a failed tap just leaves the app where it is. */
function openPendingTarget(): void {
  const target = pendingTarget;
  pendingTarget = null;
  if (!target) return;
  try {
    // `navigate` instead of `push`: it never stacks a second copy of a screen that is already open.
    router.navigate(target.href);
  } catch (e) {
    console.warn('Could not open the screen for a reminder', e);
  }
}

/**
 * Opens the right screen when a reminder is tapped, whether the app was closed, in the
 * background or open. Only while signed in: a tap that arrives earlier waits for the login,
 * and the screen opens once the navigation is ready. Used once, in app/_layout.tsx.
 */
export function useReminderTaps(status: 'loading' | 'signedIn' | 'signedOut'): void {
  const navigationReady = useRootNavigationState()?.key != null;

  useEffect(() => {
    if (!supported || status !== 'signedIn') return;
    let active = true;
    const handle = (response: Notifications.NotificationResponse) => {
      rememberTap(response);
      // Acted on: clear it, or the app could open the same screen again at a later start.
      try {
        Notifications.clearLastNotificationResponse();
      } catch (e) {
        console.warn('Could not clear the tapped reminder', e);
      }
      // A moment's wait, so the app has finished opening before it navigates.
      setTimeout(() => active && navigationReady && openPendingTarget(), 800);
    };
    // The tap that started the app.
    try {
      const response = Notifications.getLastNotificationResponse();
      if (response) handle(response);
    } catch (e) {
      console.warn('Could not read the reminder that opened the app', e);
    }
    // Taps while the app is running.
    const subscription = Notifications.addNotificationResponseReceivedListener(handle);
    return () => {
      active = false;
      subscription.remove();
    };
  }, [status, navigationReady]);
}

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

    const now = new Date();
    const today = todayKey(now);
    const [checkIn, medications, tests, loggedDoses, sessions] = await Promise.all([
      getCheckIn(today),
      consents.medication ? listMedications() : [],
      consents.medication ? listBloodTests() : [],
      consents.medication ? getDoseLogs(today) : [],
      consents.functionTests ? listTestSessions() : [],
    ]);

    // Fixed ones first, so the rest knows how many days it can look ahead.
    const weekly = consents.functionTests ? testReminders(sessions, now) : [];
    const bloodTests = bloodTestReminders(tests, now);
    const doseTimes = new Set(medications.flatMap((m) => m.times));
    const perDay = 1 + doseTimes.size;
    // One place is kept for the "open the app" reminder at the end of the window.
    const room = MAX_SCHEDULED - 1 - weekly.length - bloodTests.length;
    const daysAhead = Math.max(MIN_DAYS_AHEAD, Math.min(MAX_DAYS_AHEAD, Math.floor(room / perDay)));

    const loggedToday = new Set(loggedDoses.map((l) => `${l.medicationId}|${l.time}`));
    const planned: Planned[] = [
      ...checkInReminders(checkIn !== null, now, daysAhead),
      ...medicationReminders(medications, loggedToday, now, daysAhead),
      ...bloodTests,
      ...weekly,
    ]
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .slice(0, MAX_SCHEDULED - 1); // the phone keeps only the soonest ones anyway
    planned.push(renewalReminder(now, daysAhead));

    for (const { at, content } of planned) {
      await Notifications.scheduleNotificationAsync({
        content,
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, ...channel() },
      });
    }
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
 * Signed in: schedule now, after every change to the data they depend on, and whenever the app
 * comes back to the front (a new day may have started, and the look-ahead window moves on).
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
    const stopListening = onDataChange((change) => {
      void (change === 'cleared' ? cancelAllReminders() : syncReminders());
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncReminders();
    });
    return () => {
      stopListening();
      appState.remove();
    };
  }, [status]);
}
