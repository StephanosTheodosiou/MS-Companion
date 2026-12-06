import {
  Appointment,
  BloodTest,
  CheckIn,
  ConsentKey,
  ConsentMap,
  DoctorQuestion,
  DoseLog,
  EMPTY_PROFILE,
  Medication,
  Profile,
  SideEffect,
  SymptomEntry,
  SyncStatus,
  TestSession,
  TestType,
  TextSize,
} from '@/types/health';
import {
  deleteUserDatabase,
  findRecord,
  getDeviceValue,
  getUserValue,
  isUserDatabaseOpen,
  listRecords,
  listRecordsWithCreatedAt,
  listRecordsWithState,
  putRecord,
  removeDeviceValue,
  removeRecord,
  setDeviceValue,
  setUserValue,
  type SyncState,
} from '@/utils/localDatabase';
import { todayKey } from '@/utils/date';

const SYNC_STATUS: Record<SyncState, SyncStatus> = {
  pending: 'waiting',
  synced: 'synced',
  rejected: 'phoneOnly',
};

const CONSENT_KEYS: ConsentKey[] = [
  'symptoms',
  'medication',
  'location',
  'notifications',
  'functionTests',
];

const consentValueKey = (key: ConsentKey) => `consent.${key}`;

const doseKey = (medicationId: string, date: string, time: string) =>
  `${medicationId}|${date}|${time}`;

// ---------- Entries saved before the N3 form changes ----------
// The phone may still hold entries in the older shape. They are upgraded when read, so screens
// only ever see the current types. Nothing is guessed: unknown answers stay empty (null).

export type Legacy<T> = Partial<T> & Record<string, unknown>;

/** Old blood tests repeated in months (1, 3, 6, 12); now it is weeks (4, 13, 26, 52). */
const MONTHS_TO_WEEKS: Record<string, BloodTest['repeat']> = {
  '1': '4',
  '3': '13',
  '6': '26',
  '12': '52',
};

export function upgradeSideEffect(e: Legacy<SideEffect>): SideEffect {
  const loggedAt = e.loggedAt ?? new Date().toISOString();
  return {
    id: e.id ?? '',
    medicationId: e.medicationId ?? null,
    description: e.description ?? '',
    severity: e.severity ?? null,
    startedOn: e.startedOn ?? todayKey(new Date(loggedAt)),
    loggedAt,
  };
}

export function upgradeSymptomEntry(e: Legacy<SymptomEntry>): SymptomEntry {
  // Old entries asked one combined question ("fever, infection or very hot?").
  // A "yes" there is kept as hadFever, which leads to the same guidance.
  const combined = e.feverOrHeat === true;
  return {
    ...(e as SymptomEntry),
    hadFever: e.hadFever ?? combined,
    heatExposure: e.heatExposure ?? false,
  };
}

export function upgradeAppointment(a: Legacy<Appointment>): Appointment {
  return { ...(a as Appointment), type: a.type ?? 'Other', endTime: a.endTime ?? null };
}

export function upgradeBloodTest(b: Legacy<BloodTest>): BloodTest {
  const repeat = String(b.repeat ?? 'none');
  const upgraded: Legacy<BloodTest> = {
    ...b,
    repeat: MONTHS_TO_WEEKS[repeat] ?? (repeat as BloodTest['repeat']),
  };
  // Blood tests no longer have notes (the API has no field for them); drop any saved earlier.
  delete upgraded.notes;
  return upgraded as BloodTest;
}

// ---------- Change notices ----------
// Some data drives things outside the screens, such as the phone's reminders (utils/reminders.ts).
// Storage announces what changed; the reminder code listens. Screens don't need to know about it.
// 'checkIns', 'doses' and 'testSessions' matter because a reminder is skipped once the thing it
// asks for has been done.

export type DataChange =
  | 'medications'
  | 'bloodTests'
  | 'consents'
  | 'checkIns'
  | 'doses'
  | 'testSessions'
  | 'synced'
  | 'cleared';

const changeListeners = new Set<(change: DataChange) => void>();

/**
 * Calls `listener` after medicines, blood tests, consents, check-ins, dose logs or test results are
 * saved, after sync downloads data, and after all data is deleted.
 */
