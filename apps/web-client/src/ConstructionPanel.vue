<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  SIM_SECONDS_PER_YEAR, allocationPlanConfigSchema, constructionDimensions, evolutionDimensionSchema,
  isHomeFacility, FACILITY_REFERENCE_T, FREIGHT_T_PER_YEAR, installedCapacity, islandPowerCapacity, storageRating, facilityNominalMs, engineeringLoad, engineeringSupply, workingSeconds,
  civilizationCapabilities, speciesAims, programmeKitTonnes, MAX_PROGRAMME_YEARS, type SpeciesAim, type CivilizationCapability,
  type AllocationPlanConfig, type ArchivedExtinction, type EvolutionDimension, type SeatCommandEnvelope, type SeatViewProjection,
} from '@stars/contracts';
import { HOME_DEFENSE_PLAN_ID, STARTER_PLAN_ID, starterPlan } from '@stars/client-core';
import type { TranslationKey } from '@stars/i18n';
import { UiField, UiRadioList, UiSelect, type UiRadioOption, type UiSelectOption } from './ui/index.js';

type Action = SeatCommandEnvelope['action'];
type PlanItem = AllocationPlanConfig['items'][number];
type DraftRow = { id: number; dimension: EvolutionDimension; target: string; minimum: string; mass: string };

const props = withDefaults(defineProps<{
  subTab?: 'queue' | 'capabilities' | 'plan' | 'stability';
  view?: SeatViewProjection;
  online: boolean;
  writable: boolean;
  canRestart: boolean;
  restartDisabled: boolean;
  previousExtinction?: ArchivedExtinction;
  t: (key: TranslationKey) => string;
  send: (action: Action) => Promise<boolean>;
}>(), {
  subTab: 'queue',
});

const emit = defineEmits<{ restart: [] }>();
const confirmRestart = ref(false);
const telemetry = computed(() => props.view?.['self.telemetry']);
const energyBalance = computed(() => telemetry.value?.energy_balance);
function energyQuantity(amount: number, unit: 'W' | 'Wh') {
  const prefixes = ['', 'k', 'M', 'G', 'T', 'P', 'E'];
  const index = Math.min(prefixes.length - 1, Math.max(0, Math.floor(Math.log10(amount || 1) / 3)));
  return (amount / 1000 ** index).toLocaleString(undefined, {maximumSignificantDigits: 4}) + ' ' + prefixes[index] + unit;
}
const species = computed(() => telemetry.value?.species);
const facilities = computed(() => telemetry.value?.home_facilities);
const availableDimensions = computed(() => constructionDimensions(facilities.value));
const dimensionRadioOptions = computed<UiRadioOption<EvolutionDimension>[]>(() =>
  availableDimensions.value.map(option => {
    let meta = '—';
    if (isHomeFacility(option)) {
      meta = `${FACILITY_REFERENCE_T} t`;
    } else {
      const est = telemetry.value?.construction_estimates?.find(e => e.dimension === option);
      if (est) {
        meta = `Lv.${est.target_level} · ${
          est.material_cost_t !== undefined
            ? `${est.material_cost_t} t`
            : `${est.point_cost} ${props.t('pointUnit')}`
        }`;
      }
    }
    return { value: option, label: props.t(dimensionKey(option)), meta };
  }),
);
const dimensionSelectOptions = computed<UiSelectOption<EvolutionDimension>[]>(() =>
  availableDimensions.value.map(option => ({ value: option, label: props.t(dimensionKey(option)) })),
);
const capabilitySelectOptions = computed<UiSelectOption<CivilizationCapability>[]>(() =>
  civilizationCapabilities.map(name => ({ value: name, label: props.t(name) })),
);
const capability = ref<CivilizationCapability>('energy');
const investment = ref('');
const amount = computed(() => Number(investment.value));
const canInvest = computed(() => props.writable && Number.isFinite(amount.value) && amount.value > 0 && amount.value <= (telemetry.value?.evo_points_avail ?? 0));
async function invest() {
  if (canInvest.value && await submit({ type: 'invest_capability', capability: capability.value, points: amount.value })) investment.value = '';
}
const death = computed(() => props.view?.['extinction.report']);
const queue = computed(() => telemetry.value?.build_queue ?? []);
const plan = computed(() => telemetry.value?.allocation_plan);
const active = computed(() => telemetry.value?.active_construction);
const supply = computed(() => telemetry.value?.construction_supply);
const spares = computed(() => telemetry.value?.home_grid?.spares);
const storage = computed(() => telemetry.value?.home_grid?.storage);
const chargeInput = ref('');
watch(() => storage.value?.charge_fraction, fraction => { chargeInput.value = fraction === undefined ? '' : String(fraction * 100); }, { immediate: true });
const chargeFraction = computed(() => Number(chargeInput.value) / 100);
const canSetCharge = computed(() => props.writable && chargeInput.value.trim() !== '' && chargeFraction.value >= 0 && chargeFraction.value <= 1);
function applyCharge() {
  if (canSetCharge.value) void submit({ type: 'set_storage_charge', fraction: chargeFraction.value });
}
const freeStock = computed(() => props.view?.['self.network'].home_freight?.stock ?? 0);
const programme = computed(() => telemetry.value?.species_programme);
const programmeAim = ref<SpeciesAim>('independent_living');
const aimOptions = computed(() => speciesAims.map(value => ({value,label:props.t(value)})));
const participants = ref<number | string>(10);
const participantCount = computed(() => Number(participants.value));
const programmeYears = ref<number | string>(1);
const term = computed(() => Number(programmeYears.value));
const validTerm = computed(() => Number.isSafeInteger(term.value) && term.value >= 1 && term.value <= MAX_PROGRAMME_YEARS);
const kitCost = computed(() => programmeKitTonnes(participantCount.value,term.value));
const validCount = computed(() => Number.isSafeInteger(participantCount.value) && participantCount.value > 0);
const canStartProgramme = computed(() => props.writable && programme.value && !programme.value.active &&
  validCount.value && validTerm.value && kitCost.value <= freeStock.value);
