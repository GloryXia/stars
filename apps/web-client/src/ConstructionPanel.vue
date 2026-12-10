<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  SIM_SECONDS_PER_YEAR,
  constructionDimensions,
  defaultFacilityMass,
  isHomeFacility,
  FACILITY_REFERENCE_T,
  installedCapacity,
  islandPowerCapacity,
  storageRating,
  facilityNominalMs,
  engineeringLoad,
  engineeringSupply,
  workingSeconds,
  civilizationCapabilities,
  type CivilizationCapability,
  type ArchivedExtinction,
  type EvolutionDimension,
  type SeatCommandEnvelope,
  type SeatViewProjection,
} from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';
import { UiField, UiRadioList, UiSelect, type UiRadioOption, type UiSelectOption } from './ui/index.js';

type Action = SeatCommandEnvelope['action'];
type EnqueueableDimension = Exclude<EvolutionDimension, 'dyson_array'>;

const props = withDefaults(
  defineProps<{
    subTab?: 'queue' | 'capabilities';
    view?: SeatViewProjection;
    online: boolean;
    writable: boolean;
    canRestart: boolean;
    restartDisabled: boolean;
    previousExtinction?: ArchivedExtinction;
    t: (key: TranslationKey) => string;
    send: (action: Action) => Promise<boolean>;
  }>(),
  { subTab: 'queue' },
);

const emit = defineEmits<{ restart: [] }>();
const confirmRestart = ref(false);
const telemetry = computed(() => props.view?.['self.telemetry']);
const death = computed(() => props.view?.['extinction.report']);
const energyBalance = computed(() => telemetry.value?.energy_balance);
const species = computed(() => telemetry.value?.species);
const facilities = computed(() => telemetry.value?.home_facilities);
const homeFreight = computed(() => props.view?.['self.network'].home_freight);
const queue = computed(() => telemetry.value?.build_queue ?? []);
const active = computed(() => telemetry.value?.active_construction);
const storage = computed(() => telemetry.value?.home_grid.storage);

function energyQuantity(amount: number, unit: 'W' | 'Wh') {
  if (amount >= 1e21) return `${amount.toExponential(2)} ${unit}`;
  const prefixes = ['', 'k', 'M', 'G', 'T', 'P', 'E'];
  const index = Math.min(prefixes.length - 1, Math.max(0, Math.floor(Math.log10(amount || 1) / 3)));
  return (amount / 1000 ** index).toLocaleString(undefined, { maximumSignificantDigits: 4 }) + ' ' + prefixes[index] + unit;
}

const availableDimensions = computed(
  () => constructionDimensions(telemetry.value?.n_worlds ?? 1) as EnqueueableDimension[],
);

const dimension = ref<EnqueueableDimension>('observatory');
watch(
  availableDimensions,
  list => {
    if (list.length && !list.includes(dimension.value)) dimension.value = list[0]!;
  },
  { immediate: true },
);

const facilityMass = ref(String(defaultFacilityMass(dimension.value)));
watch(dimension, dim => {
  if (isHomeFacility(dim)) facilityMass.value = String(defaultFacilityMass(dim));
});

const dimensionRadioOptions = computed<UiRadioOption<EnqueueableDimension>[]>(() =>
  availableDimensions.value.map(option => {
    const est = telemetry.value?.construction_estimates.find(e => e.dimension === option);
    let meta = `${defaultFacilityMass(option)} t`;
    if (option === 'world_up' && est) {
      meta = `${est.target_level} / 4 · ${est.material_cost_t} t`;
    } else if (isHomeFacility(option) && facilities.value) {
      const inst = facilities.value[option].installed_t;
      meta = inst > 0 ? `${inst} t (+${defaultFacilityMass(option)} t)` : `${defaultFacilityMass(option)} t`;
    }
    return { value: option, label: props.t(option), meta };
  }),
);

const capabilitySelectOptions = computed<UiSelectOption<CivilizationCapability>[]>(() =>
  civilizationCapabilities.map(name => ({ value: name, label: props.t(name) })),
);

