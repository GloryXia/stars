<script setup lang="ts">
import { computed } from 'vue';
import { KAPPA_T, SIM_SECONDS_PER_YEAR, type ArchivedExtinction, type SeatViewProjection } from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import { UiCheckbox } from './ui/index.js';

const props = withDefaults(
  defineProps<{
    subTab?: 'hazards' | 'stability';
    locale?: Locale;
    view?: SeatViewProjection;
    previousExtinction?: ArchivedExtinction;
    writable: boolean;
    t: (key: TranslationKey) => string;
  }>(),
  { subTab: 'hazards', locale: 'zh-CN' },
);

const emit = defineEmits<{
  deflect: [eventId: string];
  policy: [patch: { auto_deflect?: boolean; auto_detach_overload?: boolean }];
}>();

const telemetry = computed(() => props.view?.['self.telemetry']);
const hazard = computed(() => props.view?.['hazards.state']);
const policy = computed(() => props.view?.['defense.policy']);
const warning = computed(() => hazard.value?.warning);
const outcome = computed(() => hazard.value?.last_outcome);
const grid = computed(() => telemetry.value?.home_grid);
const powered = computed(() => (telemetry.value?.home_facilities.power_capacity ?? 1) > 0);
const canDetect = computed(() => hazard.value?.can_detect ?? false);
const canDeflect = computed(() => hazard.value?.can_deflect ?? false);
const deflectionCost = computed(() => hazard.value?.deflection_cost);
const hasDefenseArray = computed(() => (telemetry.value?.home_facilities.planetary_defense.installed_t ?? 0) >= 15);
const extinct = computed(() => props.view?.['extinction.report'].extinct ?? false);

const countdown = computed(() => {
  if (!warning.value || !props.view) return '';
  const seconds = Math.max(0, Math.ceil((warning.value.t_impact_sim_s - props.view.t_sim_s) / KAPPA_T));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
});

const outcomeKeys = {
  deflected: 'b1Deflected',
  absorbed: 'b1Absorbed',
  damaged: 'b1Damaged',
} as const;

const breakdownRows = [
  ['involution', 'sdiDensity'],
  ['concentration', 'sdiConcentration'],
  ['lag', 'sdiLag'],
  ['pulse', 'sdiPulse'],
] as const;

const instabilityKeys = {
  local_crisis: 'instabilityCrisis',
  secession: 'instabilitySecession',
  shield: 'instabilityShield',
  core_handover: 'instabilityHandover',
  stellar_storm: 'instabilityStorm',
  supernova_blast: 'instabilitySupernova',
  custom_crisis: 'instabilityCustomCrisis',
} as const;

const causeKeys: Record<ArchivedExtinction['report']['cause'], TranslationKey> = {
  ColdWar_SelfDestruct: 'extinctionColdWar',
  SDI_System_Collapse: 'extinctionCollapse',
  Asteroid_Impact: 'extinctionImpact',
  Supernova_Blast: 'extinctionSupernova',
};

