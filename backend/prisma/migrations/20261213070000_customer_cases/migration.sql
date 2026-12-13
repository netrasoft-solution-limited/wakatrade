-- DropForeignKey
ALTER TABLE "SupportCase" DROP CONSTRAINT "SupportCase_merchantId_fkey";

-- AlterTable
ALTER TABLE "SupportCase" ADD COLUMN     "customerId" UUID,
ALTER COLUMN "merchantId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "SupportCase_customerId_lastMessageAt_idx" ON "SupportCase"("customerId", "lastMessageAt");

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A case belongs to a store or to a customer, never both or neither.
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_owner" CHECK (("merchantId" IS NULL) <> ("customerId" IS NULL));
