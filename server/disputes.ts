import { db, nowIso } from './db.ts';
import { getUserById, notify } from './engine.ts';

// Stripe chargebacks and disputes:
// - Record every dispute once, keyed by the Stripe dispute id.
// - Alert every admin in the app and show the dispute in the admin money queue.
// - Hold unpaid creator earnings tied to the disputed payment.
// - Flag when some or all of those earnings were already paid out of the wallet.

const OPEN_STATUSES = new Set(['needs_response', 'under_review', 'warning_needs_response', 'warning_under_review']);
const CLOSED_STATUSES = new Set(['won', 'lost', 'warning_closed']);

function money(cents: number): string {
  return `$${(Number(cents || 0) / 100).toFixed(2)}`;
}

function addLedger(userId: number, kind: string, amountCents: number, description: string, refType: string | null, refId: number | null): void {
  db.prepare(
    'INSERT INTO ledger (user_id, kind, amount_cents, description, ref_type, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(userId, kind, amountCents, description, refType, refId, nowIso());
}

function alertAdmins(title: string, body: string): void {
  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all() as Array<{ id: number }>;
  for (const admin of admins) notify(admin.id, 'stripe_dispute', title, body, '/admin');
}

function tiedEarnings(payment: any): { userId: number; cents: number; label: string } | null {
  if (!payment) return null;
  if (payment.purpose === 'tip' && payment.creator_id) {
    const net = Math.max(0, (payment.amount_cents || 0) - (payment.platform_fee_cents || 0) - (payment.processor_fee_cents || 0));
    if (net > 0) return { userId: Number(payment.creator_id), cents: net, label: 'Tip earnings' };
    return null;
  }
  if (payment.purpose === 'song_sale') {
    const purchase = db.prepare('SELECT * FROM store_purchases WHERE payment_id = ?').get(payment.id) as any;
    if (purchase && purchase.artist_net_cents > 0) {
      return { userId: Number(purchase.creator_id), cents: Number(purchase.artist_net_cents), label: 'Song sale earnings' };
    }
    return null;
  }
  if (payment.purpose === 'room_entry') {
    const entry = db.prepare('SELECT * FROM room_entries WHERE payment_id = ?').get(payment.id) as any;
    if (!entry || !entry.night_id) return null;
    const night = db.prepare('SELECT status FROM room_nights WHERE id = ?').get(entry.night_id) as any;
    if (!night || night.status !== 'finished') return null;
    const room = db.prepare('SELECT owner_id FROM rooms WHERE id = ?').get(entry.room_id) as any;
    if (!room) return null;
    const net = Math.max(0, (entry.paid_cents || 0) - (payment.processor_fee_cents || 0));
    if (net > 0) return { userId: Number(room.owner_id), cents: net, label: 'Room host earnings' };
  }
  return null;
}

function ensurePaymentDisputed(payment: any): void {
  if (!payment) return;
  db.prepare("UPDATE payments SET status = 'disputed' WHERE id = ? AND status = 'paid'").run(payment.id);
}

function ensureDisputeHold(dispute: any, payment: any): void {
  const existing = db.prepare('SELECT id FROM dispute_holds WHERE dispute_id = ? LIMIT 1').get(dispute.id) as any;
  if (existing) return;
  const tied = tiedEarnings(payment);
  const now = nowIso();
  if (!tied) {
    db.prepare(
      'INSERT INTO dispute_holds (dispute_id, payment_id, user_id, amount_cents, status, shortfall_cents, created_at, updated_at) VALUES (?, ?, NULL, 0, ?, 0, ?, ?)',
    ).run(dispute.id, payment?.id ?? null, 'held', now, now);
    db.prepare('UPDATE stripe_disputes SET tied_earnings_cents = 0, held_cents = 0, shortfall_cents = 0, already_paid_out = 0 WHERE id = ?').run(dispute.id);
    return;
  }
  const user = getUserById(tied.userId);
  const wallet = Math.max(0, user?.wallet_cents || 0);
  const otherHolds = (db
    .prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM dispute_holds WHERE user_id = ? AND status = 'held'")
    .get(tied.userId) as any).s || 0;
  const freeForHold = Math.max(0, wallet - otherHolds);
  const held = Math.min(tied.cents, freeForHold);
  const shortfall = Math.max(0, tied.cents - held);
  const alreadyPaidOut = shortfall > 0 ? 1 : 0;
  db.prepare(
    "INSERT INTO dispute_holds (dispute_id, payment_id, user_id, amount_cents, status, shortfall_cents, created_at, updated_at) VALUES (?, ?, ?, ?, 'held', ?, ?, ?)",
  ).run(dispute.id, payment.id, tied.userId, held, shortfall, now, now);
  db.prepare(
    'UPDATE stripe_disputes SET tied_earnings_cents = ?, held_cents = ?, shortfall_cents = ?, already_paid_out = ?, earnings_user_id = ? WHERE id = ?',
  ).run(tied.cents, held, shortfall, alreadyPaidOut, tied.userId, dispute.id);
}

function closeDispute(dispute: any, payment: any, status: string): void {
  const now = nowIso();
  const outcome = status === 'lost' ? 'lost' : status === 'won' ? 'won' : 'closed';
  const holds = db.prepare("SELECT * FROM dispute_holds WHERE dispute_id = ? AND status = 'held'").all(dispute.id) as any[];
  if (status === 'lost') {
    for (const hold of holds) {
      if (hold.amount_cents > 0 && hold.user_id) {
        db.prepare('UPDATE users SET wallet_cents = wallet_cents - ? WHERE id = ?').run(hold.amount_cents, hold.user_id);
        addLedger(
          hold.user_id,
          'chargeback_clawback',
          -hold.amount_cents,
          `Chargeback lost · dispute ${dispute.stripe_dispute_id} · payment #${dispute.payment_id}`,
          'dispute',
          dispute.id,
        );
      }
      db.prepare("UPDATE dispute_holds SET status = 'applied', updated_at = ? WHERE id = ?").run(now, hold.id);
    }
    if (payment) db.prepare("UPDATE payments SET status = 'chargeback' WHERE id = ? AND status IN ('paid', 'disputed')").run(payment.id);
    db.prepare("UPDATE stripe_disputes SET status = 'lost', outcome = 'lost', closed_at = COALESCE(closed_at, ?), updated_at = ? WHERE id = ?").run(now, now, dispute.id);
    const shortfall = Number(dispute.shortfall_cents || 0);
    const held = Number(dispute.held_cents || 0);
    alertAdmins(
      `Chargeback lost for ${money(dispute.amount_cents)}`,
      `Stripe dispute ${dispute.stripe_dispute_id} closed as lost for payment #${dispute.payment_id}. ${money(held)} was taken back from unpaid wallet earnings.${shortfall > 0 ? ` ${money(shortfall)} was already paid out or missing from the wallet and needs follow-up.` : ''}`,
    );
  } else {
    for (const hold of holds) {
      db.prepare("UPDATE dispute_holds SET status = 'released', updated_at = ? WHERE id = ?").run(now, hold.id);
    }
    if (payment) db.prepare("UPDATE payments SET status = 'paid' WHERE id = ? AND status = 'disputed'").run(payment.id);
    db.prepare('UPDATE stripe_disputes SET status = ?, outcome = ?, closed_at = COALESCE(closed_at, ?), updated_at = ? WHERE id = ?').run(
      status,
      outcome,
      now,
      now,
      dispute.id,
    );
    alertAdmins(
      `Stripe dispute closed: ${status === 'won' ? 'won' : 'closed'}`,
      `Stripe dispute ${dispute.stripe_dispute_id} for payment #${dispute.payment_id} is closed (${status}). Any hold on unpaid earnings is released.`,
    );
  }
}

export async function handleStripeDisputeEvent(event: { type: string; data: { object: any } }, stripe: any): Promise<void> {
  const d = event.data?.object || {};
  const stripeId = String(d.id || '');
  if (!stripeId) return;
  const status = String(d.status || (event.type === 'charge.dispute.created' ? 'needs_response' : 'under_review'));
  const existing = db.prepare('SELECT * FROM stripe_disputes WHERE stripe_dispute_id = ?').get(stripeId) as any;

  let chargeObj: any = d.charge && typeof d.charge === 'object' ? d.charge : null;
  const chargeId = typeof d.charge === 'string' ? d.charge : chargeObj?.id || null;
  let pi = typeof d.payment_intent === 'string' ? d.payment_intent : d.payment_intent?.id || null;
  if ((!pi || !chargeObj?.metadata?.paymentId) && chargeId && stripe?.charges?.retrieve) {
    try {
      chargeObj = await stripe.charges.retrieve(chargeId);
    } catch {
      // The dispute still lands in the admin queue even if Stripe does not return the charge.
    }
  }
  if (!pi && chargeObj) {
    pi = typeof chargeObj.payment_intent === 'string' ? chargeObj.payment_intent : chargeObj.payment_intent?.id || null;
  }
  const paymentIdFromMeta = Number(chargeObj?.metadata?.paymentId || 0);
  let payment: any = null;
  if (existing?.payment_id) payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(existing.payment_id) as any;
  if (!payment && pi) payment = db.prepare('SELECT * FROM payments WHERE provider_ref = ? ORDER BY id DESC LIMIT 1').get(pi) as any;
  if (!payment && paymentIdFromMeta) payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentIdFromMeta) as any;

  const now = nowIso();
  const evidenceDue = d.evidence_details?.due_by ? new Date(Number(d.evidence_details.due_by) * 1000).toISOString() : null;
  const isWarning = status.startsWith('warning_') ? 1 : 0;
  let disputeId: number;

  if (!existing) {
    const info = db
      .prepare(
        `INSERT INTO stripe_disputes
          (stripe_dispute_id, payment_id, charge_id, payment_intent_id, amount_cents, currency, reason, status, evidence_due_by, is_warning, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        stripeId,
        payment?.id ?? null,
        chargeId,
        pi,
        Math.max(0, Number(d.amount || 0)),
        String(d.currency || 'usd'),
        String(d.reason || ''),
        status,
        evidenceDue,
        isWarning,
        now,
        now,
      );
    disputeId = Number(info.lastInsertRowid);
  } else {
    disputeId = existing.id;
    db.prepare(
      'UPDATE stripe_disputes SET payment_id = COALESCE(?, payment_id), charge_id = COALESCE(?, charge_id), payment_intent_id = COALESCE(?, payment_intent_id), amount_cents = ?, currency = ?, reason = ?, status = ?, evidence_due_by = COALESCE(?, evidence_due_by), is_warning = ?, updated_at = ? WHERE id = ?',
    ).run(
      payment?.id ?? null,
      chargeId,
      pi,
      Math.max(0, Number(d.amount || existing.amount_cents || 0)),
      String(d.currency || existing.currency || 'usd'),
      String(d.reason || existing.reason || ''),
      status,
      evidenceDue,
      isWarning,
      now,
      disputeId,
    );
  }

  let dispute = db.prepare('SELECT * FROM stripe_disputes WHERE id = ?').get(disputeId) as any;
  if (!payment && dispute.payment_id) payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(dispute.payment_id) as any;

  if (OPEN_STATUSES.has(status)) {
    ensurePaymentDisputed(payment);
    ensureDisputeHold(dispute, payment);
    dispute = db.prepare('SELECT * FROM stripe_disputes WHERE id = ?').get(disputeId) as any;
  }

  if (!existing) {
    const earningsUser = dispute.earnings_user_id ? getUserById(dispute.earnings_user_id) : null;
    const heldText = dispute.held_cents > 0 ? `Held ${money(dispute.held_cents)} of unpaid ${earningsUser?.name || 'creator'} earnings tied to this payment.` : '';
    const flagText = dispute.already_paid_out
      ? `FLAG: ${money(dispute.shortfall_cents)} of tied earnings was already paid out or is no longer in the wallet.`
      : '';
    alertAdmins(
      `Stripe ${isWarning ? 'inquiry' : 'dispute'} opened for ${money(dispute.amount_cents)}`,
      `Payment #${dispute.payment_id ?? 'unknown'} (${payment?.purpose || 'payment'}) has a Stripe ${isWarning ? 'inquiry' : 'chargeback'} (${dispute.reason || status}). Respond in Stripe${dispute.evidence_due_by ? ` before ${dispute.evidence_due_by}` : ''}. ${heldText} ${flagText}`.trim(),
    );
  }

  const isClosedEvent = CLOSED_STATUSES.has(status) || event.type === 'charge.dispute.closed' || event.type === 'charge.dispute.funds_reinstated';
  if (isClosedEvent) {
    const effectiveStatus = event.type === 'charge.dispute.funds_reinstated' && OPEN_STATUSES.has(status) ? 'won' : status;
    const wasClosed = !!existing && CLOSED_STATUSES.has(String(existing.status));
    if (!wasClosed) {
      closeDispute(dispute, payment, effectiveStatus);
    }
  }
}

