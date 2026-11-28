import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Human } from '@vladmandic/human';
import { createRequire } from 'node:module';
import '@tensorflow/tfjs-backend-cpu';
import sharp from 'sharp';
import { prisma } from '../config/prisma.js';
import { clockConfig } from './config.js';
import { checkLiveness, cosineSimilarity, enrollmentCaptureIssue } from './policy.js';
import { AppError } from '../utils/errors.js';
export const MODEL_VERSION = 'human-3.3.6-faceres-v1';
let humanPromise: Promise<Human> | undefined;
let busy = false;
async function engine() {
  if (!humanPromise) humanPromise = (async () => {
    const root = path.resolve(clockConfig().CLOCK_FACE_MODEL_PATH ?? 'node_modules/@vladmandic/human/models');
    const require = createRequire(import.meta.url);
    const { Human: HumanConstructor } = require(path.join(path.dirname(require.resolve('@vladmandic/human')), 'human.node-wasm.js')) as { Human: typeof import('@vladmandic/human').Human };
    const h = new HumanConstructor({ backend: 'cpu', modelBasePath: 'bc-models/', cacheModels: false, debug: false,
      filter: { enabled: false }, face: { enabled: true, detector: { maxDetected: 2, rotation: true, skipFrames: 0, skipTime: 0 }, mesh: { enabled: true }, description: { enabled: true, skipFrames: 0, skipTime: 0 }, iris: { enabled: false }, emotion: { enabled: false }, antispoof: { enabled: false }, liveness: { enabled: false } },
      body: { enabled: false }, hand: { enabled: false }, object: { enabled: false }, gesture: { enabled: false } });
    h.tf.io.registerLoadRouter((url: string | string[]) => {
      if (typeof url !== 'string' || !url.startsWith('bc-models/')) return null;
      return { load: async () => {
        const model = JSON.parse(await readFile(path.join(root, path.basename(url)), 'utf8'));
        const weights: Uint8Array[] = [];
        for (const group of model.weightsManifest) for (const file of group.paths) weights.push(await readFile(path.join(root, path.basename(file))));
        const data = Buffer.concat(weights);
        // Preserve named outputs, including the intermediate face embedding.
        return { modelTopology: model.modelTopology, signature: model.signature, format: model.format, generatedBy: model.generatedBy,
          weightSpecs: model.weightsManifest.flatMap((g: { weights: unknown[] }) => g.weights), weightData: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer };
      } };
    });
    await h.load();
    if (h.models.list().some(m => !m.loaded)) throw new Error('Face models failed to load');
    return h;
  })().catch(error => { humanPromise = undefined; throw error; });
  return humanPromise;
}
export function encryptTemplate(template: number[][], userId: string) {
  const key = clockConfig().CLOCK_FACE_ENCRYPTION_KEY;
  if (!key) throw new AppError(503, 'FACE_UNAVAILABLE', 'Face verification is not configured. Request a supervisor exception.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from(`${userId}:${MODEL_VERSION}`));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(template)), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(b => b.toString('base64')).join('.');
}
function decryptTemplate(value: string, userId: string): number[][] {
  const key = clockConfig().CLOCK_FACE_ENCRYPTION_KEY;
  if (!key) throw new Error('Face verification unavailable');
  const [iv, tag, ciphertext] = value.split('.').map(s => Buffer.from(s, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  decipher.setAAD(Buffer.from(`${userId}:${MODEL_VERSION}`));
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString());
}
export async function analyze(frames: string[]) {
  if (busy) throw new AppError(503, 'FACE_BUSY', 'Face verification is busy. Please try again.');
  busy = true;
  try {
    const h = await engine();
    const results: { embedding: number[]; yaw: number }[] = [];
    for (const frame of frames) {
      const decoded = Buffer.from(frame.split(',')[1], 'base64');
      const { data, info } = await sharp(decoded, { limitInputPixels: 640 * 640 }).resize(480, 640, { fit: 'inside', withoutEnlargement: true }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
      const tensor = h.tf.tensor3d(new Uint8Array(data), [info.height, info.width, 3], 'int32');
      try {
        const result = await h.detect(tensor);
        const face = result.face[0];
        if (result.face.length !== 1 || !face.embedding?.length || !face.rotation || face.faceScore < 0.8) throw new Error('A single clear face is required');
        results.push({ embedding: [...face.embedding], yaw: face.rotation.angle.yaw });
      } finally { tensor.dispose(); }
    }
    return results;
  } finally { busy = false; }
}
export async function enrollFace(userId: string, frames: string[], challenge: string) {
  const existing = await prisma.faceEnrollment.findUnique({ where: { userId } });
  if (existing?.active) throw new AppError(409, 'ENROLLMENT_ACTIVE', 'Ask a supervisor to deactivate your existing enrollment before replacing it.');
  if (!clockConfig().CLOCK_FACE_ENCRYPTION_KEY) throw new AppError(503, 'FACE_UNAVAILABLE', 'Face verification is not configured.');
  let samples;
  try { samples = await analyze(frames); } catch { throw new AppError(400, 'FACE_CAPTURE_FAILED', 'We could not process your face. Try again or request an exception.'); }
  if (!checkLiveness(challenge, samples.map(s => s.yaw))) throw new AppError(400, 'LIVENESS_FAILED', 'Follow the head-turn challenge and try again.');
  const captureIssue = enrollmentCaptureIssue(samples, clockConfig().CLOCK_FACE_MATCH_THRESHOLD);
  if (captureIssue) throw new AppError(400, 'FACE_MISMATCH', captureIssue);
  const encryptedTemplate = encryptTemplate(samples.map(s => s.embedding), userId);
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const current = await tx.faceEnrollment.findUnique({ where: { userId } });
    if (current?.active) throw new AppError(409, 'ENROLLMENT_ACTIVE', 'Enrollment is already active.');
    await tx.faceEnrollment.upsert({ where: { userId }, create: { userId, encryptedTemplate, modelVersion: MODEL_VERSION }, update: { encryptedTemplate, modelVersion: MODEL_VERSION, enrolledAt: new Date(), active: false } });
    await tx.auditLog.create({ data: { actorUserId: userId, targetUserId: userId, action: 'FACE_ENROLLED', metadata: { event: 'PENDING_ACTIVATION', modelVersion: MODEL_VERSION } } });
  });
}
export async function verifyFaceFrames(userId: string, frames: string[], challenge: string) {
  const unavailable = { faceStatus: 'NOT_AVAILABLE' as const, livenessStatus: 'UNCERTAIN' as const, faceMatchScore: null };
  if (frames.length !== 3) return unavailable;
  const enrollment = await prisma.faceEnrollment.findUnique({ where: { userId } });
  if (!enrollment?.active || enrollment.modelVersion !== MODEL_VERSION) return unavailable;
  try {
    const templates = decryptTemplate(enrollment.encryptedTemplate, userId);
    const samples = await analyze(frames);
    const score = Math.min(...samples.map(s => Math.max(...templates.map(t => cosineSimilarity(s.embedding, t)))));
    return { faceStatus: score >= clockConfig().CLOCK_FACE_MATCH_THRESHOLD ? 'PASS' as const : 'FAIL' as const,
      livenessStatus: checkLiveness(challenge, samples.map(s => s.yaw)) ? 'PASS' as const : 'FAIL' as const, faceMatchScore: score };
  } catch { return { faceStatus: 'UNCERTAIN' as const, livenessStatus: 'UNCERTAIN' as const, faceMatchScore: null }; }
}