export function onDataChange(listener: (change: DataChange) => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function announce(change: DataChange): void {
  for (const listener of changeListeners) {
    try {
      listener(change);
    } catch (e) {
      console.warn('A data change listener failed', e);
    }
  }
}

export function announceSyncedData(): void {
  announce('synced');
}

export async function getConsents(): Promise<ConsentMap> {
  const values = await Promise.all(
    CONSENT_KEYS.map((key) => getUserValue<boolean>(consentValueKey(key))),
  );
  return Object.fromEntries(CONSENT_KEYS.map((key, i) => [key, values[i] === true])) as ConsentMap;
}

const PENDING_CONSENTS_KEY = 'consent.pending';

export async function getPendingConsents(): Promise<Partial<ConsentMap>> {
  return (await getUserValue<Partial<ConsentMap>>(PENDING_CONSENTS_KEY)) ?? {};
}

export async function queueConsent(key: ConsentKey, granted: boolean): Promise<void> {
  const pending = await getPendingConsents();
  await setUserValue(PENDING_CONSENTS_KEY, { ...pending, [key]: granted });
}

export async function clearPendingConsents(sent: Partial<ConsentMap>): Promise<void> {
  const pending = await getPendingConsents();
  for (const key of Object.keys(sent) as ConsentKey[]) {
    if (pending[key] === sent[key]) delete pending[key];
  }
  await setUserValue(PENDING_CONSENTS_KEY, pending);
}

export async function saveServerConsents(server: ConsentMap): Promise<ConsentMap> {
  const merged = { ...server, ...(await getPendingConsents()) };
  await saveAllConsents(merged);
  return merged;
}

export async function setConsent(key: ConsentKey, granted: boolean): Promise<void> {
  await setUserValue(consentValueKey(key), granted);
  announce('consents');
}

export async function saveAllConsents(next: ConsentMap): Promise<void> {
  for (const key of CONSENT_KEYS) {
    await setUserValue(consentValueKey(key), next[key]);
  }
  announce('consents');
}

export async function getProfile(): Promise<Profile> {
  return { ...EMPTY_PROFILE, ...(await getUserValue<Profile>('profile')) };
}

export async function saveProfile(next: Profile): Promise<void> {
  await setUserValue('profile', {
    msType: next.msType,
    medication: next.medication.trim(),
    teamName: next.teamName.trim(),
    teamPhone: next.teamPhone.trim(),
    dateOfBirth: next.dateOfBirth,
  });
}

export async function isProfileUnsynced(): Promise<boolean> {
  return (await getUserValue<boolean>('profileUnsynced')) === true;
}

export async function setProfileUnsynced(unsynced: boolean): Promise<void> {
  await setUserValue('profileUnsynced', unsynced);
}

export async function hasCompletedOnboarding(): Promise<boolean> {
  if (isUserDatabaseOpen()) {
    return (await getUserValue<boolean>('onboardingCompleted')) === true;
  }
  return (await getDeviceValue<boolean>('deviceOnboarded')) === true;
}

export async function completeOnboarding(): Promise<void> {
  await setUserValue('onboardingCompleted', true);
  await setDeviceValue('deviceOnboarded', true);
}

export async function getTextSize(): Promise<TextSize> {
  return (await getDeviceValue<TextSize>('textSize')) ?? 'normal';
}

export async function setTextSize(size: TextSize): Promise<void> {
  await setDeviceValue('textSize', size);
}

export async function getCheckIn(date: string): Promise<CheckIn | null> {
  return findRecord<CheckIn>('checkIn', date);
}

export async function saveCheckIn(checkIn: CheckIn): Promise<void> {
  await putRecord('checkIn', checkIn.date, checkIn);
  announce('checkIns');
}

export async function listMedications(): Promise<Medication[]> {
  return listRecords<Medication>('medication');
}

export async function listMedicationsAddedAt(): Promise<Record<string, string>> {
  const rows = await listRecordsWithCreatedAt<Medication>('medication');
  return Object.fromEntries(rows.map((row) => [row.value.id, row.createdAt]));
}

export async function getMedication(id: string): Promise<Medication | null> {
  return findRecord<Medication>('medication', id);
}

export async function saveMedication(medication: Medication): Promise<void> {
  await putRecord('medication', medication.id, medication, medication.id);
  announce('medications');
}

export async function deleteMedication(id: string): Promise<void> {
  await removeRecord('medication', id);
  announce('medications');
}

export async function getDoseLogs(date: string): Promise<DoseLog[]> {
  return (await listRecords<DoseLog>('doseLog')).filter((log) => log.date === date);
}

export async function logDose(log: DoseLog): Promise<void> {
  await putRecord('doseLog', doseKey(log.medicationId, log.date, log.time), log);
  announce('doses');
}

export async function clearDoseLog(
  medicationId: string,
  date: string,
  time: string,
): Promise<void> {
  await removeRecord('doseLog', doseKey(medicationId, date, time));
  announce('doses');
}

export async function listSideEffects(): Promise<SideEffect[]> {
  return (await listRecords<Legacy<SideEffect>>('sideEffect'))
    .map(upgradeSideEffect)
    .sort((a, b) => b.loggedAt.localeCompare(a.loggedAt));
}

export async function addSideEffect(entry: SideEffect): Promise<void> {
  await putRecord('sideEffect', entry.id, entry, entry.id);
}

export async function listSymptomEntries(): Promise<SymptomEntry[]> {
  return (await listRecordsWithState<Legacy<SymptomEntry>>('symptomEntry'))
    .map(({ value, syncState }) => ({
      ...upgradeSymptomEntry(value),
      syncStatus: SYNC_STATUS[syncState],
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveSymptomEntry(entry: SymptomEntry): Promise<void> {
  await putRecord('symptomEntry', entry.id, entry, entry.id);
}

export async function listCheckIns(): Promise<CheckIn[]> {
  return (await listRecords<CheckIn>('checkIn')).sort((a, b) => a.date.localeCompare(b.date));
}

export async function listAllDoseLogs(): Promise<DoseLog[]> {
  return listRecords<DoseLog>('doseLog');
}

export async function listAppointments(): Promise<Appointment[]> {
  return (await listRecords<Legacy<Appointment>>('appointment'))
    .map(upgradeAppointment)
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

export async function getAppointment(id: string): Promise<Appointment | null> {
  const found = await findRecord<Legacy<Appointment>>('appointment', id);
  return found ? upgradeAppointment(found) : null;
}

export async function saveAppointment(appointment: Appointment): Promise<void> {
  await putRecord('appointment', appointment.id, appointment, appointment.id);
}

export async function deleteAppointment(id: string): Promise<void> {
  await removeRecord('appointment', id);
}

export async function listQuestions(): Promise<DoctorQuestion[]> {
  return (await listRecords<DoctorQuestion>('question')).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
}

export async function saveQuestion(question: DoctorQuestion): Promise<void> {
  await putRecord('question', question.id, question, question.id);
}

export async function deleteQuestion(id: string): Promise<void> {
  await removeRecord('question', id);
}

export async function listBloodTests(): Promise<BloodTest[]> {
  return (await listRecords<Legacy<BloodTest>>('bloodTest'))
    .map(upgradeBloodTest)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export async function getBloodTest(id: string): Promise<BloodTest | null> {
  const found = await findRecord<Legacy<BloodTest>>('bloodTest', id);
  return found ? upgradeBloodTest(found) : null;
}

export async function saveBloodTest(test: BloodTest): Promise<void> {
  await putRecord('bloodTest', test.id, test, test.id);
  announce('bloodTests');
}

export async function deleteBloodTest(id: string): Promise<void> {
  await removeRecord('bloodTest', id);
  announce('bloodTests');
}

export async function saveTestSession(session: TestSession): Promise<void> {
  await putRecord('testSession', session.id, session, session.id);
  announce('testSessions');
}

export async function listTestSessions(testType?: TestType): Promise<TestSession[]> {
  return (await listRecords<TestSession>('testSession'))
    .filter((s) => !testType || s.testType === testType)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function deleteAllData(): Promise<void> {
  await deleteUserDatabase();
  await removeDeviceValue('textSize');
  await removeDeviceValue('deviceOnboarded');
  announce('cleared');
}
