import crypto from 'node:crypto';
import { db, nowIso, addDaysIso, addHoursIso, addMinutesIso, parseJson } from './db.ts';
import {
  GENRES,
  PRICING,
  TIP_PLATFORM_FEE_PCT,
  WEEKEND,
  PAYOUT_METHODS,
  LIVE_PAYOUT_METHODS,
  TEST_CARD_OK,
  TEST_CARD_DECLINE,
  STRIPE_SECRET_KEY,
  LIVE_SITE,
} from './config.ts';
import { HttpError } from './errors.ts';
import { requireAdult } from './age.ts';
import {
  CheckoutCapture,
  getFulfillPaymentId,
  isCapturing,
  registerPurpose,
  registerSubscriptionHandlers,
  confirmStripeRefund,
  stripeConfigured,
  stripeClient,
  stripePaymentMode,
} from './checkout.ts';
import { activeDisputeHoldCents, listStripeDisputes } from './disputes.ts';
import { broadcast, userRoom } from './bus.ts';
import { createBattle, finalizeExpiredBattles, getUserById, isDeletedUser, isFanPass, isPro, isStoreActive, notify, serializeSong } from './engine.ts';
import { grantBadge } from './rewards.ts';
import { setBattleFinalizedHook, setStripeRefundHook } from './hooks.ts';

// ---------------------------------------------------------------------------
// Stage 3 money rules
// - Test mode first. No real money moves until the owner approves live payments.
// - Money buys stage, status, and access. It never buys votes or wins.
// ---------------------------------------------------------------------------

export function formatMoney(cents: number): string {
  return `$${(Number(cents || 0) / 100).toFixed(2)}`;
}

// Automatic refunds through Stripe stay in processing until Stripe confirms the card refund.
function autoRefundInitialStatus(payment: any): 'processing' | 'approved' {
  return payment.provider === 'stripe' ? 'processing' : 'approved';
}

// Use Stripe's refund status to finish an internal refund automatically. This runs from the
// charge.refund.updated webhook and from the money clock, so a refund stuck in processing or
// waiting on a manual approval still completes without an admin click.
function refreshStripeRefund(refundRow: any, stripeRefund: { id: string; status: string }): void {
  if (!refundRow || !stripeRefund) return;
  const stripeId = String(stripeRefund.id || '');
  const stripeStatus = String(stripeRefund.status || '');
  const now = nowIso();
  const current = db.prepare('SELECT * FROM refunds WHERE id = ?').get(refundRow.id) as any;
  if (!current) return;
  const payment = getPaymentRow(current.payment_id);

  if (stripeStatus === 'succeeded') {
    if (current.status === 'approved' || current.status === 'denied') {
      if (stripeId && !current.stripe_refund_id) db.prepare('UPDATE refunds SET stripe_refund_id = ? WHERE id = ?').run(stripeId, current.id);
      return;
    }
    let notifyUser = false;
    let notifyAmount = 0;
    const tx = db.transaction(() => {
      const fresh = db.prepare('SELECT * FROM refunds WHERE id = ?').get(current.id) as any;
      if (!fresh || fresh.status === 'approved' || fresh.status === 'denied') return;
      const freshPayment = getPaymentRow(fresh.payment_id);
      if (freshPayment && freshPayment.status === 'paid') {
        reversePurposeForRefund(freshPayment, fresh);
        db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ? AND status = 'paid'").run(freshPayment.id);
        db.prepare(
          "UPDATE refunds SET status = 'approved', admin_note = CASE WHEN admin_note IS NULL OR admin_note = '' THEN ? ELSE admin_note END, resolved_at = COALESCE(resolved_at, ?), stripe_refund_id = ?, last_error = NULL WHERE id = ? AND status IN ('requested', 'processing', 'failed')",
        ).run('Refund approved after Stripe confirmed it.', now, stripeId || fresh.stripe_refund_id || null, fresh.id);
        notifyUser = true;
        notifyAmount = fresh.amount_cents;
      } else {
        db.prepare(
          "UPDATE refunds SET status = 'approved', resolved_at = COALESCE(resolved_at, ?), stripe_refund_id = ?, last_error = NULL WHERE id = ? AND status IN ('requested', 'processing', 'failed')",
        ).run(now, stripeId || fresh.stripe_refund_id || null, fresh.id);
      }
    });
    tx();
    if (notifyUser) {
      notify(
        current.user_id,
        'refund_update',
        'Refund approved',
        `Your ${formatMoney(notifyAmount)} refund was approved. It returns to your card in 5 to 10 business days.`,
        '/wallet',
      );
    }
    return;
  }

  if (['failed', 'canceled'].includes(stripeStatus)) {
    if (current.status === 'approved' || current.status === 'denied') return;
    const message = `Stripe refund ${stripeStatus}.`;
    if (payment && payment.status === 'paid') {
      db.prepare(
        "UPDATE refunds SET status = 'requested', last_error = ?, stripe_refund_id = COALESCE(?, stripe_refund_id), stripe_attempt = COALESCE(stripe_attempt, 0) + 1 WHERE id = ? AND status IN ('requested', 'processing', 'failed')",
      ).run(message, stripeId || null, current.id);
    } else {
      db.prepare(
        "UPDATE refunds SET status = 'failed', last_error = ?, stripe_refund_id = COALESCE(?, stripe_refund_id), stripe_attempt = COALESCE(stripe_attempt, 0) + 1 WHERE id = ? AND status IN ('processing', 'failed')",
      ).run(message, stripeId || null, current.id);
    }
    return;
  }

  db.prepare(
    "UPDATE refunds SET stripe_refund_id = COALESCE(?, stripe_refund_id), last_error = ? WHERE id = ? AND status IN ('processing', 'requested')",
  ).run(stripeId || null, `Stripe has not confirmed this refund yet (status: ${stripeStatus || 'pending'}).`, current.id);
}

export function applyStripeRefundUpdate(stripeRefund: { id?: string; status?: string; metadata?: Record<string, any> }): void {
  const stripeId = String(stripeRefund?.id || '');
  let row: any = null;
  if (stripeId) row = db.prepare('SELECT * FROM refunds WHERE stripe_refund_id = ? ORDER BY id DESC LIMIT 1').get(stripeId);
  if (!row) {
    const metaRefundId = Number(stripeRefund?.metadata?.refundId || 0);
    if (metaRefundId) row = db.prepare('SELECT * FROM refunds WHERE id = ?').get(metaRefundId);
  }
  if (row) refreshStripeRefund(row, { id: stripeId, status: String(stripeRefund?.status || '') });
}

setStripeRefundHook(applyStripeRefundUpdate);

function startStripeAutoRefund(payment: any, amountCents: number, refundId: number, attempt = 0): void {
  if (payment.provider !== 'stripe') return;
  void confirmStripeRefund(payment, amountCents, refundId, attempt)
    .then((result) => {
      const row = db.prepare('SELECT * FROM refunds WHERE id = ?').get(refundId);
      if (row) refreshStripeRefund(row, result);
    })
    .catch((err) => {
      db.prepare("UPDATE refunds SET status = 'failed', last_error = ?, stripe_attempt = COALESCE(stripe_attempt, 0) + 1 WHERE id = ? AND status = 'processing'").run(
        String(err?.message || 'Stripe refund failed.').slice(0, 500),
        refundId,
      );
    });
}

let refundSyncRunning = false;
let lastRefundSyncAt = 0;
const REFUND_SYNC_MS = Math.max(5000, Number(process.env.SBS_REFUND_CHECK_MS || 300000));

async function reconcilePendingStripeRefunds(): Promise<void> {
  const stripe = stripeClient();
  if (!stripe || refundSyncRunning) return;
  refundSyncRunning = true;
  try {
    const rows = db
      .prepare(
        "SELECT * FROM refunds WHERE status IN ('processing', 'failed', 'requested') AND ((stripe_refund_id IS NOT NULL AND stripe_refund_id != '') OR status = 'processing') ORDER BY id DESC LIMIT 40",
      )
      .all() as any[];
    for (const row of rows) {
      try {
        if (row.stripe_refund_id) {
          const stripeRefund = await stripe.refunds.retrieve(row.stripe_refund_id);
          refreshStripeRefund(row, { id: stripeRefund.id, status: String(stripeRefund.status || '') });
          continue;
        }
        // Old processing refunds may not have a Stripe id yet. Find the existing refund by metadata.
        if (row.status === 'processing') {
          const payment = getPaymentRow(row.payment_id);
          if (!payment || payment.provider !== 'stripe') continue;
          const found = await confirmStripeRefund(payment, row.amount_cents, row.id, Number(row.stripe_attempt || 0));
          refreshStripeRefund(row, found);
        }
      } catch (err) {
        console.error('Stripe refund sync failed for refund', row.id, err);
      }
    }
  } finally {
    refundSyncRunning = false;
  }
}

function maybeReconcileStripeRefunds(): void {
  if (!stripeConfigured() || refundSyncRunning) return;
  const now = Date.now();
  if (now - lastRefundSyncAt < REFUND_SYNC_MS) return;
  lastRefundSyncAt = now;
  void reconcilePendingStripeRefunds().catch((err) => console.error('Stripe refund sync failed:', err));
}

export function paymentsMode(): 'test' | 'stripe-test' | 'live' {
  return stripePaymentMode();
}

// Local test mode (no Stripe key) is the only mode that takes a test card number.
// With a Stripe key, every charge goes through Stripe Checkout.
function assertLocalTestMode(): void {
  if (LIVE_SITE) {
    throw new HttpError(503, 'Card payments are temporarily unavailable. Please try again later.');
  }
  if (STRIPE_SECRET_KEY && !getFulfillPaymentId()) {
    throw new HttpError(409, 'Use the secure Stripe Checkout page to pay. Card numbers are never sent to this server.');
  }
}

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

export const PAYOUT_METHOD_LABELS: Record<string, string> = {
  bank_test: 'Test bank transfer',
  paypal: 'PayPal (test)',
  cashapp: 'Cash App (test)',
  paypal_live: 'PayPal',
  cashapp_live: 'Cash App',
  processor_test: 'Automatic processor payout (test)',
  host_payout_test: 'Room host earnings record',
};

export function isLiveMoney(): boolean {
  return paymentsMode() === 'live';
}

// Methods shown in the wallet Payouts tab: real methods in live mode, test methods otherwise.
export function payoutMethodOptions(): Array<{ value: string; label: string }> {
  const keys: readonly string[] = isLiveMoney() ? LIVE_PAYOUT_METHODS : PAYOUT_METHODS;
  return keys.map((value) => ({ value, label: PAYOUT_METHOD_LABELS[value] || value }));
}

const TEST_CARD_HINT = `Test mode only. Use the test card ${TEST_CARD_OK.replace(/(\d{4})/g, '$1 ').trim()} to pay, or ${TEST_CARD_DECLINE.replace(/(\d{4})/g, '$1 ').trim()} to test a failed payment.`;

function classifyTestCard(cardNumber: unknown): { ok: boolean } {
  if (cardNumber === undefined || cardNumber === null || String(cardNumber).trim() === '') return { ok: true };
  const digits = String(cardNumber).replace(/[\s-]/g, '');
  if (digits === TEST_CARD_OK) return { ok: true };
  if (digits === TEST_CARD_DECLINE) return { ok: false };
  throw new HttpError(400, TEST_CARD_HINT);
}

export function platformLedgerUserId(): number {
  const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() as any;
  return admin?.id || 0;
}

export function addLedger(userId: number, kind: string, amountCents: number, description: string, refType: string | null, refId: number | null): void {
  db.prepare(
    'INSERT INTO ledger (user_id, kind, amount_cents, description, ref_type, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(userId, kind, amountCents, description, refType, refId, nowIso());
}

function receiptCode(): string {
  return `SBS-T${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

export interface PaymentAttempt {
  paid: boolean;
  payment: any;
}

export function getPaymentRow(id: number): any {
  return db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
}

// Purposes where the whole payment (minus the card fee) is platform revenue.
const PLATFORM_ONLY_PURPOSES = new Set([
  'battle_entry',
  'creator_pro',
  'artist_store',
  'fan_pass',
  'featured_slot',
  'promotion',
  'sponsor_slot',
  'room_fee',
]);

// Inserts a test-mode payment row. Paid rows get a receipt code. Declined test cards
// become "failed" rows so the admin money queue can retry or close them.
function createPaymentAttempt(input: {
  userId: number;
  purpose: string;
  amountCents: number;
  platformFeeCents?: number;
  processorFeeCents?: number;
  creatorId?: number | null;
  meta?: Record<string, any>;
  cardNumber?: unknown;
}): PaymentAttempt {
  assertLocalTestMode();
  const user = getUserById(input.userId);
  if (!user) throw new HttpError(401, 'Log in to continue.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  const card = classifyTestCard(input.cardNumber);
  const now = nowIso();
  const meta = JSON.stringify(input.meta || {});
  // The payment processor keeps its fee first. Everything after that is shared.
  const procFee = input.processorFeeCents !== undefined ? Math.max(0, Math.round(Number(input.processorFeeCents))) : processorFeeFor(input.amountCents);
  const platformFee = PLATFORM_ONLY_PURPOSES.has(input.purpose)
    ? Math.max(0, input.amountCents - procFee)
    : Math.max(0, Math.round(Number(input.platformFeeCents ?? 0)));
  if (!card.ok) {
    const info = db
      .prepare(
        `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, processor_fee_cents, creator_id, status, provider, meta, failure_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'failed', 'test', ?, ?, ?)`,
      )
      .run(input.userId, input.purpose, input.amountCents, platformFee, 0, input.creatorId ?? null, meta, 'Test card declined.', now);
    return { paid: false, payment: getPaymentRow(Number(info.lastInsertRowid)) };
  }
  const code = receiptCode();
  const info = db
    .prepare(
      `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, processor_fee_cents, creator_id, status, provider, meta, receipt_code, created_at, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, 'paid', 'test', ?, ?, ?, ?)`,
    )
    .run(input.userId, input.purpose, input.amountCents, platformFee, procFee, input.creatorId ?? null, meta, code, now, now);
  return { paid: true, payment: getPaymentRow(Number(info.lastInsertRowid)) };
}

// Runs the payment attempt and the purpose effect in one transaction. A declined card
// keeps its failed payment row; a paid row is rolled back if the effect cannot apply.
export function payAndFulfill(
  input: Parameters<typeof createPaymentAttempt>[0],
  fulfill: (payment: any) => void,
): PaymentAttempt {
  // Stripe Checkout return path: use the pending payment row that was paid on Stripe.
  // Only adults can buy, sell, or earn on the site.
  const buyer = getUserById(input.userId);
  if (!buyer) throw new HttpError(401, 'Log in to continue.');
  requireAdult(buyer);
  const fulfillId = getFulfillPaymentId();
  if (fulfillId) {
    const tx = db.transaction(() => {
      const row = getPaymentRow(fulfillId);
      if (!row) throw new HttpError(404, 'Payment not found.');
      if (row.status === 'paid' || row.status === 'refunded') return { paid: row.status === 'paid', payment: row };
      if (row.status !== 'pending') throw new HttpError(409, 'This payment is no longer pending.');
      const now = nowIso();
      const code = row.receipt_code || receiptCode();
      db.prepare("UPDATE payments SET status = 'paid', receipt_code = ?, paid_at = ?, failure_reason = NULL WHERE id = ?").run(code, now, row.id);
      const paid = getPaymentRow(row.id);
      fulfill(paid);
      return { paid: true, payment: paid };
    });
    return tx();
  }
  // A $0 item (free room entry, free first battle, free tournament entry) needs no card
  // and no Stripe page. Save it as a paid zero receipt and run its effect at once.
  if (input.amountCents <= 0) {
    const tx = db.transaction(() => {
      const user = getUserById(input.userId);
      if (!user) throw new HttpError(401, 'Log in to continue.');
      if (user.suspended) throw new HttpError(403, 'This account is suspended.');
      const now = nowIso();
      const meta = JSON.stringify(input.meta || {});
      const code = receiptCode();
      const info = db
        .prepare(
          `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, processor_fee_cents, creator_id, status, provider, meta, receipt_code, created_at, paid_at)
           VALUES (?, ?, 0, 0, 0, ?, 'paid', 'free', ?, ?, ?, ?)`,
        )
        .run(input.userId, input.purpose, input.creatorId ?? null, meta, code, now, now);
      const paid = getPaymentRow(Number(info.lastInsertRowid));
      fulfill(paid);
      return { paid: true, payment: paid };
    });
    return tx();
  }
  // Real Stripe mode: stop before any charge and hand the validated payment to Checkout.
  if (isCapturing() && input.amountCents > 0) {
    throw new CheckoutCapture({
      userId: input.userId,
      purpose: input.purpose,
      amountCents: input.amountCents,
      platformFeeCents: input.platformFeeCents ?? input.amountCents,
      processorFeeCents: input.processorFeeCents,
      creatorId: input.creatorId ?? null,
      meta: input.meta || {},
      subscription: ['creator_pro', 'artist_store', 'fan_pass'].includes(input.purpose),
    });
  }
  const tx = db.transaction(() => {
    const attempt = createPaymentAttempt(input);
    if (attempt.paid) fulfill(attempt.payment);
    return attempt;
  });
  return tx();
}

export function requirePaid(attempt: PaymentAttempt): any {
  if (!attempt.paid) {
    throw new HttpError(402, 'Payment failed. The card was declined. No money moved.', {
      paymentId: attempt.payment.id,
      paymentStatus: 'failed',
    });
  }
  return attempt.payment;
}

// ---------------------------------------------------------------------------
// Payment serialization
// ---------------------------------------------------------------------------
function latestRefundForPayment(paymentId: number): any {
  return db.prepare('SELECT * FROM refunds WHERE payment_id = ? ORDER BY id DESC LIMIT 1').get(paymentId);
}

export function serializePayment(p: any): any {
  const refund = latestRefundForPayment(p.id);
  const meta = parseJson<Record<string, any>>(p.meta, {});
  return {
    id: p.id,
    userId: p.user_id,
    purpose: p.purpose,
    purposeLabel: PURPOSE_LABELS[p.purpose] || 'Payment',
    summary: typeof meta.summary === 'string' ? meta.summary : PURPOSE_LABELS[p.purpose] || 'Payment',
    amountCents: p.amount_cents,
    platformFeeCents: p.platform_fee_cents || 0,
    processorFeeCents: p.processor_fee_cents || 0,
    // Tips stay blind: the receipt never links a tip to a creator before the voter sees the reveal.
    creatorId: p.purpose === 'tip' ? null : p.creator_id || null,
    status: p.status,
    provider: p.provider,
    receiptCode: p.receipt_code || null,
    failureReason: p.failure_reason || null,
    createdAt: p.created_at,
    paidAt: p.paid_at || null,
    refundable: p.status === 'paid' && !refund,
    refund: refund
      ? {
          id: refund.id,
          status: refund.status,
          reason: refund.reason,
          amountCents: refund.amount_cents,
          adminNote: refund.admin_note || '',
          createdAt: refund.created_at,
          resolvedAt: refund.resolved_at || null,
        }
      : null,
  };
}

// ---------------------------------------------------------------------------
// Purpose effects (paid payments only)
// ---------------------------------------------------------------------------
function applyTip(payment: any, opts: { notifyUser?: boolean } = {}): void {
  const meta = parseJson<Record<string, any>>(payment.meta, {});
  const creatorId = payment.creator_id;
  const procFee = payment.processor_fee_cents || 0;
  const net = payment.amount_cents - payment.platform_fee_cents - procFee;
  const creator = getUserById(creatorId);
  const tipper = getUserById(payment.user_id);
  if (!creator) throw new HttpError(404, 'Creator not found.');
  db.prepare('UPDATE users SET wallet_cents = wallet_cents + ?, total_earnings_cents = total_earnings_cents + ? WHERE id = ?').run(
    net,
    net,
    creatorId,
  );
  const battleLabel = meta.battleTitle ? `"${meta.battleTitle}"` : 'a live battle';
  const sideLabel = meta.side ? `Song ${meta.side}` : 'a song';
  addLedger(creatorId, 'tip', net, `Tip from ${tipper?.name || 'a fan'} in ${battleLabel}`, 'payment', payment.id);
  addLedger(payment.user_id, 'tip_sent', -payment.amount_cents, `Tip to the artist behind ${sideLabel} in ${battleLabel}`, 'payment', payment.id);
  if (payment.platform_fee_cents > 0) {
    addLedger(
      platformLedgerUserId(),
      'platform_fee',
      payment.platform_fee_cents,
      `Platform cut (${TIP_PLATFORM_FEE_PCT}%) on tip payment #${payment.id}`,
      'payment',
      payment.id,
    );
  }
  notify(
    creatorId,
    'tip_received',
    'Tip received!',
    `${tipper?.name || 'A fan'} sent a ${formatMoney(payment.amount_cents)} tip during ${battleLabel}. After the card fee (${formatMoney(procFee)}) and the platform cut, you keep ${formatMoney(net)}.`,
    '/wallet',
  );
  if (opts.notifyUser) {
    notify(
      payment.user_id,
      'payment_receipt',
      'Payment complete',
      `Your tip of ${formatMoney(payment.amount_cents)} was paid. Receipt ${payment.receipt_code}.`,
      '/wallet',
    );
  }
}

