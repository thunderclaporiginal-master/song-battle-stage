import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Mail, RefreshCw } from '../components/icons';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';

export default function VerifyEmail() {
  const [params] = useSearchParams();
  const token = (params.get('token') || '').trim();
  const { user, refresh } = useAuth();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>(token ? 'busy' : 'idle');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const ran = useRef(false);

  useEffect(() => {
    if (!token || ran.current) return;
    ran.current = true;
    (async () => {
      try {
        const res = await api<{ message: string }>('/api/auth/verify-email', { body: { token } });
        setMessage(res.message || 'Email verified. You can vote now.');
        setState('done');
        await refresh();
      } catch (err) {
        setError(errorMessage(err));
        setState('error');
      }
    })();
  }, [token, refresh]);

  const resend = async () => {
    setSending(true);
    setError('');
    setMessage('');
    try {
      const res = await api<{ message: string }>('/api/auth/verification/resend', { method: 'POST', body: {} });
      setMessage(res.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const verified = !!user?.emailVerified;

  return (
    <div className="auth-page">
      <div className="auth-glow" aria-hidden="true" />
      <div className="container page-narrow">
        <section className="auth-card card reset-card verify-card">
          <div className="reset-hero" aria-hidden="true">
            <div className="reset-hero-text">
              <span className="section-kicker">
                <Mail size={13} /> Email verification
              </span>
              <strong>ONE CLICK TO VOTE</strong>
            </div>
          </div>
          <Link to="/" className="back-link reset-back">
            Back to the stage
          </Link>

          {token ? (
            <>
              <h1 className="display reset-title">{state === 'done' ? 'EMAIL VERIFIED' : state === 'error' ? 'LINK DID NOT WORK' : 'CHECKING YOUR LINK…'}</h1>
              {state === 'busy' && <p className="reset-lede">We are checking your verification link now.</p>}
              {state === 'done' && (
                <div className="reset-done" role="status">
                  <CheckCircle2 size={26} />
                  <strong>You are verified</strong>
                  <p>{message} Open any live battle, listen to both songs, and vote when you are ready.</p>
                  <Link to="/" className="btn btn-gold">
                    Go to the stage <ArrowRight size={16} />
                  </Link>
                </div>
              )}
              {state === 'error' && (
                <>
                  <div className="form-error" role="alert">
                    {error}
                  </div>
                  <p className="reset-lede">
                    Log in and open Verify email to send a new link. A link works once and ends in 24 hours.
                  </p>
                  <Link to="/login" className="btn btn-gold">
                    Log in <ArrowRight size={16} />
                  </Link>
                </>
              )}
            </>
          ) : user ? (
            <>
              <h1 className="display reset-title">{verified ? 'EMAIL VERIFIED' : 'VERIFY YOUR EMAIL'}</h1>
              {verified ? (
                <div className="reset-done" role="status">
                  <CheckCircle2 size={26} />
                  <strong>You are verified</strong>
                  <p>Your email is verified. You can vote in live battles, including Finals Night.</p>
                  <Link to="/" className="btn btn-gold">
                    Go to the stage <ArrowRight size={16} />
                  </Link>
                </div>
              ) : (
                <>
                  <p className="reset-lede">
                    We sent a verification link to <strong>{user.email}</strong>. Open that link to verify your email. You need a verified
                    email before you can vote. The link works once and ends in 24 hours.
                  </p>
                  {message && (
                    <div className="notice notice-good" role="status">
                      {message}
                    </div>
                  )}
                  {error && (
                    <div className="form-error" role="alert">
                      {error}
                    </div>
                  )}
                  <button type="button" className="btn btn-gold" disabled={sending} onClick={resend}>
                    <RefreshCw size={16} /> {sending ? 'Sending…' : 'Send a new verification email'}
                  </button>
                  <p className="auth-fineprint">Check your spam folder if the email does not arrive. You can ask for a new link once a minute.</p>
                </>
              )}
            </>
          ) : (
            <>
              <h1 className="display reset-title">VERIFY YOUR EMAIL</h1>
              <p className="reset-lede">Log in first, then send a verification link to the email on your account.</p>
              <Link to="/login" className="btn btn-gold">
                Log in <ArrowRight size={16} />
              </Link>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
