import { useSyncExternalStore } from 'react';

import { getSyncStatus, subscribeToSync, type SyncStatus } from '@/utils/sync';

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeToSync, getSyncStatus);
}