export function activeDisputeHoldCents(userId: number): number {
  const row = db
    .prepare("SELECT COALESCE(SUM(amount_cents), 0) AS s FROM dispute_holds WHERE user_id = ? AND status = 'held'")
    .get(userId) as any;
  return Number(row?.s || 0);
}

export function listStripeDisputes(): any[] {
  const rows = db.prepare('SELECT * FROM stripe_disputes ORDER BY CASE WHEN closed_at IS NULL THEN 0 ELSE 1 END, id DESC LIMIT 100').all() as any[];
  return rows.map((d) => {
    const user = d.earnings_user_id ? getUserById(d.earnings_user_id) : null;
    const payment = d.payment_id ? (db.prepare('SELECT * FROM payments WHERE id = ?').get(d.payment_id) as any) : null;
    return {
      id: d.id,
      stripeDisputeId: d.stripe_dispute_id,
      paymentId: d.payment_id || null,
      paymentPurpose: payment?.purpose || '',
      paymentStatus: payment?.status || '',
      paymentSummary: payment?.meta ? (() => { try { return JSON.parse(payment.meta)?.summary || ''; } catch { return ''; } })() : '',
      userName: user?.name || '',
      userHandle: user?.handle || '',
      earningsUserId: d.earnings_user_id || null,
      amountCents: d.amount_cents,
      currency: d.currency,
      reason: d.reason || '',
      status: d.status,
      isWarning: !!d.is_warning,
      evidenceDueBy: d.evidence_due_by || null,
      tiedEarningsCents: d.tied_earnings_cents || 0,
      heldCents: d.held_cents || 0,
      shortfallCents: d.shortfall_cents || 0,
      alreadyPaidOut: !!d.already_paid_out,
      outcome: d.outcome || null,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
      closedAt: d.closed_at || null,
    };
  });
}
