<script setup lang="ts">
defineProps<{
  label?: string;
  forId?: string;
  hint?: string;
  error?: string;
}>();
</script>

<template>
  <div class="ui-field">
    <label v-if="label" class="ui-field-label" :for="forId">{{ label }}</label>
    <slot />
    <p v-if="error" class="ui-field-error" role="status">{{ error }}</p>
    <p v-else-if="hint" class="ui-field-hint">{{ hint }}</p>
  </div>
</template>
