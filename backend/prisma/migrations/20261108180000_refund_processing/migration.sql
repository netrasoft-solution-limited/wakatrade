-- AlterEnum
ALTER TYPE "RefundStatus" ADD VALUE 'NEEDS_REVIEW';

-- DropIndex
DROP INDEX "Refund_status_createdAt_idx";

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "checkedAt" TIMESTAMP(3),
ADD COLUMN     "feeBearer" TEXT NOT NULL DEFAULT 'platform',
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "notBefore" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "Refund_status_notBefore_idx" ON "Refund"("status", "notBefore");

-- CreateIndex
CREATE INDEX "Refund_paymentId_idx" ON "Refund"("paymentId");

