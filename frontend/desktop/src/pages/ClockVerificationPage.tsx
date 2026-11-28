import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import '../styles/verification.css';

type Attempt = { id: string; action: string; challenge: string; expiresAt: string; workplace: string };
type Point = { latitude: number; longitude: number; accuracy: number };
const message = (e: unknown) => e instanceof Error ? e.message : 'Please try again.';
export function ClockVerificationPage() {
  const { accessToken, user } = useAuth();
  const [attempt, setAttempt] = useState<Attempt>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [locationStatus, setLocationStatus] = useState('Not checked');
  const [point, setPoint] = useState<Point | null>(null);
  const [frames, setFrames] = useState<string[]>([]);
  const [camera, setCamera] = useState(false);
  const [result, setResult] = useState('');
  const [reason, setReason] = useState('');
  const [enrollment, setEnrollment] = useState<{ active: boolean } | null>();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const attemptKey = useRef(crypto.randomUUID());
  const token = useRef(new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const post = <T,>(path: string, body: unknown) => apiRequest<T>(path, { method: 'POST', accessToken: accessToken!, body: JSON.stringify(body) });
  const stop = () => { stream.current?.getTracks().forEach(t => t.stop()); stream.current = null; setCamera(false); };
  useEffect(() => {
    window.history.replaceState(null, '', '/verify-clock');
    if (!accessToken) return;
    void post<Attempt>('/verification/start', { token: token.current, attemptId: attemptKey.current }).then(setAttempt).catch(e => setError(message(e)));
    void apiRequest<{ active: boolean } | null>('/verification/face', { accessToken }).then(setEnrollment).catch(e => setError(message(e)));
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => { stream.current?.getTracks().forEach(t => t.stop()); document.removeEventListener('visibilitychange', hide); };
  }, [accessToken]);
  async function locate() {
    setError(''); setBusy(true); setPoint(null);
    if (!navigator.geolocation) { setError('Location is not available. Request a supervisor exception.'); setBusy(false); return; }
    navigator.geolocation.getCurrentPosition(async p => {
      const location = { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy };
      setPoint(location);
      try {
        const checked = await post<{ status: string }>('/verification/location', { verificationId: attempt!.id, location });
        setLocationStatus(checked.status);
        if (checked.status === 'UNCERTAIN') setError("We couldn't get an accurate enough location. Try again or request a supervisor exception.");
        if (checked.status === 'FAIL') setError('Your reported location is outside the workplace. Try again or request a supervisor exception.');
      } catch (e) { setError(message(e)); }
      setBusy(false);
    }, () => { setError('Location is used only while verifying your clock-in. BC Time Clock does not continuously track your location. Try again or request an exception.'); setBusy(false); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
  }
  async function startCamera() {
    setError(''); setFrames([]); setResult(''); stop();
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: 'user' }, width: { ideal: 480 }, height: { ideal: 480 } }, audio: false });
      setCamera(true);
      if (video.current) { video.current.srcObject = stream.current; await video.current.play(); }
    } catch { stop(); setError('Camera access is required for identity verification. Use your phone’s front camera and try again.'); }
  }
  function capture() {
    if (!video.current?.videoWidth || !camera || frames.length >= 3) return;
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = Math.round(320 * video.current.videoHeight / video.current.videoWidth);
    if (canvas.height > 640) { setError('Rotate your phone and try again.'); return; }
    canvas.getContext('2d')!.drawImage(video.current, 0, 0, canvas.width, canvas.height);
    setFrames(current => [...current, canvas.toDataURL('image/jpeg', 0.8)]);
    if (frames.length === 2) stop();
  }
  async function submit(enroll = false) {
    if (!attempt) return;
    setBusy(true); setError(''); stop();
    try {
      if (enroll) {
        const response = await post<{ message: string }>('/verification/face', { verificationId: attempt.id, frames });
        setResult(response.message); setEnrollment({ active: false });
      } else {
        const response = await post<{ overallStatus: string; locationStatus: string; faceStatus: string; livenessStatus: string }>('/time/verify-and-clock', { verificationId: attempt.id, frames, location: point });
        setResult(response.overallStatus === 'VERIFIED' ? `${attempt.action === 'CLOCK_IN' ? 'Clock-in' : 'Clock-out'} recorded.` : `Not recorded. Location: ${response.locationStatus}. Face: ${response.faceStatus}. Liveness: ${response.livenessStatus}. Request an exception, or scan a new QR to try again.`);
      }
      setFrames([]);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function exception() {
    if (!attempt) return;
    setBusy(true); setError(''); stop();
    try {
      // Location evidence is saved during its step. Requesting review must never automatically clock attendance.
      await post('/verification/exception', { verificationId: attempt.id, reason });
      setResult('Exception requested. A supervisor must review it before your time is recorded.'); setFrames([]);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const instruction = frames.length === 1 ? `Turn your head ${attempt?.challenge === 'TURN_LEFT' ? 'LEFT' : 'RIGHT'}.` : 'Look directly at the camera.';
  return <main className="verification-page"><a href="/">← My Time Clock</a><h1>BC TIME CLOCK</h1><h2>Verify Your {attempt?.action === 'CLOCK_OUT' ? 'Clock-Out' : 'Clock-In'}</h2>
    <p>Employee: <strong>{user?.firstName} {user?.lastName}</strong></p><p>Workplace: <strong>{attempt?.workplace ?? 'Checking office QR…'}</strong></p>
    {error && <p role="alert" className="error">{error}</p>}{result && <p role="status">{result}</p>}
    <section><h3>1. Office QR</h3><p>{attempt ? '✓ Verified. Complete the next steps within three minutes.' : 'Scan the current QR displayed on the office computer.'}</p></section>
    <section><h3>2. Location</h3><p>{locationStatus}</p><p>Location is checked only for this clock action.</p>{point && <p>Reported accuracy: ±{Math.round(point.accuracy)} metres. The server checks distance.</p>}<button disabled={busy || !attempt} onClick={locate}>{point ? 'Try Location Again' : 'Verify Location'}</button></section>
    <section><h3>3. Face Verification</h3><p>{enrollment?.active ? 'Registered' : enrollment ? 'Pending supervisor activation' : 'Not Registered — capture your face here to enroll.'}</p>
    <p>Camera frames are processed to verify your face and head movement. Enrollment stores an encrypted face template. Raw frames are not retained.</p>
    <button disabled={busy || !attempt} onClick={startCamera}>Start Camera / Try Again</button>
    <video ref={video} autoPlay playsInline muted hidden={!camera} />
    {camera && <><p aria-live="polite">{instruction}</p><button onClick={capture}>Capture Step {frames.length + 1} of 3</button></>}
    <p>{frames.length}/3 frames captured</p>
    {!enrollment?.active && <button disabled={busy || frames.length !== 3} onClick={() => submit(true)}>Register My Face</button>}
    </section><section><h3>4. Complete</h3><button disabled={busy || !point || frames.length !== 3 || !enrollment?.active} onClick={() => submit()}>{busy ? 'Checking…' : `Verify & ${attempt?.action === 'CLOCK_OUT' ? 'Clock Out' : 'Clock In'}`}</button></section>
    <section><h3>Need help?</h3><label>Reason for supervisor exception<textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={1000} /></label><button disabled={busy || !attempt || reason.trim().length < 10} onClick={exception}>Request Supervisor Exception</button></section>
  </main>;
}

export function FaceProfileSection() {
  const { accessToken } = useAuth();
  const [status, setStatus] = useState('Loading…');
  useEffect(() => { void apiRequest<{ active: boolean } | null>('/verification/face', { accessToken: accessToken! }).then(v => setStatus(v ? v.active ? 'Registered' : 'Pending supervisor activation' : 'Not Registered')).catch(() => setStatus('Unavailable')); }, [accessToken]);
  return <section className="security-setup"><h3>Face Verification</h3><p>Status: {status}</p><p>To register your face, open My Time Clock on the authorized PC and scan your personal QR with your phone. Allow location and camera access, then complete the head-turn challenge. A supervisor will activate your enrollment after checking your identity.</p><p>Start from My Time Clock on the PC. The phone page opens directly from its QR.</p></section>;
}
