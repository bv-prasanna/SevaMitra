# Launch hardening — implementation evidence and remaining work

Updated: 2026-12-11. Payment recovery PR #41 and refund/payout hardening PR #42 are merged. Draft PRs #43 (incident SLA/provider compliance) and #44 (secure role-scoped mobile queue) have passing CI; staging and device acceptance remain outstanding. This document is a risk register, **not** release approval.

## Verified implementation changes in this branch

| Requirement | Actual code change | Still required before production |
|---|---|---|
| Runtime flag governance | This feature branch adds pending proposals, second-person approval/rejection, reviewer/requester separation, durable proposal and review history, optional expiry and expiry-aware discovery/booking enforcement | Review and merge PR; test rollback-as-new-proposal and role grants in staging |
| Duplicate booking requests | Optional `clientRequestId` (UUID), DB uniqueness per customer, serialized provider/day slot reservation, serializable retry, payload consistency checks | Mandatory client-key enforcement at public API boundary and Android/iOS race tests |
| Payment recovery | Signed Razorpay webhook inbox, event dedupe, atomic capture transition, bounded retries and signed reconciliation | Real sandbox receipts, provision scheduler/secrets, multiple-capture review, finance sign-off |
| Refund/payout state safety | Booking/provider scoped locks, deterministic keys, UNKNOWN outcomes, commission claim protection and audited manual resolution | Real gateway adapters/status lookup/webhooks, partial-refund allocation ledger, two-person finance controls and sandbox E2E |
| Reliable notifications | DB-first delivery rows, leases, retries and dead-letter state | Transactional business-event producers, provision scheduler, delivery provider acceptance and alerting |
| Incident SLA and compliance | Draft PR #43 contains approved-policy SLA scheduling and provider document lifecycle | CI review, staging weekend/holiday tests, provider account isolation and operations approval |
| Mobile offline | Draft PR #44 contains encrypted, role/user-bound allowlisted mutation queue | Real Android/iOS airplane-mode, restart, account-switch, stale-write and slow-network tests |

**Architecture reality check:** SevaMitra remains a NestJS/Prisma PostgreSQL modular monolith with Next.js web and Expo mobile. Do not claim production deployment, exactly-once external notifications, real-money processing, full offline-first behavior or legal approval without separate evidence.

## Remaining P0/P1 gates

| Priority | Workstream | Acceptance criteria |
|---|---|---|
| P0 | Razorpay | Sandbox E2E for order, signature, webhook replay/out-of-order, reconciliation and multiple captures; provision worker/secrets; finance sign-off |
| P0 | Refunds/payouts | Real adapters, provider status lookup, refund webhooks, partial refund allocation, two-person finance review and sandbox E2E |
| P0 | Offline mobile | Android/iOS role journeys, encrypted persistence, account/role isolation, safe retry and conflict resolution |
| P0 | Incident/compliance | SLA holiday/weekend boundaries, escalation, expiry reminders, renewals and reviewer isolation accepted by operations |
| P0 | Privacy | Approved retention/deletion schedule, location consent, evidence minimization, user rights workflow and counsel sign-off |
| P0 | Fraud | Duplicate/collusion signals, risk holds, human review, appeals, household-safe false-positive policy and alert metrics |
| P0 | Notifications | Booking/payment outbox writes in the same transaction, idempotent dispatcher, dead-letter alerting and real provider delivery tests |
| P1 | Runtime flags | Two-person approval, immutable request history, expiry and rollback-as-new-change implemented in this branch |
| P1 | Analytics | Role-scoped operational, financial and provider metrics with export/access audit |
| P1 | Accessibility | Kannada/English completeness, keyboard/screen-reader, responsive and low-connectivity review |
| P1 | UAT | Role-by-role web/mobile regression on the exact deployed SHA and APK |

## Release restriction

Keep `PILOT_DISABLE_COLLECTIONS=true` until real Razorpay sandbox evidence, refund/payout controls, finance approval and operational monitoring are complete. A passing CI run is not UAT or release sign-off.
