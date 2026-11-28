import { createHash, randomBytes } from 'node:crypto';
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export type Location = { latitude: number; longitude: number; accuracy: number };
export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function checkLocation(workplace: { latitude: number; longitude: number; radiusMeters: number; maxLocationAccuracyMeters: number }, point?: Location | null) {
  if (!point) return { status: 'NOT_AVAILABLE' as const, distance: null };
  const distance = distanceMeters(workplace, point);
  if (point.accuracy > workplace.maxLocationAccuracyMeters) return { status: 'UNCERTAIN' as const, distance };
  if (distance - point.accuracy > workplace.radiusMeters) return { status: 'FAIL' as const, distance };
  if (distance + point.accuracy > workplace.radiusMeters) return { status: 'UNCERTAIN' as const, distance };
  return { status: 'PASS' as const, distance };
}
// These coarse pose checks are a challenge-response heuristic, not certified anti-spoofing.
export function checkLiveness(challenge: string, yaw: number[]) {
  if (yaw.length !== 3 || yaw.some(x => !Number.isFinite(x))) return false;
  return Math.abs(yaw[0]) < 0.15 && Math.abs(yaw[2]) < 0.15 &&
    (challenge === 'TURN_LEFT' ? yaw[1] < -0.22 : yaw[1] > 0.22);
}
export function cosineSimilarity(a: number[], b: number[]) {
  if (!a.length || a.length !== b.length || [...a, ...b].some(x => !Number.isFinite(x))) return 0;
  const norm = Math.hypot(...a) * Math.hypot(...b);
  return norm ? a.reduce((sum, x, i) => sum + x * b[i], 0) / norm : 0;
}

// Explain enrollment rejection without exposing descriptors or weakening the match threshold.
export function enrollmentCaptureIssue(samples: { embedding: number[]; yaw: number }[], threshold: number): string | null {
  if (samples.length !== 3) return 'Capture all three poses before registering.';
  if (Math.abs(samples[1].yaw) > 0.6) return 'The second pose turns too far to the side. Turn only slightly (about 15–25 degrees), keeping both eyes visible.';
  if (cosineSimilarity(samples[2].embedding, samples[0].embedding) < threshold) return 'The final front-facing pose did not match the first closely enough. Keep the phone still, use even lighting, and face straight ahead for captures 1 and 3.';
  if (cosineSimilarity(samples[1].embedding, samples[0].embedding) < threshold) return 'The head-turn pose did not match your front-facing pose closely enough. Keep the phone still and turn your head only slightly (about 15–25 degrees), with both eyes visible.';
  return null;
}
