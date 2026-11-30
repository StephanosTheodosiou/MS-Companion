import type { Hand, TestResult, TestSession } from '@/types/health';
import { countsForTrend, median, resultValue } from '@/utils/functionTests';

export const TAPPING_SECONDS = 10;
export const TAPPING_HANDS: Hand[] = ['Right', 'Left'];

export const TAPPING_METRIC = {
  taps: 'finger-tapping-tap-count',
  rate: 'finger-tapping-tap-rate',
  intervalMean: 'finger-tapping-intertap-mean',
  intervalCv: 'finger-tapping-intertap-cv',
} as const;

export interface HandSummary {
  taps: number;
  rate: number;
  intervalMeanMs: number | null;
  intervalCv: number | null;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

export function summarizeTaps(tapTimesMs: number[], durationMs: number): HandSummary {
  const intervals = tapTimesMs.slice(1).map((time, i) => time - tapTimesMs[i]);
  const mean =
    intervals.length > 0
      ? intervals.reduce((sum, value) => sum + value, 0) / intervals.length
      : null;
  const sd =
    mean !== null && intervals.length > 1
      ? Math.sqrt(
          intervals.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (intervals.length - 1),
        )
      : null;
  return {
    taps: tapTimesMs.length,
    rate: round(tapTimesMs.length / (durationMs / 1000), 2),
    intervalMeanMs: mean === null ? null : round(mean, 1),
    intervalCv: sd === null || mean === null || mean === 0 ? null : round((sd / mean) * 100, 1),
  };
}

export function tappingResults(summaries: Record<Hand, HandSummary>): TestResult[] {
  return TAPPING_HANDS.flatMap((hand) => {
    const summary = summaries[hand];
    const results: TestResult[] = [
      { metricCode: TAPPING_METRIC.taps, laterality: hand, value: summary.taps },
      { metricCode: TAPPING_METRIC.rate, laterality: hand, value: summary.rate },
    ];
    if (summary.intervalMeanMs !== null) {
      results.push({
        metricCode: TAPPING_METRIC.intervalMean,
        laterality: hand,
        value: summary.intervalMeanMs,
      });
    }
    if (summary.intervalCv !== null) {
      results.push({
        metricCode: TAPPING_METRIC.intervalCv,
        laterality: hand,
        value: summary.intervalCv,
      });
    }
    return results;
  });
}

export function tapsFor(session: TestSession, hand: Hand): number | null {
  return resultValue(session, TAPPING_METRIC.taps, hand);
}

export function usualTaps(sessions: TestSession[], hand: Hand, lastCount = 5): number | null {
  const values = sessions
    .filter((s) => s.testType === 'FingerTapping' && countsForTrend(s))
    .slice(0, lastCount)
    .map((s) => tapsFor(s, hand))
    .filter((v): v is number => v !== null);
  const value = median(values);
  return value === null ? null : Math.round(value);
}

export function tappingSummaryText(session: TestSession): string {
  return TAPPING_HANDS.map((hand) => `${hand} ${tapsFor(session, hand) ?? '–'}`).join(' · ');
}
