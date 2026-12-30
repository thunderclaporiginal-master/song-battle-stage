import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import Stripe from 'stripe';
import { db, nowIso, parseJson } from './db.ts';
import { APP_URL, LIVE_SITE, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET } from './config.ts';
import { HttpError } from './errors.ts';
import { handleStripeDisputeEvent } from './disputes.ts';
import { runStripeRefundHook } from './hooks.ts';

// ---------------------------------------------------------------------------
// Real Stripe Checkout wiring.
// - Card numbers are typed on Stripe Checkout pages, never on our server.
// - Apple Pay and Google Pay show in Stripe Checkout when they are enabled
//   for the Stripe account.
// - Monthly plans use Stripe subscriptions and the Stripe Customer Portal.
// ---------------------------------------------------------------------------

let stripeInstance: Stripe | null = null;

// Stripe uses sk_ keys for full access and rk_ keys for secret keys with chosen permissions.
export function stripeConfigured(): boolean {
  return /^(sk|rk)_(test|live)_/.test(STRIPE_SECRET_KEY);
}

export function stripeClient(): Stripe | null {
  if (!stripeConfigured()) return null;
  // Newer Stripe accounts use Managed Payments, which needs API version 2025-03-31.basil or later.
  if (!stripeInstance) stripeInstance = new Stripe(STRIPE_SECRET_KEY, { apiVersion: '2025-03-31.basil' as any });
  return stripeInstance;
}

export function stripePaymentMode(): 'test' | 'stripe-test' | 'live' {
  if (/^(sk|rk)_live_/.test(STRIPE_SECRET_KEY)) return 'live';
  // The live site stays in live mode even when the key is missing. Paid purchases are
  // then turned off on the server instead of falling back to test cards.
  if (LIVE_SITE) return 'live';
  if (/^(sk|rk)_test_/.test(STRIPE_SECRET_KEY)) return 'stripe-test';
  return 'test';
}

export const SUBSCRIPTION_PURPOSES = new Set(['creator_pro', 'artist_store', 'fan_pass']);

const PURPOSE_LABELS: Record<string, string> = {
  tournament_entry: 'Tournament entry',
  creator_pro: 'Creator Pro monthly plan',
  featured_slot: 'Featured battle slot',
  tip: 'Tip to creator',
  battle_entry: 'Battle entry',
  artist_store: 'Artist Store add-on',
  song_sale: 'Song sale',
  promotion: 'Promotion (song or battle)',
  fan_pass: 'Fan Pass monthly plan',
  sponsor_slot: 'Stage sponsor slot',
  room_fee: 'White-label battle room fee',
  room_entry: 'White-label room battle entry',
};

// ---------------------------------------------------------------------------
// Capture mode: run a normal money function without charging. Its validated
// payment details come back so we can open a Stripe Checkout session.
// ---------------------------------------------------------------------------
export class CheckoutCapture {
  spec: CheckoutSpec;
  constructor(spec: CheckoutSpec) {
    this.spec = spec;
  }
}

export interface CheckoutSpec {
  userId: number;
  purpose: string;
  amountCents: number;
  platformFeeCents: number;
  processorFeeCents?: number;
  creatorId?: number | null;
  meta: Record<string, any>;
  subscription: boolean;
}

let capturing = false;
let fulfillPaymentId: number | null = null;

export function isCapturing(): boolean {
  return capturing;
}

export function getFulfillPaymentId(): number | null {
  return fulfillPaymentId;
}

export function captureCheckoutSpec<T>(fn: () => T): { spec: CheckoutSpec | null; result?: T } {
  const prevCapture = capturing;
  capturing = true;
  try {
    const result = fn();
    return { spec: null, result };
  } catch (err) {
    if (err instanceof CheckoutCapture) return { spec: err.spec };
    throw err;
  } finally {
    capturing = prevCapture;
  }
}

function withFulfillPayment<T>(paymentId: number, fn: () => T): T {
  const prev = fulfillPaymentId;
  fulfillPaymentId = paymentId;
  try {
    return fn();
  } finally {
    fulfillPaymentId = prev;
  }
}

// ---------------------------------------------------------------------------
// Purpose registry. money.ts and stage4.ts register their payment functions.
// ---------------------------------------------------------------------------
type PurposeFn = (userId: number, input: any) => any;
const purposes = new Map<string, PurposeFn>();
const renewalHandlers = new Map<string, (userId: number, amountCents: number, ref: string) => void>();
const cancelHandlers = new Map<string, (userId: number) => void>();

