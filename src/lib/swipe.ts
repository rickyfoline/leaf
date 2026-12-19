export type Choice = 'read' | 'skip' | 'favorite';

/** What a released card means: far enough or fast enough sideways decides, anything else springs back (null). */
export function swipeChoice(dx: number, vx: number, cardWidth: number): Choice | null {
  'worklet';
  const far = Math.abs(dx) > cardWidth * 0.35;
  // A flick counts only when it goes the same way as the drag.
  const flick = Math.abs(vx) > 700 && Math.abs(dx) > 24 && dx * vx > 0;
  if (!far && !flick) return null;
  return dx > 0 ? 'read' : 'skip';
}
