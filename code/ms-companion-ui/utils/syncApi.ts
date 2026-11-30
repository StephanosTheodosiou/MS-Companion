import type {
  AppointmentType,
  Hand,
  SideEffectSeverity,
  TestSession,
  TestType,
} from '@/types/health';
import { api } from '@/utils/apiClient';

export type CheckInItem = 'Fatigue' | 'Mobility' | 'Pain' | 'Mood' | 'Cognition' | 'Bladder';
export type DayOfWeek =
  'Sunday' | 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday';
export type IntakeStatus = 'Taken' | 'Skipped' | 'Missed';
export type RelapseGuidance = 'ContactMsTeamToday' | 'MonitorAndRecheck';

export interface SyncStamps {
  id: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CheckInSyncDto extends SyncStamps {
  localDate: string;
  timeZone: string;
  questionnaireVersion: string;
  note: string | null;
  answers: { item: CheckInItem; score: number }[];
}

export interface MedicationSyncDto extends SyncStamps {
  name: string;
  dose: string | null;
  instructions: string | null;
  isDiseaseModifying: boolean;
  status: 'Active' | 'Paused' | 'Stopped';
  startDate: string | null;
  endDate: string | null;
}

export interface MedicationScheduleSyncDto extends SyncStamps {
  medicationId: string;
  timeOfDay: string;
  days: DayOfWeek[];
  reminderEnabled: boolean;
}

export interface MedicationIntakeSyncDto extends SyncStamps {
  medicationId: string;
  scheduleId: string | null;
  scheduledFor: string | null;
  status: IntakeStatus;
  takenAt: string | null;
  note: string | null;
}

export interface RelapseLogEntrySyncDto extends SyncStamps {
  symptomDescription: string;
  bodyArea: string | null;
  onsetDate: string;
  lastedOver24Hours: boolean;
  hadFever: boolean | null;
  heatExposure: boolean | null;
  guidanceShown: RelapseGuidance;
  contactedMsTeam: boolean;
  resolvedOn: string | null;
  note: string | null;
}

export interface AppointmentSyncDto extends SyncStamps {
  startsAt: string;
  endsAt: string | null;
  status: 'Booked' | 'Fulfilled' | 'Cancelled' | 'NoShow';
  type: AppointmentType;
  clinicianName: string | null;
  location: string | null;
  note: string | null;
}

export interface VisitQuestionSyncDto extends SyncStamps {
  appointmentId: string | null;
  text: string;
  asked: boolean;
  answerNote: string | null;
}

export interface SideEffectSyncDto extends SyncStamps {
  medicationId: string | null;
  description: string;
  severity: SideEffectSeverity;
  startedOn: string;
  endedOn: string | null;
  note: string | null;
}

export interface BloodTestSyncDto extends SyncStamps {
  testName: string;
  medicationId: string | null;
  dueDate: string;
  repeatEveryWeeks: number | null;
  completedOn: string | null;
  reminderEnabled: boolean;
}

export interface TestSessionSyncDto extends SyncStamps {
  testType: TestType;
  status: TestSession['status'];
  isPractice: boolean;
  startedAt: string;
  endedAt: string;
  timeZone: string;
  appVersion: string;
  deviceModel: string | null;
  results: { metricCode: string; laterality: Hand | null; value: number }[];
  rawData: { formatVersion: number; payload: unknown } | null;
}

export interface SyncLists {
  checkIns: CheckInSyncDto[];
  medications: MedicationSyncDto[];
  medicationSchedules: MedicationScheduleSyncDto[];
  medicationIntakes: MedicationIntakeSyncDto[];
  relapseLogEntries: RelapseLogEntrySyncDto[];
  appointments: AppointmentSyncDto[];
  visitQuestions: VisitQuestionSyncDto[];
  sideEffects: SideEffectSyncDto[];
  bloodTests: BloodTestSyncDto[];
  testSessions: TestSessionSyncDto[];
}

export type SyncListName = keyof SyncLists;

export const SYNC_LIST_NAMES: SyncListName[] = [
  'checkIns',
  'medications',
  'medicationSchedules',
  'medicationIntakes',
  'relapseLogEntries',
  'appointments',
  'visitQuestions',
  'sideEffects',
  'bloodTests',
  'testSessions',
];

export const PUSH_LIMITS: Record<SyncListName, number> = {
  checkIns: 50,
  medications: 50,
  medicationSchedules: 50,
  medicationIntakes: 100,
  relapseLogEntries: 50,
  appointments: 50,
  visitQuestions: 50,
  sideEffects: 50,
  bloodTests: 50,
  testSessions: 10,
};

export interface SyncRecordResult<T> {
  id: string;
  outcome: 'Accepted' | 'Rejected' | 'Conflict';
  reason: string | null;
  serverCopy: T | null;
}

export type SyncPushResponse = {
  [K in SyncListName]: SyncRecordResult<SyncLists[K][number]>[];
};

export interface SyncPullResponse extends SyncLists {
  cursor: string | null;
  hasMore: boolean;
  resetRequired: boolean;
}

export function emptySyncLists(): SyncLists {
  return {
    checkIns: [],
    medications: [],
    medicationSchedules: [],
    medicationIntakes: [],
    relapseLogEntries: [],
    appointments: [],
    visitQuestions: [],
    sideEffects: [],
    bloodTests: [],
    testSessions: [],
  };
}

export const syncApi = {
  push: (changes: SyncLists) => api.post<SyncPushResponse>('/api/sync/push', changes),

  pull: (cursor: string | null, limit = 200) => {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor) query.set('cursor', cursor);
    return api.get<SyncPullResponse>(`/api/sync/pull?${query.toString()}`);
  },
};
