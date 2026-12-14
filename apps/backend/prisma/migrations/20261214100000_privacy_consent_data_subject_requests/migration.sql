CREATE TYPE "auth"."PrivacyConsentPurpose" AS ENUM ('MARKETING', 'SERVICE_COMMUNICATIONS', 'LOCATION', 'ANALYTICS');
CREATE TYPE "auth"."PrivacyRequestType" AS ENUM ('ACCESS', 'ERASURE');
CREATE TYPE "auth"."PrivacyRequestStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'COMPLETED');

CREATE TABLE "auth"."privacy_consents" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "purpose" "auth"."PrivacyConsentPurpose" NOT NULL,
  "policy_version" TEXT NOT NULL,
  "granted" BOOLEAN NOT NULL,
  "source" TEXT NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "privacy_consents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "privacy_consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "privacy_consents_idempotency_key_key" ON "auth"."privacy_consents"("idempotency_key");
CREATE INDEX "privacy_consents_user_id_purpose_captured_at_idx" ON "auth"."privacy_consents"("user_id", "purpose", "captured_at");

CREATE TABLE "auth"."data_subject_requests" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "type" "auth"."PrivacyRequestType" NOT NULL,
  "status" "auth"."PrivacyRequestStatus" NOT NULL DEFAULT 'SUBMITTED',
  "reason" TEXT,
  "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewed_by_id" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "resolution_note" TEXT,
  "completed_at" TIMESTAMP(3),
  CONSTRAINT "data_subject_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "data_subject_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "data_subject_requests_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "data_subject_requests_status_requested_at_idx" ON "auth"."data_subject_requests"("status", "requested_at");
CREATE INDEX "data_subject_requests_user_id_type_status_idx" ON "auth"."data_subject_requests"("user_id", "type", "status");
