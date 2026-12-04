<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { coordinationControls, type expeditionRoute } from '@stars/client-core';
import { SIM_SECONDS_PER_YEAR, stationFreightStock, stationAllocatableStock, type PublicCatalog, type SeatViewProjection, type SurveySite } from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import SurveyPanel from './SurveyPanel.vue';
import { UiCheckbox } from './ui/index.js';

const props = withDefaults(defineProps<{
  panelMode?: 'expedition' | 'logistics' | 'inspector';
  locale?: Locale;
  catalog: PublicCatalog;
  view?: SeatViewProjection;
  selected?: string;
  nowSim: number;
  writable: boolean;
  canDispatch: boolean;
  dispatchLabel: string;
  invalidPayload: boolean;
  route?: ReturnType<typeof expeditionRoute>;
  status: string;
  t: (key: TranslationKey) => string;
}>(), {
  panelMode: 'expedition',
  locale: 'zh-CN',
});

const payloadInput = defineModel<string>('payloadInput', { required: true });
const tonnes = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
const emit = defineEmits<{
  select: [id: string | undefined];
  dispatch: [];
  extraction: [fraction: number];
  access: [node: string, dispatchTonnes: number, termYears: number, shareSurvey: boolean, shareObservations: boolean, allowConstruction: boolean];
  coordinate: [id: string, mode: 'detach_outer_node' | 'sync'];
  abandon: [id: string];
  remoteBuild: [id: string, dimension: 'power_plant' | 'workshop'];
  analyze: [nodeId: string, site: SurveySite];
}>();

const inspectorTab = ref<'overview' | 'access' | 'survey'>('overview');
const sheetExpanded = ref(false);
watch(() => props.selected, () => { inspectorTab.value = 'overview'; sheetExpanded.value = false; });

const telemetry = computed(() => props.view?.['self.telemetry']);
const species = computed(() => telemetry.value?.species);
const homeFreight = computed(() => props.view?.['self.network'].home_freight);
const raw = computed(() => homeFreight.value?.feedstock);
const extractionInput = ref('');
watch(() => raw.value?.extraction_power_fraction, value => {
  extractionInput.value = value === undefined ? '' : String(value * 100);
}, { immediate: true });
const extractionShare = computed(() => Number(extractionInput.value) / 100);
const validExtraction = computed(() => props.writable && extractionInput.value.trim() !== '' && extractionShare.value >= 0 && extractionShare.value <= 1);

const star = computed(() => props.catalog.find(entry => entry.catalog_id === props.selected));
const report = computed(() => props.view?.['self.network'].nodes.find(node => node.node_id === props.selected));
const lastShipment = computed(() => props.view?.['self.network'].active_expeditions.filter(route => route.target_node_id === props.selected).at(-1));
const starStatus = computed(() => report.value?.last_confirmed_status ??
  props.view?.['self.network'].pending_frontier_requests.filter(request => request.target_node_id === props.selected).at(-1)?.status ?? 'catalog');
