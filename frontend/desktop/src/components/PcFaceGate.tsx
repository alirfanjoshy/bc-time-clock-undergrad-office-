import { useEffect, useRef, useState } from 'react';
import { apiRequest, quietApiRequest } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import '../styles/verification.css';
type Session = { id: string; qr: string; expiresAt: string; workplace: string; station: string };
type Check = { status: string; expiresAt: string; enrollment: string };
const message = (e: unknown) => e instanceof Error ? e.message : 'Please try again.';
export function PcFaceGate({ onClockedIn }: { onClockedIn: () => void }) {
  const { accessToken } = useAuth();
  const [credential, setCredential] = useState(() => sessionStorage.getItem('bc-pc-station') ?? sessionStorage.getItem('bc-kiosk') ?? '');
  const [input, setInput] = useState('');
  const [session, setSession] = useState<Session>();
  const [check, setCheck] = useState<Check>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const secret = useRef(Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join(''));
  const headers = { 'x-pc-session': secret.current };
  async function start(value = credential) {
    setBusy(true); setError(''); setCheck(undefined); setSession(undefined);
    try { setSession(await apiRequest<Session>('/verification/pc/start', { accessToken: accessToken!, method: 'POST', headers, body: JSON.stringify({ credential: value }) })); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  useEffect(() => { if (credential) void start(); }, [accessToken]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!session) return;
    let cancelled = false; let timer: number;
    async function poll() {
      try {
        const result = await quietApiRequest<Check>(`/verification/pc/${session!.id}`, { accessToken: accessToken!, headers });
        if (cancelled) return;
        setCheck(result); setError('');
        if (['EXPIRED', 'REJECTED', 'CONSUMED'].includes(result.status)) return;
      } catch (e) { if (!cancelled) { setCheck(undefined); setError(message(e)); } }
      if (!cancelled) timer = window.setTimeout(poll, 4000);
    }
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [session?.id, accessToken]);
  const expires = new Date(check?.expiresAt ?? session?.expiresAt ?? 0).getTime();
  const ready = check?.status === 'VERIFIED' && expires > now;
  const ended = Boolean(session) && (expires <= now || ['REJECTED', 'EXPIRED', 'CONSUMED'].includes(check?.status ?? ''));
  async function clockIn() {
    if (!session || !ready) return;
    setBusy(true); setError('');
    try {
      await apiRequest(`/verification/pc/${session.id}/clock-in`, { accessToken: accessToken!, method: 'POST', headers, body: '{}' });
      setSession(undefined); setCheck(undefined); onClockedIn();
    } catch (e) { setError(message(e)); setCheck(undefined); } finally { setBusy(false); }
  }
  return <section className="pc-face-gate">
    <h3>Verify with your phone</h3>
    <p>Scan your personal QR. Your phone checks your face and workplace location, then unlocks Clock In here.</p>
    {!credential && <form onSubmit={e => { e.preventDefault(); sessionStorage.setItem('bc-pc-station', input); setCredential(input); void start(input); setInput(''); }}>
      <label>Supervisor: authorize this PC<input type="password" autoComplete="off" value={input} onChange={e => setInput(e.target.value)} placeholder="Paste station credential" required /></label>
      <button disabled={busy}>Authorize PC</button><p>Create the station in Verification Review → Office kiosk stations.</p>
    </form>}
    {session && <><p><strong>{session.workplace}</strong> · {session.station}</p>
      {!ready && !ended && <img className="personal-qr" src={session.qr} alt="Scan with your phone to verify your face for this PC session" />}
      <p role="status">{ready ? 'Face and location verified. You can clock in on this PC.' : ended ? 'This check ended. Request a new QR to try again.' : check?.enrollment === 'PENDING' ? 'Face enrollment needs supervisor approval. After approval, request a new QR.' : 'Waiting for your phone. Scan with its camera; no phone login is needed.'}</p>
      <p>{Math.max(0, Math.ceil((expires - now) / 1000))} seconds remaining</p>
    </>}
    {error && <p role="alert" className="error">{error}</p>}
    {credential && <button type="button" disabled={busy} onClick={() => void start()}>{busy ? 'Please wait…' : session ? 'Get a New QR' : 'Show My QR'}</button>}
    <button className="clock-in-action" type="button" disabled={!ready || busy} onClick={() => void clockIn()}>{busy ? 'Please wait…' : ready ? 'Clock In' : 'Clock In — verify on phone first'}</button>
    {credential && <details><summary>PC authorization</summary><button type="button" onClick={() => { sessionStorage.removeItem('bc-pc-station'); sessionStorage.removeItem('bc-kiosk'); setCredential(''); setSession(undefined); setCheck(undefined); }}>Clear this PC’s authorization</button></details>}
  </section>;
}
