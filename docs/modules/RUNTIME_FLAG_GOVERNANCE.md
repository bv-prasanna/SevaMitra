# Runtime flag governance

## Two-person control

- An operator with `runtime-flags.manage` submits a proposed flag value, reason and optional expiry.
- Submission creates a `PENDING` immutable proposal and does not alter the effective flag.
- A second operator with the same permission must approve or reject it. The requester cannot review their own request.
- Approval claims the pending request and applies the flag in one database transaction. A concurrent reviewer cannot apply the same proposal twice.
- Rejection requires a reason. Every request remains in `ops.runtime_flag_changes` with requester, reviewer, decision and timestamps.
- Rollback is a new proposal restoring the prior value; the previous proposal and applied record remain available for audit.

## Expiry semantics

An approved override can have an ISO-8601 expiry. Discovery and booking enforcement ignore expired overrides. The application then falls back to its established default behavior: absent service/geography flags remain available unless pilot mode requires an explicit geography allow-list. Operators should use bounded expiry for temporary maintenance and pilot controls.

## API

- `GET /api/v1/runtime-flags` — effective and expired stored flags.
- `GET /api/v1/runtime-flags/requests?status=PENDING` — recent change proposals.
- `PUT /api/v1/runtime-flags/:key` — submit a proposal; does not directly change a flag.
- `POST /api/v1/runtime-flags/requests/:id/approve` — second-person approval.
- `POST /api/v1/runtime-flags/requests/:id/reject` — second-person rejection with reason.

All routes require JWT and the dedicated runtime flag permissions. Role assignment remains governed by the existing IAM administration process.

## Operational safeguards

- Existing active bookings and payment records are not cancelled by a flag change.
- Live money movement remains disabled until payment/refund/payout release gates are signed.
- Database migration must be backed up and applied through the isolated migration job.
- CI tests validate self-approval denial, atomic application, concurrent approval conflict, expiry validation and expiry-aware discovery/booking enforcement.
- This feature does not itself establish legal, finance or production approval.
