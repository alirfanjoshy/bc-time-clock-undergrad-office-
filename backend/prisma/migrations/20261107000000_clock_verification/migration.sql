-- Existing MFA code already uses these fields; the original migration omitted them.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totpSecret" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totpEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateEnum
CREATE TYPE "VerificationCheck" AS ENUM ('PASS', 'FAIL', 'UNCERTAIN', 'NOT_AVAILABLE');

-- CreateEnum
CREATE TYPE "ClockAction" AS ENUM ('CLOCK_IN', 'CLOCK_OUT');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'NEEDS_REVIEW', 'REJECTED', 'EXCEPTION_APPROVED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'CLOCK_VERIFICATION';
ALTER TYPE "AuditAction" ADD VALUE 'VERIFICATION_REVIEW';
ALTER TYPE "AuditAction" ADD VALUE 'WORKPLACE_CONFIGURED';
ALTER TYPE "AuditAction" ADD VALUE 'KIOSK_REGISTERED';
ALTER TYPE "AuditAction" ADD VALUE 'FACE_ENROLLED';
ALTER TYPE "AuditAction" ADD VALUE 'EVIDENCE_CLEANED';

-- CreateTable
CREATE TABLE "Workplace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "radiusMeters" DOUBLE PRECISION NOT NULL DEFAULT 50,
    "maxLocationAccuracyMeters" DOUBLE PRECISION NOT NULL DEFAULT 30,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workplace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KioskStation" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "workplaceId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "credentialHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),

    CONSTRAINT "KioskStation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QrSession" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "kioskStationId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QrSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceEnrollment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "encryptedTemplate" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "active" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "FaceEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClockVerification" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workplaceId" TEXT NOT NULL,
    "kioskStationId" TEXT NOT NULL,
    "qrSessionId" TEXT NOT NULL,
    "action" "ClockAction" NOT NULL,
    "expectedEntryId" TEXT,
    "timeEntryId" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "locationAccuracyMeters" DOUBLE PRECISION,
    "distanceMeters" DOUBLE PRECISION,
    "qrStatus" "VerificationCheck" NOT NULL DEFAULT 'PASS',
    "locationStatus" "VerificationCheck" NOT NULL DEFAULT 'NOT_AVAILABLE',
    "faceStatus" "VerificationCheck" NOT NULL DEFAULT 'NOT_AVAILABLE',
    "livenessStatus" "VerificationCheck" NOT NULL DEFAULT 'NOT_AVAILABLE',
    "faceMatchScore" DOUBLE PRECISION,
    "challenge" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "overallStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "exceptionReason" TEXT,
    "reviewReason" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ClockVerification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KioskStation_credentialHash_key" ON "KioskStation"("credentialHash");

-- CreateIndex
CREATE UNIQUE INDEX "QrSession_tokenHash_key" ON "QrSession"("tokenHash");

-- CreateIndex
CREATE INDEX "QrSession_expiresAt_idx" ON "QrSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "FaceEnrollment_userId_key" ON "FaceEnrollment"("userId");

-- CreateIndex
CREATE INDEX "ClockVerification_overallStatus_createdAt_idx" ON "ClockVerification"("overallStatus", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClockVerification_userId_attemptId_key" ON "ClockVerification"("userId", "attemptId");

-- AddForeignKey
ALTER TABLE "KioskStation" ADD CONSTRAINT "KioskStation_workplaceId_fkey" FOREIGN KEY ("workplaceId") REFERENCES "Workplace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QrSession" ADD CONSTRAINT "QrSession_kioskStationId_fkey" FOREIGN KEY ("kioskStationId") REFERENCES "KioskStation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceEnrollment" ADD CONSTRAINT "FaceEnrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClockVerification" ADD CONSTRAINT "ClockVerification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClockVerification" ADD CONSTRAINT "ClockVerification_workplaceId_fkey" FOREIGN KEY ("workplaceId") REFERENCES "Workplace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClockVerification" ADD CONSTRAINT "ClockVerification_kioskStationId_fkey" FOREIGN KEY ("kioskStationId") REFERENCES "KioskStation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClockVerification" ADD CONSTRAINT "ClockVerification_qrSessionId_fkey" FOREIGN KEY ("qrSessionId") REFERENCES "QrSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClockVerification" ADD CONSTRAINT "ClockVerification_timeEntryId_fkey" FOREIGN KEY ("timeEntryId") REFERENCES "time_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClockVerification" ADD CONSTRAINT "ClockVerification_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Preflight must resolve existing duplicate open shifts before deploying this index.
-- Protects against races across both legacy and verified clock endpoints.
CREATE UNIQUE INDEX "time_entries_one_open_per_user" ON "time_entries" ("userId") WHERE "clockOut" IS NULL;
