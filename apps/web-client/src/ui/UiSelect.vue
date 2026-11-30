<script setup lang="ts" generic="T extends string | number = string">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import type { PopoverLayout, UiControlSize, UiSelectOption } from './types.js';
import {
  computePopoverLayout,
  findEdgeEnabledIndex,
  findNextEnabledIndex,
  registerUiOverlay,
  useUiViewport,
} from './useUiViewport.js';

const props = withDefaults(defineProps<{
  modelValue: T;
  options: readonly UiSelectOption<T>[];
  id?: string;
  label?: string;
  ariaLabel?: string;
  closeLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  size?: UiControlSize;
  placement?: 'auto' | 'top' | 'bottom';
  minMenuWidth?: number;
}>(), {
  placeholder: '—',
  disabled: false,
  size: 'md',
  placement: 'auto',
});

const emit = defineEmits<{
  'update:modelValue': [value: T];
  change: [value: T];
}>();

const uid = useId();
const overlayToken = Symbol('ui-select');
const listboxId = computed(() => `${props.id ?? uid}-listbox`);
const optionDomId = (index: number) => `${props.id ?? uid}-opt-${index}`;

const { isMobile } = useUiViewport();
const open = ref(false);
const activeIndex = ref(-1);
const triggerEl = ref<HTMLButtonElement | null>(null);
const popoverEl = ref<HTMLDivElement | null>(null);
const listEl = ref<HTMLDivElement | null>(null);
const layout = ref<PopoverLayout>({
  placement: 'bottom',
  top: 0,
  left: 0,
  minWidth: 160,
  maxWidth: 320,
  maxHeight: 280,
});

// Mobile sheet swipe-to-dismiss state
const dragOffsetY = ref(0);
const isDraggingSheet = ref(false);
let touchStartY = 0;
let touchStartTime = 0;

// Typeahead buffer for desktop keyboard navigation
let typeahead = '';
let typeaheadTimer: number | undefined;

const selectedIndex = computed(() =>
  props.options.findIndex(opt => opt.value === props.modelValue),
);

const selectedOption = computed(() =>
  selectedIndex.value >= 0 ? props.options[selectedIndex.value] : undefined,
);

const sheetHeading = computed(() => props.label || props.ariaLabel || '');
const resolvedCloseLabel = computed(() => {
  if (props.closeLabel) return props.closeLabel;
  if (typeof document !== 'undefined' && document.documentElement.lang?.toLowerCase().startsWith('zh')) {
    return '关闭';
  }
  return 'Close';
});

const popoverStyle = computed(() => {
  const l = layout.value;
  return {
    left: `${Math.round(l.left)}px`,
    ...(l.top !== undefined ? { top: `${Math.round(l.top)}px` } : {}),
    ...(l.bottom !== undefined ? { bottom: `${Math.round(l.bottom)}px` } : {}),
    minWidth: `${Math.round(l.minWidth)}px`,
    maxWidth: `${Math.round(l.maxWidth)}px`,
    '--ui-popover-max-h': `${Math.round(l.maxHeight)}px`,
  };
});

const sheetTransformStyle = computed(() =>
  dragOffsetY.value > 0
    ? { transform: `translateY(${Math.round(dragOffsetY.value)}px)` }
    : undefined,
);

function updatePosition() {
  if (!open.value || isMobile.value || !triggerEl.value) return;
  const rect = triggerEl.value.getBoundingClientRect();
  const estimatedHeight = Math.min(280, props.options.length * 38 + 12);
  layout.value = computePopoverLayout(rect, {
    width: window.innerWidth,
    height: window.innerHeight,
  }, {
    preferredPlacement: props.placement,
    estimatedHeight,
    minWidth: props.minMenuWidth ?? (props.size === 'compact' ? 84 : 160),
    maxHeight: 280,
  });
}