const capability = ref<CivilizationCapability>('energy');
const investment = ref('');
const amount = computed(() => Number(investment.value));
const availPts = computed(() => telemetry.value?.evo_points_avail ?? 0);
const canInvest = computed(
  () => props.writable && Number.isFinite(amount.value) && amount.value > 0 && amount.value <= availPts.value,
);

const numericDraft = (event: Event) => {
  const input = event.target as HTMLInputElement;
  return input.validity.badInput ? 'NaN' : input.value;
};

const simYears = (seconds: number) => `${(seconds / SIM_SECONDS_PER_YEAR).toFixed(1)} ${props.t('simulationYears')}`;
const causeKeys: Record<ArchivedExtinction['report']['cause'], TranslationKey> = {
  ColdWar_SelfDestruct: 'extinctionColdWar',
  SDI_System_Collapse: 'extinctionCollapse',
  Asteroid_Impact: 'extinctionImpact',
  Supernova_Blast: 'extinctionSupernova',
};
const deathCause = (cause: ArchivedExtinction['report']['cause']) => props.t(causeKeys[cause]);

const estimate = computed(() => {
  const next = telemetry.value?.construction_estimates.find(item => item.dimension === dimension.value);
  if (!next || !isHomeFacility(dimension.value)) return next;
  const site = facilities.value;
  const view = props.view;
  const tonnesVal = Number(facilityMass.value);
  if (!site || !view || !Number.isFinite(tonnesVal) || tonnesVal <= 0) return;
  const nominal = facilityNominalMs(tonnesVal, site.labor);
  const now = Math.round(view.t_sim_s * 1000);
  if (!Number.isSafeInteger(now + nominal)) return;
  const { work_rate, power_ratio, industry_ratio } = engineeringSupply(
    site.power_capacity,
    site.industry_capacity,
    engineeringLoad(tonnesVal),
  );
  return {
    ...next,
    power_ratio,
    industry_ratio,
    material_cost_t: tonnesVal,
    material_shortage_t: Math.max(0, tonnesVal - view['self.network'].home_freight.stock),
    nominal_sim_s: nominal / 1000,
    working_sim_s: workingSeconds(nominal, work_rate, now),
  };
});

const capacityAfterBuild = computed(() => {
  const project = dimension.value;
  if (!facilities.value || !estimate.value || !isHomeFacility(project)) return;
  const pts = telemetry.value?.capability_points;
  const extra = Number(facilityMass.value);
  const site = facilities.value;
  if (project === 'energy_storage' || project === 'observatory' || project === 'planetary_defense') return;
  if (project === 'island_power') return islandPowerCapacity(site.island_power.installed_t + extra, pts?.energy);
  if (project === 'workshop') return installedCapacity(site.workshop.installed_t + extra, pts?.industry);
  return installedCapacity(site.power_plant.installed_t + extra, pts?.energy) + (telemetry.value?.home_grid.independent_capacity ?? 0);
});

const message = ref<TranslationKey>();
async function submit(action: Action) {
  if (!props.writable) return false;
  message.value = undefined;
  const accepted = await props.send(action);
  message.value = accepted ? 'commandApplied' : 'requestFailed';
  return accepted;
}

function enqueue() {
  if (!estimate.value) return;
  void submit({
    type: 'enqueue_construction',
    dimension: dimension.value,
    ...(isHomeFacility(dimension.value) && { unit_mass_t: Number(facilityMass.value) }),
  });
}

async function invest() {
  if (canInvest.value && (await submit({ type: 'invest_capability', capability: capability.value, points: amount.value }))) {
    investment.value = '';
  }
}

