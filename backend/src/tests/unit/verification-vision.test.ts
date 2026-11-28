import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
vi.mock('../../config/prisma.js', () => ({ prisma: { faceEnrollment: { findUnique: vi.fn(async () => null) } } }));
import { analyze, encryptTemplate, verifyFaceFrames } from '../../verification/vision.js';
import { cosineSimilarity } from '../../verification/policy.js';
describe('server face engine', () => {
  it('rejects missing enrollment without trusting browser claims', async () => {
    const result = await verifyFaceFrames('employee', ['a', 'b', 'c'], 'TURN_LEFT');
    expect(result.faceStatus).toBe('NOT_AVAILABLE');
  });
  it('encrypts templates with unique authenticated ciphertext', () => {
    process.env.CLOCK_FACE_ENCRYPTION_KEY = 'a'.repeat(64);
    const a = encryptTemplate([[1, 0]], 'employee');
    expect(a).not.toContain('[1,0]');
    expect(a).not.toBe(encryptTemplate([[1, 0]], 'employee'));
    delete process.env.CLOCK_FACE_ENCRYPTION_KEY;
  });
  it('extracts a finite identity descriptor from the bundled sample face', async () => {
    // Library demonstration image; never uses employee camera captures.
    const jpeg = await sharp('node_modules/@vladmandic/human/assets/screenshot-facedetect.jpg')
      .extract({ left: 7, top: 345, width: 150, height: 150 }).resize(320, 320).jpeg().toBuffer();
    const samples = await analyze([`data:image/jpeg;base64,${jpeg.toString('base64')}`]);
    expect(samples).toHaveLength(1);
    expect(samples[0].embedding).toHaveLength(1024);
    expect(samples[0].embedding.every(Number.isFinite)).toBe(true);
    expect(Math.hypot(...samples[0].embedding)).toBeGreaterThan(0);
    expect(Number.isFinite(samples[0].yaw)).toBe(true);
  }, 60000);
  it('loads local model weights and rejects a frame with no face', async () => {
    const jpeg = await sharp({ create: { width: 320, height: 320, channels: 3, background: '#000000' } }).jpeg().toBuffer();
    await expect(analyze([`data:image/jpeg;base64,${jpeg.toString('base64')}`])).rejects.toThrow('A single clear face is required');
  }, 60000);
  it('keeps the same identity across JPEG quality and brightness changes', async () => {
    const crop = await sharp('node_modules/@vladmandic/human/assets/screenshot-facedetect.jpg')
      .extract({ left: 7, top: 345, width: 150, height: 150 }).resize(480, 480).toBuffer();
    const frames = await Promise.all([1, 0.85, 1.1].map(async brightness => {
      const jpeg = await sharp(crop).modulate({ brightness }).jpeg({ quality: 80 }).toBuffer();
      return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
    }));
    const samples = await analyze(frames);
    expect(cosineSimilarity(samples[0].embedding, samples[1].embedding)).toBeGreaterThan(0.8);
    expect(cosineSimilarity(samples[0].embedding, samples[2].embedding)).toBeGreaterThan(0.8);
  }, 60000);
});
