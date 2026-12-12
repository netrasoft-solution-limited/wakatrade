-- AlterTable
ALTER TABLE "Upload" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "purgeAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "purgeError" TEXT,
ADD COLUMN     "purgedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Upload_deletedAt_purgedAt_idx" ON "Upload"("deletedAt", "purgedAt");

-- A file is only purged after it was taken out of use.
ALTER TABLE "Upload" ADD CONSTRAINT "Upload_purge_order" CHECK ("purgedAt" IS NULL OR "deletedAt" IS NOT NULL);
-- The cleanup looks up photos by address.
CREATE INDEX IF NOT EXISTS "ProductImage_url_idx" ON "ProductImage"("url");
CREATE INDEX IF NOT EXISTS "OrderItem_imageUrl_idx" ON "OrderItem"("imageUrl");