function scrollOptionIntoView(index: number) {
  if (index < 0 || !listEl.value) return;
  const item = listEl.value.querySelector<HTMLElement>(`[data-index="${index}"]`);
  item?.scrollIntoView({ block: 'nearest' });
}

function openMenu() {
  if (props.disabled || open.value) return;
  open.value = true;
  dragOffsetY.value = 0;
  isDraggingSheet.value = false;
  activeIndex.value = selectedIndex.value >= 0 && !props.options[selectedIndex.value]?.disabled
    ? selectedIndex.value
    : findEdgeEnabledIndex(props.options, 'first');
  void nextTick(() => {
    updatePosition();
    scrollOptionIntoView(activeIndex.value);
  });
}

function closeMenu(restoreFocus = false) {
  if (!open.value) return;
  open.value = false;
  dragOffsetY.value = 0;
  isDraggingSheet.value = false;
  if (restoreFocus) {
    void nextTick(() => triggerEl.value?.focus());
  }
}

function toggleMenu() {
  if (open.value) closeMenu(true);
  else openMenu();
}

function selectOption(option: UiSelectOption<T>) {
  if (option.disabled) return;
  const changed = option.value !== props.modelValue;
  emit('update:modelValue', option.value);
  if (changed) emit('change', option.value);
  closeMenu(!isMobile.value);
}

function onTriggerKeydown(event: KeyboardEvent) {
  if (props.disabled) return;

  switch (event.key) {
    case 'Enter':
    case ' ': {
      event.preventDefault();
      if (!open.value) {
        openMenu();
      } else if (activeIndex.value >= 0 && props.options[activeIndex.value]) {
        selectOption(props.options[activeIndex.value]!);
      }
      return;
    }
    case 'ArrowDown': {
      event.preventDefault();
      if (!open.value) {
        openMenu();
      } else {
        const next = findNextEnabledIndex(props.options, activeIndex.value, 1);
        if (next >= 0) {
          activeIndex.value = next;
          scrollOptionIntoView(next);
        }
      }
      return;
    }
    case 'ArrowUp': {
      event.preventDefault();
      if (!open.value) {
        openMenu();
      } else {
        const prev = findNextEnabledIndex(props.options, activeIndex.value, -1);
        if (prev >= 0) {
          activeIndex.value = prev;
          scrollOptionIntoView(prev);
        }
      }
      return;
    }
    case 'Home': {
      if (!open.value) return;
      event.preventDefault();
      const first = findEdgeEnabledIndex(props.options, 'first');
      if (first >= 0) {
        activeIndex.value = first;
        scrollOptionIntoView(first);
      }
      return;
    }
    case 'End': {
      if (!open.value) return;
      event.preventDefault();
      const last = findEdgeEnabledIndex(props.options, 'last');
      if (last >= 0) {
        activeIndex.value = last;
        scrollOptionIntoView(last);
      }
      return;
    }
    case 'Escape': {
      if (!open.value) return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    case 'Tab': {
      if (open.value) closeMenu(false);
      return;
    }
    default: {
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        typeahead += event.key.toLowerCase();
        window.clearTimeout(typeaheadTimer);
        typeaheadTimer = window.setTimeout(() => { typeahead = ''; }, 500);
        const matchIndex = props.options.findIndex(
          opt => !opt.disabled && opt.label.toLowerCase().startsWith(typeahead),
        );
        if (matchIndex >= 0) {
          if (open.value) {
            activeIndex.value = matchIndex;
            scrollOptionIntoView(matchIndex);
          } else {
            selectOption(props.options[matchIndex]!);
          }
        }
      }
    }
  }
}

function onGlobalPointerDown(event: PointerEvent) {
  if (!open.value || isMobile.value) return;
  const target = event.target as Node | null;
  if (!target) return;
  if (triggerEl.value?.contains(target) || popoverEl.value?.contains(target)) return;
  closeMenu(false);
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (!open.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopImmediatePropagation();
    closeMenu(!isMobile.value);
  }
}

