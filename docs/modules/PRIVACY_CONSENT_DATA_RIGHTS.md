# Privacy, consent and data-subject request lifecycle

## Consent evidence

- Consent is captured per authenticated user, purpose and published policy version.
- Each event records grant or withdrawal, source, server timestamp and a client-generated UUID idempotency key. Replays of the same key return the original event; reusing it with different values is rejected.
- Consent purposes are separate: marketing, service communications, location and analytics. A grant for one purpose must not be inferred from another.
- Consent history is append-only at the application API; no update/delete endpoint is exposed. The service should consult the latest event for a purpose before optional processing.

## Data subject requests

- Users can submit ACCESS or ERASURE requests and view only their own request history.
- A dedicated PRIVACY_OFFICER role receives the review permission. The requester cannot approve/reject/complete their own request.
- Review uses conditional status updates to prevent two operators from deciding the same request concurrently. Completion requires a separate evidence note and an approved request.
- An APPROVED erasure request is **not automatically destructive**. A privacy officer must assess statutory accounting, tax, payment, fraud, dispute and safety retention duties; then execute a documented anonymization/deletion plan and attach evidence before marking COMPLETED.
- Existing customer/provider soft-delete flows remain in place. This module does not erase immutable financial/audit records or claim a request is completed merely because it was approved.

## Retention controls and launch gate

- No blanket retention period is invented in code. Legal/business owners must approve a purpose-by-purpose schedule (records, retention duration, legal basis, hold conditions, disposal method) before automated purge jobs are enabled.
- Production rollout requires legal review of the privacy notice, purpose descriptions, policy versions, retention schedule and erasure exception handling.
- Consent is not a substitute for a lawful basis where consent is not the appropriate basis. Do not collect precise location or analytics for optional purposes after the relevant latest consent has been withdrawn.
