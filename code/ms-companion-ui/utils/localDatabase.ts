import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

import { newId } from '@/utils/id';

export type RecordType =
  | 'checkIn'
  | 'medication'
  | 'doseLog'
  | 'sideEffect'
  | 'symptomEntry'
  | 'appointment'
  | 'question'
  | 'bloodTest'
  | 'testSession';

export type SyncState = 'pending' | 'synced' | 'rejected';

export interface StoredRecord {
  type: RecordType;
  key: string;
  id: string;
  data: unknown;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  syncState: SyncState;
}

export interface ServerRecord {
  type: RecordType;
  key: string;
  id: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  force?: boolean;
  build: (local: StoredRecord | null) => unknown | null;
}

type RecordRow = {
  type: string;
  record_key: string;
  id: string;
  data: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  sync_state: string;
};

const RECORD_COLUMNS = 'type, record_key, id, data, created_at, updated_at, deleted_at, sync_state';

function toStored(row: RecordRow): StoredRecord {
  return {
    type: row.type as RecordType,
    key: row.record_key,
    id: row.id,
    data: JSON.parse(row.data),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    syncState: row.sync_state as SyncState,
  };
}

let localChangeListener: (() => void) | undefined;

export function setLocalChangeListener(listener: (() => void) | undefined): void {
  localChangeListener = listener;
}

const SCHEMA_VERSION = 1;
const DEVICE_DATABASE_NAME = 'ms-companion-device.db';

const USER_SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS records (
  type TEXT NOT NULL,
  record_key TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  sync_state TEXT NOT NULL DEFAULT 'pending',
  PRIMARY KEY (type, record_key)
);
CREATE INDEX IF NOT EXISTS records_by_id ON records (id);
CREATE INDEX IF NOT EXISTS records_by_sync_state ON records (sync_state);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

const DEVICE_SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

type OpenUserDatabase = { userId: string; ready: Promise<SQLite.SQLiteDatabase> };

let userDatabase: OpenUserDatabase | null = null;
let deviceDatabase: Promise<SQLite.SQLiteDatabase> | null = null;

function userDatabaseName(userId: string): string {
  return `ms-companion-user-${userId.replace(/[^A-Za-z0-9-]/g, '_')}.db`;
}

async function migrate(db: SQLite.SQLiteDatabase, schema: string): Promise<void> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const version = row?.user_version ?? 0;
  if (version >= SCHEMA_VERSION) return;
  if (version === 0) {
    await db.execAsync(schema);
  }
  await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}

const inMemoryDatabases = new Set<string>();

async function openOrFallBack(name: string): Promise<SQLite.SQLiteDatabase> {
  try {
    return await SQLite.openDatabaseAsync(name);
  } catch (e) {
    if (Platform.OS !== 'web') throw e;
    console.warn(`Browser storage could not open ${name}; keeping it in memory for this visit`, e);
    inMemoryDatabases.add(name);
    return SQLite.openDatabaseAsync(':memory:', { useNewConnection: true });
  }
}

async function openAndMigrate(name: string, schema: string): Promise<SQLite.SQLiteDatabase> {
  const db = await openOrFallBack(name);
  await migrate(db, schema);
  return db;
}

async function closeQuietly(ready: Promise<SQLite.SQLiteDatabase>): Promise<void> {
  try {
    const db = await ready;
    await db.closeAsync();
  } catch (e) {
    console.warn('Could not close the local database', e);
  }
}

export function openUserDatabase(userId: string): void {
  if (userDatabase?.userId === userId) return;
  const previous = userDatabase;
  const ready = (async () => {
    if (previous) await closeQuietly(previous.ready);
    return openAndMigrate(userDatabaseName(userId), USER_SCHEMA);
  })();
  ready.catch((e) => console.warn('Could not open the local database', e));
  userDatabase = { userId, ready };
}

