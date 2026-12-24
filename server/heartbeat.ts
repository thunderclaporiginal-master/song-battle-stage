// Last time the stage clock loop ran. Lets /api/health show if the timers stop.
let lastTick = 0;

export function markStageTick(): void {
  lastTick = Date.now();
}

export function stageTickAgeSeconds(): number | null {
  return lastTick ? Math.floor((Date.now() - lastTick) / 1000) : null;
}
