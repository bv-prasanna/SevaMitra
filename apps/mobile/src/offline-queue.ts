import * as SecureStore from 'expo-secure-store';
import { newBookingRequestId } from './booking-pending';
import {
  classifyOfflineQueueError,
  isQueueableOfflineMutation,
  isOfflineRoleAllowed,
  orderOfflineQueue,
  retryDelayMs,
  type OfflineMethod,
  type OfflineQueueStatus,
  type OfflineRole,
} from './offline-queue-policy';

export type OfflineMutation = {
  id: string;
  ownerUserId: string;
  role: OfflineRole;
  method: OfflineMethod;
  path: string;
  body: Record<string, string | number | boolean | null>;
  idempotencyKey: string;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  nextAttemptAt: number;
  status: OfflineQueueStatus;
  lastError?: string;
  dependsOn?: string;
};

export type OfflineSyncResult = {
  examined: number;
  sent: number;
  retried: number;
  conflicts: number;
  blocked: number;
  skipped: number;
};

const INDEX_KEY = 'sevamitra.offline-queue.index.v1';
const ENTRY_PREFIX = 'sevamitra.offline-queue.entry.v1.';
const MAX_ENTRIES = 30;
const MAX_ENTRY_BYTES = 1800;
const STALE_SYNC_MS = 60_000;
const STORE_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

let storageQueue: Promise<unknown> = Promise.resolve();
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const next = storageQueue.then(work, work);
  storageQueue = next.then(() => undefined, () => undefined);
  return next;
}

function entryKey(id: string): string {
  return ENTRY_PREFIX + id;
}

function utf8Length(value: string): number {
  return encodeURIComponent(value).replace(/%[A-F0-9]{2}/gi, 'U').length;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
}

function isEntry(value: unknown): value is OfflineMutation {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<OfflineMutation>;
  return isUuid(item.id) && typeof item.ownerUserId === 'string' && item.ownerUserId.length > 0 &&
    ['customer', 'provider', 'agent'].includes(item.role ?? '') &&
    (item.method === 'PATCH' || item.method === 'PUT') &&
    typeof item.path === 'string' && !!item.body && typeof item.body === 'object' && !Array.isArray(item.body) &&
    isUuid(item.idempotencyKey) && typeof item.createdAt === 'number' &&
    Number.isFinite(item.createdAt) && Number.isFinite(item.updatedAt) &&
    typeof item.attempts === 'number' && Number.isSafeInteger(item.attempts) && item.attempts >= 0 &&
    Number.isFinite(item.nextAttemptAt) &&
    (!item.dependsOn || isUuid(item.dependsOn)) &&
    ['PENDING', 'RETRY', 'SYNCING', 'CONFLICT', 'BLOCKED', 'ATTENTION'].includes(item.status ?? '');
}

async function readIndex(): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > MAX_ENTRIES || !parsed.every(isUuid)) {
      throw new Error('Invalid offline queue index');
    }
    return [...new Set(parsed)];
  } catch {
    await SecureStore.deleteItemAsync(INDEX_KEY);
    return [];
  }
}

async function writeIndex(ids: string[]): Promise<void> {
  await SecureStore.setItemAsync(INDEX_KEY, JSON.stringify(ids), STORE_OPTIONS);
}

async function readEntry(id: string): Promise<OfflineMutation | null> {
  const raw = await SecureStore.getItemAsync(entryKey(id));
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isEntry(value) || value.id !== id) throw new Error('Invalid offline queue entry');
    return value;
  } catch {
    await SecureStore.deleteItemAsync(entryKey(id));
    return null;
  }
}

async function readAllUnsafe(): Promise<OfflineMutation[]> {
  const ids = await readIndex();
  const result: OfflineMutation[] = [];
  const validIds: string[] = [];
  for (const id of ids) {
    const entry = await readEntry(id);
    if (!entry) continue;
    if (entry.status === 'SYNCING' && Date.now() - entry.updatedAt > STALE_SYNC_MS) {
      entry.status = 'RETRY';
      entry.nextAttemptAt = Date.now();
      entry.lastError = 'Previous sync was interrupted. Safe retry is ready.';
      await SecureStore.setItemAsync(entryKey(id), JSON.stringify(entry), STORE_OPTIONS);
    }
    validIds.push(id);
    result.push(entry);
  }
  if (validIds.length !== ids.length) await writeIndex(validIds);
  return result;
}

async function saveEntryUnsafe(entry: OfflineMutation): Promise<void> {
  const raw = JSON.stringify(entry);
  if (utf8Length(raw) > MAX_ENTRY_BYTES) {
    throw new Error('This offline change is too large to store securely. Connect and try again.');
  }
  await SecureStore.setItemAsync(entryKey(entry.id), raw, STORE_OPTIONS);
}

async function removeUnsafe(id: string): Promise<void> {
  const ids = await readIndex();
  await SecureStore.deleteItemAsync(entryKey(id));
  await writeIndex(ids.filter((value) => value !== id));
}

