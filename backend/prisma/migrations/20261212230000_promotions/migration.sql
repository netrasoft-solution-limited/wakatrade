-- CreateEnum
CREATE TYPE "PromotionType" AS ENUM ('PERCENT', 'FIXED', 'FREE_DELIVERY');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "promoCode" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "discountKobo" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Promotion" (
    "id" UUID NOT NULL,
    "merchantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "type" "PromotionType" NOT NULL,
    "percentOff" INTEGER,
    "amountOffKobo" BIGINT,
    "maxDiscountKobo" BIGINT,
    "minSpendKobo" BIGINT NOT NULL DEFAULT 0,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "totalLimit" INTEGER,
    "perCustomerLimit" INTEGER,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Promotion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromotionRedemption" (
    "id" UUID NOT NULL,
    "promotionId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "merchantOrderId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "discountKobo" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),

    CONSTRAINT "PromotionRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Promotion_code_key" ON "Promotion"("code");

-- CreateIndex
CREATE INDEX "Promotion_merchantId_active_idx" ON "Promotion"("merchantId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "PromotionRedemption_merchantOrderId_key" ON "PromotionRedemption"("merchantOrderId");

-- CreateIndex
CREATE INDEX "PromotionRedemption_promotionId_customerId_idx" ON "PromotionRedemption"("promotionId", "customerId");

-- AddForeignKey
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromotionRedemption" ADD CONSTRAINT "PromotionRedemption_merchantOrderId_fkey" FOREIGN KEY ("merchantOrderId") REFERENCES "MerchantOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Promotion values must make sense for their type.
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_values" CHECK (
  ("type" = 'PERCENT' AND "percentOff" BETWEEN 1 AND 90 AND "amountOffKobo" IS NULL)
  OR ("type" = 'FIXED' AND "amountOffKobo" > 0 AND "percentOff" IS NULL)
  OR ("type" = 'FREE_DELIVERY' AND "percentOff" IS NULL AND "amountOffKobo" IS NULL)
);
ALTER TABLE "Promotion" ADD CONSTRAINT "Promotion_used_within_limit" CHECK ("usedCount" >= 0 AND ("totalLimit" IS NULL OR "usedCount" <= "totalLimit"));
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_discount_range" CHECK ("discountKobo" >= 0 AND "discountKobo" <= "unitPriceKobo" * "qty");
