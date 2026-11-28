import { prisma } from '../config/prisma.js';
import { clockConfig } from './config.js';
export async function cleanupVerificationEvidence(now = new Date()) {
  const config = clockConfig();
  const cutoff = new Date(now.getTime() - config.CLOCK_LOCATION_RETENTION_DAYS * 86400000);
  // Raw camera images are never persisted (effective selfie retention is always zero).
  return prisma.$transaction(async tx => {
    const locations = await tx.clockVerification.updateMany({ where: { createdAt: { lt: cutoff }, OR: [{ latitude: { not: null } }, { locationAccuracyMeters: { not: null } }] }, data: { latitude: null, longitude: null, locationAccuracyMeters: null, distanceMeters: null, faceMatchScore: null } });
    const qr = await tx.qrSession.deleteMany({ where: { expiresAt: { lt: now }, verifications: { none: {} } } });
    const templates = await tx.faceEnrollment.deleteMany({ where: { OR: [{ user: { isActive: false } }, { active: false, enrolledAt: { lt: cutoff } }] } });
    await tx.auditLog.create({ data: { action: 'EVIDENCE_CLEANED', metadata: { locations: locations.count, expiredQrSessions: qr.count, templates: templates.count } } });
    return { locations: locations.count, qrSessions: qr.count, templates: templates.count };
  });
}
