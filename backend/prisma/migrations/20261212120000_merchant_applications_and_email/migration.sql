-- AlterEnum
ALTER TYPE "MessageChannel" ADD VALUE 'EMAIL';

-- AlterTable
ALTER TABLE "Merchant" ADD COLUMN     "businessAddress" TEXT,
ADD COLUMN     "cacNumber" TEXT,
ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "contactPhone" TEXT,
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" UUID,
ADD COLUMN     "sells" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "email" TEXT,
ALTER COLUMN "phone" DROP NOT NULL;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Message_email_createdAt_idx" ON "Message"("email", "createdAt");


-- Existing staff accounts were created by us with known addresses: treat them as verified.
UPDATE "User" SET "emailVerifiedAt" = now() WHERE "email" IS NOT NULL AND "passwordHash" IS NOT NULL;
-- Existing approved merchants count as reviewed.
UPDATE "Merchant" SET "submittedAt" = "createdAt", "reviewedAt" = COALESCE("verifiedAt", "createdAt") WHERE "status" = 'APPROVED';
-- A message goes to a phone or an email address.
ALTER TABLE "Message" ADD CONSTRAINT "Message_has_recipient" CHECK ("phone" IS NOT NULL OR "email" IS NOT NULL);
