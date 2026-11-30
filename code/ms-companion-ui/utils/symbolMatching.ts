import type { TestResult, TestSession } from '@/types/health';
import { countsForTrend, median, resultValue } from '@/utils/functionTests';

export const SYMBOL_SECONDS = 90;
export const SYMBOL_COUNT = 9;
export const PRACTICE_ITEMS = 8;

export const SYMBOL_METRIC = {
  correct: 'symbol-digit-correct-count',
  errors: 'symbol-digit-error-count',
  accuracy: 'symbol-digit-accuracy',
  meanResponseTime: 'symbol-digit-mean-response-time',
} as const;

export interface SymbolResponse {
  symbol: number;
  digit: number;
  correct: boolean;
  responseMs: number;
}

export interface SymbolSummary {
  correct: number;
  errors: number;
  accuracy: number | null;
  meanResponseMs: number | null;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

export function newKey(random: () => number = Math.random): number[] {
  const key = Array.from({ length: SYMBOL_COUNT }, (_, i) => i);
  for (let i = key.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [key[i], key[j]] = [key[j], key[i]];
  }
  return key;
}

export function digitFor(key: number[], symbol: number): number {
  return key.indexOf(symbol) + 1;
}

export function nextSymbol(previous: number | null, random: () => number = Math.random): number {
  const choices = Array.from({ length: SYMBOL_COUNT }, (_, i) => i).filter((s) => s !== previous);
  return choices[Math.floor(random() * choices.length)];
}

export function summarizeResponses(responses: SymbolResponse[]): SymbolSummary {
  const correct = responses.filter((r) => r.correct);
  const meanResponse =
    correct.length > 0 ? correct.reduce((sum, r) => sum + r.responseMs, 0) / correct.length : null;
  return {
    correct: correct.length,
    errors: responses.length - correct.length,
    accuracy: responses.length > 0 ? round((correct.length / responses.length) * 100, 1) : null,
    meanResponseMs: meanResponse === null ? null : Math.round(meanResponse),
  };
}

export function symbolResults(summary: SymbolSummary): TestResult[] {
  const results: TestResult[] = [
    { metricCode: SYMBOL_METRIC.correct, laterality: null, value: summary.correct },
    { metricCode: SYMBOL_METRIC.errors, laterality: null, value: summary.errors },
  ];
  if (summary.accuracy !== null) {
    results.push({ metricCode: SYMBOL_METRIC.accuracy, laterality: null, value: summary.accuracy });
  }
  if (summary.meanResponseMs !== null) {
    results.push({
      metricCode: SYMBOL_METRIC.meanResponseTime,
      laterality: null,
      value: summary.meanResponseMs,
    });
  }
  return results;
}

export function correctFor(session: TestSession): number | null {
  return resultValue(session, SYMBOL_METRIC.correct);
}

export function usualCorrect(sessions: TestSession[], lastCount = 5): number | null {
  const values = sessions
    .filter((s) => s.testType === 'SymbolDigit' && countsForTrend(s))
    .slice(0, lastCount)
    .map(correctFor)
    .filter((v): v is number => v !== null);
  const value = median(values);
  return value === null ? null : Math.round(value);
}

export function symbolSummaryText(session: TestSession): string {
  return `${correctFor(session) ?? '–'} correct`;
}
