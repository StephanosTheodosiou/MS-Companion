import { DoseTime, SideEffectSeverity } from '@/types/health';

// Four fixed slots keep scheduling to a few big taps instead of a clock picker.
// The app shows only the slot name (Morning, Midday, Evening, Bedtime). The value is the time the
// slot's reminder goes off (utils/reminders.ts) and what is sent to the API as the dose time.
export const DOSE_TIMES: { value: DoseTime; label: string }[] = [
  { value: '08:00', label: 'Morning' },
  { value: '13:00', label: 'Midday' },
  { value: '19:00', label: 'Evening' },
  { value: '22:00', label: 'Bedtime' },
];

/** "Morning", "Midday", "Evening" or "Bedtime" (no clock time is shown). */
export function doseTimeLabel(time: DoseTime): string {
  return DOSE_TIMES.find((t) => t.value === time)?.label ?? time;
}

/** Sorts times the way they happen in a day. */
export function sortTimes(times: DoseTime[]): DoseTime[] {
  return [...times].sort((a, b) => a.localeCompare(b));
}

/** Side-effect severity (N3: same names as the API). */
export const SEVERITY_OPTIONS: { value: SideEffectSeverity; label: string }[] = [
  { value: 'Mild', label: 'Mild' },
  { value: 'Moderate', label: 'Moderate' },
  { value: 'Severe', label: 'Severe' },
];
