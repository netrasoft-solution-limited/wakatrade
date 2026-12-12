-- AlterTable
ALTER TABLE "OrderEvent" ADD COLUMN     "seq" SERIAL NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "OrderEvent_seq_key" ON "OrderEvent"("seq");

