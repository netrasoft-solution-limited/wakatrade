-- CreateEnum
CREATE TYPE "HandoverStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateTable
CREATE TABLE "AgentConversation" (
    "id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "messages" JSONB NOT NULL DEFAULT '[]',
    "turns" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "AgentConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportHandover" (
    "id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "userId" UUID,
    "conversationId" UUID,
    "reason" TEXT NOT NULL,
    "summary" TEXT,
    "status" "HandoverStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" UUID,
    "resolutionNote" TEXT,

    CONSTRAINT "SupportHandover_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentConversation_phone_lastMessageAt_idx" ON "AgentConversation"("phone", "lastMessageAt");

-- CreateIndex
CREATE INDEX "SupportHandover_status_createdAt_idx" ON "SupportHandover"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SupportHandover_phone_idx" ON "SupportHandover"("phone");

-- AddForeignKey
ALTER TABLE "AgentConversation" ADD CONSTRAINT "AgentConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportHandover" ADD CONSTRAINT "SupportHandover_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportHandover" ADD CONSTRAINT "SupportHandover_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportHandover" ADD CONSTRAINT "SupportHandover_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AgentConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- At most one open handover per number (PRD §7.5).
CREATE UNIQUE INDEX "SupportHandover_one_open_per_phone" ON "SupportHandover"("phone") WHERE "status" = 'OPEN';
