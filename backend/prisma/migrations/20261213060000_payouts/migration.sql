/*
  Warnings:

  - Added the required column `accountName` to the `Payout` table without a default value. This is not possible if the table is not empty.
  - Added the required column `accountNumber` to the `Payout` table without a default value. This is not possible if the table is not empty.
  - Added the required column `bankName` to the `Payout` table without a default value. This is not possible if the table is not empty.

*/
-- AlterEnum
ALTER TYPE "PayoutStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "Merchant" ADD COLUMN     "payoutRecipientCode" TEXT;

-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "accountName" TEXT NOT NULL,
ADD COLUMN     "accountNumber" TEXT NOT NULL,
ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" UUID,
ADD COLUMN     "bankName" TEXT NOT NULL,
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "failedAt" TIMESTAMP(3),
ADD COLUMN     "note" TEXT,
ADD COLUMN     "sentAt" TIMESTAMP(3),
ADD COLUMN     "transferCode" TEXT;

-- CreateIndex
CREATE INDEX "Payout_status_scheduledFor_idx" ON "Payout"("status", "scheduledFor");

-- CreateIndex
CREATE INDEX "Payout_merchantId_createdAt_idx" ON "Payout"("merchantId", "createdAt");

-- A payout always moves a positive amount; a paid one records when.
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_amount" CHECK ("amountKobo" > 0);
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_paid" CHECK ("status" <> 'PAID' OR "paidAt" IS NOT NULL);
-- Each store has at most one payout waiting for approval or in flight at a time.
CREATE UNIQUE INDEX "Payout_one_open_per_store" ON "Payout"("merchantId") WHERE "status" IN ('SCHEDULED', 'PROCESSING');
