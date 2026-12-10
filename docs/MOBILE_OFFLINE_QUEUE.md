# Mobile offline mutation queue

**Status:** Implemented in the feature branch; device/UAT validation remains pending.

## Scope

The Expo mobile app stores a small, encrypted queue of repeatable profile and service-configuration updates when the API is temporarily unreachable. It is not a general offline database or an automatic payment/booking replay engine.

Supported operations are intentionally allowlisted:

| Workspace | Queueable operations |
|---|---|
| Customer | Update the current customer profile |
| Agent | Update the current agent profile |
| Provider | Update provider profile, an existing offering, working-hour record, or existing service coverage |

Only PATCH/PUT operations with explicitly allowed primitive fields are accepted. New records, booking creation, booking cancellation, provider booking decisions, document uploads, OTP/authentication, payments, refunds, payouts, wallet and bank operations are excluded.

Customer booking creation continues to use its separate secure, account-bound retry draft and requires an explicit user retry with the original `clientRequestId`. A booking is never silently submitted in the background.

## Storage and identity boundaries

- Each queue entry is stored separately with Expo SecureStore; the iOS item is device-only and the Android implementation uses platform Keystore-backed encryption.
- The queue index and each entry are stored in SecureStore, not AsyncStorage or plaintext files.
- Maximum queue size is 30 entries; individual serialized entries are capped below the platform SecureStore item limit.
- Entries are bound to the authenticated user ID and workspace role.
- Logging into another account deletes queue entries owned by other users. Signing out clears the queue. Switching workspace roles does not expose another role's entries.
- Access tokens, refresh tokens, OTPs, uploaded files, identity-document URLs, gateway credentials and payment payloads are never queueable.
- The server's JWT and IAM authorization remain authoritative during sync. A revoked role is marked BLOCKED instead of being replayed under another identity.

## Synchronization contract

- FIFO ordering by creation time; dependent entries wait while their prerequisite remains queued.
- A stable UUID is retained per queued mutation and sent as an `Idempotency-Key` header for request correlation. These endpoints are selected because their PATCH/PUT semantics are repeatable; this header is not represented as server-side exactly-once processing.
- Network, timeout, rate-limit and server errors use bounded exponential retry (5 seconds up to one hour).
- HTTP 409/404/410/422 becomes CONFLICT; HTTP 401/403 becomes BLOCKED; other non-retryable client errors become ATTENTION.
- Conflicts and blocked items require user review and an explicit retry or discard action. A stale SYNCING record left by an app kill becomes retryable after one minute.
- The queue syncs when the relevant workspace opens, when the app returns to foreground, or when the user taps Sync now. It does not require a background task or a continuously running service.

## Current limitations / release gates

1. This slice covers outbound profile/service-setting mutations only. It does not provide offline reads, a full provider/agent job workflow, background geolocation, or a cross-device queue.
2. New POST-based records such as agent/provider profile creation, new offerings, new working-hour rows and first-time coverage setup remain online-only because a timeout could create duplicates without server-side idempotency.
3. Booking retries remain a separate explicit customer action; no payment or cancellation is ever queued.
4. Android and iOS airplane-mode, app-kill/restart, network-flap, account-switch, role-switch, revoked-permission and slow-network UAT is required before claiming offline-first acceptance.
5. The customer/provider/agent journeys need real-device validation. Typecheck and unit tests alone do not establish device-level encryption or operating-system lifecycle behavior.

## Automated checks

- `apps/mobile/test/offline-queue-policy.test.mjs`: allowlist, role isolation, payload validation, retry/backoff classification and FIFO ordering.
- `apps/mobile/test/booking-pending.test.mjs`: stable retry UUID, draft validation, account isolation and confirmed-total validation.
- Workspace typecheck is part of consolidated CI.
