<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  MIN_START_K, SIM_SECONDS_PER_YEAR, allocationPlanConfigSchema, constructionDimensions, evolutionDimensionSchema,
  isHomeFacility, FACILITY_REFERENCE_T, FREIGHT_T_PER_YEAR, installedCapacity, islandPowerCapacity, storageRating, facilityNominalMs, engineeringLoad, engineeringSupply, workingSeconds,
  civilizationCapabilities, type CivilizationCapability,
  type AllocationPlanConfig, type ArchivedExtinction, type EvolutionDimension, type SeatCommandEnvelope, type SeatViewProjection,
} from '@stars/contracts';
import { HOME_DEFENSE_PLAN_ID, STARTER_PLAN_ID, starterPlan } from '@stars/client-core';
import type { TranslationKey } from '@stars/i18n';

type Action = SeatCommandEnvelope['action'];
type PlanItem = AllocationPlanConfig['items'][number];
type DraftRow = { id: number; dimension: EvolutionDimension; target: string; minimum: string; mass:string };
const props = defineProps<{
  view?: SeatViewProjection;
  online: boolean;
  writable: boolean;
  canRestart: boolean;
  restartDisabled: boolean;
  previousExtinction?: ArchivedExtinction;
  t: (key: TranslationKey) => string;
  send: (action: Action) => Promise<boolean>;
}>();
const emit = defineEmits<{ restart: [] }>();
const confirmRestart = ref(false);
const telemetry = computed(() => props.view?.['self.telemetry']);
const facilities = computed(() => telemetry.value?.home_facilities);
const availableDimensions = computed(() => constructionDimensions(telemetry.value?.k_tier===undefined,facilities.value));
const capability = ref<CivilizationCapability>('energy');
const investment = ref('');
const amount = computed(() => Number(investment.value));
const canInvest = computed(() => props.writable && Number.isFinite(amount.value) && amount.value > 0 && amount.value <= (telemetry.value?.evo_points_avail ?? 0));
async function invest() {
  if (canInvest.value && await submit({type:'invest_capability',capability:capability.value,points:amount.value})) investment.value='';
}
const death = computed(() => props.view?.['extinction.report']);
const queue = computed(() => telemetry.value?.build_queue ?? []);
const plan = computed(() => telemetry.value?.allocation_plan);
const active = computed(() => telemetry.value?.active_construction);
const supply = computed(() => telemetry.value?.construction_supply);
const spares=computed(()=>telemetry.value?.home_grid?.spares);
const storage=computed(()=>telemetry.value?.home_grid?.storage);
const chargeInput=ref('');
watch(()=>storage.value?.charge_fraction,fraction=>{chargeInput.value=fraction===undefined?'':String(fraction*100);},{immediate:true});
const chargeFraction=computed(()=>Number(chargeInput.value)/100);
const canSetCharge=computed(()=>props.writable && chargeInput.value.trim()!=='' && chargeFraction.value>=0 && chargeFraction.value<=1);
function applyCharge() {
  if (canSetCharge.value) void submit({type:'set_storage_charge',fraction:chargeFraction.value});
}
const freeStock=computed(()=>props.view?.['self.network'].home_freight?.stock??0);
const depotCapacity=computed(()=>props.view?.['self.network'].home_freight?.capacity_t);
const partsInput=ref('');
const partsTonnes=computed(()=>Number(partsInput.value));
const validParts=computed(()=>props.writable && Number.isFinite(partsTonnes.value) && partsTonnes.value>0);
async function moveParts(direction:1|-1) {
  const available=direction===1 ? freeStock.value : spares.value?.reserved_t??0;
  if (validParts.value && partsTonnes.value<=available && await submit({type:'transfer_repair_parts',tonnes:direction*partsTonnes.value})) partsInput.value='';
}
const powerPercent = ref('');
const industryPercent = ref('');
watch(() => [supply.value?.power,supply.value?.industry] as const, ([power,industry],previous) => {
  if (power!==undefined && power!==previous?.[0]) powerPercent.value=String(100*power);
  if (industry!==undefined && industry!==previous?.[1]) industryPercent.value=String(100*industry);
}, {immediate:true});
const validSupply = computed(() => [powerPercent.value,industryPercent.value].every(text =>
  text.trim()!=='' && Number.isFinite(Number(text)) && Number(text)>=0 && Number(text)<=100));