export async function closeUserDatabase(): Promise<void> {
  const open = userDatabase;
  userDatabase = null;
  if (open) await closeQuietly(open.ready);
}

export async function deleteUserDatabase(): Promise<void> {
  const open = userDatabase;
  userDatabase = null;
  if (!open) return;
  await closeQuietly(open.ready);
  const name = userDatabaseName(open.userId);
  if (inMemoryDatabases.delete(name)) return;
  await SQLite.deleteDatabaseAsync(name);
}

export function isUserDatabaseOpen(): boolean {
  return userDatabase !== null;
}

async function userDb(): Promise<SQLite.SQLiteDatabase> {
  if (!userDatabase) {
    throw new Error('No user is signed in, so there is no local health data to use.');
  }
  return userDatabase.ready;
}

function deviceDb(): Promise<SQLite.SQLiteDatabase> {
  if (!deviceDatabase) {
    deviceDatabase = openAndMigrate(DEVICE_DATABASE_NAME, DEVICE_SCHEMA).catch((e) => {
      deviceDatabase = null;
      throw e;
    });
  }
  return deviceDatabase;
}

export async function listRecords<T>(type: RecordType): Promise<T[]> {
  const db = await userDb();
  const rows = await db.getAllAsync<{ data: string }>(
    'SELECT data FROM records WHERE type = ? AND deleted_at IS NULL ORDER BY created_at, record_key',
    type,
  );
  return rows.map((row) => JSON.parse(row.data) as T);
}

export async function findRecord<T>(type: RecordType, key: string): Promise<T | null> {
  const db = await userDb();
  const row = await db.getFirstAsync<{ data: string }>(
    'SELECT data FROM records WHERE type = ? AND record_key = ? AND deleted_at IS NULL',
    type,
    key,
  );
  return row ? (JSON.parse(row.data) as T) : null;
}

export async function putRecord(
  type: RecordType,
  key: string,
  value: unknown,
  id: string = newId(),
): Promise<void> {
  const db = await userDb();
  const now = new Date().toISOString();
  await db.runAsync(
    `INSERT INTO records (type, record_key, id, data, created_at, updated_at, deleted_at, sync_state)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 'pending')
     ON CONFLICT (type, record_key) DO UPDATE SET
       data = excluded.data,
       updated_at = excluded.updated_at,
       deleted_at = NULL,
       sync_state = 'pending'`,
    type,
    key,
    id,
    JSON.stringify(value),
    now,
    now,
  );
  localChangeListener?.();
}

export async function removeRecord(type: RecordType, key: string): Promise<void> {
  const db = await userDb();
  const now = new Date().toISOString();
  await db.runAsync(
    `UPDATE records SET deleted_at = ?, updated_at = ?, sync_state = 'pending'
     WHERE type = ? AND record_key = ? AND deleted_at IS NULL`,
    now,
    now,
    type,
    key,
  );
  localChangeListener?.();
}

export async function listRecordsWithCreatedAt<T>(
  type: RecordType,
): Promise<{ value: T; createdAt: string }[]> {
  const db = await userDb();
  const rows = await db.getAllAsync<{ data: string; created_at: string }>(
    'SELECT data, created_at FROM records WHERE type = ? AND deleted_at IS NULL ORDER BY created_at, record_key',
    type,
  );
  return rows.map((row) => ({ value: JSON.parse(row.data) as T, createdAt: row.created_at }));
}

export async function listRecordsWithState<T>(
  type: RecordType,
): Promise<{ value: T; syncState: SyncState }[]> {
  const db = await userDb();
  const rows = await db.getAllAsync<{ data: string; sync_state: string }>(
    'SELECT data, sync_state FROM records WHERE type = ? AND deleted_at IS NULL ORDER BY created_at, record_key',
    type,
  );
  return rows.map((row) => ({
    value: JSON.parse(row.data) as T,
    syncState: row.sync_state as SyncState,
  }));
}

