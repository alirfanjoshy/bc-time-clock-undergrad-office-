import { useEffect, useRef, useState } from 'react';
import { ApiError, quietApiRequest } from '../api/client';
import '../styles/verification.css';
import { loadFaceGuide, poseFeedback } from '../verification/faceGuide';
type Session = { employee: string; workplace: string; station: string; challenge: string; expiresAt: string; enrollment: 'NONE' | 'PENDING' | 'ACTIVE'; status: string };
type Point = { latitude: number; longitude: number; accuracy: number };
const message = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Try again.';
export function PhoneFacePage() {
  const token = useRef(new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [point, setPoint] = useState<Point>();
  const [locationPassed, setLocationPassed] = useState(false);
  const [consent, setConsent] = useState(false);
  const [frames, setFrames] = useState<string[]>([]);
  const [camera, setCamera] = useState(false);
  const [hint, setHint] = useState('');
  const [ready, setReady] = useState(false);
  const scanId = useRef(0);
  const [done, setDone] = useState('');
  const [now, setNow] = useState(Date.now());
  const video = useRef<HTMLVideoElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) feedback.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [error]);
  const stream = useRef<MediaStream | undefined>(undefined);
  const live = useRef(true);
  const post = <T,>(path: string, body?: unknown) => quietApiRequest<T>(`/verification/phone${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-face-token': token.current }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  function stop() { scanId.current++; setReady(false); stream.current?.getTracks().forEach(t => t.stop()); stream.current = undefined; setCamera(false); }
  useEffect(() => {
    live.current = true;
    window.history.replaceState(null, '', '/face-check');
    void post<Session>('').then(s => { setSession(s); if (s.status === 'VERIFIED') setDone('Verified. Return to your PC and click Clock In.'); else if (s.status !== 'PENDING') setDone('This check is complete. Request a new QR on your PC.'); }).catch(e => setError(message(e)));
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => { live.current = false; scanId.current++; clearInterval(timer); document.removeEventListener('visibilitychange', hide); stream.current?.getTracks().forEach(t => t.stop()); };
  }, []);
  const expired = Boolean(session) && new Date(session!.expiresAt).getTime() <= now;
  useEffect(() => { if (expired) { stop(); setFrames([]); } }, [expired]);
  function locate(): Promise<Point> {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('Location is not supported in this browser. Open this link in Safari or Chrome.')); return; }
      navigator.geolocation.getCurrentPosition(p => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }), () => reject(new Error('Allow location access for this page, then try again. Location is only used for this verification.')), { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
    });
  }
  async function checkLocation() {
    setBusy(true); setError(''); setLocationPassed(false);
    try {
      const p = await locate(); setPoint(p);
      const r = await post<{ status: string }>('/location', { location: p });
      if (r.status !== 'PASS') throw new Error(r.status === 'FAIL' ? 'You are outside this PC’s registered workplace. Move to the workplace and try again.' : 'Your location is not accurate enough. Try near a window with precise location enabled.');
      setLocationPassed(true);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function startCamera() {
    stop(); setError(''); setFrames([]); setBusy(true); setHint('Preparing your guided scan…');
    const id = scanId.current;
    try {
      // Load first so a slow model download does not leave the camera running unattended.
      const guide = await loadFaceGuide();
      if (!live.current || id !== scanId.current || document.hidden) return;
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 640 } }, audio: false });
      if (!live.current || id !== scanId.current || document.hidden) { media.getTracks().forEach(t => t.stop()); return; }
      stream.current = media; setCamera(true);
      const v = video.current!; v.srcObject = media; await v.play();
      setBusy(false);
      const captured: string[] = [];
      let steadySince = 0;
      let steadyFrames = 0;
      const canvas = document.createElement('canvas');
      while (live.current && id === scanId.current && captured.length < 3) {
        if (!v.videoWidth || v.readyState < 2) { await new Promise(r => setTimeout(r, 150)); continue; }
        const scale = Math.min(480 / v.videoWidth, 640 / v.videoHeight);
        canvas.width = Math.round(v.videoWidth * scale); canvas.height = Math.round(v.videoHeight * scale);
        canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
        const result = await guide.detect(canvas);
        if (!live.current || id !== scanId.current) return;
        const feedbackText = poseFeedback(result.face, canvas.width, canvas.height, captured.length, session?.challenge ?? '');
        setReady(!feedbackText);
        setHint(feedbackText ?? 'Hold still… capturing automatically');
        if (feedbackText) { steadySince = 0; steadyFrames = 0; }
        else {
          if (!steadySince) steadySince = performance.now();
          steadyFrames++;
          if (steadyFrames >= 3 && performance.now() - steadySince >= 700) {
            // Capture the exact frame that passed pose guidance, not a later video frame.
            let jpeg = canvas.toDataURL('image/jpeg', 0.85);
            for (const quality of [0.7, 0.55, 0.4]) {
              if (jpeg.length <= 180000) break;
              jpeg = canvas.toDataURL('image/jpeg', quality);
            }
            if (jpeg.length > 180000) throw new Error('Capture is too large');
            captured.push(jpeg);
            setFrames([...captured]); steadySince = 0; steadyFrames = 0;
          }
        }
        await new Promise(r => setTimeout(r, 120));
      }
      if (id === scanId.current) { stop(); setHint('Scan complete. Submit below to finish.'); }
    } catch {
      if (live.current && id === scanId.current) { stop(); setError('The guided camera could not start. Open the QR in Safari or Chrome, allow camera access, and try again.'); }
    } finally { if (live.current) setBusy(false); }
  }
  async function submit() {
    setBusy(true); setError(''); stop();
    try {
      // Obtain a fresh location after capture. The server makes the final decision.
      const location = await locate(); setPoint(location);
      if (session?.enrollment === 'NONE') {
        const r = await post<{ message: string }>('/enroll', { frames, location, consent });
        setFrames([]); setDone(r.message);
      } else {
        const r = await post<{ status: string; location: string; face: string; liveness: string }>('/complete', { frames, location });
        setFrames([]);
        setDone(r.status === 'VERIFIED' ? 'Verified! Return to your PC and click Clock In within 60 seconds. Your phone has not recorded attendance.' : `Verification did not pass. Location: ${r.location}. Face: ${r.face}. Head movement: ${r.liveness}. Request a new QR on your PC to retry.`);
      }
    } catch (e) {
      const retake = e instanceof ApiError && ['FACE_CAPTURE_FAILED', 'LIVENESS_FAILED', 'FACE_MISMATCH'].includes(e.code);
      if (retake) setFrames([]);
      setError(message(e) + (retake ? ' Tap Start Guided Scan to try a new scan. Keep your phone at eye level in even lighting.' : ' Your captures are kept until this session expires; retry or get a new QR if it has expired.'));
    } finally { setBusy(false); }
  }
  return <main className="phone-face-app">
    <header><span className="face-brand">BC · FACE VERIFICATION</span><h1>Your phone verifies.<br />Your PC clocks you in.</h1><p>A secure check for your current PC session.</p></header>
    <section className="face-identity"><span>VERIFYING FOR</span><h2>{session?.employee ?? 'Checking your QR…'}</h2><p>{session?.workplace} {session && `· ${session.station}`}</p><p>If this is not your name, close this page and sign into your own account on the PC.</p></section>
    {error && (!session || expired || done) && <p ref={feedback} role="alert" className="face-alert">{error}</p>}
    {done ? <section className="face-result" role="status"><h2>{done.startsWith('Verified') ? 'You’re verified' : 'Next step'}</h2><p>{done}</p><p>You can close this page.</p></section> : expired ? <section className="face-alert"><h2>QR expired</h2><p>Click Get a New QR on the PC, then scan again.</p></section> : session && <>
      <p className="face-countdown">Complete within {Math.max(0, Math.ceil((new Date(session.expiresAt).getTime() - now) / 1000))} seconds</p>
      {session.enrollment === 'PENDING' ? <section><h2>Awaiting supervisor approval</h2><p>Your face is registered. Ask your supervisor to confirm your identity and approve enrollment, then get a new QR on the PC.</p></section> : <>
      <section><h2><span>1</span> Confirm workplace location</h2><p>Location is checked only for this attempt against the workplace assigned to your PC.</p>{point && <p>Reported accuracy: ±{Math.round(point.accuracy)} metres</p>}<button disabled={busy} onClick={() => void checkLocation()}>{locationPassed ? 'Location passed · Check again' : 'Allow & Check Location'}</button></section>
      <section><h2><span>2</span> {session.enrollment === 'NONE' ? 'Register your face' : 'Verify your face'}</h2><p>{session.enrollment === 'NONE' ? 'One-time enrollment requires supervisor approval before you can clock in.' : 'Follow the live guide to match your approved enrollment.'} Camera images are processed on the server and are not saved. Enrollment stores an encrypted face template.</p>
        <label className="face-consent"><input type="checkbox" checked={consent} disabled={busy} onChange={e => { setConsent(e.target.checked); if (!e.target.checked) { stop(); setFrames([]); } }} />I am {session.employee} and agree to use my camera for this face check.</label>
        <button disabled={busy || !locationPassed || !consent || camera} onClick={() => void startCamera()}>{frames.length ? 'Scan Again' : 'Start Guided Scan'}</button>
        <div className={`face-scan ${ready ? 'is-ready' : ''}`} hidden={!camera}>
          <video ref={video} autoPlay playsInline muted />
          <div className="face-oval" aria-hidden="true" />
        </div>
        <p className="face-scan-hint" role="status">{hint}</p>
        <div className="face-scan-progress" aria-label={`${frames.length} of 3 poses captured`}>
          {['Look forward', 'Gentle turn', 'Look forward'].map((label, i) => <span key={i} className={frames.length > i ? 'complete' : ''}>{frames.length > i ? '✓ ' : `${i + 1}. `}{label}</span>)}
        </div>
        {camera && <button onClick={stop}>Cancel Scan</button>}
      </section>
      {error && <p ref={feedback} role="alert" className="face-alert">{error}</p>}
      <button className="face-submit" disabled={busy || !locationPassed || !consent || frames.length !== 3} onClick={() => void submit()}>{busy ? 'Checking… keep this page open' : session.enrollment === 'NONE' ? 'Register My Face' : 'Verify & Unlock PC Clock In'}</button>
      </>}
    </>}
    <footer>Having trouble? Ask your supervisor. Clock-in always happens on your PC.</footer>
  </main>;
}
