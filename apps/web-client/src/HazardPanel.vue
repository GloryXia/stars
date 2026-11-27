<script setup lang="ts">
import { computed } from 'vue';
import { KAPPA_T, SIM_SECONDS_PER_YEAR, type SeatViewProjection } from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';

const props = defineProps<{
  view?: SeatViewProjection;
  writable: boolean;
  t: (key: TranslationKey) => string;
}>();
const emit = defineEmits<{ deflect: [eventId: string] }>();
const hazard = computed(() => props.view?.['hazards.b1']);
const warning = computed(() => hazard.value?.warning);
const outcome = computed(() => hazard.value?.last_outcome);
const levels = computed(() => props.view?.['self.telemetry'].tech_levels_5);
const grid=computed(()=>props.view?.['self.telemetry'].home_grid);
const powered=computed(()=>(props.view?.['self.telemetry'].home_facilities?.power_capacity??1)>0);
const canDeflect = computed(() => powered.value && !!levels.value && levels.value.obs >= 1 && levels.value.strike >= 1);
const extinct = computed(() => props.view?.['extinction.report'].extinct);
const countdown = computed(() => {
  if (!warning.value || !props.view) return '';
  const seconds = Math.max(0, Math.ceil((warning.value.t_impact_sim_s - props.view.t_sim_s) / KAPPA_T));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
});
const outcomeKeys = {
  deflected: 'b1Deflected', absorbed: 'b1Absorbed', damaged: 'b1Damaged',
} as const;
</script>

<template>
  <section v-if="hazard?.enabled && (!extinct || outcome)" class="hazards" aria-labelledby="hazard-heading">
    <h2 id="hazard-heading">{{ t('hazardHeading') }}</h2>
    <template v-if="warning">
      <p role="status" id="b1-warning">{{ t('b1Warning') }}</p>
      <p><span>{{ t('b1TimeRemaining') }}</span> <strong id="b1-countdown">{{ countdown }}</strong></p>
      <button id="deflect-b1" type="button" :disabled="!writable || !canDeflect" @click="emit('deflect', warning.event_id)">{{ t('deflectB1') }}</button>
      <p v-if="!canDeflect">{{ t(powered?'b1RequiresStrike':'gridNoPower') }}</p>
    </template>
    <p v-else-if="!outcome">{{ t(canDeflect ? 'b1Standby' : 'b1Preparation') }}</p>
    <p v-if="outcome" id="b1-outcome" role="status">
      {{ t(outcomeKeys[outcome.outcome]) }}<template v-if="outcome.outcome === 'damaged'"> · ΔK −{{ outcome.k_lost.toFixed(3) }}</template>
    </p>
    <p v-if="grid && !grid.main_grid_online && !extinct" role="status">{{ t('gridUnderRepair') }} · {{ t('homePowerCapacity') }} ×{{ view?.['self.telemetry'].home_facilities?.power_capacity.toLocaleString() }}<template v-if="grid.repair_remaining_sim_s!==null"> · {{ t('gridRepairEta') }} {{ (grid.repair_remaining_sim_s/SIM_SECONDS_PER_YEAR).toFixed(2) }} {{ t('simulationYears') }}</template></p>
    <p v-if="grid?.spares && grid.spares.rebuild_remaining_t>0 && !extinct">{{ t('partsToRebuild') }} {{ grid.spares.rebuild_remaining_t.toLocaleString(undefined,{maximumSignificantDigits:4}) }} t · {{ t('repairPartsHelp') }}</p>
    <ul v-if="hazard.recent_events?.length" class="hazard-history">
      <li v-for="(ev, idx) in hazard.recent_events" :key="idx">
        {{ ev.kind.toUpperCase() }} · {{ (ev.t_sim_s / SIM_SECONDS_PER_YEAR).toFixed(1) }} {{ t('simulationYears') }}
        <template v-if="ev.node_id"> · {{ ev.node_id }}</template>
        <template v-if="ev.k_lost !== undefined"> · ΔK −{{ ev.k_lost.toFixed(3) }}</template>
      </li>
    </ul>
  </section>
</template>
