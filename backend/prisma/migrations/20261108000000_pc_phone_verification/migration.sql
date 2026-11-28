ALTER TABLE "ClockVerification" ADD COLUMN "pcSessionHash" TEXT, ADD COLUMN "phoneTokenHash" TEXT, ADD COLUMN "enrollmentVersion" TIMESTAMP(3), ADD COLUMN "consumedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "ClockVerification_phoneTokenHash_key" ON "ClockVerification"("phoneTokenHash");
