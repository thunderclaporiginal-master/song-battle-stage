import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Lock, Mic2, ShieldCheck, Sparkles, Ticket, User as UserIcon } from 'lucide-react';
import { useAuth } from '../auth';
import { ApiError, errorMessage } from '../api';

interface Props {
  mode: 'login' | 'register';
}

export default function Login({ mode }: Props) {
  const { login, verifyLogin, register, user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const rawNext = params.get('next') || '/';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';

  // Email and password are uncontrolled native inputs. On Android this lets the browser
  // keyboard and autofill type directly into the field without React resetting the value.
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [role, setRole] = useState<'fan' | 'creator'>(params.get('role') === 'creator' ? 'creator' : 'fan');
  const [website, setWebsite] = useState(''); // honeypot for bots
  const [agree, setAgree] = useState(false);
  const [birthdate, setBirthdate] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needsReload, setNeedsReload] = useState(false);
  // Owner login step 2: the 6-digit code that was e-mailed.
  const [step, setStep] = useState<'form' | 'code'>('form');
  const [pendingEmail, setPendingEmail] = useState('');
  const [code, setCode] = useState('');

  const showError = (err: unknown) => {
    setError(errorMessage(err));
    setNeedsReload(err instanceof ApiError && err.needsReload);
  };

  // Validation errors move focus to the field that needs a fix.
  const focusInput = (el: HTMLInputElement | null) => {
    if (!el) return;
    el.focus();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNeedsReload(false);
    const nameValue = (nameRef.current?.value || '').trim();
    const emailValue = (emailRef.current?.value || '').trim();
    const passwordValue = passwordRef.current?.value || '';
    if (!emailValue) {
      setError('Enter your email.');
      focusInput(emailRef.current);
      return;
    }
    if (mode === 'register' && nameValue.length < 2) {
      setError('Enter a name with at least 2 characters.');
      focusInput(nameRef.current);
      return;
    }
    if (passwordValue.length < 8) {
      setError('Password must be at least 8 characters.');
      focusInput(passwordRef.current);
      return;
    }
    if (mode === 'register' && !agree) {
      setError('Please agree to the Terms of Service and the Privacy Policy.');
      return;
    }
    if (mode === 'register' && !birthdate) {
      setError('Enter your date of birth.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        const result = await login(emailValue, passwordValue);
        if (result.twoFactor) {
          setPendingEmail(emailValue);
          setCode('');
          setStep('code');
          return;
        }
      } else {
        const created = await register({ email: emailValue, password: passwordValue, name: nameValue, role, website, birthdate });
        if (created.emailVerified === false) {
          navigate('/verify-email', { replace: true });
          return;
        }
      }
      navigate(next, { replace: true });
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNeedsReload(false);
    if (code.length !== 6) {
      setError('Enter the 6-digit code from your email.');
      return;
    }
    setBusy(true);
    try {
      await verifyLogin(pendingEmail, code);
      navigate(next, { replace: true });
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-glow" aria-hidden="true" />
      <div className="container auth-grid">
        <section className="auth-pitch">
          <span className="eyebrow">
            <Sparkles size={14} /> Blind song battles
          </span>
          <h1 className="display auth-title">
            THE LABELS
            <br />
            DROP <span className="text-gold">AFTER</span>
            <br />
            THE VOTE.
          </h1>
          <p className="auth-lede">
            Creators put their songs on stage. Fans hear two tracks with no names and no category labels. Listen 20 seconds to each song, vote, then
            find out what you picked.
          </p>
          <ul className="auth-points">
            <li>
              <span className="point-icon">
                <Mic2 size={17} />
              </span>
              <div>
                <strong>For creators</strong>
                <span>Upload, declare your category honestly, and enter blind battles. The crowd decides.</span>
              </div>
            </li>
            <li>
              <span className="point-icon">
                <UserIcon size={17} />
              </span>
              <div>
                <strong>For fans</strong>
                <span>One account, one vote per battle. Chat live, call the winner, and see the reveal.</span>
              </div>
            </li>
            <li>
              <span className="point-icon">
                <ShieldCheck size={17} />
              </span>
              <div>
                <strong>No pay-to-win</strong>
                <span>Money never buys votes or wins. Not now, not ever.</span>
              </div>
            </li>
          </ul>
        </section>

        <section className="auth-card card">
          <div className="auth-tabs" role="tablist">
            <Link to={`/login${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`} className={mode === 'login' ? 'auth-tab active' : 'auth-tab'}>
              Log in
            </Link>
            <Link
              to={`/register${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`}
              className={mode === 'register' ? 'auth-tab active' : 'auth-tab'}
            >
              Create account
            </Link>
          </div>

          {user && (
            <div className="notice notice-good auth-logged-in">
              You are logged in as <strong>{user.name}</strong>.
              <Link to={next} className="text-link">
                Continue <ArrowRight size={14} />
              </Link>
            </div>
          )}

          {!user && (
          <>
          {mode === 'login' && step === 'code' ? (
            <form onSubmit={handleVerify} className="auth-form" noValidate>
              <div className="notice notice-info">
                We sent a 6-digit code to <strong>{pendingEmail}</strong>. Enter it below to finish logging in. The code ends in 10
                minutes.
              </div>
              <label className="field" htmlFor="auth-code">
                <span>Login code</span>
                <input
                  id="auth-code"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={6}
                  placeholder="123456"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  autoFocus
                  required
                />
              </label>
              {error && (
                <div className="form-error" role="alert">
                  <span>{error}</span>
                </div>
              )}
              <button type="submit" className="btn btn-gold btn-block btn-lg" disabled={busy}>
                {busy ? 'Checking…' : 'Verify code'}
                {!busy && <ArrowRight size={18} />}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={() => {
                  setStep('form');
                  setCode('');
                  setError('');
                }}
                disabled={busy}
              >
                Use a different password
              </button>
            </form>
          ) : (
          <form onSubmit={handleSubmit} className="auth-form" noValidate>
            <div className="hp-field" aria-hidden="true">
              <label htmlFor="website">Website</label>
              <input id="website" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
            </div>

            {mode === 'register' && (
              <label className="field" htmlFor="auth-name">
                <span>Display name</span>
                <input
                  ref={nameRef}
                  id="auth-name"
                  name="name"
                  type="text"
                  inputMode="text"
                  placeholder="e.g. Alex Rivera"
                  autoComplete="name"
                  maxLength={40}
                  required
                />
              </label>
            )}

            <label className="field" htmlFor="auth-email">
              <span>Email</span>
              <input
                ref={emailRef}
                id="auth-email"
                name="email"
                type="email"
                inputMode="text"
                placeholder="you@example.com"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                required
              />
            </label>
            <label className="field" htmlFor="auth-password">
              <span>Password</span>
              <div className="pw-wrap">
                <input
                  ref={passwordRef}
                  id="auth-password"
                  name="password"
                  type={showPw ? 'text' : 'password'}
                  inputMode="text"
                  placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="go"
                  minLength={8}
                  required
                />
                <button type="button" className="pw-toggle" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Hide password' : 'Show password'}>
                  {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>

            {mode === 'login' && (
              <div className="auth-forgot-row">
                <Link to="/forgot-password" className="text-link">
                  Forgot password?
                </Link>
              </div>
            )}

            {mode === 'register' && (
              <label className="field" htmlFor="auth-birthdate">
                <span>Date of birth</span>
                <input
                  id="auth-birthdate"
                  name="birthdate"
                  type="date"
                  autoComplete="bday"
                  value={birthdate}
                  onChange={(e) => setBirthdate(e.target.value)}
                  max={new Date().toISOString().slice(0, 10)}
                  required
                />
                <small className="field-hint">You must be 13 or older to join. Buying, selling, or earning needs 18+.</small>
              </label>
            )}

            {/* On register, the role picker sits after Password so Name, Email, and Password stay in the first half of the phone screen. */}
            {mode === 'register' && (
              <div className="field">
                <span>I am joining as</span>
                <div className="role-picker" role="radiogroup" aria-label="Account type">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={role === 'fan'}
                    className={role === 'fan' ? 'role-option active' : 'role-option'}
                    onClick={() => setRole('fan')}
                  >
                    <UserIcon size={18} />
                    <span>
                      <strong>Fan</strong>
                      <small>Listen, vote, chat</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={role === 'creator'}
                    className={role === 'creator' ? 'role-option active' : 'role-option'}
                    onClick={() => setRole('creator')}
                  >
                    <Mic2 size={18} />
                    <span>
                      <strong>Creator</strong>
                      <small>Upload, battle, earn</small>
                    </span>
                  </button>
                </div>
                <small className="field-hint">You can switch from fan to creator later.</small>
              </div>
            )}

            {mode === 'register' && (
              <p className="auth-free-note">
                <Ticket size={16} />
                <span>
                  {role === 'creator'
                    ? 'Your first regular battle is free. Then $5.00 per battle. Tournament entry is $5.00. Creator Pro includes 4 battles monthly.'
                    : 'Fans join free to listen and vote.'}
                </span>
              </p>
            )}

            {mode === 'register' && (
              <div className="check-row">
                <input id="agree-terms" type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>
                  <label htmlFor="agree-terms">
                    <strong>I agree to the Terms of Service and the Privacy Policy.</strong>
                  </label>
                  <small>
                    Read the{' '}
                    <Link to="/terms" target="_blank" rel="noreferrer" className="text-link">
                      Terms
                    </Link>{' '}
                    and the{' '}
                    <Link to="/privacy" target="_blank" rel="noreferrer" className="text-link">
                      Privacy Policy
                    </Link>
                    . I am 13 or older.
                  </small>
                </span>
              </div>
            )}

            {error && (
              <div className="form-error" role="alert">
                <span>{error}</span>
                {needsReload && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.location.reload()}>
                    Reload page
                  </button>
                )}
              </div>
            )}

            <button type="submit" className="btn btn-gold btn-block btn-lg" disabled={busy}>
              {busy ? 'One moment…' : mode === 'login' ? 'Log in to the stage' : 'Create my free account'}
              {!busy && <ArrowRight size={18} />}
            </button>
          </form>
          )}

          <p className="auth-fineprint">
            <Lock size={13} /> Email and password accounts. Card payments are processed securely by Stripe.
          </p>
          </>
          )}
        </section>
      </div>
    </div>
  );
}
