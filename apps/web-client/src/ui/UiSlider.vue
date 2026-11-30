<script setup lang="ts">
import { computed, ref } from 'vue';

const props = withDefaults(defineProps<{
  modelValue: number;
  min?: number;
  max?: number;
  step?: number;
  id?: string;
  ariaLabel?: string;
  disabled?: boolean;
}>(), {
  min: 0,
  max: 100,
  step: 1,
  disabled: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: number];
  input: [value: number];
  change: [value: number];
}>();

const trackEl = ref<HTMLDivElement | null>(null);
const dragging = ref(false);

const span = computed(() => Math.max(0.0001, props.max - props.min));
const clampedValue = computed(() => Math.min(props.max, Math.max(props.min, props.modelValue)));
const percentage = computed(() => ((clampedValue.value - props.min) / span.value) * 100);

function snap(raw: number): number {
  const clamped = Math.min(props.max, Math.max(props.min, raw));
  if (props.step <= 0) return clamped;
  const stepped = Math.round((clamped - props.min) / props.step) * props.step + props.min;
  return Math.min(props.max, Math.max(props.min, Number(stepped.toFixed(6))));
}

function updateFromClientX(clientX: number) {
  if (!trackEl.value || props.disabled) return;
  const rect = trackEl.value.getBoundingClientRect();
  if (rect.width <= 0) return;
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const next = snap(props.min + ratio * span.value);
  emit('update:modelValue', next);
  emit('input', next);
}

function onPointerDown(event: PointerEvent) {
  if (props.disabled) return;
  event.preventDefault();
  dragging.value = true;
  (event.currentTarget as HTMLElement | null)?.setPointerCapture(event.pointerId);
  updateFromClientX(event.clientX);
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value || props.disabled) return;
  updateFromClientX(event.clientX);
}

function onPointerUp(event: PointerEvent) {
  if (!dragging.value) return;
  dragging.value = false;
  (event.currentTarget as HTMLElement | null)?.releasePointerCapture?.(event.pointerId);
  emit('change', clampedValue.value);
}

function onKeydown(event: KeyboardEvent) {
  if (props.disabled) return;
  const coarse = Math.max(props.step, span.value / 20);
  let next: number | undefined;
  if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = snap(clampedValue.value + props.step);
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = snap(clampedValue.value - props.step);
  else if (event.key === 'PageUp') next = snap(clampedValue.value + coarse);
  else if (event.key === 'PageDown') next = snap(clampedValue.value - coarse);
  else if (event.key === 'Home') next = props.min;
  else if (event.key === 'End') next = props.max;
  if (next === undefined) return;
  event.preventDefault();
  emit('update:modelValue', next);
  emit('input', next);
  emit('change', next);
}
</script>

<template>
  <div
    :id="id"
    ref="trackEl"
    class="ui-slider"
    :class="{ 'is-dragging': dragging, 'is-disabled': disabled }"
    role="slider"
    :tabindex="disabled ? -1 : 0"
    :aria-label="ariaLabel"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :aria-valuenow="clampedValue"
    :aria-disabled="disabled || undefined"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @keydown="onKeydown"
  >
    <div class="ui-slider-rail">
      <div class="ui-slider-fill" :style="{ width: `${percentage}%` }"></div>
    </div>
    <span class="ui-slider-thumb" :style="{ left: `${percentage}%` }" aria-hidden="true"></span>
  </div>
</template>
