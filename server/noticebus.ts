// Stage 5: a tiny hook so engine.notify() can also send phone notices without a circular import.
type NoticeDeliverHook = (userId: number, notice: { kind: string; title: string; body: string; link: string }) => void;

let deliverHook: NoticeDeliverHook | null = null;

export function setNoticeDeliverHook(fn: NoticeDeliverHook | null): void {
  deliverHook = fn;
}

export function runNoticeDeliverHook(userId: number, notice: { kind: string; title: string; body: string; link: string }): void {
  if (!deliverHook) return;
  try {
    deliverHook(userId, notice);
  } catch (err) {
    console.error('Notice delivery failed:', err);
  }
}
