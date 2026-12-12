-- CreateTable
CREATE TABLE "Upload" (
    "id" UUID NOT NULL,
    "merchantId" UUID NOT NULL,
    "uploadedById" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Upload_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Upload_url_key" ON "Upload"("url");

-- CreateIndex
CREATE INDEX "Upload_merchantId_createdAt_idx" ON "Upload"("merchantId", "createdAt");

-- AddForeignKey
ALTER TABLE "Upload" ADD CONSTRAINT "Upload_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Upload" ADD CONSTRAINT "Upload_provider" CHECK ("provider" IN ('publitio', 'local'));
ALTER TABLE "Upload" ADD CONSTRAINT "Upload_bytes" CHECK ("bytes" > 0);
