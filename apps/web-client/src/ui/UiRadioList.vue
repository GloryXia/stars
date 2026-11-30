<script setup lang="ts" generic="T extends string | number = string">
import type { UiRadioOption } from './types.js';
import { findNextEnabledIndex } from './useUiViewport.js';

const props = withDefaults(defineProps<{
  modelValue: T;
  options: readonly UiRadioOption<T>[];
  id?: string;
  ariaLabel?: string;
  disabled?: boolean;
}>(), {
  disabled: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: T];
  change: [value: T];
}>();

function select(option: UiRadioOption<T>) {
  if (props.disabled || option.disabled) return;
  const changed = option.value !== props.modelValue;
  emit('update:modelValue', option.value);
  if (changed) emit('change', option.value);
}

function onKeydown(event: KeyboardEvent, index: number) {
  if (props.disabled) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
    event.preventDefault();
    const next = findNextEnabledIndex(props.options, index, 1);
    if (next >= 0 && props.options[next]) select(props.options[next]!);
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
    event.preventDefault();
    const prev = findNextEnabledIndex(props.options, index, -1);
    if (prev >= 0 && props.options[prev]) select(props.options[prev]!);
  }
}
</script>

<template>
  <div
    :id="id"
    class="ui-radio-list"
    :class="{ 'is-disabled': disabled }"
    role="radiogroup"
    :aria-label="ariaLabel"
  >
    <button
      v-for="(opt, idx) in options"
      :key="String(opt.value)"
      type="button"
      role="radio"
      class="ui-radio-row"
      :class="{ 'is-selected': opt.value === modelValue }"
      :aria-checked="opt.value === modelValue"
      :disabled="disabled || opt.disabled"
      @click="select(opt)"
      @keydown="onKeydown($event, idx)"
    >
      <span class="ui-radio-row-name">{{ opt.label }}</span>
      <span v-if="opt.meta" class="ui-radio-row-meta">{{ opt.meta }}</span>
      <span v-else-if="opt.active" class="ui-radio-row-active" aria-hidden="true">●</span>
    </button>
  </div>
</template>
