import * as Crypto from 'expo-crypto';

import { APPOINTMENT_TYPES } from '@/constants/appointment';
import { REPEAT_OPTIONS } from '@/constants/blood-test';
import { DOSE_TIMES, SEVERITY_OPTIONS } from '@/constants/medication';
import type {
  Appointment,
  BloodTest,
  BloodTestRepeat,
  CheckIn,
  DoctorQuestion,
  DoseLog,
  DoseTime,
  Medication,
  Rating,
  SideEffect,
  SymptomEntry,
  SymptomKey,
  TestSession,
  TestType,
} from '@/types/health';
import { todayKey } from '@/utils/date';
import { symptomGuidance } from '@/utils/guidance';
import type { RecordType, ServerRecord, StoredRecord } from '@/utils/localDatabase';
import {
  type Legacy,
  upgradeAppointment,
  upgradeBloodTest,
  upgradeSideEffect,
  upgradeSymptomEntry,
} from '@/utils/storage';
import type {
  AppointmentSyncDto,
  BloodTestSyncDto,
  CheckInItem,
  CheckInSyncDto,
  DayOfWeek,
  MedicationIntakeSyncDto,
  MedicationScheduleSyncDto,
  MedicationSyncDto,
  RelapseLogEntrySyncDto,
  SideEffectSyncDto,
  SyncListName,
  SyncLists,
  SyncStamps,
  TestSessionSyncDto,
  VisitQuestionSyncDto,
} from '@/utils/syncApi';

export const QUESTIONNAIRE_VERSION = '2';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const ALL_DAYS: DayOfWeek[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const SYMPTOM_ITEMS: Record<SymptomKey, CheckInItem> = {
  fatigue: 'Fatigue',
  mobility: 'Mobility',
  pain: 'Pain',
  mood: 'Mood',
  cognition: 'Cognition',
  bladder: 'Bladder',
};
const SYMPTOM_KEYS = Object.keys(SYMPTOM_ITEMS) as SymptomKey[];

const DOSE_TIME_VALUES = DOSE_TIMES.map((t) => t.value);
const SEVERITY_VALUES = SEVERITY_OPTIONS.map((s) => s.value);
const APPOINTMENT_TYPE_VALUES = APPOINTMENT_TYPES.map((t) => t.value);
const REPEAT_VALUES = REPEAT_OPTIONS.map((r) => r.value);
const TEST_TYPES: TestType[] = ['FingerTapping', 'SymbolDigit', 'Walking'];

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);
const isDateKey = (value: unknown): value is string =>
  typeof value === 'string' && DATE_KEY.test(value);
const isTime = (value: unknown): value is string => typeof value === 'string' && TIME.test(value);
const isTimestamp = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));
export const isDoseTime = (value: unknown): value is DoseTime =>
  DOSE_TIME_VALUES.includes(value as DoseTime);
const hasText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';
const textOrNull = (value: unknown): string | null => (hasText(value) ? value.trim() : null);

const pad = (n: number) => String(n).padStart(2, '0');

