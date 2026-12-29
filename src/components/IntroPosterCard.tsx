import { useState, type ChangeEvent } from 'react';
import { api, errorMessage } from '../api';

// Upload the Home intro picture. The owner picks a tall picture from the phone
// or computer. It replaces the built-in poster right away.
export default function IntroPosterCard() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [ver, setVer] = useState(() => Date.now());
  const [custom, setCustom] = useState(true);

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const form = new FormData();
      form.append('poster', file);
      await api('/api/admin/intro-poster', { method: 'POST', body: form });
      setCustom(true);
      setVer(Date.now());
      setMessage('Saved. The Home intro shows this picture now.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  return (
    <div className="card" style={{ padding: 20, maxWidth: 560 }}>
      <h3 className="display" style={{ fontSize: '1.5rem', marginBottom: 8 }}>
        HOME INTRO POSTER
      </h3>
      <p className="muted small">
        This picture shows on Home when the app opens in a new session. Use a tall picture that fits a phone, for example 1080 x
        1920. JPG, PNG, or WebP up to 8 MB.
      </p>
      {custom ? (
        <img
          key={ver}
          src={`/api/intro-poster?v=${ver}`}
          width={1080}
          height={1920}
          decoding="async"
          alt="Home intro poster"
          onError={() => setCustom(false)}
          style={{ display: 'block', width: '100%', maxWidth: 240, height: 'auto', borderRadius: 12, margin: '14px 0' }}
        />
      ) : (
        <p className="muted small" style={{ margin: '14px 0' }}>
          No uploaded picture yet. The built-in poster shows.
        </p>
      )}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="notice notice-info" style={{ marginBottom: 12 }}>
          {message}
        </div>
      )}
      <label className="btn btn-gold btn-sm" style={{ cursor: busy ? 'wait' : 'pointer' }}>
        {busy ? 'Uploading…' : 'Choose picture'}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={onPick}
          disabled={busy}
          style={{ display: 'none' }}
        />
      </label>
    </div>
  );
}
