-- CreateEnum
CREATE TYPE "SupportTopic" AS ENUM ('ORDERS', 'PAYMENTS', 'PRODUCTS', 'ACCOUNT', 'TECHNICAL', 'OTHER');

-- CreateEnum
CREATE TYPE "SupportCaseStatus" AS ENUM ('OPEN', 'ANSWERED', 'RESOLVED');

-- CreateTable
CREATE TABLE "SupportCase" (
    "id" UUID NOT NULL,
    "ref" TEXT NOT NULL,
    "merchantId" UUID NOT NULL,
    "openedById" UUID NOT NULL,
    "topic" "SupportTopic" NOT NULL,
    "subject" TEXT NOT NULL,
    "merchantOrderId" UUID,
    "status" "SupportCaseStatus" NOT NULL DEFAULT 'OPEN',
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportMessage" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "fromStaff" BOOLEAN NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupportCase_ref_key" ON "SupportCase"("ref");

-- CreateIndex
CREATE INDEX "SupportCase_merchantId_lastMessageAt_idx" ON "SupportCase"("merchantId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "SupportCase_status_lastMessageAt_idx" ON "SupportCase"("status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "SupportMessage_caseId_createdAt_idx" ON "SupportMessage"("caseId", "createdAt");

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_merchantOrderId_fkey" FOREIGN KEY ("merchantOrderId") REFERENCES "MerchantOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SupportCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Guard rails the API also enforces.
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_subject_length" CHECK (char_length("subject") BETWEEN 5 AND 120);
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_body_length" CHECK (char_length("body") BETWEEN 1 AND 3000);
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_resolved" CHECK (("status" = 'RESOLVED') = ("resolvedAt" IS NOT NULL));
