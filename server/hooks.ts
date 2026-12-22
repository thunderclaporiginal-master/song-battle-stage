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