export function registerPurpose(purpose: string, fn: PurposeFn): void {
  purposes.set(purpose, fn);
}

export function registerSubscriptionHandlers(
  purpose: string,
  onRenew: (userId: number, amountCents: number, ref: string) => void,
  onCancel: (userId: number) => void,
): void {
  renewalHandlers.set(purpose, onRenew);
  cancelHandlers.set(purpose, onCancel);
}

function safeReturnPath(value: unknown, fallback = '/wallet'): string {
  const text = String(value || '');
  if (text.startsWith('/') && !text.startsWith('//')) return text;
  return fallback;
}

function receiptCode(): string {
  return `SBS-${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

// ---------------------------------------------------------------------------
// Stripe customer per account (needed for subscriptions and the billing portal)
// ---------------------------------------------------------------------------
async function ensureCustomer(user: any): Promise<string> {
  const stripe = stripeClient();
  if (!stripe) throw new HttpError(503, 'Card checkout is not set up yet.');
  if (user.stripe_customer_id) return user.stripe_customer_id;
  const customer = await stripe.customers.create({
    email: user.email,
    name: user.name,
    metadata: { userId: String(user.id) },
  });
  db.prepare('UPDATE users SET stripe_customer_id = ? WHERE id = ?').run(customer.id, user.id);
  return customer.id;
}

// ---------------------------------------------------------------------------
// Start a Stripe Checkout session for a validated payment spec.
// ---------------------------------------------------------------------------
export async function createStripeCheckout(input: {
  user: any;
  spec: CheckoutSpec;
  replay: { purpose: string; userId: number; input: Record<string, any>; extra?: Record<string, any> };
  returnTo?: string;
}): Promise<any> {
  const stripe = stripeClient();
  if (!stripe) throw new HttpError(503, 'Card checkout is not set up yet.');
  const { user, spec, replay } = input;
  if (!user) throw new HttpError(401, 'Log in to continue.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  if (!Number.isFinite(spec.amountCents) || spec.amountCents <= 0) {
    throw new HttpError(400, 'This payment has no card charge.');
  }
  const subscription = spec.subscription && SUBSCRIPTION_PURPOSES.has(spec.purpose);
  const summary = typeof spec.meta?.summary === 'string' ? spec.meta.summary : PURPOSE_LABELS[spec.purpose] || 'Song Face-Off payment';
  const now = nowIso();
  const meta: Record<string, any> = { ...spec.meta, summary, replay };
  const procFee = spec.processorFeeCents !== undefined ? Math.max(0, Math.round(Number(spec.processorFeeCents))) : undefined;
  const info = db
    .prepare(
      `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, processor_fee_cents, creator_id, status, provider, meta, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', 'stripe', ?, ?)`,
    )
    .run(
      user.id,
      spec.purpose,
      spec.amountCents,
      spec.purpose === 'song_sale' ? 0 : (spec.platformFeeCents ?? spec.amountCents),
      procFee ?? 0,
      spec.creatorId ?? null,
      JSON.stringify(meta),
      now,
    );
  const paymentId = Number(info.lastInsertRowid);

  try {
    const customer = await ensureCustomer(user);
    const returnPath = safeReturnPath(input.returnTo, '/wallet');
    const session = await stripe.checkout.sessions.create({
      mode: subscription ? 'subscription' : 'payment',
      customer,
      client_reference_id: String(user.id),
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: spec.amountCents,
            product_data: {
              name: summary,
              description: PURPOSE_LABELS[spec.purpose] || 'Song Face-Off',
              // Live Stripe accounts require a tax code for inline products. This is the general digital services code.
              tax_code: 'txcd_10000000',
            },
            ...(subscription ? { recurring: { interval: 'month' as const } } : {}),
          },
        },
      ],
      // Card, Apple Pay, and Google Pay show automatically on Stripe Checkout
      // for the payment methods enabled in the Stripe Dashboard.
      success_url: `${APP_URL}/payment/complete?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_URL}${returnPath}`,
      metadata: {
        paymentId: String(paymentId),
        userId: String(user.id),
        purpose: spec.purpose,
      },
      ...(subscription
        ? { subscription_data: { metadata: { paymentId: String(paymentId), userId: String(user.id), purpose: spec.purpose } } }
        : { payment_intent_data: { metadata: { paymentId: String(paymentId), userId: String(user.id), purpose: spec.purpose } } }),
    });
    db.prepare('UPDATE payments SET provider_ref = ? WHERE id = ?').run(session.id, paymentId);
    const row = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as any;
    return {
      checkoutUrl: session.url,
      sessionId: session.id,
      paymentId,
      payment: serializeStripePayment(row),
      subscription,
      message: 'Open the secure Stripe Checkout page to pay with a card, Apple Pay, or Google Pay.',
    };
  } catch (err: any) {
    db.prepare("UPDATE payments SET status = 'failed', failure_reason = ? WHERE id = ?").run(
      String(err?.message || 'Could not start Stripe Checkout.').slice(0, 300),
      paymentId,
    );
    console.error('Stripe Checkout create failed:', err?.message || err);
    throw new HttpError(502, 'Card checkout did not open. Try again in a moment.');
  }
}