export function sendTip(userId: number, battleId: number, input: any): any {
  finalizeExpiredBattles();
  const battle = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
  if (!battle) throw new HttpError(404, 'Battle not found.');
  const afterBattle = battle.status === 'finished';
  if (battle.status !== 'live' && !afterBattle) throw new HttpError(409, 'Tips are closed for this battle.');
  const songId = Number(input?.songId);
  let side: 'A' | 'B';
  let song: any;
  if (songId === battle.song_a_id) {
    side = 'A';
    song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId);
  } else if (songId === battle.song_b_id) {
    side = 'B';
    song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId);
  } else {
    throw new HttpError(400, 'Pick Artist A or Artist B to tip.');
  }
  if (!song) throw new HttpError(404, 'Song not found.');
  if (afterBattle) {
    if (!battle.winner_song_id) throw new HttpError(409, 'Tips after the battle are open only when there is a winner.');
    if (battle.winner_song_id !== songId) throw new HttpError(409, 'After the battle ends, you can tip only the winner.');
  }
  if (song.creator_id === userId) throw new HttpError(403, 'You cannot tip your own song.');
  const amountCents = Math.round(Number(input?.amountCents));
  if (!Number.isFinite(amountCents) || amountCents < PRICING.minTipCents || amountCents > PRICING.maxTipCents) {
    throw new HttpError(400, `Tips can be between ${formatMoney(PRICING.minTipCents)} and ${formatMoney(PRICING.maxTipCents)}.`);
  }
  // Card fee comes off first. Then the artist gets 90% and the platform 10% of the rest.
  const processorFeeCents = processorFeeFor(amountCents);
  const distributable = Math.max(0, amountCents - processorFeeCents);
  const netCents = Math.round((distributable * (100 - TIP_PLATFORM_FEE_PCT)) / 100);
  const platformFeeCents = distributable - netCents;
  const meta = {
    battleId: battle.id,
    battleTitle: battle.title || 'Battle',
    side,
    summary: `Tip · Song ${side} in "${battle.title || 'Battle'}"`,
  };
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'tip',
      amountCents,
      platformFeeCents,
      processorFeeCents,
      creatorId: song.creator_id,
      meta,
      cardNumber: input?.cardNumber,
    },
    (payment) => applyTip(payment, { notifyUser: true }),
  );
  const payment = requirePaid(attempt);
  broadcast('money:update', { event: 'tip' }, userRoom(song.creator_id));
  return {
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    amountCents,
    processorFeeCents,
    platformFeeCents,
    netCents,
    message: `Tip sent to ${afterBattle ? 'the winner' : `the artist behind Song ${side}`}. The artist gets ${formatMoney(netCents)} after the card fee (${formatMoney(processorFeeCents)}) and the platform cut. A tip is not a vote. Receipt ${payment.receipt_code}.`,
    afterBattle,
  };
}

function applyPro(payment: any, opts: { notifyUser?: boolean } = {}): void {
  const user = getUserById(payment.user_id);
  if (!user) throw new HttpError(404, 'Account not found.');
  const base = user.plan === 'pro' && user.plan_renews_at && user.plan_renews_at > nowIso() ? new Date(user.plan_renews_at) : new Date();
  const renewsAt = addDaysIso(PRICING.proDays, base);
  db.prepare("UPDATE users SET plan = 'pro', plan_renews_at = ? WHERE id = ?").run(renewsAt, user.id);
  addLedger(user.id, 'plan_purchase', -payment.amount_cents, 'Creator Pro monthly plan', 'payment', payment.id);
  addLedger(platformLedgerUserId(), 'platform_fee', payment.platform_fee_cents, `Creator Pro plan payment #${payment.id} (after card fee)`, 'payment', payment.id);
  notify(
    user.id,
    'pro_active',
    'Creator Pro is active',
    `Your Creator Pro plan is active until ${new Date(renewsAt).toLocaleDateString()}. Receipt ${payment.receipt_code}.`,
    '/pro',
  );
  if (opts.notifyUser) {
    notify(user.id, 'payment_receipt', 'Payment complete', `Creator Pro paid. Receipt ${payment.receipt_code}.`, '/wallet');
  }
}

export function subscribeCreatorPro(userId: number, input: any): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to subscribe.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  if (user.role === 'fan') throw new HttpError(403, 'Switch to a creator account first to use Creator Pro.');
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'creator_pro',
      amountCents: PRICING.creatorProCents,
      platformFeeCents: PRICING.creatorProCents,
      meta: { summary: `Creator Pro · ${PRICING.proDays} days` },
      cardNumber: input?.cardNumber,
    },
    (payment) => applyPro(payment, { notifyUser: true }),
  );
  const payment = requirePaid(attempt);
  const updated = getUserById(userId);
  return {
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    plan: 'pro',
    planRenewsAt: updated.plan_renews_at,
    message: `Creator Pro is active. Receipt ${payment.receipt_code}.`,
  };
}

// ---------------------------------------------------------------------------
// Battle entry: join free to chat and vote. Creators pay to battle.
// Each new creator gets one free first battle (PRICING.freeBattles).
// ---------------------------------------------------------------------------
// A creator still has a free battle when they have fought fewer battles than the free
// allowance and no free entry is waiting in the queue right now.
export function hasFreeFirstBattle(userId: number): boolean {
  if (PRICING.freeBattles <= 0) return false;
  const rows = db
    .prepare("SELECT meta FROM payments WHERE user_id = ? AND purpose = 'battle_entry' AND status = 'paid'")
    .all(userId) as Array<{ meta: string }>;
  let fought = 0;
  let waitingFree = 0;
  for (const row of rows) {
    const meta = parseJson<Record<string, any>>(row.meta, {});
    if (meta.stage === 'matched') fought += 1;
    else if (meta.freeBattle && meta.stage === 'queued') waitingFree += 1;
  }
  return fought + waitingFree < PRICING.freeBattles;
}

export const PRO_MONTHLY_BATTLES = 4;

// Creator Pro includes 4 regular battle entries each month.
export function proBattlesLeftThisMonth(userId: number): number {
  const user = getUserById(userId);
  if (!user || !isPro(user)) return 0;
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const rows = db
    .prepare("SELECT meta FROM payments WHERE user_id = ? AND purpose = 'battle_entry' AND status = 'paid' AND created_at >= ?")
    .all(userId, monthStart.toISOString()) as Array<{ meta: string }>;
  let used = 0;
  for (const row of rows) {
    const meta = parseJson<Record<string, any>>(row.meta, {});
    if (meta.proFree && (meta.stage === 'matched' || meta.stage === 'queued')) used += 1;
  }
  return Math.max(0, PRO_MONTHLY_BATTLES - used);
}

export function isProFreeEntry(payment: any): boolean {
  return !!parseJson<Record<string, any>>(payment?.meta || '{}', {}).proFree;
}

// A free first battle is a paid test receipt with a $0.00 amount and no card charge.
function createFreeBattleEntry(userId: number, song: any, mode: string): any {
  const now = nowIso();
  const summary = `Free first battle · "${song.title}"`;
  const meta = { songId: song.id, mode, songTitle: song.title, stage: 'queued', summary, freeBattle: true };
  const info = db
    .prepare(
      `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, processor_fee_cents, creator_id, status, provider, meta, receipt_code, created_at, paid_at)
       VALUES (?, 'battle_entry', 0, 0, 0, NULL, 'paid', 'test', ?, ?, ?, ?)`,
    )
    .run(userId, JSON.stringify(meta), receiptCode(), now, now);
  return getPaymentRow(Number(info.lastInsertRowid));
}

// A Creator Pro monthly battle also has a $0.00 amount and no card charge.
function createProBattleEntry(userId: number, song: any, mode: string): any {
  const now = nowIso();
  const summary = `Creator Pro monthly battle · "${song.title}"`;
  const meta = { songId: song.id, mode, songTitle: song.title, stage: 'queued', summary, proFree: true };
  const info = db
    .prepare(
      `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, processor_fee_cents, creator_id, status, provider, meta, receipt_code, created_at, paid_at)
       VALUES (?, 'battle_entry', 0, 0, 0, NULL, 'paid', 'test', ?, ?, ?, ?)`,
    )
    .run(userId, JSON.stringify(meta), receiptCode(), now, now);
  return getPaymentRow(Number(info.lastInsertRowid));
}

export function chargeBattleEntry(userId: number, songId: number, mode: string, cardNumber: unknown): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to enter a battle.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song) throw new HttpError(404, 'Song not found.');
  // Free first battle: no card is needed and no money moves.
  // When a Stripe payment is being completed, use the paid row instead.
  if (!getFulfillPaymentId() && hasFreeFirstBattle(userId)) return createFreeBattleEntry(userId, song, mode);
  // Creator Pro includes 4 regular battles each month.
  if (!getFulfillPaymentId() && proBattlesLeftThisMonth(userId) > 0) return createProBattleEntry(userId, song, mode);
  const price = PRICING.battleEntryCents;
  const summary = `Battle entry · "${song.title}"`;
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'battle_entry',
      amountCents: price,
      platformFeeCents: price,
      meta: { songId, mode, songTitle: song.title, stage: 'queued', summary },
      cardNumber,
    },
    (payment) => {
      addLedger(userId, 'battle_entry', -price, summary, 'payment', payment.id);
      addLedger(platformLedgerUserId(), 'platform_fee', payment.platform_fee_cents, `Battle entry payment #${payment.id} (after card fee)`, 'payment', payment.id);
    },
  );
  return requirePaid(attempt);
}

// Marks a paid battle entry as used by a live battle. No refund is open after this.
export function markBattleEntryMatched(paymentId: number | null | undefined, battleId: number): void {
  if (!paymentId) return;
  const payment = getPaymentRow(Number(paymentId));
  if (!payment) return;
  const meta = parseJson<Record<string, any>>(payment.meta, {});
  meta.stage = 'matched';
  meta.battleId = battleId;
  db.prepare('UPDATE payments SET meta = ? WHERE id = ?').run(JSON.stringify(meta), payment.id);
}

// Automatic refund when a creator leaves the queue before a match starts, or when a paid
// regular battle ends with zero valid votes (afterBattle: true). Free battle credits come back.
export function refundBattleEntryPayment(
  paymentId: number | null | undefined,
  reason: string,
  opts: { afterBattle?: boolean } = {},
): number {
  if (!paymentId) return 0;
  const tx = db.transaction(() => {
    const payment = getPaymentRow(Number(paymentId));
    if (!payment || payment.status !== 'paid' || payment.purpose !== 'battle_entry') return 0;
    const meta = parseJson<Record<string, any>>(payment.meta, {});
    if (meta.battleId && !opts.afterBattle) return 0;
    const now = nowIso();
    // A free first battle or a Creator Pro monthly battle has no money to refund. Give the battle back instead.
    if ((meta.freeBattle || meta.proFree) && (payment.amount_cents || 0) === 0) {
      if (meta.stage !== 'queued' && !(opts.afterBattle && meta.stage === 'matched')) return 0;
      db.prepare('UPDATE payments SET meta = ? WHERE id = ?').run(
        JSON.stringify({ ...meta, stage: 'cancelled', cancelledAt: now, refundReason: reason }),
        payment.id,
      );
      notify(
        payment.user_id,
        'refund_update',
        meta.proFree ? 'Creator Pro battle is back' : 'Free first battle is back',
        `${meta.proFree ? 'Your Creator Pro monthly battle is back' : 'Your free first battle is back'} because ${reason.toLowerCase()} No money moved.`,
        '/wallet',
      );
      return 0;
    }
    // Refunds return the full payment amount. The platform absorbs the card fee.
    const refundCents = payment.amount_cents;
    if (refundCents <= 0) return 0;
    const info = db
      .prepare("INSERT INTO refunds (payment_id, user_id, amount_cents, reason, status, admin_note, created_at, resolved_at, resolved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)")
      .run(payment.id, payment.user_id, refundCents, reason, autoRefundInitialStatus(payment), 'Automatic refund.', now, now);
    const refundId = Number(info.lastInsertRowid);
    db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").run(payment.id);
    addLedger(payment.user_id, 'refund', refundCents, `Refund · ${meta.summary || 'Battle entry'} (${reason})`, 'refund', refundId);
    if (payment.platform_fee_cents > 0) {
      addLedger(platformLedgerUserId(), 'platform_fee_refund', -payment.platform_fee_cents, `Battle entry reversed · payment #${payment.id}`, 'refund', refundId);
    }
    if ((payment.processor_fee_cents || 0) > 0) {
      addLedger(platformLedgerUserId(), 'processor_fee', -(payment.processor_fee_cents || 0), `Card fee absorbed on refund · payment #${payment.id}`, 'refund', refundId);
    }
    notify(
      payment.user_id,
      'refund_update',
      'Battle entry refunded',
      `Your full ${formatMoney(refundCents)} battle entry refund is on its way because ${reason.toLowerCase()} Receipt ${payment.receipt_code || payment.id}.`,
      '/wallet',
    );
    if (payment.provider === 'stripe') startStripeAutoRefund(payment, refundCents, refundId);
    return refundCents;
  });
  return tx();
}

// A paid regular battle (not a tournament or room battle) that ends with zero valid votes
// refunds each paying creator's entry to the card, or returns the free battle credit.
export function refundZeroVoteBattleEntries(battleId: number): number {
  const b = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
  if (!b || b.tournament_id || b.room_id) return 0;
  if (b.status !== 'finished' || b.winner_song_id) return 0;
  const votes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ?').get(b.id) as any).c || 0;
  if (votes > 0) return 0;
  const rows = db.prepare("SELECT id, meta FROM payments WHERE purpose = 'battle_entry' AND status = 'paid'").all() as any[];
  let handled = 0;
  for (const row of rows) {
    const meta = parseJson<Record<string, any>>(row.meta, {});
    if (Number(meta.battleId) !== Number(b.id)) continue;
    refundBattleEntryPayment(row.id, 'no valid votes were cast in this battle.', { afterBattle: true });
    handled += 1;
  }
  return handled;
}

// Refund a paid room entry before the night starts (the host removed the entry from
// the waiting list). Free entries have no money to refund and return 0.
export function refundRoomEntryPayment(paymentId: number | null | undefined, reason: string): number {
  if (!paymentId) return 0;
  const tx = db.transaction(() => {
    const payment = getPaymentRow(Number(paymentId));
    if (!payment || payment.status !== 'paid' || payment.purpose !== 'room_entry') return 0;
    const refundCents = payment.amount_cents || 0;
    if (refundCents <= 0) return 0;
    const now = nowIso();
    const meta = parseJson<Record<string, any>>(payment.meta, {});
    const info = db
      .prepare("INSERT INTO refunds (payment_id, user_id, amount_cents, reason, status, admin_note, created_at, resolved_at, resolved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)")
      .run(payment.id, payment.user_id, refundCents, reason, autoRefundInitialStatus(payment), 'Automatic refund.', now, now);
    const refundId = Number(info.lastInsertRowid);
    db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").run(payment.id);
    addLedger(payment.user_id, 'refund', refundCents, `Refund · ${meta.summary || 'Room battle entry'} (${reason})`, 'refund', refundId);
    if (payment.provider === 'stripe') startStripeAutoRefund(payment, refundCents, refundId);
    return refundCents;
  });
  return tx();
}

// Refund every paid entry when a tournament is cancelled at start time (2 or fewer songs).
export function refundTournamentEntries(tournamentId: number, reason: string): number {
  const tx = db.transaction(() => {
    const rows = db
      .prepare("SELECT * FROM payments WHERE purpose = 'tournament_entry' AND status = 'paid'")
      .all() as any[];
    let refunded = 0;
    for (const payment of rows) {
      const meta = parseJson<Record<string, any>>(payment.meta, {});
      if (Number(meta.tournamentId) !== Number(tournamentId)) continue;
      const refundCents = payment.amount_cents || 0;
      if (refundCents <= 0) {
        notify(
          payment.user_id,
          'tournament_result',
          'Tournament cancelled',
          'The tournament was cancelled before the first battle. Your free entry was removed.',
          `/tournaments/${tournamentId}`,
        );
        continue;
      }
      const now = nowIso();
      const info = db
        .prepare("INSERT INTO refunds (payment_id, user_id, amount_cents, reason, status, admin_note, created_at, resolved_at, resolved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)")
        .run(payment.id, payment.user_id, refundCents, reason, autoRefundInitialStatus(payment), 'Automatic refund.', now, now);
      const refundId = Number(info.lastInsertRowid);
      db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").run(payment.id);
      addLedger(payment.user_id, 'refund', refundCents, `Refund · ${meta.summary || 'Tournament entry'} (${reason})`, 'refund', refundId);
      notify(
        payment.user_id,
        'refund_update',
        'Tournament cancelled, entry refunded',
        `The tournament was cancelled before the first battle, so your full ${formatMoney(refundCents)} entry fee is refunded. Receipt ${payment.receipt_code || payment.id}.`,
        '/wallet',
      );
      if (payment.provider === 'stripe') startStripeAutoRefund(payment, refundCents, refundId);
      refunded += 1;
    }
    return refunded;
  });
  return tx();
}

// ---------------------------------------------------------------------------
// Featured battle slots (homepage feature + prime time)
// ---------------------------------------------------------------------------
// Paid spotlight limits: one paid spotlight booking per song and one per battle.
// No new paid spotlight booking once voting has started for the battle.
function paidSpotlightBookingExists(kind: 'song' | 'battle', id: number): boolean {
  const purpose = kind === 'song' ? 'promotion' : 'featured_slot';
  const rows = db
    .prepare("SELECT meta FROM payments WHERE purpose = ? AND status IN ('paid', 'refunded')")
    .all(purpose) as any[];
  return rows.some((row) => {
    const meta = parseJson<Record<string, any>>(row.meta, {});
    return kind === 'song' ? Number(meta.songId) === id : Number(meta.battleId) === id;
  });
}

