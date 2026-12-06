import { RATING_OPTIONS, SYMPTOMS, LOW_MOOD_THRESHOLD } from '@/constants/check-in';
import {
  Appointment,
  CheckIn,
  DoctorQuestion,
  DoseLog,
  Medication,
  Rating,
  SideEffect,
  SymptomEntry,
  SymptomKey,
  TestSession,
  TestType,
} from '@/types/health';
import { nextAppointment, pastAppointments } from '@/utils/appointment';
import { daysAgoKey, daysBetween, todayKey } from '@/utils/date';
import { countsForTrend } from '@/utils/functionTests';
import { correctFor, SYMBOL_SECONDS } from '@/utils/symbolMatching';
import { TAPPING_HANDS, TAPPING_SECONDS, tapsFor } from '@/utils/tapping';
import { cadenceFor } from '@/utils/walking';

// Builds the one-page visit summary (E7) from everything logged since the last visit.
// Pure function: no storage or screen code, so it is easy to unit test.

export interface SymptomSummary {
  key: SymptomKey;
  name: string;
  /** Average rating 0-4 over the period, or null with no check-ins. */
  average: number | null;
  worst: Rating | null;
  /** Average of the most recent half minus the first half; positive means worse lately. */
  change: number | null;
}

export interface FunctionTestLine {
  label: string;
  unit: string;
  tests: number;
  average: number;
  first: number;
  last: number;
}

export interface VisitSummary {
  /** First day of the period (YYYY-MM-DD): the day of the last visit, or the first of the last 30 days. */
  from: string;
  to: string;
  /** Calendar days from `from` to `to`, counting both (F10). Check-ins on every day give "N of N days". */
  days: number;
  lastVisit: Appointment | null;
  nextVisit: Appointment | null;
  checkInDays: number;
  symptoms: SymptomSummary[];
  lowMoodDays: number;
  symptomEntries: SymptomEntry[];
  dosesTaken: number;
  dosesSkipped: number;
  dosesMissed: number;
  /** date is when the side effect started; severity is null for entries saved before it was asked. */
  sideEffects: { description: string; medicine: string; severity: string | null; date: string }[];
  openQuestions: DoctorQuestion[];
  functionTests: FunctionTestLine[];
}

export const DEFAULT_PERIOD_DAYS = 30;

function countMissedDoses(
  medications: Medication[],
  addedAt: Record<string, string>,
  doseLogs: DoseLog[],
  from: string,
  now: Date,
): number {
  const logged = new Set(doseLogs.map((l) => `${l.medicationId}|${l.date}|${l.time}`));
  const today = todayKey(now);
  let missed = 0;
  for (const medication of medications) {
    const added = Date.parse(addedAt[medication.id] ?? '');
    if (Number.isNaN(added)) continue;
    const [y, m, d] = from.split('-').map(Number);
    for (let day = new Date(y, m - 1, d); todayKey(day) < today; day.setDate(day.getDate() + 1)) {
      const date = todayKey(day);
      for (const time of medication.times) {
        const [hh, mm] = time.split(':').map(Number);
        const due = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hh, mm).getTime();
        if (due >= added && !logged.has(`${medication.id}|${date}|${time}`)) missed++;
      }
    }
  }
  return missed;
}

const average = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

