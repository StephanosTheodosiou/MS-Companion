import type { Hand, TestSession } from '@/types/health';

export function resultValue(
  session: TestSession,
  metricCode: string,
  hand: Hand | null = null,
): number | null {
  return (
    session.results.find((r) => r.metricCode === metricCode && r.laterality === hand)?.value ?? null
  );
}

export function countsForTrend(session: TestSession): boolean {
  return session.status === 'Completed' && !session.isPractice;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
