import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import '../styles/verification.css';
export function KioskPage() {
  const [credential, setCredential] = useState(() => sessionStorage.getItem('bc-kiosk') ?? '');
  const [input, setInput] = useState('');
  const [session, setSession] = useState<{ qr: string; pcVerificationRequired?: boolean; verificationPath: string; expiresAt: string; workplace: string }>();
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!credential) return;
    let mounted = true;
    async function refresh() {
      try {
        const s = await apiRequest<{ qr: string; pcVerificationRequired?: boolean; verificationPath: string; expiresAt: string; workplace: string }>('/kiosk/qr-session', { method: 'POST', headers: { 'x-kiosk-credential': credential }, body: '{}' });
        if (mounted) { setSession(s); setError(''); }
      } catch (e) { if (mounted) { setSession(undefined); setError(e instanceof Error ? e.message : 'Unable to refresh QR'); } }
    }
    void refresh();
    const timer = window.setInterval(refresh, 20000);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { mounted = false; clearInterval(timer); clearInterval(clock); };
  }, [credential]);
  return <main className="verification-page kiosk-page"><h1>BC TIME CLOCK</h1><h2>Undergraduate Recruitment Office</h2><p>{session?.workplace}</p>
    {!credential ? <form onSubmit={e => { e.preventDefault(); sessionStorage.setItem('bc-kiosk', input); setCredential(input); setInput(''); }}><label>Station credential<input type="password" value={input} onChange={e => setInput(e.target.value)} autoComplete="off" required /></label><button>Authorize this kiosk session</button></form> : <>
      {session?.pcVerificationRequired ? <section><h3>This PC is authorized</h3><p>Sign in as the employee on this computer. My Time Clock will show a personal QR for phone face and location verification.</p><a href="/">Continue to PC sign-in</a><p>Use this same tab so the PC keeps its station authorization.</p></section> : <>
      <p>Scan this QR code with your phone to clock in or clock out.</p>
      {session && new Date(session.expiresAt).getTime() > now && <p><a href={session.verificationPath}>Verify on this computer</a><br /><small>Sign in as the employee on this browser tab first. Use this computer’s camera and location to complete the same checks.</small></p>}
      {session && new Date(session.expiresAt).getTime() > now && <img src={session.qr} alt="Scan office clock verification QR" width={320} height={320} />}
      <p>Refreshes automatically every 20 seconds. Current code expires in: {session ? Math.max(0, Math.ceil((new Date(session.expiresAt).getTime() - now) / 1000)) : 0} seconds</p>
      </>}
      <button onClick={() => { sessionStorage.removeItem('bc-kiosk'); setCredential(''); setSession(undefined); }}>Lock kiosk</button></>}
    {error && <p role="alert">{error}</p>}
  </main>;
}
