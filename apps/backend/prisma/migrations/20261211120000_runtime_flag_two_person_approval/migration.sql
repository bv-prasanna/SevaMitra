ALTER TABLE "ops"."runtime_flags"
  ADD COLUMN "expires_at" TIMESTAMP(3);

CREATE TYPE "ops"."RuntimeFlagChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "ops"."runtime_flag_changes" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "reason" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3),
  "status" "ops"."RuntimeFlagChangeStatus" NOT NULL DEFAULT 'PENDING',
  "requested_by_id" TEXT NOT NULL,
  "reviewed_by_id" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "approved_at" TIMESTAMP(3),
  "review_note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "runtime_flag_changes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "runtime_flag_changes_requested_by_fkey"
    FOREIGN KEY ("requested_by_id") REFERENCES "auth"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "runtime_flag_changes_reviewed_by_fkey"
    FOREIGN KEY ("reviewed_by_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "runtime_flag_changes_status_created_at_idx"
  ON "ops"."runtime_flag_changes"("status", "created_at");
CREATE INDEX "runtime_flag_changes_key_created_at_idx"
  ON "ops"."runtime_flag_changes"("key", "created_at");