// Voting starts for a battle when its first valid vote is cast.
function battleHasVotes(battleId: number): boolean {
  return ((db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ?').get(battleId) as any).c || 0) > 0;
}

function songIsInLiveVotingBattle(songId: number): boolean {
  return !!db
    .prepare(
      `SELECT 1 FROM votes v JOIN battles b ON b.id = v.battle_id
       WHERE b.status = 'live' AND (b.song_a_id = ? OR b.song_b_id = ?) LIMIT 1`,
    )
    .get(songId, songId);
}

export function featuredPackages(): any[] {
  return Object.entries(PRICING.featured).map(([key, pkg]) => ({
    key,
    label: pkg.label,
    blurb: pkg.blurb,
    hours: pkg.hours,
    cents: pkg.cents,
    primeTime: pkg.primeTime,
  }));
}

function applyFeatured(payment: any, opts: { notifyUser?: boolean } = {}): void {
  const meta = parseJson<Record<string, any>>(payment.meta, {});
  const battle = db.prepare('SELECT * FROM battles WHERE id = ?').get(Number(meta.battleId)) as any;
  if (!battle) throw new HttpError(404, 'Battle not found.');
  if (battle.status !== 'live') throw new HttpError(409, 'This battle has ended. The featured slot can no longer be applied.');
  const hours = Number(meta.hours) || 24;
  const primeTime = !!meta.primeTime;
  const now = nowIso();
  const endsAt = addHoursIso(hours);
  // One booking only. Time never stacks or extends an earlier booking.
  const until = endsAt;
  db.prepare('UPDATE battles SET is_featured = 1, featured_until = ?, prime_time = CASE WHEN ? = 1 THEN 1 ELSE prime_time END WHERE id = ?').run(
    until,
    primeTime ? 1 : 0,
    battle.id,
  );
  db.prepare(
    `INSERT INTO sponsors (name, tagline, genre, slot_type, days, price_cents, sponsor_user_id, payment_id, status, starts_at, ends_at, created_at, battle_id, hours, prime_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
  ).run(
    meta.bookerName || 'Creator',
    `Featured slot for Battle #${battle.id}`,
    battle.battle_genre || null,
    meta.packageKey || 'feature_24h',
    Math.max(1, Math.round(hours / 24)),
    payment.amount_cents,
    payment.user_id,
    payment.id,
    now,
    until,
    now,
    battle.id,
    hours,
    primeTime ? 1 : 0,
  );
  addLedger(payment.user_id, 'featured_purchase', -payment.amount_cents, `Paid spotlight · "${battle.title}"`, 'payment', payment.id);
  addLedger(platformLedgerUserId(), 'platform_fee', payment.platform_fee_cents, `Paid spotlight payment #${payment.id} (after card fee)`, 'payment', payment.id);
  notify(
    payment.user_id,
    'featured_booked',
    primeTime ? 'Prime Time spotlight booked' : 'Spotlight booked',
    `"${battle.title}" has a paid spotlight on the homepage${primeTime ? ' in Prime Time' : ''} until ${new Date(until).toLocaleString()}. Receipt ${payment.receipt_code}. A paid spotlight buys stage and reach only. It never buys votes, a win, or a better bracket position. One paid spotlight per song or battle.`,
    `/battle/${battle.id}`,
  );
  if (opts.notifyUser) {
    notify(payment.user_id, 'payment_receipt', 'Payment complete', `Paid spotlight paid. Receipt ${payment.receipt_code}.`, '/wallet');
  }
  broadcast('lobby:update', { battleId: battle.id, event: 'featured' });
}

export function bookFeaturedSlot(userId: number, input: any): any {
  finalizeExpiredBattles();
  const battleId = Number(input?.battleId);
  const battle = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
  if (!battle) throw new HttpError(404, 'Battle not found.');
  if (battle.status !== 'live') throw new HttpError(409, 'Only a live battle can book a featured slot.');
  const songs = db.prepare('SELECT id, creator_id, title FROM songs WHERE id IN (?, ?)').all(battle.song_a_id, battle.song_b_id) as any[];
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to book a featured slot.');
  if (!songs.some((s) => s.creator_id === userId) && user.role !== 'admin') {
    throw new HttpError(403, 'Only a creator in this battle can book a featured slot for it.');
  }
  const key = String(input?.package || '');
  const pkg = (PRICING.featured as Record<string, { hours: number; cents: number; label: string; blurb: string; primeTime: boolean }>)[key];
  if (!pkg) throw new HttpError(400, 'Pick a featured slot package: feature_24h, feature_72h, or prime_time.');
  if (paidSpotlightBookingExists('battle', battle.id)) {
    throw new HttpError(409, 'One paid spotlight per song or battle.');
  }
  if (battleHasVotes(battle.id)) {
    throw new HttpError(409, 'Paid spotlights cannot be booked after voting starts.');
  }
  const title = battle.title || 'Battle';
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'featured_slot',
      amountCents: pkg.cents,
      platformFeeCents: pkg.cents,
      meta: {
        battleId: battle.id,
        packageKey: key,
        hours: pkg.hours,
        primeTime: pkg.primeTime,
        bookerName: user.name,
        summary: `${pkg.label} · "${title}"`,
      },
      cardNumber: input?.cardNumber,
    },
    (payment) => applyFeatured(payment, { notifyUser: true }),
  );
  const payment = requirePaid(attempt);
  const updated = db.prepare('SELECT * FROM battles WHERE id = ?').get(battle.id) as any;
  return {
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    package: key,
    primeTime: pkg.primeTime,
    featuredUntil: updated.featured_until,
    message: pkg.primeTime
      ? `Prime time slot booked. This battle is on the homepage in Prime Time. Receipt ${payment.receipt_code}.`
      : `Featured slot booked. This battle is on the homepage. Receipt ${payment.receipt_code}.`,
  };
}

// ---------------------------------------------------------------------------
// Song promotion (featured placement for a song). Buys stage and reach only.
// ---------------------------------------------------------------------------
export function promoteTarget(userId: number, input: any): any {
  const targetType = String(input?.targetType || 'battle');
  if (targetType === 'battle') return bookFeaturedSlot(userId, input);
  if (targetType !== 'song') throw new HttpError(400, 'Promote a battle or a song.');
  const songId = Number(input?.songId ?? input?.targetId);
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song) throw new HttpError(404, 'Song not found.');
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to promote a song.');
  if (song.creator_id !== userId && user.role !== 'admin') throw new HttpError(403, 'Only the song owner can promote this song.');
  if (song.status !== 'active') throw new HttpError(409, 'Only an active song can be promoted.');
  const key = String(input?.package || '');
  const pkg = (PRICING.featured as Record<string, { hours: number; cents: number; label: string; blurb: string; primeTime: boolean }>)[key];
  if (!pkg) throw new HttpError(400, 'Pick a promotion package: feature_24h, feature_72h, or prime_time.');
  if (paidSpotlightBookingExists('song', song.id)) {
    throw new HttpError(409, 'One paid spotlight per song or battle.');
  }
  if (songIsInLiveVotingBattle(song.id)) {
    throw new HttpError(409, 'Paid spotlights cannot be booked after voting starts.');
  }
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'promotion',
      amountCents: pkg.cents,
      platformFeeCents: pkg.cents,
      meta: {
        targetType: 'song',
        songId: song.id,
        packageKey: key,
        hours: pkg.hours,
        primeTime: pkg.primeTime,
        bookerName: user.name,
        summary: `${pkg.label} · song "${song.title}"`,
      },
      cardNumber: input?.cardNumber,
    },
    (payment) => {
      const endsAt = addHoursIso(pkg.hours);
      // One booking only. Time never stacks or extends an earlier booking.
      const until = endsAt;
      db.prepare('UPDATE songs SET is_promoted = 1, promoted_until = ?, prime_time = CASE WHEN ? = 1 THEN 1 ELSE prime_time END WHERE id = ?').run(
        until,
        pkg.primeTime ? 1 : 0,
        song.id,
      );
      db.prepare(
        `INSERT INTO sponsors (name, tagline, genre, slot_type, days, price_cents, sponsor_user_id, payment_id, status, starts_at, ends_at, created_at, battle_id, hours, prime_time, song_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, NULL, ?, ?, ?)`,
      ).run(
        user.name,
        `Promotion for "${song.title}"`,
        song.genre || null,
        `song_${key}`,
        Math.max(1, Math.round(pkg.hours / 24)),
        payment.amount_cents,
        userId,
        payment.id,
        nowIso(),
        until,
        nowIso(),
        pkg.hours,
        pkg.primeTime ? 1 : 0,
        song.id,
      );
      addLedger(userId, 'promotion_purchase', -payment.amount_cents, `Paid spotlight · "${song.title}"`, 'payment', payment.id);
      addLedger(platformLedgerUserId(), 'platform_fee', payment.platform_fee_cents, `Paid spotlight payment #${payment.id} (after card fee)`, 'payment', payment.id);
      notify(
        userId,
        'promotion_booked',
        pkg.primeTime ? 'Prime Time spotlight booked' : 'Spotlight booked',
        `"${song.title}" has a paid spotlight on the stage${pkg.primeTime ? ' in Prime Time' : ''} until ${new Date(until).toLocaleString()}. Receipt ${payment.receipt_code}. A paid spotlight buys reach only. It never buys votes, a win, or a better bracket position. It never enters a song in a battle. One paid spotlight per song or battle.`,
        `/song/${song.id}`,
      );
      broadcast('lobby:update', { songId: song.id, event: 'promotion' });
    },
  );
  const payment = requirePaid(attempt);
  const updated = db.prepare('SELECT * FROM songs WHERE id = ?').get(song.id) as any;
  return {
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    package: key,
    primeTime: pkg.primeTime,
    promotedUntil: updated.promoted_until,
    message: pkg.primeTime
      ? `Prime Time spotlight booked. This song has a paid spotlight on the stage in Prime Time. Receipt ${payment.receipt_code}.`
      : `Spotlight booked. This song has a paid spotlight on the stage. Receipt ${payment.receipt_code}.`,
  };
}

export function getPromotedSongs(): any[] {
  const rows = db
    .prepare(
      `SELECT * FROM songs WHERE status = 'active' AND is_promoted = 1 AND (promoted_until IS NULL OR promoted_until > ?)
       ORDER BY prime_time DESC, promoted_until ASC, id DESC LIMIT 12`,
    )
    .all(nowIso()) as any[];
  return rows.map((s) => {
    const out = serializeSong(s, getUserById(s.creator_id));
    const blind = !!db
      .prepare("SELECT 1 FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
      .get(s.id, s.id);
    return blind ? { ...out, category: null, creator: null, creatorId: null, storeActive: false, storePriceCents: null } : out;
  });
}

// ---------------------------------------------------------------------------
// Artist Store add-on ($4.99/month): sell your own songs. No platform cut.
// The artist keeps sale money minus payment processor fees.
// Payout setup uses a hosted payment processor page. No bank details are stored here.
// ---------------------------------------------------------------------------
const payoutSessions = new Map<string, { userId: number; createdAt: number }>();
const PROCESSOR_NAME = 'Secure payment processor';
const LIVE_STORE_PAYOUT_MESSAGE =
  'Automatic processor payouts are off in live mode. Artist Store sales go to your wallet. Request a payout from the Payouts tab on your wallet, and the stage team pays it through PayPal or Cash App.';

export function processorFeeFor(amountCents: number): number {
  return Math.round((amountCents * PRICING.processorFeePct) / 100) + PRICING.processorFeeFixedCents;
}

function applyArtistStore(payment: any, opts: { notifyUser?: boolean } = {}): void {
  const user = getUserById(payment.user_id);
  if (!user) throw new HttpError(404, 'Account not found.');
  const base = user.store_until && user.store_until > nowIso() ? new Date(user.store_until) : new Date();
  const renewsAt = addDaysIso(PRICING.store.days, base);
  db.prepare('UPDATE users SET store_until = ? WHERE id = ?').run(renewsAt, user.id);
  addLedger(user.id, 'store_purchase', -payment.amount_cents, 'Artist Store add-on monthly plan', 'payment', payment.id);
  addLedger(platformLedgerUserId(), 'platform_fee', payment.platform_fee_cents, `Artist Store plan payment #${payment.id} (after card fee)`, 'payment', payment.id);
  notify(
    user.id,
    'store_active',
    'Artist Store is active',
    `Your Artist Store add-on is active until ${new Date(renewsAt).toLocaleDateString()}. List your songs on your profile. You keep sale money minus payment processor fees. No platform cut on song sales. Receipt ${payment.receipt_code}.`,
    '/me',
  );
  if (opts.notifyUser) {
    notify(user.id, 'payment_receipt', 'Payment complete', `Artist Store add-on paid. Receipt ${payment.receipt_code}.`, '/wallet');
  }
}

export function subscribeArtistStore(userId: number, input: any): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to add Artist Store.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  if (user.role === 'fan') throw new HttpError(403, 'Switch to a creator account first to use Artist Store.');
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'artist_store',
      amountCents: PRICING.artistStoreCents,
      platformFeeCents: PRICING.artistStoreCents,
      meta: { summary: `Artist Store add-on · ${PRICING.store.days} days` },
      cardNumber: input?.cardNumber,
    },
    (payment) => applyArtistStore(payment, { notifyUser: true }),
  );
  const payment = requirePaid(attempt);
  const updated = getUserById(userId);
  return {
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    storeActive: isStoreActive(updated),
    storeUntil: updated.store_until,
    priceCents: PRICING.artistStoreCents,
    message: `Artist Store is active. List your songs on your profile. Receipt ${payment.receipt_code}.`,
  };
}

export function setStoreListing(userId: number, songId: number, input: any): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to manage your store.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  if (!isStoreActive(user)) throw new HttpError(403, 'Artist Store is a paid add-on. Add it for ' + formatMoney(PRICING.artistStoreCents) + ' a month first.');
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song) throw new HttpError(404, 'Song not found.');
  if (song.creator_id !== userId && user.role !== 'admin') throw new HttpError(403, 'You can only sell your own songs.');
  if (song.status !== 'active') throw new HttpError(409, 'Only an active song can be sold in your store.');
  const listed = ['true', '1', 'on', 'yes'].includes(String(input?.listed ?? input?.storeActive ?? 'true').toLowerCase());
  const priceCents = Math.round(Number(input?.priceCents ?? song.store_price_cents ?? 500));
  if (listed && (!Number.isFinite(priceCents) || priceCents < PRICING.store.songMinCents || priceCents > PRICING.store.songMaxCents)) {
    throw new HttpError(400, `Song price must be between ${formatMoney(PRICING.store.songMinCents)} and ${formatMoney(PRICING.store.songMaxCents)}.`);
  }
  db.prepare('UPDATE songs SET store_active = ?, store_price_cents = ? WHERE id = ?').run(
    listed ? 1 : 0,
    Number.isFinite(priceCents) && priceCents > 0 ? priceCents : null,
    song.id,
  );
  const updated = db.prepare('SELECT * FROM songs WHERE id = ?').get(song.id) as any;
  return {
    song: serializeSong(updated, getUserById(song.creator_id)),
    message: listed
      ? `"${song.title}" is for sale on your profile for ${formatMoney(priceCents)}. You keep the sale minus payment processor fees. No platform cut.`
      : `"${song.title}" was removed from sale.`,
  };
}

export function buyStoreSong(userId: number, songId: number, input: any): any {
  const buyer = getUserById(userId);
  if (!buyer) throw new HttpError(401, 'Log in to buy a song.');
  if (buyer.suspended) throw new HttpError(403, 'This account is suspended.');
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song) throw new HttpError(404, 'Song not found.');
  if (song.creator_id === userId) throw new HttpError(403, 'You cannot buy your own song.');
  if (song.status !== 'active') throw new HttpError(409, 'This song is not for sale.');
  const creator = getUserById(song.creator_id);
  if (!song.store_active || !isStoreActive(creator)) throw new HttpError(409, 'This song is not for sale right now.');
  const priceCents = Number(song.store_price_cents);
  if (!Number.isFinite(priceCents) || priceCents < PRICING.store.songMinCents || priceCents > PRICING.store.songMaxCents) {
    throw new HttpError(409, 'This song has no valid sale price.');
  }
  const owned = db.prepare('SELECT id FROM store_purchases WHERE song_id = ? AND buyer_id = ?').get(song.id, userId);
  if (owned) throw new HttpError(409, 'You already own this song. Open the song page to listen anytime.');
  const procFee = processorFeeFor(priceCents);
  const artistNet = priceCents - procFee;
  const meta = {
    songId: song.id,
    songTitle: song.title,
    priceCents,
    processorFeeCents: procFee,
    artistNetCents: artistNet,
    platformFeeCents: 0,
    summary: `Song purchase · "${song.title}"`,
  };
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'song_sale',
      amountCents: priceCents,
      platformFeeCents: 0,
      processorFeeCents: procFee,
      creatorId: song.creator_id,
      meta,
      cardNumber: input?.cardNumber,
    },
    (payment) => {
      const freshSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(song.id) as any;
      if (!freshSong || !freshSong.store_active || freshSong.status !== 'active') throw new HttpError(409, 'This song is not for sale right now.');
      if (db.prepare('SELECT id FROM store_purchases WHERE song_id = ? AND buyer_id = ?').get(song.id, userId)) {
        throw new HttpError(409, 'You already own this song.');
      }
      const info = db
        .prepare(
          'INSERT INTO store_purchases (song_id, buyer_id, creator_id, payment_id, price_cents, processor_fee_cents, artist_net_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(song.id, userId, song.creator_id, payment.id, priceCents, procFee, artistNet, nowIso());
      const purchaseId = Number(info.lastInsertRowid);
      const meta2 = { ...parseJson<Record<string, any>>(payment.meta, {}), purchaseId };
      db.prepare('UPDATE payments SET meta = ? WHERE id = ?').run(JSON.stringify(meta2), payment.id);
      // No platform cut. The artist keeps the price minus the payment processor fee.
      db.prepare('UPDATE users SET wallet_cents = wallet_cents + ?, total_earnings_cents = total_earnings_cents + ? WHERE id = ?').run(
        artistNet,
        artistNet,
        song.creator_id,
      );
      addLedger(
        song.creator_id,
        'sale',
        artistNet,
        `Song sale · "${song.title}" · no platform cut · processor fee ${formatMoney(procFee)}`,
        'payment',
        payment.id,
      );
      addLedger(userId, 'song_purchase', -priceCents, `Song purchase · "${song.title}"`, 'payment', payment.id);
      notify(
        song.creator_id,
        'song_sold',
        'Song sold!',
        `${buyer.name} bought "${song.title}" for ${formatMoney(priceCents)}. You keep ${formatMoney(artistNet)} after the ${formatMoney(procFee)} payment processor fee. No platform cut. Receipt ${payment.receipt_code}.`,
        '/wallet',
      );
      notify(
        userId,
        'purchase_receipt',
        'Purchase complete',
        `You bought "${song.title}" for ${formatMoney(priceCents)}. Receipt ${payment.receipt_code}.`,
        `/song/${song.id}`,
      );
      // Simulated automatic payout in test modes only. In live mode, sales stay in the wallet
      // and follow the same wallet payout request process as tips and prizes.
      const freshCreator = getUserById(song.creator_id);
      if (!isLiveMoney() && freshCreator?.payouts_enabled && freshCreator?.processor_account_id) {
        db.prepare('UPDATE users SET wallet_cents = wallet_cents - ? WHERE id = ?').run(artistNet, freshCreator.id);
        const pInfo = db
          .prepare(
            `INSERT INTO payouts (user_id, amount_cents, method, destination, status, admin_note, reference, created_at, processed_at)
             VALUES (?, ?, 'processor_test', ?, 'paid', ?, ?, ?, ?)`,
          )
          .run(
            freshCreator.id,
            artistNet,
            freshCreator.processor_account_id,
            `Automatic payout for sale of "${song.title}". Processor fee ${formatMoney(procFee)}. No platform cut.`,
            `TEST-AUTO-${String(payment.id).padStart(5, '0')}`,
            nowIso(),
            nowIso(),
          );
        addLedger(
          freshCreator.id,
          'payout_paid',
          -artistNet,
          `Automatic payout · sale of "${song.title}" · ${PROCESSOR_NAME}`,
          'payout',
          Number(pInfo.lastInsertRowid),
        );
      }
      broadcast('money:update', { event: 'song_sale', songId: song.id }, userRoom(song.creator_id));
    },
  );
  const payment = requirePaid(attempt);
  const row = getPaymentRow(payment.id);
  const purchase = db.prepare('SELECT * FROM store_purchases WHERE payment_id = ?').get(payment.id) as any;
  return {
    payment: serializePayment(row),
    receiptCode: row.receipt_code,
    purchase: purchase
      ? {
          id: purchase.id,
          songId: purchase.song_id,
          buyerId: purchase.buyer_id,
          creatorId: purchase.creator_id,
          priceCents: purchase.price_cents,
          processorFeeCents: purchase.processor_fee_cents,
          artistNetCents: purchase.artist_net_cents,
          platformFeeCents: 0,
          createdAt: purchase.created_at,
        }
      : null,
    priceCents,
    processorFeeCents: procFee,
    artistNetCents: artistNet,
    platformFeeCents: 0,
    owned: true,
    message: `You bought "${song.title}". Receipt ${row.receipt_code}. No platform cut. The artist keeps ${formatMoney(artistNet)} after the ${formatMoney(procFee)} processor fee.`,
  };
}

