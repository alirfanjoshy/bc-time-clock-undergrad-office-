import QRCode from 'qrcode';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
vi.mock('../../verification/vision.js', () => ({
  enrollFace: vi.fn(),
  verifyFaceFrames: vi.fn(async () => ({ faceStatus: 'PASS', livenessStatus: 'PASS', faceMatchScore: 0.95 })),
}));
import { verifyFaceFrames } from '../../verification/vision.js';
import { prisma } from '../../config/prisma.js';
import { createApp } from '../../app.js';
import { signAccessToken } from '../../utils/tokens.js';
import { newToken, tokenHash } from '../../verification/policy.js';
import { cleanupVerificationEvidence } from '../../verification/cleanup.js';
const db = process.env.CLOCK_TEST_DATABASE_URL;
const suite = db ? describe : describe.skip;
suite('clock verification with real PostgreSQL transactions', () => {
  const app = createApp();
  let userId: string, adminId: string, token: string, adminToken: string, workplaceId: string, stationId: string, qrToken: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });
  const point = { latitude: 40, longitude: -73, accuracy: 5 };
  beforeAll(() => {
    const url = new URL(db!);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/bc_verification_test') throw new Error('Use only the disposable local bc_verification_test database.');
    process.env.CLOCK_VERIFICATION_REQUIRED = 'true';
  });
  beforeEach(async () => {
    process.env.CLOCK_PC_VERIFICATION_REQUIRED = 'false';
    vi.mocked(verifyFaceFrames).mockResolvedValue({ faceStatus: 'PASS', livenessStatus: 'PASS', faceMatchScore: 0.95 });
    const department = await prisma.department.create({ data: { name: `verification-test-${randomUUID()}` } });
    const user = await prisma.user.create({ data: { firstName: 'Test', lastName: 'Employee', email: `${randomUUID()}@example.test`, passwordHash: 'not-a-password', departmentId: department.id } });
    const admin = await prisma.user.create({ data: { firstName: 'Test', lastName: 'Supervisor', email: `${randomUUID()}@example.test`, passwordHash: 'not-a-password', departmentId: department.id, role: 'ADMIN' } });
    userId = user.id; adminId = admin.id;
    token = signAccessToken({ sub: user.id, email: user.email, role: user.role });
    adminToken = signAccessToken({ sub: admin.id, email: admin.email, role: admin.role });
    const w = await prisma.workplace.create({ data: { name: 'Test office', latitude: 40, longitude: -73 } });
    workplaceId = w.id;
    const station = await prisma.kioskStation.create({ data: { name: 'Test PC', workplaceId, credentialHash: tokenHash(newToken()) } });
    stationId = station.id; qrToken = newToken();
    await prisma.qrSession.create({ data: { tokenHash: tokenHash(qrToken), kioskStationId: stationId, expiresAt: new Date(Date.now() + 30000) } });
    await prisma.faceEnrollment.create({ data: { userId, active: true, encryptedTemplate: 'test-only', modelVersion: 'test' } });
  });
  afterAll(async () => { delete process.env.CLOCK_VERIFICATION_REQUIRED; delete process.env.CLOCK_PC_VERIFICATION_REQUIRED; await prisma.$disconnect(); });
  async function start(attemptId = randomUUID()) {
    return request(app).post('/api/verification/start').set(auth()).send({ token: qrToken, attemptId });
  }
  async function complete(id: string, location: unknown = point) {
    return request(app).post('/api/time/verify-and-clock').set(auth()).send({ verificationId: id, location, frames: [] });
  }
  async function pending() {
    const started = await start();
    const id = started.body.data.id;
    const response = await request(app).post('/api/verification/exception').set(auth()).send({ verificationId: id, reason: 'Camera permission is unavailable.' });
    expect(response.status).toBe(200);
    return id;
  }
  it('authorizes kiosk QR generation with a hashed station credential', async () => {
    expect((await request(app).post('/api/kiosk/qr-session').send({})).status).toBe(401);
    const credential = newToken();
    await prisma.kioskStation.update({ where: { id: stationId }, data: { credentialHash: tokenHash(credential) } });
    const response = await request(app).post('/api/kiosk/qr-session').set('x-kiosk-credential', credential).send({});
    expect(response.status).toBe(200);
    expect(response.body.data.qr).toMatch(/^data:image\/png;base64,/);
    expect(response.text).not.toContain(credential);
    expect(new Date(response.body.data.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(30000);
  });
  it('checks location before capture and preserves the evidence through exception review', async () => {
    const a = await start();
    const id = a.body.data.id;
    const location = await request(app).post('/api/verification/location').set(auth()).send({ verificationId: id, location: { ...point, accuracy: 120 } });
    expect(location.body.data.status).toBe('UNCERTAIN');
    await request(app).post('/api/verification/exception').set(auth()).send({ verificationId: id, reason: 'Indoor GPS accuracy is too poor.' });
    const rejected = await request(app).post(`/api/verification/admin/reviews/${id}`).set(adminAuth()).send({ approve: false, reason: 'Employee was not physically present.' });
    expect(rejected.body.data.locationAccuracyMeters).toBe(120);
    expect(rejected.body.data.overallStatus).toBe('REJECTED');
    expect(await prisma.timeEntry.count({ where: { userId } })).toBe(0);
    expect((await request(app).post(`/api/verification/admin/reviews/${id}`).set(adminAuth()).send({ approve: true, reason: 'Attempt at a second review decision.' })).status).toBe(409);
  });
  it('accepts valid QR and allows multiple employees to scan it', async () => {
    expect((await start()).status).toBe(200);
    expect((await request(app).post('/api/verification/start').set(adminAuth()).send({ token: qrToken, attemptId: randomUUID() })).status).toBe(200);
  });
  it('rejects expired QR', async () => {
    await prisma.qrSession.updateMany({ where: { kioskStationId: stationId }, data: { expiresAt: new Date(0) } });
    expect((await start()).body.error.code).toBe('QR_EXPIRED');
  });
  it('rejects tampered QR', async () => { qrToken = newToken(); expect((await start()).status).toBe(400); });
  it('rejects inactive kiosk', async () => {
    await prisma.kioskStation.update({ where: { id: stationId }, data: { active: false } });
    expect((await start()).status).toBe(400);
  });
  it('makes start and concurrent final submissions idempotent', async () => {
    const key = randomUUID();
    const a = await start(key); const b = await start(key);
    expect(a.body.data.id).toBe(b.body.data.id);
    const responses = await Promise.all([complete(a.body.data.id), complete(a.body.data.id)]);
    expect(responses.every(r => r.status === 200 && r.body.data.overallStatus === 'VERIFIED')).toBe(true);
    expect(await prisma.timeEntry.count({ where: { userId } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { actorUserId: userId, action: 'CLOCK_VERIFICATION' } })).toBe(1);
  });
  it('rejects duplicate clock-in from separate attempts', async () => {
    const a = await start(); const b = await start();
    expect((await complete(a.body.data.id)).status).toBe(200);
    expect((await complete(b.body.data.id)).status).toBe(409);
    expect(await prisma.timeEntry.count({ where: { userId, clockOut: null } })).toBe(1);
  });
  it('uses the same verified workflow for clock-out', async () => {
    const a = await start(); await complete(a.body.data.id);
    const b = await start(); expect(b.body.data.action).toBe('CLOCK_OUT');
    expect((await complete(b.body.data.id)).body.data.overallStatus).toBe('VERIFIED');
    expect(await prisma.timeEntry.count({ where: { userId, clockOut: null } })).toBe(0);
  });
  it('does not allow employee B to submit employee A’s attempt or provide employeeId', async () => {
    const a = await start();
    expect((await request(app).post('/api/time/verify-and-clock').set(adminAuth()).send({ verificationId: a.body.data.id, location: point, frames: [] })).status).toBe(404);
    expect((await request(app).post('/api/time/verify-and-clock').set(auth()).send({ verificationId: a.body.data.id, employeeId: adminId, location: point, frames: [] })).status).toBe(400);
  });
  it.each([
    ['outside', { latitude: 41, longitude: -73, accuracy: 5 }, 'FAIL'],
    ['poor accuracy', { ...point, accuracy: 120 }, 'UNCERTAIN'],
    ['unavailable', null, 'NOT_AVAILABLE'],
  ])('rejects automatic attendance when location is %s', async (_name, location, status) => {
    const a = await start(); const result = await complete(a.body.data.id, location);
    expect(result.body.data.locationStatus).toBe(status);
    expect(result.body.data.overallStatus).toBe('REJECTED');
    expect(await prisma.timeEntry.count({ where: { userId } })).toBe(0);
  });
  it.each(['FAIL', 'NOT_AVAILABLE'] as const)('rejects face mismatch or missing enrollment: %s', async faceStatus => {
    vi.mocked(verifyFaceFrames).mockResolvedValue(faceStatus === 'NOT_AVAILABLE' ? { faceStatus, livenessStatus: 'UNCERTAIN', faceMatchScore: null } : { faceStatus, livenessStatus: 'PASS', faceMatchScore: 0 });
    const a = await start(); expect((await complete(a.body.data.id)).body.data.overallStatus).toBe('REJECTED');
  });
  it('rejects liveness failure', async () => {
    vi.mocked(verifyFaceFrames).mockResolvedValue({ faceStatus: 'PASS', livenessStatus: 'FAIL', faceMatchScore: 0.95 });
    const a = await start(); expect((await complete(a.body.data.id)).body.data.overallStatus).toBe('REJECTED');
  });
  it('records supervisor exception approval at requested time with audit trail', async () => {
    const id = await pending();
    const original = await prisma.clockVerification.findUniqueOrThrow({ where: { id } });
    const response = await request(app).post(`/api/verification/admin/reviews/${id}`).set(adminAuth()).send({ approve: true, reason: 'Employee physically present; camera unavailable.' });
    expect(response.body.data.overallStatus).toBe('EXCEPTION_APPROVED');
    const entry = await prisma.timeEntry.findFirstOrThrow({ where: { userId } });
    expect(entry.clockIn).toEqual(original.createdAt);
    expect(response.body.data.faceStatus).toBe('NOT_AVAILABLE');
    expect(await prisma.auditLog.count({ where: { actorUserId: adminId, action: 'VERIFICATION_REVIEW' } })).toBe(1);
  });
  it('prevents employees from approving exceptions', async () => {
    const id = await pending();
    expect((await request(app).post(`/api/verification/admin/reviews/${id}`).set(auth()).send({ approve: true, reason: 'I am here at the office.' })).status).toBe(403);
  });
  it('rechecks current admin role rather than trusting stale JWT claims', async () => {
    await prisma.user.update({ where: { id: adminId }, data: { role: 'EMPLOYEE' } });
    expect((await request(app).get('/api/verification/admin/config').set(adminAuth())).status).toBe(403);
  });
  it('blocks legacy endpoints when enforcement is enabled', async () => {
    expect((await request(app).post('/api/time/clock-in').set(auth()).send({})).status).toBe(403);
    expect((await request(app).post('/api/time/clock-out').set(auth()).send({})).status).toBe(403);
  });
  it('does not return biometric templates in profile or admin configuration', async () => {
    const profile = await request(app).get('/api/verification/face').set(auth());
    const config = await request(app).get('/api/verification/admin/config').set(adminAuth());
    expect(profile.text + config.text).not.toContain('encryptedTemplate');
    expect(profile.text + config.text).not.toContain('credentialHash');
  });
  it('cleans evidence without deleting attendance or audit records', async () => {
    const a = await start(); await complete(a.body.data.id);
    await prisma.clockVerification.update({ where: { id: a.body.data.id }, data: { createdAt: new Date(Date.now() - 40 * 86400000) } });
    await cleanupVerificationEvidence();
    const v = await prisma.clockVerification.findUniqueOrThrow({ where: { id: a.body.data.id } });
    expect(v.latitude).toBeNull(); expect(v.locationStatus).toBe('PASS');
    expect(await prisma.timeEntry.count({ where: { userId } })).toBe(1);
  });
  describe('personal PC QR with phone-only verification', () => {
    const pcSecret = 'p'.repeat(64);
    const frames = Array(3).fill('data:image/jpeg;base64,AAAA');
    async function startPc() {
      process.env.CLOCK_PC_VERIFICATION_REQUIRED = 'true';
      const credential = newToken();
      await prisma.kioskStation.update({ where: { id: stationId }, data: { credentialHash: tokenHash(credential) } });
      const spy = vi.spyOn(QRCode, 'toDataURL');
      const result = await request(app).post('/api/verification/pc/start').set(auth()).set('x-pc-session', pcSecret).send({ credential });
      expect(result.status).toBe(200);
      const url = new URL(String(spy.mock.calls.at(-1)![0]));
      spy.mockRestore();
      expect(url.pathname).toBe('/face-check');
      return { id: result.body.data.id as string, phone: new URLSearchParams(url.hash.slice(1)).get('token')! };
    }
    const phoneComplete = (phone: string, location: unknown = point) => request(app).post('/api/verification/phone/complete').set('x-face-token', phone).send({ location, frames });
    const consume = (id: string, secret = pcSecret) => request(app).post(`/api/verification/pc/${id}/clock-in`).set(auth()).set('x-pc-session', secret).send({});
    it('verifies on phone without recording attendance, then clocks in exactly once on the bound PC', async () => {
      const v = await startPc();
      expect((await consume(v.id)).status).toBe(403);
      const result = await phoneComplete(v.phone);
      expect(result.body.data.status).toBe('VERIFIED');
      expect(await prisma.timeEntry.count({ where: { userId } })).toBe(0);
      expect((await request(app).get(`/api/verification/pc/${v.id}`).set(auth()).set('x-pc-session', pcSecret)).body.data.status).toBe('VERIFIED');
      const responses = await Promise.all([consume(v.id), consume(v.id)]);
      expect(responses.map(r => r.status)).toEqual([201, 201]);
      expect(responses[0].body.data.id).toBe(responses[1].body.data.id);
      expect(await prisma.timeEntry.count({ where: { userId } })).toBe(1);
      expect((await phoneComplete(v.phone)).status).toBe(410);
    });
    it('rejects a different PC secret, user, missing authentication and forged phone token', async () => {
      const v = await startPc(); await phoneComplete(v.phone);
      expect((await consume(v.id, 'x'.repeat(64))).status).toBe(404);
      expect((await request(app).post(`/api/verification/pc/${v.id}/clock-in`).set(adminAuth()).set('x-pc-session', pcSecret).send({})).status).toBe(404);
      expect((await request(app).post(`/api/verification/pc/${v.id}/clock-in`).set('x-face-token', v.phone).send({})).status).toBe(401);
      expect((await phoneComplete(newToken())).status).toBe(410);
      expect(await prisma.timeEntry.count({ where: { userId } })).toBe(0);
    });
    it('expires old QR codes when a new personal QR is issued', async () => {
      const old = await startPc(); const latest = await startPc();
      expect((await phoneComplete(old.phone)).status).toBe(410);
      expect((await phoneComplete(latest.phone)).body.data.status).toBe('VERIFIED');
      expect((await consume(old.id)).status).toBe(403);
    });
    it('rejects expired approvals and inactive stations', async () => {
      const v = await startPc(); await phoneComplete(v.phone);
      await prisma.clockVerification.update({ where: { id: v.id }, data: { expiresAt: new Date(0) } });
      expect((await consume(v.id)).status).toBe(403);
      const next = await startPc(); await phoneComplete(next.phone);
      await prisma.kioskStation.update({ where: { id: stationId }, data: { active: false } });
      expect((await consume(next.id)).status).toBe(403);
    });
    it('rechecks enrollment and workplace location policy when the PC consumes approval', async () => {
      const v = await startPc(); await phoneComplete(v.phone);
      await prisma.faceEnrollment.update({ where: { userId }, data: { active: false } });
      expect((await consume(v.id)).status).toBe(403);
      await prisma.faceEnrollment.update({ where: { userId }, data: { active: true } });
      await prisma.workplace.update({ where: { id: workplaceId }, data: { latitude: 41 } });
      expect((await consume(v.id)).status).toBe(403);
    });
    it.each([
      ['outside workplace', { latitude: 41, longitude: -73, accuracy: 5 }],
      ['poor accuracy', { ...point, accuracy: 120 }],
    ])('does not unlock the PC for %s', async (_label, point) => {
      const v = await startPc();
      expect((await phoneComplete(v.phone, point)).body.data.status).toBe('REJECTED');
      expect((await consume(v.id)).status).toBe(403);
      expect(await prisma.timeEntry.count({ where: { userId } })).toBe(0);
    });
    it('blocks legacy attendance and exception bypasses while PC mode is enforced', async () => {
      const v = await startPc();
      expect((await request(app).post('/api/time/clock-in').set(auth()).send({})).status).toBe(403);
      expect((await complete(v.id)).status).toBe(403);
      expect((await request(app).post('/api/verification/exception').set(auth()).send({ verificationId: v.id, reason: 'Attempt to bypass phone checks.' })).status).toBe(403);
    });
    it('does not unlock for a face mismatch, failed head turn, or missing enrollment', async () => {
      for (const result of [
        { faceStatus: 'FAIL' as const, livenessStatus: 'PASS' as const, faceMatchScore: 0.1 },
        { faceStatus: 'PASS' as const, livenessStatus: 'FAIL' as const, faceMatchScore: 0.95 },
      ]) {
        const v = await startPc(); vi.mocked(verifyFaceFrames).mockResolvedValue(result);
        expect((await phoneComplete(v.phone)).body.data.status).toBe('REJECTED');
        expect((await consume(v.id)).status).toBe(403);
      }
      vi.mocked(verifyFaceFrames).mockResolvedValue({ faceStatus: 'PASS', livenessStatus: 'PASS', faceMatchScore: 0.95 });
      const v = await startPc();
      await prisma.faceEnrollment.update({ where: { userId }, data: { active: false } });
      expect((await phoneComplete(v.phone)).body.data.status).toBe('REJECTED');
    });
    it('requires workplace location and consent for enrollment without giving the phone attendance access', async () => {
      const v = await startPc();
      expect((await request(app).post('/api/verification/phone/enroll').set('x-face-token', v.phone).send({ frames, location: point })).status).toBe(400);
      expect((await request(app).post('/api/verification/phone/enroll').set('x-face-token', v.phone).send({ frames, location: { ...point, latitude: 41 }, consent: true })).status).toBe(400);
      expect(await prisma.timeEntry.count({ where: { userId } })).toBe(0);
    });
  });

});
