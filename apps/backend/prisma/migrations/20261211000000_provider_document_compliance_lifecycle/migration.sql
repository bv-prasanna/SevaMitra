CREATE TYPE "marketplace"."OnboardingDocumentStatus" AS ENUM ('PENDING','APPROVED','REJECTED','EXPIRED','REPLACED');

ALTER TABLE "marketplace"."onboarding_documents"
  ADD COLUMN "category_id" TEXT,
  ADD COLUMN "expires_at" TIMESTAMP(3),
  ADD COLUMN "status" "marketplace"."OnboardingDocumentStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "reviewed_at" TIMESTAMP(3),
  ADD COLUMN "reviewed_by_id" TEXT,
  ADD COLUMN "review_note" TEXT,
  ADD COLUMN "replaces_document_id" TEXT;

ALTER TABLE "marketplace"."provider_offerings"
  ADD COLUMN "compliance_suspended_at" TIMESTAMP(3),
  ADD COLUMN "compliance_suspension_reason" TEXT,
  ADD COLUMN "compliance_was_active" BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX "onboarding_documents_status_expires_at_idx"
  ON "marketplace"."onboarding_documents"("status","expires_at");
CREATE INDEX "onboarding_documents_category_id_idx"
  ON "marketplace"."onboarding_documents"("category_id");

ALTER TABLE "marketplace"."onboarding_documents"
  ADD CONSTRAINT "onboarding_documents_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "marketplace"."service_categories"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "onboarding_documents_reviewed_by_id_fkey"
    FOREIGN KEY ("reviewed_by_id") REFERENCES "auth"."users"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "onboarding_documents_replaces_document_id_fkey"
    FOREIGN KEY ("replaces_document_id") REFERENCES "marketplace"."onboarding_documents"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