const coordination = computed(() => coordinationControls(props.view, props.selected));
const accessBook = computed(() => props.view?.['self.network'].station_access);
const agreement = computed(() => props.selected ? accessBook.value?.[props.selected] : undefined);
const dispatchTonnes = ref('0');
const termYears = ref('20');
const shareSurvey = ref(true);
const shareObservations = ref(true);
const allowConstruction = ref(false);
const coreId = computed(() => telemetry.value?.core_node_id ?? 'A');
const coreStar = computed(() => props.catalog.find(entry => entry.catalog_id === coreId.value) ?? props.catalog[0]);
const starDistanceLy = computed(() => {
  if (!star.value || !coreStar.value) return 0;
  const a = coreStar.value.local_pos_vec3;
  const b = star.value.local_pos_vec3;
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
});
const reportAgeYr = computed(() => {
  if (!report.value) return undefined;
  return Math.max(0, (props.nowSim - report.value.t_source_sim_s) / SIM_SECONDS_PER_YEAR);
});
const lightTransitYr = computed(() => {
  if (report.value) {
    return Math.max(0, (report.value.t_arrive_sim_s - report.value.t_source_sim_s) / SIM_SECONDS_PER_YEAR);
  }
  return starDistanceLy.value;
});
const lightLetterQuote = computed(() => {
  if (!star.value) return '';
  if (!report.value) return props.t('noLightLetterYet');
  const ageStr = (reportAgeYr.value ?? 0).toFixed(1);
  if (props.locale === 'zh-CN') {
    return `你看到的 ${star.value.label}，是它 ${ageStr} 年前的样子。`;
  }
  return `You are seeing ${star.value.label} as it was ${ageStr} yr ago.`;
});
const expeditionPrereqLocked = computed(() => {
  if (!telemetry.value) return false;
  return telemetry.value.n_worlds < 2 || telemetry.value.tech_levels_5.persist < 1;
});
const worldsNow = computed(() => telemetry.value?.n_worlds ?? 1);
const persistLv = computed(() => telemetry.value?.tech_levels_5.persist ?? 0);

const eligibleStation = computed(() => !!accessBook.value && props.selected !== coreId.value && !!report.value && ['confirmed', 'detached_autonomous'].includes(starStatus.value));
const canAbandon = computed(() => !report.value?.local_government && !!props.selected && props.selected !== coreId.value && !!report.value && ['confirmed', 'detached_autonomous'].includes(starStatus.value));
const stationStock = computed(() => {
  const id = props.selected;
  const net = props.view?.['self.network'];
  if (!eligibleStation.value || !id || !report.value || !net?.freight_draws) return;
  return stationFreightStock(props.nowSim, net.freight_draws[id] ?? report.value.t_arrive_sim_s, net.freight_remainders?.[id]);
});

function nodeStatusFor(id: string): TranslationKey {
  const rep = props.view?.['self.network'].nodes.find(n => n.node_id === id);
  if (rep?.local_government) return 'independentPolity';
  if (rep) return rep.last_confirmed_status;
  const req = props.view?.['self.network'].pending_frontier_requests.filter(r => r.target_node_id === id).at(-1);
  return req?.status ?? 'catalog';
}

function starDistFor(entry: PublicCatalog[number]): number {
  const origin = coreStar.value?.local_pos_vec3 ?? [0, 0, 0];
  return Math.hypot(entry.local_pos_vec3[0] - origin[0], entry.local_pos_vec3[1] - origin[1], entry.local_pos_vec3[2] - origin[2]);
}

function requestAccess() {
  if (!eligibleStation.value || !props.writable || !props.selected || agreement.value?.pending) return;
  const tVal = Number(dispatchTonnes.value);
  const yVal = Number(termYears.value);
  if (Number.isFinite(tVal) && tVal >= 0 && Number.isFinite(yVal) && yVal > 0 && (tVal > 0 || shareSurvey.value || shareObservations.value || allowConstruction.value)) {
    emit('access', props.selected, tVal, yVal, shareSurvey.value, shareObservations.value, allowConstruction.value);
  }
}

const hints: Partial<Record<TranslationKey, TranslationKey>> = {
  ship_lost: 'retryExpedition', station_failed: 'retryExpedition',
  incomplete: 'progressHint', relay_only: 'relayHint',
  confirmed: 'confirmedHint', detached_autonomous: 'autonomousHint', lost: 'lostHint', destroyed: 'destroyedHint',
  seceded: 'secededHint', timeout: 'timeoutHint', pending: 'pendingHint',
};
const yearShort = (seconds: number) => `T+ ${(seconds / SIM_SECONDS_PER_YEAR).toFixed(1)}`;
</script>