export async function listPendingRecords(): Promise<StoredRecord[]> {
  const db = await userDb();
  const rows = await db.getAllAsync<RecordRow>(
    `SELECT ${RECORD_COLUMNS} FROM records WHERE sync_state = 'pending' ORDER BY updated_at, record_key`,
  );
  return rows.map(toStored);
}

export async function setSyncState(
  record: Pick<StoredRecord, 'type' | 'key' | 'updatedAt'>,
  state: SyncState,
): Promise<void> {
  const db = await userDb();
  await db.runAsync(
    'UPDATE records SET sync_state = ? WHERE type = ? AND record_key = ? AND updated_at = ?',
    state,
    record.type,
    record.key,
    record.updatedAt,
  );
}

export async function countRecordsBySyncState(): Promise<Record<SyncState, number>> {
  const db = await userDb();
  const rows = await db.getAllAsync<{ sync_state: string; total: number }>(
    'SELECT sync_state, COUNT(*) AS total FROM records GROUP BY sync_state',
  );
  const counts: Record<SyncState, number> = { pending: 0, synced: 0, rejected: 0 };
  for (const row of rows) {
    if (row.sync_state in counts) counts[row.sync_state as SyncState] = row.total;
  }
  return counts;
}

export async function findStoredRecord(
  type: RecordType,
  key: string,
): Promise<StoredRecord | null> {
  const db = await userDb();
  const row = await db.getFirstAsync<RecordRow>(
    `SELECT ${RECORD_COLUMNS} FROM records WHERE type = ? AND record_key = ?`,
    type,
    key,
  );
  return row ? toStored(row) : null;
}

export async function applyServerRecords(records: ServerRecord[]): Promise<number> {
  if (records.length === 0) return 0;
  const db = await userDb();
  let applied = 0;
  await db.withTransactionAsync(async () => {
    for (const record of records) {
      const row = await db.getFirstAsync<RecordRow>(
        `SELECT ${RECORD_COLUMNS} FROM records WHERE type = ? AND record_key = ?`,
        record.type,
        record.key,
      );
      const local = row ? toStored(row) : null;
      if (!local && record.deletedAt) continue;
      if (local && !record.force && Date.parse(record.updatedAt) <= Date.parse(local.updatedAt)) {
        continue;
      }
      const data = record.build(local);
      if (data === null) continue;
      await db.runAsync(
        `INSERT INTO records (${RECORD_COLUMNS})
         VALUES (?, ?, ?, ?, ?, ?, ?, 'synced')
         ON CONFLICT (type, record_key) DO UPDATE SET
           id = excluded.id,
           data = excluded.data,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           sync_state = 'synced'`,
        record.type,
        record.key,
        record.id,
        JSON.stringify(data),
        record.createdAt,
        record.updatedAt,
        record.deletedAt,
      );
      applied += 1;
    }
  });
  return applied;
}

async function readValue<T>(db: SQLite.SQLiteDatabase, key: string): Promise<T | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
  return row ? (JSON.parse(row.value) as T) : null;
}

async function writeValue(db: SQLite.SQLiteDatabase, key: string, value: unknown): Promise<void> {
  await db.runAsync(
    'INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    key,
    JSON.stringify(value),
  );
}

export async function getUserValue<T>(key: string): Promise<T | null> {
  return readValue<T>(await userDb(), key);
}

export async function setUserValue(key: string, value: unknown): Promise<void> {
  await writeValue(await userDb(), key, value);
}

export async function getDeviceValue<T>(key: string): Promise<T | null> {
  return readValue<T>(await deviceDb(), key);
}

export async function setDeviceValue(key: string, value: unknown): Promise<void> {
  await writeValue(await deviceDb(), key, value);
}

export async function removeDeviceValue(key: string): Promise<void> {
  const db = await deviceDb();
  await db.runAsync('DELETE FROM kv WHERE key = ?', key);
}
