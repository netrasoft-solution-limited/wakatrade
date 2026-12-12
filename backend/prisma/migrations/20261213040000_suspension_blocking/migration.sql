-- AlterTable
ALTER TABLE "Merchant" ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "suspensionReason" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "blockedAt" TIMESTAMP(3),
ADD COLUMN     "blockedReason" TEXT;

-- A suspended store always records when; other statuses never carry it.
ALTER TABLE "Merchant" ADD CONSTRAINT "Merchant_suspension" CHECK (("status" = 'SUSPENDED') = ("suspendedAt" IS NOT NULL));
