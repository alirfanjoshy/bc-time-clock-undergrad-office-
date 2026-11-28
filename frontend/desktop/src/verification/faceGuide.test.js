import { describe, it, expect } from '../../../../backend/node_modules/vitest/dist/index.js';
import { poseFeedback } from './faceGuide';
const face = yaw => ({ faceScore: 0.95, box: [120, 160, 240, 300], rotation: { angle: { yaw } } });
describe('guided capture gates', () => {
  it('requires exactly one visible face', () => {
    expect(poseFeedback([], 480, 640, 0, 'TURN_LEFT')).not.toBeNull();
    expect(poseFeedback([face(0), face(0)], 480, 640, 0, 'TURN_LEFT')).not.toBeNull();
  });
  it('accepts neutral poses and rejects premature or excessive turns', () => {
    expect(poseFeedback([face(0)], 480, 640, 0, 'TURN_LEFT')).toBeNull();
    expect(poseFeedback([face(-0.3)], 480, 640, 1, 'TURN_LEFT')).toBeNull();
    expect(poseFeedback([face(0.3)], 480, 640, 1, 'TURN_RIGHT')).toBeNull();
    for (const yaw of [0, 0.3, -0.7]) expect(poseFeedback([face(yaw)], 480, 640, 1, 'TURN_LEFT')).not.toBeNull();
    expect(poseFeedback([face(-0.3)], 480, 640, 2, 'TURN_LEFT')).not.toBeNull();
  });
  it('rejects distant, off-center and invalid detections', () => {
    for (const box of [[220, 200, 50, 60], [0, 0, 200, 250]]) {
      expect(poseFeedback([{ ...face(0), box }], 480, 640, 0, 'TURN_LEFT')).not.toBeNull();
    }
    expect(poseFeedback([face(NaN)], 480, 640, 0, 'TURN_LEFT')).not.toBeNull();
  });
});