export function getStoreData(userId: number): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to open your store.');
  const active = isStoreActive(user);
  const songs = db.prepare("SELECT * FROM songs WHERE creator_id = ? AND status = 'active' ORDER BY created_at DESC").all(userId) as any[];
  const sales = db
    .prepare(
      `SELECT sp.*, s.title AS song_title, s.cover_url AS song_cover, u.name AS buyer_name
       FROM store_purchases sp JOIN songs s ON s.id = sp.song_id JOIN users u ON u.id = sp.buyer_id
       WHERE sp.creator_id = ? ORDER BY sp.id DESC LIMIT 100`,
    )
    .all(userId) as any[];
  const salesFor = (songId: number) => sales.filter((s) => s.song_id === songId);
  const totals = {
    salesCount: sales.length,
    grossCents: sales.reduce((sum, s) => sum + s.price_cents, 0),
    processorFeeCents: sales.reduce((sum, s) => sum + s.processor_fee_cents, 0),
    artistNetCents: sales.reduce((sum, s) => sum + s.artist_net_cents, 0),
    platformCutCents: 0,
  };
  return {
    active,
    until: active ? user.store_until || null : null,
    priceCents: PRICING.artistStoreCents,
    days: PRICING.store.days,
    processor: {
      name: PROCESSOR_NAME,
      mode: paymentsMode(),
      automaticPayoutsAvailable: !isLiveMoney(),
      connected: !!user.processor_account_id,
      accountId: user.processor_account_id || null,
      payoutsEnabled: !!user.payouts_enabled,
      setupAt: user.payouts_setup_at || null,
      feePct: PRICING.processorFeePct,
      feeFixedCents: PRICING.processorFeeFixedCents,
      bankDetailsStored: false,
    },
    songs: songs.map((s) => {
      const list = salesFor(s.id);
      return {
        songId: s.id,
        title: s.title,
        genre: s.genre,
        coverUrl: s.cover_url || null,
        listed: !!s.store_active && active,
        storeActive: !!s.store_active,
        priceCents: s.store_price_cents || null,
        salesCount: list.length,
        salesCents: list.reduce((sum, x) => sum + x.artist_net_cents, 0),
      };
    }),
    sales: sales.map((s) => ({
      id: s.id,
      songId: s.song_id,
      songTitle: s.song_title,
      buyerName: s.buyer_name,
      priceCents: s.price_cents,
      processorFeeCents: s.processor_fee_cents,
      artistNetCents: s.artist_net_cents,
      platformCutCents: 0,
      paymentId: s.payment_id,
      createdAt: s.created_at,
    })),
    totals,
    minPriceCents: PRICING.store.songMinCents,
    maxPriceCents: PRICING.store.songMaxCents,
    serverNow: nowIso(),
  };
}

export function startStorePayoutSetup(userId: number): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to set up payouts.');
  if (user.role === 'fan') throw new HttpError(403, 'Switch to a creator account first.');
  requireAdult(user);
  if (isLiveMoney()) throw new HttpError(409, LIVE_STORE_PAYOUT_MESSAGE);
  if (!isStoreActive(user)) throw new HttpError(403, 'Add the Artist Store add-on before you set up payouts.');
  const token = crypto.randomBytes(18).toString('hex');
  payoutSessions.set(token, { userId, createdAt: Date.now() });
  return {
    processor: PROCESSOR_NAME,
    mode: paymentsMode(),
    url: `/store/payouts/connect?session=${token}`,
    session: token,
    connected: !!user.processor_account_id,
    payoutsEnabled: !!user.payouts_enabled,
    message: 'Open the secure payment processor page to connect payouts. The app never stores bank details.',
  };
}

export function getStorePayoutSession(userId: number, token: string): any {
  if (isLiveMoney()) throw new HttpError(409, LIVE_STORE_PAYOUT_MESSAGE);
  const session = payoutSessions.get(String(token || ''));
  if (!session || session.userId !== userId || Date.now() - session.createdAt > 15 * 60_000) {
    throw new HttpError(400, 'This payout setup page expired. Open a new payout setup page from your Artist Store.');
  }
  const user = getUserById(userId);
  return {
    processor: PROCESSOR_NAME,
    mode: paymentsMode(),
    feePct: PRICING.processorFeePct,
    feeFixedCents: PRICING.processorFeeFixedCents,
    connected: !!user.processor_account_id,
    payoutsEnabled: !!user.payouts_enabled,
    accountId: user.processor_account_id || null,
    bankDetailsStored: false,
    message: 'This is the secure payment processor page. Enter payout details only on the processor page, never in the stage app.',
  };
}

export function completeStorePayoutSetup(userId: number, input: any): any {
  if (isLiveMoney()) throw new HttpError(409, LIVE_STORE_PAYOUT_MESSAGE);
  const session = payoutSessions.get(String(input?.session || ''));
  if (!session || session.userId !== userId || Date.now() - session.createdAt > 15 * 60_000) {
    throw new HttpError(400, 'This payout setup page expired. Open a new payout setup page from your Artist Store.');
  }
  const user = getUserById(userId);
  if (!user || !isStoreActive(user)) throw new HttpError(403, 'Add the Artist Store add-on before you set up payouts.');
  const accountId = user.processor_account_id || `acct_test_${crypto.createHash('sha256').update(`sbs-store-${user.id}`).digest('hex').slice(0, 12)}`;
  db.prepare('UPDATE users SET processor_account_id = ?, payouts_enabled = 1, payouts_setup_at = ? WHERE id = ?').run(accountId, nowIso(), userId);
  payoutSessions.delete(String(input?.session || ''));
  notify(
    userId,
    'payout_update',
    'Payouts connected',
    `Payout setup is complete on the secure payment processor page. Automatic payouts and receipts are on for song sales. Only processor account ${accountId} is stored in the app. No bank details are stored.`,
    '/me',
  );
  return {
    processor: PROCESSOR_NAME,
    mode: paymentsMode(),
    accountId,
    payoutsEnabled: true,
    bankDetailsStored: false,
    message: `Payout setup complete. Automatic payouts and receipts are on. Only processor account ${accountId} is stored. No bank details are stored in the app.`,
  };
}

// ---------------------------------------------------------------------------
// Weekend tournament
// ---------------------------------------------------------------------------
const ROUND_LABELS = ['Quarterfinals', 'Semifinals', 'Final'];

export function roundLabel(round: number): string {
  return ROUND_LABELS[round - 1] || `Round ${round}`;
}

function getTournamentRow(id: number): any {
  return db.prepare('SELECT * FROM tournaments WHERE id = ?').get(id);
}

function tournamentEntries(tournamentId: number): any[] {
  return db.prepare('SELECT * FROM tournament_entries WHERE tournament_id = ? ORDER BY seed ASC, id ASC').all(tournamentId) as any[];
}

function miniSong(songId: number | null | undefined): any {
  if (!songId) return null;
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song) return null;
  const creator = getUserById(song.creator_id);
  const deletedCreator = isDeletedUser(creator);
  // A song in a live blind battle hides its creator and category until the reveal.
  const blind = !!db
    .prepare("SELECT 1 FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
    .get(song.id, song.id);
  return {
    id: song.id,
    title: song.title,
    genre: song.genre,
    category: blind ? null : song.category,
    coverUrl: song.cover_url || null,
    openGenre: !!song.open_genre,
    creatorId: blind || deletedCreator ? null : song.creator_id,
    creator:
      !blind && creator && !deletedCreator
        ? {
            id: creator.id,
            name: creator.name,
            handle: creator.handle,
            accentColor: creator.accent_color || '#f5b942',
            publicBadges: { pro: isPro(creator), pass: isFanPass(creator) },
          }
        : null,
  };
}

function serializeEntry(row: any): any {
  const entryUser = getUserById(row.user_id);
  if (!entryUser || isDeletedUser(entryUser)) return null;
  const song = miniSong(row.song_id);
  return {
    id: row.id,
    seed: row.seed,
    userId: row.user_id,
    userName: song?.creator?.name || getUserById(row.user_id)?.name || 'Creator',
    songId: row.song_id,
    song,
    paidCents: row.paid_cents,
    createdAt: row.created_at,
  };
}