const simYears = (seconds: number) => `${(seconds / SIM_SECONDS_PER_YEAR).toFixed(1)} ${props.t('simulationYears')}`;
const breakdownText = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)} ${props.t('percentagePoints')}`;

const eventText = computed(() => {
  const inst = telemetry.value?.instability;
  const ev = inst?.last_event;
  const parts: string[] = [];
  if (ev) {
    const label = ev.edition ? ev.edition.name[props.locale] : props.t(instabilityKeys[ev.kind]);
    parts.push(`${label} · ${simYears(ev.t_sim_s)}`);
    if (ev.node_id) parts.push(ev.node_id);
  }
  if (inst?.shield_available) parts.push(props.t('shieldAvailable'));
  return parts.join(' · ');
});
</script>

<template>
  <div class="hud-section">
    <template v-if="subTab === 'hazards'">
      <div class="subblock stack-form">
        <div class="subblock-title">{{ t('hazardHeading') }}</div>

        <template v-if="warning && !extinct">
          <p id="b1-warning" class="warn-line" role="status">⚠ {{ t('b1Warning') }}</p>
          <p class="meta-line">
            <span>{{ t('b1TimeRemaining') }}:</span>
            <strong id="b1-countdown"> {{ countdown }}</strong>
          </p>
          <button
            id="deflect-b1"
            type="button"
            class="primary"
            :disabled="!writable || !canDeflect"
            @click="emit('deflect', warning.event_id)"
          >
            {{ t('deflectB1') }}
            <template v-if="deflectionCost"> ({{ deflectionCost.required_stock_t.toFixed(1) }} t)</template>
          </button>
          <p v-if="!canDeflect" class="warn-line">
            <template v-if="!powered">{{ t('gridNoPower') }}</template>
            <template v-else-if="!hasDefenseArray">{{ t('b1RequiresDefense') }}</template>
            <template v-else-if="deflectionCost && deflectionCost.shortage_t > 0">
              {{ t('b1StockShortageWarn') }} {{ deflectionCost.shortage_t.toFixed(1) }} t
            </template>
          </p>
        </template>

        <p v-else class="meta-line">
          {{ t(canDeflect ? 'hazardStandby' : canDetect ? (hasDefenseArray && deflectionCost?.shortage_t ? 'b1StockShortageWarn' : 'hazardPrepNeedDefense') : 'hazardPrepNeedBoth') }}
          <template v-if="hasDefenseArray && deflectionCost && deflectionCost.shortage_t > 0">
            {{ deflectionCost.shortage_t.toFixed(1) }} t
          </template>
        </p>

        <p v-if="deflectionCost && hasDefenseArray && !extinct" class="meta-line">
          {{ t('b1DeflectionCostLabel') }}: <strong>{{ deflectionCost.required_stock_t.toFixed(1) }} t</strong>
          / {{ deflectionCost.current_stock_t.toFixed(1) }} t
          <template v-if="deflectionCost.discharge_py > 0">
            · {{ t('b1PulseDiscountNote') }} (-{{ deflectionCost.discharge_py.toFixed(2) }} py)
          </template>
        </p>

        <p v-if="outcome" id="b1-outcome" class="status-line" role="status">
          {{ t(outcomeKeys[outcome.outcome]) }}
          <template v-if="outcome.outcome === 'deflected' && outcome.freight_spent_t !== undefined">
            · -{{ outcome.freight_spent_t.toFixed(1) }} t
          </template>
          <template v-if="outcome.outcome === 'damaged'"> · SDI +{{ outcome.sdi_added.toFixed(1) }}%</template>
        </p>

        <p v-if="grid && !grid.main_grid_online && !extinct" class="warn-line" role="status">
          {{ t('gridUnderRepair') }}
          <template v-if="grid.repair_remaining_sim_s !== null">
            · {{ t('gridRepairEta') }} {{ simYears(grid.repair_remaining_sim_s) }}
          </template>
        </p>

        <div v-if="hazard?.active_regimes?.length && !extinct" class="active-regimes">
          <p v-for="reg in hazard.active_regimes" :key="reg.regime_id" class="warn-line" role="status">
            ✦
            <template v-if="reg.edition">{{ reg.edition.name[locale] }}</template>
            <template v-else-if="reg.kind === 'comet_shower'">{{ t('hazardEvent_stellar_flyby') }}</template>
            <template v-else>{{ t('hazardEvent_molecular_cloud') }}</template>
            <template v-if="reg.impact_rate_mult > 1"> · ×{{ reg.impact_rate_mult.toFixed(1) }}</template>
            <template v-if="reg.extinction_delta_per_ly > 0"> · +{{ reg.extinction_delta_per_ly.toFixed(3) }}/ly</template>
            <template v-if="view">
              · {{ simYears(Math.max(0, reg.ends_sim_s - view.t_sim_s)) }}
            </template>
          </p>
        </div>
      </div>

      <div v-if="policy" class="subblock stack-form">
        <div class="subblock-title">{{ t('autopilotHeading') }}</div>
        <UiCheckbox
          :model-value="policy.auto_deflect"
          :disabled="!writable"
          @update:model-value="emit('policy', { auto_deflect: $event })"
        >
          {{ t('autoDeflectLabel') }}
        </UiCheckbox>
        <UiCheckbox
          :model-value="policy.auto_detach_overload"
          :disabled="!writable"
          @update:model-value="emit('policy', { auto_detach_overload: $event })"
        >
          {{ t('autoDetachLabel') }}
        </UiCheckbox>
      </div>

      <div v-if="hazard?.recent_events.length" class="subblock">
        <div class="subblock-title">{{ t('recentHazardsHeading') }}</div>
        <ul class="compact-list">
          <li v-for="(ev, idx) in hazard.recent_events.slice().reverse()" :key="idx">
            <span>
              {{ ev.edition ? ev.edition.name[locale] : t(`hazardEvent_${ev.kind}`) }}
              · T+ {{ (ev.t_sim_s / SIM_SECONDS_PER_YEAR).toFixed(1) }} {{ t('simYearUnit') }}
              <template v-if="ev.node_id"> · {{ ev.node_id }}</template>
              <template v-if="ev.freight_spent_t !== undefined"> · -{{ ev.freight_spent_t.toFixed(1) }} t</template>
              <template v-if="ev.sdi_added"> · SDI +{{ ev.sdi_added.toFixed(1) }}%</template>
              <template v-if="ev.repair_years"> · +{{ ev.repair_years }} {{ t('simYearUnit') }}</template>
              <template v-if="ev.duration_years"> · {{ ev.duration_years }} {{ t('simYearUnit') }}</template>
            </span>
            <p v-if="ev.edition" class="meta-line">{{ ev.edition.description[locale] }}</p>
          </li>
        </ul>
      </div>
    </template>

    <!-- Stability & SDI Diagnostics -->
    <template v-else>
      <div class="metrics">
        <div><span>SDI</span><strong id="sdi-readout">{{ telemetry ? `${telemetry.sdi_total.toFixed(1)}%` : '—' }}</strong></div>
        <div><span>{{ t('stabilityRaw') }}</span><strong>{{ telemetry ? `${telemetry.sdi_raw.toFixed(1)}%` : '—' }}</strong></div>
        <div>
          <span>{{ t('stabilityDamping') }}</span>
          <strong>{{ telemetry ? `×${(extinct ? 0 : 1 - telemetry.sdi_total / 100).toFixed(3)}` : '—' }}</strong>
        </div>
      </div>

      <dl v-if="telemetry" id="sdi-breakdown" class="readouts">
        <div v-for="[field, key] in breakdownRows" :key="field">
          <dt>{{ t(key) }}</dt>
          <dd>{{ breakdownText(telemetry.sdi_breakdown[field]) }}</dd>
        </div>
      </dl>

      <p v-if="telemetry?.r_sync_ly != null" id="sdi-network" class="meta-line">
        {{ t('stabilitySpan') }} {{ telemetry.active_sync_span_ly.toFixed(2) }} / {{ telemetry.r_sync_ly.toFixed(2) }} LY
      </p>
      <p v-if="eventText" id="instability-event" class="warn-line">{{ eventText }}</p>
      <p id="sdi-note" class="meta-line">{{ t('stabilityDynamic') }}</p>

      <div v-if="previousExtinction" id="previous-extinction" class="subblock">
        <div class="subblock-title">
          {{ t('previousExtinction') }} · {{ t('civilizationGeneration') }} {{ previousExtinction.civ_gen }}
        </div>
        <p class="meta-line">
          {{ t(causeKeys[previousExtinction.report.cause]) }} · {{ simYears(previousExtinction.report.t_extinct_sim_s) }}
        </p>
      </div>
    </template>
  </div>
</template>
