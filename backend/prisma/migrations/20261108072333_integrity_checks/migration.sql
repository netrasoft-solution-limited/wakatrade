-- Integrity rules the Prisma schema language can't express.

-- Stock can never go negative: concurrent checkouts that would oversell fail here (PRD §10.3).
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_stock_nonnegative" CHECK ("stock" >= 0);
ALTER TABLE "Variant" ADD CONSTRAINT "Variant_price_nonnegative" CHECK ("priceKobo" >= 0);

ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_qty_positive" CHECK ("qty" > 0);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_qty_positive" CHECK ("qty" > 0);
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_qty_positive" CHECK ("qty" > 0);

ALTER TABLE "DeliveryRate" ADD CONSTRAINT "DeliveryRate_fee_nonnegative" CHECK ("feeKobo" >= 0);
ALTER TABLE "CommissionRule" ADD CONSTRAINT "CommissionRule_rate_range" CHECK ("rateBps" BETWEEN 0 AND 10000);

-- Order totals must add up.
ALTER TABLE "Order" ADD CONSTRAINT "Order_total_consistent"
  CHECK ("grandTotalKobo" = "itemsTotalKobo" + "deliveryTotalKobo" - "discountTotalKobo");

-- At most one pending revision per product.
CREATE UNIQUE INDEX "ProductRevision_one_pending_per_product"
  ON "ProductRevision" ("productId") WHERE "status" = 'PENDING';

-- Audit log and ledger are append-only (PRD §11.3, §16.5).
CREATE OR REPLACE FUNCTION wakatrade_forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION wakatrade_forbid_change();

-- Ledger amounts and types are immutable; only status/payout linkage may change
-- (e.g. PENDING → READY → PAID_OUT when a payout is made).
CREATE OR REPLACE FUNCTION wakatrade_ledger_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'LedgerEntry rows cannot be deleted';
  END IF;
  IF NEW."amountKobo" <> OLD."amountKobo" OR NEW."type" <> OLD."type"
     OR NEW."merchantId" <> OLD."merchantId"
     OR NEW."merchantOrderId" IS DISTINCT FROM OLD."merchantOrderId" THEN
    RAISE EXCEPTION 'LedgerEntry amount, type and links are immutable; post a reversing entry instead';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "LedgerEntry_guard"
  BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION wakatrade_ledger_guard();