function serializeStripePayment(row: any): any {
  if (!row) return null;
  return {
    id: row.id,
    purpose: row.purpose,
    amountCents: row.amount_cents,
    status: row.status,
    provider: row.provider,
    providerRef: row.provider_ref || null,
    receiptCode: row.receipt_code || null,
    createdAt: row.created_at,
    paidAt: row.paid_at || null,
  };
}

// ---------------------------------------------------------------------------
// Fulfill a paid Checkout session (from the webhook or the success page).
// ---------------------------------------------------------------------------
export async function fulfillStripePayment(
  paymentId: number,
  extras: { subscriptionId?: string | null; paymentIntent?: string | null; sessionId?: string | null } = {},
): Promise<any> {
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as any;
  if (!payment) return null;
  if (payment.provider !== 'stripe') return payment;
  if (payment.status === 'paid' || payment.status === 'refunded') return payment;
  if (payment.status !== 'pending') return payment;
  const meta = parseJson<Record<string, any>>(payment.meta, {});
  const replay = meta.replay;
  if (!replay || !replay.purpose) {
    db.prepare("UPDATE payments SET status = 'failed', failure_reason = ? WHERE id = ?").run('Missing payment details.', paymentId);
    return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  }
  const fn = purposes.get(replay.purpose);
  if (!fn) {
    db.prepare("UPDATE payments SET status = 'failed', failure_reason = ? WHERE id = ?").run('Unknown payment type.', paymentId);
    return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  }
  const ref = extras.paymentIntent || extras.subscriptionId || extras.sessionId || payment.provider_ref || null;
  const processorFee = (() => {
    // Stripe's US card fee is 2.9% + 30 cents. The ledger records this estimate.
    return Math.round((payment.amount_cents * 2.9) / 100) + 30;
  })();
  db.prepare(
    "UPDATE payments SET provider_ref = COALESCE(?, provider_ref), processor_fee_cents = CASE WHEN processor_fee_cents > 0 THEN processor_fee_cents ELSE ? END WHERE id = ?",
  ).run(ref, processorFee, paymentId);
  try {
    withFulfillPayment(paymentId, () => fn(replay.userId, { ...(replay.input || {}), extra: replay.extra || {} }));
  } catch (err: any) {
    console.error(`Stripe payment #${paymentId} paid but could not be applied:`, err?.message || err);
    db.prepare("UPDATE payments SET status = 'failed', failure_reason = ? WHERE id = ? AND status = 'pending'").run(
      `Paid on Stripe but could not be applied: ${String(err?.message || 'unknown error')}`.slice(0, 300),
      paymentId,
    );
    return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  }
  const row = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as any;
  if (row && row.status === 'pending') {
    // A free path (or an already-applied effect) can leave the row pending. Mark it paid.
    db.prepare("UPDATE payments SET status = 'paid', receipt_code = COALESCE(receipt_code, ?), paid_at = ? WHERE id = ?").run(
      receiptCode(),
      nowIso(),
      paymentId,
    );
  }
  // Remember Stripe subscription ids so the billing portal and renewals work.
  if (extras.subscriptionId) {
    const col = replay.purpose === 'creator_pro' ? 'stripe_sub_pro' : replay.purpose === 'artist_store' ? 'stripe_sub_store' : replay.purpose === 'fan_pass' ? 'stripe_sub_fan' : null;
    if (col) db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(extras.subscriptionId, payment.user_id);
  }
  return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
}