function serializeMatch(row: any): any {
  const battle = row.battle_id
    ? (db.prepare('SELECT id, status, winner_song_id, cancel_reason, replay_of FROM battles WHERE id = ?').get(row.battle_id) as any)
    : null;
  const battleVotes = battle
    ? (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ?').get(battle.id) as any).c || 0
    : 0;
  return {
    id: row.id,
    round: row.round,
    position: row.position,
    songA: miniSong(row.song_a_id),
    songB: miniSong(row.song_b_id),
    battleId: row.battle_id || null,
    battleStatus: battle?.status || null,
    battleCancelReason: battle?.cancel_reason || null,
    battleIsDraw: !!battle && battle.status === 'finished' && !battle.winner_song_id && battleVotes > 0,
    battleIsReplay: !!battle?.replay_of,
    battleWinnerSongId: battle?.winner_song_id || null,
    winnerSongId: row.winner_song_id || null,
    status: row.status,
  };
}

// Tournament replay tie or no votes: the song entered into the tournament first advances.
// Entry order is the entry creation time, then the lowest entry id.
function firstEnteredSong(tournamentId: number, match: any): number | null {
  const entryA = db
    .prepare('SELECT id, created_at FROM tournament_entries WHERE tournament_id = ? AND song_id = ? ORDER BY created_at ASC, id ASC LIMIT 1')
    .get(tournamentId, match.song_a_id) as any;
  const entryB = db
    .prepare('SELECT id, created_at FROM tournament_entries WHERE tournament_id = ? AND song_id = ? ORDER BY created_at ASC, id ASC LIMIT 1')
    .get(tournamentId, match.song_b_id) as any;
  if (entryA && entryB) {
    const timeA = new Date(entryA.created_at).getTime();
    const timeB = new Date(entryB.created_at).getTime();
    if (timeA !== timeB) return timeA < timeB ? match.song_a_id : match.song_b_id;
    return entryA.id <= entryB.id ? match.song_a_id : match.song_b_id;
  }
  if (entryA) return match.song_a_id;
  if (entryB) return match.song_b_id;
  return match.song_a_id || match.song_b_id || null;
}

// Tournament prizes come from the admin-set prize, funded by a named sponsor or Song Face-Off.
// Entry is free, so entry fees never fund prizes.
function prizeConfig(t: any): { prizeCents: number; funder: string; firstPct: number; secondPct: number } {
  const prizeCents = Math.max(0, Math.round(Number(t.prize_cents) || 0));
  const firstPct = Math.min(100, Math.max(0, Math.round(Number(t.prize_first_pct ?? WEEKEND.defaultFirstPct))));
  const secondPct = Math.min(100, Math.max(0, Math.round(Number(t.prize_second_pct ?? WEEKEND.defaultSecondPct))));
  const funder = String(t.prize_funder || WEEKEND.defaultFunder).trim() || WEEKEND.defaultFunder;
  return { prizeCents, funder, firstPct, secondPct };
}

function prizeShares(t: any): { prizeCents: number; funder: string; firstPct: number; secondPct: number; firstCents: number; secondCents: number } {
  const cfg = prizeConfig(t);
  if (cfg.prizeCents <= 0) return { ...cfg, firstCents: 0, secondCents: 0 };
  if (t.split_final) {
    const firstCents = Math.floor(cfg.prizeCents / 2);
    return { ...cfg, firstCents, secondCents: cfg.prizeCents - firstCents };
  }
  if (t.status === 'finished' && !t.runner_up_song_id) {
    return { ...cfg, firstCents: cfg.prizeCents, secondCents: 0 };
  }
  const firstCents = Math.round((cfg.prizeCents * cfg.firstPct) / 100);
  return { ...cfg, firstCents, secondCents: cfg.prizeCents - firstCents };
}

export function serializeTournament(t: any, viewerId: number | null): any {
  const entries = tournamentEntries(t.id).map(serializeEntry).filter(Boolean);
  const now = nowIso();
  const viewer = viewerId ? getUserById(viewerId) : null;
  const myEntry = viewer ? entries.find((e) => e.userId === viewer.id) || null : null;
  const matches = (db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? ORDER BY round ASC, position ASC').all(t.id) as any[]).map(
    serializeMatch,
  );
  const shares = prizeShares(t);

  // A cancelled matchup can rerun only when both creators enter again with the same song.
  const cancelledMatchSongs = matches
    .filter((m) => m.status === 'cancelled')
    .flatMap((m) => [m.songA, m.songB])
    .filter((s): s is any => !!s);
  const reentrySongIds = viewer
    ? cancelledMatchSongs
        .filter((s) => s.creatorId === viewer.id && !entries.some((e) => e.songId === s.id))
        .map((s) => Number(s.id))
    : [];

  let blockReason: string | null = null;
  if (t.status === 'finished' || t.status === 'cancelled') blockReason = 'This tournament is finished.';
  else if (!viewer) blockReason = 'Log in as a creator to enter.';
  else if (viewer.role !== 'creator' && viewer.role !== 'admin') blockReason = 'Only creators can enter the weekend tournament.';
  else if (myEntry) blockReason = 'You are already in this tournament.';
  else if (entries.length >= t.max_entries) blockReason = 'This tournament is full.';
  else if (t.status === 'live') {
    blockReason =
      reentrySongIds.length > 0
        ? null
        : 'This tournament has started. Only creators from a cancelled matchup can enter again, and only with the same song.';
  }
  const canEnter = !blockReason;

  const rounds: any[] = [];
  for (let round = 1; round <= 3; round += 1) {
    const roundMatches = matches.filter((m) => m.round === round);
    if (!roundMatches.length) continue;
    rounds.push({ round, label: roundLabel(round), matches: roundMatches });
  }
  const awards = (db.prepare('SELECT * FROM prize_awards WHERE tournament_id = ? ORDER BY place ASC').all(t.id) as any[])
    .filter((a) => {
      const awardUser = getUserById(a.user_id);
      return !!awardUser && !isDeletedUser(awardUser);
    })
    .map((a) => ({
    id: a.id,
    place: a.place,
    label: a.label,
    amountCents: a.amount_cents,
    platformFeeCents: a.platform_fee_cents,
    userId: a.user_id,
    userName: getUserById(a.user_id)?.name || 'Creator',
    songId: a.song_id,
    songTitle: miniSong(a.song_id)?.title || null,
  }));

  return {
    id: t.id,
    name: t.name,
    description: t.description || '',
    mode: 'weekend',
    status: t.status,
    genre: t.genre || null,
    isOpenGenre: !t.genre,
    genreRule: t.genre
      ? `Same genre only: every song in this tournament is ${t.genre}. Same genre is the default.`
      : 'Open Genre tournament, chosen by the organizer. Same genre stays the default for regular battles.',
    entryFeeCents: 0,
    prizeCents: shares.prizeCents,
    prizeFunder: shares.funder,
    prizeFirstPct: shares.firstPct,
    prizeSecondPct: shares.secondPct,
    prizeFirstCents: shares.firstCents,
    prizeSecondCents: shares.secondCents,
    hasCashPrize: shares.prizeCents > 0,
    maxEntries: t.max_entries,
    entriesCount: entries.length,
    startsAt: t.starts_at,
    canEnter,
    blockReason,
    reentrySongIds,
    myEntry,
    entries,
    rounds,
    winner: miniSong(t.winner_song_id),
    runnerUp: miniSong(t.runner_up_song_id),
    splitFinal: !!t.split_final,
    awards,
    startedAt: t.started_at || null,
    finishedAt: t.finished_at || null,
    createdAt: t.created_at,
    serverNow: now,
  };
}

export function listTournaments(viewerId: number | null): any {
  const rows = db
    .prepare("SELECT * FROM tournaments ORDER BY CASE status WHEN 'upcoming' THEN 0 WHEN 'live' THEN 1 ELSE 2 END, CASE WHEN status = 'upcoming' THEN starts_at END ASC, finished_at DESC, id DESC LIMIT 50")
    .all() as any[];
  return {
    tournaments: rows.map((t) => serializeTournament(t, viewerId)),
    serverNow: nowIso(),
  };
}

export function getTournamentDetail(id: number, viewerId: number | null): any {
  const t = getTournamentRow(id);
  if (!t) throw new HttpError(404, 'Tournament not found.');
  return { tournament: serializeTournament(t, viewerId), serverNow: nowIso() };
}

export function createTournamentByAdmin(adminId: number, input: any): any {
  const name = String(input?.name || '').trim();
  if (name.length < 3 || name.length > 80) throw new HttpError(400, 'Tournament name must be 3 to 80 characters.');
  const description = String(input?.description || '').trim().slice(0, 400);
  const openGenreFlag = ['true', '1', 'on', 'yes'].includes(String(input?.openGenre ?? '').toLowerCase());
  const wantsOpenGenre = openGenreFlag || String(input?.genre ?? '').trim().toLowerCase() === 'open';
  let genre: string | null = null;
  if (!wantsOpenGenre) {
    // Same genre is the default. Open Genre only happens when the organizer chooses it.
    const picked = String(input?.genre ?? '').trim();
    if (!picked) throw new HttpError(400, 'Pick a genre for a same-genre tournament, or choose Open Genre on purpose.');
    if (!(GENRES as readonly string[]).includes(picked)) throw new HttpError(400, 'Choose one of the locked genres, or choose Open Genre on purpose.');
    genre = picked;
  }
  const prize = parsePrizeInput(input, {
    prizeCents: 0,
    funder: WEEKEND.defaultFunder,
    firstPct: WEEKEND.defaultFirstPct,
    secondPct: WEEKEND.defaultSecondPct,
  });
  const now = new Date();
  let startsAt = addDaysIso(2, now);
  if (input?.startsAt !== undefined && input?.startsAt !== null && input?.startsAt !== '') {
    const parsed = new Date(String(input.startsAt));
    if (Number.isNaN(parsed.getTime())) throw new HttpError(400, 'Start time is not a valid date.');
    startsAt = parsed.toISOString();
  }
  // Entry is always free. Early access is removed: Creator Pro gives no tournament advantage.
  const info = db
    .prepare(
      `INSERT INTO tournaments (name, mode, description, status, entry_fee_cents, prize_pool_cents, platform_fee_cents, prize_cents, prize_funder, prize_first_pct, prize_second_pct, max_entries, starts_at, early_access_until, genre, created_by, created_at)
       VALUES (?, 'weekend', ?, 'upcoming', 0, 0, 0, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    )
    .run(
      name,
      description,
      prize.prizeCents,
      prize.funder,
      prize.firstPct,
      prize.secondPct,
      WEEKEND.maxEntries,
      startsAt,
      genre,
      adminId,
      nowIso(),
    );
  const t = getTournamentRow(Number(info.lastInsertRowid));
  return { tournament: serializeTournament(t, adminId), message: 'Tournament created. Entry is free.' };
}

function hasInputValue(input: any, key: string): boolean {
  return !!input && Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined && input[key] !== null && input[key] !== '';
}

function parsePrizeInput(
  input: any,
  current: { prizeCents: number; funder: string; firstPct: number; secondPct: number },
): { prizeCents: number; funder: string; firstPct: number; secondPct: number } {
  let prizeCents = current.prizeCents;
  if (hasInputValue(input, 'prizeCents')) {
    const next = Math.round(Number(input.prizeCents));
    if (!Number.isFinite(next) || next < 0 || next > WEEKEND.maxPrizeCents) {
      throw new HttpError(400, `Prize must be between $0.00 and ${formatMoney(WEEKEND.maxPrizeCents)}.`);
    }
    prizeCents = next;
  }
  let funder = current.funder;
  if (hasInputValue(input, 'prizeFunder')) {
    funder = String(input.prizeFunder).trim().slice(0, 80);
    if (funder.length < 2) throw new HttpError(400, 'Add who funds the prize: a sponsor name or Song Face-Off.');
  }
  if (!funder) funder = WEEKEND.defaultFunder;
  if (prizeCents > 0 && funder.length < 2) throw new HttpError(400, 'Add who funds the prize: a sponsor name or Song Face-Off.');
  let firstPct = current.firstPct;
  let secondPct = current.secondPct;
  const hasFirst = hasInputValue(input, 'prizeFirstPct');
  const hasSecond = hasInputValue(input, 'prizeSecondPct');
  if (hasFirst || hasSecond) {
    if (hasFirst) {
      firstPct = Math.round(Number(input.prizeFirstPct));
      if (!Number.isFinite(firstPct) || firstPct < 0 || firstPct > 100) throw new HttpError(400, 'Champion split must be between 0% and 100%.');
    }
    if (hasSecond) {
      secondPct = Math.round(Number(input.prizeSecondPct));
      if (!Number.isFinite(secondPct) || secondPct < 0 || secondPct > 100) throw new HttpError(400, 'Runner-up split must be between 0% and 100%.');
    }
    if (hasFirst && !hasSecond) secondPct = 100 - firstPct;
    else if (hasSecond && !hasFirst) firstPct = 100 - secondPct;
    if (firstPct + secondPct !== 100) throw new HttpError(400, 'The champion and runner-up split must add up to 100%.');
  }
  return { prizeCents, funder, firstPct, secondPct };
}

export function updateTournamentByAdmin(adminId: number, id: number, input: any): any {
  const t = getTournamentRow(id);
  if (!t) throw new HttpError(404, 'Tournament not found.');
  if (t.status === 'finished' || t.status === 'cancelled') {
    throw new HttpError(409, 'The prize cannot be changed after the tournament ends.');
  }
  const current = prizeConfig(t);
  const next = parsePrizeInput(input, current);
  db.prepare('UPDATE tournaments SET prize_cents = ?, prize_funder = ?, prize_first_pct = ?, prize_second_pct = ? WHERE id = ?').run(
    next.prizeCents,
    next.funder,
    next.firstPct,
    next.secondPct,
    id,
  );
  return { tournament: serializeTournament(getTournamentRow(id), adminId), message: 'Tournament prize updated.' };
}

function validateEntryInput(t: any, userId: number, input: any, opts: { forRetry?: boolean } = {}): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to enter.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  if (user.role !== 'creator' && user.role !== 'admin') throw new HttpError(403, 'Only creators can enter the weekend tournament.');
  if (t.status !== 'upcoming' && t.status !== 'live') throw new HttpError(409, 'This tournament is finished.');
  const entries = tournamentEntries(t.id);
  if (entries.some((e) => e.user_id === userId)) throw new HttpError(409, 'You are already in this tournament. One entry per creator.');
  if (entries.length >= t.max_entries) throw new HttpError(409, 'This tournament is full.');
  const songId = Number(input?.songId);
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song || song.status !== 'active') throw new HttpError(404, 'Song not found.');
  if (song.creator_id !== userId && user.role !== 'admin') throw new HttpError(403, 'You can only enter your own song.');
  if (t.status === 'live') {
    // A live tournament takes new entries only for a cancelled matchup, with the same song.
    const cancelled = db.prepare("SELECT * FROM tournament_matches WHERE tournament_id = ? AND status = 'cancelled'").all(t.id) as any[];
    const allowed = cancelled.some(
      (m) => (Number(m.song_a_id) === song.id || Number(m.song_b_id) === song.id) && Number(song.creator_id) === userId,
    );
    if (!allowed) {
      throw new HttpError(409, 'This tournament has started. Only creators from a cancelled matchup can enter again, and only with the same song.');
    }
  }
  const live = db.prepare("SELECT id FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1").get(song.id, song.id);
  if (live) throw new HttpError(409, 'This song is in a live battle. Wait for it to end before entering the tournament.');
  const otherEntry = db
    .prepare(
      `SELECT te.id, t.name FROM tournament_entries te JOIN tournaments t ON t.id = te.tournament_id
       WHERE te.song_id = ? AND t.status IN ('upcoming', 'live') AND te.tournament_id != ? LIMIT 1`,
    )
    .get(song.id, t.id) as any;
  if (otherEntry) throw new HttpError(409, `This song is already entered in "${otherEntry.name}". Pick another song.`);
  const openGenreChoice = ['true', '1', 'on', 'yes'].includes(String(input?.openGenre ?? '').toLowerCase());
  if (t.genre) {
    if (song.genre !== t.genre) throw new HttpError(422, `This tournament is ${t.genre} only. Pick a ${t.genre} song. Same genre is the default.`);
  }
  // An Open Genre tournament is chosen by the organizer. Entering does not force Open Genre on the song.
  return { user, song, openGenreChoice, entries };
}

export function enterTournament(userId: number, tournamentId: number, input: any): any {
  const t = getTournamentRow(tournamentId);
  if (!t) throw new HttpError(404, 'Tournament not found.');
  const { song, openGenreChoice } = validateEntryInput(t, userId, input);
  // Every tournament entry is free. No card, no checkout, and no purchase can help anyone enter or win.
  const summary = `${t.name} · free entry`;
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'tournament_entry',
      amountCents: 0,
      platformFeeCents: 0,
      meta: {
        tournamentId: t.id,
        songId: song.id,
        openGenreChoice,
        summary,
      },
    },
    (payment) => {
      // Re-use the same validation inside the transaction, then apply the entry.
      const fresh = getTournamentRow(t.id);
      const check = validateEntryInput(fresh, userId, input);
      if (check.openGenreChoice && !check.song.open_genre) {
        db.prepare('UPDATE songs SET open_genre = 1 WHERE id = ?').run(check.song.id);
      }
      const count = tournamentEntries(t.id).length;
      const entryInfo = db
        .prepare('INSERT INTO tournament_entries (tournament_id, user_id, song_id, seed, paid_cents, created_at) VALUES (?, ?, ?, ?, 0, ?)')
        .run(t.id, userId, check.song.id, count + 1, nowIso());
      const entryId = Number(entryInfo.lastInsertRowid);
      const meta: Record<string, any> = { ...parseJson<Record<string, any>>(payment.meta, {}), entryId };
      db.prepare('UPDATE payments SET meta = ? WHERE id = ?').run(JSON.stringify(meta), payment.id);
      notify(
        userId,
        'tournament_entered',
        'You are in the tournament!',
        `"${check.song.title}" is entered in ${t.name}. Entry ${count + 1} of ${t.max_entries}. Entry is free. Receipt ${payment.receipt_code}.`,
        `/tournaments/${t.id}`,
      );
      broadcast('tournament:update', { tournamentId: t.id, entries: count + 1 });
      maybeStartTournament(t.id);
      // Re-entry into a cancelled matchup: rerun the matchup when both creators are back.
      if (t.status === 'live') advanceTournamentInternal(t.id);
    },
  );
  const payment = requirePaid(attempt);
  const detail = getTournamentDetail(t.id, userId);
  return {
    ...detail,
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    message:
      detail.tournament.status === 'live'
        ? `You are in! The bracket is live. Receipt ${payment.receipt_code}.`
        : `You are in! Entry ${detail.tournament.entriesCount} of ${detail.tournament.maxEntries}. Receipt ${payment.receipt_code}.`,
  };
}

export function maybeStartTournament(tournamentId: number): boolean {
  const t = getTournamentRow(tournamentId);
  if (!t || t.status !== 'upcoming') return false;
  const count = tournamentEntries(t.id).length;
  if (count < 3) return false;
  if (count < t.max_entries && t.starts_at > nowIso()) return false;
  startTournament(t.id);
  return true;
}

function startTournament(tournamentId: number): void {
  const tx = db.transaction(() => {
    const t = getTournamentRow(tournamentId);
    if (!t || t.status !== 'upcoming') return;
    const entries = tournamentEntries(t.id);
    if (entries.length < 3) return;
    const slots: Array<number | null> = [];
    for (let i = 0; i < t.max_entries; i += 1) slots.push(entries[i]?.song_id ?? null);
    const now = nowIso();
    db.prepare("UPDATE tournaments SET status = 'live', started_at = ? WHERE id = ?").run(now, t.id);
    // Create every bracket row up front: quarterfinals (4), semifinals (2), final (1).
    // Later rounds stay pending until both feeder matches are decided.
    const insertMatch = db.prepare(
      "INSERT INTO tournament_matches (tournament_id, round, position, song_a_id, song_b_id, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)",
    );
    for (let round = 1; round <= 3; round += 1) {
      const positions = t.max_entries / 2 ** round;
      for (let pos = 0; pos < positions; pos += 1) {
        if (round === 1) insertMatch.run(t.id, 1, pos, slots[pos * 2], slots[pos * 2 + 1], now);
        else insertMatch.run(t.id, round, pos, null, null, now);
      }
    }
    advanceTournamentInternal(t.id);
    for (const e of entries) {
      notify(
        e.user_id,
        'tournament_started',
        'Weekend tournament is live!',
        `${t.name} has started. The bracket advances automatically when each battle ends.`,
        `/tournaments/${t.id}`,
      );
    }
    broadcast('tournament:update', { tournamentId: t.id, status: 'live' });
  });
  tx();
}

function isResolved(status: string): boolean {
  return status === 'done' || status === 'bye' || status === 'empty';
}

function createBracketBattle(t: any, match: any, round: number): number {
  const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(match.song_a_id) as any;
  const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(match.song_b_id) as any;
  if (!songA || !songB) throw new HttpError(409, 'Both bracket songs must exist.');
  const sameGenre = songA.genre === songB.genre;
  const battleGenre = t.genre ? t.genre : sameGenre ? songA.genre : null;
  const roundName = roundLabel(round);
  return createBattle({
    songAId: songA.id,
    songBId: songB.id,
    mode: 'weekend',
    title: `${t.name} · ${roundName} ${match.position + 1}`,
    endsAt: addMinutesIso(WEEKEND.battleMinutes),
    tournamentId: t.id,
    bracketMatchId: match.id,
    battleGenre,
    matchReason: t.genre
      ? `Weekend Tournament · Same genre (${t.genre}) · Bracket ${roundName}`
      : `Weekend Tournament · Open Genre tournament chosen by organizer · Bracket ${roundName}`,
    openGenreUsed: !t.genre,
    notifyCreators: true,
    notifyKind: 'tournament_match',
  });
}

function advanceTournamentInternal(tournamentId: number): void {
  const t = getTournamentRow(tournamentId);
  if (!t || t.status !== 'live') return;
  const finalRound = 3;
  for (let round = 1; round <= finalRound; round += 1) {
    const matches = db
      .prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? AND round = ? ORDER BY position ASC')
      .all(t.id, round) as any[];
    for (const m of matches) {
      if (m.status === 'cancelled') {
        // Rerun the matchup only when both creators have entered again with the same song.
        if (m.song_a_id && m.song_b_id) {
          const back = tournamentEntries(t.id).map((e) => Number(e.song_id));
          if (back.includes(Number(m.song_a_id)) && back.includes(Number(m.song_b_id))) {
            try {
              const battleId = createBracketBattle(t, m, round);
              db.prepare("UPDATE tournament_matches SET battle_id = ?, status = 'live' WHERE id = ?").run(battleId, m.id);
              broadcast('tournament:update', { tournamentId: t.id, status: 'live', matchId: m.id, event: 'rerun' });
            } catch (err) {
              console.error(`Bracket rerun for tournament ${t.id} round ${round} match ${m.position} delayed:`, (err as Error)?.message || err);
            }
          }
        }
        continue;
      }
      if (m.status !== 'pending') continue;
      let a: number | null = m.song_a_id;
      let b: number | null = m.song_b_id;
      if (round > 1) {
        const feedA = db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? AND round = ? AND position = ?').get(t.id, round - 1, m.position * 2) as any;
        const feedB = db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? AND round = ? AND position = ?').get(t.id, round - 1, m.position * 2 + 1) as any;
        if (!feedA || !feedB || !isResolved(feedA.status) || !isResolved(feedB.status)) continue;
        a = feedA.winner_song_id || null;
        b = feedB.winner_song_id || null;
        db.prepare('UPDATE tournament_matches SET song_a_id = ?, song_b_id = ? WHERE id = ?').run(a, b, m.id);
      }
      if (a && b && a !== b) {
        try {
          const battleId = createBracketBattle(t, { ...m, song_a_id: a, song_b_id: b }, round);
          db.prepare("UPDATE tournament_matches SET battle_id = ?, status = 'live' WHERE id = ?").run(battleId, m.id);
        } catch (err) {
          // A song may still be busy in another live battle. Keep the match pending; the stage clock retries.
          console.error(`Bracket battle for tournament ${t.id} round ${round} match ${m.position} delayed:`, (err as Error)?.message || err);
        }
      } else if (a || b) {
        db.prepare("UPDATE tournament_matches SET winner_song_id = ?, status = 'bye' WHERE id = ?").run(a || b, m.id);
      } else {
        db.prepare("UPDATE tournament_matches SET status = 'empty' WHERE id = ?").run(m.id);
      }
    }
  }
  const final = db.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? AND round = ? AND position = 0').get(t.id, finalRound) as any;
  if (final && isResolved(final.status)) finishTournament(t, final);
}

// A tournament champion always gets the Champion title, a badge, and a Hall of Fame spot.
// This happens with or without a cash prize.
function recordTournamentChampion(t: any, song: any, final: any, now: string): void {
  if (!song) return;
  const battleId = Number(final?.battle_id) || 0;
  db.prepare(
    "INSERT INTO champions (user_id, song_id, battle_id, category, genre, belt_until, created_at, source) VALUES (?, ?, ?, ?, ?, NULL, ?, 'tournament')",
  ).run(song.creator_id, song.id, battleId, song.category || 'Open', t.genre || song.genre || null, now);
  grantBadge(song.creator_id, 'tournament_champion');
}

function finishTournament(t: any, final: any): void {
  if (t.status === 'finished') return;
  const prize = prizeShares(t);
  const totalPrize = prize.prizeCents;
  const winnerSongId: number | null = final.winner_song_id || null;
  const finalHasTwoSongs = !!(final.song_a_id && final.song_b_id && final.song_a_id !== final.song_b_id);
  // A final replay can end still undecided. Then there is no single champion:
  // both finalists share the combined prize equally.
  const splitFinal = !winnerSongId && final.status === 'done' && finalHasTwoSongs;
  const runnerSongId: number | null = splitFinal
    ? null
    : finalHasTwoSongs
      ? final.winner_song_id === final.song_a_id
        ? final.song_b_id
        : final.song_a_id
      : null;
  const now = nowIso();
  db.prepare(
    "UPDATE tournaments SET status = 'finished', finished_at = ?, winner_song_id = ?, runner_up_song_id = ?, prize_pool_cents = 0, platform_fee_cents = 0, split_final = ? WHERE id = ?",
  ).run(now, winnerSongId, runnerSongId, splitFinal ? 1 : 0, t.id);

  if (splitFinal) {
    const finalSongs = [final.song_a_id, final.song_b_id].map(
      (songId) => db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any,
    );
    const firstShare = Math.floor(totalPrize / 2);
    const splitShares = [firstShare, totalPrize - firstShare];
    finalSongs.forEach((song, index) => {
      if (!song) return;
      const share = splitShares[index];
      const other = finalSongs[1 - index];
      db.prepare(
        'INSERT INTO prize_awards (tournament_id, user_id, song_id, place, label, amount_cents, platform_fee_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
      ).run(t.id, song.creator_id, song.id, index + 1, 'Final prize split', share, now);
      if (share > 0) {
        db.prepare('UPDATE users SET wallet_cents = wallet_cents + ?, total_earnings_cents = total_earnings_cents + ? WHERE id = ?').run(
          share,
          share,
          song.creator_id,
        );
        addLedger(song.creator_id, 'prize', share, `${t.name} · Final prize split funded by ${prize.funder}`, 'tournament', t.id);
      }
      recordTournamentChampion(t, song, final, now);
      notify(
        song.creator_id,
        'tournament_result',
        'Weekend tournament final prize split',
        `"${song.title}" and "${other?.title || 'the other finalist'}" stayed undecided after the final replay. ${
          share > 0
            ? `The ${formatMoney(totalPrize)} prize funded by ${prize.funder} was split: ${formatMoney(share)} each.`
            : 'Both finalists share the top place, the Tournament Champion badge, and a Hall of Fame spot.'
        }`,
        `/tournaments/${t.id}`,
      );
      broadcast('money:update', { event: 'prize', userId: song.creator_id }, userRoom(song.creator_id));
    });
    broadcast('tournament:update', { tournamentId: t.id, status: 'finished' });
    return;
  }
  if (winnerSongId) {
    const winnerSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(winnerSongId) as any;
    const firstCents = runnerSongId ? Math.round((totalPrize * prize.firstPct) / 100) : totalPrize;
    db.prepare('INSERT INTO prize_awards (tournament_id, user_id, song_id, place, label, amount_cents, platform_fee_cents, created_at) VALUES (?, ?, ?, 1, ?, ?, 0, ?)').run(
      t.id,
      winnerSong.creator_id,
      winnerSong.id,
      'Champion',
      firstCents,
      now,
    );
    if (firstCents > 0) {
      db.prepare('UPDATE users SET wallet_cents = wallet_cents + ?, total_earnings_cents = total_earnings_cents + ? WHERE id = ?').run(firstCents, firstCents, winnerSong.creator_id);
      addLedger(winnerSong.creator_id, 'prize', firstCents, `${t.name} · Champion prize funded by ${prize.funder}`, 'tournament', t.id);
    }
    recordTournamentChampion(t, winnerSong, final, now);
    notify(
      winnerSong.creator_id,
      'tournament_result',
      'Weekend tournament champion!',
      `"${winnerSong.title}" won ${t.name}. ${
        firstCents > 0
          ? `Prize payout: ${formatMoney(firstCents)} funded by ${prize.funder}.`
          : 'No cash prize. You earned the Champion title, the Tournament Champion badge, and a Hall of Fame spot.'
      }`,
      `/tournaments/${t.id}`,
    );
    broadcast('money:update', { event: 'prize', userId: winnerSong.creator_id }, userRoom(winnerSong.creator_id));
  }
  if (runnerSongId) {
    const runnerSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(runnerSongId) as any;
    const firstCents = Math.round((totalPrize * prize.firstPct) / 100);
    const secondCents = Math.max(0, totalPrize - firstCents);
    db.prepare('INSERT INTO prize_awards (tournament_id, user_id, song_id, place, label, amount_cents, platform_fee_cents, created_at) VALUES (?, ?, ?, 2, ?, ?, 0, ?)').run(
      t.id,
      runnerSong.creator_id,
      runnerSong.id,
      'Runner-up',
      secondCents,
      now,
    );
    if (secondCents > 0) {
      db.prepare('UPDATE users SET wallet_cents = wallet_cents + ?, total_earnings_cents = total_earnings_cents + ? WHERE id = ?').run(secondCents, secondCents, runnerSong.creator_id);
      addLedger(runnerSong.creator_id, 'prize', secondCents, `${t.name} · Runner-up prize funded by ${prize.funder}`, 'tournament', t.id);
    }
    notify(
      runnerSong.creator_id,
      'tournament_result',
      'Weekend tournament runner-up',
      `"${runnerSong.title}" took second place in ${t.name}. ${
        secondCents > 0 ? `Prize payout: ${formatMoney(secondCents)} funded by ${prize.funder}.` : 'Runner-up finish recorded.'
      }`,
      `/tournaments/${t.id}`,
    );
    broadcast('money:update', { event: 'prize', userId: runnerSong.creator_id }, userRoom(runnerSong.creator_id));
  }
  broadcast('tournament:update', { tournamentId: t.id, status: 'finished' });
}

// Removes both entries for one cancelled tournament matchup so both creators can enter again
// with the same song to rerun the matchup. Entry is free, so normally there is no money to refund.
// Legacy paid entries are still refunded in full.
function refundTournamentMatchup(t: any, match: any, cancelReason: string): void {
  const songIds = [match.song_a_id, match.song_b_id].filter((id: any) => !!id) as number[];
  const now = nowIso();
  for (const songId of songIds) {
    const entry = db.prepare('SELECT * FROM tournament_entries WHERE tournament_id = ? AND song_id = ?').get(t.id, songId) as any;
    if (!entry) continue;
    const payments = db
      .prepare("SELECT * FROM payments WHERE user_id = ? AND purpose = 'tournament_entry' AND status = 'paid' ORDER BY id DESC")
      .all(entry.user_id) as any[];
    const payment = payments.find((p) => {
      const meta = parseJson<Record<string, any>>(p.meta, {});
      return Number(meta.entryId) === entry.id || (Number(meta.tournamentId) === t.id && Number(meta.songId) === entry.song_id);
    });
    db.prepare('DELETE FROM tournament_entries WHERE id = ?').run(entry.id);
    let refundedCents = 0;
    if (payment) {
      refundedCents = payment.amount_cents || 0;
      if (refundedCents > 0) {
        const info = db
          .prepare(
            "INSERT INTO refunds (payment_id, user_id, amount_cents, reason, status, admin_note, created_at, resolved_at, resolved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
          )
          .run(payment.id, payment.user_id, refundedCents, 'Cancelled tournament matchup.', autoRefundInitialStatus(payment), 'Automatic refund for a cancelled tournament matchup.', now, now);
        const refundId = Number(info.lastInsertRowid);
        db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").run(payment.id);
        addLedger(payment.user_id, 'refund', refundedCents, `Refund · ${t.name} · cancelled matchup`, 'refund', refundId);
        const procFee = payment.processor_fee_cents || 0;
        if (procFee > 0) {
          addLedger(platformLedgerUserId(), 'processor_fee', -procFee, `Card fee absorbed on refund · payment #${payment.id}`, 'refund', refundId);
        }
        if (payment.provider === 'stripe') startStripeAutoRefund(payment, refundedCents, refundId);
      }
    }
    notify(
      entry.user_id,
      'tournament_result',
      'Tournament matchup cancelled',
      `${cancelReason}${refundedCents > 0 ? ` Your ${formatMoney(refundedCents)} entry fee is refunded in full.` : ' Your entry was removed.'} Enter again with the same song to rerun the matchup once both creators are back.`,
      `/tournaments/${t.id}`,
    );
  }
}

