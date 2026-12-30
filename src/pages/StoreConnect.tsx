import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, Lock, ShieldCheck } from '../components/icons';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';

// Simulated secure payment processor payout setup page (test mode).
// Bank details typed here go only to the processor. They are never sent to or stored by Song Face-Off.
export default function StoreConnect() {
  const [params] = useSearchParams();
  const session = params.get('session') || '';
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>(null);
  const [bankName, setBankName] = useState('');
  const [routing, setRouting] = useState('');
  const [account, setAccount] = useState('');

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(`/store/payouts/connect?session=${session}`)}`);
      return;
    }
    if (user.role === 'admin') return;
    if (!session) {
      setError('This payout setup link is missing its session. Open a new payout setup page from your Artist Store.');
      return;
    }
    api<any>(`/api/store/payouts/setup/${encodeURIComponent(session)}`)
      .then(setInfo)
      .catch((err) => setError(errorMessage(err)));
  }, [authLoading, user, session, navigate]);

  const complete = async () => {
    setBusy(true);
    setError('');
    try {
      // Only the session token goes to the app. Bank fields stay on this processor page and are not sent.
      const res = await api<any>('/api/store/payouts/complete', { body: { session } });
      setDone(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container page-narrow">
      <Link to="/me" className="text-link">
        <ArrowLeft size={14} /> Back to your profile
      </Link>
      <div className="card m3-connect-card">
        <span className="section-kicker">
          <Lock size={14} /> Payment processor payouts
        </span>
        <h1 className="display">PAYOUT SETUP</h1>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        {user?.role === 'admin' ? (
          <div className="notice notice-info">
            Admin accounts only run the site. Use a creator account for payout setup.
          </div>
        ) : done ? (
          <>
            <div className="notice notice-good" role="status">
              <Check size={16} /> {done.message}
            </div>
            <div className="m3-connect-summary">
              <p><strong>Processor:</strong> {done.processor}</p>
              <p><strong>Processor account id:</strong> {done.accountId}</p>
              <p><strong>Payouts enabled:</strong> {done.payoutsEnabled ? 'Yes' : 'No'}</p>
              <p><strong>Bank details stored in the app:</strong> No</p>
            </div>
            <p className="field-hint">Test mode only. Simulated test payouts are on. Each Artist Store test sale records a test payout to this connected test account. No real money moves.</p>
            <Link to="/me" className="btn btn-gold btn-block">
              Back to your profile
            </Link>
          </>
        ) : (
          <>
            {!info ? (
              <p className="muted small">Payout setup is not open right now. Use the Payouts tab on your wallet.</p>
            ) : info.mode === 'live' ? (
              <>
                <div className="notice notice-gold">
                  <ShieldCheck size={16} /> {info.processor || 'Payment processor'} · LIVE MODE
                </div>
                <div className="notice notice-info">
                  Live payouts use the wallet payout process. Artist Store sales go to your wallet. Request a payout from the Payouts tab on your wallet, and
                  the stage team sends it through PayPal or Cash App.
                </div>
                <Link to="/wallet" className="btn btn-gold btn-block">
                  Open wallet payouts
                </Link>
              </>
            ) : (
              <>
                <div className="notice notice-gold">
                  <ShieldCheck size={16} /> {info.processor || 'Test Processor'} · TEST MODE · This page stands in for the secure processor payout page. No real money moves.
                </div>
                <p className="muted small">
                  This simulated payout setup is for test mode only. Song Face-Off stores only your test processor account id and payout status. No bank details are stored in the app.
                </p>
                <div className="m3-connect-summary">
                  <p><strong>Artist:</strong> {user?.name}</p>
                  <p><strong>Add-on:</strong> Artist Store active {user?.storeUntil ? `until ${new Date(user.storeUntil).toLocaleDateString()}` : ''}</p>
                  <p><strong>Current status:</strong> {info.connected ? `Connected (${info.accountId})` : 'Not connected'}</p>
                </div>
                <div className="m3-processor-form">
                  <p className="field-hint">Processor test fields only. Leave blank or type test values. They are never sent to or stored by Song Face-Off.</p>
                  <label className="field">
                    <span>Bank name (test, not stored by app)</span>
                    <input value={bankName} onChange={(e) => setBankName(e.target.value)} autoComplete="off" placeholder="Test Bank" />
                  </label>
                  <label className="field">
                    <span>Routing number (test, not stored by app)</span>
                    <input value={routing} onChange={(e) => setRouting(e.target.value)} autoComplete="off" inputMode="numeric" placeholder="000000000" />
                  </label>
                  <label className="field">
                    <span>Account number (test, not stored by app)</span>
                    <input value={account} onChange={(e) => setAccount(e.target.value)} autoComplete="off" inputMode="numeric" placeholder="0000000000" />
                  </label>
                </div>
                <button type="button" className="btn btn-gold btn-block btn-lg" onClick={complete} disabled={busy}>
                  <Lock size={16} /> {busy ? 'Connecting…' : 'Connect test payouts'}
                </button>
                <p className="field-hint">When you connect in test mode, the app receives only a test processor account id (acct_test_…). Simulated test payouts and receipts are on after that. No real money moves.</p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
