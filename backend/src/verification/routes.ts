import { phoneRoutes, pcRoutes } from './pc.js';
import { Router } from 'express';
import { z, ZodError } from 'zod';
import { AppError } from '../utils/errors.js';
import type { ErrorRequestHandler } from 'express';
import QRCode from 'qrcode';
import { prisma } from '../config/prisma.js';
import { authenticate } from '../middleware/authenticate.js';
import { clockConfig } from './config.js';
import { checkLocation, newToken, tokenHash } from './policy.js';
import { audit, begin, complete, fail, owned, requestException, review } from './service.js';
import { enrollFace } from './vision.js';

export const verificationRoutes = Router();
verificationRoutes.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
const limits = new Map<string, { count: number; until: number }>();
verificationRoutes.use((req, _res, next) => {
  const key = req.ip ?? 'unknown';
  const now = Date.now();
  if (limits.size > 10000) for (const [k, v] of limits) if (v.until < now) limits.delete(k);
  const v = limits.get(key);
  if (!v || v.until < now) limits.set(key, { count: 1, until: now + 60000 });
  else if (++v.count > 120) return fail('Too many verification requests. Please try again shortly.', 'RATE_LIMITED', 429);
  next();
});
verificationRoutes.post('/kiosk/qr-session', async (req, res) => {
  const credential = req.header('x-kiosk-credential');
  if (!credential || credential.length > 200) return fail('Kiosk authorization required.', 'UNAUTHORIZED', 401);
  const station = await prisma.kioskStation.findUnique({ where: { credentialHash: tokenHash(credential) }, include: { workplace: true } });
  if (!station?.active || !station.workplace.active) return fail('Kiosk authorization required.', 'UNAUTHORIZED', 401);
  if (clockConfig().CLOCK_PC_VERIFICATION_REQUIRED === 'true') {
    res.json({ data: { qr: '', verificationPath: '/', expiresAt: new Date(Date.now() + 180000), workplace: station.workplace.name, pcVerificationRequired: true } });
    return;
  }
  const token = newToken();
  const expiresAt = new Date(Date.now() + 30000);
  await prisma.$transaction([
    prisma.qrSession.create({ data: { tokenHash: tokenHash(token), kioskStationId: station.id, expiresAt } }),
    prisma.kioskStation.update({ where: { id: station.id }, data: { lastSeenAt: new Date() } }),
  ]);
  // Fragment tokens never enter HTTP access logs or Referer headers.
  const url = new URL('/verify-clock', clockConfig().CLOCK_PUBLIC_URL);
  url.hash = new URLSearchParams({ token }).toString();
  res.json({ data: { qr: await QRCode.toDataURL(url.toString(), { width: 320 }), verificationPath: url.pathname + url.hash, expiresAt, workplace: station.workplace.name } });
});
verificationRoutes.use(phoneRoutes);
verificationRoutes.use(authenticate);
verificationRoutes.use(async (req, _res, next) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { isActive: true, role: true } });
  if (!user?.isActive) return fail('Account is inactive.', 'FORBIDDEN', 403);
  req.user!.role = user.role; // Re-check role; a stale JWT must not retain admin privileges.
  next();
});
verificationRoutes.use(pcRoutes);
const id = z.string().uuid();
const frames = z.array(z.string().max(180000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)).length(3);
const location = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100000) }).strict().nullable();
const reason = z.string().trim().min(10).max(1000);
verificationRoutes.post('/verification/start', async (req, res) => {
  const body = z.object({ token: z.string().min(40).max(100), attemptId: id }).strict().parse(req.body);
  const v = await begin(req.user!.id, body.token, body.attemptId);
  res.json({ data: { id: v.id, action: v.action, challenge: v.challenge, expiresAt: v.expiresAt, workplace: v.workplace.name, overallStatus: v.overallStatus } });
});
verificationRoutes.post('/verification/location', async (req, res) => {
  const body = z.object({ verificationId: id, location }).strict().parse(req.body);
  const v = await owned(req.user!.id, body.verificationId);
  if (v.expiresAt <= new Date() || !v.kioskStation.active || !v.workplace.active) return fail('Scan a new office QR before checking location.');
  const result = checkLocation(v.workplace, body.location);
  const saved = await prisma.clockVerification.updateMany({ where: { id: v.id, overallStatus: 'PENDING' }, data: {
    latitude: body.location?.latitude ?? null, longitude: body.location?.longitude ?? null,
    locationAccuracyMeters: body.location?.accuracy ?? null, distanceMeters: result.distance, locationStatus: result.status,
  } });
  if (!saved.count) return fail('This verification attempt has already been completed.');
  res.json({ data: { status: result.status, accuracy: body.location?.accuracy ?? null } });
});
verificationRoutes.post('/time/verify-and-clock', async (req, res) => {
  if (clockConfig().CLOCK_PC_VERIFICATION_REQUIRED === 'true') return fail('Complete face verification on your phone, then clock in on the PC.', 'FORBIDDEN', 403);
  const body = z.object({ verificationId: id, location, frames: frames.or(z.array(z.string()).length(0)) }).strict().parse(req.body);
  const v = await complete(req.user!.id, body.verificationId, body.location, body.frames);
  res.json({ data: { id: v.id, overallStatus: v.overallStatus, locationStatus: v.locationStatus, faceStatus: v.faceStatus, livenessStatus: v.livenessStatus, locationAccuracyMeters: v.locationAccuracyMeters } });
});
verificationRoutes.post('/verification/exception', async (req, res) => {
  if (clockConfig().CLOCK_PC_VERIFICATION_REQUIRED === 'true') return fail('Contact your supervisor for a timesheet correction.', 'FORBIDDEN', 403);
  const body = z.object({ verificationId: id, reason }).strict().parse(req.body);
  const v = await requestException(req.user!.id, body.verificationId, body.reason);
  res.json({ data: { id: v.id, overallStatus: v.overallStatus } });
});
verificationRoutes.get('/verification/face', async (req, res) => {
  const face = await prisma.faceEnrollment.findUnique({ where: { userId: req.user!.id }, select: { active: true, enrolledAt: true, modelVersion: true } });
  res.json({ data: face });
});
verificationRoutes.post('/verification/face', async (req, res) => {
  const body = z.object({ verificationId: id, frames }).strict().parse(req.body);
  const v = await owned(req.user!.id, body.verificationId);
  if (v.overallStatus !== 'PENDING' || v.expiresAt <= new Date() || !v.kioskStation.active || !v.workplace.active) return fail('Scan a new office QR before enrollment.');
  await enrollFace(req.user!.id, body.frames, v.challenge);
  res.json({ data: { active: false, message: 'Face captured. A supervisor must confirm your identity and activate enrollment.' } });
});
verificationRoutes.use('/verification/admin', (req, _res, next) => {
  if (req.user!.role !== 'ADMIN') return fail('Administrator access required.', 'FORBIDDEN', 403);
  next();
});
const workplace = z.object({ name: z.string().trim().min(1).max(120), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), radiusMeters: z.number().min(5).max(500).default(50), maxLocationAccuracyMeters: z.number().min(1).max(200).default(30), active: z.boolean().default(true) }).strict();
verificationRoutes.get('/verification/admin/config', async (_req, res) => {
  const [workplaces, stations, enrollments] = await Promise.all([
    prisma.workplace.findMany(),
    prisma.kioskStation.findMany({ select: { id: true, name: true, workplaceId: true, active: true, lastSeenAt: true } }),
    prisma.faceEnrollment.findMany({ select: { userId: true, active: true, enrolledAt: true, user: { select: { firstName: true, lastName: true } } } }),
  ]);
  res.json({ data: { workplaces, stations, enrollments } });
});
verificationRoutes.post('/verification/admin/workplaces', async (req, res) => {
  const body = z.object({ id: id.optional(), configuration: workplace }).strict().parse(req.body);
  const result = await prisma.$transaction(async tx => {
    const w = body.id ? await tx.workplace.update({ where: { id: body.id }, data: body.configuration }) : await tx.workplace.create({ data: body.configuration });
    await audit(tx, req.user!.id, req.user!.id, w.id, 'WORKPLACE_CONFIGURED', { event: body.id ? 'UPDATED' : 'CREATED' });
    return w;
  });
  res.json({ data: result });
});
verificationRoutes.post('/verification/admin/stations', async (req, res) => {
  const body = z.object({ workplaceId: id, name: z.string().trim().min(1).max(120) }).strict().parse(req.body);
  const credential = newToken();
  const station = await prisma.$transaction(async tx => {
    const s = await tx.kioskStation.create({ data: { ...body, credentialHash: tokenHash(credential) } });
    await audit(tx, req.user!.id, req.user!.id, s.id, 'KIOSK_REGISTERED', { event: 'CREATED' });
    return s;
  });
  res.json({ data: { id: station.id, credential } }); // One-time provisioning only; never included in list responses.
});
verificationRoutes.post('/verification/admin/stations/:id/deactivate', async (req, res) => {
  const stationId = id.parse(req.params.id);
  await prisma.$transaction(async tx => {
    await tx.kioskStation.update({ where: { id: stationId }, data: { active: false } });
    await audit(tx, req.user!.id, req.user!.id, stationId, 'KIOSK_REGISTERED', { event: 'DEACTIVATED' });
  });
  res.json({ data: { active: false } });
});
verificationRoutes.post('/verification/admin/enrollments/:id', async (req, res) => {
  const userId = id.parse(req.params.id);
  const body = z.object({ active: z.boolean(), reason }).strict().parse(req.body);
  if (userId === req.user!.id) return fail('Another supervisor must approve your enrollment.', 'FORBIDDEN', 403);
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    await tx.faceEnrollment.update({ where: { userId }, data: { active: body.active } });
    await audit(tx, req.user!.id, userId, userId, 'FACE_ENROLLED', { active: body.active, reason: body.reason });
  });
  res.json({ data: { active: body.active } });
});
verificationRoutes.get('/verification/admin/reviews', async (req, res) => {
  const query = z.object({ skip: z.coerce.number().int().min(0).default(0) }).parse(req.query);
  const rows = await prisma.clockVerification.findMany({ take: 50, skip: query.skip, orderBy: { createdAt: 'desc' }, include: { user: { select: { firstName: true, lastName: true, employeeId: true } }, workplace: { select: { name: true } } } });
  res.json({ data: rows.map(({ pcSessionHash: _pc, phoneTokenHash: _phone, ...row }) => row) });
});
verificationRoutes.post('/verification/admin/reviews/:id', async (req, res) => {
  const body = z.object({ approve: z.boolean(), reason }).strict().parse(req.body);
  res.json({ data: await review(req.user!.id, id.parse(req.params.id), body.approve, body.reason) });
});
verificationRoutes.post('/verification/admin/reviews/:id/flag', async (req, res) => {
  const body = z.object({ reason }).strict().parse(req.body);
  const verificationId = id.parse(req.params.id);
  await prisma.$transaction(async tx => {
    const v = await tx.clockVerification.update({ where: { id: verificationId }, data: { flagged: true } });
    await audit(tx, req.user!.id, v.userId, v.id, 'VERIFICATION_REVIEW', { event: 'FLAGGED', reason: body.reason });
  });
  res.json({ data: { flagged: true } });
});

// Never pass raw evidence, token validation errors, or Prisma arguments to generic logging.
const verificationErrors: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof AppError) return next(error);
  if (error instanceof ZodError) { res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Check the required verification fields and try again.' } }); return; }
  console.error('Clock verification operation failed (details suppressed to protect evidence).');
  res.status(503).json({ error: { code: 'VERIFICATION_UNAVAILABLE', message: 'Verification is temporarily unavailable. Please retry or contact your supervisor.' } });
};
verificationRoutes.use(verificationErrors);
