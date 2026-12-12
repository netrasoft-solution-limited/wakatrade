-- CreateEnum
CREATE TYPE "MessageSender" AS ENUM ('CUSTOMER', 'STORE');

-- CreateTable
CREATE TABLE "StoreConversation" (
    "id" UUID NOT NULL,
    "merchantOrderId" UUID NOT NULL,
    "merchantId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storeReadAt" TIMESTAMP(3),
    "customerReadAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoreMessage" (
    "id" UUID NOT NULL,
    "seq" SERIAL NOT NULL,
    "conversationId" UUID NOT NULL,
    "sender" "MessageSender" NOT NULL,
    "senderUserId" UUID,
    "body" TEXT NOT NULL,
    "channel" "Channel" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoreConversation_merchantOrderId_key" ON "StoreConversation"("merchantOrderId");

-- CreateIndex
CREATE INDEX "StoreConversation_merchantId_lastMessageAt_idx" ON "StoreConversation"("merchantId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "StoreConversation_customerId_lastMessageAt_idx" ON "StoreConversation"("customerId", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "StoreMessage_seq_key" ON "StoreMessage"("seq");

-- CreateIndex
CREATE INDEX "StoreMessage_conversationId_seq_idx" ON "StoreMessage"("conversationId", "seq");

-- AddForeignKey
ALTER TABLE "StoreConversation" ADD CONSTRAINT "StoreConversation_merchantOrderId_fkey" FOREIGN KEY ("merchantOrderId") REFERENCES "MerchantOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreConversation" ADD CONSTRAINT "StoreConversation_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreConversation" ADD CONSTRAINT "StoreConversation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoreMessage" ADD CONSTRAINT "StoreMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "StoreConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

