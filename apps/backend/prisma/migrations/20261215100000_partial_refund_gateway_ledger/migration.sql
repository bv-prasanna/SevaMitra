-- Per-captured-payment refund ledger for policy-based partial and split refunds.
CREATE TYPE "finance"."RefundGatewayTransactionStatus" AS ENUM ('PENDING', 'REFUNDED', 'FAILED', 'UNKNOWN');

CREATE TABLE "finance"."refund_gateway_transactions" (
  "id" TEXT NOT NULL,
  "refund_id" TEXT NOT NULL,
  "payment_id" TEXT NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "currency" TEXT NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "attempt_no" INTEGER NOT NULL DEFAULT 1,
  "gateway_refund_id" TEXT,
  "status" "finance"."RefundGatewayTransactionStatus" NOT NULL DEFAULT 'PENDING',
  "failure_reason" TEXT,
  "refunded_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "refund_gateway_transactions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "refund_gateway_transactions_idempotency_key_key" ON "finance"."refund_gateway_transactions"("idempotency_key");
CREATE UNIQUE INDEX "refund_gateway_transactions_gateway_refund_id_key" ON "finance"."refund_gateway_transactions"("gateway_refund_id");
CREATE UNIQUE INDEX "refund_gateway_transactions_refund_id_payment_id_attempt_no_key" ON "finance"."refund_gateway_transactions"("refund_id", "payment_id", "attempt_no");
CREATE INDEX "refund_gateway_transactions_payment_id_status_idx" ON "finance"."refund_gateway_transactions"("payment_id", "status");
CREATE INDEX "refund_gateway_transactions_refund_id_status_idx" ON "finance"."refund_gateway_transactions"("refund_id", "status");
ALTER TABLE "finance"."refund_gateway_transactions" ADD CONSTRAINT "refund_gateway_transactions_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "finance"."refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "finance"."refund_gateway_transactions" ADD CONSTRAINT "refund_gateway_transactions_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "finance"."payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
