# SevaMitra BRD 4.4.2 → Development Traceability
Commit target: develop, 2026-12-11 (payment recovery PR #41 and refund/payout hardening PR #42 merged; incident SLA/provider document compliance PR #43 is draft pending CI and staging UAT). Labels: Implemented, Partial, Pending, External provisioning.

| Requirement | Current action | Status / acceptance evidence |
|---|---|---|
| Provider company/group/staff | New organization entities + guarded admin APIs | Partial: staff activation, KYC, UX still pending |
| State/group/company commission | Scope schema and resolver precedence | Partial: policy authoring UX + migration acceptance pending |
| Effective dated finance rules | Date/version fields and commission as-of resolver, immutable calculation snapshot | Partial: version issuance/immutability across refund/settlement pending |
| GST/TDS/TCS | Manual tax assessment and ledger with finance permissions | Partial: adviser classification, invoicing, settlement withholding pending |
| Ranked matching | Filtered candidate ranking and availability | Partial: reliability/reviews unavailable |
| Round robin | Atomic persisted cursor | Implemented for eligible-offering ordering, no auto-assignment |
| Broadcast matching | Returns eligible shortlist | Partial: invitation/timeout/accept workflow pending |
| Five notification channels | Live providers for SMS, WhatsApp template, email, Expo push and in-app; DB retry leasing and signed five-minute Cloudflare Cron Worker; incident and provider-document alerts enqueue transactionally | Partial: worker not provisioned, approved templates/token registration, booking/payment business-event producers and dead-letter alerting still pending |
| Runtime flags and operational console | Server-side booking/discovery controls with dedicated `runtime-flags.view` and `runtime-flags.manage` permissions | Partial: two-person approval, immutable change history, automatic expiry/rollback, staged rollout and approval audit still pending |
| OTP | Secure RNG + MSG91 Flow provider, no console OTP in production | External provisioning: MSG91 authkey, DLT flow approval |
| Provider documents | R2 private upload, reviewer-only read, expiry dates, provider-wide/category scope, renewal links, immutable review/expiry audit, category-level holds, provider UI/admin queue and 30/7-day outbox reminders (PR #43) | Partial: malware scanning, provider appeal workflow, approved document/category matrix, retention schedule, staging UAT and business sign-off pending |
| Tax safety | Finance user review, immutable ledger entries | Partial: statutory applicability and audit reconciliation |
| Payment gateway recovery | Signed Razorpay raw-body webhook, provider/event idempotency, atomic capture transition, bounded retry/dead-letter inbox and signed scheduled order reconciliation | Partial: deploy/provision Worker, real sandbox E2E, multiple-capture review, refund/payout ledger and finance sign-off pending |
| Refund/payout idempotency | Booking/provider scoped transaction locks, deterministic idempotency keys, UNKNOWN outcome state, commission claim protection and audited manual resolution | Partial: real refund/payout adapters, provider status lookup/webhooks, partial-refund ledger/payment allocation, dual-control review, sandbox E2E and finance sign-off pending |
| Incident SLA | Draft PR #43 adds approved-policy-only business-calendar deadlines, holidays, scheduled L1/L2/L3 escalation, audit and notification outbox | Partial: CI, operations approval of policy values, weekend/holiday UAT and on-call readiness pending |
| Privacy, consent and retention | User identity and role controls exist; no complete consent ledger or approved retention workflow | Pending: purpose/versioned consent, access/correction/erasure request workflow, retention data-class inventory and legal-approved policy/holds |
| Fraud and incentive integrity | Basic unique identities and booking/agent attribution controls | Partial: supervised risk-signal queue, hashed device/payment/address signals, agent self-referral and collusion review, appeals and incentive holds pending |
| Build coverage | Added unit tests and Prisma migration validation to consolidated CI | Partial: end-to-end/integration coverage and target thresholds pending |
| Mobile & web | Existing role routes and provider compliance upload/review screens | Partial: encrypted offline queues for provider/agent/customer actions, conflict-safe sync, comprehensive role journeys and device testing pending |

**Important:** PR #43 remains a draft until CI is green. A green CI build is not authorization for public deployment. Explicit UAT, business policy approval and regulatory/legal sign-off are required.
