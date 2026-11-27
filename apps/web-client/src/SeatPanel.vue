<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { coordinationControls, type expeditionRoute } from '@stars/client-core';
import { SIM_SECONDS_PER_YEAR, stationFreightStock, type PublicCatalog, type SeatViewProjection } from '@stars/contracts';
import type { TranslationKey } from '@stars/i18n';

const props = defineProps<{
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
}>();
const payloadInput = defineModel<string>('payloadInput', {required:true});
const tonnes = new Intl.NumberFormat(undefined,{maximumSignificantDigits:6});
const emit = defineEmits<{
  select: [id: string | undefined];
  dispatch: [];
  extraction: [fraction:number];
  access:[node:string,dispatchTonnes:number,termYears:number,shareSurvey:boolean,shareObservations:boolean,allowConstruction:boolean];
  coordinate: [id: string, mode: 'detach_outer_node' | 'sync'];
  abandon: [id: string];
  remoteBuild: [id: string, dimension: 'power_plant' | 'workshop'];
}>();
const telemetry = computed(() => props.view?.['self.telemetry']);
const homeFreight = computed(() => props.view?.['self.network'].home_freight);
const raw=computed(()=>homeFreight.value?.feedstock);
const extractionInput=ref('');
watch(()=>raw.value?.extraction_power_fraction,value=>{extractionInput.value=value===undefined?'':String(value*100);},{immediate:true});
const extractionShare=computed(()=>Number(extractionInput.value)/100);
const validExtraction=computed(()=>props.writable && extractionInput.value.trim()!=='' && extractionShare.value>=0 && extractionShare.value<=1);
const star = computed(() => props.catalog.find(entry => entry.catalog_id === props.selected));
const report = computed(() => props.view?.['self.network'].nodes.find(node => node.node_id === props.selected));
const lastShipment = computed(() => props.view?.['self.network'].active_expeditions.filter(route => route.target_node_id === props.selected).at(-1));
const starStatus = computed(() => report.value?.last_confirmed_status ??
  props.view?.['self.network'].pending_frontier_requests.filter(request => request.target_node_id === props.selected).at(-1)?.status ?? 'catalog');
const coordination = computed(() => coordinationControls(props.view, props.selected));
const accessBook=computed(()=>props.view?.['self.network'].station_access);
const agreement=computed(()=>props.selected ? accessBook.value?.[props.selected] : undefined);
const dispatchTonnes=ref('0'),termYears=ref('20'),shareSurvey=ref(true),shareObservations=ref(true),allowConstruction=ref(false);
const coreId=computed(()=>telemetry.value?.core_node_id ?? 'A');
const eligibleStation=computed(()=>!!accessBook.value && props.selected!==coreId.value && !!report.value && ['confirmed','detached_autonomous'].includes(starStatus.value));
const canAbandon=computed(()=>!!props.selected && props.selected!==coreId.value && !!report.value && ['confirmed','detached_autonomous'].includes(starStatus.value));
const stationStock=computed(()=>{
  const id=props.selected,net=props.view?.['self.network'];
  if (!eligibleStation.value || !id || !report.value || !net?.freight_draws) return;
  return stationFreightStock(props.nowSim,net.freight_draws[id]??report.value.t_arrive_sim_s,net.freight_remainders?.[id]);
});
function requestAccess() {
  if (!eligibleStation.value || !props.writable || !props.selected || agreement.value?.pending) return;
  const tonnes=Number(dispatchTonnes.value),years=Number(termYears.value);
  if (Number.isFinite(tonnes) && tonnes>=0 && Number.isFinite(years) && years>0 && (tonnes>0 || shareSurvey.value || shareObservations.value || allowConstruction.value))
    emit('access',props.selected,tonnes,years,shareSurvey.value,shareObservations.value,allowConstruction.value);
}
const hints: Partial<Record<TranslationKey, TranslationKey>> = {
  ship_lost: 'retryExpedition', station_failed: 'retryExpedition',
  incomplete:'progressHint', relay_only: 'relayHint',
  confirmed: 'confirmedHint', detached_autonomous: 'autonomousHint', lost: 'lostHint', destroyed: 'destroyedHint',
  seceded: 'secededHint', timeout: 'timeoutHint', pending: 'pendingHint',
};
const year = (seconds: number) => `${(seconds / SIM_SECONDS_PER_YEAR).toFixed(2)} SIM YR`;
</script>

