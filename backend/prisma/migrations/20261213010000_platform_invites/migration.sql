-- CreateTable
CREATE TABLE "PlatformInvite" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "invitedById" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformInvite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformInvite_tokenHash_key" ON "PlatformInvite"("tokenHash");

-- CreateIndex
CREATE INDEX "PlatformInvite_email_idx" ON "PlatformInvite"("email");

-- Only WakaTrade staff roles can be invited here.
ALTER TABLE "PlatformInvite" ADD CONSTRAINT "PlatformInvite_role" CHECK ("role" IN ('ADMIN', 'SUPPORT'));
