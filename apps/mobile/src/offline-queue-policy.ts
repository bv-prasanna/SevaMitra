export type OfflineRole = 'customer' | 'provider' | 'agent';
export type OfflineMethod = 'PATCH' | 'PUT';
export type OfflineQueueStatus = 'PENDING' | 'RETRY' | 'SYNCING' | 'CONFLICT' | 'BLOCKED' | 'ATTENTION';

const SAFE_FIELDS: Record<string, ReadonlySet<string>> = {
  '/customers/me': new Set(['fullName', 'preferredLanguage', 'notificationOptIn']),
  '/agents/me': new Set(['fullName', 'geographyNote', 'preferredLanguage', 'notificationOptIn']),
  '/providers/me': new Set(['fullName', 'businessName', 'bio', 'experienceYears', 'preferredLanguage', 'notificationOptIn']),
  '/serviceability/coverage/me': new Set(['primaryTownVillageId', 'radiusKm']),
};
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';

function fieldsFor(method: OfflineMethod, path: string): ReadonlySet<string> | null {
  if (method !== 'PATCH' && method !== 'PUT') return null;
  const normalized = path.split('?')[0] ?? '';
  if (SAFE_FIELDS[normalized]) return SAFE_FIELDS[normalized];
  if (new RegExp('^/provider-offerings/me/' + UUID + '$', 'i').test(normalized)) {
    return new Set(['isActive', 'pricingModel', 'amount', 'visitFee', 'travelFeeNote', 'currency', 'notes']);
  }
  if (new RegExp('^/availability/working-hours/me/' + UUID + '$', 'i').test(normalized)) {
    return new Set(['isActive', 'startTime', 'endTime']);
  }
  return null;
}

/**
 * Only repeatable, non-financial profile/configuration updates are eligible.
 * Creation, cancellation, state transitions, documents and money movement
 * always require a live user action and are never replayed from this queue.
 */
export function isQueueableOfflineMutation(
  method: string,
  path: string,
  body: unknown,
): body is Record<string, string | number | boolean | null> {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return false;
  const fields = fieldsFor(method as OfflineMethod, path);
  if (!fields || !body || typeof body !== 'object' || Array.isArray(body)) return false;
  const entries = Object.entries(body as Record<string, unknown>);
  if (entries.length === 0 || entries.some(([key, value]) =>
    !fields.has(key) ||
    !['string', 'number', 'boolean'].includes(typeof value) ||
    (typeof value === 'number' && !Number.isFinite(value)) ||
    (typeof value === 'string' && value.length > 1000)
  )) return false;
  return true;
}

export function retryDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.min(10, Math.floor(attempt)));
  return Math.min(60 * 60 * 1000, 5_000 * 2 ** (safeAttempt - 1));
}

export function classifyOfflineQueueError(error: unknown): OfflineQueueStatus {
  const value = error as { status?: unknown; code?: unknown } | null;
  const status = typeof value?.status === 'number' ? value.status : null;
  if (status === 401 || status === 403) return 'BLOCKED';
  if (status === 404 || status === 409 || status === 410 || status === 422) return 'CONFLICT';
  if (status === 0 || status === 408 || status === 425 || status === 429 || (status !== null && status >= 500)) return 'RETRY';
  if (value?.code === 'NETWORK_UNAVAILABLE') return 'RETRY';
  return 'ATTENTION';
}

export function orderOfflineQueue<T extends { createdAt: number; id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function isOfflineRoleAllowed(role: OfflineRole, path: string): boolean {
  const normalized = path.split('?')[0] ?? '';
  if (normalized === '/customers/me') return role === 'customer';
  if (normalized === '/agents/me') return role === 'agent';
  if (
    normalized === '/providers/me' ||
    normalized === '/serviceability/coverage/me' ||
    normalized.startsWith('/provider-offerings/me/') ||
    normalized.startsWith('/availability/working-hours/me/')
  ) return role === 'provider';
  return false;
}
