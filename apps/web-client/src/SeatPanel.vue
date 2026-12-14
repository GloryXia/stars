<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { coordinationControls, type expeditionRoute } from '@stars/client-core';
import {
  SIM_SECONDS_PER_YEAR,
  propellantPerLyOf,
  stationFreightStock,
  type BlackoutWagerChoice,
  type PublicCatalog,
  type SeatViewProjection,
  type SurveySite,
} from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import type { ShareableLightLetter } from './light-letter-card.js';
import SurveyPanel from './SurveyPanel.vue';

const props = withDefaults(
  defineProps<{
    panelMode?: 'expedition' | 'inspector';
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
    undiscoveredCount?: number;
    t: (key: TranslationKey) => string;
  }>(),
  {
    panelMode: 'expedition',
    locale: 'zh-CN',
    undiscoveredCount: 0,
  },
);

const payloadInput = defineModel<string>('payloadInput', { required: true });
const tonnes = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 });
const emit = defineEmits<{
  select: [id: string | undefined];
  dispatch: [];
  coordinate: [id: string, mode: 'detach_outer_node' | 'sync'];
  abandon: [id: string];
  analyze: [nodeId: string, site: SurveySite];
  wager: [expId: string, choice: BlackoutWagerChoice];
  shareLightLetter: [card: ShareableLightLetter];
  goObservatory: [];
  goSurvey: [];
}>();

const inspectorTab = ref<'overview' | 'survey'>('overview');
const sheetExpanded = ref(false);
watch(() => props.selected, () => {
  inspectorTab.value = 'overview';
  sheetExpanded.value = false;
});

const telemetry = computed(() => props.view?.['self.telemetry']);
const species = computed(() => telemetry.value?.species);
const star = computed(() => props.catalog.find(entry => entry.catalog_id === props.selected));
const report = computed(() => props.view?.['self.network'].nodes.find(node => node.node_id === props.selected));
const autonomousBranch = computed(() =>
  props.view?.['self.network'].autonomous_branches?.find(b => b.node_id === props.selected),
);
const lastShipment = computed(() =>
  props.view?.['self.network'].active_expeditions.filter(r => r.target_node_id === props.selected).at(-1),
);
const starStatus = computed(
  () =>
    report.value?.last_confirmed_status ??
    props.view?.['self.network'].pending_frontier_requests.filter(req => req.target_node_id === props.selected).at(-1)?.status ??
    'catalog',
);
const coordination = computed(() => coordinationControls(props.view, props.selected));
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

const expeditionPrereqLocked = computed(() => (telemetry.value?.n_worlds ?? 1) < 2 && !!props.view?.['self.exploration']);
const worldsNow = computed(() => telemetry.value?.n_worlds ?? 1);

const canAbandon = computed(
  () =>
    !!props.selected &&
    props.selected !== coreId.value &&
    !!report.value &&
    ['confirmed', 'detached_autonomous'].includes(starStatus.value),
);

const stationStock = computed(() => {
  const id = props.selected;
  const net = props.view?.['self.network'];
  if (!id || id === coreId.value || !report.value || report.value.last_confirmed_status === 'destroyed' || !net?.freight_draws) {
    return undefined;
  }
  return stationFreightStock(props.nowSim, net.freight_draws[id] ?? report.value.t_arrive_sim_s, net.freight_remainders?.[id]);
});

function nodeStatusFor(id: string): TranslationKey {
  const rep = props.view?.['self.network'].nodes.find(n => n.node_id === id);
  if (rep) return rep.last_confirmed_status;
  const req = props.view?.['self.network'].pending_frontier_requests.filter(r => r.target_node_id === id).at(-1);
  return req?.status ?? 'catalog';
}

function starDistFor(entry: PublicCatalog[number]): number {
  const origin = coreStar.value?.local_pos_vec3 ?? [0, 0, 0];
  return Math.hypot(
    entry.local_pos_vec3[0] - origin[0],
    entry.local_pos_vec3[1] - origin[1],
    entry.local_pos_vec3[2] - origin[2],
  );
}