function applySupply() {
  if (validSupply.value) void submit({type:'set_construction_supply',power:Number(powerPercent.value)/100,industry:Number(industryPercent.value)/100});
}
const tech = ['obs', 'beacon', 'stealth', 'strike', 'persist'] as const;
const breakdown = [
  ['involution', 'sdiDensity'], ['concentration', 'sdiConcentration'], ['colony', 'sdiColony'],
  ['lag', 'sdiLag'], ['tier_tech', 'sdiTech'], ['pulse', 'sdiPulse'], ['fixed', 'sdiFixed'],
  ['heat_overload', 'sdiHeatOverload'], ['overlap_arrived', 'sdiOverlap'],
] as const;
const dimensionKey = (dimension: EvolutionDimension): TranslationKey => dimension === 'persist' ? 'persistTech' : dimension;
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
const facilityMass=ref(String(FACILITY_REFERENCE_T));
const estimate = computed(() => {
  const next=telemetry.value?.construction_estimates?.find(item=>item.dimension===dimension.value);
  if (!next || !isHomeFacility(dimension.value)) return next;
  const site=facilities.value, allocation=supply.value, view=props.view;
  const tonnes=Number(facilityMass.value);
  if (!site || !allocation || !view || !Number.isFinite(tonnes) || tonnes<=0) return;
  const nominal=facilityNominalMs(tonnes,site.labor);
  const now=Math.round(view.t_sim_s*1000);
  if (!Number.isSafeInteger(now+nominal)) return;
  const {work_rate,power_ratio,industry_ratio}=engineeringSupply(allocation.power*site.power_capacity,allocation.industry*site.industry_capacity,engineeringLoad(tonnes));
  return {...next,power_ratio,industry_ratio,material_cost_t:tonnes,material_shortage_t:Math.max(0,tonnes-(view['self.network'].home_freight?.stock??0)),
    nominal_sim_s:nominal/1000,working_sim_s:workingSeconds(nominal,work_rate,now)};
});
const capacityAfterBuild=computed(()=>{
  const project=dimension.value;
  if (!facilities.value || !estimate.value || !isHomeFacility(project)) return;
  const capacity=telemetry.value?.capability_points;
  const extra=Number(facilityMass.value);
  const site=facilities.value;
  if (project==='energy_storage' || project==='extractor') return;
  if (project==='island_power') return islandPowerCapacity((site.island_power?.installed_t??0)+extra,capacity?.energy);
  if (project==='workshop') return installedCapacity(site.workshop.installed_t+extra,capacity?.industry);
  return installedCapacity(site.power_plant.installed_t+extra,capacity?.energy)+(telemetry.value?.home_grid?.independent_capacity??0);
});
function enqueue() {
  if (isHomeFacility(dimension.value) && !estimate.value) return;
  void submit({type:'allocate_evolution_point',dimension:dimension.value,queue_op:'enqueue',
    ...(isHomeFacility(dimension.value) && {unit_mass_t:Number(facilityMass.value)})});
}
const message = ref<TranslationKey>();
const draft = ref<DraftRow[]>([]);
const dirty = ref(false);
const starterAction = computed(() => props.online && !dirty.value ? starterPlan(props.view) : undefined);
const homeDefenseAction = computed(() => props.online && !dirty.value ? starterPlan(props.view,HOME_DEFENSE_PLAN_ID) : undefined);
const planTitle = computed(() => {
  if (plan.value?.template_id===HOME_DEFENSE_PLAN_ID) return 'homeDefenseTitle';
  return plan.value?.template_id===STARTER_PLAN_ID ? 'starterPlanTitle' : 'allocationPlan';
});
let nextRow = 0;

