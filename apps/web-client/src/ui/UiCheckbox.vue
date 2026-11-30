<script setup lang="ts">
const props = withDefaults(defineProps<{
  modelValue: boolean;
  label?: string;
  disabled?: boolean;
  id?: string;
}>(), {
  disabled: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  change: [value: boolean];
}>();

function toggle() {
  if (props.disabled) return;
  const next = !props.modelValue;
  emit('update:modelValue', next);
  emit('change', next);
}
</script>

<template>
  <button
    :id="id"
    type="button"
    role="checkbox"
    class="ui-checkbox"
    :class="{ 'is-checked': modelValue, 'is-disabled': disabled }"
    :aria-checked="modelValue"
    :disabled="disabled"
    @click="toggle"
  >
    <span class="ui-checkbox-box" aria-hidden="true">
      <svg v-if="modelValue" viewBox="0 0 14 14" fill="none">
        <path d="M2.8 7.3L5.6 10.1L11.2 4.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </span>
    <span class="ui-checkbox-label"><slot>{{ label }}</slot></span>
  </button>
</template>
