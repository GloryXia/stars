<script setup lang="ts">
import type { UiControlSize } from './types.js';

withDefaults(defineProps<{
  modelValue: string | number;
  id?: string;
  type?: 'text' | 'email' | 'number' | 'password';
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  min?: number | string;
  max?: number | string;
  step?: number | string;
  maxlength?: number | string;
  inputmode?: 'text' | 'decimal' | 'numeric';
  autocomplete?: string;
  spellcheck?: boolean;
  suffix?: string;
  size?: UiControlSize;
}>(), {
  type: 'text',
  disabled: false,
  required: false,
  invalid: false,
  size: 'md',
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
  input: [event: Event];
}>();

function onInput(event: Event) {
  const input = event.target as HTMLInputElement;
  emit('update:modelValue', input.validity.badInput ? 'NaN' : input.value);
  emit('input', event);
}
</script>

<template>
  <div class="ui-input" :class="[`is-${size}`, { 'is-disabled': disabled, 'is-invalid': invalid }]">
    <input
      :id="id"
      class="ui-input-control"
      :type="type"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :required="required"
      :aria-invalid="invalid || undefined"
      :min="min"
      :max="max"
      :step="step"
      :maxlength="maxlength"
      :inputmode="inputmode"
      :autocomplete="autocomplete"
      :spellcheck="spellcheck"
      @input="onInput"
    />
    <span v-if="suffix" class="ui-input-suffix">{{ suffix }}</span>
  </div>
</template>
