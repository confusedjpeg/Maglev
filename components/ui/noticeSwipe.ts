/**
 * Returns true when a notice toast pan gesture crossed the distance or velocity threshold
 * to dismiss it left, right, or down.
 */
export function shouldDismissNoticeSwipe(tx: number, ty: number, vx: number, vy: number): boolean {
  'worklet';
  return Math.abs(tx) > 56 || ty > 32 || Math.abs(vx) > 500 || vy > 400;
}
