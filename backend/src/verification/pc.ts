import { randomInt, randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { prisma } from '../config/prisma.js';
import { clockConfig } from './config.js';
import { checkLocation, newToken, tokenHash } from './policy.js';
import { audit, complete, fail, recordClock } from './service.js';
import { enrollFace } from './vision.js';

export const phoneRoutes = Router();
export const pcRoutes = Router();
const tokenSchema = z.string().min(40).max(100);
const idSchema = z.string().uuid();
const pointSchema = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100000) }).strict();
const framesSchema = z.array(z.string().max(180000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)).length(3);
function pcBinding(req: Request) {
  const secret = tokenSchema.parse(req.header('x-pc-session'));
  return tokenHash(`${req.header('authorization')}:${secret}`);
}
async function phoneAttempt(req: Request) {
  const token = tokenSchema.parse(req.header('x-face-token'));
  const v = await prisma.clockVerification.findUnique({ where: { phoneTokenHash: tokenHash(token) }, include: { workplace: true, kioskStation: true, user: { select: { firstName: true, lastName: true, isActive: true } } } });
  if (!v?.pcSessionHash || v.expiresAt <= new Date() || v.consumedAt || !v.kioskStation.active || !v.workplace.active || !v.user.isActive) return fail('This QR has expired or is unavailable. Request a new QR on the PC.', 'SESSION_EXPIRED', 410);
  return v;
}
function requirePending(v: { overallStatus: string }) {
  if (v.overallStatus !== 'PENDING') return fail('This check is complete. Return to the PC for the next step.', 'ALREADY_COMPLETED', 409);
}
phoneRoutes.get('/verification/phone', async (req, res) => {
  const v = await phoneAttempt(req);
  const enrollment = await prisma.faceEnrollment.findUnique({ where: { userId: v.userId }, select: { active: true } });
  res.json({ data: { employee: `${v.user.firstName} ${v.user.lastName}`, workplace: v.workplace.name, station: v.kioskStation.name, challenge: v.challenge, expiresAt: v.expiresAt, enrollment: enrollment ? enrollment.active ? 'ACTIVE' : 'PENDING' : 'NONE', status: v.overallStatus } });
});
phoneRoutes.post('/verification/phone/location', async (req, res) => {
  const { location } = z.object({ location: pointSchema }).strict().parse(req.body);
  const v = await phoneAttempt(req); requirePending(v);
  res.json({ data: checkLocation(v.workplace, location) });
});
phoneRoutes.post('/verification/phone/enroll', async (req, res) => {
  const { location, frames, consent } = z.object({ location: pointSchema, frames: framesSchema, consent: z.literal(true) }).strict().parse(req.body);
  const v = await phoneAttempt(req); requirePending(v);
  if (!consent || checkLocation(v.workplace, location).status !== 'PASS') return fail('Be at the registered workplace with an accurate location before registering your face.');
  // This QR grants only enrollment/verification for the employee who signed in on the PC.
  // New templates stay inactive until a different supervisor confirms identity in person.
  await enrollFace(v.userId, frames, v.challenge);
  res.json({ data: { message: 'Face registered. Ask your supervisor to approve it, then request a new QR on the PC.' } });
});
phoneRoutes.post('/verification/phone/complete', async (req, res) => {
  const { location, frames } = z.object({ location: pointSchema, frames: framesSchema }).strict().parse(req.body);
  const v = await phoneAttempt(req);
  const result = await complete(v.userId, v.id, location, frames, true);
  res.json({ data: { status: result.overallStatus, location: result.locationStatus, face: result.faceStatus, liveness: result.livenessStatus } });
});

