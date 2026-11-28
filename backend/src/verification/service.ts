import { randomInt } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/errors.js';
import { minutesBetween, startOfDay } from '../utils/dates.js';
import { checkLocation, tokenHash, type Location } from './policy.js';
import { verifyFaceFrames } from './vision.js';

export const fail = (message: string, code = 'VERIFICATION_FAILED', status = 400): never => { throw new AppError(status, code, message); };
export async function validQr(token: string) {
  const qr = await prisma.qrSession.findUnique({ where: { tokenHash: tokenHash(token) }, include: { kioskStation: { include: { workplace: true } } } });
  if (!qr || qr.expiresAt <= new Date()) return fail('This office QR code has expired. Scan the current QR displayed on the office computer.', 'QR_EXPIRED');
  if (!qr.kioskStation.active || !qr.kioskStation.workplace.active) return fail('This office kiosk is inactive.');
  return qr;
}
export async function begin(userId: string, token: string, attemptId: string) {
  const existing = await prisma.clockVerification.findUnique({ where: { userId_attemptId: { userId, attemptId } }, include: { workplace: true } });
  if (existing) return existing;
  const qr = await validQr(token);
  const open = await prisma.timeEntry.findFirst({ where: { userId, clockOut: null } });
  return prisma.clockVerification.upsert({
    where: { userId_attemptId: { userId, attemptId } }, update: {},
    create: { userId, attemptId, workplaceId: qr.kioskStation.workplaceId, kioskStationId: qr.kioskStationId, qrSessionId: qr.id,
      action: open ? 'CLOCK_OUT' : 'CLOCK_IN', expectedEntryId: open?.id,
      challenge: randomInt(2) ? 'TURN_LEFT' : 'TURN_RIGHT', expiresAt: new Date(Date.now() + 180000) },
    include: { workplace: true },
  });
}
export async function owned(userId: string, id: string) {
  const v = await prisma.clockVerification.findFirst({ where: { id, userId }, include: { workplace: true, kioskStation: true } });
  if (!v) return fail('Verification attempt not found.', 'NOT_FOUND', 404);
  return v;
}
export function audit(tx: Prisma.TransactionClient, actor: string, target: string, id: string, action: 'CLOCK_VERIFICATION' | 'VERIFICATION_REVIEW' | 'FACE_ENROLLED' | 'WORKPLACE_CONFIGURED' | 'KIOSK_REGISTERED', metadata: Prisma.InputJsonObject) {
  return tx.auditLog.create({ data: { actorUserId: actor, targetUserId: target, targetEntityType: 'ClockVerification', targetEntityId: id, action, metadata } });
}
export async function recordClock(tx: Prisma.TransactionClient, v: { userId: string; action: string; expectedEntryId: string | null; createdAt: Date }) {
  // Serialize all verified actions for this employee, including approvals.
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${v.userId} FOR UPDATE`;
  const employee = await tx.user.findUniqueOrThrow({ where: { id: v.userId }, select: { isActive: true } });
  if (!employee.isActive) return fail('Employee account is inactive.', 'FORBIDDEN', 403);
  const open = await tx.timeEntry.findFirst({ where: { userId: v.userId, clockOut: null } });
  if (v.action === 'CLOCK_IN') {
    if (open) return fail('You are already clocked in.', 'ALREADY_CLOCKED_IN', 409);
    const overlap = await tx.timeEntry.findFirst({ where: { userId: v.userId, OR: [{ clockIn: { gte: v.createdAt } }, { clockOut: { gt: v.createdAt } }] } });
    if (overlap) return fail('The requested time conflicts with another shift. Ask a supervisor to review the timesheet.', 'SHIFT_CONFLICT', 409);
    return tx.timeEntry.create({ data: { userId: v.userId, clockIn: v.createdAt, workDate: startOfDay(v.createdAt) } });
  }
  if (!open || open.id !== v.expectedEntryId || v.createdAt < open.clockIn) return fail('Your clock status changed. Scan the office QR again.', 'SHIFT_CHANGED', 409);
  return tx.timeEntry.update({ where: { id: open.id }, data: { clockOut: v.createdAt, totalMinutes: minutesBetween(open.clockIn, v.createdAt), status: 'CLOCKED_OUT' } });
}
export async function complete(userId: string, id: string, point: Location | null, frames: string[], verifyOnly = false) {
  const v = await owned(userId, id);
  if (Boolean(v.pcSessionHash) !== verifyOnly) return fail('Use the matching PC verification flow.', 'FORBIDDEN', 403);
  if (v.overallStatus !== 'PENDING') return v;
  if (v.expiresAt <= new Date()) return fail('This verification session expired. Scan the current office QR.', 'SESSION_EXPIRED');
  if (!v.workplace.active || !v.kioskStation.active) return fail('This office kiosk is inactive.');
  const enrolled = await prisma.faceEnrollment.findUnique({ where: { userId }, select: { active: true, enrolledAt: true } });
  const face = await verifyFaceFrames(userId, frames, v.challenge);
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "ClockVerification" WHERE id = ${id} FOR UPDATE`;
    const current = await tx.clockVerification.findUniqueOrThrow({ where: { id } });
    if (current.overallStatus !== 'PENDING') return current;
    const station = await tx.kioskStation.findUniqueOrThrow({ where: { id: v.kioskStationId }, include: { workplace: true } });
    if (!station.active || !station.workplace.active || current.expiresAt <= new Date()) return fail('Verification session expired or kiosk is inactive.');
    const finalLocation = checkLocation(station.workplace, point);
    const latestEnrollment = await tx.faceEnrollment.findUnique({ where: { userId }, select: { active: true, enrolledAt: true } });
    const enrollmentValid = enrolled?.active && latestEnrollment?.active && enrolled.enrolledAt.getTime() === latestEnrollment.enrolledAt.getTime();
    const pass = enrollmentValid && finalLocation.status === 'PASS' && face.faceStatus === 'PASS' && face.livenessStatus === 'PASS';
    const entry = pass && !verifyOnly ? await recordClock(tx, v) : null;
    const result = await tx.clockVerification.update({ where: { id }, data: {
      latitude: point?.latitude ?? null, longitude: point?.longitude ?? null, locationAccuracyMeters: point?.accuracy ?? null,
      distanceMeters: finalLocation.distance, locationStatus: finalLocation.status, ...face,
      overallStatus: pass ? 'VERIFIED' : 'REJECTED', completedAt: new Date(), timeEntryId: entry?.id,
      ...(verifyOnly && pass ? { enrollmentVersion: latestEnrollment!.enrolledAt, expiresAt: new Date(Date.now() + 60000) } : {}),
    } });
    await audit(tx, userId, userId, id, 'CLOCK_VERIFICATION', { status: result.overallStatus, action: v.action });
    return result;
  }, { timeout: 15000 });
}
export async function requestException(userId: string, id: string, reason: string) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "ClockVerification" WHERE id = ${id} FOR UPDATE`;
    const v = await tx.clockVerification.findFirst({ where: { id, userId } });
    if (!v) return fail('Verification attempt not found.', 'NOT_FOUND', 404);
    if (v.pcSessionHash) return fail('PC verification requires a fresh face and location check. Contact your supervisor for a timesheet correction.');
    if (v.overallStatus === 'NEEDS_REVIEW') return v;
    if (v.reviewedAt || !['PENDING', 'REJECTED'].includes(v.overallStatus)) return fail('This attempt has already been completed.');
    if (Date.now() - v.createdAt.getTime() > 15 * 60000) return fail('Scan a new office QR before requesting an exception.');
    const result = await tx.clockVerification.update({ where: { id }, data: { exceptionReason: reason, overallStatus: 'NEEDS_REVIEW' } });
    await audit(tx, userId, userId, id, 'CLOCK_VERIFICATION', { event: 'EXCEPTION_REQUESTED', reason });
    return result;
  });
}
export async function review(actor: string, id: string, approve: boolean, reason: string) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "ClockVerification" WHERE id = ${id} FOR UPDATE`;
    const v = await tx.clockVerification.findUniqueOrThrow({ where: { id } });
    if (v.userId === actor) return fail('Another supervisor must review your own exception.', 'FORBIDDEN', 403);
    if (v.overallStatus !== 'NEEDS_REVIEW') return fail('This exception is no longer pending.', 'ALREADY_REVIEWED', 409);
    const employee = await tx.user.findUniqueOrThrow({ where: { id: v.userId } });
    if (!employee.isActive) return fail('Employee account is inactive.');
    const entry = approve ? await recordClock(tx, v) : null;
    const result = await tx.clockVerification.update({ where: { id }, data: { overallStatus: approve ? 'EXCEPTION_APPROVED' : 'REJECTED', reviewedById: actor, reviewedAt: new Date(), reviewReason: reason, timeEntryId: entry?.id, completedAt: new Date() } });
    await audit(tx, actor, v.userId, id, 'VERIFICATION_REVIEW', { approved: approve, reason, requestedAt: v.createdAt.toISOString() });
    return result;
  });
}