// Called by the engine after any battle finishes or is cancelled. Bracket battles advance the tournament.
export function handleBattleFinalized(battleId: number): void {
  const b = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
  if (b) refundZeroVoteBattleEntries(b.id);
  if (!b || !b.tournament_id) return;
  const tx = db.transaction(() => {
    const match = db.prepare('SELECT * FROM tournament_matches WHERE battle_id = ?').get(b.id) as any;
    if (!match) return;
    if (match.winner_song_id) return;
    const t = getTournamentRow(b.tournament_id);
    if (!t) return;
    if (b.replay_of) {
      // Tournament replay: combined votes may set a winner in the engine. A final that is still
      // undecided after the replay has no single winner; both finalists split the prize equally.
      const tournamentBattle = !!t;
      const isFinal = match.round === 3 && match.position === 0;
      let winnerSongId = b.winner_song_id || null;
      if (!winnerSongId && tournamentBattle && isFinal) {
        db.prepare("UPDATE tournament_matches SET winner_song_id = NULL, status = 'done' WHERE id = ?").run(match.id);
        broadcast('tournament:update', { tournamentId: t.id, status: 'live', matchId: match.id, event: 'split' });
        advanceTournamentInternal(b.tournament_id);
        return;
      }
      if (!winnerSongId) winnerSongId = firstEnteredSong(t.id, match);
      if (!winnerSongId) {
        db.prepare("UPDATE tournament_matches SET winner_song_id = NULL, status = 'cancelled' WHERE id = ?").run(match.id);
        advanceTournamentInternal(b.tournament_id);
        return;
      }
      db.prepare("UPDATE tournament_matches SET winner_song_id = ?, status = 'done' WHERE id = ?").run(winnerSongId, match.id);
      broadcast('tournament:update', { tournamentId: t.id, status: 'live', matchId: match.id, event: 'done', replay: true });
      advanceTournamentInternal(b.tournament_id);
      return;
    }
    if (b.status === 'cancelled' || !b.winner_song_id) {
      db.prepare("UPDATE tournament_matches SET winner_song_id = NULL, status = 'cancelled' WHERE id = ?").run(match.id);
      refundTournamentMatchup(t, match, b.cancel_reason || 'This tournament matchup was cancelled.');
      broadcast('tournament:update', { tournamentId: t.id, status: t.status, matchId: match.id, event: 'cancelled' });
      return;
    }
    db.prepare("UPDATE tournament_matches SET winner_song_id = ?, status = 'done' WHERE id = ?").run(b.winner_song_id, match.id);
    advanceTournamentInternal(b.tournament_id);
  });
  tx();
}

setBattleFinalizedHook(handleBattleFinalized);

// Stage clock hook: start due tournaments and retry delayed bracket battles.
export function runMoneyClock(): void {
  const due = db.prepare("SELECT * FROM tournaments WHERE status = 'upcoming' AND starts_at <= ?").all(nowIso()) as any[];
  for (const t of due) {
    try {
      const count = tournamentEntries(t.id).length;
      if (count >= 3) startTournament(t.id);
      else {
        db.prepare("UPDATE tournaments SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'upcoming'").run(nowIso(), t.id);
        refundTournamentEntries(t.id, 'the tournament was cancelled at start time with 2 or fewer songs');
      }
    } catch (err) {
      console.error('Tournament start failed', t.id, err);
    }
  }
  const live = db.prepare("SELECT id FROM tournaments WHERE status = 'live'").all() as any[];
  for (const t of live) {
    try {
      db.transaction(() => advanceTournamentInternal(t.id))();
    } catch (err) {
      console.error('Tournament advance failed', t.id, err);
    }
  }
  maybeReconcileStripeRefunds();
}

// ---------------------------------------------------------------------------
// Wallet, payouts, refunds
// ---------------------------------------------------------------------------
function serializePayout(p: any): any {
  const user = getUserById(p.user_id);
  return {
    id: p.id,
    userId: p.user_id,
    userName: user?.name || 'Creator',
    userHandle: user?.handle || '',
    amountCents: p.amount_cents,
    method: p.method,
    methodLabel: PAYOUT_METHOD_LABELS[p.method] || p.method,
    destination: p.destination,
    status: p.status,
    adminNote: p.admin_note || '',
    disputeReason: p.dispute_reason || '',
    reference: p.reference || null,
    createdAt: p.created_at,
    processedAt: p.processed_at || null,
  };
}

function serializeRefund(r: any): any {
  const user = getUserById(r.user_id);
  const payment = getPaymentRow(r.payment_id);
  return {
    id: r.id,
    paymentId: r.payment_id,
    userId: r.user_id,
    userName: user?.name || 'User',
    userHandle: user?.handle || '',
    amountCents: r.amount_cents,
    reason: r.reason || '',
    status: r.status,
    adminNote: r.admin_note || '',
    stripeRefundId: r.stripe_refund_id || null,
    lastError: r.last_error || null,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at || null,
    payment: payment ? serializePayment(payment) : null,
  };
}

export function getWallet(userId: number): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to open your wallet.');
  const payments = db.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(userId) as any[];
  const ledger = db.prepare('SELECT * FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(userId) as any[];
  const payouts = db.prepare('SELECT * FROM payouts WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId) as any[];
  const prizes = db
    .prepare(
      `SELECT pa.*, t.name AS tournament_name FROM prize_awards pa JOIN tournaments t ON t.id = pa.tournament_id
       WHERE pa.user_id = ? ORDER BY pa.id DESC LIMIT 50`,
    )
    .all(userId) as any[];
  const serializedPayments = payments.map(serializePayment);
  const receipts = serializedPayments.filter((p) => p.status === 'paid' || p.status === 'refunded');
  const tipsReceivedCents = ledger.filter((l) => l.kind === 'tip').reduce((sum, l) => sum + l.amount_cents, 0);
  const prizesCents = prizes.reduce((sum, p) => sum + p.amount_cents, 0);
  const entriesCents = payments.filter((p) => p.purpose === 'tournament_entry' && p.status === 'paid').reduce((sum, p) => sum + p.amount_cents, 0);
  const tipsSentCents = payments.filter((p) => p.purpose === 'tip' && p.status === 'paid').reduce((sum, p) => sum + p.amount_cents, 0);
  const battleEntriesCents = payments.filter((p) => p.purpose === 'battle_entry' && p.status === 'paid').reduce((sum, p) => sum + p.amount_cents, 0);
  const storeSalesCents = (db.prepare('SELECT COALESCE(SUM(artist_net_cents), 0) AS s FROM store_purchases WHERE creator_id = ?').get(userId) as any).s;
  const holdCents = payoutHoldCents(userId);
  const disputeHoldCents = activeDisputeHoldCents(userId);
  const walletBalance = user.wallet_cents || 0;
  return {
    balanceCents: walletBalance,
    availableCents: Math.max(0, walletBalance - holdCents - disputeHoldCents),
    totalEarningsCents: user.total_earnings_cents || 0,
    isPro: isPro(user),
    planRenewsAt: user.plan_renews_at || null,
    summary: {
      tipsReceivedCents,
      tipsSentCents,
      prizesCents,
      entriesCents,
      battleEntriesCents,
      storeSalesCents,
      minPayoutCents: PRICING.minPayoutCents,
      maturedPrizeCents: maturedTournamentPrizeCents(userId),
      pendingHoldCents: holdCents,
      disputeHoldCents,
      payoutHoldDays: PRICING.payoutHoldDays,
      platformFeePct: TIP_PLATFORM_FEE_PCT,
    },
    payoutMethods: payoutMethodOptions(),
    paymentMode: paymentsMode(),
    storeActive: isStoreActive(user),
    fanPassActive: isFanPass(user),
    fanPassUntil: isFanPass(user) ? user.fan_pass_until : null,
    payments: serializedPayments,
    receipts,
    ledger: ledger.map((l) => ({
      id: l.id,
      kind: l.kind,
      amountCents: l.amount_cents,
      description: l.description,
      refType: l.ref_type || null,
      refId: l.ref_id || null,
      createdAt: l.created_at,
    })),
    payouts: payouts.map(serializePayout),
    prizes: prizes.map((p) => ({
      id: p.id,
      tournamentId: p.tournament_id,
      tournamentName: p.tournament_name,
      place: p.place,
      label: p.label,
      amountCents: p.amount_cents,
      songId: p.song_id,
      createdAt: p.created_at,
    })),
    serverNow: nowIso(),
  };
}

// New earnings wait a few days before a payout request, so a refund can still take them back.
export function payoutHoldCents(userId: number): number {
  const days = PRICING.payoutHoldDays;
  if (!days || days <= 0) return 0;
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const row = db
    .prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM ledger WHERE user_id = ? AND amount_cents > 0 AND kind IN ('tip', 'sale', 'prize', 'room_payout') AND created_at >= ?")
    .get(userId, since) as any;
  return row?.s || 0;
}

// Tournament prizes that finished the 7-day hold. Any prize amount can then be withdrawn,
// even when it is below the normal $10.00 payout minimum.
export function maturedTournamentPrizeCents(userId: number): number {
  const days = PRICING.payoutHoldDays;
  const since = new Date(Date.now() - Math.max(0, days) * 86400_000).toISOString();
  const row = db
    .prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM ledger WHERE user_id = ? AND amount_cents > 0 AND kind = 'prize' AND created_at < ?")
    .get(userId, since) as any;
  return row?.s || 0;
}

export function requestPayout(userId: number, input: any): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to request a payout.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  requireAdult(user);
  const amountCents = Math.round(Number(input?.amountCents));
  const method = String(input?.method || '');
  const destination = String(input?.destination || '').trim();
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    throw new HttpError(400, `Minimum payout is ${formatMoney(PRICING.minPayoutCents)}.`);
  }
  const live = isLiveMoney();
  const allowedMethods: readonly string[] = live ? LIVE_PAYOUT_METHODS : PAYOUT_METHODS;
  if (!allowedMethods.includes(method)) {
    throw new HttpError(
      400,
      live ? 'Pick a payout method: PayPal or Cash App.' : 'Pick a test payout method: Test bank transfer, PayPal (test), or Cash App (test).',
    );
  }
  if (destination.length < 2 || destination.length > 80) throw new HttpError(400, 'Add a payout destination (2 to 80 characters).');
  if (live && method === 'paypal_live' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(destination)) {
    throw new HttpError(400, 'Enter the PayPal e-mail address for this payout.');
  }
  if (live && method === 'cashapp_live' && !/^\$?[A-Za-z][A-Za-z0-9_]{1,20}$/.test(destination)) {
    throw new HttpError(400, 'Enter the Cash App $cashtag for this payout, like $YourName.');
  }
  const holdCents = payoutHoldCents(userId);
  const disputeHoldCents = activeDisputeHoldCents(userId);
  const walletCents = user.wallet_cents || 0;
  const availableCents = Math.max(0, walletCents - holdCents - disputeHoldCents);
  const maturedPrizeCents = maturedTournamentPrizeCents(userId);
  if (amountCents < PRICING.minPayoutCents && maturedPrizeCents < amountCents) {
    throw new HttpError(
      400,
      `Minimum payout is ${formatMoney(PRICING.minPayoutCents)}, except a tournament prize after the ${PRICING.payoutHoldDays}-day hold.`,
    );
  }
  if (amountCents > availableCents) {
    if (disputeHoldCents > 0) {
      throw new HttpError(
        400,
        `You can take out ${formatMoney(availableCents)} now. ${formatMoney(disputeHoldCents)} is on hold while a card dispute is reviewed.${holdCents > 0 ? ` ${formatMoney(holdCents)} is on a ${PRICING.payoutHoldDays}-day hold from new tips, sales, prizes, and room host earnings.` : ''}`,
      );
    }
    if (holdCents > 0) {
      throw new HttpError(
        400,
        `You can take out ${formatMoney(availableCents)} now. ${formatMoney(holdCents)} is on a ${PRICING.payoutHoldDays}-day hold from new tips, sales, prizes, and room host earnings.`,
      );
    }
    throw new HttpError(400, `Payout is more than your wallet balance (${formatMoney(walletCents)}).`);
  }
  const tx = db.transaction(() => {
    db.prepare('UPDATE users SET wallet_cents = wallet_cents - ? WHERE id = ?').run(amountCents, userId);
    const info = db
      .prepare("INSERT INTO payouts (user_id, amount_cents, method, destination, status, created_at) VALUES (?, ?, ?, ?, 'requested', ?)")
      .run(userId, amountCents, method, destination, nowIso());
    const payoutId = Number(info.lastInsertRowid);
    addLedger(userId, 'payout_requested', -amountCents, `Payout request · ${PAYOUT_METHOD_LABELS[method]}`, 'payout', payoutId);
    return payoutId;
  });
  const payoutId = tx();
  const methodLabel = PAYOUT_METHOD_LABELS[method] || method;
  notify(
    userId,
    'payout_update',
    'Payout requested',
    live
      ? `Your ${formatMoney(amountCents)} payout request is waiting for stage team review. You get a notice when it is marked paid with the transfer reference.`
      : `Your ${formatMoney(amountCents)} payout request is in the admin money queue. Test mode only: no real money moves.`,
    '/wallet',
  );
  return {
    payout: serializePayout(db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId)),
    wallet: getWallet(userId),
    paymentMode: paymentsMode(),
    message: live
      ? `Payout requested. The stage team will review it. When the money is sent through ${methodLabel}, the payout is marked paid with the transfer reference.`
      : 'Payout requested. The admin money queue will review it. Test mode only: no real money moves.',
  };
}

export function disputePayout(userId: number, payoutId: number, input: any): any {
  const payout = db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId) as any;
  if (!payout || payout.user_id !== userId) throw new HttpError(404, 'Payout not found.');
  if (!['requested', 'paid'].includes(payout.status)) throw new HttpError(409, 'This payout cannot be disputed.');
  const reason = String(input?.reason || '').trim().slice(0, 300) || 'Payout dispute.';
  db.prepare("UPDATE payouts SET status = 'disputed', dispute_reason = ? WHERE id = ?").run(reason, payoutId);
  notify(userId, 'payout_update', 'Payout dispute sent', 'Your dispute is in the admin money queue. A human will review it.', '/wallet');
  return {
    payout: serializePayout(db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId)),
    message: 'Dispute sent to the admin money queue.',
  };
}

export function requestRefund(userId: number, paymentId: number, input: any): any {
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as any;
  if (!payment || payment.user_id !== userId) throw new HttpError(404, 'Payment not found.');
  if (payment.status !== 'paid') {
    throw new HttpError(409, payment.status === 'refunded' ? 'This payment was already refunded.' : 'Only a paid payment can be refunded.');
  }
  const existing = db.prepare("SELECT id FROM refunds WHERE payment_id = ? AND status IN ('requested', 'approved') LIMIT 1").get(paymentId);
  if (existing) throw new HttpError(409, 'A refund request for this payment is already handled or waiting in the admin money queue.');
  const paymentMeta = parseJson<Record<string, any>>(payment.meta, {});
  if (payment.purpose === 'battle_entry' && paymentMeta.battleId) {
    throw new HttpError(409, 'Battle entry cannot be refunded after the battle starts. Leave the queue before a match to get your entry back.');
  }
  if (payment.purpose === 'room_entry') {
    const entry = db.prepare('SELECT * FROM room_entries WHERE payment_id = ?').get(payment.id) as any;
    if (entry && (entry.night_id || entry.status !== 'waiting')) {
      throw new HttpError(409, 'Room entry cannot be refunded after the night starts.');
    }
  }
  // Refunds return the full payment amount. The platform absorbs the card fee.
  const refundCents = payment.amount_cents;
  const reason = String(input?.reason || '').trim().slice(0, 300) || 'Refund requested by user.';
  const info = db
    .prepare("INSERT INTO refunds (payment_id, user_id, amount_cents, reason, status, created_at) VALUES (?, ?, ?, ?, 'requested', ?)")
    .run(paymentId, userId, refundCents, reason, nowIso());
  const refund = db.prepare('SELECT * FROM refunds WHERE id = ?').get(info.lastInsertRowid);
  notify(userId, 'refund_update', 'Refund request sent', `Your refund request for the full ${formatMoney(refundCents)} is in the admin money queue.`, '/wallet');
  return {
    refund: serializeRefund(refund),
    message: `Refund request sent for the full ${formatMoney(refundCents)}. The admin money queue will review it.`,
  };
}

