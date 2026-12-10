import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isQueueableOfflineMutation,
  retryDelayMs,
  classifyOfflineQueueError,
  orderOfflineQueue,
} from '../src/offline-queue-policy.ts';

const id = 'b2d3b2a0-3c4a-4d8f-8a11-4d1b6a8f9e20';

test('allows only repeatable role profile and configuration updates', () => {
  assert.equal(isQueueableOfflineMutation('PATCH', '/customers/me', { fullName: 'Asha' }), true);
  assert.equal(isQueueableOfflineMutation('PATCH', '/agents/me', { geographyNote: 'Haveri' }), true);
  assert.equal(isQueueableOfflineMutation('PATCH', '/provider-offerings/me/' + id, { isActive: false }), true);
  assert.equal(isQueueableOfflineMutation('PUT', '/serviceability/coverage/me', { primaryTownVillageId: id, radiusKm: 10 }), true);
});

test('rejects creation, booking, cancellation, payment, document and unknown operations', () => {
  for (const [method, path, body] of [
    ['POST', '/agents/me', { fullName: 'Asha' }],
    ['POST', '/bookings/me', { clientRequestId: id }],
    ['POST', '/payments/intents', { amount: 10 }],
    ['PATCH', '/bookings/me/' + id + '/cancel', { reason: 'Changed mind' }],
    ['PATCH', '/provider-offerings/me/' + id, { paymentToken: 'never-store' }],
    ['PATCH', '/provider-onboarding/applications/me/documents', { fileUrl: 'r2://private' }],
    ['PATCH', '/unknown/me', { name: 'Asha' }],
  ]) assert.equal(isQueueableOfflineMutation(method, path, body), false);
});

test('rejects nested, oversized, empty and non-finite payloads', () => {
  assert.equal(isQueueableOfflineMutation('PATCH', '/customers/me', {}), false);
  assert.equal(isQueueableOfflineMutation('PATCH', '/customers/me', { fullName: { first: 'A' } }), false);
  assert.equal(isQueueableOfflineMutation('PATCH', '/customers/me', { fullName: 'x'.repeat(1001) }), false);
  assert.equal(isQueueableOfflineMutation('PATCH', '/serviceability/coverage/me', { radiusKm: Number.NaN }), false);
});

test('uses bounded exponential retry backoff', () => {
  assert.equal(retryDelayMs(1), 5000);
  assert.equal(retryDelayMs(2), 10000);
  assert.equal(retryDelayMs(10), 60 * 60 * 1000);
  assert.equal(retryDelayMs(99), 60 * 60 * 1000);
});

test('distinguishes retryable, conflict and authorization outcomes', () => {
  assert.equal(classifyOfflineQueueError({ status: 0 }), 'RETRY');
  assert.equal(classifyOfflineQueueError({ status: 503 }), 'RETRY');
  assert.equal(classifyOfflineQueueError({ status: 409 }), 'CONFLICT');
  assert.equal(classifyOfflineQueueError({ status: 422 }), 'CONFLICT');
  assert.equal(classifyOfflineQueueError({ status: 401 }), 'BLOCKED');
  assert.equal(classifyOfflineQueueError({ status: 403 }), 'BLOCKED');
  assert.equal(classifyOfflineQueueError({ status: 400 }), 'ATTENTION');
});

test('preserves FIFO ordering for dependent updates', () => {
  const items = [{ id: 'b', createdAt: 2 }, { id: 'a', createdAt: 1 }, { id: 'c', createdAt: 2 }];
  assert.deepEqual(orderOfflineQueue(items).map((item) => item.id), ['a', 'b', 'c']);
});

test('offline changes are bound to their matching workspace role', async () => {
 const {isOfflineRoleAllowed}=await import('../src/offline-queue-policy.ts');
 assert.equal(isOfflineRoleAllowed('customer','/customers/me'),'true'==='true');
 assert.equal(isOfflineRoleAllowed('agent','/agents/me'),true);
 assert.equal(isOfflineRoleAllowed('provider','/provider-offerings/me/'+id),true);
 assert.equal(isOfflineRoleAllowed('customer','/agents/me'),false);
 assert.equal(isOfflineRoleAllowed('agent','/customers/me'),false);
 assert.equal(isOfflineRoleAllowed('provider','/serviceability/coverage/me'),true);
});
