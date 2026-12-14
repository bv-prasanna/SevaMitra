# Refund Module — Implementation Notes

## 1. Current safety boundary

Refund eligibility is derived from terminal booking status and configured refund-policy precedence. The aggregate still permits one policy-calculated refund per booking, but each refund is now split into per-captured-online-payment ledger rows. Each row records its own amount, gateway reference, attempt number, idempotency key and outcome. Cash collections are not sent to Razorpay; a cash-return portion requires a separately evidenced manual finance workflow.

The stub gateway is development/test only. The Razorpay adapter is selected only by explicit `REFUND_PROVIDER=razorpay`; otherwise staging/production remains disabled. The adapter must not be enabled until sandbox E2E and finance sign-off.

## 2. Idempotent claim

Before calling the gateway, the service calculates the policy amount and derives a deterministic SHA-256 key from booking id, reason, policy id, amount and currency. A booking-scoped PostgreSQL advisory transaction lock serializes claims.

- PENDING, REFUNDED and UNKNOWN records cannot be submitted again. A PENDING row older than five minutes is moved to UNKNOWN on the next process request without another gateway call.
- FAILED can be retried only after every leg is definitively FAILED; each retry creates a new immutable attempt row and a distinct deterministic gateway idempotency key.
- A timeout or unclassified exception becomes UNKNOWN. It is never automatically retried because the provider may have processed the refund even when the client did not receive a response.

The API never returns the idempotency key or internal resolver identity. Customer endpoints redact manual-resolution notes.

## 3. Manual resolution

`POST /api/v1/refund/:id/resolve` requires `refund.manage`, accepts REFUNDED/FAILED plus an evidence note, and only operates on UNKNOWN. The update and audit-log row are committed in one transaction.

## 4. Remaining production work

- Signed refund webhook/status reconciliation and a finance operations view comparing SevaMitra ledger entries with Razorpay records.
- Two-person approval for refund initiation and manual resolution.
- Cash-return evidence workflow and refund-limit validation against any prior gateway refunds.
- Sandbox E2E for partial and split refunds, duplicate submissions, callback order, timeout recovery and failed refunds; finance approval.

The Razorpay adapter is opt-in and no live refund is enabled by default.
