import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, errorMessage } from './api';

// Shared payment helpers.
// - With a Stripe key, payments open Stripe Checkout: card numbers never touch our pages.
// - "test" mode only runs on a local server with no Stripe key.

let pricingPromise: Promise<any> | null = null;

export function loadPaymentMode(): Promise<'test' | 'stripe-test' | 'live'> {
  if (!pricingPromise) {
    pricingPromise = api<{ paymentMode?: string }>('/api/pricing').catch(() => null);
  }
  return pricingPromise.then((res) => {
    const mode = res?.paymentMode;
    if (mode === 'live' || mode === 'stripe-test' || mode === 'test') return mode;
    return 'test';
  });
}

export function usePaymentMode(): 'test' | 'stripe-test' | 'live' | null {
  const [mode, setMode] = useState<'test' | 'stripe-test' | 'live' | null>(null);
  useEffect(() => {
    let active = true;
    loadPaymentMode().then((m) => {
      if (active) setMode(m);
    });
    return () => {
      active = false;
    };
  }, []);
  return mode;
}

// If the server opened a Stripe Checkout session, send the browser to Stripe.
// Returns true when a redirect started. The caller should stop then.
export function goToCheckout(res: any): boolean {
  if (res && typeof res.checkoutUrl === 'string' && res.checkoutUrl) {
    window.location.assign(res.checkoutUrl);
    return true;
  }
  return false;
}

export function isLocalTestMode(mode: string | null | undefined): boolean {
  return mode === 'test' || mode === null || mode === undefined;
}

// Links to the Terms and the Refund Policy, placed right next to payment buttons.
export function PayLegalLinks({ prefix = 'By paying, you agree to the' }: { prefix?: string }) {
  return (
    <p className="field-hint pay-legal-links">
      {prefix}{' '}
      <Link to="/terms" target="_blank" rel="noreferrer" className="text-link">
        Terms of Service
      </Link>{' '}
      and the{' '}
      <Link to="/refunds" target="_blank" rel="noreferrer" className="text-link">
        Refund Policy
      </Link>
      .
    </p>
  );
}

// Opens the Stripe Customer Portal so a member can update or cancel a plan.
export async function openBillingPortal(returnTo: string): Promise<void> {
  const res = await api<{ url: string }>('/api/stripe/portal', { body: { returnTo } });
  if (res?.url) window.location.assign(res.url);
}

export function ManageSubscriptionButton({
  returnTo,
  label = 'Manage / Cancel Subscription',
  className = 'btn btn-outline btn-sm',
}: {
  returnTo: string;
  label?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mode = usePaymentMode();
  if (isLocalTestMode(mode)) return null;
  const open = async () => {
    setBusy(true);
    setError('');
    try {
      await openBillingPortal(returnTo);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className={className} onClick={open} disabled={busy}>
        {busy ? 'Opening…' : label}
      </button>
      {error && <p className="field-hint">{error}</p>}
    </>
  );
}
