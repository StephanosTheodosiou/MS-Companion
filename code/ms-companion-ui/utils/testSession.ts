import Constants from 'expo-constants';
import * as Device from 'expo-device';

import type { TestResult, TestSession, TestType } from '@/types/health';
import { newId } from '@/utils/id';
import { deviceTimeZone } from '@/utils/syncMapping';

export const RAW_DATA_FORMAT_VERSION = 1;

export function completedTestSession(input: {
  testType: TestType;
  startedAt: Date;
  endedAt: Date;
  results: TestResult[];
  payload: unknown;
  isPractice?: boolean;
}): TestSession {
  return {
    id: newId(),
    testType: input.testType,
    status: 'Completed',
    isPractice: input.isPractice ?? false,
    startedAt: input.startedAt.toISOString(),
    endedAt: input.endedAt.toISOString(),
    timeZone: deviceTimeZone(),
    appVersion: Constants.expoConfig?.version ?? 'unknown',
    deviceModel: Device.modelName ?? null,
    results: input.results,
    rawData: { formatVersion: RAW_DATA_FORMAT_VERSION, payload: input.payload },
  };
}
