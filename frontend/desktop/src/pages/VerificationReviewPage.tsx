import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import '../styles/verification.css';
type Workplace = { id: string; name: string; latitude: number; longitude: number; radiusMeters: number; maxLocationAccuracyMeters: number; active: boolean };
type Config = { workplaces: Workplace[]; stations: { id: string; name: string; active: boolean }[]; enrollments: { userId: string; active: boolean; user: { firstName: string; lastName: string } }[] };
type Review = { id: string; user: { firstName: string; lastName: string }; workplace: { name: string }; createdAt: string; action: string; qrStatus: string; locationStatus: string; distanceMeters: number | null; locationAccuracyMeters: number | null; faceStatus: string; livenessStatus: string; overallStatus: string; exceptionReason: string | null; reviewReason: string | null; flagged: boolean };
const blank = { name: 'Undergraduate Recruitment Office', latitude: 0, longitude: 0, radiusMeters: 50, maxLocationAccuracyMeters: 30, active: true };
export function VerificationReviewPage() {
  const { accessToken } = useAuth();
  const [config, setConfig] = useState<Config>();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [form, setForm] = useState(blank);
  const [editId, setEditId] = useState('');
  const [workplaceId, setWorkplaceId] = useState('');
  const [stationName, setStationName] = useState('Office PC');
  const [credential, setCredential] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [skip, setSkip] = useState(0);
  const load = useCallback(async () => {
    const [c, r] = await Promise.all([apiRequest<Config>('/verification/admin/config', { accessToken: accessToken! }), apiRequest<Review[]>(`/verification/admin/reviews?skip=${skip}`, { accessToken: accessToken! })]);
    setConfig(c); setReviews(r);
  }, [accessToken, skip]);
  useEffect(() => { void load().catch(e => setError(e.message)); }, [load]);
  async function mutate(path: string, body: unknown) {
    setBusy(true); setError('');
    try {
      const response = await apiRequest<{ credential?: string }>(path, { accessToken: accessToken!, method: 'POST', body: JSON.stringify(body) });
      if (response.credential) setCredential(response.credential);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to save'); } finally { setBusy(false); }
  }
  function review(id: string, approve: boolean) {
    const reason = window.prompt(approve ? 'Explain how you confirmed physical presence (at least 10 characters):' : 'Reason for rejection (at least 10 characters):');
    if (reason) void mutate(`/verification/admin/reviews/${id}`, { approve, reason });
  }
  return <div className="verification-page verification-review"><h1>Verification Review</h1>{error && <p role="alert" className="error">{error}</p>}
    <button disabled={busy} onClick={() => void load().catch(e => setError(e.message))}>Refresh</button>
    <div className="table-scroll"><table><thead><tr>{['Employee / time', 'Workplace / action', 'Checks', 'Status / reason', 'Review'].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{reviews.map(v => <tr key={v.id}>
      <td>{v.user.firstName} {v.user.lastName}<br />{new Date(v.createdAt).toLocaleString()}</td><td>{v.workplace.name}<br />{v.action}</td>
      <td>QR: {v.qrStatus}<br />Location: {v.locationStatus}<br />Distance: {v.distanceMeters?.toFixed(0) ?? '—'} m<br />Accuracy: ±{v.locationAccuracyMeters?.toFixed(0) ?? '—'} m<br />Face: {v.faceStatus}<br />Liveness: {v.livenessStatus}</td>
      <td>{v.overallStatus}{v.flagged ? ' · FLAGGED' : ''}<p>{v.exceptionReason}</p><p>{v.reviewReason}</p></td>
      <td>{v.overallStatus === 'NEEDS_REVIEW' && <><button disabled={busy} onClick={() => review(v.id, true)}>Approve Exception</button><button disabled={busy} onClick={() => review(v.id, false)}>Reject</button></>}<button disabled={busy} onClick={() => { const reason = window.prompt('Reason for flagging this entry:'); if (reason) void mutate(`/verification/admin/reviews/${v.id}/flag`, { reason }); }}>Flag</button></td>
    </tr>)}</tbody></table></div><button disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - 50))}>Previous</button><button disabled={reviews.length < 50} onClick={() => setSkip(skip + 50)}>Next</button>
    <p>Decisions and flags are recorded in the existing Audit Logs page.</p>
    <details><summary>Workplace configuration</summary><section>
      <select aria-label="Edit workplace" value={editId} onChange={e => { setEditId(e.target.value); const w = config?.workplaces.find(w => w.id === e.target.value); if (w) setForm({ name: w.name, latitude: w.latitude, longitude: w.longitude, radiusMeters: w.radiusMeters, maxLocationAccuracyMeters: w.maxLocationAccuracyMeters, active: w.active }); else setForm(blank); }}><option value="">New workplace</option>{config?.workplaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
      <form onSubmit={e => { e.preventDefault(); void mutate('/verification/admin/workplaces', { id: editId || undefined, configuration: form }); }}>
      <label>Name<input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} required /></label>
      {(['latitude', 'longitude', 'radiusMeters', 'maxLocationAccuracyMeters'] as const).map(key => <label key={key}>{key}<input type="number" step="any" value={form[key]} onChange={e => setForm({ ...form, [key]: Number(e.target.value) })} required /></label>)}
      <label><input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} />Active</label><button disabled={busy}>Save workplace</button></form>
    </section></details>
    <details><summary>Office kiosk stations</summary><section><form onSubmit={e => { e.preventDefault(); void mutate('/verification/admin/stations', { name: stationName, workplaceId }); }}>
      <label>Workplace<select value={workplaceId} onChange={e => setWorkplaceId(e.target.value)} required><option value="">Choose workplace</option>{config?.workplaces.filter(w => w.active).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
      <label>Station name<input value={stationName} onChange={e => setStationName(e.target.value)} required /></label><button disabled={busy}>Register station</button></form>
      {credential && <div><p>One-time station credential. Store securely and enter only on the authorized PC at /kiosk.</p><input type="password" readOnly value={credential} aria-label="New station credential" /><button onClick={() => void navigator.clipboard.writeText(credential).then(() => setError('Credential copied. Clear it after provisioning.')).catch(() => setError('Clipboard unavailable. Select and copy the credential field.'))}>Copy credential</button><button onClick={() => { sessionStorage.setItem('bc-pc-station', credential); setError('This PC is authorized. Sign in as the employee in this same tab and open My Time Clock.'); }}>Authorize this PC for employee clock-in</button><button onClick={() => setCredential('')}>Clear credential</button></div>}
      {config?.stations.map(s => <p key={s.id}>{s.name}: {s.active ? 'Active' : 'Inactive'} {s.active && <button disabled={busy} onClick={() => void mutate(`/verification/admin/stations/${s.id}/deactivate`, {})}>Deactivate</button>}</p>)}<a href="/kiosk" target="_blank" rel="noreferrer">Open kiosk screen</a>
    </section></details>
    <details><summary>Face enrollment approvals</summary><section><p>Confirm the employee’s identity in person before activation. To replace an enrollment, deactivate it first.</p>{config?.enrollments.map(e => <p key={e.userId}>{e.user.firstName} {e.user.lastName}: {e.active ? 'Active' : 'Pending'} <button disabled={busy} onClick={() => { const reason = window.prompt('Identity confirmation / deactivation reason:'); if (reason) void mutate(`/verification/admin/enrollments/${e.userId}`, { active: !e.active, reason }); }}>{e.active ? 'Deactivate' : 'Activate'}</button></p>)}</section></details>
  </div>;
}