function onViewportChange() {
  if (open.value && !isMobile.value) updatePosition();
}

// Mobile bottom-sheet touch drag to dismiss
function onSheetTouchStart(event: TouchEvent, fromHeader: boolean) {
  const touch = event.touches[0];
  if (!touch) return;
  if (!fromHeader && listEl.value && listEl.value.scrollTop > 0) return;
  touchStartY = touch.clientY;
  touchStartTime = performance.now();
  isDraggingSheet.value = true;
}

function onSheetTouchMove(event: TouchEvent) {
  if (!isDraggingSheet.value) return;
  const touch = event.touches[0];
  if (!touch) return;
  const dy = touch.clientY - touchStartY;
  if (dy <= 0) {
    dragOffsetY.value = 0;
    return;
  }
  dragOffsetY.value = dy;
  if (event.cancelable) event.preventDefault();
}

function onSheetTouchEnd() {
  if (!isDraggingSheet.value) return;
  isDraggingSheet.value = false;
  const elapsed = Math.max(1, performance.now() - touchStartTime);
  const velocity = dragOffsetY.value / elapsed;
  if (dragOffsetY.value > 72 || velocity > 0.55) {
    closeMenu(false);
  } else {
    dragOffsetY.value = 0;
  }
}

watch(open, isOpen => {
  registerUiOverlay(overlayToken, isOpen);
  if (isOpen) {
    window.addEventListener('pointerdown', onGlobalPointerDown, true);
    window.addEventListener('keydown', onGlobalKeydown, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
  } else {
    window.removeEventListener('pointerdown', onGlobalPointerDown, true);
    window.removeEventListener('keydown', onGlobalKeydown, true);
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);
  }
});

watch(isMobile, () => {
  if (open.value) void nextTick(updatePosition);
});

watch(() => props.disabled, isDisabled => {
  if (isDisabled && open.value) closeMenu(false);
});

onBeforeUnmount(() => {
  registerUiOverlay(overlayToken, false);
  window.clearTimeout(typeaheadTimer);
  window.removeEventListener('pointerdown', onGlobalPointerDown, true);
  window.removeEventListener('keydown', onGlobalKeydown, true);
  window.removeEventListener('resize', onViewportChange);
  window.removeEventListener('scroll', onViewportChange, true);
});
</script>

