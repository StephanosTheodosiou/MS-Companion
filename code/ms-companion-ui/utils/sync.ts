import { DOSE_TIMES, sortTimes } from '@/constants/medication';
import type { DoseTime, Medication } from '@/types/health';
import { ApiError } from '@/utils/apiClient';
import {
  applyServerRecords,
  countRecordsBySyncState,
  findStoredRecord,
  getUserValue,
  listPendingRecords,
  type RecordType,
  type ServerRecord,
  setLocalChangeListener,
  setSyncState,
  setUserValue,
  type StoredRecord,
} from '@/utils/localDatabase';
import { pushConsents } from '@/utils/patientApi';
import {
  announceSyncedData,
  clearPendingConsents,
  getConsents,
  getPendingConsents,
} from '@/utils/storage';
import {
  emptySyncLists,
  type MedicationScheduleSyncDto,
  PUSH_LIMITS,
  SYNC_LIST_NAMES,
  syncApi,
  type SyncListName,
  type SyncLists,
  type SyncPushResponse,
  type SyncStamps,
} from '@/utils/syncApi';
import { deviceTimeZone, fromServer, isDoseTime, toPushLists } from '@/utils/syncMapping';

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'failed';

export interface SyncStatus {
  phase: SyncPhase;
  lastSyncedAt: string | null;
  waiting: number;
  phoneOnly: number;
  dataVersion: number;
}

const CURSOR_KEY = 'sync.cursor';
const LAST_SYNCED_KEY = 'sync.lastSyncedAt';
const SAVE_DELAY_MS = 3000;
const RETRY_DELAY_MS = 60000;
const RETRY_REASONS = new Set([
  'retry-later',
  'unknown-medication',
  'unknown-schedule',
  'unknown-appointment',
  'consent-required',
]);
const MEDICATION_TYPES = new Set<RecordType>(['medication', 'doseLog', 'sideEffect', 'bloodTest']);
const MEDICATIONS_PER_PUSH = Math.floor(PUSH_LIMITS.medicationSchedules / DOSE_TIMES.length);

const INITIAL_STATUS: SyncStatus = {
  phase: 'idle',
  lastSyncedAt: null,
  waiting: 0,
  phoneOnly: 0,
  dataVersion: 0,
};

let status: SyncStatus = INITIAL_STATUS;
const listeners = new Set<() => void>();
let enabled = false;
let session = 0;
let running: Promise<void> | null = null;
let rerun = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function emit(): void {
  for (const listener of listeners) listener();
}

function update(changes: Partial<SyncStatus>, forSession: number): void {
  if (forSession !== session) return;
  status = { ...status, ...changes };
  emit();
}

