import type { TestResult, TestSession } from '@/types/health';
import { countsForTrend, median, resultValue } from '@/utils/functionTests';

export const WALK_SECONDS = 120;
export const SAMPLE_INTERVAL_MS = 20;
export const MIN_WALK_SECONDS = 30;
export const MIN_STEPS = 20;

export const WALKING_METRIC = {
  duration: 'walking-duration',
  steps: 'walking-step-count',
  cadence: 'walking-cadence',
  stepTimeCv: 'walking-step-time-cv',
} as const;

const GRAVITY_WINDOW_MS = 1000;
const SMOOTH_WINDOW_MS = 120;
const MIN_STEP_GAP_MS = 250;
const PROMINENCE_WINDOW_MS = 300;
const MIN_PEAK_G = 0.05;
const THRESHOLD_SHARE = 0.4;
const MIN_STEP_INTERVAL_MS = 250;
const MAX_STEP_INTERVAL_MS = 2000;
const MIN_INTERVALS_FOR_CV = 10;

export interface MotionSample {
  t: number;
  magnitude: number;
}

export interface WalkSummary {
  durationSeconds: number;
  steps: number;
  cadence: number;
  stepTimeCv: number | null;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

export function magnitude(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}

function movingAverage(values: number[], times: number[], windowMs: number): number[] {
  const half = windowMs / 2;
  const out = new Array<number>(values.length);
  let start = 0;
  let end = 0;
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    while (end < values.length && times[end] <= times[i] + half) {
      sum += values[end];
      end += 1;
    }
    while (times[start] < times[i] - half) {
      sum -= values[start];
      start += 1;
    }
    out[i] = sum / (end - start);
  }
  return out;
}

function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1));
}

export function detectSteps(samples: MotionSample[]): number[] {
  if (samples.length < 3) return [];
  const times = samples.map((s) => s.t);
  const raw = samples.map((s) => s.magnitude);
  const gravity = movingAverage(raw, times, GRAVITY_WINDOW_MS);
  const dynamic = raw.map((value, i) => value - gravity[i]);
  const smooth = movingAverage(dynamic, times, SMOOTH_WINDOW_MS);
  const threshold = Math.max(MIN_PEAK_G, THRESHOLD_SHARE * standardDeviation(smooth));

  const prominence = (i: number) => {
    let left = smooth[i];
    for (let j = i - 1; j >= 0 && times[i] - times[j] <= PROMINENCE_WINDOW_MS; j -= 1) {
      left = Math.min(left, smooth[j]);
    }
    let right = smooth[i];
    for (let j = i + 1; j < smooth.length && times[j] - times[i] <= PROMINENCE_WINDOW_MS; j += 1) {
      right = Math.min(right, smooth[j]);
    }
    return smooth[i] - Math.max(left, right);
  };

  const steps: { t: number; height: number }[] = [];
  for (let i = 1; i < smooth.length - 1; i += 1) {
    const value = smooth[i];
    if (value < smooth[i - 1] || value <= smooth[i + 1] || prominence(i) < threshold) continue;
    const last = steps[steps.length - 1];
    if (last && times[i] - last.t < MIN_STEP_GAP_MS) {
      if (value > last.height) steps[steps.length - 1] = { t: times[i], height: value };
      continue;
    }
    steps.push({ t: times[i], height: value });
  }
  return steps.map((s) => Math.round(s.t));
}

export function summarizeWalk(stepTimesMs: number[], durationMs: number): WalkSummary {
  const durationSeconds = round(durationMs / 1000, 1);
  const intervals = stepTimesMs
    .slice(1)
    .map((time, i) => time - stepTimesMs[i])
    .filter((gap) => gap >= MIN_STEP_INTERVAL_MS && gap <= MAX_STEP_INTERVAL_MS);
  let stepTimeCv: number | null = null;
  if (intervals.length >= MIN_INTERVALS_FOR_CV) {
    const mean = intervals.reduce((sum, v) => sum + v, 0) / intervals.length;
    stepTimeCv = round((standardDeviation(intervals) / mean) * 100, 1);
  }
  return {
    durationSeconds,
    steps: stepTimesMs.length,
    cadence: durationMs > 0 ? round(stepTimesMs.length / (durationMs / 60000), 1) : 0,
    stepTimeCv,
  };
}

export function isUsableWalk(summary: WalkSummary): boolean {
  return summary.durationSeconds >= MIN_WALK_SECONDS && summary.steps >= MIN_STEPS;
}

export function walkingResults(summary: WalkSummary): TestResult[] {
  const results: TestResult[] = [
    { metricCode: WALKING_METRIC.duration, laterality: null, value: summary.durationSeconds },
    { metricCode: WALKING_METRIC.steps, laterality: null, value: summary.steps },
    { metricCode: WALKING_METRIC.cadence, laterality: null, value: summary.cadence },
  ];
  if (summary.stepTimeCv !== null) {
    results.push({
      metricCode: WALKING_METRIC.stepTimeCv,
      laterality: null,
      value: summary.stepTimeCv,
    });
  }
  return results;
}

export function cadenceFor(session: TestSession): number | null {
  return resultValue(session, WALKING_METRIC.cadence);
}

export function usualCadence(sessions: TestSession[], lastCount = 5): number | null {
  const values = sessions
    .filter((s) => s.testType === 'Walking' && countsForTrend(s))
    .slice(0, lastCount)
    .map(cadenceFor)
    .filter((v): v is number => v !== null);
  const value = median(values);
  return value === null ? null : Math.round(value);
}

export function walkSummaryText(session: TestSession): string {
  const steps = resultValue(session, WALKING_METRIC.steps);
  const cadence = cadenceFor(session);
  return `${steps ?? '–'} steps · ${cadence === null ? '–' : Math.round(cadence)} a minute`;
}