<template>
  <div
    class="ui-select"
    :class="[`is-${size}`, { 'is-open': open, 'is-disabled': disabled }]"
  >
    <button
      :id="id"
      ref="triggerEl"
      type="button"
      class="ui-select-trigger"
      role="combobox"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="open ? listboxId : undefined"
      :aria-activedescendant="open && activeIndex >= 0 ? optionDomId(activeIndex) : undefined"
      :aria-label="ariaLabel || label || undefined"
      :disabled="disabled"
      :data-value="String(modelValue)"
      @click="toggleMenu"
      @keydown="onTriggerKeydown"
    >
      <span class="ui-select-value" :class="{ 'is-placeholder': !selectedOption }">
        {{ selectedOption ? selectedOption.label : placeholder }}
      </span>
      <span v-if="selectedOption?.meta" class="ui-select-value-meta">{{ selectedOption.meta }}</span>
      <svg class="ui-select-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M4 6.25L8 10.25L12 6.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>

    <Teleport to="body">
      <!-- Desktop: Smart-Positioned Floating Avionics Popover -->
      <Transition name="ui-popover">
        <div
          v-if="open && !isMobile"
          ref="popoverEl"
          class="ui-select-popover"
          :class="`is-${layout.placement}`"
          :style="popoverStyle"
          @pointerdown.stop
          @wheel.stop
        >
          <div
            :id="listboxId"
            ref="listEl"
            class="ui-select-list"
            role="listbox"
            :aria-label="ariaLabel || label || undefined"
          >
            <button
              v-for="(opt, idx) in options"
              :id="optionDomId(idx)"
              :key="String(opt.value)"
              type="button"
              role="option"
              class="ui-select-option"
              :class="{
                'is-selected': opt.value === modelValue,
                'is-active': idx === activeIndex,
                'is-disabled': opt.disabled,
              }"
              :data-index="idx"
              :data-value="String(opt.value)"
              :aria-selected="opt.value === modelValue"
              :aria-disabled="opt.disabled || undefined"
              :disabled="opt.disabled"
              tabindex="-1"
              @mouseenter="!opt.disabled && (activeIndex = idx)"
              @click="selectOption(opt)"
            >
              <span class="ui-select-option-check" aria-hidden="true">
                <svg v-if="opt.value === modelValue" viewBox="0 0 14 14" fill="none">
                  <path d="M2.8 7.2L5.7 10.1L11.2 4.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
              </span>
              <span class="ui-select-option-body">
                <span class="ui-select-option-label">{{ opt.label }}</span>
                <span v-if="opt.description" class="ui-select-option-desc">{{ opt.description }}</span>
              </span>
              <span v-if="opt.meta" class="ui-select-option-meta">{{ opt.meta }}</span>
            </button>
          </div>
        </div>
      </Transition>

      <!-- Mobile / Touch: Native-Feeling Avionics Bottom Action Sheet -->
      <Transition name="ui-sheet">
        <div
          v-if="open && isMobile"
          class="ui-sheet-backdrop"
          @click.self="closeMenu(false)"
          @pointerdown.stop
          @touchstart.stop
          @wheel.stop
        >
          <div
            class="ui-sheet"
            :class="{ 'is-dragging': isDraggingSheet }"
            :style="sheetTransformStyle"
            role="dialog"
            aria-modal="true"
            :aria-label="sheetHeading || undefined"
          >
            <div
              class="ui-sheet-header"
              @touchstart.passive="onSheetTouchStart($event, true)"
              @touchmove="onSheetTouchMove"
              @touchend="onSheetTouchEnd"
              @touchcancel="onSheetTouchEnd"
            >
              <span class="ui-sheet-pill" aria-hidden="true"></span>
              <div class="ui-sheet-titlebar">
                <span class="ui-sheet-title">{{ sheetHeading || selectedOption?.label || placeholder }}</span>
                <button
                  type="button"
                  class="ui-sheet-close"
                  :aria-label="resolvedCloseLabel"
                  @click="closeMenu(false)"
                >
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                  </svg>
                </button>
              </div>
            </div>

            <div
              :id="listboxId"
              ref="listEl"
              class="ui-sheet-list"
              role="listbox"
              :aria-label="sheetHeading || undefined"
              @touchstart.passive="onSheetTouchStart($event, false)"
              @touchmove="onSheetTouchMove"
              @touchend="onSheetTouchEnd"
              @touchcancel="onSheetTouchEnd"
            >
              <button
                v-for="(opt, idx) in options"
                :id="optionDomId(idx)"
                :key="String(opt.value)"
                type="button"
                role="option"
                class="ui-sheet-option"
                :class="{
                  'is-selected': opt.value === modelValue,
                  'is-disabled': opt.disabled,
                }"
                :data-index="idx"
                :data-value="String(opt.value)"
                :aria-selected="opt.value === modelValue"
                :aria-disabled="opt.disabled || undefined"
                :disabled="opt.disabled"
                @click="selectOption(opt)"
              >
                <span class="ui-select-option-body">
                  <span class="ui-select-option-label">{{ opt.label }}</span>
                  <span v-if="opt.description" class="ui-select-option-desc">{{ opt.description }}</span>
                </span>
                <span v-if="opt.meta" class="ui-select-option-meta">{{ opt.meta }}</span>
                <span class="ui-sheet-option-check" aria-hidden="true">
                  <svg v-if="opt.value === modelValue" viewBox="0 0 16 16" fill="none">
                    <path d="M3.2 8.2L6.6 11.6L12.8 4.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </span>
              </button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
