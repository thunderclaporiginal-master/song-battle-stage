import { useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck } from '../components/icons';
import { api, errorMessage } from '../api';

interface Props {
  mode: 'request' | 'reset';
}

const BARS = [38, 64, 92, 58, 100, 72, 46, 86, 60, 34, 78, 50];

export default function PasswordReset({ mode }: Props) {
  const [params] = useSearchParams();
  const token = (params.get('token') || '').trim();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const passwordRef = useRef<HTMLInputElement>(null);

  const sendLink = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setDone('');
    if (!email.trim()) {
      setError('Enter the e-mail for your account.');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ message: string }>('/api/auth/forgot-password', { body: { email: email.trim() } });
      setDone(res.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const savePassword = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      passwordRef.current?.focus();
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ message: string }>('/api/auth/reset-password', { body: { token, password } });
      setDone(res.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page reset-page">
      <div className="auth-glow" aria-hidden="true" />
      <div className="container auth-grid">
        <section className="auth-pitch reset-pitch">
          <span className="eyebrow">
            <KeyRound size={14} /> Account recovery
          </span>
          <h1 className="display auth-title">
            LOCKED OUT?
            <br />
            GET <span className="text-gold">BACK</span>
            <br />
            ON STAGE.
          </h1>
          <p className="auth-lede">
            One short e-mail puts you back in your seat. Pick a new password, log in, and the battles are waiting.
          </p>
          <div className="reset-art" aria-hidden="true">
            <div className="reset-art-orb">
              <KeyRound size={34} />
            </div>
            <div className="reset-eq">
              {BARS.map((h, i) => (
                <span key={i} style={{ height: `${h}%`, animationDelay: `${i * 0.12}s` }} />
              ))}
            </div>
          </div>
          <ul className="reset-steps">
            <li>
              <span>1</span>
              <div>
                <strong>Type your account e-mail</strong>
                <small>Use the e-mail you signed up with.</small>
              </div>
            </li>
            <li>
              <span>2</span>
              <div>
                <strong>Open the link we send</strong>
                <small>The link works once and ends in 30 minutes.</small>
              </div>
            </li>
            <li>
              <span>3</span>
              <div>
                <strong>Pick a new password</strong>
                <small>At least 8 characters. Then you are back on stage.</small>
              </div>
            </li>
          </ul>
        </section>

        <section className="auth-card card reset-card">
          <div className="reset-hero" aria-hidden="true">
            <div className="reset-eq reset-eq-sm">
              {BARS.slice(0, 9).map((h, i) => (
                <span key={i} style={{ height: `${h}%`, animationDelay: `${i * 0.1}s` }} />
              ))}
            </div>
            <div className="reset-hero-text">
              <span className="section-kicker">
                <ShieldCheck size={13} /> Song Face-Off
              </span>
              <strong>{mode === 'request' ? 'RESET BY E-MAIL' : 'NEW PASSWORD'}</strong>
            </div>
          </div>

          <Link to="/login" className="back-link reset-back">
            <ArrowLeft size={15} /> Back to log in
          </Link>

          {mode === 'request' ? (
            <>
              <h1 className="display reset-title">FORGOT YOUR PASSWORD?</h1>
              <p className="reset-lede">
                Type the e-mail for your account. We send a link to reset your password. For your safety, the reply is the same whether or not the
                e-mail has an account.
              </p>

              {done ? (
                <div className="reset-done" role="status">
                  <CheckCircle2 size={26} />
                  <strong>Check your e-mail</strong>
                  <p>{done}</p>
                  <p className="field-hint">The link ends in 30 minutes. Did not get it? Check your spam folder, then try again.</p>
                  <Link to="/login" className="btn btn-gold btn-block">
                    Back to log in <ArrowRight size={16} />
                  </Link>
                </div>
              ) : (
                <form onSubmit={sendLink} className="auth-form" noValidate>
                  <label className="field" htmlFor="reset-email">
                    <span>Account e-mail</span>
                    <div className="reset-input-wrap">
                      <Mail size={17} />
                      <input
                        id="reset-email"
                        name="email"
                        type="email"
                        inputMode="text"
                        placeholder="you@example.com"
                        autoComplete="email"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="send"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                    </div>
                  </label>
                  {error && (
                    <div className="form-error" role="alert">
                      <span>{error}</span>
                    </div>
                  )}
                  <button type="submit" className="btn btn-gold btn-block btn-lg" disabled={busy}>
                    {busy ? 'Sending…' : 'Send reset link'}
                    {!busy && <ArrowRight size={18} />}
                  </button>
                  <p className="auth-fineprint">
                    <Clock size={13} /> The link works once and ends in 30 minutes. No account?{' '}
                    <Link to="/register" className="text-link">
                      Join free
                    </Link>
                    .
                  </p>
                </form>
              )}
            </>
          ) : done ? (
            <div className="reset-done" role="status">
              <CheckCircle2 size={26} />
              <strong>Password changed</strong>
              <p>{done}</p>
              <Link to="/login" className="btn btn-gold btn-block btn-lg">
                Go to log in <ArrowRight size={17} />
              </Link>
            </div>
          ) : (
            <>
              <h1 className="display reset-title">PICK A NEW PASSWORD</h1>
              <p className="reset-lede">Use at least 8 characters. After you save, this link stops working.</p>

              {!token ? (
                <div className="reset-done" role="alert">
                  <Lock size={26} />
                  <strong>This link is missing its code</strong>
                  <p>Open the full link from your e-mail, or ask for a new one.</p>
                  <Link to="/forgot-password" className="btn btn-gold btn-block">
                    Send a new reset link <ArrowRight size={16} />
                  </Link>
                </div>
              ) : (
                <form onSubmit={savePassword} className="auth-form" noValidate>
                  <label className="field" htmlFor="reset-pw">
                    <span>New password</span>
                    <div className="reset-input-wrap">
                      <Lock size={17} />
                      <input
                        ref={passwordRef}
                        id="reset-pw"
                        name="new-password"
                        type={showPw ? 'text' : 'password'}
                        inputMode="text"
                        placeholder="At least 8 characters"
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="next"
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="pw-toggle reset-eye"
                        onClick={() => setShowPw((v) => !v)}
                        aria-label={showPw ? 'Hide password' : 'Show password'}
                      >
                        {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </label>
                  <label className="field" htmlFor="reset-pw2">
                    <span>Type it again</span>
                    <div className="reset-input-wrap">
                      <Lock size={17} />
                      <input
                        id="reset-pw2"
                        name="confirm-password"
                        type={showPw ? 'text' : 'password'}
                        inputMode="text"
                        placeholder="Same password again"
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="go"
                        minLength={8}
                        value={confirm}
                        onChange={(e) => setConfirm(e.target.value)}
                      />
                    </div>
                  </label>
                  {error && (
                    <div className="form-error" role="alert">
                      <span>{error}</span>
                    </div>
                  )}
                  <button type="submit" className="btn btn-gold btn-block btn-lg" disabled={busy}>
                    {busy ? 'Saving…' : 'Save new password'}
                    {!busy && <ArrowRight size={18} />}
                  </button>
                  <p className="auth-fineprint">
                    <Clock size={13} /> This link is one-time use. Need a new one?{' '}
                    <Link to="/forgot-password" className="text-link">
                      Send a new link
                    </Link>
                    .
                  </p>
                </form>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
