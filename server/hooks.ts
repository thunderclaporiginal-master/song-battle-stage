type BattleFinalizedHook = (battleId: number) => void;

const battleFinalizedHooks: BattleFinalizedHook[] = [];

export function setBattleFinalizedHook(fn: BattleFinalizedHook): void {
  battleFinalizedHooks.length = 0;
  battleFinalizedHooks.push(fn);
}

export function addBattleFinalizedHook(fn: BattleFinalizedHook): void {
  if (!battleFinalizedHooks.includes(fn)) battleFinalizedHooks.push(fn);
}

export function runBattleFinalizedHook(battleId: number): void {
  for (const hook of battleFinalizedHooks) {
    try {
      hook(battleId);
    } catch (err) {
      console.error('Battle finalized hook failed:', err);
    }
  }
}

type StripeRefundHook = (refund: { id: string; status: string; metadata?: Record<string, string> }) => void;

const stripeRefundHooks: StripeRefundHook[] = [];

export function setStripeRefundHook(fn: StripeRefundHook): void {
  stripeRefundHooks.length = 0;
  stripeRefundHooks.push(fn);
}

export function runStripeRefundHook(refund: { id: string; status: string; metadata?: Record<string, string> }): void {
  for (const hook of stripeRefundHooks) {
    try {
      hook(refund);
    } catch (err) {
      console.error('Stripe refund hook failed:', err);
    }
  }
}