function fillQuickPoints(pts: number) {
  const val = Math.min(pts, availPts.value);
  if (val > 0) investment.value = Number(val.toFixed(4)).toString();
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
      </div>
      <template v-if="canRestart">
        <button v-if="!confirmRestart" type="button" class="primary" :disabled="restartDisabled" @click="confirmRestart = true">
          {{ t('startNewCivilization') }}
        </button>
        <div v-else class="coordination-actions">
          <button type="button" class="primary" :disabled="restartDisabled" @click="emit('restart')">
            {{ t('confirmNewCivilization') }}
          </button>
          <button type="button" :disabled="restartDisabled" @click="confirmRestart = false">{{ t('cancelRestart') }}</button>
        </div>
      </template>
    </section>

    <!-- Sub-Tab 1: Construction Queue & Single Material Stock -->
    <template v-if="subTab === 'queue'">
      <div class="metrics">
        <div>
          <span>{{ t('homeStores') }}</span>
          <strong id="home-stock">{{ homeFreight ? `${homeFreight.stock.toFixed(1)} / ${homeFreight.capacity_t.toFixed(0)} t` : '—' }}</strong>
        </div>
        <div>
          <span>{{ t('packingCapacity') }}</span>
          <strong>
            {{ homeFreight ? `+${homeFreight.packing_rate.toFixed(2)} ${t('tonnesPerYear')}` : '—' }}
            <template v-if="homeFreight?.resource_efficiency !== undefined && homeFreight.resource_efficiency < 1">
              ({{ Math.round(homeFreight.resource_efficiency * 100) }}%)
            </template>
          </strong>
        </div>
        <div>
          <span>{{ t('worlds') }}</span>
          <strong id="world-count">{{ telemetry ? `${telemetry.n_worlds} / 4` : '—' }}</strong>
        </div>
      </div>

      <div class="active-work">
        <span>{{ t('activeWork') }}</span>
        <strong id="active-work">
          {{ active ? t(active.dimension) : t('idleWork') }}
          <template v-if="active">
            · {{ isHomeFacility(active.dimension) ? `${active.unit_mass_t ?? FACILITY_REFERENCE_T} t` : `${active.target_level} / 4` }}
          </template>
          <template v-if="active">
            · {{ active.rem_real_s === null ? t(telemetry?.work_rate === 0 ? 'workPaused' : 'workEtaUnknown') : `${(active.rem_real_s / 60).toFixed(1)} ${t('realMinutes')}` }}
          </template>
        </strong>
        <div v-if="active?.progress !== undefined" class="progress-bar">
          <span :style="{ width: `${Math.min(100, 100 * active.progress)}%` }"></span>
        </div>
      </div>

      <form id="build-form" class="subblock stack-form" @submit.prevent="enqueue">
        <div class="subblock-title">{{ t('buildProject') }}</div>
        <UiRadioList
          id="build-dimension"
          v-model="dimension"
          :options="dimensionRadioOptions"
          :aria-label="t('buildProject')"
          :disabled="!writable"
        />
        <label v-if="isHomeFacility(dimension)" class="field-label">
          <span>{{ t('facilityMass') }}</span>
          <input
            type="number"
            min="1"
            step="any"
            required
            :disabled="!writable"
            :value="facilityMass"
            @input="facilityMass = numericDraft($event)"
          />
        </label>
        <p v-if="estimate" class="meta-line">
          {{ t('projectMaterials') }} {{ estimate.material_cost_t }} t ·
          {{ t('netBuildTime') }}
          {{ estimate.working_sim_s === null ? t(telemetry?.work_rate === 0 ? 'waiting_supply' : 'workEtaUnknown') : simYears(estimate.working_sim_s) }}
        </p>
        <p v-else class="meta-line">{{ t('allProjectsScheduled') }}</p>
        <p v-if="capacityAfterBuild !== undefined" class="meta-line">
          {{ t('capacityAfterBuild') }} ·
          {{ t(dimension === 'island_power' ? 'independentCapacity' : dimension === 'power_plant' ? 'normalPowerCapacity' : 'homeIndustryCapacity') }}
          ×{{ capacityAfterBuild.toLocaleString(undefined, { maximumSignificantDigits: 4 }) }}
        </p>
        <p v-if="dimension === 'energy_storage' && estimate && storage" class="meta-line">
          {{ t('capacityAfterBuild') }} ·
          {{ storageRating((facilities?.energy_storage.installed_t ?? 0) + Number(facilityMass)).capacity.toLocaleString() }}
          {{ t('powerYears') }}
        </p>
        <p v-if="estimate?.material_shortage_t" class="warn-line">
          {{ t('freightShortage') }} {{ estimate.material_shortage_t.toLocaleString(undefined, { maximumSignificantDigits: 4 }) }} t
          <template v-if="homeFreight && estimate.material_cost_t > homeFreight.capacity_t">
            · {{ t('exceedsDepotCapacity') }}
          </template>
        </p>
        <button id="build-enqueue" type="submit" class="primary" :disabled="!writable || queue.length >= 5 || !estimate">
          {{ t('enqueue') }}
        </button>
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
              {{ t(item.dimension) }}<template v-if="isHomeFacility(item.dimension)"> · {{ item.unit_mass_t ?? FACILITY_REFERENCE_T }} t</template>
              <small>
                {{ t(item.status) }}<template v-if="item.material_shortage_t"> · {{ t('freightShortage') }} {{ item.material_shortage_t.toFixed(1) }} t</template>
              </small>
            </span>
            <button
              type="button"
              class="btn-xs"
              :disabled="!writable"
              :aria-label="`${t('removeItem')} ${index + 1}`"
              @click="submit({ type: 'remove_construction', queue_index: index })"
            >
              {{ t('removeItem') }}
            </button>
          </li>
        </ol>
      </div>
    </template>

    <!-- Sub-Tab 2: Automatic Power Balance, 6 Capabilities & Species Profile -->
    <template v-else>
      <div class="metrics">
        <div>
          <span>{{ t('points') }}</span>
          <strong id="evo-points">{{ telemetry?.evo_points_avail.toFixed(2) ?? '—' }}</strong>
        </div>
        <div>
          <span>{{ t('pointRate') }}</span>
          <strong id="evo-rate">{{ telemetry?.v_e_rate_per_real_h.toFixed(2) ?? '—' }}</strong>
        </div>
        <div>
          <span>{{ t('kValue') }}</span>
          <strong id="growth-readout">{{ telemetry?.k_value?.toFixed(4) ?? '—' }}</strong>
        </div>
      </div>

      <div v-if="telemetry?.capability_points" class="subblock">
        <div class="subblock-title">{{ t('capabilityInvestments') }}</div>
        <dl class="readouts grid-readouts">
          <div v-for="name in civilizationCapabilities" :key="name">
            <dt>{{ t(name) }}</dt>
            <dd>{{ telemetry.capability_points[name].toFixed(2) }}</dd>
          </div>
        </dl>
        <form class="stack-form" @submit.prevent="invest">
          <div class="form-row-2">
            <UiField :label="t('capabilityChoice')">
              <UiSelect v-model="capability" :label="t('capabilityChoice')" :options="capabilitySelectOptions" :disabled="!writable" />
            </UiField>
            <label class="field-label">
              <span>{{ t('investmentAmount') }}</span>
              <input
                type="number"
                step="any"
                min="0"
                :max="availPts"
                :value="investment"
                :disabled="!writable"
                @input="investment = numericDraft($event)"
              />
            </label>
          </div>
          <div v-if="availPts > 0" class="coordination-actions">
            <button v-if="availPts >= 0.1" type="button" class="btn-xs" :disabled="!writable" @click="fillQuickPoints(0.5)">+0.5</button>
            <button v-if="availPts >= 1" type="button" class="btn-xs" :disabled="!writable" @click="fillQuickPoints(1)">+1</button>
            <button v-if="availPts >= 5" type="button" class="btn-xs" :disabled="!writable" @click="fillQuickPoints(5)">+5</button>
            <button type="button" class="btn-xs" :disabled="!writable" @click="fillQuickPoints(availPts)">MAX</button>
          </div>
          <p class="meta-line">{{ t(`effect_${capability}`) }}</p>
          <button type="submit" class="primary" :disabled="!canInvest">{{ t('investPoints') }}</button>
        </form>
      </div>

      <div v-if="energyBalance" class="subblock">
        <div class="subblock-title">{{ t('energyBalance') }}</div>
        <dl class="readouts compact-readouts">
          <div>
            <dt>{{ t('energyGenerated') }}</dt>
            <dd>
              {{ energyQuantity(energyBalance.generated_w, 'W') }}
              <template v-if="telemetry?.k_value !== null && telemetry?.k_value !== undefined"> (K_grid {{ telemetry.k_value.toFixed(2) }})</template>
            </dd>
          </div>
          <div v-if="energyBalance.orbital_intercepted_w && energyBalance.orbital_intercepted_w > 0">
            <dt>{{ t('energyOrbitalHarvest') }}</dt>
            <dd>
              {{ energyQuantity(energyBalance.orbital_intercepted_w, 'W') }}
              <template v-if="energyBalance.orbital_k_value !== null && energyBalance.orbital_k_value !== undefined">
                (K_orbital {{ energyBalance.orbital_k_value.toFixed(2) }})
              </template>
            </dd>
          </div>
          <template v-if="energyBalance.habitat">
            <div><dt>{{ t('habitatAmbient') }}</dt><dd>{{ energyBalance.habitat.ambient_k }} K</dd></div>
            <div><dt>{{ t('habitatEnergy') }}</dt><dd>{{ energyQuantity(energyBalance.habitat.supplied_w, 'W') }}</dd></div>
            <div v-if="energyBalance.habitat.supplied_w < energyBalance.habitat.required_w">
              <dt>{{ t('habitatShortfall') }}</dt>
              <dd>{{ energyQuantity(energyBalance.habitat.required_w - energyBalance.habitat.supplied_w, 'W') }}</dd>
            </div>
          </template>
          <div><dt>{{ t('energyProduction') }}</dt><dd>{{ energyQuantity(energyBalance.production_w, 'W') }}</dd></div>
          <div><dt>{{ t('energyUnused') }}</dt><dd>{{ energyQuantity(energyBalance.unused_w, 'W') }}</dd></div>
          <template v-if="energyBalance.capacity_wh > 0">
            <div>
              <dt>{{ t('storedEnergy') }}</dt>
              <dd>{{ energyQuantity(energyBalance.stored_wh, 'Wh') }} / {{ energyQuantity(energyBalance.capacity_wh, 'Wh') }}</dd>
            </div>
            <div v-if="energyBalance.discharging_w > 0 || energyBalance.charging_w > 0">
              <dt>{{ t(energyBalance.discharging_w > 0 ? 'dischargeRate' : 'chargeRate') }}</dt>
              <dd>{{ energyQuantity(energyBalance.discharging_w || energyBalance.charging_w, 'W') }}</dd>
            </div>
            <div v-if="energyBalance.discharging_w > 0">
              <dt>{{ t('storageRuntime') }}</dt>
              <dd>{{ (energyBalance.stored_wh / energyBalance.discharging_w).toLocaleString(undefined, { maximumSignificantDigits: 3 }) }} h</dd>
            </div>
          </template>
        </dl>
      </div>

      <div v-if="telemetry?.point_production" class="subblock">
        <div class="subblock-title">
          {{ t('productionFactors') }} · {{ telemetry.v_e_rate_per_sim_yr.toPrecision(4) }} {{ t('pointsPerYear') }}
        </div>
        <dl class="readouts compact-readouts">
          <div><dt>{{ t('productionReference') }}</dt><dd>{{ telemetry.point_production.reference_per_year.toPrecision(4) }}</dd></div>
          <div v-for="factor in (['local', 'stability', 'fluctuation'] as const)" :key="factor">
            <dt>{{ t(`production_${factor}`) }}</dt><dd>×{{ telemetry.point_production[factor].toFixed(3) }}</dd>
          </div>
        </dl>
      </div>

      <details v-if="species" class="subblock">
        <summary class="subblock-title">{{ t('speciesProfile') }} · G{{ view?.civ_gen }}</summary>
        <dl class="readouts compact-readouts" style="margin-top: 8px">
          <div><dt>{{ t('speciesOrigin') }}</dt><dd>{{ species.origin_node_id }}</dd></div>
          <div><dt>{{ t('nativeMedium') }}</dt><dd>{{ t(species.native_medium === 'water' ? 'aquaticHabitat' : 'airHabitat') }}</dd></div>
          <div><dt>{{ t('comfortRange') }}</dt><dd>{{ species.comfort_min_k }}–{{ species.comfort_max_k }} K</dd></div>
          <div><dt>{{ t('individualMetabolism') }}</dt><dd>{{ species.metabolic_power_w }} W</dd></div>
          <div><dt>{{ t('generationInterval') }}</dt><dd>{{ species.generation_years }} {{ t('simYearUnit') }}</dd></div>
        </dl>
      </details>
    </template>

    <p v-if="message" id="build-message" class="status-line" role="status">{{ t(message) }}</p>
  </div>
</template>