const hints: Partial<Record<TranslationKey, TranslationKey>> = {
  ship_lost: 'retryExpedition',
  station_failed: 'retryExpedition',
  incomplete: 'progressHint',
  confirmed: 'confirmedHint',
  detached_autonomous: 'autonomousHint',
  destroyed: 'destroyedHint',
  timeout: 'timeoutHint',
  pending: 'pendingHint',
};
const yearShort = (seconds: number) => `T+ ${(seconds / SIM_SECONDS_PER_YEAR).toFixed(1)}`;

const homeStockT = computed(() => props.view?.['self.network'].home_freight?.stock ?? 0);
const isFrontierMode = computed(() => !!props.view?.['self.exploration']);

const activeBlackoutExp = computed(() => {
  const list = props.view?.['self.network'].active_expeditions ?? [];
  return (
    list.find((e) => e.status === 'awaiting_receipt') ??
    list.find((e) => e.status === 'in_flight')
  );
});

const latestSettledExp = computed(() => {
  const list = props.view?.['self.network'].active_expeditions ?? [];
  return [...list]
    .reverse()
    .find((e) => !['scheduled', 'in_flight', 'awaiting_receipt'].includes(e.status));
});

function buildExpeditionShareCard(
  exp: SeatViewProjection['self.network']['active_expeditions'][number],
): ShareableLightLetter {
  const isZh = props.locale === 'zh-CN';
  const targetStar = props.catalog.find((s) => s.catalog_id === exp.target_node_id);
  const originStar = coreStar.value;
  const distLy = Math.hypot(
    exp.target_local_pos_vec3[0] - exp.origin_local_pos_vec3[0],
    exp.target_local_pos_vec3[1] - exp.origin_local_pos_vec3[1],
    exp.target_local_pos_vec3[2] - exp.origin_local_pos_vec3[2],
  );
  const launchYr = exp.t_launch_sim_s / SIM_SECONDS_PER_YEAR;
  const emitYr = exp.eta_sim_s / SIM_SECONDS_PER_YEAR;
  const nodeRep = props.view?.['self.network'].nodes.find((n) => n.node_id === exp.target_node_id);
  const arriveYr = nodeRep
    ? nodeRep.t_arrive_sim_s / SIM_SECONDS_PER_YEAR
    : emitYr + distLy;
  const sectorLabel = telemetry.value?.sector
    ? `${telemetry.value.sector.sector_id} · G${props.view?.civ_gen ?? 1}`
    : `G${props.view?.civ_gen ?? 1}`;
  const routeLabel = `${originStar?.label ?? 'A'} (${originStar?.spectral_type ?? 'G'}) → ${targetStar?.label ?? exp.target_node_id} (${targetStar?.spectral_type ?? '?'}) · ${distLy.toFixed(2)} LY`;

  const w = exp.blackout_wager;
  const knownEvidence = w
    ? isZh
      ? `T+ ${(w.decided_sim_s / SIM_SECONDS_PER_YEAR).toFixed(1)} 年处于 ${distLy.toFixed(1)} 年光速黑障期；仅知 T+ ${launchYr.toFixed(1)} 年以 ${exp.speed_c.toFixed(2)}c 派舰${exp.payload_t ? `（载荷 ${exp.payload_t.toFixed(1)} t）` : ''}，母星库存余 ${w.stock_at_decision_t.toFixed(1)} t。`
      : `At T+ ${(w.decided_sim_s / SIM_SECONDS_PER_YEAR).toFixed(1)} yr inside a ${distLy.toFixed(1)}-yr blackout; only knew ${exp.speed_c.toFixed(2)}c fleet launched at T+ ${launchYr.toFixed(1)} yr${exp.payload_t ? ` (${exp.payload_t.toFixed(1)} t payload)` : ''}, home stock ${w.stock_at_decision_t.toFixed(1)} t.`
    : isZh
      ? `T+ ${launchYr.toFixed(1)} 年以 ${exp.speed_c.toFixed(2)}c 派舰前往 ${distLy.toFixed(2)} 光年外目标；在 T+ ${emitYr.toFixed(1)}–${arriveYr.toFixed(1)} 年因果盲区内，母星无法获知远端生死。`
      : `Dispatched ${exp.speed_c.toFixed(2)}c fleet at T+ ${launchYr.toFixed(1)} yr across ${distLy.toFixed(2)} ly; across T+ ${emitYr.toFixed(1)}–${arriveYr.toFixed(1)} yr causal blackout, remote fate was unknowable.`;

  const wagerSummary = w
    ? props.t(`blackoutLocked_${w.choice}`)
    : isZh
      ? '保持静默常规备货，未动用盲发预置舱与紧急防卫锁仓。'
      : 'Held baseline depot reserves without committing a blind capsule or defense lock.';

  const statusText = props.t(exp.status as TranslationKey);
  const wagerOutcomeText =
    w && w.resolved_outcome !== 'pending'
      ? ` · ${props.t(`blackoutOutcome_${w.resolved_outcome}`)}`
      : '';
  const progressNote =
    exp.reported_progress !== undefined && exp.status !== 'confirmed'
      ? ` (${(exp.reported_progress * 100).toFixed(0)}%)`
      : '';
  const outcomeSummary = `${statusText}${progressNote}${wagerOutcomeText}`;

  const quote = isZh
    ? `跨越 ${distLy.toFixed(2)} 光年，这封回执在黑夜里走了 ${distLy.toFixed(1)} 年才抵达母星。`
    : `Across ${distLy.toFixed(2)} light-years, this receipt traveled ${distLy.toFixed(1)} years through the dark to reach home.`;

  return {
    kind: 'expedition_receipt',
    sector_label: sectorLabel,
    route_label: routeLabel,
    distance_ly: distLy,
    launch_year: launchYr,
    speed_c: exp.speed_c,
    emit_year: emitYr,
    arrive_year: arriveYr,
    known_evidence: knownEvidence,
    wager_summary: wagerSummary,
    outcome_summary: outcomeSummary,
    quote,
  };
}

