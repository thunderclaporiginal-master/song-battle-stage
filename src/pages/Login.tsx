import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Lock, Mic2, ShieldCheck, Sparkles, User as UserIcon } from 'lucide-react';
import { useAuth } from '../auth';
import { ApiError, errorMessage } from '../api';

interface Props {
  mode: 'login' | 'register';
}

const DEMOS = [
  { label: 'Fan · Fan Pass', sub: 'fan1@stage.test', email: 'fan1@stage.test', password: 'Fan12345!', tone: 'cyan' },
  { label: 'Creator · Pro', sub: 'nova@stage.test', email: 'nova@stage.test', password: 'Creator12345!', tone: 'gold' },
  { label: 'Admin', sub: 'admin@stage.test', email: 'admin@stage.test', password: 'Admin123!', tone: 'red' },
];

export default function Login({ mode }: Props) {
  const { login, register, user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const rawNext = params.get('next') || '/';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';

  // Email and password are uncontrolled native inputs. On Android this lets the browser
  // keyboard and autofill type directly into the field without React resetting the value.
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [role, setRole] = useState<'fan' | 'creator'>('fan');
  const [website, setWebsite] = useState(''); // honeypot for bots
  const [agree, setAgree] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState('');
  const [demoOn, setDemoOn] = useState(false);
  const [error, setError] = useState('');
  const [needsReload, setNeedsReload] = useState(false);

  // Demo accounts and their passwords show only when the server allows demo login.
  // Production turns them off; local use and staging turn them on.
  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active) setDemoOn(!!d?.demoLogin);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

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
    setBusy(true);
    try {
      if (mode === 'login') await login(emailValue, passwordValue);
      else await register({ email: emailValue, password: passwordValue, name: nameValue, role, website });
      navigate(next, { replace: true });
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const demoLogin = async (demo: (typeof DEMOS)[number]) => {
    setError('');
    setNeedsReload(false);
    setDemoBusy(demo.email);
    try {
      await login(demo.email, demo.password);
      navigate(next, { replace: true });
    } catch (err) {
      showError(err);
    } finally {
      setDemoBusy('');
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
            Creators put their songs on stage. Fans hear two tracks with no names and no category labels. Listen for 20 seconds, vote, then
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
                <small className="field-hint">You can switch from fan to creator later. Admins are assigned by the stage.</small>
              </div>
            )}

            {mode === 'register' && (
              <label className="check-row">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>
                  <strong>I agree to the Terms of Service and the Privacy Policy.</strong>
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
              </label>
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

          <p className="auth-fineprint">
            <Lock size={13} /> Email and password accounts. Demo payments later use Stripe test mode only.
          </p>

          {/* Demo accounts sit below the form so Email, Password, and Log in stay in the first half of the phone screen. */}
          {demoOn && (
          <div className="demo-box demo-box-bottom">
            <div className="demo-title">
              <span>Demo quick login · one tap, no typing</span>
              <small>Test accounts with seeded songs and battles</small>
            </div>
            <div className="demo-buttons">
              {DEMOS.map((d) => (
                <button
                  key={d.email}
                  type="button"
                  className={`demo-btn demo-${d.tone}`}
                  onClick={() => demoLogin(d)}
                  disabled={!!demoBusy}
                  aria-label={`Log in as ${d.label} (${d.sub})`}
                >
                  <span className="demo-label">{demoBusy === d.email ? 'Logging in…' : d.label}</span>
                  <span className="demo-email">{d.sub}</span>
                </button>
              ))}
            </div>
            <p className="demo-note">
              Passwords: fan <code>Fan12345!</code> · creator <code>Creator12345!</code> · admin <code>Admin123!</code>
            </p>
          </div>
          )}
          </>
          )}
        </section>
      </div>
    </div>
  );
}
