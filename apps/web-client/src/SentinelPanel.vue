<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { PublicCatalog, ReflexRuleConfig, SeatViewProjection } from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';
import { UiCheckbox, UiField, UiSelect, type UiSelectOption } from './ui/index.js';

const props = defineProps<{
  catalog?: PublicCatalog;
  view?: SeatViewProjection;
  writable: boolean;
  t: (key: TranslationKey) => string;
}>();
const emit = defineEmits<{
  configure: [triggerMode: 'offline_only' | 'always_armed', rules: ReflexRuleConfig[]];
}>();

const sentinel = computed(() => props.view?.['sentinel.reflex_rules']);
const supported = computed(() => props.view?.['self.telemetry'].progression_model === 'local_engineering_v1');
const persistLv = computed(() => props.view?.['self.telemetry'].tech_levels_5.persist ?? 0);
const mode = ref<'offline_only' | 'always_armed'>('offline_only');
const b1Enabled = ref(false);
const heatEnabled = ref(false);
const sdiMode = ref<'none' | 'detach' | 'migrate'>('none');
const migrateDest = ref('B');

const modeOptions = computed<UiSelectOption<'offline_only' | 'always_armed'>[]>(() => [
  { value: 'offline_only', label: props.t('sentinelOfflineOnly') },
  { value: 'always_armed', label: props.t('sentinelAlwaysArmed') },
]);
const migrateDestOptions = computed<UiSelectOption<string>[]>(() =>
  (props.catalog ?? [])
    .filter(c => c.catalog_id !== (props.view?.['self.telemetry'].core_node_id ?? 'A'))
    .map(s => ({ value: s.catalog_id, label: s.label, meta: s.spectral_type })),
);

watch(() => JSON.stringify(sentinel.value), () => {
  if (!sentinel.value) return;
  mode.value = sentinel.value.trigger_mode;
  b1Enabled.value = sentinel.value.active_rules.some(r => r.condition === 'b1_warning');
  heatEnabled.value = sentinel.value.active_rules.some(r => r.condition === 'heat_sink_gte_98');
  const mig = sentinel.value.active_rules.find(r => r.action === 'migrate_seed');
  if (mig && mig.action === 'migrate_seed') {
    sdiMode.value = 'migrate';
    migrateDest.value = mig.destination_node_id;
  } else if (sentinel.value.active_rules.some(r => r.action === 'detach_outer_node')) {
    sdiMode.value = 'detach';
  } else {
    sdiMode.value = 'none';
  }
}, { immediate: true });

function save() {
  if (!props.writable) return;
  const rules: ReflexRuleConfig[] = [];
  let slot: 1 | 2 | 3 = 1;
  if (b1Enabled.value) {
    rules.push({ slot, condition: 'b1_warning', action: 'deflect_b1' });
    slot = (slot + 1) as 2 | 3;
  }
  if (heatEnabled.value && rules.length < 3) {
    rules.push({ slot, condition: 'heat_sink_gte_98', action: 'vent_sink' });
    slot = (slot + 1) as 2 | 3;
  }
  if (sdiMode.value === 'detach' && rules.length < 3) {
    rules.push({ slot, condition: 'sdi_gte_80', action: 'detach_outer_node' });
  } else if (sdiMode.value === 'migrate' && rules.length < 3) {
    rules.push({ slot, condition: 'sdi_gte_80', action: 'migrate_seed', destination_node_id: migrateDest.value });
  }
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
    <form class="stack-form" @submit.prevent="save">
      <UiField :label="t('sentinelMode')">
        <UiSelect v-model="mode" :label="t('sentinelMode')" :options="modeOptions" :disabled="!writable" />
      </UiField>
      <UiCheckbox v-model="b1Enabled" :disabled="!writable">{{ t('reflexB1') }}</UiCheckbox>
      <UiCheckbox v-model="heatEnabled" :disabled="!writable">{{ t('reflexHeatSink') }}</UiCheckbox>
      <UiCheckbox :model-value="sdiMode === 'detach'" :disabled="!writable"
        @update:model-value="sdiMode = $event ? 'detach' : 'none'">{{ t('reflexSdi') }}</UiCheckbox>
      <UiCheckbox v-if="persistLv >= 4" :model-value="sdiMode === 'migrate'" :disabled="!writable"
        @update:model-value="sdiMode = $event ? 'migrate' : 'none'">{{ t('reflexMigrate') }}</UiCheckbox>
      <UiField v-if="sdiMode === 'migrate' && migrateDestOptions.length" :label="t('migrateTarget')">
        <UiSelect v-model="migrateDest" :label="t('migrateTarget')" :options="migrateDestOptions" :disabled="!writable" />
      </UiField>
      <button type="submit" :disabled="!writable">{{ t('sentinelSave') }}</button>
    </form>
  </section>
</template>