function clearTimer(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function subscribeToSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function startSync(): void {
  session += 1;
  enabled = true;
  const current = session;
  status = INITIAL_STATUS;
  emit();
  setLocalChangeListener(() => {
    void refreshCounts(current);
    requestSync();
  });
  void (async () => {
    try {
      update({ lastSyncedAt: await getUserValue<string>(LAST_SYNCED_KEY) }, current);
    } catch (e) {
      console.warn('Could not read the last sync time', e);
    }
    await refreshCounts(current);
  })();
  void syncNow();
}

export function stopSync(): void {
  session += 1;
  enabled = false;
  rerun = false;
  clearTimer();
  setLocalChangeListener(undefined);
  status = INITIAL_STATUS;
  emit();
}

export function requestSync(delayMs: number = SAVE_DELAY_MS): void {
  if (!enabled) return;
  clearTimer();
  timer = setTimeout(() => {
    timer = null;
    void syncNow();
  }, delayMs);
}

export function syncNow(): Promise<void> {
  if (!enabled) return Promise.resolve();
  clearTimer();
  if (running) {
    rerun = true;
    return running;
  }
  const current = session;
  running = (async () => {
    do {
      rerun = false;
      await runOnce(current);
    } while (rerun && enabled && current === session);
  })().finally(() => {
    running = null;
    if (enabled && current !== session) void syncNow();
  });
  return running;
}

async function refreshCounts(current: number): Promise<void> {
  try {
    const counts = await countRecordsBySyncState();
    update({ waiting: counts.pending, phoneOnly: counts.rejected }, current);
  } catch (e) {
    if (current === session) console.warn('Could not count records waiting to sync', e);
  }
}

async function runOnce(current: number): Promise<void> {
  update({ phase: 'syncing' }, current);
  try {
    await sendPendingConsents();
    await pushAll(current);
    const applied = await pullAll(current);
    if (current !== session) return;
    if (applied > 0) announceSyncedData();
    const now = new Date().toISOString();
    await setUserValue(LAST_SYNCED_KEY, now);
    update(
      {
        phase: 'idle',
        lastSyncedAt: now,
        dataVersion: applied > 0 ? status.dataVersion + 1 : status.dataVersion,
      },
      current,
    );
  } catch (e) {
    if (current !== session) return;
    const offline = e instanceof ApiError && e.isNetworkError;
    if (!offline) console.warn('Sync did not finish', e);
    update({ phase: offline ? 'offline' : 'failed' }, current);
    requestSync(RETRY_DELAY_MS);
  } finally {
    await refreshCounts(current);
  }
}

type Outcome = 'synced' | 'rejected' | 'retry' | 'replaced';

const OUTCOME_RANK: Record<Outcome, number> = { synced: 0, replaced: 1, rejected: 2, retry: 3 };

class PushBatch {
  private lists: SyncLists = emptySyncLists();
  private owners = new Map<string, StoredRecord>();
  private medications = 0;
  private size = 0;

  add(record: StoredRecord, lists: Partial<SyncLists>): void {
    for (const name of SYNC_LIST_NAMES) {
      const dtos = (lists[name] ?? []) as SyncStamps[];
      for (const dto of dtos) {
        (this.lists[name] as SyncStamps[]).push(dto);
        this.owners.set(`${name}:${dto.id}`, record);
        this.size += 1;
      }
    }
    if (record.type === 'medication') this.medications += 1;
  }

  isFull(): boolean {
    return (
      this.medications >= MEDICATIONS_PER_PUSH ||
      SYNC_LIST_NAMES.some((name) => this.lists[name].length >= PUSH_LIMITS[name])
    );
  }

  async send(): Promise<StoredRecord[]> {
    if (this.size === 0) return [];
    const lists = this.lists;
    const owners = this.owners;
    this.lists = emptySyncLists();
    this.owners = new Map();
    this.medications = 0;
    this.size = 0;
    return handlePushResponse(await syncApi.push(lists), owners);
  }
}

async function sendPendingConsents(): Promise<void> {
  const pending = await getPendingConsents();
  if (Object.keys(pending).length === 0) return;
  await pushConsents(pending);
  await clearPendingConsents(pending);
}

async function pushAll(current: number): Promise<void> {
  const consents = await getConsents();
  const timeZone = deviceTimeZone();
  let queue = await listPendingRecords();
  for (let pass = 0; pass < 2 && queue.length > 0; pass += 1) {
    const retry: StoredRecord[] = [];
    const batch = new PushBatch();
    for (const record of queue) {
      if (current !== session) return;
      if (MEDICATION_TYPES.has(record.type) && !consents.medication) continue;
      if (record.type === 'testSession' && !consents.functionTests) continue;
      const lists = await toPushLists(record, timeZone);
      if (!lists) {
        await setSyncState(record, 'rejected');
        continue;
      }
      batch.add(record, lists);
      if (batch.isFull()) retry.push(...(await batch.send()));
    }
    retry.push(...(await batch.send()));
    queue = retry;
  }
}

async function handlePushResponse(
  response: SyncPushResponse,
  owners: Map<string, StoredRecord>,
): Promise<StoredRecord[]> {
  const outcomes = new Map<StoredRecord, Outcome>();
  const replacements: ServerRecord[] = [];

  for (const name of SYNC_LIST_NAMES) {
    for (const result of response[name] ?? []) {
      const record = owners.get(`${name}:${result.id}`);
      if (!record) continue;
      let outcome: Outcome;
      if (result.outcome === 'Accepted') {
        outcome = 'synced';
      } else if (result.outcome === 'Conflict') {
        const copy = result.serverCopy ? fromServer(name, result.serverCopy, true) : null;
        if (copy) replacements.push(copy);
        outcome = copy ? 'replaced' : 'synced';
      } else if (result.reason && RETRY_REASONS.has(result.reason)) {
        outcome = 'retry';
      } else {
        outcome = 'rejected';
        if (__DEV__) console.warn(`Kept on this phone only: ${record.type} (${result.reason})`);
      }
      const previous = outcomes.get(record);
      if (!previous || OUTCOME_RANK[outcome] > OUTCOME_RANK[previous]) {
        outcomes.set(record, outcome);
      }
    }
  }

  await applyServerRecords(replacements);

  const retry: StoredRecord[] = [];
  for (const [record, outcome] of outcomes) {
    if (outcome === 'synced') await setSyncState(record, 'synced');
    else if (outcome === 'rejected') await setSyncState(record, 'rejected');
    else if (outcome === 'retry') retry.push(record);
  }
  return retry;
}

async function pullAll(current: number): Promise<number> {
  let cursor = await getUserValue<string>(CURSOR_KEY);
  let pulled = emptySyncLists();
  let restarted = false;
  for (;;) {
    if (current !== session) return 0;
    const page = await syncApi.pull(cursor);
    if (page.resetRequired) {
      if (restarted) throw new Error('The server asked for a second full sync in a row.');
      restarted = true;
      cursor = null;
      pulled = emptySyncLists();
      continue;
    }
    for (const name of SYNC_LIST_NAMES) {
      (pulled[name] as SyncStamps[]).push(...((page[name] ?? []) as SyncStamps[]));
    }
    cursor = page.cursor;
    if (!page.hasMore) break;
  }
  if (current !== session) return 0;

  const medications = toServerRecords('medications', pulled);
  const others = SYNC_LIST_NAMES.filter(
    (name) => name !== 'medications' && name !== 'medicationSchedules',
  ).flatMap((name) => toServerRecords(name, pulled));

  let applied = await applyServerRecords(medications);
  applied += await applyScheduleChanges(pulled.medicationSchedules);
  applied += await applyServerRecords(others);
  await setUserValue(CURSOR_KEY, cursor);
  return applied;
}

function toServerRecords(name: SyncListName, pulled: SyncLists): ServerRecord[] {
  const records: ServerRecord[] = [];
  for (const dto of pulled[name]) {
    const record = fromServer(name, dto);
    if (record) records.push(record);
  }
  return records;
}

async function applyScheduleChanges(schedules: MedicationScheduleSyncDto[]): Promise<number> {
  const byMedication = new Map<string, MedicationScheduleSyncDto[]>();
  for (const schedule of schedules) {
    const list = byMedication.get(schedule.medicationId) ?? [];
    list.push(schedule);
    byMedication.set(schedule.medicationId, list);
  }

  const updates: ServerRecord[] = [];
  for (const [medicationId, list] of byMedication) {
    const local = await findStoredRecord('medication', medicationId);
    if (!local || local.deletedAt || local.syncState === 'pending') continue;
    const medication = local.data as Medication;
    const before = sortTimes(Array.isArray(medication.times) ? medication.times : []);
    const times = new Set<DoseTime>(before);
    let updatedAt = local.updatedAt;
    for (const schedule of [...list].sort(
      (a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt),
    )) {
      const time = schedule.timeOfDay.slice(0, 5);
      if (!isDoseTime(time)) continue;
      if (schedule.deletedAt) times.delete(time);
      else times.add(time);
      if (Date.parse(schedule.updatedAt) > Date.parse(updatedAt)) {
        updatedAt = new Date(schedule.updatedAt).toISOString();
      }
    }
    const after = sortTimes([...times]);
    if (after.join() === before.join()) continue;
    updates.push({
      type: 'medication',
      key: local.key,
      id: local.id,
      createdAt: local.createdAt,
      updatedAt,
      deletedAt: null,
      force: true,
      build: () => ({ ...medication, times: after }),
    });
  }
  return applyServerRecords(updates);
}