function startProgramme() {
  if (canStartProgramme.value) void submit({type:'start_species_programme',aim:programmeAim.value,participants:participantCount.value,years:term.value});
}
const depotCapacity = computed(() => props.view?.['self.network'].home_freight?.capacity_t);
const partsInput = ref('');
const partsTonnes = computed(() => Number(partsInput.value));
const validParts = computed(() => props.writable && Number.isFinite(partsTonnes.value) && partsTonnes.value > 0);
async function moveParts(direction: 1 | -1) {
  const available = direction === 1 ? freeStock.value : spares.value?.reserved_t ?? 0;
  if (validParts.value && partsTonnes.value <= available && await submit({ type: 'transfer_repair_parts', tonnes: direction * partsTonnes.value })) partsInput.value = '';
}
const powerPercent = ref('');
const industryPercent = ref('');
watch(() => [supply.value?.power, supply.value?.industry] as const, ([power, industry], previous) => {
  if (power !== undefined && power !== previous?.[0]) powerPercent.value = String(100 * power);
  if (industry !== undefined && industry !== previous?.[1]) industryPercent.value = String(100 * industry);
}, { immediate: true });
const validSupply = computed(() => [powerPercent.value, industryPercent.value].every(text =>
  text.trim() !== '' && Number.isFinite(Number(text)) && Number(text) >= 0 && Number(text) <= 100));