export function buildVisitSummary(input: {
  /** For tests: the moment the summary is made (default: now). */
  now?: Date;
  appointments: Appointment[];
  checkIns: CheckIn[];
  symptomEntries: SymptomEntry[];
  doseLogs: DoseLog[];
  medications: Medication[];
  medicationsAddedAt?: Record<string, string>;
  sideEffects: SideEffect[];
  questions: DoctorQuestion[];
  testSessions?: TestSession[];
}): VisitSummary {
  const now = input.now ?? new Date();
  const today = todayKey(now);
  // F16: date AND time, with the same rule as every other screen.
  const lastVisit = pastAppointments(input.appointments, now)[0] ?? null;
  const nextVisit = nextAppointment(input.appointments, now);

  // F10: "Last 30 days" is today and the 29 days before it, so the period and the day count agree.
  const from = lastVisit ? lastVisit.date : daysAgoKey(DEFAULT_PERIOD_DAYS - 1, now);
  const inPeriod = (date: string) => date >= from && date <= today;

  const checkIns = input.checkIns
    .filter((c) => inPeriod(c.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const symptoms: SymptomSummary[] = SYMPTOMS.map(({ key, name }) => {
    // Skips check-ins without this question, so questions can be added to the check-in later
    // without breaking the summary for older days.
    const values = checkIns.map((c) => c.ratings[key]).filter((v): v is Rating => v !== undefined);
    const half = Math.floor(values.length / 2);
    const avg = average(values);
    const early = average(values.slice(0, half));
    const late = average(values.slice(values.length - half));
    return {
      key,
      name,
      average: avg,
      worst: values.length ? (Math.max(...values) as Rating) : null,
      change: half >= 2 && early !== null && late !== null ? late - early : null,
    };
  });

  const logs = input.doseLogs.filter((l) => inPeriod(l.date));
  const medName = (id: string | null) =>
    id === null
      ? 'Medicine not known'
      : (input.medications.find((m) => m.id === id)?.name ?? 'Removed medicine');

  return {
    from,
    to: today,
    days: daysBetween(from, today) + 1,
    lastVisit,
    nextVisit,
    checkInDays: checkIns.length,
    symptoms,
    lowMoodDays: checkIns.filter((c) => c.ratings.mood >= LOW_MOOD_THRESHOLD).length,
    symptomEntries: input.symptomEntries
      .filter((e) => inPeriod(todayKey(new Date(e.createdAt))))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    dosesTaken: logs.filter((l) => l.status === 'taken').length,
    dosesSkipped: logs.filter((l) => l.status === 'skipped').length,
    dosesMissed: countMissedDoses(
      input.medications,
      input.medicationsAddedAt ?? {},
      input.doseLogs,
      from,
      now,
    ),
    sideEffects: input.sideEffects
      .filter((s) => inPeriod(todayKey(new Date(s.loggedAt))))
      .map((s) => ({
        description: s.description,
        medicine: medName(s.medicationId),
        severity: s.severity,
        date: s.startedOn,
      })),
    openQuestions: input.questions.filter((q) => !q.asked),
    functionTests: summarizeFunctionTests(input.testSessions ?? [], inPeriod),
  };
}

function trendLine(
  label: string,
  unit: string,
  sessions: TestSession[],
  value: (session: TestSession) => number | null,
): FunctionTestLine[] {
  const values = sessions.map(value).filter((v): v is number => v !== null);
  const avg = average(values);
  return avg === null
    ? []
    : [
        {
          label,
          unit,
          tests: values.length,
          average: Math.round(avg),
          first: values[0],
          last: values[values.length - 1],
        },
      ];
}

function summarizeFunctionTests(
  sessions: TestSession[],
  inPeriod: (date: string) => boolean,
): FunctionTestLine[] {
  const counted = sessions
    .filter((s) => countsForTrend(s) && inPeriod(todayKey(new Date(s.startedAt))))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const ofType = (type: TestType) => counted.filter((s) => s.testType === type);
  return [
    ...TAPPING_HANDS.flatMap((hand) =>
      trendLine(
        `Finger tapping, ${hand.toLowerCase()} hand`,
        `taps in ${TAPPING_SECONDS} s`,
        ofType('FingerTapping'),
        (s) => tapsFor(s, hand),
      ),
    ),
    ...trendLine(
      'Symbol matching',
      `correct in ${SYMBOL_SECONDS} s`,
      ofType('SymbolDigit'),
      correctFor,
    ),
    ...trendLine('2-minute walk', 'steps a minute', ofType('Walking'), cadenceFor),
  ];
}

/** "1.4 of 4, mostly A little" */
export function describeAverage(avg: number): string {
  const label = RATING_OPTIONS[Math.min(4, Math.round(avg))].label;
  return `${avg.toFixed(1)} of 4, mostly ${label.toLowerCase()}`;
}

/** "Worse lately", "Better lately" or "Steady", using a 0.5 point threshold. */
export function describeChange(change: number | null): string | null {
  if (change === null) return null;
  if (change >= 0.5) return 'Worse lately';
  if (change <= -0.5) return 'Better lately';
  return 'Steady';
}

/** "with fever or infection", "after heat exposure", both, or null. Used by the summary screen and the PDF. */
export function feverHeatNote(e: Pick<SymptomEntry, 'hadFever' | 'heatExposure'>): string | null {
  if (e.hadFever && e.heatExposure) return 'with fever or infection, and heat exposure';
  if (e.hadFever) return 'with fever or infection';
  if (e.heatExposure) return 'after heat exposure';
  return null;
}