function shareFromInspector() {
  if (lastShipment.value && !['scheduled', 'in_flight', 'awaiting_receipt'].includes(lastShipment.value.status)) {
    emit('shareLightLetter', buildExpeditionShareCard(lastShipment.value));
    return;
  }
  if (!star.value || !report.value) return;
  const isZh = props.locale === 'zh-CN';
  const emitYr = report.value.t_source_sim_s / SIM_SECONDS_PER_YEAR;
  const arriveYr = report.value.t_arrive_sim_s / SIM_SECONDS_PER_YEAR;
  const sectorLabel = telemetry.value?.sector
    ? `${telemetry.value.sector.sector_id} · G${props.view?.civ_gen ?? 1}`
    : `G${props.view?.civ_gen ?? 1}`;
  emit('shareLightLetter', {
    kind: 'expedition_receipt',
    sector_label: sectorLabel,
    route_label: `${coreStar.value?.label ?? 'A'} → ${star.value.label} (${star.value.spectral_type}) · ${starDistanceLy.value.toFixed(2)} LY`,
    distance_ly: starDistanceLy.value,
    emit_year: emitYr,
    arrive_year: arriveYr,
    known_evidence: isZh
      ? `最新抵达报告采样自 ${ (reportAgeYr.value ?? starDistanceLy.value).toFixed(1) } 年前；当下真实现状仍处于光锥之外。`
      : `Latest arrived report was sampled ${(reportAgeYr.value ?? starDistanceLy.value).toFixed(1)} yr ago; present reality lies outside our light cone.`,
    wager_summary: props.t(starStatus.value),
    outcome_summary: props.t(hints[starStatus.value] ?? 'confirmedHint'),
    quote: lightLetterQuote.value,
  });
}
</script>

