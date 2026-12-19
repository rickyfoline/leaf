import { swipeChoice } from '@/lib/swipe';

describe('swipeChoice', () => {
  it('decides by distance', () => {
    expect(swipeChoice(150, 0, 300)).toBe('read');
    expect(swipeChoice(-150, 0, 300)).toBe('skip');
    expect(swipeChoice(60, 0, 300)).toBeNull();
  });
  it('decides by a flick in the direction of the drag', () => {
    expect(swipeChoice(40, 900, 300)).toBe('read');
    expect(swipeChoice(-40, -900, 300)).toBe('skip');
    expect(swipeChoice(40, -900, 300)).toBeNull();
    expect(swipeChoice(5, 900, 300)).toBeNull();
  });
});
