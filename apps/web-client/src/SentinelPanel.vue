<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ReflexRuleConfig, SeatViewProjection } from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';

const props = defineProps<{
  view?: SeatViewProjection;
  writable: boolean;
  t: (key: TranslationKey) => string;
}>();
const emit = defineEmits<{
  configure: [triggerMode: 'offline_only' | 'always_armed', rules: ReflexRuleConfig[]];
}>();

const sentinel = computed(() => props.view?.['sentinel.reflex_rules']);
const supported = computed(() => props.view?.['self.telemetry'].progression_model === 'local_engineering_v1');
const mode = ref<'offline_only' | 'always_armed'>('offline_only');
const b1Enabled = ref(false);
const sdiEnabled = ref(false);

watch(() => JSON.stringify(sentinel.value), () => {
  if (!sentinel.value) return;
  mode.value = sentinel.value.trigger_mode;
  b1Enabled.value = sentinel.value.active_rules.some(r => r.condition === 'b1_warning');
  sdiEnabled.value = sentinel.value.active_rules.some(r => r.condition === 'sdi_gte_80');
}, { immediate: true });

function save() {
  if (!props.writable) return;
  const rules: ReflexRuleConfig[] = [];
  if (b1Enabled.value) rules.push({ slot: 1, condition: 'b1_warning', action: 'deflect_b1' });
  if (sdiEnabled.value) rules.push({ slot: 2, condition: 'sdi_gte_80', action: 'detach_outer_node' });
  emit('configure', mode.value, rules);
}
</script>

<template>
  <section v-if="supported && sentinel" class="survey sentinel" aria-labelledby="sentinel-heading">
    <h2 id="sentinel-heading">{{ t('sentinelHeading') }}</h2>
    <p role="status">
      <strong>{{ t(sentinel.armed_now ? 'sentinelArmed' : 'sentinelStandby') }}</strong>
      · {{ t('sentinelGrace') }} {{ sentinel.grace_period_real_s }}s
      <template v-for="rule in sentinel.active_rules" :key="rule.slot">
        <span v-if="rule.cooldown_rem_real_s > 0"> · #{{ rule.slot }} {{ t('sentinelCooldown') }} {{ rule.cooldown_rem_real_s.toFixed(0) }}s</span>
      </template>
    </p>
    <form @submit.prevent="save">
      <label>{{ t('sentinelMode') }}
        <select v-model="mode" :disabled="!writable">
          <option value="offline_only">{{ t('sentinelOfflineOnly') }}</option>
          <option value="always_armed">{{ t('sentinelAlwaysArmed') }}</option>
        </select>
      </label>
      <label><input v-model="b1Enabled" type="checkbox" :disabled="!writable" /> {{ t('reflexB1') }}</label>
      <label><input v-model="sdiEnabled" type="checkbox" :disabled="!writable" /> {{ t('reflexSdi') }}</label>
      <button type="submit" :disabled="!writable">{{ t('sentinelSave') }}</button>
    </form>
  </section>
</template>