// Reverses the purpose effect of a refunded payment and records the refund in the ledger.
// The refund is the payment minus the card fee, so every reversed share adds up to it.
function reversePurposeForRefund(payment: any, refund: any): void {
  const meta = parseJson<Record<string, any>>(payment.meta, {});
  // Refunds always return the full payment. The platform absorbs the card fee.
  const amount = refund.amount_cents;
  const fee = payment.platform_fee_cents || 0;
  if (payment.purpose === 'tip') {
    // The artist returns their whole share. If they already took it out, the wallet goes negative
    // and next earnings pay it back. The platform never covers it.
    const net = Math.max(0, amount - fee - (payment.processor_fee_cents || 0));
    const creator = getUserById(payment.creator_id);
    if (creator) {
      db.prepare('UPDATE users SET wallet_cents = wallet_cents - ?, total_earnings_cents = MAX(total_earnings_cents - ?, 0) WHERE id = ?').run(net, net, creator.id);
      addLedger(creator.id, 'tip_refund', -net, `Tip refund clawback · payment #${payment.id}`, 'refund', refund.id);
    }
    if (fee > 0) {
      addLedger(platformLedgerUserId(), 'platform_fee_refund', -fee, `Platform cut reversed · payment #${payment.id}`, 'refund', refund.id);
    }
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Tip'}`, 'refund', refund.id);
  } else if (payment.purpose === 'tournament_entry') {
    const t = getTournamentRow(Number(meta.tournamentId));
    if (!t) throw new HttpError(404, 'Tournament not found.');
    if (t.status !== 'upcoming') throw new HttpError(409, 'This entry can no longer be refunded because the tournament has started.');
    const entry = db.prepare('SELECT * FROM tournament_entries WHERE tournament_id = ? AND user_id = ?').get(t.id, payment.user_id) as any;
    if (entry) {
      db.prepare('DELETE FROM tournament_entries WHERE id = ?').run(entry.id);
    }
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || `${t.name} entry`}`, 'refund', refund.id);
  } else if (payment.purpose === 'creator_pro') {
    db.prepare("UPDATE users SET plan = 'free', plan_renews_at = NULL WHERE id = ?").run(payment.user_id);
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Creator Pro'}`, 'refund', refund.id);
    addLedger(platformLedgerUserId(), 'platform_fee_refund', -fee, `Platform revenue reversed · payment #${payment.id}`, 'refund', refund.id);
  } else if (payment.purpose === 'featured_slot') {
    db.prepare("UPDATE sponsors SET status = 'cancelled' WHERE payment_id = ?").run(payment.id);
    const battleId = Number(meta.battleId);
    const otherActive = db
      .prepare("SELECT id FROM sponsors WHERE battle_id = ? AND payment_id != ? AND status = 'active' AND ends_at > ? LIMIT 1")
      .get(battleId, payment.id, nowIso());
    if (!otherActive) {
      db.prepare('UPDATE battles SET is_featured = 0, featured_until = NULL, prime_time = 0 WHERE id = ?').run(battleId);
      broadcast('lobby:update', { battleId, event: 'featured_removed' });
    }
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Featured slot'}`, 'refund', refund.id);
    addLedger(platformLedgerUserId(), 'platform_fee_refund', -fee, `Platform revenue reversed · payment #${payment.id}`, 'refund', refund.id);
  } else if (payment.purpose === 'battle_entry') {
    if (meta.battleId) throw new HttpError(409, 'Battle entry cannot be refunded after the battle starts.');
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Battle entry'}`, 'refund', refund.id);
    addLedger(platformLedgerUserId(), 'platform_fee_refund', -fee, `Battle entry reversed · payment #${payment.id}`, 'refund', refund.id);
  } else if (payment.purpose === 'artist_store') {
    db.prepare('UPDATE users SET store_until = NULL WHERE id = ?').run(payment.user_id);
    db.prepare('UPDATE songs SET store_active = 0 WHERE creator_id = ?').run(payment.user_id);
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Artist Store add-on'}`, 'refund', refund.id);
    addLedger(platformLedgerUserId(), 'platform_fee_refund', -fee, `Platform revenue reversed · payment #${payment.id}`, 'refund', refund.id);
  } else if (payment.purpose === 'song_sale') {
    const purchase = db.prepare('SELECT * FROM store_purchases WHERE payment_id = ?').get(payment.id) as any;
    if (purchase) {
      const creator = getUserById(purchase.creator_id);
      if (creator) {
        const net = purchase.artist_net_cents || 0;
        db.prepare('UPDATE users SET wallet_cents = wallet_cents - ?, total_earnings_cents = MAX(total_earnings_cents - ?, 0) WHERE id = ?').run(net, net, creator.id);
        addLedger(creator.id, 'sale_refund', -net, `Song sale refund clawback · "${meta.songTitle || 'Song'}"`, 'refund', refund.id);
      }
      db.prepare('DELETE FROM store_purchases WHERE id = ?').run(purchase.id);
    }
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Song purchase'}`, 'refund', refund.id);
  } else if (payment.purpose === 'promotion') {
    db.prepare("UPDATE sponsors SET status = 'cancelled' WHERE payment_id = ?").run(payment.id);
    const songId = Number(meta.songId);
    const otherActive = db
      .prepare("SELECT id FROM sponsors WHERE song_id = ? AND payment_id != ? AND status = 'active' AND ends_at > ? LIMIT 1")
      .get(songId, payment.id, nowIso());
    if (!otherActive) {
      db.prepare('UPDATE songs SET is_promoted = 0, promoted_until = NULL, prime_time = 0 WHERE id = ?').run(songId);
      broadcast('lobby:update', { songId, event: 'promotion_removed' });
    }
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Song promotion'}`, 'refund', refund.id);
    addLedger(platformLedgerUserId(), 'platform_fee_refund', -fee, `Platform revenue reversed · payment #${payment.id}`, 'refund', refund.id);
  } else if (payment.purpose === 'fan_pass') {
    db.prepare('UPDATE users SET fan_pass_until = NULL WHERE id = ?').run(payment.user_id);
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Fan Pass'}`, 'refund', refund.id);
    addLedger(platformLedgerUserId(), 'platform_fee_refund', -fee, `Platform revenue reversed · payment #${payment.id}`, 'refund', refund.id);
  } else if (payment.purpose === 'sponsor_slot') {
    db.prepare("UPDATE sponsors SET status = 'cancelled' WHERE payment_id = ?").run(payment.id);
    broadcast('lobby:update', { event: 'sponsor_removed' });
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Sponsor slot'}`, 'refund', refund.id);
    addLedger(platformLedgerUserId(), 'platform_fee_refund', -fee, `Platform revenue reversed · payment #${payment.id}`, 'refund', refund.id);
  } else if (payment.purpose === 'room_fee') {
    db.prepare("UPDATE rooms SET status = 'cancelled' WHERE payment_id = ?").run(payment.id);
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'White-label room fee'}`, 'refund', refund.id);
    addLedger(platformLedgerUserId(), 'platform_fee_refund', -fee, `Platform revenue reversed · payment #${payment.id}`, 'refund', refund.id);
  } else if (payment.purpose === 'room_entry') {
    const entry = db.prepare('SELECT * FROM room_entries WHERE payment_id = ?').get(payment.id) as any;
    if (entry && (entry.night_id || entry.status !== 'waiting')) {
      throw new HttpError(409, 'Room entry cannot be refunded after the night starts.');
    }
    db.prepare("UPDATE room_entries SET status = 'refunded' WHERE payment_id = ?").run(payment.id);
    addLedger(payment.user_id, 'refund', amount, `Refund · ${meta.summary || 'Room battle entry'}`, 'refund', refund.id);
  } else {
    addLedger(payment.user_id, 'refund', amount, `Refund · payment #${payment.id}`, 'refund', refund.id);
  }
  // The card processor does not return its fee. The platform absorbs it so the fan gets the full refund.
  const procFee = payment.processor_fee_cents || 0;
  if (procFee > 0) {
    addLedger(platformLedgerUserId(), 'processor_fee', -procFee, `Card fee absorbed on refund · payment #${payment.id}`, 'refund', refund.id);
  }
}

export async function resolveRefund(adminId: number, refundId: number, input: any): Promise<any> {
  const admin = getUserById(adminId);
  if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Admin only.');
  const refund = db.prepare('SELECT * FROM refunds WHERE id = ?').get(refundId) as any;
  if (!refund) throw new HttpError(404, 'Refund request not found.');
  const action = String(input?.action || '');
  if (!['approve', 'deny', 'retry'].includes(action)) throw new HttpError(400, 'Action must be approve, deny, or retry.');
  const note = String(input?.note || '').trim().slice(0, 400);

  if (action === 'retry') {
    if (!['failed', 'processing'].includes(refund.status)) {
      throw new HttpError(409, 'Only a failed or unconfirmed Stripe refund can be retried.');
    }
    const claimRetry = db.prepare("UPDATE refunds SET status = 'processing', last_error = NULL WHERE id = ? AND status IN ('failed', 'processing')").run(refund.id);
    if (!claimRetry.changes) throw new HttpError(409, 'This refund is already being checked.');
    let retryMessage = 'Stripe confirmed the refund.';
    try {
      const retryPayment = getPaymentRow(refund.payment_id);
      if (!retryPayment || retryPayment.provider !== 'stripe') throw new HttpError(409, 'This refund is not a Stripe refund.');
      const result = await confirmStripeRefund(retryPayment, refund.amount_cents, refund.id, Number(refund.stripe_attempt || 0));
      if (result.status === 'succeeded') {
        db.prepare(
          "UPDATE refunds SET status = 'approved', stripe_refund_id = ?, last_error = NULL, resolved_at = COALESCE(resolved_at, ?) WHERE id = ? AND status = 'processing'",
        ).run(result.id, nowIso(), refund.id);
      } else if (['failed', 'canceled'].includes(result.status)) {
        throw new HttpError(502, `Stripe refund failed with status ${result.status}. The request is still in the queue.`);
      } else {
        // Keep the Stripe id so the webhook and the money clock can finish it without another click.
        db.prepare(
          "UPDATE refunds SET stripe_refund_id = ?, last_error = ?, stripe_attempt = COALESCE(stripe_attempt, 0) + 1 WHERE id = ? AND status = 'processing'",
        ).run(result.id, `Stripe has not confirmed this refund yet (status: ${result.status}).`, refund.id);
        retryMessage = 'Stripe has not confirmed this refund yet. It will update automatically when Stripe confirms it.';
      }
    } catch (err) {
      const message = String((err as any)?.message || 'Stripe refund failed.').slice(0, 500);
      db.prepare("UPDATE refunds SET status = 'failed', last_error = ?, stripe_attempt = COALESCE(stripe_attempt, 0) + 1 WHERE id = ? AND status = 'processing'").run(
        message,
        refund.id,
      );
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, `Stripe refund failed: ${message}. The request is still in the queue.`);
    }
    const retried = db.prepare('SELECT * FROM refunds WHERE id = ?').get(refund.id);
    const retryPayment = getPaymentRow(refund.payment_id);
    return {
      refund: serializeRefund(retried),
      payment: retryPayment ? serializePayment(getPaymentRow(retryPayment.id)) : null,
      message: retryMessage,
    };
  }

  if (refund.status !== 'requested') throw new HttpError(409, 'This refund request is already handled.');

  if (action === 'deny') {
    const info = db
      .prepare("UPDATE refunds SET status = 'denied', admin_note = ?, resolved_at = ?, resolved_by = ?, last_error = NULL WHERE id = ? AND status = 'requested'")
      .run(note || 'Refund denied after review.', nowIso(), adminId, refund.id);
    if (!info.changes) throw new HttpError(409, 'This refund request is already handled.');
    const updated = db.prepare('SELECT * FROM refunds WHERE id = ?').get(refund.id);
    notify(refund.user_id, 'refund_update', 'Refund denied', `Your refund request was denied. ${note || 'See the admin note in your wallet.'}`, '/wallet');
    return {
      refund: serializeRefund(updated),
      payment: null,
      message: 'Refund request denied.',
    };
  }

  // Claim the request so a double click or a second admin cannot start a second refund.
  const claim = db.prepare("UPDATE refunds SET status = 'processing', last_error = NULL WHERE id = ? AND status = 'requested'").run(refund.id);
  if (!claim.changes) throw new HttpError(409, 'This refund request is already being handled.');

  let stripeRefundId: string | null = null;
  try {
    const payment = getPaymentRow(refund.payment_id);
    if (!payment || payment.status !== 'paid') throw new HttpError(409, 'This payment can no longer be refunded.');
    if (payment.provider === 'stripe') {
      // Wait for Stripe to confirm. The payment and refund stay unapproved until then.
      const stripeRefund = await confirmStripeRefund(payment, refund.amount_cents, refund.id, Number(refund.stripe_attempt || 0));
      stripeRefundId = stripeRefund.id;
      if (stripeRefund.status !== 'succeeded') {
        if (['failed', 'canceled'].includes(stripeRefund.status)) {
          throw new HttpError(502, `Stripe refund failed with status ${stripeRefund.status}. The request is still in the queue.`);
        }
        throw new HttpError(409, `Stripe has not confirmed this refund yet (status: ${stripeRefund.status}). It will update automatically when Stripe confirms it.`);
      }
    }
    const tx = db.transaction(() => {
      const currentRefund = db.prepare('SELECT * FROM refunds WHERE id = ?').get(refund.id) as any;
      if (!currentRefund || currentRefund.status !== 'processing') throw new HttpError(409, 'This refund request is already handled.');
      const currentPayment = getPaymentRow(refund.payment_id);
      if (!currentPayment || currentPayment.status !== 'paid') throw new HttpError(409, 'This payment can no longer be refunded.');
      reversePurposeForRefund(currentPayment, currentRefund);
      db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ? AND status = 'paid'").run(currentPayment.id);
      db.prepare(
        "UPDATE refunds SET status = 'approved', admin_note = ?, resolved_at = ?, resolved_by = ?, stripe_refund_id = ?, last_error = NULL WHERE id = ? AND status = 'processing'",
      ).run(note || 'Refund approved after Stripe confirmed it.', nowIso(), adminId, stripeRefundId, refund.id);
    });
    tx();
  } catch (err) {
    const message = String((err as any)?.message || 'Stripe refund failed.').slice(0, 500);
    db.prepare(
      "UPDATE refunds SET status = 'requested', last_error = ?, stripe_refund_id = COALESCE(?, stripe_refund_id), stripe_attempt = COALESCE(stripe_attempt, 0) + 1 WHERE id = ? AND status = 'processing'",
    ).run(message, stripeRefundId, refund.id);
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `Stripe refund failed: ${message}. The request is still in the queue.`);
  }

  const updated = db.prepare('SELECT * FROM refunds WHERE id = ?').get(refund.id);
  const payment = getPaymentRow(refund.payment_id);
  notify(
    refund.user_id,
    'refund_update',
    'Refund approved',
    `Your ${formatMoney(refund.amount_cents)} refund was approved. It returns to your card in 5 to 10 business days.`,
    '/wallet',
  );
  return {
    refund: serializeRefund(updated),
    payment: payment ? serializePayment(getPaymentRow(payment.id)) : null,
    message: 'Refund approved.',
  };
}

export function resolvePayout(adminId: number, payoutId: number, input: any): any {
  const admin = getUserById(adminId);
  if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Admin only.');
  const payout = db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId) as any;
  if (!payout) throw new HttpError(404, 'Payout not found.');
  if (!['requested', 'disputed'].includes(payout.status)) throw new HttpError(409, 'This payout is already resolved.');
  const action = String(input?.action || '');
  if (!['paid', 'cancel', 'uphold'].includes(action)) throw new HttpError(400, 'Action must be paid, cancel, or uphold.');
  const note = String(input?.note || '').trim().slice(0, 400);
  const referenceInput = String(input?.reference ?? '').trim().slice(0, 80);
  const live = isLiveMoney();
  const now = nowIso();
  let paidReference = '';
  const tx = db.transaction(() => {
    if (action === 'paid') {
      if (live) {
        // Test-mode requests left in the queue must not be paid from live mode. Cancel the
        // request so the money goes back to the wallet, then the creator can request again.
        if (!(LIVE_PAYOUT_METHODS as readonly string[]).includes(payout.method)) {
          throw new HttpError(
            409,
            'This payout request uses a test payout method. Cancel it to return the money to the wallet. The creator can then request a payout with PayPal or Cash App.',
          );
        }
        // Live payouts are sent by the stage team outside this screen. Marking paid only
        // records that the transfer happened, so a real transfer reference is required.
        if (referenceInput.length < 3) {
          throw new HttpError(400, 'Enter the transfer reference from PayPal or Cash App before you mark this payout paid.');
        }
        paidReference = referenceInput;
      } else {
        paidReference = `TEST-PAYOUT-${String(payout.id).padStart(4, '0')}`;
      }
      const defaultNote = live
        ? `Sent through ${PAYOUT_METHOD_LABELS[payout.method] || payout.method}. Transfer reference recorded.`
        : 'Marked paid in test mode. No real money moved.';
      db.prepare("UPDATE payouts SET status = 'paid', reference = ?, processed_at = ?, processed_by = ?, admin_note = ? WHERE id = ?").run(
        paidReference,
        now,
        adminId,
        note || defaultNote,
        payout.id,
      );
    } else if (action === 'cancel') {
      db.prepare("UPDATE payouts SET status = 'cancelled', processed_at = ?, processed_by = ?, admin_note = ? WHERE id = ?").run(
        now,
        adminId,
        note || 'Payout cancelled. Money returned to wallet.',
        payout.id,
      );
      db.prepare('UPDATE users SET wallet_cents = wallet_cents + ? WHERE id = ?').run(payout.amount_cents, payout.user_id);
      addLedger(payout.user_id, 'payout_refund', payout.amount_cents, 'Payout cancelled. Money returned to wallet.', 'payout', payout.id);
    } else {
      const nextStatus = payout.reference || payout.processed_at ? 'paid' : 'requested';
      db.prepare('UPDATE payouts SET status = ?, admin_note = ? WHERE id = ?').run(nextStatus, note || 'Dispute reviewed. Payout stands.', payout.id);
    }
  });
  tx();
  const updated = db.prepare('SELECT * FROM payouts WHERE id = ?').get(payout.id);
  const message =
    action === 'paid'
      ? live
        ? `Payout marked paid. Transfer reference ${paidReference} recorded.`
        : 'Payout marked paid in test mode. No real money moved.'
      : action === 'cancel'
        ? 'Payout cancelled. Money returned to the creator wallet.'
        : 'Dispute reviewed. Payout stands.';
  notify(payout.user_id, 'payout_update', 'Payout update', message, '/wallet');
  return { payout: serializePayout(updated), message };
}