<template>
  <!-- Mode 1: Star Network & 0.10c Expedition Dispatch -->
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
        <button
          v-for="entry in catalog"
          :key="entry.catalog_id"
          type="button"
          class="star-card"
          :data-star="entry.catalog_id"
          :data-state="nodeStatusFor(entry.catalog_id)"
          :aria-pressed="entry.catalog_id === selected"
          @click="emit('select', entry.catalog_id)"
        >
          <div class="star-card-head">
            <strong>{{ entry.label }} · {{ entry.spectral_type }}</strong>
            <span class="star-card-dist">{{ starDistFor(entry) > 0.01 ? `${starDistFor(entry).toFixed(1)} LY` : '0.0 LY' }}</span>
          </div>
          <small>{{ t(nodeStatusFor(entry.catalog_id)) }}</small>
        </button>
      </div>
      <div v-if="undiscoveredCount > 0" class="prereq-card" role="status">
        <p class="meta-line">{{ t('undiscoveredStarsHint') }}</p>
        <div class="btn-row">
          <button type="button" class="ghost-btn" @click="emit('goObservatory')">{{ t('goBuildObservatory') }}</button>
          <button type="button" class="ghost-btn" @click="emit('goSurvey')">{{ t('goSurvey') }}</button>
        </div>
      </div>
    </div>

    <div class="subblock dispatch-box">
      <template v-if="expeditionPrereqLocked">
        <div class="prereq-card" role="status">
          <div class="prereq-head">{{ t('expeditionPrereqHeading') }}</div>
          <div class="prereq-item" :class="{ 'is-met': worldsNow >= 2 }">
            <div class="prereq-meta">
              <span>{{ t('prereqWorld') }}</span>
              <strong>{{ worldsNow }} / 2</strong>
            </div>
            <div class="mini-bar"><span :style="{ width: `${Math.min(100, (worldsNow / 2) * 100)}%` }"></span></div>
          </div>
          <p class="meta-line">{{ t('expeditionLocked') }}</p>
        </div>
      </template>
      <template v-else>
        <p v-if="route" id="route-preview" class="meta-line">
          {{ t('expeditionOrigin') }} <strong>{{ route.origin.label }}</strong> → <strong>{{ route.target.label }}</strong>
          · {{ route.speedC.toFixed(2) }}c (γ={{ route.lorentzGamma.toFixed(3) }})
          · {{ t('expeditionReceiptEstimate') }} {{ route.receiptMinutes.toFixed(1) }} {{ t('realMinutes') }}
        </p>
        <p v-if="route?.laserSailNeedsDyson" class="meta-line">{{ t('laserSailNeedsDysonHint') }}</p>
        <p v-if="route && route.gmcErosionMult > 1.01" class="warn-line">
          {{ locale === 'zh-CN' ? `致密分子云穿越中 · 高速介质冲刷风险 ×${route.gmcErosionMult.toFixed(2)}` : `GMC passage active · ISM dust erosion ×${route.gmcErosionMult.toFixed(2)}` }}
        </p>
        <p v-if="route && route.progress > 0" class="meta-line">{{ t('knownWork') }} {{ (100 * route.progress).toFixed(1) }}%</p>
        <template v-if="route?.load">
          <label class="field-label">
            <span>{{ t('requestedPayload') }}</span>
            <input
              v-model="payloadInput"
              inputmode="decimal"
              :disabled="!writable"
              :aria-invalid="invalidPayload"
              :placeholder="t('autoPayload')"
            />
          </label>
          <p class="meta-line">
            {{ t('freightStock') }} {{ tonnes.format(route.load.stock) }} t ·
            {{ t('flightStores') }} {{ tonnes.format(route.load.consumables) }} t ({{ propellantPerLyOf(route.propulsion).toFixed(1) }} t/ly)
          </p>
          <p v-if="!invalidPayload && route.load.shortage > 0" class="warn-line">
            {{ t('freightShortage') }} {{ tonnes.format(route.load.shortage) }} t
          </p>
          <p v-else-if="!invalidPayload && route.load.payload > 0" class="meta-line">
            {{ t('deliveredLoad') }} {{ tonnes.format(route.load.payload) }} t ·
            {{ t('freightRemaining') }} {{ tonnes.format(route.load.remainder) }} t
          </p>
        </template>
        <p v-if="route && !invalidPayload && !route.load?.shortage && route.load?.payload !== 0" id="expedition-odds" class="meta-line">
          {{ t('shipLossRisk') }} {{ (100 * route.risk.shipLoss).toFixed(1) }}% ·
          {{ t('stationFailureRisk') }} {{ (100 * route.risk.stationFailure).toFixed(1) }}% ·
          {{ t('stationSuccess') }} {{ (100 * route.risk.success).toFixed(1) }}%
        </p>
        <p v-if="route?.exceedsSyncRadius" id="route-risk" class="warn-line">{{ t('expeditionSyncRisk') }}</p>
        <button id="dispatch" type="button" class="primary" :disabled="!canDispatch" @click="emit('dispatch')">
          {{ dispatchLabel }}
        </button>
        <p v-if="status" id="status" class="status-line" role="status">{{ status }}</p>
      </template>
    </div>

    <!-- Causal Blackout Strategic Wager Box (in_flight / awaiting_receipt) -->
    <div v-if="isFrontierMode && activeBlackoutExp" class="subblock stack-form">
      <div class="subblock-title">
        {{ t('blackoutHeading') }} · {{ activeBlackoutExp.target_node_id }}
      </div>
      <p class="meta-line">
        {{ t(activeBlackoutExp.status === 'awaiting_receipt' ? 'blackoutAwaitingDesc' : 'blackoutInFlightDesc') }}
      </p>
      <template v-if="!activeBlackoutExp.blackout_wager">
        <p class="meta-line">
          {{ t('freightStock') }}: <strong>{{ tonnes.format(homeStockT) }} t</strong>
        </p>
        <div class="btn-row">
          <button
            type="button"
            class="ghost-btn"
            :disabled="!writable || homeStockT < 8"
            :title="t('blackoutDefenseHint')"
            @click="emit('wager', activeBlackoutExp.exp_id, 'defense_reserve')"
          >
            {{ t('blackoutBtnDefense') }}
          </button>
          <button
            type="button"
            class="primary"
            :disabled="!writable || homeStockT < 12"
            :title="t('blackoutResupplyHint')"
            @click="emit('wager', activeBlackoutExp.exp_id, 'blind_resupply')"
          >
            {{ t('blackoutBtnResupply') }}
          </button>
        </div>
        <p class="meta-line">{{ t('blackoutDefenseHint') }}</p>
        <p class="meta-line">{{ t('blackoutResupplyHint') }}</p>
      </template>
      <template v-else>
        <p class="status-line">
          {{ t(`blackoutLocked_${activeBlackoutExp.blackout_wager.choice}`) }} · {{ t('blackoutOutcome_pending') }}
        </p>
      </template>
    </div>

    <!-- Settled Expedition Shareable Light-Letter Postmark Entry -->
    <div v-if="latestSettledExp" class="subblock stack-form">
      <p v-if="latestSettledExp.blackout_wager && latestSettledExp.blackout_wager.resolved_outcome !== 'pending'" class="status-line">
        {{ t(`blackoutOutcome_${latestSettledExp.blackout_wager.resolved_outcome}`) }}
      </p>
      <button
        type="button"
        class="ghost-btn"
        @click="emit('shareLightLetter', buildExpeditionShareCard(latestSettledExp))"
      >
        ✉ {{ t('shareLightLetterBtn') }} ({{ latestSettledExp.target_node_id }})
      </button>
    </div>
  </div>

  <!-- Mode 2: Right Context-Sensitive Star Inspector & Light-Letter Postmark Card -->
  <aside v-else-if="star" id="detail" class="star-inspector" :class="{ 'is-expanded': sheetExpanded }" aria-labelledby="node-label">
    <button type="button" class="sheet-handle" :aria-label="t('details')" @click="sheetExpanded = !sheetExpanded">
      <span></span>
    </button>
    <div class="inspector-header">
      <div class="inspector-title-group">
        <span class="eyebrow">{{ t('details') }} · {{ starDistanceLy.toFixed(2) }} LY</span>
        <h2 id="node-label">{{ star.label }} · {{ star.spectral_type }}</h2>
        <p class="inspector-sub">{{ t('oneWayLight') }} {{ starDistanceLy.toFixed(1) }} {{ t('simYearUnit') }}</p>
      </div>
      <button id="close-detail" type="button" class="icon-close" :aria-label="t('close')" @click="emit('select', undefined)">×</button>
    </div>

    <div v-if="view?.['self.exploration']" class="drawer-subtabs" role="tablist">
      <button type="button" role="tab" :aria-selected="inspectorTab === 'overview'" @click="inspectorTab = 'overview'">
        {{ t('inspectorOverview') }}
      </button>
      <button type="button" role="tab" :aria-selected="inspectorTab === 'survey'" @click="inspectorTab = 'survey'">
        {{ t('inspectorSurvey') }}
      </button>
    </div>

    <div class="inspector-body">
      <template v-if="inspectorTab === 'overview'">
        <p id="node-state" class="node-state" :data-state="starStatus">{{ t(starStatus) }}</p>
        <p id="node-description" class="meta-line">{{ t(hints[starStatus] ?? 'catalogHint') }}</p>

        <div class="postmark-block">
          <div class="postmark-stamp-row">
            <svg class="postmark-waves" viewBox="0 0 84 34" fill="none" aria-hidden="true">
              <path d="M2 8 Q12 3 22 8 T42 8 T62 8 T82 8" stroke="var(--rule)" stroke-width="1" />
              <path d="M2 17 Q12 12 22 17 T42 17 T62 17 T82 17" stroke="var(--rule)" stroke-width="1" />
              <path d="M2 26 Q12 21 22 26 T42 26 T62 26 T82 26" stroke="var(--rule)" stroke-width="1" />
            </svg>
            <div class="postmark-seal" :data-has-report="!!report">
              <span class="seal-k">{{ report ? t('lightLetterDelay') : t('lightLetterInTransit') }}</span>
              <strong class="seal-v">{{ report ? `${lightTransitYr.toFixed(1)} ${t('simYearUnit')}` : '—' }}</strong>
              <span class="seal-sub">{{ report ? yearShort(report.t_arrive_sim_s) : `${starDistanceLy.toFixed(1)} LY` }}</span>
            </div>
          </div>

          <dl class="readouts compact-readouts">
            <div v-if="species && report?.founding_species_id === species.species_id">
              <dt>{{ t('foundingSpecies') }}</dt>
              <dd>G{{ view?.civ_gen }} · {{ species.origin_node_id }}</dd>
            </div>
            <div><dt>{{ t('sampled') }}</dt><dd id="sampled">{{ report ? `${yearShort(report.t_source_sim_s)} ${t('simYearUnit')}` : t('unknown') }}</dd></div>
            <div><dt>{{ t('arrived') }}</dt><dd id="arrived">{{ report ? `${yearShort(report.t_arrive_sim_s)} ${t('simYearUnit')}` : '—' }}</dd></div>
            <div><dt>{{ t('age') }}</dt><dd id="report-age">{{ reportAgeYr !== undefined ? `${reportAgeYr.toFixed(1)} ${t('simYearUnit')}` : '—' }}</dd></div>
            <div v-if="stationStock !== undefined">
              <dt>{{ t('stationEstimatedStock') }}</dt>
              <dd>{{ tonnes.format(stationStock) }} t</dd>
            </div>
            <div v-if="lastShipment?.payload_t !== undefined">
              <dt>{{ t('dispatchedPayload') }}</dt>
              <dd>{{ tonnes.format(lastShipment.payload_t) }} t</dd>
            </div>
            <template v-if="autonomousBranch">
              <div>
                <dt>{{ locale === 'zh-CN' ? '光锥隔绝演化' : 'Observed isolation' }}</dt>
                <dd>{{ autonomousBranch.observed_isolated_years.toFixed(1) }} {{ t('simYearUnit') }} ({{ autonomousBranch.generations_elapsed.toFixed(0) }} {{ locale === 'zh-CN' ? '代' : 'gen' }})</dd>
              </div>
              <div>
                <dt>{{ locale === 'zh-CN' ? '演化分化状态' : 'Speciation' }}</dt>
                <dd>
                  {{ autonomousBranch.diverged
                    ? (locale === 'zh-CN' ? `已分化 · ${autonomousBranch.adapted_temp_k} K` : `Speciated · ${autonomousBranch.adapted_temp_k} K`)
                    : (locale === 'zh-CN' ? `适应中 · ${autonomousBranch.adapted_temp_k} K` : `Adapting · ${autonomousBranch.adapted_temp_k} K`) }}
                  · K {{ autonomousBranch.estimated_k.toFixed(2) }}
                </dd>
              </div>
            </template>
          </dl>

          <p class="postmark-quote" :class="{ 'is-empty': !report }">{{ lightLetterQuote }}</p>
          <p
            v-if="lastShipment?.blackout_wager && lastShipment.blackout_wager.resolved_outcome !== 'pending'"
            class="status-line"
          >
            {{ t(`blackoutOutcome_${lastShipment.blackout_wager.resolved_outcome}`) }}
          </p>
          <button
            v-if="report || (lastShipment && !['scheduled', 'in_flight', 'awaiting_receipt'].includes(lastShipment.status))"
            type="button"
            class="ghost-btn"
            style="margin-top: 0.45rem; width: 100%"
            @click="shareFromInspector"
          >
            ✉ {{ t('shareLightLetterBtn') }}
          </button>
        </div>

        <div v-if="coordination.canDetach || coordination.canSync || canAbandon" class="coordination-actions">
          <button
            v-if="coordination.canDetach"
            id="detach-node"
            type="button"
            :disabled="!writable"
            @click="emit('coordinate', star.catalog_id, 'detach_outer_node')"
          >
            {{ t('detachNode') }}
          </button>
          <button
            v-if="coordination.canSync"
            id="sync-node"
            type="button"
            :disabled="!writable"
            @click="emit('coordinate', star.catalog_id, 'sync')"
          >
            {{ t('syncNode') }}
          </button>
          <button
            v-if="canAbandon"
            type="button"
            class="danger-btn"
            :disabled="!writable"
            @click="emit('abandon', star.catalog_id)"
          >
            {{ t('abandonNode') }}
          </button>
        </div>

        <div v-if="star.catalog_id !== coreId && !report" class="subblock dispatch-box">
          <template v-if="expeditionPrereqLocked">
            <p class="meta-line">{{ t('expeditionLocked') }}</p>
          </template>
          <template v-else>
            <template v-if="route?.load">
              <label class="field-label">
                <span>{{ t('requestedPayload') }}</span>
                <input
                  v-model="payloadInput"
                  inputmode="decimal"
                  :disabled="!writable"
                  :aria-invalid="invalidPayload"
                  :placeholder="t('autoPayload')"
                />
              </label>
            </template>
            <button type="button" class="primary" :disabled="!canDispatch" @click="emit('dispatch')">{{ dispatchLabel }}</button>
          </template>
        </div>
      </template>

      <template v-else-if="inspectorTab === 'survey' && view?.['self.exploration']">
        <SurveyPanel
          :locale="locale"
          :exploration="view['self.exploration']"
          :node-id="star.catalog_id"
          :star="star"
          :writable="writable"
          :t="t"
          @analyze="(nid, site) => emit('analyze', nid, site)"
        />
      </template>
    </div>
  </aside>
</template>
