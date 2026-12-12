-- AlterTable
ALTER TABLE "CommissionRule" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "createdById" UUID;

-- Rates between 0% and 50%; a rule is for the platform, one store, or one category.
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_rate" CHECK ("rateBps" BETWEEN 0 AND 5000);
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_scope" CHECK (NOT ("merchantId" IS NOT NULL AND "categoryId" IS NOT NULL));
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_dates" CHECK ("effectiveTo" IS NULL OR "effectiveTo" > "effectiveFrom");

-- The platform default, as data the admin can change (was a hard-coded 8%).
INSERT INTO "CommissionRule" (id, "rateBps", "effectiveFrom")
SELECT gen_random_uuid(), 800, '2026-01-01T00:00:00Z'
WHERE NOT EXISTS (SELECT 1 FROM "CommissionRule" WHERE "merchantId" IS NULL AND "categoryId" IS NULL);