pcRoutes.post('/verification/pc/start', async (req, res) => {
  const { credential } = z.object({ credential: tokenSchema }).strict().parse(req.body);
  const binding = pcBinding(req);
  const station = await prisma.kioskStation.findUnique({ where: { credentialHash: tokenHash(credential) }, include: { workplace: true } });
  if (!station?.active || !station.workplace.active) return fail('Ask your supervisor to authorize this PC with an active station credential.', 'STATION_REQUIRED', 403);
  const phoneToken = newToken();
  const expiresAt = new Date(Date.now() + 180000);
  const v = await prisma.$transaction(async tx => {
    // Lock the employee first to serialize issuance and consumption of grants.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${req.user!.id} FOR UPDATE`;
    if (await tx.timeEntry.findFirst({ where: { userId: req.user!.id, clockOut: null } })) return fail('You are already clocked in.', 'ALREADY_CLOCKED_IN', 409);
    // A new QR supersedes all previous unused PC checks for this employee.
    await tx.clockVerification.updateMany({ where: { userId: req.user!.id, pcSessionHash: { not: null }, consumedAt: null }, data: { expiresAt: new Date(0) } });
    const qr = await tx.qrSession.create({ data: { tokenHash: tokenHash(newToken()), kioskStationId: station.id, expiresAt } });
    return tx.clockVerification.create({ data: { userId: req.user!.id, attemptId: randomUUID(), workplaceId: station.workplaceId, kioskStationId: station.id, qrSessionId: qr.id, action: 'CLOCK_IN', challenge: randomInt(2) ? 'TURN_LEFT' : 'TURN_RIGHT', expiresAt, pcSessionHash: binding, phoneTokenHash: tokenHash(phoneToken) } });
  });
  const url = new URL('/face-check', clockConfig().CLOCK_PUBLIC_URL);
  url.hash = new URLSearchParams({ token: phoneToken }).toString();
  res.json({ data: { id: v.id, qr: await QRCode.toDataURL(url.toString(), { width: 300 }), expiresAt, workplace: station.workplace.name, station: station.name } });
});
pcRoutes.get('/verification/pc/:id', async (req, res) => {
  const v = await prisma.clockVerification.findFirst({ where: { id: idSchema.parse(req.params.id), userId: req.user!.id, pcSessionHash: pcBinding(req) }, include: { workplace: true, kioskStation: true } });
  if (!v) return fail('Verification belongs to another PC session.', 'NOT_FOUND', 404);
  const enrollment = await prisma.faceEnrollment.findUnique({ where: { userId: v.userId }, select: { active: true, enrolledAt: true } });
  const validEnrollment = enrollment?.active && v.enrollmentVersion?.getTime() === enrollment.enrolledAt.getTime();
  const status = v.consumedAt ? 'CONSUMED' : v.expiresAt <= new Date() || !v.workplace.active || !v.kioskStation.active || (v.overallStatus === 'VERIFIED' && !validEnrollment) ? 'EXPIRED' : v.overallStatus;
  res.json({ data: { status, expiresAt: v.expiresAt, enrollment: enrollment ? enrollment.active ? 'ACTIVE' : 'PENDING' : 'NONE' } });
});
pcRoutes.post('/verification/pc/:id/clock-in', async (req, res) => {
  const id = idSchema.parse(req.params.id); const binding = pcBinding(req);
  const entry = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${req.user!.id} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "ClockVerification" WHERE id = ${id} FOR UPDATE`;
    const v = await tx.clockVerification.findFirst({ where: { id, userId: req.user!.id, pcSessionHash: binding }, include: { workplace: true, kioskStation: true } });
    if (!v) return fail('Verification belongs to another PC session.', 'NOT_FOUND', 404);
    // A retried successful request returns the same entry, never a second clock-in.
    if (v.consumedAt && v.timeEntryId) return tx.timeEntry.findUniqueOrThrow({ where: { id: v.timeEntryId } });
    const enrollment = await tx.faceEnrollment.findUnique({ where: { userId: v.userId } });
    const currentLocation = checkLocation(v.workplace, v.latitude !== null && v.longitude !== null && v.locationAccuracyMeters !== null ? { latitude: v.latitude, longitude: v.longitude, accuracy: v.locationAccuracyMeters } : null);
    if (v.overallStatus !== 'VERIFIED' || v.expiresAt <= new Date() || !v.kioskStation.active || !v.workplace.active || currentLocation.status !== 'PASS' || v.faceStatus !== 'PASS' || v.livenessStatus !== 'PASS' || !enrollment?.active || enrollment.enrolledAt.getTime() !== v.enrollmentVersion?.getTime()) return fail('A fresh successful phone face and location check is required.', 'VERIFICATION_REQUIRED', 403);
    const now = new Date();
    const result = await recordClock(tx, { ...v, createdAt: now });
    await tx.clockVerification.update({ where: { id }, data: { timeEntryId: result.id, consumedAt: now } });
    await audit(tx, v.userId, v.userId, id, 'CLOCK_VERIFICATION', { event: 'PC_CLOCK_IN', timeEntryId: result.id });
    return result;
  }, { timeout: 15000 });
  res.status(201).json({ data: entry });
});
