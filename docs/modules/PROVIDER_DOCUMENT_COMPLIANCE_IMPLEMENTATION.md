# Provider document compliance lifecycle

## Scope

Provider onboarding evidence can carry an optional expiry date and optional service-category scope. Date-only values are interpreted through 23:59:59.999 Asia/Kolkata; full ISO timestamps retain their explicit instant. A document without a category applies provider-wide. Category-scoped documents affect only offerings whose service belongs to that category.

## Provider workflow

1. Provider uploads a PDF/JPEG/PNG through the private R2 upload endpoint. The upload may include `expiresAt`, `categoryId`, and `replacesDocumentId`.
2. The API persists a private storage key, not a public URL. External document URL submission remains disabled.
3. New documents enter `PENDING`. An authorized onboarding reviewer uses `GET /api/v1/provider-onboarding/applications/compliance-documents` and `POST /api/v1/provider-onboarding/applications/compliance-documents/:documentId/review`.
4. An approved renewal can replace only a document from the same application, document type and service category. The predecessor becomes `REPLACED`.
5. Rejected and expired documents create a compliance hold. Every review, replacement and automated expiry writes an immutable document activity row; provider-facing in-app notices are inserted into the notification outbox with unique delivery keys. The hold deactivates only currently active offerings in the document's category, or all offerings for provider-wide documents.

## Expiry scheduler

The Cloudflare notification worker invokes `POST /api/v1/internal/provider-documents/process-expired` every five minutes. The request uses the existing `NOTIFICATION_CRON_SECRET` with a dedicated HMAC message prefix and a 90-second timestamp window. The database compare-and-set on document status makes repeated scheduler invocations safe. The same job sends one in-app reminder in the 30-day window and one in the 7-day window before expiry, using India-local calendar days, an atomic sent marker, an audit activity and a unique notification outbox key.

The worker processes at most 100 due documents per invocation and up to 100 candidates per reminder window. If more are due, subsequent invocations continue processing. Monitor worker failures and pending expired documents; the API response reports expiry, reminder, suspended-offering and skipped counts.

## Reactivation safeguards

- A provider cannot reactivate a compliance-suspended offering directly.
- A compliance-suspended offering cannot be moved to another service category to evade the hold.
- A renewal restores only offerings that were active immediately before the compliance hold.
- An offering remains suspended while any expired or rejected provider-wide document or matching category document remains.
- Offerings that were independently inactive before the hold are not activated by renewal.
- Creating a new offering is blocked while an expired or rejected provider-wide or matching category document exists.

## API and data notes

- `OnboardingDocumentStatus`: `PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`, `REPLACED`.
- `categoryId = null` means provider-wide compliance scope.
- `expiresAt = null` means no automated expiry is scheduled; reviewers must still assess validity.
- Review decisions and lifecycle status are persisted on the document. Existing onboarding application approval remains a separate provider identity/workflow decision.
- The upload pipeline validates file type, file signatures, size and private R2 storage. This feature does not make uploaded evidence publicly accessible.

## Operational configuration and launch checks

- Configure `NOTIFICATION_CRON_SECRET` with at least 32 characters in the API and Cloudflare Worker environments.
- Configure `SEVAMITRA_API_ORIGIN` as the HTTPS API origin in the Worker.
- Deploy the migration before deploying the API code.
- Verify the scheduled worker is active and observe its logs after deployment.
- Test one provider-wide expiry and one category-scoped expiry in staging; verify unrelated offerings remain active.
- Test renewal approval with a second still-expired document; confirm the hold remains until all applicable documents are resolved.
- Do not treat this as a substitute for manual KYC/credential verification or a legal compliance policy. Business owners must define which document types require expiry dates and which categories each credential covers.
