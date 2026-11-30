<script setup lang="ts" generic="T extends string | number = string">
import type { UiControlSize, UiSegmentOption } from './types.js';
import { findNextEnabledIndex } from './useUiViewport.js';

const props = withDefaults(defineProps<{
  modelValue: T;
  options: readonly UiSegmentOption<T>[];
  ariaLabel?: string;
  disabled?: boolean;
  size?: UiControlSize;
  block?: boolean;
}>(), {
  disabled: false,
  size: 'md',
  block: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: T];
  change: [value: T];
}>();

function select(option: UiSegmentOption<T>) {
  if (props.disabled || option.disabled) return;
  const changed = option.value !== props.modelValue;
  emit('update:modelValue', option.value);
  if (changed) emit('change', option.value);
}

function onKeydown(event: KeyboardEvent, index: number) {
  if (props.disabled) return;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    event.preventDefault();
    const next = findNextEnabledIndex(props.options, index, 1);
    if (next >= 0 && props.options[next]) select(props.options[next]!);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    event.preventDefault();
    const prev = findNextEnabledIndex(props.options, index, -1);
    if (prev >= 0 && props.options[prev]) select(props.options[prev]!);
  }
}
</script>

<template>
  <div
    class="ui-segmented"
    :class="[`is-${size}`, { 'is-block': block, 'is-disabled': disabled }]"
    role="radiogroup"
    :aria-label="ariaLabel"
  >
    <button
      v-for="(opt, idx) in options"
      :id="opt.id"
      :key="String(opt.value)"
      type="button"
      role="radio"
      class="ui-segmented-btn"
      :class="{ 'is-selected': opt.value === modelValue }"
      :aria-checked="opt.value === modelValue"
      :aria-pressed="opt.value === modelValue"
      :disabled="disabled || opt.disabled"
      @click="select(opt)"
      @keydown="onKeydown($event, idx)"
    >
      {{ opt.label }}
    </button>
  </div>
</template>
