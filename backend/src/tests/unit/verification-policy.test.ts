import { describe, expect, it } from 'vitest';
import { checkLocation, distanceMeters, tokenHash, newToken, cosineSimilarity, checkLiveness, enrollmentCaptureIssue } from '../../verification/policy.js';
const office = { latitude: 40, longitude: -73, radiusMeters: 50, maxLocationAccuracyMeters: 30 };
describe('verification policy', () => {
  it('passes a precise position inside 50 m', () => expect(checkLocation(office, { ...office, accuracy: 5 }).status).toBe('PASS'));
  it('rejects a position clearly outside 50 m', () => expect(checkLocation(office, { latitude: 40.01, longitude: -73, accuracy: 5 }).status).toBe('FAIL'));
  it('marks poor GPS accuracy uncertain', () => expect(checkLocation(office, { ...office, accuracy: 120 }).status).toBe('UNCERTAIN'));
  it('marks boundary overlap uncertain', () => expect(checkLocation(office, { latitude: 40.0004, longitude: -73, accuracy: 20 }).status).toBe('UNCERTAIN'));
  it('supports unavailable location', () => expect(checkLocation(office, null).status).toBe('NOT_AVAILABLE'));
  it('calculates Haversine metres', () => expect(distanceMeters(office, { latitude: 40.001, longitude: -73 })).toBeCloseTo(111.195, 2));
  it('creates random tokens and tamper-sensitive hashes', () => { const token = newToken(); expect(token.length).toBeGreaterThan(40); expect(token).not.toBe(newToken()); expect(tokenHash(token)).not.toBe(tokenHash(token + 'a')); });
  it('matches face embeddings', () => expect(cosineSimilarity([1, 0], [1, 0])).toBe(1));
  it('rejects mismatched and invalid embeddings', () => { expect(cosineSimilarity([1, 0], [0, 1])).toBe(0); expect(cosineSimilarity([NaN], [1])).toBe(0); });
  it('passes a challenge with neutral start and end', () => expect(checkLiveness('TURN_LEFT', [0, -0.3, 0])).toBe(true));
  it('rejects static, wrong-direction, and incomplete challenges', () => { expect(checkLiveness('TURN_LEFT', [0, 0, 0])).toBe(false); expect(checkLiveness('TURN_RIGHT', [0, -0.3, 0])).toBe(false); expect(checkLiveness('TURN_LEFT', [0, -0.3])).toBe(false); });
});

describe('enrollment capture feedback', () => {
  const front = { embedding: [1, 0], yaw: 0 };
  it('accepts matching poses at the configured threshold', () => expect(enrollmentCaptureIssue([front, { ...front, yaw: -0.3 }, front], 0.8)).toBeNull());
  it('explains an excessive head turn', () => expect(enrollmentCaptureIssue([front, { ...front, yaw: -0.9 }, front], 0.8)).toContain('turns too far'));
  it('identifies a mismatched head-turn pose', () => expect(enrollmentCaptureIssue([front, { embedding: [0, 1], yaw: -0.3 }, front], 0.8)).toContain('head-turn pose'));
  it('identifies a mismatched final front pose', () => expect(enrollmentCaptureIssue([front, { ...front, yaw: -0.3 }, { embedding: [0, 1], yaw: 0 }], 0.8)).toContain('final front-facing'));
  it('rejects incomplete samples', () => expect(enrollmentCaptureIssue([front], 0.8)).not.toBeNull());
});