// ---------------------------------------------------------------------------
// Stripe webhook events
// ---------------------------------------------------------------------------
async function processStripeEvent(event: Stripe.Event): Promise<void> {
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object as Stripe.Checkout.Session;
    const paymentId = Number(session.metadata?.paymentId || 0);
    if (!paymentId) return;
    if (session.mode === 'subscription' || session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
      await fulfillStripePayment(paymentId, {
        subscriptionId: typeof session.subscription === 'string' ? session.subscription : session.subscription?.id || null,
        paymentIntent: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || null,
        sessionId: session.id,
      });
    }
    return;
  }
  if (event.type === 'checkout.session.expired') {
    const session = event.data.object as Stripe.Checkout.Session;
    const paymentId = Number(session.metadata?.paymentId || 0);
    if (paymentId) {
      db.prepare("UPDATE payments SET status = 'closed', failure_reason = COALESCE(failure_reason, 'Checkout expired.') WHERE id = ? AND status = 'pending'").run(paymentId);
    }
    return;
  }
  if (event.type === 'invoice.paid') {
    const invoice = event.data.object as Stripe.Invoice;
    const subId = typeof (invoice as any).subscription === 'string' ? (invoice as any).subscription : (invoice as any).subscription?.id;
    if (!subId) return;
    if (invoice.billing_reason === 'subscription_create') return; // First month is applied by checkout.session.completed.
    const user = findUserBySubscription(subId);
    if (!user) return;
    const renew = renewalHandlers.get(user.purpose);
    if (renew && invoice.amount_paid > 0) {
      renew(user.userId, invoice.amount_paid, invoice.id || subId);
    }
    return;
  }
  if (event.type === 'customer.subscription.deleted') {
    const sub = event.data.object as Stripe.Subscription;
    const user = findUserBySubscription(sub.id);
    if (!user) return;
    const cancel = cancelHandlers.get(user.purpose);
    if (cancel) cancel(user.userId);
    return;
  }
  if (event.type.startsWith('charge.dispute.')) {
    const stripe = stripeClient();
    await handleStripeDisputeEvent(event, stripe);
    return;
  }
  if (event.type === 'charge.refund.updated' || event.type === 'refund.updated' || event.type === 'refund.failed' || event.type === 'refund.created') {
    const refundObj = event.data.object as any;
    runStripeRefundHook({
      id: String(refundObj.id || ''),
      status: String(refundObj.status || ''),
      metadata: refundObj.metadata && typeof refundObj.metadata === 'object' ? refundObj.metadata : {},
    });
  }
}

// Stripe can deliver the same webhook event more than once. Record the event id first so
// every handler (renewals, checkout, refunds, disputes, cancellations) runs at most once.
// If handling fails, release the id so Stripe can retry.
async function handleStripeEvent(event: Stripe.Event): Promise<void> {
  const eventId = String(event.id || '').trim();
  if (eventId) {
    const claimed = db
      .prepare('INSERT OR IGNORE INTO stripe_events (event_id, type, created_at) VALUES (?, ?, ?)')
      .run(eventId, String(event.type || ''), nowIso()).changes;
    if (!claimed) {
      console.log(`Stripe webhook duplicate skipped: ${event.type} ${eventId}`);
      return;
    }
  }
  try {
    await processStripeEvent(event);
  } catch (err) {
    if (eventId) db.prepare('DELETE FROM stripe_events WHERE event_id = ?').run(eventId);
    throw err;
  }
}

function findUserBySubscription(subId: string): { userId: number; purpose: string } | null {
  const rows = db
    .prepare(
      `SELECT id, CASE WHEN stripe_sub_pro = ? THEN 'creator_pro' WHEN stripe_sub_store = ? THEN 'artist_store' WHEN stripe_sub_fan = ? THEN 'fan_pass' END AS purpose
       FROM users WHERE stripe_sub_pro = ? OR stripe_sub_store = ? OR stripe_sub_fan = ? LIMIT 1`,
    )
    .all(subId, subId, subId, subId, subId, subId) as any[];
  if (!rows.length || !rows[0].purpose) return null;
  return { userId: rows[0].id, purpose: rows[0].purpose };
}

export function stripeWebhookHandler(req: Request, res: Response): void {
  const stripe = stripeClient();
  if (!stripe || !STRIPE_WEBHOOK_SECRET) {
    res.status(503).json({ error: 'Stripe webhook is not set up.' });
    return;
  }
  const signature = String(req.headers['stripe-signature'] || '');
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, STRIPE_WEBHOOK_SECRET);
  } catch (err: any) {
    res.status(400).json({ error: `Webhook signature check failed: ${err?.message || 'bad signature'}` });
    return;
  }
  handleStripeEvent(event)
    .then(() => res.json({ received: true }))
    .catch((err) => {
      console.error('Stripe webhook error:', err?.message || err);
      res.status(500).json({ error: 'Webhook handling failed.' });
    });
}