<template>
  <aside class="instrument">
    <div class="instrument-title">{{ t('details') }}</div>
    <div class="metrics">
      <div><span>{{ t('confirmed') }}</span><strong id="confirmed">{{ telemetry?.controlled_node_count ?? '—' }}</strong></div>
      <div><span>{{ t('reachable') }}</span><strong id="reachable">{{ telemetry?.known_reachable_node_count ?? '—' }}</strong></div>
      <div><span>{{ t('persist') }}</span><strong id="persist">{{ telemetry?.r_persist.toFixed(2) ?? '—' }}</strong></div>
    </div>
    <dl class="readouts">
      <div v-if="telemetry?.birth_k !== undefined"><dt>{{ t('startingDevelopment') }}</dt><dd>K {{ telemetry.birth_k.toFixed(4) }}</dd></div>
      <div><dt>{{ t('radius') }}</dt><dd id="cradle">{{ telemetry ? `${telemetry.cradle_span_ly.toFixed(2)} LY` : '—' }}</dd></div>
      <div><dt>{{ t('target') }}</dt><dd id="sync">{{ telemetry ? `${telemetry.active_sync_span_ly.toFixed(2)} LY` : '—' }}</dd></div>
      <div><dt>{{ t('flights') }}</dt><dd id="flights">{{ telemetry?.expeditions_in_flight_count ?? '—' }}</dd></div>
      <div><dt>{{ t('autonomous') }}</dt><dd id="autonomous">{{ telemetry?.detached_autonomous_node_count ?? '—' }}</dd></div>
    </dl>
    <details v-if="telemetry?.birth_traits">
      <summary>{{ t('birthTraits') }}</summary>
      <dl class="readouts">
        <div><dt>{{ t('birthLabor') }}</dt><dd>{{ (100 * telemetry.birth_traits.p_pop).toFixed(1) }}%</dd></div>
        <div><dt>{{ t('birthResearch') }}</dt><dd>{{ (100 * telemetry.birth_traits.i_sci).toFixed(1) }}%</dd></div>
        <div><dt>{{ t('birthCoordination') }}</dt><dd>{{ (100 * telemetry.birth_traits.s_org).toFixed(1) }}%</dd></div>
      </dl>
    </details>
    <details v-if="homeFreight" open>
      <summary>{{ t('homeIndustry') }}</summary>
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
      <form v-if="raw" @submit.prevent="validExtraction && emit('extraction',extractionShare)">
        <label>{{ t('miningPower') }} <input type="number" min="0" max="100" step="any" required :disabled="!writable" :value="extractionInput" @input="extractionInput=($event.target as HTMLInputElement).value" /></label>
        <button :disabled="!validExtraction">{{ t('applyMiningPower') }}</button>
      </form>
    </details>
    <div class="catalog-head">{{ t('select') }}</div>
    <div id="catalog" class="catalog">
      <button v-for="entry in catalog" :key="entry.catalog_id" :data-star="entry.catalog_id"
        :aria-pressed="entry.catalog_id === selected" @click="emit('select', entry.catalog_id)">
        {{ entry.label }} · {{ entry.spectral_type }}
      </button>
    </div>
    <article v-if="star" id="detail">
      <div class="detail-heading">
        <h2 id="node-label">{{ star.label }}</h2>
        <button id="close-detail" class="text-button" :aria-label="t('close')" @click="emit('select', undefined)">×</button>
      </div>
      <p id="node-state" class="node-state" :data-state="starStatus">{{ t(starStatus) }}</p>
      <p id="node-description">{{ t(hints[starStatus] ?? 'catalogHint') }}</p>
      <dl>
        <div><dt>{{ t('sampled') }}</dt><dd id="sampled">{{ report ? year(report.t_source_sim_s) : t('unknown') }}</dd></div>
        <div><dt>{{ t('arrived') }}</dt><dd id="arrived">{{ report ? year(report.t_arrive_sim_s) : '—' }}</dd></div>
        <div><dt>{{ t('age') }}</dt><dd id="report-age">{{ report ? year(Math.max(0, nowSim - report.t_source_sim_s)) : '—' }}</dd></div>
        <div v-if="lastShipment?.payload_t !== undefined"><dt>{{ t('dispatchedPayload') }}</dt><dd>{{ tonnes.format(lastShipment.payload_t) }} t</dd></div>
      </dl>
      <section v-if="eligibleStation">
        <h3>{{ t('stationAccess') }}</h3>
        <p>{{ t(agreement?.survey_received?'stationSurveyReceived':'stationSurveyAbsent') }}</p>
        <p v-if="stationStock !== undefined">{{ t('stationEstimatedStock') }} {{ tonnes.format(stationStock) }} t</p>
        <p v-if="agreement?.observations && nowSim < agreement.observations.valid_until_sim_s">{{ t('stationObsActive') }} {{ year(agreement.observations.valid_until_sim_s) }}</p>
        <p v-if="agreement?.construction && nowSim < agreement.construction.valid_until_sim_s">{{ t('stationConstructionActive') }} {{ year(agreement.construction.valid_until_sim_s) }}</p>
        <p v-if="agreement?.facilities">{{ t('remoteFacilities') }} · {{ t('power_plant') }} {{ agreement.facilities.power_plant_t }} t · {{ t('workshop') }} {{ agreement.facilities.workshop_t }} t</p>
        <p v-if="agreement?.dispatch">{{ t('authorizedFreight') }} {{ tonnes.format(nowSim<agreement.dispatch.valid_until_sim_s ? agreement.dispatch.remaining_t : 0) }} t · {{ t('accessExpiry') }} {{ year(agreement.dispatch.valid_until_sim_s) }}</p>
        <p v-if="agreement?.pending" role="status">{{ t('accessPending') }}</p>
        <p v-if="agreement?.timed_out" role="status">{{ t('accessTimeout') }}</p>
        <form @submit.prevent="requestAccess">
          <label><input v-model="shareSurvey" type="checkbox" /> {{ t('requestSurvey') }}</label>
          <label><input v-model="shareObservations" type="checkbox" /> {{ t('requestObservations') }}</label>
          <label><input v-model="allowConstruction" type="checkbox" /> {{ t('requestConstruction') }}</label>
          <label>{{ t('requestFreight') }} <input v-model="dispatchTonnes" type="number" min="0" step="any" required /></label>
          <label>{{ t('accessTerm') }} <input v-model="termYears" type="number" min="0" step="any" required /></label>
          <button :disabled="!writable || !!agreement?.pending || !(Number(termYears)>0) || !(shareSurvey || shareObservations || allowConstruction || Number(dispatchTonnes)>0)">{{ t('requestAccess') }}</button>
        </form>
        <div v-if="agreement?.construction && nowSim < agreement.construction.valid_until_sim_s" class="coordination-actions">
          <button type="button" :disabled="!writable || (stationStock ?? 0) < 20" @click="emit('remoteBuild', star.catalog_id, 'power_plant')">{{ t('buildRemotePower') }}</button>
          <button type="button" :disabled="!writable || (stationStock ?? 0) < 20" @click="emit('remoteBuild', star.catalog_id, 'workshop')">{{ t('buildRemoteWorkshop') }}</button>
        </div>
      </section>
      <div class="coordination-actions">
        <button v-if="coordination.canDetach" id="detach-node" :disabled="!writable"
          @click="emit('coordinate', star.catalog_id, 'detach_outer_node')">{{ t('detachNode') }}</button>
        <button v-if="coordination.canSync" id="sync-node" :disabled="!writable"
          @click="emit('coordinate', star.catalog_id, 'sync')">{{ t('syncNode') }}</button>
        <button v-if="canAbandon" type="button" :disabled="!writable"
          @click="emit('abandon', star.catalog_id)">{{ t('abandonNode') }}</button>
      </div>
    </article>
    <p v-if="route" id="route-preview">{{ t('expeditionOrigin') }} {{ route.origin.label }} · {{ t('expeditionReceiptEstimate') }} {{ route.receiptMinutes.toFixed(1) }} {{ t('realMinutes') }}</p>
    <p v-if="route && route.progress > 0">{{ t('knownWork') }} {{ (100 * route.progress).toFixed(1) }}%</p>
    <template v-if="route?.load">
      <label>{{ t('requestedPayload') }}
        <input v-model="payloadInput" inputmode="decimal" :disabled="!writable" :aria-invalid="invalidPayload" :placeholder="t('autoPayload')" />
      </label>
      <p>{{ t('freightStock') }} {{ tonnes.format(route.load.stock) }} t · {{ t('flightStores') }} {{ tonnes.format(route.load.consumables) }} t</p>
      <p v-if="!invalidPayload && route.load.shortage > 0">{{ t('freightShortage') }} {{ tonnes.format(route.load.shortage) }} t</p>
      <p v-else-if="!invalidPayload && route.load.payload > 0">{{ t('deliveredLoad') }} {{ tonnes.format(route.load.payload) }} t · {{ t('freightRemaining') }} {{ tonnes.format(route.load.remainder) }} t</p>
    </template>
    <p v-if="route && !invalidPayload && !route.load?.shortage && route.load?.payload !== 0" id="expedition-odds">{{ t('shipLossRisk') }} {{ (100 * route.risk.shipLoss).toFixed(1) }}% ·
      {{ t('incomplete') }} {{ (100 * route.risk.stationFailure).toFixed(1) }}% ·
      {{ t('stationSuccess') }} {{ (100 * route.risk.success).toFixed(1) }}%</p>
    <p v-if="route?.exceedsSyncRadius" id="route-risk">{{ t('expeditionSyncRisk') }}</p>
    <button id="dispatch" class="primary" :disabled="!canDispatch" @click="emit('dispatch')">{{ dispatchLabel }}</button>
    <p id="status" role="status">{{ status }}</p>
  </aside>
</template>
