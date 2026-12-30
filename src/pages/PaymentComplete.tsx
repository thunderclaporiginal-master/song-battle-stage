import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, Sparkles } from '../components/icons';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';

// Stripe Checkout sends the buyer back here after payment.
export default function PaymentComplete() {
  const { user, loading } = useAuth();
  const [params] = useSearchParams();
  const sessionId = params.get('session_id') || '';
  const [state, setState] = useState<'loading' | 'done' | 'pending' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (loading) return;
    if (!user) return;
    if (started.current) return;
    started.current = true;
    if (!sessionId) {
      setState('error');
      setMessage('No checkout session was found. Open your wallet to see your payments.');
      return;
    }
    (async () => {
      try {
        const res = await api<{ paid: boolean; message?: string; status?: string }>('/api/stripe/confirm', {
          body: { sessionId },
        });
        if (res.paid) {
          setState('done');
          setMessage(res.message || 'Payment complete. Thank you!');
        } else {
          setState('pending');
          setMessage(res.message || 'Payment is still processing. Reload this page in a moment.');
        }
      } catch (err) {
        setState('error');
        setMessage(errorMessage(err));
      }
    })();
  }, [loading, user, sessionId]);

  return (
    <div className="container page-narrow song-state">
      <div className="card gate-card">
        {loading || state === 'loading' ? (
          <>
            <Sparkles className="spin-slow" size={28} />
            <h1 className="display">CHECKING YOUR PAYMENT…</h1>
          </>
        ) : !user ? (
          <>
            <h1 className="display">LOG IN TO SEE YOUR PAYMENT</h1>
            <p>Log in with the same account you used at checkout.</p>
            <Link to={`/login?next=${encodeURIComponent(`/payment/complete?session_id=${sessionId}`)}`} className="btn btn-gold">
              Log in <ArrowRight size={16} />
            </Link>
          </>
        ) : state === 'done' ? (
          <>
            <span className="gate-icon">
              <Check size={26} />
            </span>
            <h1 className="display">PAYMENT COMPLETE</h1>
            <p>{message}</p>
            <div className="m3-plan-actions">
              <Link to="/wallet" className="btn btn-gold">
                Open wallet and receipts <ArrowRight size={15} />
              </Link>
              <Link to="/" className="btn btn-ghost">
                Back to the stage
              </Link>
            </div>
          </>
        ) : state === 'pending' ? (
          <>
            <h1 className="display">PAYMENT PROCESSING</h1>
            <p>{message}</p>
            <button type="button" className="btn btn-gold" onClick={() => window.location.reload()}>
              Reload
            </button>
          </>
        ) : (
          <>
            <h1 className="display">WE COULD NOT CHECK THE PAYMENT</h1>
            <p>{message}</p>
            <Link to="/wallet" className="btn btn-gold">
              Open wallet <ArrowRight size={15} />
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