export async function enqueueOfflineMutation(input: {
  ownerUserId: string;
  role: OfflineRole;
  method: string;
  path: string;
  body: unknown;
  dependsOn?: string;
}): Promise<OfflineMutation> {
  if (!input.ownerUserId) throw new Error('Authenticated user is required to save an offline change.');
  if (!isQueueableOfflineMutation(input.method, input.path, input.body) || !isOfflineRoleAllowed(input.role, input.path)) {
    throw new Error('This action cannot be queued safely. Connect to the internet and try again.');
  }
  return serialized(async () => {
    const existing = await readAllUnsafe();
    if (input.dependsOn) {
      const dependency = await readEntry(input.dependsOn);
      if (!dependency || dependency.ownerUserId !== input.ownerUserId || dependency.role !== input.role) {
        throw new Error('Offline dependency must belong to the same account and workspace.');
      }
    }
    if (existing.length >= MAX_ENTRIES) {
      throw new Error('Your secure offline queue is full. Sync or discard pending changes first.');
    }
    const now = Date.now();
    const id = newBookingRequestId();
    const safeBody = input.body as Record<string, string | number | boolean | null>;
    const entry: OfflineMutation = {
      id,
      ownerUserId: input.ownerUserId,
      role: input.role,
      method: input.method as OfflineMethod,
      path: input.path,
      body: safeBody,
      idempotencyKey: id,
      createdAt: now,
      updatedAt: now,
      attempts: 0,
      nextAttemptAt: now,
      status: 'PENDING',
      ...(input.dependsOn ? { dependsOn: input.dependsOn } : {}),
    };
    await saveEntryUnsafe(entry);
    try {
      await writeIndex([...await readIndex(), id]);
    } catch (error) {
      await SecureStore.deleteItemAsync(entryKey(id));
      throw error;
    }
    return entry;
  });
}

export async function listOfflineMutations(ownerUserId: string, role: OfflineRole): Promise<OfflineMutation[]> {
  return serialized(async () =>
    orderOfflineQueue((await readAllUnsafe()).filter((entry) =>
      entry.ownerUserId === ownerUserId && entry.role === role,
    )),
  );
}

export async function removeOfflineMutation(id: string, ownerUserId: string, role: OfflineRole): Promise<void> {
  await serialized(async () => {
    const entry = await readEntry(id);
    if (entry && entry.ownerUserId === ownerUserId && entry.role === role) {
      const all = await readAllUnsafe();
      for (const dependent of all.filter((item) => item.dependsOn === id)) {
        dependent.status = 'CONFLICT';
        dependent.nextAttemptAt = 0;
        dependent.updatedAt = Date.now();
        dependent.lastError = 'A prerequisite offline change was discarded. Review this change before retrying.';
        await saveEntryUnsafe(dependent);
      }
      await removeUnsafe(id);
    }
  });
}

export async function retryOfflineMutation(id: string, ownerUserId: string, role: OfflineRole): Promise<void> {
  await serialized(async () => {
    const entry = await readEntry(id);
    if (!entry || entry.ownerUserId !== ownerUserId || entry.role !== role || entry.status === 'SYNCING') return;
    entry.status = 'PENDING';
    entry.nextAttemptAt = 0;
    entry.updatedAt = Date.now();
    delete entry.lastError;
    await saveEntryUnsafe(entry);
  });
}

export async function clearOfflineQueueForOtherUsers(ownerUserId: string): Promise<void> {
  await serialized(async () => {
    const entries = await readAllUnsafe();
    const keep = entries.filter((entry) => entry.ownerUserId === ownerUserId);
    const keepIds = new Set(keep.map((entry) => entry.id));
    for (const entry of entries) {
      if (!keepIds.has(entry.id)) await SecureStore.deleteItemAsync(entryKey(entry.id));
    }
    await writeIndex(keep.map((entry) => entry.id));
  });
}

export async function clearOfflineQueue(): Promise<void> {
  await serialized(async () => {
    const ids = await readIndex();
    for (const id of ids) await SecureStore.deleteItemAsync(entryKey(id));
    await SecureStore.deleteItemAsync(INDEX_KEY);
  });
}

export async function syncOfflineQueue(
  ownerUserId: string,
  role: OfflineRole,
  send: (entry: OfflineMutation) => Promise<unknown>,
  now = Date.now(),
): Promise<OfflineSyncResult> {
  const entries = await listOfflineMutations(ownerUserId, role);
  const allIds = new Set((await serialized(readIndex)).filter(Boolean));
  const result: OfflineSyncResult = {
    examined: entries.length, sent: 0, retried: 0, conflicts: 0, blocked: 0, skipped: 0,
  };
  for (const entry of entries) {
    if (!['PENDING', 'RETRY'].includes(entry.status) || entry.nextAttemptAt > now) {
      result.skipped++;
      continue;
    }
    if (entry.dependsOn && allIds.has(entry.dependsOn)) {
      result.skipped++;
      continue;
    }
    const attempt = entry.attempts + 1;
    await serialized(async () => {
      const current = await readEntry(entry.id);
      if (!current || current.ownerUserId !== ownerUserId || current.role !== role) return;
      current.status = 'SYNCING';
      current.attempts = attempt;
      current.updatedAt = Date.now();
      await saveEntryUnsafe(current);
    });
    try {
      await send(entry);
      await serialized(() => removeUnsafe(entry.id));
      allIds.delete(entry.id);
      result.sent++;
    } catch (error) {
      const status = classifyOfflineQueueError(error);
      const current = await serialized(() => readEntry(entry.id));
      if (!current) {
        result.skipped++;
        continue;
      }
      current.status = status;
      current.updatedAt = Date.now();
      current.nextAttemptAt = status === 'RETRY'
        ? Date.now() + retryDelayMs(attempt)
        : 0;
      const message = error instanceof Error ? error.message : 'Unable to synchronize this change.';
      current.lastError = message.slice(0, 160);
      await serialized(() => saveEntryUnsafe(current));
      if (status === 'RETRY') result.retried++;
      else if (status === 'CONFLICT') result.conflicts++;
      else if (status === 'BLOCKED') result.blocked++;
      else result.skipped++;
      if (status === 'RETRY') break; // preserve FIFO; don't overtake a transient failure
    }
  }
  return result;
}