function applySupply() {
  if (validSupply.value) void submit({ type: 'set_construction_supply', power: Number(powerPercent.value) / 100, industry: Number(industryPercent.value) / 100 });
}
const tech = ['obs', 'beacon', 'stealth', 'strike', 'persist'] as const;
const breakdown = [
  ['involution', 'sdiDensity'], ['concentration', 'sdiConcentration'], ['colony', 'sdiColony'],
  ['lag', 'sdiLag'], ['technology', 'sdiTech'], ['pulse', 'sdiPulse'], ['fixed', 'sdiFixed'],
  ['heat_overload', 'sdiHeatOverload'], ['overlap_arrived', 'sdiOverlap'],
] as const;
const dimensionKey = (dim: EvolutionDimension): TranslationKey => dim === 'persist' ? 'persistTech' : dim;
const simYears = (seconds: number) => `${(seconds / SIM_SECONDS_PER_YEAR).toFixed(2)} ${props.t('simulationYears')}`;
const causeKeys: Record<ArchivedExtinction['report']['cause'], TranslationKey> = {
  ColdWar_SelfDestruct: 'extinctionColdWar', SDI_System_Collapse: 'extinctionCollapse',
  B1a_AsteroidSwarm: 'extinctionB1a', B1b_Extinction_Impact: 'extinctionB1b',
  B2_CoreUpheaval: 'extinctionB2', B4_Supernova: 'extinctionB4', strike: 'extinctionStrike',
};
const deathCause = (cause: ArchivedExtinction['report']['cause']) => props.t(causeKeys[cause]);
const breakdownText = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(1)} ${props.t('percentagePoints')}`;
const numericDraft = (event: Event) => {
  const input = event.target as HTMLInputElement;
  return input.validity.badInput ? 'NaN' : input.value;
};
const instabilityKeys = {
  local_crisis: 'instabilityCrisis', secession: 'instabilitySecession', shield: 'instabilityShield',
  a1_autonomy: 'instabilityA1', a2_leak: 'instabilityA2', a3_lockup: 'instabilityA3',
  core_handover: 'instabilityHandover', b2_flare: 'instabilityB2', b3_storm: 'instabilityB3',
  b4_blast: 'instabilityB4', boundary_contact: 'instabilityOverlap', berserker_contained: 'instabilityBerserker',
} as const;
const eventText = computed(() => {
  const instability = telemetry.value?.instability;
  const event = instability?.last_event;
  const parts: string[] = [];
  if (event) {
    const key = instabilityKeys[event.kind];
    parts.push(`${props.t(key)} · ${simYears(event.t_sim_s)}`);
    if (event.node_id) parts.push(event.node_id);
    if (event.k_lost !== undefined) parts.push(`K −${event.k_lost.toFixed(3)}`);
  }
  if (instability?.shield_available) parts.push(props.t('shieldAvailable'));
  return parts.join(' · ');
});
const dimension = ref<EvolutionDimension>(evolutionDimensionSchema.options[0]);
const facilityMass = ref(String(FACILITY_REFERENCE_T));
const estimate = computed(() => {
  const next = telemetry.value?.construction_estimates?.find(item => item.dimension === dimension.value);
  if (!next || !isHomeFacility(dimension.value)) return next;
  const site = facilities.value;
  const allocation = supply.value;
  const view = props.view;
  const tonnesVal = Number(facilityMass.value);
  if (!site || !allocation || !view || !Number.isFinite(tonnesVal) || tonnesVal <= 0) return;
  const nominal = facilityNominalMs(tonnesVal, site.labor);
  const now = Math.round(view.t_sim_s * 1000);
  if (!Number.isSafeInteger(now + nominal)) return;
  const { work_rate, power_ratio, industry_ratio } = engineeringSupply(allocation.power * site.power_capacity, allocation.industry * site.industry_capacity, engineeringLoad(tonnesVal));
  return {
    ...next, power_ratio, industry_ratio, material_cost_t: tonnesVal,
    material_shortage_t: Math.max(0, tonnesVal - (view['self.network'].home_freight?.stock ?? 0)),
    nominal_sim_s: nominal / 1000, working_sim_s: workingSeconds(nominal, work_rate, now),
  };
});
const capacityAfterBuild = computed(() => {
  const project = dimension.value;
  if (!facilities.value || !estimate.value || !isHomeFacility(project)) return;
  const capacity = telemetry.value?.capability_points;
  const extra = Number(facilityMass.value);
  const site = facilities.value;
  if (project === 'energy_storage' || project === 'extractor') return;
  if (project === 'island_power') return islandPowerCapacity((site.island_power?.installed_t ?? 0) + extra, capacity?.energy);
  if (project === 'workshop') return installedCapacity(site.workshop.installed_t + extra, capacity?.industry);
  return installedCapacity(site.power_plant.installed_t + extra, capacity?.energy) + (telemetry.value?.home_grid?.independent_capacity ?? 0);
});
function enqueue() {
  if (isHomeFacility(dimension.value) && !estimate.value) return;
  void submit({
    type: 'allocate_evolution_point', dimension: dimension.value, queue_op: 'enqueue',
    ...(isHomeFacility(dimension.value) && { unit_mass_t: Number(facilityMass.value) }),
  });
}
const message = ref<TranslationKey>();
const draft = ref<DraftRow[]>([]);
const dirty = ref(false);
const starterAction = computed(() => props.online && !dirty.value ? starterPlan(props.view) : undefined);
const homeDefenseAction = computed(() => props.online && !dirty.value ? starterPlan(props.view, HOME_DEFENSE_PLAN_ID) : undefined);
const planTitle = computed(() => {
  if (plan.value?.template_id === HOME_DEFENSE_PLAN_ID) return 'homeDefenseTitle';
  return plan.value?.template_id === STARTER_PLAN_ID ? 'starterPlanTitle' : 'allocationPlan';
});
let nextRow = 0;

function loadDraft() {
  draft.value = (plan.value?.items ?? []).map(item => ({
    id: nextRow++, dimension: item.dimension,
    target: item.target_level?.toString() ?? '', minimum: item.min_k?.toString() ?? '', mass: String(item.unit_mass_t ?? FACILITY_REFERENCE_T),
  }));
  dirty.value = false;
}
watch(() => JSON.stringify(plan.value?.items ?? []), () => { if (!dirty.value) loadDraft(); }, { immediate: true });
function addStep() {
  if (draft.value.length >= 20) return;
  draft.value.push({ id: nextRow++, dimension: 'persist', target: '', minimum: '', mass: String(FACILITY_REFERENCE_T) });
  dirty.value = true;
}
function removeStep(index: number) {
  draft.value.splice(index, 1);
  dirty.value = true;
}
async function submit(action: Action) {
  if (!props.writable) return false;
  message.value = undefined;
  const accepted = await props.send(action);
  message.value = accepted ? 'commandApplied' : 'requestFailed';
  return accepted;
}
async function applyPlan() {
  const items: PlanItem[] = draft.value.map(row => ({
    dimension: row.dimension,
    ...(isHomeFacility(row.dimension) && { unit_mass_t: Number(row.mass) }),
    ...(!isHomeFacility(row.dimension) && row.target !== '' && { target_level: Number(row.target) }),
    ...(row.minimum === '' ? {} : { min_k: Number(row.minimum) }),
  }));
  const config = allocationPlanConfigSchema.safeParse({ enabled: true, items });
  if (!config.success) {
    message.value = 'invalidPlan';
    return;
  }
  if (await submit({ type: 'configure_allocation_plan', ...config.data })) dirty.value = false;
}
function togglePlan() {
  const current = plan.value;
  if (!current) return;
  void submit({
    type: 'configure_allocation_plan', enabled: !current.enabled, items: current.items,
    ...(current.template_id ? { template_id: current.template_id } : {}),
  });
}
</script>

<template>
  <div id="construction-panel" class="hud-section">
    <p v-if="!online && !death?.extinct" id="construction-note" class="meta-line">{{ t('constructionOffline') }}</p>

    <section v-if="death?.extinct" id="extinction-report" class="extinction-report">
      <div role="status">
        <h3>{{ t('civilizationExtinct') }}</h3>
        <p id="extinction-cause">{{ deathCause(death.cause) }} · {{ simYears(death.t_extinct_sim_s) }}</p>
        <p>{{ t('extinctionConsequences') }}</p>
        <p v-if="death.physical_remnants === 'gw_monument_lv4'"><strong>{{ t('remnantMonument') }}</strong></p>
        <div v-if="death.posthumous_callbacks.length" class="posthumous-callbacks">
          <h4>{{ t('posthumousHeading') }}</h4>
          <ul>
            <li v-for="cb in death.posthumous_callbacks" :key="cb.event_id">
              +{{ cb.arrive_offset_sim_yr.toFixed(1) }} {{ t('simulationYears') }} · {{ cb.band.toUpperCase() }} ({{ cb.strength_tier }}) · {{ t(cb.coeval ? 'posthumousCoeval' : 'posthumousAfterborn') }}
            </li>
          </ul>
        </div>
      </div>
      <template v-if="canRestart">
        <button v-if="!confirmRestart" type="button" class="primary" :disabled="restartDisabled" @click="confirmRestart = true">{{ t('startNewCivilization') }}</button>
        <div v-else class="coordination-actions">
          <button type="button" class="primary" :disabled="restartDisabled" @click="emit('restart')">{{ t('confirmNewCivilization') }}</button>
          <button type="button" :disabled="restartDisabled" @click="confirmRestart = false">{{ t('cancelRestart') }}</button>
        </div>
      </template>
    </section>

    <!-- Sub-Tab 1: Build Queue & Project Enqueue -->
    <template v-if="subTab === 'queue'">
      <div class="metrics">
        <div><span>{{ t('points') }}</span><strong id="evo-points">{{ telemetry?.evo_points_avail.toFixed(2) ?? '—' }}</strong></div>
        <div><span>{{ t('pointRate') }}</span><strong id="evo-rate">{{ telemetry?.v_e_rate_per_real_h.toFixed(2) ?? '—' }}</strong></div>
        <div><span>{{ t('worlds') }}</span><strong id="world-count">{{ telemetry ? `${telemetry.n_worlds} / 4` : '—' }}</strong></div>
      </div>

      <div class="active-work">
        <span>{{ t('activeWork') }}</span>
        <strong id="active-work">
          {{ active ? t(dimensionKey(active.dimension)) : t('idleWork') }}
          <template v-if="active"> · {{ isHomeFacility(active.dimension) ? `${active.unit_mass_t ?? FACILITY_REFERENCE_T} t` : `${t('level')} ${active.target_level}` }}</template>
          <template v-if="active"> · {{ active.rem_real_s === null ? t(supply?.work_rate === 0 ? 'workPaused' : 'workEtaUnknown') : `${(active.rem_real_s / 60).toFixed(1)} ${t('realMinutes')}` }}</template>
        </strong>
        <div v-if="active?.progress !== undefined" class="progress-bar"><span :style="{ width: `${Math.min(100, 100 * active.progress)}%` }"></span></div>
      </div>

      <form id="build-form" class="subblock stack-form" @submit.prevent="enqueue">
        <div class="subblock-title">{{ t('buildProject') }}</div>
        <UiRadioList id="build-dimension" v-model="dimension" :options="dimensionRadioOptions"
          :aria-label="t('buildProject')" :disabled="!writable" />
        <label v-if="isHomeFacility(dimension)" class="field-label">
          <span>{{ t('facilityMass') }}</span>
          <input type="number" min="0" step="any" required :disabled="!writable" :value="facilityMass" @input="facilityMass = numericDraft($event)" />
        </label>
        <p v-if="estimate" class="meta-line">
          <template v-if="!isHomeFacility(dimension)">{{ t('level') }} {{ estimate.target_level }} · </template>
          <template v-if="estimate.material_cost_t !== undefined">{{ t('projectMaterials') }} {{ estimate.material_cost_t }} t</template>
          <template v-else>{{ t('projectCost') }} {{ estimate.point_cost }}</template> ·
          {{ t('netBuildTime') }} {{ estimate.working_sim_s === null ? t(supply?.work_rate === 0 ? 'waiting_supply' : 'workEtaUnknown') : simYears(estimate.working_sim_s) }}
        </p>
        <p v-else-if="telemetry?.construction_estimates && !isHomeFacility(dimension)" class="meta-line">{{ t('allProjectsScheduled') }}</p>
        <p v-if="capacityAfterBuild !== undefined" class="meta-line">{{ t('capacityAfterBuild') }} · {{ t(dimension === 'island_power' ? 'independentCapacity' : dimension === 'power_plant' ? 'normalPowerCapacity' : 'homeIndustryCapacity') }} ×{{ capacityAfterBuild.toLocaleString(undefined, { maximumSignificantDigits: 5 }) }}</p>
        <p v-if="dimension === 'energy_storage' && estimate && storage" class="meta-line">{{ t('capacityAfterBuild') }} · {{ storageRating((facilities?.energy_storage?.installed_t ?? 0) + Number(facilityMass)).capacity.toLocaleString() }} {{ t('powerYears') }}</p>
        <p v-if="dimension === 'extractor' && estimate" class="meta-line">{{ t('extractionCapacity') }} · {{ (FREIGHT_T_PER_YEAR * installedCapacity((facilities?.extractor?.installed_t ?? 0) + Number(facilityMass))).toLocaleString() }} {{ t('tonnesPerYear') }}</p>
        <p v-if="estimate?.material_shortage_t" class="warn-line">
          {{ t('freightShortage') }} {{ estimate.material_shortage_t.toLocaleString(undefined, { maximumSignificantDigits: 5 }) }} t
          <template v-if="estimate.material_cost_t !== undefined && depotCapacity !== undefined && estimate.material_cost_t > depotCapacity"> · {{ t('exceedsDepotCapacity') }}</template>
        </p>
        <button id="build-enqueue" type="submit" class="primary" :disabled="!writable || queue.length >= 5 || (!!telemetry?.construction_estimates && !estimate)">{{ t('enqueue') }}</button>
      </form>

      <div class="subblock">
        <div class="build-list-heading">
          <span class="subblock-title">{{ t('buildQueue') }}</span>
          <span id="queue-count" class="eyebrow">{{ queue.length }} / 5</span>
        </div>
        <ol id="build-queue" class="compact-list">
          <li v-if="!queue.length" class="meta-line">{{ t('emptyQueue') }}</li>
          <li v-for="(item, index) in queue" :key="index">
            <span>
              {{ t(dimensionKey(item.dimension)) }}<template v-if="isHomeFacility(item.dimension)"> · {{ item.unit_mass_t ?? FACILITY_REFERENCE_T }} t</template>
              <small>{{ t(item.status) }}<template v-if="item.material_shortage_t"> · {{ t('freightShortage') }} {{ item.material_shortage_t.toLocaleString(undefined, { maximumSignificantDigits: 5 }) }} t</template></small>
            </span>
            <button type="button" class="btn-xs" :disabled="!writable" :aria-label="`${t('removeItem')} ${index + 1} · ${t(dimensionKey(item.dimension))}`"
              @click="submit({ type: 'allocate_evolution_point', dimension: item.dimension, queue_op: 'remove_at', queue_index: index })">{{ t('removeItem') }}</button>
          </li>
        </ol>
      </div>
    </template>

    <!-- Sub-Tab 2: 6 Capabilities, Supply Split, Storage & Repair Spares -->
    <template v-else-if="subTab === 'capabilities'">
      <p id="growth-readout" class="meta-line">{{ telemetry ? `${t('kValue')} ${telemetry.k_value?.toFixed(4) ?? '—'} · ${t(telemetry.stage)}` : '—' }}</p>
      <div v-if="energyBalance" class="subblock">
        <div class="subblock-title">{{ t('energyBalance') }}</div>
        <dl class="readouts compact-readouts">
          <div><dt>{{ t('energyGenerated') }}</dt><dd>{{ energyQuantity(energyBalance.generated_w, 'W') }}</dd></div>
          <template v-if="energyBalance.habitat">
            <div><dt>{{ t('habitatResidents') }}</dt><dd>{{ energyBalance.habitat.residents.toLocaleString() }}</dd></div>
            <div><dt>{{ t('habitatAmbient') }}</dt><dd>{{ energyBalance.habitat.ambient_k }} K</dd></div>
            <div><dt>{{ t('habitatEnergy') }}</dt><dd>{{ energyQuantity(energyBalance.habitat.supplied_w, 'W') }}</dd></div>
            <div v-if="energyBalance.habitat.supplied_w < energyBalance.habitat.required_w"><dt>{{ t('habitatShortfall') }}</dt><dd>{{ energyQuantity(energyBalance.habitat.required_w - energyBalance.habitat.supplied_w, 'W') }}</dd></div>
          </template>
          <div><dt>{{ t('energyProduction') }}</dt><dd>{{ energyQuantity(energyBalance.production_w, 'W') }}</dd></div>
          <div><dt>{{ t('energyUnused') }}</dt><dd>{{ energyQuantity(energyBalance.unused_w, 'W') }}</dd></div>
          <template v-if="energyBalance.capacity_wh > 0">
            <div><dt>{{ t('storedEnergy') }}</dt><dd>{{ energyQuantity(energyBalance.stored_wh, 'Wh') }} / {{ energyQuantity(energyBalance.capacity_wh, 'Wh') }}</dd></div>
            <div><dt>{{ t(energyBalance.discharging_w > 0 ? 'dischargeRate' : 'chargeRate') }}</dt><dd>{{ energyQuantity(energyBalance.discharging_w || energyBalance.charging_w, 'W') }}</dd></div>
            <div v-if="energyBalance.discharging_w > 0"><dt>{{ t('storageRuntime') }}</dt><dd>{{ (energyBalance.stored_wh / energyBalance.discharging_w).toLocaleString(undefined, {maximumSignificantDigits: 3}) }} h</dd></div>
          </template>
        </dl>
      </div>
      <p v-else-if="telemetry?.local_power" class="meta-line">{{ t('localPowerUse') }} {{ telemetry.local_power.used_w.toExponential(3) }} W · {{ t('localPowerAvailable') }} {{ telemetry.local_power.available_w.toExponential(3) }} W</p>
      <p id="tech-levels" class="chip-row">{{ telemetry ? tech.map(key => `${t(dimensionKey(key))} Lv.${telemetry!.tech_levels_5[key]}`).join(' · ') : '—' }}</p>

      <div v-if="telemetry?.point_production" class="subblock">
        <div class="subblock-title">{{ t('productionFactors') }} · {{ telemetry.v_e_rate_per_sim_yr.toPrecision(4) }} {{ t('pointsPerYear') }}</div>
        <dl class="readouts compact-readouts">
          <div><dt>{{ t('productionReference') }}</dt><dd>{{ telemetry.point_production.reference_per_year.toPrecision(4) }}</dd></div>
          <div v-for="factor in (['local', 'stability', 'fluctuation'] as const)" :key="factor">
            <dt>{{ t(`production_${factor}`) }}</dt><dd>×{{ telemetry.point_production[factor].toFixed(3) }}</dd>
          </div>
        </dl>
      </div>

      <div v-if="species" class="subblock">
        <div class="subblock-title">{{ t('speciesProfile') }} · G{{ view?.civ_gen }}</div>
        <dl class="readouts">
          <div><dt>{{ t('speciesOrigin') }}</dt><dd>{{ species.origin_node_id }}</dd></div>
          <div><dt>{{ t('nativeMedium') }}</dt><dd>{{ t(species.native_medium === 'water' ? 'aquaticHabitat' : 'airHabitat') }}</dd></div>
          <div><dt>{{ t('nativeTemperature') }}</dt><dd>{{ species.habitat_temperature_k }} K</dd></div>
          <div><dt>{{ t('comfortRange') }}</dt><dd>{{ species.comfort_min_k }}–{{ species.comfort_max_k }} K</dd></div>
          <div><dt>{{ t('individualMetabolism') }}</dt><dd>{{ species.metabolic_power_w }} W</dd></div>
          <div><dt>{{ t('generationInterval') }}</dt><dd>{{ species.generation_years }} {{ t('simYearUnit') }}</dd></div>
        </dl>
      </div>

      <div v-if="programme" class="subblock">
        <div class="subblock-title">{{ t('speciesProgramme') }}</div>
        <dl class="readouts compact-readouts">
          <div v-for="aim in speciesAims" :key="aim">
            <dt>{{ t(aim) }}</dt><dd>{{ programme.service_years[aim].toLocaleString(undefined, {maximumFractionDigits: 2}) }} {{ t('personYears') }}</dd>
          </div>
        </dl>
        <p v-if="programme.active" class="meta-line" role="status">
          {{ t(programme.active.aim) }} · {{ t('participantsLabel') }} {{ programme.active.participants }}
          · {{ t('programmeRemaining') }} {{ simYears(programme.active.remaining_sim_s) }}
        </p>
        <form v-else class="stack-form" @submit.prevent="startProgramme">
          <div class="form-row-2">
            <UiField :label="t('programmeAim')">
              <UiSelect v-model="programmeAim" :options="aimOptions" :label="t('programmeAim')" :disabled="!writable" />
            </UiField>
            <label class="field-label"><span>{{ t('participantsLabel') }}</span>
              <input v-model="participants" type="number" required min="1" step="1" :disabled="!writable" />
            </label>
          </div>
          <label class="field-label"><span>{{ t('programmeDuration') }}</span>
            <input v-model="programmeYears" type="number" required min="1" step="1" :max="MAX_PROGRAMME_YEARS" :disabled="!writable" />
          </label>
          <p class="meta-line">{{ t('programmeKits') }} {{ validCount && validTerm ? kitCost.toLocaleString() : '—' }} t / {{ freeStock.toLocaleString(undefined, {maximumFractionDigits: 2}) }} t</p>
          <button type="submit" :disabled="!canStartProgramme">{{ t('startProgramme') }}</button>
        </form>
      </div>

      <div v-if="telemetry?.capability_points" class="subblock">
        <div class="subblock-title">{{ t('capabilityInvestments') }}</div>
        <dl class="readouts grid-readouts">
          <div v-for="name in civilizationCapabilities" :key="name"><dt>{{ t(name) }}</dt><dd>{{ telemetry.capability_points[name] }}</dd></div>
        </dl>
        <form class="stack-form" @submit.prevent="invest">
          <div class="form-row-2">
            <UiField :label="t('capabilityChoice')">
              <UiSelect v-model="capability" :label="t('capabilityChoice')" :options="capabilitySelectOptions" :disabled="!writable" />
            </UiField>
            <label class="field-label">
              <span>{{ t('investmentAmount') }}</span>
              <input type="number" step="any" min="0" :max="telemetry.evo_points_avail" :value="investment"
                :disabled="!writable" @input="investment = numericDraft($event)" />
            </label>
          </div>
          <p class="meta-line">{{ t(`effect_${capability}`) }}</p>
          <button type="submit" class="primary" :disabled="!canInvest">{{ t('investPoints') }}</button>
        </form>
      </div>

      <div v-if="supply" class="subblock">
        <div class="subblock-title">{{ t('constructionSupply') }} · {{ (100 * supply.work_rate).toFixed(1) }}%</div>
        <p v-if="facilities" class="meta-line">{{ t('homePowerCapacity') }} ×{{ facilities.power_capacity.toLocaleString() }} · {{ t('homeIndustryCapacity') }} ×{{ facilities.industry_capacity.toLocaleString() }}</p>
        <form class="stack-form" @submit.prevent="applySupply">
          <div class="form-row-2">
            <label class="field-label"><span>{{ t('allocatedPower') }}</span><input type="number" min="0" max="100" step="any" required :value="powerPercent" :disabled="!writable" @input="powerPercent = numericDraft($event)" /></label>
            <label class="field-label"><span>{{ t('allocatedIndustry') }}</span><input type="number" min="0" max="100" step="any" required :value="industryPercent" :disabled="!writable" @input="industryPercent = numericDraft($event)" /></label>
          </div>
          <button type="submit" :disabled="!writable || !validSupply">{{ t('applySupply') }}</button>
        </form>
      </div>

      <div v-if="storage && storage.capacity_power_years > 0" class="subblock">
        <div class="subblock-title">{{ t('energy_storage') }}<template v-if="!energyBalance"> · {{ storage.stored_power_years.toLocaleString() }} / {{ storage.capacity_power_years.toLocaleString() }} {{ t('powerYears') }}</template></div>
        <form class="inline-form" @submit.prevent="applyCharge">
          <label class="field-label"><span>{{ t('chargeBudget') }}</span><input type="number" min="0" max="100" step="any" required :disabled="!writable" :value="chargeInput" @input="chargeInput = numericDraft($event)" /></label>
          <button type="submit" :disabled="!canSetCharge">{{ t('saveCharge') }}</button>
        </form>
      </div>

      <div v-if="spares" class="subblock">
        <div class="subblock-title">{{ t('repairStores') }} · {{ spares.reserved_t.toLocaleString() }} t</div>
        <p class="meta-line">{{ t('repairFreightAvailable') }} {{ freeStock.toLocaleString() }} t · {{ t('partsPerImpact') }} {{ spares.required_per_impact_t }} t</p>
        <form class="stack-form" @submit.prevent="moveParts(1)">
          <label class="field-label"><span>{{ t('transferPartsAmount') }}</span><input type="number" step="any" min="0" required :disabled="!writable" :value="partsInput" @input="partsInput = numericDraft($event)" /></label>
          <div class="coordination-actions">
            <button type="submit" :disabled="!validParts || partsTonnes > freeStock">{{ t('sendRepairParts') }}</button>
            <button type="button" :disabled="!validParts || partsTonnes > spares.reserved_t" @click="moveParts(-1)">{{ t('returnRepairParts') }}</button>
          </div>
        </form>
      </div>
    </template>

    <!-- Sub-Tab 3: Long-Term Auto-Allocation Blueprint -->
    <template v-else-if="subTab === 'plan'">
      <div class="build-list-heading">
        <span class="subblock-title">{{ t(planTitle) }}</span>
        <span id="plan-state" class="eyebrow">{{ t(!plan?.items.length ? 'planEmpty' : plan.cursor_index === plan.items.length ? 'planCompleted' : plan.enabled ? 'planEnabled' : 'planPaused') }}</span>
      </div>

      <div v-if="homeDefenseAction || starterAction" class="subblock stack-form">
        <template v-if="homeDefenseAction">
          <p class="meta-line">{{ t('homeDefenseDescription') }}</p>
          <button id="activate-home-defense-plan" type="button" :disabled="!writable" @click="submit(homeDefenseAction)">{{ t('startHomeDefense') }}</button>
        </template>
        <template v-if="starterAction">
          <p class="meta-line">{{ t('starterPlanDescription') }}</p>
          <button id="activate-starter-plan" type="button" :disabled="!writable" @click="submit(starterAction)">{{ t('startStarterPlan') }}</button>
        </template>
      </div>

      <p id="plan-progress" class="meta-line">{{ t('planProgress') }} · {{ plan?.cursor_index ?? 0 }} / {{ plan?.items.length ?? 0 }}</p>
      <ol v-if="plan?.items.length" id="current-plan" class="compact-list">
        <li v-for="(item, index) in plan.items" :key="index"
          :class="{ 'plan-done': index < plan.cursor_index }" :aria-current="index === plan.cursor_index ? 'step' : undefined">
          <span>{{ t(dimensionKey(item.dimension)) }}<template v-if="isHomeFacility(item.dimension)"> · {{ item.unit_mass_t ?? FACILITY_REFERENCE_T }} t</template>{{ item.target_level === undefined ? '' : ` → Lv.${item.target_level}` }}{{ item.min_k === undefined ? '' : ` · K ≥ ${item.min_k}` }}</span>
        </li>
      </ol>
      <button id="plan-toggle" type="button" :disabled="!writable || !plan?.items.length || plan.cursor_index === plan.items.length" @click="togglePlan">{{ t(plan?.enabled ? 'pausePlan' : 'resumePlan') }}</button>

      <details id="plan-editor" class="subblock">
        <summary>{{ t('planDraft') }} ({{ draft.length }} / 20)</summary>
        <fieldset id="plan-fields" :disabled="!writable">
          <legend class="sr-only">{{ t('planDraft') }}</legend>
          <ol id="plan-steps" class="compact-list">
            <li v-for="(row, index) in draft" :key="row.id" class="plan-step-card">
              <UiSelect v-model="row.dimension" :options="dimensionSelectOptions"
                :aria-label="`${index + 1}. ${t('buildProject')}`" :disabled="!writable"
                @change="dirty = true" />
              <div class="form-row-2">
                <label v-if="isHomeFacility(row.dimension)" class="field-label"><span>{{ t('facilityMass') }}</span><input type="number" min="0" step="any" :value="row.mass" @input="row.mass = numericDraft($event); dirty = true" /></label>
                <label v-else class="field-label"><span>{{ t('targetLevel') }}</span><input type="number" min="1" max="4" step="1" :value="row.target" @input="row.target = numericDraft($event); dirty = true" /></label>
                <label class="field-label"><span>{{ t('minimumK') }}</span><input type="number" step="any" :value="row.minimum" @input="row.minimum = numericDraft($event); dirty = true" /></label>
              </div>
              <button type="button" class="btn-xs" @click="removeStep(index)">{{ t('removeItem') }}</button>
            </li>
          </ol>
          <div class="plan-actions">
            <button id="plan-add" type="button" :disabled="draft.length >= 20" @click="addStep">{{ t('addStep') }}</button>
            <button id="plan-load" type="button" @click="loadDraft">{{ t('loadPlan') }}</button>
            <button id="plan-apply" type="button" class="primary" @click="applyPlan">{{ t('applyPlan') }}</button>
          </div>
        </fieldset>
        <p id="plan-draft-status" class="meta-line">{{ t(dirty ? 'draftUnsaved' : 'draftReady') }}</p>
      </details>
    </template>

    <!-- Sub-Tab 4: Self-Destruct Index (SDI) & Stability Diagnostics -->
    <template v-else-if="subTab === 'stability'">
      <div class="metrics">
        <div><span>SDI</span><strong id="sdi-readout">{{ telemetry ? `${telemetry.sdi_total.toFixed(1)}%` : '—' }}</strong></div>
        <div><span>{{ t('stabilityRaw') }}</span><strong>{{ telemetry ? `${telemetry.sdi_raw.toFixed(1)}%` : '—' }}</strong></div>
        <div><span>{{ t('stabilityDamping') }}</span><strong>{{ telemetry ? `×${(death?.extinct ? 0 : 1 - telemetry.sdi_total / 100).toFixed(3)}` : '—' }}</strong></div>
      </div>

      <dl v-if="telemetry" id="sdi-breakdown" class="readouts">
        <div v-for="[field, key] in breakdown" :key="field">
          <dt>{{ t(key) }}</dt><dd>{{ breakdownText(telemetry.sdi_breakdown[field]) }}</dd>
        </div>
      </dl>

      <p v-if="telemetry?.r_sync_ly != null" id="sdi-network" class="meta-line">
        {{ t('stabilitySpan') }} {{ telemetry.active_sync_span_ly.toFixed(2) }} / {{ telemetry.r_sync_ly.toFixed(2) }} LY · U {{ telemetry.sdi_breakdown.lag_strain_u.toFixed(3) }}
      </p>
      <p v-if="eventText" id="instability-event" class="warn-line">{{ eventText }}</p>
      <p id="sdi-note" class="meta-line">{{ t(telemetry?.sdi_mode === 'dynamic' ? 'stabilityDynamic' : 'stabilityFixed') }}</p>

      <div v-if="previousExtinction" id="previous-extinction" class="subblock">
        <div class="subblock-title">{{ t('previousExtinction') }} · {{ t('civilizationGeneration') }} {{ previousExtinction.civ_gen }}</div>
        <p class="meta-line">{{ deathCause(previousExtinction.report.cause) }} · {{ simYears(previousExtinction.report.t_extinct_sim_s) }}</p>
      </div>
    </template>

    <p v-if="message" id="build-message" class="status-line" role="status">{{ t(message) }}</p>
  </div>
</template>