function loadDraft() {
  draft.value = (plan.value?.items ?? []).map(item => ({
    id: nextRow++, dimension: item.dimension,
    target: item.target_level?.toString() ?? '', minimum: item.min_k?.toString() ?? '',mass:String(item.unit_mass_t??FACILITY_REFERENCE_T),
  }));
  dirty.value = false;
}
watch(() => JSON.stringify(plan.value?.items ?? []), () => { if (!dirty.value) loadDraft(); }, { immediate: true });
function addStep() {
  if (draft.value.length >= 20) return;
  draft.value.push({ id: nextRow++, dimension: 'persist', target: '', minimum: '',mass:String(FACILITY_REFERENCE_T) });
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
    ...(isHomeFacility(row.dimension) && {unit_mass_t:Number(row.mass)}),
    ...(!isHomeFacility(row.dimension) && row.target!=='' && {target_level:Number(row.target)}),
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
  void submit({ type: 'configure_allocation_plan', enabled: !current.enabled, items: current.items,
    ...(current.template_id ? { template_id: current.template_id } : {}) });
}
</script>

<template>
  <section id="construction-panel" class="construction">
    <div class="construction-heading">
      <h2>{{ t('construction') }}</h2>
      <div class="eyebrow"><span v-if="online && view" id="civilization-generation">{{ t('civilizationGeneration') }} {{ view.civ_gen }}</span><span v-if="telemetry?.k_tier !== undefined" id="build-tier"> · TIER {{ telemetry.k_tier }}</span></div>
    </div>
    <p id="construction-note">{{ t(death?.extinct ? 'extinctionRecord' : online ? 'constructionOnline' : 'constructionOffline') }}</p>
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
        <button v-if="!confirmRestart" type="button" :disabled="restartDisabled" @click="confirmRestart = true">{{ t('startNewCivilization') }}</button>
        <div v-else class="restart-confirmation">
          <p>{{ t('restartDescription') }}</p>
          <button type="button" :disabled="restartDisabled" @click="emit('restart')">{{ t('confirmNewCivilization') }}</button>
          <button type="button" :disabled="restartDisabled" @click="confirmRestart = false">{{ t('cancelRestart') }}</button>
        </div>
      </template>
    </section>
    <details v-if="previousExtinction" id="previous-extinction" class="previous-extinction">
      <summary>{{ t('previousExtinction') }} · {{ t('civilizationGeneration') }} {{ previousExtinction.civ_gen }}</summary>
      <p>{{ deathCause(previousExtinction.report.cause) }} · {{ simYears(previousExtinction.report.t_extinct_sim_s) }}</p>
    </details>
    <div class="construction-columns">
      <div class="construction-work">
        <div class="build-metrics">
          <div><span>{{ t('points') }}</span><strong id="evo-points">{{ telemetry?.evo_points_avail.toFixed(3) ?? '—' }}</strong></div>
          <div><span>{{ t('pointRate') }}</span><strong id="evo-rate">{{ telemetry?.v_e_rate_per_real_h.toFixed(3) ?? '—' }}</strong></div>
          <div><span>{{ t('worlds') }}</span><strong id="world-count">{{ telemetry ? `${telemetry.n_worlds} / 4` : '—' }}</strong></div>
        </div>
        <p id="growth-readout">{{ telemetry ? `${t('kValue')} ${telemetry.k_value.toFixed(4)} / ${t('kLimit')} ${telemetry.k_max_confirmed.toFixed(4)} · ${t(telemetry.stage)}` : '—' }}</p>
        <details v-if="telemetry?.point_production">
          <summary>{{ t('productionFactors') }} · {{ telemetry.v_e_rate_per_sim_yr.toPrecision(4) }} {{ t('pointsPerYear') }}</summary>
          <dl class="readouts">
            <div><dt>{{ t('productionReference') }}</dt><dd>{{ telemetry.point_production.reference_per_year.toPrecision(4) }} {{ t('pointsPerYear') }}</dd></div>
            <div v-for="factor in (['local','stability','fluctuation'] as const)" :key="factor">
              <dt>{{ t(`production_${factor}`) }}</dt><dd>×{{ telemetry.point_production[factor].toFixed(3) }}</dd>
            </div>
          </dl>
        </details>
        <section v-if="telemetry?.capability_points" aria-labelledby="capability-title">
          <h3 id="capability-title">{{ t('capabilityInvestments') }}</h3>
          <dl class="readouts">
            <div v-for="name in civilizationCapabilities" :key="name"><dt>{{ t(name) }}</dt><dd>{{ telemetry.capability_points[name] }}</dd></div>
          </dl>
          <form @submit.prevent="invest">
            <label>{{ t('capabilityChoice') }} <select v-model="capability" :disabled="!writable">
              <option v-for="name in civilizationCapabilities" :key="name" :value="name">{{ t(name) }}</option>
            </select></label>
            <p>{{ t(`effect_${capability}`) }}</p>
            <label>{{ t('investmentAmount') }} <input type="number" step="any" min="0" :max="telemetry.evo_points_avail" :value="investment"
              :disabled="!writable" @input="investment = numericDraft($event)" /></label>
            <button type="submit" :disabled="!canInvest">{{ t('investPoints') }}</button>
          </form>
        </section>
        <details class="stability-panel">
          <summary id="sdi-readout">{{ t('stabilityIndex') }} · {{ telemetry ? `${telemetry.sdi_total.toFixed(1)}%` : '—' }}</summary>
          <p id="sdi-effect">{{ telemetry ? `${t('stabilityDamping')} ×${(death?.extinct ? 0 : 1 - telemetry.sdi_total / 100).toFixed(3)} · ${t('stabilityRaw')} ${telemetry.sdi_raw.toFixed(1)}%` : '—' }}</p>
          <dl v-if="telemetry" id="sdi-breakdown">
            <template v-for="[field, key] in breakdown" :key="field"><dt>{{ t(key) }}</dt><dd>{{ breakdownText(telemetry.sdi_breakdown[field]) }}</dd></template>
          </dl>
          <p id="sdi-network">{{ telemetry?.r_sync_ly != null ? `${t('stabilitySpan')} ${telemetry.active_sync_span_ly.toFixed(2)} / ${telemetry.r_sync_ly.toFixed(2)} ly · U ${telemetry.sdi_breakdown.lag_strain_u.toFixed(3)}` : '—' }}</p>
          <p id="sdi-note">{{ t(telemetry?.sdi_mode === 'dynamic' ? 'stabilityDynamic' : 'stabilityFixed') }}</p>
          <p id="instability-note">{{ t(telemetry?.instability.enabled ? 'instabilityEnabled' : 'instabilityDisabled') }}</p>
          <p id="instability-event">{{ eventText }}</p>
        </details>
        <p id="tech-levels">{{ telemetry ? tech.map(key => `${t(dimensionKey(key))} ${telemetry!.tech_levels_5[key]}`).join(' · ') : '—' }}</p>
        <details v-if="storage && storage.capacity_power_years>0">
          <summary>{{ t('energy_storage') }} · {{ t('storedEnergy') }} {{ storage.stored_power_years.toLocaleString() }} / {{ storage.capacity_power_years.toLocaleString() }} {{ t('powerYears') }}</summary>
          <p>{{ t(storage.net_charge_power<0?'dischargeRate':'chargeRate') }} ×{{ Math.abs(storage.net_charge_power).toLocaleString() }}
            <template v-if="storage.net_charge_power<0"> · {{ t('storageRuntime') }} {{ (storage.stored_power_years/-storage.net_charge_power).toLocaleString() }} {{ t('simulationYears') }}</template></p>
          <form @submit.prevent="applyCharge">
            <label>{{ t('chargeBudget') }} <input type="number" min="0" max="100" step="any" required :disabled="!writable" :value="chargeInput" @input="chargeInput=numericDraft($event)" /></label>
            <button :disabled="!canSetCharge">{{ t('saveCharge') }}</button>
          </form>
          <p>{{ t('chargeHelp') }}</p>
        </details>
        <details v-if="spares">
          <summary>{{ t('repairStores') }} · {{ spares.reserved_t.toLocaleString() }} t</summary>
          <p>{{ t('repairFreightAvailable') }} {{ freeStock.toLocaleString() }} t · {{ t('partsPerImpact') }} {{ spares.required_per_impact_t }} t</p>
          <p v-if="spares.rebuild_remaining_t>0">{{ t('partsToRebuild') }} {{ spares.rebuild_remaining_t.toLocaleString(undefined,{maximumSignificantDigits:4}) }} t</p>
          <form @submit.prevent="moveParts(1)">
            <label>{{ t('transferPartsAmount') }} <input type="number" step="any" min="0" required :disabled="!writable" :value="partsInput" @input="partsInput=numericDraft($event)" /></label>
            <button :disabled="!validParts || partsTonnes>freeStock">{{ t('sendRepairParts') }}</button>
            <button type="button" :disabled="!validParts || partsTonnes>spares.reserved_t" @click="moveParts(-1)">{{ t('returnRepairParts') }}</button>
          </form>
        </details>
        <div class="active-work"><span>{{ t('activeWork') }}</span>
          <strong id="active-work">{{ active ? t(dimensionKey(active.dimension)) : t('idleWork') }}
            <template v-if="active"> · {{ isHomeFacility(active.dimension) ? `${active.unit_mass_t??FACILITY_REFERENCE_T} t` : `${t('level')} ${active.target_level}` }}</template>
            <template v-if="active"> · {{ active.rem_real_s===null ? t(supply?.work_rate===0?'workPaused':'workEtaUnknown') : `${(active.rem_real_s/60).toFixed(1)} ${t('realMinutes')}` }}</template>
          </strong>
        </div>
        <details v-if="supply">
          <summary>{{ t('constructionSupply') }} · {{ (100*supply.work_rate).toFixed(1) }}%</summary>
          <p v-if="facilities">{{ t('homePowerCapacity') }} ×{{ facilities.power_capacity.toLocaleString() }} · {{ t('homeIndustryCapacity') }} ×{{ facilities.industry_capacity.toLocaleString() }}</p>
          <p v-if="facilities">{{ t('installedFacilityMass') }} · {{ t('power_plant') }} {{ facilities.power_plant.installed_t }} t · {{ t('workshop') }} {{ facilities.workshop.installed_t }} t</p>
          <p v-if="telemetry?.home_grid && facilities?.island_power">{{ t('island_power') }} {{ facilities.island_power.installed_t }} t · {{ t('independentCapacity') }} ×{{ telemetry.home_grid.independent_capacity.toLocaleString() }}</p>
          <p v-if="active?.progress!==undefined">{{ t('workCompleted') }} {{ (100*active.progress).toFixed(1) }}%</p>
          <p>{{ t('ratedPower') }} {{ (100*supply.power_ratio).toFixed(1) }}% · {{ t('ratedIndustry') }} {{ (100*supply.industry_ratio).toFixed(1) }}%</p>
          <form @submit.prevent="applySupply">
            <label>{{ t('allocatedPower') }} <input type="number" min="0" max="100" step="any" required :value="powerPercent" :disabled="!writable" @input="powerPercent=numericDraft($event)" /></label>
            <label>{{ t('allocatedIndustry') }} <input type="number" min="0" max="100" step="any" required :value="industryPercent" :disabled="!writable" @input="industryPercent=numericDraft($event)" /></label>
            <button :disabled="!writable || !validSupply">{{ t('applySupply') }}</button>
          </form>
        </details>
        <form id="build-form" @submit.prevent="enqueue">
          <label><span>{{ t('buildProject') }}</span><select id="build-dimension" v-model="dimension" :disabled="!writable">
            <option v-for="option in availableDimensions" :key="option" :value="option">{{ t(dimensionKey(option)) }}</option>
          </select></label>
          <label v-if="isHomeFacility(dimension)">{{ t('facilityMass') }} <input type="number" min="0" step="any" required :disabled="!writable" :value="facilityMass" @input="facilityMass=numericDraft($event)" /></label>
          <p v-if="estimate"><template v-if="!isHomeFacility(dimension)">{{ t('level') }} {{ estimate.target_level }} · </template>
            <template v-if="estimate.material_cost_t!==undefined">{{ t('projectMaterials') }} {{ estimate.material_cost_t }} t</template>
            <template v-else>{{ t('projectCost') }} {{ estimate.point_cost }}</template> ·
            {{ t('netBuildTime') }} {{ estimate.working_sim_s===null ? t(supply?.work_rate===0?'waiting_supply':'workEtaUnknown') : simYears(estimate.working_sim_s) }}</p>
          <p v-else-if="telemetry?.construction_estimates && !isHomeFacility(dimension)">{{ t('allProjectsScheduled') }}</p>
          <p v-if="estimate?.power_ratio!==undefined && estimate.industry_ratio!==undefined && Math.min(estimate.power_ratio,estimate.industry_ratio)<1">{{ t('ratedPower') }} {{ (100*estimate.power_ratio).toFixed(1) }}% · {{ t('ratedIndustry') }} {{ (100*estimate.industry_ratio).toFixed(1) }}%</p>
          <p v-if="capacityAfterBuild!==undefined">{{ t('capacityAfterBuild') }} · {{ t(dimension==='island_power'?'independentCapacity':dimension==='power_plant'?'normalPowerCapacity':'homeIndustryCapacity') }} ×{{ capacityAfterBuild.toLocaleString(undefined,{maximumSignificantDigits:5}) }}</p>
          <p v-if="dimension==='energy_storage' && estimate && storage">{{ t('capacityAfterBuild') }} · {{ storageRating((facilities?.energy_storage?.installed_t??0)+Number(facilityMass)).capacity.toLocaleString() }} {{ t('powerYears') }}</p>
          <p v-if="dimension==='extractor' && estimate">{{ t('extractionCapacity') }} · {{ (FREIGHT_T_PER_YEAR*installedCapacity((facilities?.extractor?.installed_t??0)+Number(facilityMass))).toLocaleString() }} {{ t('tonnesPerYear') }}</p>
          <p v-if="estimate?.material_shortage_t">{{ t('freightShortage') }} {{ estimate.material_shortage_t.toLocaleString(undefined,{maximumSignificantDigits:5}) }} t<template v-if="estimate.material_cost_t!==undefined && depotCapacity!==undefined && estimate.material_cost_t>depotCapacity"> · {{ t('exceedsDepotCapacity') }}</template></p>
          <button id="build-enqueue" :disabled="!writable || queue.length >= 5 || (!!telemetry?.construction_estimates && !estimate)">{{ t('enqueue') }}</button>
        </form>
        <div class="build-list-heading"><h3>{{ t('buildQueue') }}</h3><span id="queue-count" class="eyebrow">{{ queue.length }} / 5</span></div>
        <ol id="build-queue">
          <li v-if="!queue.length">{{ t('emptyQueue') }}</li>
          <li v-for="(item, index) in queue" :key="index">
            <span>{{ t(dimensionKey(item.dimension)) }}<template v-if="isHomeFacility(item.dimension)"> · {{ item.unit_mass_t??FACILITY_REFERENCE_T }} t</template><small>{{ t(item.status) }}<template v-if="item.material_shortage_t"> · {{ t('freightShortage') }} {{ item.material_shortage_t.toLocaleString(undefined,{maximumSignificantDigits:5}) }} t<template v-if="depotCapacity!==undefined && freeStock+item.material_shortage_t>depotCapacity"> · {{ t('exceedsDepotCapacity') }}</template></template></small></span>
            <button :disabled="!writable" :aria-label="`${t('removeItem')} ${index + 1} · ${t(dimensionKey(item.dimension))}`"
              @click="submit({ type: 'allocate_evolution_point', dimension: item.dimension, queue_op: 'remove_at', queue_index: index })">{{ t('removeItem') }}</button>
          </li>
        </ol>
        <p>{{ t('queueHelp') }}</p>
      </div>
      <div class="construction-plan">
        <div class="build-list-heading"><h3>{{ t(planTitle) }}</h3>
          <span id="plan-state">{{ t(!plan?.items.length ? 'planEmpty' : plan.cursor_index === plan.items.length ? 'planCompleted' : plan.enabled ? 'planEnabled' : 'planPaused') }}</span>
        </div>
        <template v-if="homeDefenseAction">
          <p>{{ t('homeDefenseDescription') }}</p>
          <button id="activate-home-defense-plan" type="button" :disabled="!writable" @click="submit(homeDefenseAction)">{{ t('startHomeDefense') }}</button>
        </template>
        <template v-if="starterAction">
          <p>{{ t('starterPlanDescription') }}</p>
          <button id="activate-starter-plan" type="button" :disabled="!writable" @click="submit(starterAction)">{{ t('startStarterPlan') }}</button>
        </template>
        <p id="plan-progress">{{ t('planProgress') }} · {{ plan?.cursor_index ?? 0 }} / {{ plan?.items.length ?? 0 }}</p>
        <ol id="current-plan">
          <li v-for="(item, index) in plan?.items ?? []" :key="index"
            :class="{ 'plan-done': index < (plan?.cursor_index ?? 0) }" :aria-current="index === plan?.cursor_index ? 'step' : undefined">
            {{ t(dimensionKey(item.dimension)) }}<template v-if="isHomeFacility(item.dimension)"> · {{ item.unit_mass_t??FACILITY_REFERENCE_T }} t</template>{{ item.target_level === undefined ? '' : ` → ${item.target_level}` }}{{ item.min_k === undefined ? '' : ` · K ≥ ${item.min_k}` }}
          </li>
        </ol>
        <button id="plan-toggle" :disabled="!writable || !plan?.items.length || plan.cursor_index === plan.items.length" @click="togglePlan">{{ t(plan?.enabled ? 'pausePlan' : 'resumePlan') }}</button>
        <details id="plan-editor">
          <summary>{{ t('planDraft') }}</summary>
          <fieldset id="plan-fields" :disabled="!writable">
            <legend class="sr-only">{{ t('planDraft') }}</legend>
            <ol id="plan-steps">
              <li v-for="(row, index) in draft" :key="row.id">
                <select v-model="row.dimension" :aria-label="`${index + 1}. ${t('buildProject')}`" @change="dirty = true">
                  <option v-for="option in availableDimensions" :key="option" :value="option">{{ t(dimensionKey(option)) }}</option>
                </select>
                <label v-if="isHomeFacility(row.dimension)">{{ t('facilityMass') }} <input type="number" min="0" step="any" :value="row.mass" @input="row.mass=numericDraft($event); dirty=true" /></label>
                <label v-else><span>{{ t('targetLevel') }}</span>
                  <input type="number" min="1" max="4" step="1" :value="row.target"
                    @input="row.target = numericDraft($event); dirty = true">
                </label>
                <label><span>{{ t('minimumK') }}</span>
                  <input type="number" :min="MIN_START_K" max="2" step="any" :value="row.minimum"
                    :aria-label="`${index + 1}. ${t('minimumK')}`" @input="row.minimum = numericDraft($event); dirty = true">
                </label>
                <button type="button" :aria-label="`${t('removeItem')} ${index + 1}`" @click="removeStep(index)">{{ t('removeItem') }}</button>
              </li>
            </ol>
            <div class="plan-actions">
              <button id="plan-add" type="button" :disabled="draft.length >= 20" @click="addStep">{{ t('addStep') }}</button>
              <button id="plan-load" type="button" @click="loadDraft">{{ t('loadPlan') }}</button>
              <button id="plan-apply" type="button" @click="applyPlan">{{ t('applyPlan') }}</button>
            </div>
          </fieldset>
          <p id="plan-draft-status">{{ t(dirty ? 'draftUnsaved' : 'draftReady') }} · {{ draft.length }} / 20</p>
        </details>
        <p>{{ t('planHelp') }}</p>
      </div>
    </div>
    <p id="build-message" role="status">{{ message ? t(message) : '' }}</p>
  </section>
</template>
