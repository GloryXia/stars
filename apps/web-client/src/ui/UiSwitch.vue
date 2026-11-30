<script setup lang="ts">
const props = withDefaults(defineProps<{
  modelValue: boolean;
  label?: string;
  disabled?: boolean;
  id?: string;
  block?: boolean;
}>(), {
  disabled: false,
  block: false,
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
    role="switch"
    class="ui-switch"
    :class="{ 'is-checked': modelValue, 'is-block': block, 'is-disabled': disabled }"
    :aria-checked="modelValue"
    :disabled="disabled"
    @click="toggle"
  >
    <span v-if="label || $slots.default" class="ui-switch-label"><slot>{{ label }}</slot></span>
    <span class="ui-switch-track" aria-hidden="true">
      <span class="ui-switch-thumb"></span>
    </span>
  </button>
</template>