export function resolveFailedPayment(adminId: number, paymentId: number, input: any): any {
  const admin = getUserById(adminId);
  if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Admin only.');
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as any;
  if (!payment) throw new HttpError(404, 'Payment not found.');
  if (payment.status !== 'failed') throw new HttpError(409, 'This payment is not in the failed list.');
  const action = String(input?.action || '');
  if (!['retry', 'close'].includes(action)) throw new HttpError(400, 'Action must be retry or close.');
  if (action === 'retry' && (isLiveMoney() || payment.provider !== 'test')) {
    throw new HttpError(
      409,
      isLiveMoney()
        ? 'Retry is only for simulated test card payments. In live mode, do not mark a failed payment paid from here. Check the payment in Stripe, then close this row.'
        : 'Retry only works for simulated test card payments. This payment went through Stripe checkout. Check it in Stripe, then close this row.',
    );
  }
  if (action === 'close') {
    db.prepare("UPDATE payments SET status = 'closed', failure_reason = COALESCE(failure_reason, 'Closed after review.') WHERE id = ?").run(payment.id);
    return {
      payment: serializePayment(getPaymentRow(payment.id)),
      message: payment.provider === 'test' ? 'Failed test payment closed. No money moved.' : 'Failed payment closed.',
    };
  }
  const tx = db.transaction(() => {
    const fresh = getPaymentRow(payment.id);
    if (!fresh || fresh.status !== 'failed') throw new HttpError(409, 'This payment is not in the failed list.');
    const code = receiptCode();
    const now = nowIso();
    db.prepare("UPDATE payments SET status = 'paid', receipt_code = ?, paid_at = ?, failure_reason = NULL WHERE id = ?").run(code, now, fresh.id);
    const paid = getPaymentRow(fresh.id);
    const meta = parseJson<Record<string, any>>(fresh.meta, {});
    if (fresh.purpose === 'tip') applyTip(paid, { notifyUser: true });
    else if (fresh.purpose === 'creator_pro') applyPro(paid, { notifyUser: true });
    else if (fresh.purpose === 'featured_slot') applyFeatured(paid, { notifyUser: true });
    else if (fresh.purpose === 'tournament_entry') {
      const t = getTournamentRow(Number(meta.tournamentId));
      if (!t) throw new HttpError(404, 'Tournament not found.');
      const input2 = { songId: meta.songId, openGenre: meta.openGenreChoice ? 'true' : 'false' };
      const check = validateEntryInput(t, fresh.user_id, input2, { forRetry: true });
      if (check.openGenreChoice && !check.song.open_genre) db.prepare('UPDATE songs SET open_genre = 1 WHERE id = ?').run(check.song.id);
      const count = tournamentEntries(t.id).length;
      const entryInfo = db
        .prepare('INSERT INTO tournament_entries (tournament_id, user_id, song_id, seed, paid_cents, created_at) VALUES (?, ?, ?, ?, 0, ?)')
        .run(t.id, fresh.user_id, check.song.id, count + 1, nowIso());
      const meta2 = { ...meta, entryId: Number(entryInfo.lastInsertRowid) };
      db.prepare('UPDATE payments SET meta = ? WHERE id = ?').run(JSON.stringify(meta2), fresh.id);
      notify(fresh.user_id, 'tournament_entered', 'You are in the tournament!', `"${check.song.title}" is entered in ${t.name}. Entry is free. Receipt ${code}.`, `/tournaments/${t.id}`);
      broadcast('tournament:update', { tournamentId: t.id, entries: count + 1 });
      maybeStartTournament(t.id);
    } else {
      throw new HttpError(400, 'This payment type cannot be retried.');
    }
    notify(fresh.user_id, 'payment_receipt', 'Payment retried and paid', `Your ${formatMoney(fresh.amount_cents)} payment went through. Receipt ${code}.`, '/wallet');
  });
  tx();
  return {
    payment: serializePayment(getPaymentRow(payment.id)),
    receiptCode: getPaymentRow(payment.id).receipt_code,
    message: `Payment retried and paid. Receipt ${getPaymentRow(payment.id).receipt_code}.`,
  };
}

// ---------------------------------------------------------------------------
// Admin money queue
// ---------------------------------------------------------------------------
export function getAdminMoneyQueue(): any {
  const stripeDisputes = listStripeDisputes();
  const payouts = (db.prepare("SELECT * FROM payouts WHERE status IN ('requested', 'disputed') ORDER BY CASE status WHEN 'disputed' THEN 0 ELSE 1 END, id DESC LIMIT 100").all() as any[]).map(serializePayout);
  const refunds = (db
    .prepare("SELECT * FROM refunds WHERE status = 'requested' OR (status IN ('processing', 'failed') AND (last_error IS NOT NULL OR status = 'failed')) ORDER BY id DESC LIMIT 100")
    .all() as any[]).map(serializeRefund);
  const failedPayments = (db.prepare("SELECT * FROM payments WHERE status = 'failed' ORDER BY id DESC LIMIT 100").all() as any[]).map(serializePayment);
  const historyPayouts = (db.prepare("SELECT * FROM payouts WHERE status NOT IN ('requested', 'disputed') ORDER BY id DESC LIMIT 15").all() as any[]).map(serializePayout);
  const historyRefunds = (db.prepare("SELECT * FROM refunds WHERE status != 'requested' ORDER BY id DESC LIMIT 15").all() as any[]).map(serializeRefund);
  return {
    payouts,
    refunds,
    failedPayments,
    stripeDisputes,
    counts: {
      payouts: payouts.length,
      disputes: payouts.filter((p) => p.status === 'disputed').length,
      stripeDisputes: stripeDisputes.filter((d) => !d.closedAt).length,
      refunds: refunds.length,
      failed: failedPayments.length,
      total: payouts.length + refunds.length + failedPayments.length + stripeDisputes.filter((d) => !d.closedAt).length,
    },
    history: { payouts: historyPayouts, refunds: historyRefunds },
    platform: {
      feePctTips: TIP_PLATFORM_FEE_PCT,
      feePctTournament: 0,
      mode: paymentsMode(),
      live: isLiveMoney(),
      payoutMethods: payoutMethodOptions(),
      tipsPlatformCutCents: (db.prepare("SELECT COALESCE(SUM(platform_fee_cents), 0) AS s FROM payments WHERE purpose = 'tip' AND status = 'paid'").get() as any).s,
    },
    serverNow: nowIso(),
  };
}

// ---------------------------------------------------------------------------
// Creator Pro analytics
// ---------------------------------------------------------------------------
export function getCreatorAnalytics(userId: number): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to see analytics.');
  if (!isPro(user) && !isStoreActive(user)) {
    throw new HttpError(403, 'Creator analytics are a Creator Pro or Artist Store feature. Upgrade to Creator Pro to see plays, votes, tips, and win rates.');
  }
  const songs = db.prepare("SELECT * FROM songs WHERE creator_id = ? AND status = 'active' ORDER BY created_at DESC").all(userId) as any[];
  const tipBySong = new Map<number, number>();
  const tips = db
    .prepare("SELECT creator_id, amount_cents, platform_fee_cents, meta FROM payments WHERE purpose = 'tip' AND status = 'paid' AND creator_id = ?")
    .all(userId) as any[];
  let tipsCents = 0;
  for (const tip of tips) {
    tipsCents += tip.amount_cents - (tip.platform_fee_cents || 0);
  }
  const prizeRow = db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS s FROM prize_awards WHERE user_id = ?').get(userId) as any;
  const followers = (db.prepare('SELECT COUNT(*) AS c FROM follows WHERE creator_id = ?').get(userId) as any).c;

  // Shares and clicks tracked from every share link for this creator's songs, battles, and profile.
  const links = db
    .prepare(
      `SELECT * FROM share_links WHERE owner_id = ?
       OR (target_type = 'battle' AND target_id IN (
         SELECT id FROM battles WHERE song_a_id IN (SELECT id FROM songs WHERE creator_id = ?)
            OR song_b_id IN (SELECT id FROM songs WHERE creator_id = ?)
       ))`,
    )
    .all(userId, userId, userId) as any[];
  const byChannel: Record<string, { shares: number; clicks: number }> = {};
  for (const l of links) {
    if (!byChannel[l.channel]) byChannel[l.channel] = { shares: 0, clicks: 0 };
    byChannel[l.channel].shares += l.shares || 0;
    byChannel[l.channel].clicks += l.clicks || 0;
  }
  const totalShares = links.reduce((sum, l) => sum + (l.shares || 0), 0);
  const totalClicks = links.reduce((sum, l) => sum + (l.clicks || 0), 0);
  const battleIdsBySong = new Map<number, Set<number>>();
  for (const s of songs) {
    const ids = (db.prepare('SELECT id FROM battles WHERE song_a_id = ? OR song_b_id = ?').all(s.id, s.id) as any[]).map((r) => r.id);
    battleIdsBySong.set(s.id, new Set(ids));
  }
  const sharesForSong = (songId: number) => {
    const battleIds = battleIdsBySong.get(songId) || new Set<number>();
    const mine = links.filter((l) => (l.target_type === 'song' && l.target_id === songId) || (l.target_type === 'battle' && battleIds.has(l.target_id)));
    return { shares: mine.reduce((sum, l) => sum + (l.shares || 0), 0), clicks: mine.reduce((sum, l) => sum + (l.clicks || 0), 0) };
  };

  const sales = db.prepare('SELECT * FROM store_purchases WHERE creator_id = ?').all(userId) as any[];
  const salesBySong = new Map<number, number>();
  for (const sale of sales) salesBySong.set(sale.song_id, (salesBySong.get(sale.song_id) || 0) + (sale.artist_net_cents || 0));
  const storeSalesCents = sales.reduce((sum, s) => sum + (s.artist_net_cents || 0), 0);

  const totals = {
    songs: songs.length,
    plays: songs.reduce((sum, s) => sum + (s.plays || 0), 0),
    votes: songs.reduce((sum, s) => sum + (s.votes_total || 0), 0),
    wins: songs.reduce((sum, s) => sum + (s.wins || 0), 0),
    losses: songs.reduce((sum, s) => sum + (s.losses || 0), 0),
    followers,
    tipsCents,
    prizesCents: prizeRow.s,
    earningsCents: user.total_earnings_cents || 0,
    storeSalesCents,
    storeSalesCount: sales.length,
    shares: totalShares,
    clicks: totalClicks,
    platformCutOnSalesCents: 0,
  };
  const winRate = totals.wins + totals.losses > 0 ? Math.round((totals.wins / (totals.wins + totals.losses)) * 100) : 0;
  const tournaments = db
    .prepare(
      `SELECT t.id, t.name, t.status, t.starts_at, te.song_id FROM tournament_entries te JOIN tournaments t ON t.id = te.tournament_id
       WHERE te.user_id = ? ORDER BY t.id DESC LIMIT 10`,
    )
    .all(userId) as any[];
  return {
    totals: { ...totals, winRate, tournamentsEntered: tournaments.length },
    songs: songs.map((s) => {
      const share = sharesForSong(s.id);
      return {
        id: s.id,
        title: s.title,
        genre: s.genre,
        category: s.category,
        plays: s.plays || 0,
        votes: s.votes_total || 0,
        wins: s.wins || 0,
        losses: s.losses || 0,
        winRate: (s.wins || 0) + (s.losses || 0) > 0 ? Math.round(((s.wins || 0) / ((s.wins || 0) + (s.losses || 0))) * 100) : 0,
        tipsCents: tipBySong.get(s.id) || 0,
        salesCents: salesBySong.get(s.id) || 0,
        shares: share.shares,
        clicks: share.clicks,
      };
    }),
    shares: { totalShares, totalClicks, byChannel, trackedLinks: links.length },
    store: { salesCount: sales.length, salesCents: storeSalesCents, platformCutCents: 0 },
    tournaments: tournaments.map((t) => ({ id: t.id, name: t.name, status: t.status, startsAt: t.starts_at, songId: t.song_id })),
    serverNow: nowIso(),
  };
}

// ---------------------------------------------------------------------------
// Stripe Checkout replay registry and monthly subscription renewals.
// ---------------------------------------------------------------------------
registerPurpose('tip', (userId, input) => sendTip(userId, Number(input.battleId), input));
registerPurpose('creator_pro', (userId, input) => subscribeCreatorPro(userId, input));
registerPurpose('featured_slot', (userId, input) => bookFeaturedSlot(userId, input));
registerPurpose('promotion', (userId, input) => promoteTarget(userId, input));
registerPurpose('artist_store', (userId, input) => subscribeArtistStore(userId, input));
registerPurpose('song_sale', (userId, input) => buyStoreSong(userId, Number(input.songId), input));
registerPurpose('tournament_entry', (userId, input) => enterTournament(userId, Number(input.tournamentId), input));

const SUB_SUMMARY: Record<string, string> = {
  creator_pro: 'Creator Pro monthly plan',
  artist_store: 'Artist Store add-on monthly plan',
  fan_pass: 'Fan Pass monthly plan',
};

// Stripe charges the monthly plan again. Extend access by 30 days and record the payment.
function renewSubscriptionAccess(purpose: string, userId: number, amountCents: number, ref: string): void {
  const user = getUserById(userId);
  if (!user) return;
  // A Stripe renewal is counted once per invoice, even if Stripe sends more than one event.
  const prior = db
    .prepare("SELECT meta FROM payments WHERE user_id = ? AND purpose = ? AND provider = 'stripe'")
    .all(user.id, purpose) as Array<{ meta: string }>;
  if (prior.some((row) => parseJson<Record<string, any>>(row.meta, {}).stripeRef === ref)) {
    console.log(`Stripe renewal already counted: ${purpose} ${ref}`);
    return;
  }
  const now = nowIso();
  const procFee = processorFeeFor(amountCents);
  const platformFee = Math.max(0, amountCents - procFee);
  const summary = `${SUB_SUMMARY[purpose] || 'Monthly plan'} · renewal`;
  const code = receiptCode();
  if (purpose === 'creator_pro') {
    const base = user.plan_renews_at && user.plan_renews_at > now ? new Date(user.plan_renews_at) : new Date();
    db.prepare("UPDATE users SET plan = 'pro', plan_renews_at = ? WHERE id = ?").run(addDaysIso(PRICING.proDays, base), user.id);
  } else if (purpose === 'artist_store') {
    const base = user.store_until && user.store_until > now ? new Date(user.store_until) : new Date();
    db.prepare('UPDATE users SET store_until = ? WHERE id = ?').run(addDaysIso(PRICING.store.days, base), user.id);
  } else if (purpose === 'fan_pass') {
    const base = user.fan_pass_until && user.fan_pass_until > now ? new Date(user.fan_pass_until) : new Date();
    db.prepare('UPDATE users SET fan_pass_until = ? WHERE id = ?').run(addDaysIso(PRICING.fanPassDays, base), user.id);
  }
  const info = db
    .prepare(
      `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, processor_fee_cents, creator_id, status, provider, meta, receipt_code, created_at, paid_at)
       VALUES (?, ?, ?, ?, ?, NULL, 'paid', 'stripe', ?, ?, ?, ?)`,
    )
    .run(user.id, purpose, amountCents, platformFee, procFee, JSON.stringify({ summary, renewal: true, stripeRef: ref }), code, now, now);
  const renewalPaymentId = Number(info.lastInsertRowid);
  addLedger(user.id, 'plan_renewal', -amountCents, summary, 'payment', renewalPaymentId);
  addLedger(platformLedgerUserId(), 'platform_fee', platformFee, `Plan renewal payment #${renewalPaymentId} (after card fee)`, 'payment', renewalPaymentId);
  notify(user.id, 'payment_receipt', 'Payment complete', `Your ${summary} was paid. Receipt ${code}.`, '/wallet');
  broadcast('money:update', { event: 'renewal', purpose }, userRoom(user.id));
}

// The Stripe subscription ended (cancelled or not renewed). Turn off the plan.
function cancelSubscriptionAccess(purpose: string, userId: number): void {
  const user = getUserById(userId);
  if (!user) return;
  if (purpose === 'creator_pro') {
    db.prepare("UPDATE users SET plan = 'free', plan_renews_at = NULL, stripe_sub_pro = NULL WHERE id = ?").run(userId);
  } else if (purpose === 'artist_store') {
    db.prepare('UPDATE users SET store_until = NULL, store_active = 0 WHERE id = ?').run(userId);
    db.prepare('UPDATE songs SET store_active = 0 WHERE creator_id = ?').run(userId);
    db.prepare('UPDATE users SET stripe_sub_store = NULL WHERE id = ?').run(userId);
  } else if (purpose === 'fan_pass') {
    db.prepare('UPDATE users SET fan_pass_until = NULL, stripe_sub_fan = NULL WHERE id = ?').run(userId);
  }
  const label = SUB_SUMMARY[purpose] || 'Monthly plan';
  notify(userId, 'plan_ended', 'Subscription ended', `Your ${label} ended. You can subscribe again any time from the site.`, '/wallet');
}

for (const purpose of ['creator_pro', 'artist_store', 'fan_pass']) {
  registerSubscriptionHandlers(
    purpose,
    (userId, amountCents, ref) => renewSubscriptionAccess(purpose, userId, amountCents, ref),
    (userId) => cancelSubscriptionAccess(purpose, userId),
  );
}

// Free tournament entry: refund every paid tournament entry payment once. The entry stays in
// the bracket as a free entry. This runs on startup and is safe to run again.
export function refundPaidTournamentEntriesNow(): number {
  const rows = db
    .prepare("SELECT * FROM payments WHERE purpose = 'tournament_entry' AND status = 'paid' AND amount_cents > 0 ORDER BY id ASC")
    .all() as any[];
  let refunded = 0;
  for (const row of rows) {
    try {
      const done = db.transaction(() => {
        const payment = getPaymentRow(row.id);
        if (!payment || payment.status !== 'paid' || payment.purpose !== 'tournament_entry') return false;
        const refundCents = payment.amount_cents || 0;
        if (refundCents <= 0) return false;
        const existing = db
          .prepare("SELECT id FROM refunds WHERE payment_id = ? AND status IN ('approved', 'processing') LIMIT 1")
          .get(payment.id) as any;
        if (existing) return false;
        const meta = parseJson<Record<string, any>>(payment.meta, {});
        const now = nowIso();
        const reason = 'Tournament entry is now free.';
        const info = db
          .prepare(
            "INSERT INTO refunds (payment_id, user_id, amount_cents, reason, status, admin_note, created_at, resolved_at, resolved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
          )
          .run(payment.id, payment.user_id, refundCents, reason, autoRefundInitialStatus(payment), 'Automatic refund: tournament entry is now free.', now, now);
        const refundId = Number(info.lastInsertRowid);
        db.prepare("UPDATE payments SET status = 'refunded' WHERE id = ?").run(payment.id);
        addLedger(payment.user_id, 'refund', refundCents, `Refund · ${meta.summary || 'Tournament entry'} (tournament entry is now free)`, 'refund', refundId);
        const procFee = payment.processor_fee_cents || 0;
        if (procFee > 0) {
          addLedger(platformLedgerUserId(), 'processor_fee', -procFee, `Card fee absorbed on refund · payment #${payment.id}`, 'refund', refundId);
        }
        if (meta.tournamentId) {
          db.prepare('UPDATE tournament_entries SET paid_cents = 0 WHERE tournament_id = ? AND user_id = ?').run(
            Number(meta.tournamentId),
            payment.user_id,
          );
        }
        notify(
          payment.user_id,
          'refund_update',
          'Tournament entry refunded',
          `Tournament entry is now free, so your ${formatMoney(refundCents)} entry fee is refunded in full. Your entry stays in the bracket. Receipt ${payment.receipt_code || payment.id}.`,
          meta.tournamentId ? `/tournaments/${meta.tournamentId}` : '/wallet',
        );
        if (payment.provider === 'stripe') startStripeAutoRefund(payment, refundCents, refundId);
        return true;
      })();
      if (done) refunded += 1;
    } catch (err) {
      console.error(`Tournament entry refund failed for payment #${row.id}:`, (err as Error)?.message || err);
    }
  }
  return refunded;
}

try {
  refundPaidTournamentEntriesNow();
} catch (err) {
  console.error('Tournament entry refund startup check failed:', (err as Error)?.message || err);
}
