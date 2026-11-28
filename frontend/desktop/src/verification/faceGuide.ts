export type GuideFace = { faceScore: number; box: number[]; rotation?: { angle: { yaw: number } } };
type Guide = { load(): Promise<void>; detect(input: HTMLCanvasElement): Promise<{ face: GuideFace[] }> };
let loading: Promise<Guide> | undefined;
export function loadFaceGuide(): Promise<Guide> {
  if (!loading) loading = (async () => {
    const url = '/face-guide/human.esm.js';
    const { Human } = await import(/* @vite-ignore */ url);
    const guide: Guide = new Human({ backend: 'webgl', modelBasePath: '/face-guide/', cacheModels: true,
      debug: false, async: false, skipAllowed: false, filter: { enabled: false },
      face: { enabled: true, detector: { maxDetected: 2, rotation: true, skipFrames: 0, skipTime: 0 },
        mesh: { enabled: true }, description: { enabled: false }, iris: { enabled: false },
        emotion: { enabled: false }, antispoof: { enabled: false }, liveness: { enabled: false } },
      body: { enabled: false }, hand: { enabled: false }, object: { enabled: false }, gesture: { enabled: false } });
    await guide.load();
    return guide;
  })().catch(e => { loading = undefined; throw e; });
  return loading;
}

// Client guidance only. The server independently checks all captured images.
export function poseFeedback(faces: GuideFace[], width: number, height: number, step: number, challenge: string): string | null {
  if (faces.length !== 1) return faces.length ? 'Only one person should be in view' : 'Place your face inside the oval';
  const face = faces[0];
  const [x, y, w, h] = face.box;
  const yaw = face.rotation?.angle.yaw;
  if (![x, y, w, h, yaw, face.faceScore].every(Number.isFinite) || face.faceScore < 0.85) return 'Find brighter, even lighting';
  if (w / width < 0.3) return 'Move the phone a little closer';
  if (w / width > 0.75 || h / height > 0.85) return 'Move the phone a little farther away';
  if (Math.abs((x + w / 2) / width - 0.5) > 0.15 || Math.abs((y + h / 2) / height - 0.5) > 0.18) return 'Center your face in the oval';
  if (step !== 1) return Math.abs(yaw!) < 0.10 ? null : 'Look straight at the camera';
  const turn = challenge === 'TURN_LEFT' ? -yaw! : yaw!;
  if (turn > 0.45) return 'Turn back a little — keep both eyes visible';
  return turn >= 0.27 ? null : `Slowly turn your head ${challenge === 'TURN_LEFT' ? 'left' : 'right'}`;
}
