-- CreateEnum
CREATE TYPE "AddressLabel" AS ENUM ('HOME', 'WORK', 'OTHER');

-- AlterTable
ALTER TABLE "User" DROP COLUMN "district",
DROP COLUMN "location",
DROP COLUMN "postOffice",
DROP COLUMN "postalCode",
DROP COLUMN "upazila",
ADD COLUMN     "marketingOptIn" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "marketingOptInAt" TIMESTAMP(3),
ADD COLUMN     "preferredCurrency" "Currency";

-- CreateTable
CREATE TABLE "Address" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "label" "AddressLabel" NOT NULL DEFAULT 'HOME',
    "recipientName" VARCHAR(120) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "countryCode" VARCHAR(2) NOT NULL,
    "regionCode" VARCHAR(40),
    "regionName" VARCHAR(120),
    "cityCode" VARCHAR(40),
    "cityName" VARCHAR(120) NOT NULL,
    "areaCode" VARCHAR(40),
    "areaName" VARCHAR(120),
    "postalCode" VARCHAR(20),
    "line1" VARCHAR(200) NOT NULL,
    "line2" VARCHAR(200),
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Address_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Address_userId_isDefault_idx" ON "Address"("userId", "isDefault");

-- CreateIndex
CREATE INDEX "Address_countryCode_regionCode_cityCode_idx" ON "Address"("countryCode", "regionCode", "cityCode");

-- AddForeignKey
ALTER TABLE "Address" ADD CONSTRAINT "Address_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