// ---------------------------------------------------------------------------
// Success page confirm (fallback if the webhook is slow or not set up yet).
// ---------------------------------------------------------------------------
export async function confirmCheckoutSession(userId: number, sessionId: string): Promise<any> {
  const stripe = stripeClient();
  if (!stripe) throw new HttpError(503, 'Card checkout is not set up.');
  if (!sessionId || !sessionId.startsWith('cs_')) throw new HttpError(400, 'Checkout session is missing.');
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (Number(session.metadata?.userId || 0) !== userId) throw new HttpError(403, 'This payment belongs to another account.');
  const paymentId = Number(session.metadata?.paymentId || 0);
  if (!paymentId) throw new HttpError(404, 'Payment not found.');
  const paid = session.mode === 'subscription' ? session.status === 'complete' : session.payment_status === 'paid';
  if (!paid) {
    return { paid: false, payment: serializeStripePayment(db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId)), message: 'Payment is not complete yet. Reload this page in a moment.' };
  }
  const row = await fulfillStripePayment(paymentId, {
    subscriptionId: typeof session.subscription === 'string' ? session.subscription : session.subscription?.id || null,
    paymentIntent: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || null,
    sessionId: session.id,
  });
  return {
    paid: true,
    payment: serializeStripePayment(row),
    status: row?.status,
    message: 'Payment complete. Thank you!',
  };
}

// ---------------------------------------------------------------------------
// Stripe Customer Portal: manage or cancel subscriptions.
// ---------------------------------------------------------------------------
export async function createPortalSession(userId: number, returnTo?: string): Promise<{ url: string }> {
  const stripe = stripeClient();
  if (!stripe) throw new HttpError(400, 'Manage subscription is available when Stripe card payments are connected.');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
  if (!user) throw new HttpError(401, 'Log in to manage your subscription.');
  const hasSub = !!(user.stripe_sub_pro || user.stripe_sub_store || user.stripe_sub_fan);
  if (!user.stripe_customer_id || !hasSub) {
    throw new HttpError(400, 'You do not have a Stripe subscription to manage yet.');
  }
  const session = await stripe.billingPortal.sessions.create({
    customer: user.stripe_customer_id,
    return_url: `${APP_URL}${safeReturnPath(returnTo, '/wallet')}`,
  });
  return { url: session.url };
}

async function stripePaymentIntentFor(payment: any): Promise<string> {
  const stripe = stripeClient();
  if (!stripe) throw new Error('Stripe is not connected.');
  const ref = String(payment?.provider_ref || '');
  if (ref.startsWith('pi_')) return ref;
  if (ref.startsWith('cs_')) {
    const session = await stripe.checkout.sessions.retrieve(ref);
    const pi = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
    if (!pi) throw new Error('This Checkout Session has no card charge to refund.');
    return pi;
  }
  throw new Error('This payment has no Stripe card charge reference.');
}

// Sends (or finds) the one Stripe refund for an internal refund row, then waits for Stripe
// to confirm it. A stable metadata tag and idempotency key stop a retry from refunding twice.
export async function confirmStripeRefund(
  payment: any,
  amountCents: number,
  refundId: number | null,
  attempt = 0,
): Promise<{ id: string; status: string }> {
  const stripe = stripeClient();
  if (!stripe) throw new Error('Stripe is not connected.');
  const pi = await stripePaymentIntentFor(payment);
  const tag = refundId ? String(refundId) : `auto-${payment.id}`;
  const existing = await stripe.refunds.list({ payment_intent: pi, limit: 100 });
  const found = existing.data.find((r) => String(r.metadata?.refundId || '') === tag && !['failed', 'canceled'].includes(String(r.status)));
  if (found) return { id: found.id, status: String(found.status) };
  const created = await stripe.refunds.create(
    {
      payment_intent: pi,
      amount: amountCents,
      metadata: { paymentId: String(payment.id), refundId: tag },
    },
    { idempotencyKey: refundId ? `sfo-refund-${payment.id}-${refundId}-${attempt}` : `sfo-refund-auto-${payment.id}-${attempt}` },
  );
  return { id: created.id, status: String(created.status) };
}

// Real Stripe refund for automatic refunds. Callers do not wait on it.
export function refundStripePayment(payment: any, amountCents: number): void {
  if (!payment || payment.provider !== 'stripe' || !stripeClient()) return;
  void confirmStripeRefund(payment, amountCents, null).catch((err) =>
    console.error(`Stripe refund failed for payment #${payment.id}:`, err?.message || err),
  );
}
