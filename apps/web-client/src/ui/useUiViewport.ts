import { onBeforeUnmount, onMounted, ref } from 'vue';
import type { PopoverLayout, PopoverRect } from './types.js';

const MOBILE_MEDIA_QUERY = '(max-width: 860px), (pointer: coarse)';
const openOverlays = new Set<symbol>();

export function registerUiOverlay(token: symbol, open: boolean): void {
  if (open) openOverlays.add(token);
  else openOverlays.delete(token);
}

export function hasOpenUiOverlay(): boolean {
  return openOverlays.size > 0;
}

export function isInteractiveUiTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLTextAreaElement ||
    (target as HTMLElement).isContentEditable
  ) {
    return true;
  }
  return target.closest('[role="combobox"], [role="listbox"], [role="slider"], .ui-sheet, .ui-select-popover') !== null;
}

export function useUiViewport() {
  const isMobile = ref(false);
  let mediaQuery: MediaQueryList | undefined;

  const update = () => {
    if (typeof window === 'undefined') return;
    isMobile.value = mediaQuery ? mediaQuery.matches : window.innerWidth <= 860;
  };

  onMounted(() => {
    if (typeof window === 'undefined') return;
    if (typeof window.matchMedia === 'function') {
      mediaQuery = window.matchMedia(MOBILE_MEDIA_QUERY);
      update();
      mediaQuery.addEventListener('change', update);
    } else {
      update();
      window.addEventListener('resize', update);
    }
  });

  onBeforeUnmount(() => {
    if (mediaQuery) {
      mediaQuery.removeEventListener('change', update);
    } else if (typeof window !== 'undefined') {
      window.removeEventListener('resize', update);
    }
  });

  return { isMobile };
}

export function computePopoverLayout(
  trigger: PopoverRect,
  viewport: { width: number; height: number },
  opts: {
    preferredPlacement?: 'auto' | 'top' | 'bottom';
    estimatedHeight?: number;
    minWidth?: number;
    maxHeight?: number;
    gap?: number;
    margin?: number;
  } = {},
): PopoverLayout {
  const preferredPlacement = opts.preferredPlacement ?? 'auto';
  const gap = opts.gap ?? 5;
  const margin = opts.margin ?? 8;
  const maxMenuHeight = opts.maxHeight ?? 280;
  const estimatedHeight = Math.min(maxMenuHeight, opts.estimatedHeight ?? 220);

  const spaceBelow = Math.max(0, viewport.height - trigger.bottom - margin - gap);
  const spaceAbove = Math.max(0, trigger.top - margin - gap);

  let placement: 'bottom' | 'top';
  if (preferredPlacement === 'top') {
    placement = spaceAbove >= Math.min(120, estimatedHeight) || spaceAbove >= spaceBelow ? 'top' : 'bottom';
  } else if (preferredPlacement === 'bottom') {
    placement = spaceBelow >= Math.min(120, estimatedHeight) || spaceBelow >= spaceAbove ? 'bottom' : 'top';
  } else {
    const fitsBelow = spaceBelow >= Math.min(estimatedHeight, 180);
    placement = !fitsBelow && spaceAbove > spaceBelow ? 'top' : 'bottom';
  }

  const maxWidth = Math.max(120, viewport.width - margin * 2);
  const minWidth = Math.min(maxWidth, Math.max(trigger.width, opts.minWidth ?? 0));
  let left = trigger.left;
  if (left + minWidth > viewport.width - margin) {
    left = viewport.width - margin - minWidth;
  }
  if (left < margin) left = margin;

  if (placement === 'top') {
    return {
      placement: 'top',
      bottom: Math.max(margin, viewport.height - trigger.top + gap),
      left,
      minWidth,
      maxWidth,
      maxHeight: Math.max(112, Math.min(maxMenuHeight, spaceAbove)),
    };
  }

  return {
    placement: 'bottom',
    top: Math.max(margin, trigger.bottom + gap),
    left,
    minWidth,
    maxWidth,
    maxHeight: Math.max(112, Math.min(maxMenuHeight, spaceBelow)),
  };
}

export function findNextEnabledIndex(
  items: ReadonlyArray<{ disabled?: boolean }>,
  currentIndex: number,
  direction: 1 | -1,
): number {
  const len = items.length;
  if (!len) return -1;
  for (let step = 1; step <= len; step++) {
    const candidate = (currentIndex + direction * step + len * 2) % len;
    if (!items[candidate]?.disabled) return candidate;
  }
  return -1;
}

export function findEdgeEnabledIndex(
  items: ReadonlyArray<{ disabled?: boolean }>,
  edge: 'first' | 'last',
): number {
  if (!items.length) return -1;
  if (edge === 'first') {
    return items.findIndex(item => !item.disabled);
  }
  for (let i = items.length - 1; i >= 0; i--) {
    if (!items[i]?.disabled) return i;
  }
  return -1;
}
