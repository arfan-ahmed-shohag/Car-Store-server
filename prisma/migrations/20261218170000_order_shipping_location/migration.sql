-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "shippingArea" VARCHAR(120),
ADD COLUMN     "shippingAreaCode" VARCHAR(40),
ADD COLUMN     "shippingCityCode" VARCHAR(40),
ADD COLUMN     "shippingRegion" VARCHAR(120),
ADD COLUMN     "shippingRegionCode" VARCHAR(40);

-- CreateIndex
CREATE INDEX "Order_shippingCountry_shippingRegionCode_shippingCityCode_idx" ON "Order"("shippingCountry", "shippingRegionCode", "shippingCityCode");