<template>
  <!-- Mode 1: Star Network & Expedition Dispatch -->
  <div v-if="panelMode === 'expedition'" class="hud-section">
    <div class="metrics">
      <div><span>{{ t('confirmed') }}</span><strong id="confirmed">{{ telemetry?.controlled_node_count ?? '—' }}</strong></div>
      <div><span>{{ t('reachable') }}</span><strong id="reachable">{{ telemetry?.known_reachable_node_count ?? '—' }}</strong></div>
      <div><span>{{ t('persist') }}</span><strong id="persist">{{ telemetry?.r_persist.toFixed(2) ?? '—' }}</strong></div>
    </div>

    <dl class="readouts compact-readouts">
      <div><dt>{{ t('radius') }}</dt><dd id="cradle">{{ telemetry ? `${telemetry.cradle_span_ly.toFixed(2)} LY` : '—' }}</dd></div>
      <div><dt>{{ t('target') }}</dt><dd id="sync">{{ telemetry ? `${telemetry.active_sync_span_ly.toFixed(2)} LY` : '—' }}</dd></div>
      <div><dt>{{ t('flights') }}</dt><dd id="flights">{{ telemetry?.expeditions_in_flight_count ?? '—' }}</dd></div>
      <div><dt>{{ t('autonomous') }}</dt><dd id="autonomous">{{ telemetry?.detached_autonomous_node_count ?? '—' }}</dd></div>
    </dl>

    <div class="subblock">
      <div class="subblock-title">{{ t('select') }}</div>
      <div id="catalog" class="catalog-grid">
        <button v-for="entry in catalog" :key="entry.catalog_id" type="button" class="star-card"
          :data-star="entry.catalog_id" :data-state="nodeStatusFor(entry.catalog_id)"
          :aria-pressed="entry.catalog_id === selected" @click="emit('select', entry.catalog_id)">
          <div class="star-card-head">
            <strong>{{ entry.label }} · {{ entry.spectral_type }}</strong>
            <span class="star-card-dist">{{ starDistFor(entry) > 0.01 ? `${starDistFor(entry).toFixed(1)} LY` : '0.0 LY' }}</span>
          </div>
          <small>{{ t(nodeStatusFor(entry.catalog_id)) }}</small>
        </button>
      </div>
    </div>

    <div class="subblock dispatch-box">
      <template v-if="expeditionPrereqLocked">
        <div class="prereq-card" role="status">
          <div class="prereq-head">{{ t('expeditionPrereqHeading') }}</div>
          <div class="prereq-grid">
            <div class="prereq-item" :class="{ 'is-met': worldsNow >= 2 }">
              <div class="prereq-meta">
                <span>{{ t('prereqWorld') }}</span>
                <strong>{{ worldsNow }} / 2</strong>
              </div>
              <div class="mini-bar"><span :style="{ width: `${Math.min(100, (worldsNow / 2) * 100)}%` }"></span></div>
            </div>
            <div class="prereq-item" :class="{ 'is-met': persistLv >= 1 }">
              <div class="prereq-meta">
                <span>{{ t('prereqPersist') }}</span>
                <strong>Lv.{{ persistLv }} / 1</strong>
              </div>
              <div class="mini-bar"><span :style="{ width: `${Math.min(100, (persistLv / 1) * 100)}%` }"></span></div>
            </div>
          </div>
          <p class="meta-line">{{ t('expeditionLocked') }}</p>
        </div>
      </template>
      <template v-else>
        <p v-if="route" id="route-preview" class="meta-line">
          {{ t('expeditionOrigin') }} <strong>{{ route.origin.label }}</strong> → <strong>{{ route.target.label }}</strong>
          · {{ t('expeditionReceiptEstimate') }} {{ route.receiptMinutes.toFixed(1) }} {{ t('realMinutes') }}
        </p>
        <p v-if="route && route.progress > 0" class="meta-line">{{ t('knownWork') }} {{ (100 * route.progress).toFixed(1) }}%</p>
        <template v-if="route?.load">
          <label class="field-label">
            <span>{{ t('requestedPayload') }}</span>
            <input v-model="payloadInput" inputmode="decimal" :disabled="!writable" :aria-invalid="invalidPayload" :placeholder="t('autoPayload')" />
          </label>
          <p class="meta-line">{{ t('freightStock') }} {{ tonnes.format(route.load.stock) }} t · {{ t('flightStores') }} {{ tonnes.format(route.load.consumables) }} t</p>
          <p v-if="!invalidPayload && route.load.shortage > 0" class="warn-line">{{ t('freightShortage') }} {{ tonnes.format(route.load.shortage) }} t</p>
          <p v-else-if="!invalidPayload && route.load.payload > 0" class="meta-line">{{ t('deliveredLoad') }} {{ tonnes.format(route.load.payload) }} t · {{ t('freightRemaining') }} {{ tonnes.format(route.load.remainder) }} t</p>
        </template>
        <p v-if="route && !invalidPayload && !route.load?.shortage && route.load?.payload !== 0" id="expedition-odds" class="meta-line">
          {{ t('shipLossRisk') }} {{ (100 * route.risk.shipLoss).toFixed(1) }}% ·
          {{ t('incomplete') }} {{ (100 * route.risk.stationFailure).toFixed(1) }}% ·
          {{ t('stationSuccess') }} {{ (100 * route.risk.success).toFixed(1) }}%
        </p>
        <p v-if="route?.exceedsSyncRadius" id="route-risk" class="warn-line">{{ t('expeditionSyncRisk') }}</p>
        <button id="dispatch" type="button" class="primary" :disabled="!canDispatch" @click="emit('dispatch')">{{ dispatchLabel }}</button>
        <p v-if="status" id="status" class="status-line" role="status">{{ status }}</p>
      </template>
    </div>
  </div>

  <!-- Mode 2: Home Logistics & Starting Traits -->
  <div v-else-if="panelMode === 'logistics'" class="hud-section">
    <div v-if="homeFreight" class="subblock">
      <div class="subblock-title">{{ t('homeIndustry') }}</div>
      <dl class="readouts">
        <div><dt>{{ t('homeStores') }}</dt><dd>{{ homeFreight.stock.toFixed(1) }}<template v-if="homeFreight.capacity_t !== undefined"> / {{ tonnes.format(homeFreight.capacity_t) }}</template> t</dd></div>
        <div><dt>{{ t('constructionUse') }}</dt><dd>{{ homeFreight.construction_rate.toFixed(2) }} {{ t('tonnesPerYear') }}</dd></div>
        <div><dt>{{ t('packingCapacity') }}</dt><dd>{{ homeFreight.packing_rate.toFixed(2) }} {{ t('tonnesPerYear') }}</dd></div>
        <template v-if="raw">
          <div><dt>{{ t('rawInventory') }}</dt><dd>{{ tonnes.format(raw.stock_t) }} / {{ tonnes.format(raw.capacity_t) }} t</dd></div>
          <div><dt>{{ t('rawMined') }}</dt><dd>{{ tonnes.format(raw.mining_t_per_year) }} {{ t('tonnesPerYear') }}</dd></div>
          <div><dt>{{ t('componentsMade') }}</dt><dd>{{ tonnes.format(raw.components_t_per_year) }} {{ t('tonnesPerYear') }}</dd></div>
        </template>
      </dl>
      <form v-if="raw" class="inline-form" @submit.prevent="validExtraction && emit('extraction', extractionShare)">
        <label class="field-label">
          <span>{{ t('miningPower') }}</span>
          <input type="number" min="0" max="100" step="any" required :disabled="!writable" :value="extractionInput"
            @input="extractionInput = ($event.target as HTMLInputElement).value" />
        </label>
        <button type="submit" :disabled="!validExtraction">{{ t('applyMiningPower') }}</button>
      </form>
    </div>
    <p v-else class="meta-line">{{ t('constructionOffline') }}</p>

    <div v-if="telemetry?.birth_k !== undefined || telemetry?.birth_traits" class="subblock">
      <div class="subblock-title">{{ t('birthTraits') }}</div>
      <dl class="readouts">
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

    <div v-if="telemetry?.birth_k !== undefined"><dt>{{ t('startingDevelopment') }}</dt><dd>K {{ telemetry.birth_k.toFixed(4) }}</dd></div>
        <template v-if="telemetry?.birth_traits">
          <div><dt>{{ t('birthLabor') }}</dt><dd>{{ (100 * telemetry.birth_traits.p_pop).toFixed(1) }}%</dd></div>
          <div><dt>{{ t('birthResearch') }}</dt><dd>{{ (100 * telemetry.birth_traits.i_sci).toFixed(1) }}%</dd></div>
          <div><dt>{{ t('birthCoordination') }}</dt><dd>{{ (100 * telemetry.birth_traits.s_org).toFixed(1) }}%</dd></div>
        </template>
      </dl>
    </div>
  </div>

  <!-- Mode 3: Right Context-Sensitive Star Inspector & Light-Letter Postmark Card -->
  <aside v-else-if="star" id="detail" class="star-inspector" :class="{ 'is-expanded': sheetExpanded }" aria-labelledby="node-label">
    <button type="button" class="sheet-handle" :aria-label="t('details')" @click="sheetExpanded = !sheetExpanded">
      <span></span>
    </button>
    <div class="inspector-header">
      <div class="inspector-title-group">
        <span class="eyebrow">{{ t('details') }} · {{ starDistanceLy.toFixed(2) }} LY</span>
        <h2 id="node-label">{{ star.label }} · {{ star.spectral_type }}</h2>
        <p class="inspector-sub">
          {{ t('oneWayLight') }} {{ starDistanceLy.toFixed(1) }} {{ t('simYearUnit') }}
        </p>
      </div>
      <button id="close-detail" type="button" class="icon-close" :aria-label="t('close')" @click="emit('select', undefined)">×</button>
    </div>

    <div v-if="eligibleStation || view?.['self.exploration']" class="drawer-subtabs" role="tablist">
      <button type="button" role="tab" :aria-selected="inspectorTab === 'overview'" @click="inspectorTab = 'overview'">{{ t('inspectorOverview') }}</button>
      <button v-if="eligibleStation" type="button" role="tab" :aria-selected="inspectorTab === 'access'" @click="inspectorTab = 'access'">{{ t('inspectorAccess') }}</button>
      <button v-if="view?.['self.exploration']" type="button" role="tab" :aria-selected="inspectorTab === 'survey'" @click="inspectorTab = 'survey'">{{ t('inspectorSurvey') }}</button>
    </div>

    <div class="inspector-body">
      <template v-if="inspectorTab === 'overview'">
        <p id="node-state" class="node-state" :data-state="starStatus">{{ t(report?.local_government ? 'independentPolity' : starStatus) }}</p>
        <p id="node-description" class="meta-line">{{ t(report?.local_government ? 'independentPolityHint' : hints[starStatus] ?? 'catalogHint') }}</p>

        <!-- Signature Light-Letter Postmark Card (§9.2) -->
        <div class="postmark-block">
          <div class="postmark-stamp-row">
            <svg class="postmark-waves" viewBox="0 0 84 34" fill="none" aria-hidden="true">
              <path d="M2 8 Q12 3 22 8 T42 8 T62 8 T82 8" stroke="var(--rule)" stroke-width="1"/>
              <path d="M2 17 Q12 12 22 17 T42 17 T62 17 T82 17" stroke="var(--rule)" stroke-width="1"/>
              <path d="M2 26 Q12 21 22 26 T42 26 T62 26 T82 26" stroke="var(--rule)" stroke-width="1"/>
            </svg>
            <div class="postmark-seal" :data-has-report="!!report">
              <span class="seal-k">{{ report ? t('lightLetterDelay') : t('lightLetterInTransit') }}</span>
              <strong class="seal-v">{{ report ? `${lightTransitYr.toFixed(1)} ${t('simYearUnit')}` : '—' }}</strong>
              <span class="seal-sub">{{ report ? yearShort(report.t_arrive_sim_s) : `${starDistanceLy.toFixed(1)} LY` }}</span>
            </div>
          </div>

          <dl class="readouts compact-readouts">
            <div v-if="species && report?.founding_species_id === species.species_id"><dt>{{ t('foundingSpecies') }}</dt><dd>G{{ view?.civ_gen }} · {{ species.origin_node_id }}</dd></div>
            <div><dt>{{ t('sampled') }}</dt><dd id="sampled">{{ report ? `${yearShort(report.t_source_sim_s)} ${t('simYearUnit')}` : t('unknown') }}</dd></div>
            <div><dt>{{ t('arrived') }}</dt><dd id="arrived">{{ report ? `${yearShort(report.t_arrive_sim_s)} ${t('simYearUnit')}` : '—' }}</dd></div>
            <div><dt>{{ t('age') }}</dt><dd id="report-age">{{ reportAgeYr !== undefined ? `${reportAgeYr.toFixed(1)} ${t('simYearUnit')}` : '—' }}</dd></div>
            <div v-if="lastShipment?.payload_t !== undefined"><dt>{{ t('dispatchedPayload') }}</dt><dd>{{ tonnes.format(lastShipment.payload_t) }} t</dd></div>
          </dl>

          <p class="postmark-quote" :class="{ 'is-empty': !report }">{{ lightLetterQuote }}</p>
        </div>

        <div v-if="coordination.canDetach || coordination.canSync || canAbandon" class="coordination-actions">
          <button v-if="coordination.canDetach" id="detach-node" type="button" :disabled="!writable"
            @click="emit('coordinate', star.catalog_id, 'detach_outer_node')">{{ t('detachNode') }}</button>
          <button v-if="coordination.canSync" id="sync-node" type="button" :disabled="!writable"
            @click="emit('coordinate', star.catalog_id, 'sync')">{{ t('syncNode') }}</button>
          <button v-if="canAbandon" type="button" class="danger-btn" :disabled="!writable"
            @click="emit('abandon', star.catalog_id)">{{ t('abandonNode') }}</button>
        </div>

        <div v-if="star.catalog_id !== coreId" class="subblock dispatch-box">
          <template v-if="expeditionPrereqLocked">
            <div class="prereq-card" role="status">
              <div class="prereq-head">{{ t('expeditionPrereqHeading') }}</div>
              <div class="prereq-grid">
                <div class="prereq-item" :class="{ 'is-met': worldsNow >= 2 }">
                  <div class="prereq-meta">
                    <span>{{ t('prereqWorld') }}</span>
                    <strong>{{ worldsNow }} / 2</strong>
                  </div>
                  <div class="mini-bar"><span :style="{ width: `${Math.min(100, (worldsNow / 2) * 100)}%` }"></span></div>
                </div>
                <div class="prereq-item" :class="{ 'is-met': persistLv >= 1 }">
                  <div class="prereq-meta">
                    <span>{{ t('prereqPersist') }}</span>
                    <strong>Lv.{{ persistLv }} / 1</strong>
                  </div>
                  <div class="mini-bar"><span :style="{ width: `${Math.min(100, (persistLv / 1) * 100)}%` }"></span></div>
                </div>
              </div>
            </div>
          </template>
          <template v-else>
            <template v-if="route?.load">
              <label class="field-label">
                <span>{{ t('requestedPayload') }}</span>
                <input v-model="payloadInput" inputmode="decimal" :disabled="!writable" :aria-invalid="invalidPayload" :placeholder="t('autoPayload')" />
              </label>
            </template>
            <button type="button" class="primary" :disabled="!canDispatch" @click="emit('dispatch')">{{ dispatchLabel }}</button>
          </template>
        </div>
      </template>

      <template v-else-if="inspectorTab === 'access' && eligibleStation">
        <p class="meta-line">{{ t(agreement?.survey_received ? 'stationSurveyReceived' : 'stationSurveyAbsent') }}</p>
        <dl class="readouts">
          <div v-if="stationStock !== undefined"><dt>{{ t('stationEstimatedStock') }}</dt><dd>{{ tonnes.format(stationStock) }} t</dd></div>
          <div v-if="report?.local_government"><dt>{{ t('localRepairReserve') }}</dt><dd>{{ tonnes.format(report.local_government.repair_reserve_t) }} t</dd></div>
          <div v-if="agreement?.dispatch?.approval"><dt>{{ t('approvedRequest') }}</dt><dd>{{ tonnes.format(agreement.dispatch.approval.offered_t) }} / {{ tonnes.format(agreement.dispatch.approval.requested_t) }} t</dd></div>
          <div v-if="agreement?.dispatch"><dt>{{ t('authorizedFreight') }}</dt><dd>{{ tonnes.format(nowSim < agreement.dispatch.valid_until_sim_s ? agreement.dispatch.remaining_t : 0) }} t</dd></div>
          <div v-if="agreement?.dispatch"><dt>{{ t('accessExpiry') }}</dt><dd>{{ yearShort(agreement.dispatch.valid_until_sim_s) }} {{ t('simYearUnit') }}</dd></div>
        </dl>
        <p v-if="agreement?.observations && nowSim < agreement.observations.valid_until_sim_s" class="meta-line">{{ t('stationObsActive') }} {{ yearShort(agreement.observations.valid_until_sim_s) }}</p>
        <p v-if="agreement?.construction && nowSim < agreement.construction.valid_until_sim_s" class="meta-line">{{ t('stationConstructionActive') }} {{ yearShort(agreement.construction.valid_until_sim_s) }}</p>
        <p v-if="agreement?.facilities" class="meta-line">{{ t('remoteFacilities') }} · {{ t('power_plant') }} {{ agreement.facilities.power_plant_t }} t · {{ t('workshop') }} {{ agreement.facilities.workshop_t }} t</p>
        <p v-if="agreement?.pending" class="status-line" role="status">{{ t('accessPending') }}</p>
        <p v-if="agreement?.timed_out" class="warn-line" role="status">{{ t('accessTimeout') }}</p>

        <form class="stack-form" @submit.prevent="requestAccess">
          <UiCheckbox v-model="shareSurvey" :disabled="!writable">{{ t('requestSurvey') }}</UiCheckbox>
          <UiCheckbox v-model="shareObservations" :disabled="!writable">{{ t('requestObservations') }}</UiCheckbox>
          <UiCheckbox v-model="allowConstruction" :disabled="!writable">{{ t('requestConstruction') }}</UiCheckbox>
          <label class="field-label"><span>{{ t('requestFreight') }}</span><input v-model="dispatchTonnes" type="number" min="0" step="any" required /></label>
          <label class="field-label"><span>{{ t('accessTerm') }}</span><input v-model="termYears" type="number" min="0" step="any" required /></label>
          <button type="submit" class="primary" :disabled="!writable || !!agreement?.pending || !(Number(termYears) > 0) || !(shareSurvey || shareObservations || allowConstruction || Number(dispatchTonnes) > 0)">{{ t('requestAccess') }}</button>
        </form>

        <div v-if="agreement?.construction && nowSim < agreement.construction.valid_until_sim_s" class="coordination-actions">
          <button type="button" :disabled="!writable || stationAllocatableStock(stationStock ?? 0,report?.local_government) < 20" @click="emit('remoteBuild', star.catalog_id, 'power_plant')">{{ t('buildRemotePower') }}</button>
          <button type="button" :disabled="!writable || stationAllocatableStock(stationStock ?? 0,report?.local_government) < 20" @click="emit('remoteBuild', star.catalog_id, 'workshop')">{{ t('buildRemoteWorkshop') }}</button>
        </div>
      </template>

      <template v-else-if="inspectorTab === 'survey' && view?.['self.exploration']">
        <SurveyPanel :locale="locale" :exploration="view['self.exploration']" :node-id="star.catalog_id"
          :writable="writable" :t="t" @analyze="(nid, site) => emit('analyze', nid, site)" />
      </template>
    </div>
  </aside>
</template>