export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function localDateTime(date: string, time: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const offset = -new Date(y, m - 1, d, hh, mm).getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return `${date}T${pad(hh)}:${pad(mm)}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

export function localParts(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  return { date: todayKey(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

export async function scheduleId(medicationId: string, time: DoseTime): Promise<string> {
  const hex = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `medication-schedule|${medicationId.toLowerCase()}|${time}`,
  );
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

function stamps(record: StoredRecord): SyncStamps {
  return {
    id: record.id,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
  };
}

export async function toPushLists(
  record: StoredRecord,
  timeZone: string,
): Promise<Partial<SyncLists> | null> {
  if (!isUuid(record.id)) return null;
  switch (record.type) {
    case 'checkIn': {
      const dto = checkInToDto(record, timeZone);
      return dto && { checkIns: [dto] };
    }
    case 'medication':
      return medicationToDtos(record);
    case 'doseLog': {
      const dto = await doseLogToDto(record);
      return dto && { medicationIntakes: [dto] };
    }
    case 'symptomEntry': {
      const dto = symptomEntryToDto(record);
      return dto && { relapseLogEntries: [dto] };
    }
    case 'appointment': {
      const dto = appointmentToDto(record);
      return dto && { appointments: [dto] };
    }
    case 'question': {
      const dto = questionToDto(record);
      return dto && { visitQuestions: [dto] };
    }
    case 'sideEffect': {
      const dto = sideEffectToDto(record);
      return dto && { sideEffects: [dto] };
    }
    case 'bloodTest': {
      const dto = bloodTestToDto(record);
      return dto && { bloodTests: [dto] };
    }
    case 'testSession': {
      const dto = testSessionToDto(record);
      return dto && { testSessions: [dto] };
    }
  }
}

function checkInToDto(record: StoredRecord, timeZone: string): CheckInSyncDto | null {
  const checkIn = record.data as Partial<CheckIn>;
  if (!isDateKey(checkIn.date) || !checkIn.ratings) return null;
  const answers: CheckInSyncDto['answers'] = [];
  for (const key of SYMPTOM_KEYS) {
    const score = checkIn.ratings[key];
    if (!Number.isInteger(score) || score < 0 || score > 4) return null;
    answers.push({ item: SYMPTOM_ITEMS[key], score });
  }
  return {
    ...stamps(record),
    localDate: checkIn.date,
    timeZone,
    questionnaireVersion: QUESTIONNAIRE_VERSION,
    note: textOrNull(checkIn.note),
    answers,
  };
}

async function medicationToDtos(record: StoredRecord): Promise<{
  medications: MedicationSyncDto[];
  medicationSchedules: MedicationScheduleSyncDto[];
} | null> {
  const medication = record.data as Partial<Medication>;
  if (!hasText(medication.name)) return null;
  const times = Array.isArray(medication.times) ? medication.times : [];
  const medicationSchedules = await Promise.all(
    DOSE_TIME_VALUES.map(async (time) => ({
      ...stamps(record),
      id: await scheduleId(record.id, time),
      medicationId: record.id,
      timeOfDay: `${time}:00`,
      days: ALL_DAYS,
      reminderEnabled: true,
      deletedAt: record.deletedAt ?? (times.includes(time) ? null : record.updatedAt),
    })),
  );
  return {
    medications: [
      {
        ...stamps(record),
        name: medication.name.trim(),
        dose: textOrNull(medication.dose),
        instructions: null,
        isDiseaseModifying: false,
        status: 'Active',
        startDate: null,
        endDate: null,
      },
    ],
    medicationSchedules,
  };
}

async function doseLogToDto(record: StoredRecord): Promise<MedicationIntakeSyncDto | null> {
  const log = record.data as Partial<DoseLog>;
  if (
    !isUuid(log.medicationId) ||
    !isDateKey(log.date) ||
    !isDoseTime(log.time) ||
    (log.status !== 'taken' && log.status !== 'skipped')
  ) {
    return null;
  }
  const taken = log.status === 'taken';
  return {
    ...stamps(record),
    medicationId: log.medicationId,
    scheduleId: await scheduleId(log.medicationId, log.time),
    scheduledFor: localDateTime(log.date, log.time),
    status: taken ? 'Taken' : 'Skipped',
    takenAt: taken ? (isTimestamp(log.loggedAt) ? log.loggedAt : record.updatedAt) : null,
    note: null,
  };
}

function symptomEntryToDto(record: StoredRecord): RelapseLogEntrySyncDto | null {
  const entry = upgradeSymptomEntry(record.data as Legacy<SymptomEntry>);
  if (!hasText(entry.description) || !isDateKey(entry.startedOn)) return null;
  const lastedOver24h = entry.lastedOver24h === true;
  const hadFever = entry.hadFever === true;
  const heatExposure = entry.heatExposure === true;
  const guidance = symptomGuidance(lastedOver24h, hadFever, heatExposure);
  return {
    ...stamps(record),
    symptomDescription: entry.description.trim(),
    bodyArea: null,
    onsetDate: entry.startedOn,
    lastedOver24Hours: lastedOver24h,
    hadFever,
    heatExposure,
    guidanceShown: guidance === 'contact-team' ? 'ContactMsTeamToday' : 'MonitorAndRecheck',
    contactedMsTeam: false,
    resolvedOn: null,
    note: null,
  };
}

function appointmentToDto(record: StoredRecord): AppointmentSyncDto | null {
  const appointment = upgradeAppointment(record.data as Legacy<Appointment>);
  if (
    !isDateKey(appointment.date) ||
    !isTime(appointment.time) ||
    !isTime(appointment.endTime) ||
    !APPOINTMENT_TYPE_VALUES.includes(appointment.type)
  ) {
    return null;
  }
  return {
    ...stamps(record),
    startsAt: localDateTime(appointment.date, appointment.time),
    endsAt: localDateTime(appointment.date, appointment.endTime),
    status: 'Booked',
    type: appointment.type,
    clinicianName: textOrNull(appointment.withWhom),
    location: textOrNull(appointment.place),
    note: textOrNull(appointment.notes),
  };
}

function questionToDto(record: StoredRecord): VisitQuestionSyncDto | null {
  const question = record.data as Partial<DoctorQuestion>;
  if (!hasText(question.text)) return null;
  return {
    ...stamps(record),
    appointmentId: null,
    text: question.text.trim(),
    asked: question.asked === true,
    answerNote: null,
  };
}

function sideEffectToDto(record: StoredRecord): SideEffectSyncDto | null {
  const sideEffect = upgradeSideEffect(record.data as Legacy<SideEffect>);
  if (
    !hasText(sideEffect.description) ||
    !sideEffect.severity ||
    !SEVERITY_VALUES.includes(sideEffect.severity) ||
    !isDateKey(sideEffect.startedOn) ||
    (sideEffect.medicationId !== null && !isUuid(sideEffect.medicationId))
  ) {
    return null;
  }
  return {
    ...stamps(record),
    medicationId: sideEffect.medicationId,
    description: sideEffect.description.trim(),
    severity: sideEffect.severity,
    startedOn: sideEffect.startedOn,
    endedOn: null,
    note: null,
  };
}

function bloodTestToDto(record: StoredRecord): BloodTestSyncDto | null {
  const test = upgradeBloodTest(record.data as Legacy<BloodTest>);
  const lastDoneOn = test.lastDoneOn ?? null;
  const weeks = test.repeat === 'none' ? null : Number(test.repeat);
  if (
    !hasText(test.name) ||
    !isDateKey(test.dueDate) ||
    (lastDoneOn !== null && !isDateKey(lastDoneOn)) ||
    (weeks !== null && !Number.isInteger(weeks))
  ) {
    return null;
  }
  return {
    ...stamps(record),
    testName: test.name.trim(),
    medicationId: null,
    dueDate: test.dueDate,
    repeatEveryWeeks: weeks,
    completedOn: lastDoneOn,
    reminderEnabled: true,
  };
}

function testSessionToDto(record: StoredRecord): TestSessionSyncDto | null {
  const session = record.data as Partial<TestSession>;
  const results = Array.isArray(session.results) ? session.results : null;
  if (
    !TEST_TYPES.includes(session.testType as TestType) ||
    (session.status !== 'Completed' && session.status !== 'Aborted') ||
    !isTimestamp(session.startedAt) ||
    !isTimestamp(session.endedAt) ||
    !hasText(session.timeZone) ||
    !hasText(session.appVersion) ||
    !results ||
    results.some(
      (r) =>
        !hasText(r.metricCode) ||
        (r.laterality !== null && r.laterality !== 'Left' && r.laterality !== 'Right') ||
        !Number.isFinite(r.value) ||
        r.value < 0,
    )
  ) {
    return null;
  }
  return {
    ...stamps(record),
    testType: session.testType as TestType,
    status: session.status,
    isPractice: session.isPractice === true,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    timeZone: session.timeZone,
    appVersion: session.appVersion,
    deviceModel: textOrNull(session.deviceModel),
    results: results.map(({ metricCode, laterality, value }) => ({
      metricCode,
      laterality,
      value,
    })),
    rawData: session.rawData ?? null,
  };
}

function serverStamps(dto: SyncStamps) {
  return {
    id: dto.id,
    createdAt: new Date(dto.createdAt).toISOString(),
    updatedAt: new Date(dto.updatedAt).toISOString(),
    deletedAt: dto.deletedAt ? new Date(dto.deletedAt).toISOString() : null,
  };
}

function serverRecord(
  type: RecordType,
  key: string,
  dto: SyncStamps,
  force: boolean,
  build: ServerRecord['build'],
  deletedAt?: string | null,
): ServerRecord {
  const s = serverStamps(dto);
  return { type, key, ...s, deletedAt: deletedAt ?? s.deletedAt, force, build };
}

export function fromServer(
  list: SyncListName,
  dto: SyncLists[SyncListName][number],
  force = false,
): ServerRecord | null {
  switch (list) {
    case 'checkIns':
      return checkInFromServer(dto as CheckInSyncDto, force);
    case 'medications':
      return medicationFromServer(dto as MedicationSyncDto, force);
    case 'medicationIntakes':
      return intakeFromServer(dto as MedicationIntakeSyncDto, force);
    case 'relapseLogEntries':
      return symptomEntryFromServer(dto as RelapseLogEntrySyncDto, force);
    case 'appointments':
      return appointmentFromServer(dto as AppointmentSyncDto, force);
    case 'visitQuestions':
      return questionFromServer(dto as VisitQuestionSyncDto, force);
    case 'sideEffects':
      return sideEffectFromServer(dto as SideEffectSyncDto, force);
    case 'bloodTests':
      return bloodTestFromServer(dto as BloodTestSyncDto, force);
    case 'testSessions':
      return testSessionFromServer(dto as TestSessionSyncDto, force);
    case 'medicationSchedules':
      return null;
  }
}

function checkInFromServer(dto: CheckInSyncDto, force: boolean): ServerRecord | null {
  const ratings = {} as Record<SymptomKey, Rating>;
  for (const key of SYMPTOM_KEYS) {
    const answer = dto.answers.find((a) => a.item === SYMPTOM_ITEMS[key]);
    if (!answer) return null;
    ratings[key] = answer.score as Rating;
  }
  const updatedAt = new Date(dto.updatedAt).toISOString();
  return serverRecord('checkIn', dto.localDate, dto, force, () => ({
    date: dto.localDate,
    ratings,
    note: dto.note ?? '',
    savedAt: updatedAt,
  }));
}

function medicationFromServer(dto: MedicationSyncDto, force: boolean): ServerRecord {
  return serverRecord('medication', dto.id, dto, force, (local) => {
    const previous = local?.data as Partial<Medication> | undefined;
    return {
      id: dto.id,
      name: dto.name,
      dose: dto.dose ?? '',
      times: Array.isArray(previous?.times) ? previous.times : [],
    };
  });
}

function intakeFromServer(dto: MedicationIntakeSyncDto, force: boolean): ServerRecord | null {
  if (!dto.scheduledFor || dto.status === 'Missed') return null;
  const { date, time } = localParts(dto.scheduledFor);
  if (!isDoseTime(time)) return null;
  const taken = dto.status === 'Taken';
  const loggedAt = new Date(dto.takenAt ?? dto.updatedAt).toISOString();
  return serverRecord('doseLog', `${dto.medicationId}|${date}|${time}`, dto, force, () => ({
    medicationId: dto.medicationId,
    date,
    time,
    status: taken ? 'taken' : 'skipped',
    loggedAt,
  }));
}

function symptomEntryFromServer(dto: RelapseLogEntrySyncDto, force: boolean): ServerRecord {
  const createdAt = new Date(dto.createdAt).toISOString();
  return serverRecord('symptomEntry', dto.id, dto, force, () => ({
    id: dto.id,
    description: dto.symptomDescription,
    startedOn: dto.onsetDate,
    lastedOver24h: dto.lastedOver24Hours,
    hadFever: dto.hadFever === true,
    heatExposure: dto.heatExposure === true,
    createdAt,
    syncStatus: 'synced',
  }));
}

function appointmentFromServer(dto: AppointmentSyncDto, force: boolean): ServerRecord {
  const start = localParts(dto.startsAt);
  const end = dto.endsAt ? localParts(dto.endsAt) : null;
  const cancelledAt =
    dto.status === 'Cancelled' && !dto.deletedAt ? new Date(dto.updatedAt).toISOString() : null;
  return serverRecord(
    'appointment',
    dto.id,
    dto,
    force,
    () => ({
      id: dto.id,
      type: dto.type,
      date: start.date,
      time: start.time,
      endTime: end && end.date === start.date ? end.time : null,
      withWhom: dto.clinicianName ?? '',
      place: dto.location ?? '',
      notes: dto.note ?? '',
    }),
    cancelledAt,
  );
}

function questionFromServer(dto: VisitQuestionSyncDto, force: boolean): ServerRecord {
  const createdAt = new Date(dto.createdAt).toISOString();
  return serverRecord('question', dto.id, dto, force, () => ({
    id: dto.id,
    text: dto.text,
    createdAt,
    asked: dto.asked,
  }));
}

function sideEffectFromServer(dto: SideEffectSyncDto, force: boolean): ServerRecord {
  const createdAt = new Date(dto.createdAt).toISOString();
  return serverRecord('sideEffect', dto.id, dto, force, () => ({
    id: dto.id,
    medicationId: dto.medicationId,
    description: dto.description,
    severity: dto.severity,
    startedOn: dto.startedOn,
    loggedAt: createdAt,
  }));
}

function bloodTestFromServer(dto: BloodTestSyncDto, force: boolean): ServerRecord {
  const weeks = dto.repeatEveryWeeks === null ? 'none' : String(dto.repeatEveryWeeks);
  const repeat: BloodTestRepeat = REPEAT_VALUES.includes(weeks as BloodTestRepeat)
    ? (weeks as BloodTestRepeat)
    : 'none';
  return serverRecord('bloodTest', dto.id, dto, force, (local) => {
    const previous = local?.data as Partial<BloodTest> | undefined;
    return {
      id: dto.id,
      name: dto.testName,
      dueDate: dto.dueDate,
      repeat,
      remindDaysBefore: previous?.remindDaysBefore ?? '1',
      lastDoneOn: dto.completedOn,
    };
  });
}

function testSessionFromServer(dto: TestSessionSyncDto, force: boolean): ServerRecord {
  return serverRecord('testSession', dto.id, dto, force, (local) => {
    const previous = local?.data as Partial<TestSession> | undefined;
    return {
      id: dto.id,
      testType: dto.testType,
      status: dto.status,
      isPractice: dto.isPractice,
      startedAt: new Date(dto.startedAt).toISOString(),
      endedAt: new Date(dto.endedAt).toISOString(),
      timeZone: dto.timeZone,
      appVersion: dto.appVersion,
      deviceModel: dto.deviceModel,
      results: dto.results.map((r) => ({
        metricCode: r.metricCode,
        laterality: r.laterality ?? null,
        value: Number(r.value),
      })),
      rawData: previous?.rawData ?? null,
    };
  });
}
