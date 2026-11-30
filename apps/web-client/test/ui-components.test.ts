import { describe, expect, it } from 'vitest';
import {
  computePopoverLayout,
  findEdgeEnabledIndex,
  findNextEnabledIndex,
  hasOpenUiOverlay,
  registerUiOverlay,
} from '../src/ui/useUiViewport.js';

describe('avionics UI popover positioning & navigation', () => {
  it('opens below the trigger when sufficient space exists', () => {
    const layout = computePopoverLayout(
      { top: 120, bottom: 158, left: 24, right: 320, width: 296, height: 38 },
      { width: 1280, height: 800 },
      { estimatedHeight: 240 },
    );
    expect(layout.placement).toBe('bottom');
    expect(layout.top).toBe(163);
    expect(layout.left).toBe(24);
    expect(layout.minWidth).toBe(296);
    expect(layout.maxHeight).toBe(280);
  });

  it('automatically flips above the trigger near the bottom edge of the viewport', () => {
    const layout = computePopoverLayout(
      { top: 720, bottom: 758, left: 24, right: 320, width: 296, height: 38 },
      { width: 1280, height: 800 },
      { estimatedHeight: 220 },
    );
    expect(layout.placement).toBe('top');
    expect(layout.bottom).toBe(85);
    expect(layout.top).toBeUndefined();
    expect(layout.maxHeight).toBe(280);
  });

  it('respects explicit top placement for footer controls like replay speed', () => {
    const layout = computePopoverLayout(
      { top: 750, bottom: 778, left: 900, right: 970, width: 70, height: 28 },
      { width: 1000, height: 800 },
      { preferredPlacement: 'top', minWidth: 84, estimatedHeight: 120 },
    );
    expect(layout.placement).toBe('top');
    expect(layout.minWidth).toBe(84);
    expect(layout.left).toBe(900);
  });

  it('clamps popover horizontally within the viewport margin', () => {
    const layout = computePopoverLayout(
      { top: 200, bottom: 236, left: 320, right: 370, width: 50, height: 36 },
      { width: 375, height: 812 },
      { minWidth: 160 },
    );
    expect(layout.left).toBe(375 - 8 - 160);
    expect(layout.left + layout.minWidth).toBeLessThanOrEqual(375 - 8);
  });

  it('skips disabled options when navigating forward, backward, and to edges', () => {
    const items = [
      { disabled: true },
      { disabled: false },
      { disabled: true },
      { disabled: false },
      { disabled: true },
    ];
    expect(findEdgeEnabledIndex(items, 'first')).toBe(1);
    expect(findEdgeEnabledIndex(items, 'last')).toBe(3);
    expect(findNextEnabledIndex(items, 1, 1)).toBe(3);
    expect(findNextEnabledIndex(items, 3, 1)).toBe(1);
    expect(findNextEnabledIndex(items, 1, -1)).toBe(3);
    expect(findNextEnabledIndex([{ disabled: true }], 0, 1)).toBe(-1);
  });

  it('tracks active UI overlay tokens cleanly for global Escape coordination', () => {
    const tokenA = Symbol('a');
    const tokenB = Symbol('b');
    expect(hasOpenUiOverlay()).toBe(false);

    registerUiOverlay(tokenA, true);
    expect(hasOpenUiOverlay()).toBe(true);

    registerUiOverlay(tokenB, true);
    registerUiOverlay(tokenA, false);
    expect(hasOpenUiOverlay()).toBe(true);

    registerUiOverlay(tokenB, false);
    expect(hasOpenUiOverlay()).toBe(false);
  });
});
