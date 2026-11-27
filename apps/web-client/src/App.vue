<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import {
  GameSession, QUALITY_TIERS, expeditionRoute, progression, tierUpgradeStage,
  type ProgressStage, type QualityPreference, type QualityTier, type TierUpgradeStage,
} from '@stars/client-core';
import {
  SIM_SECONDS_PER_YEAR, TIER_TWO_REQUIREMENTS, TIER_THREE_REQUIREMENTS,
  type AchievementId, type SeatCommandEnvelope,
} from '@stars/contracts';
import { detectLocale, saveLocale, translate, type TranslationKey } from '@stars/i18n';
import type { MapMode } from './presentation.js';
import { LOCAL_SEAT_TOKEN, gameTransport, readJson, resetLocalCivilization, uuidv7 } from './transport.js';
import ObservatoryPanel from './ObservatoryPanel.vue';
import SeatPanel from './SeatPanel.vue';
import ConstructionPanel from './ConstructionPanel.vue';
import SurveyPanel from './SurveyPanel.vue';
import WavefrontPanel from './WavefrontPanel.vue';
import OperationsPanel from './OperationsPanel.vue';
import HazardPanel from './HazardPanel.vue';
import SentinelPanel from './SentinelPanel.vue';

// Replay is isolated in its own lazy-loaded module and never mounted on the primary game HUD.
const ReplayModule = defineAsyncComponent(() => import('./replay/ReplayModule.vue'));

type PrimaryMenu = 'network' | 'observatory' | 'works' | 'defense' | 'system';

const stageKeys: Record<ProgressStage, TranslationKey> = {
  incomplete: 'incomplete', ship_lost: 'ship_lost', station_failed: 'station_failed', relay_only: 'relay_only',
  unavailable: 'journeyUnavailable', build_world: 'journeyWorld', research_persistence: 'journeyPersist', ready: 'journeyReady',
  scheduled: 'journeyScheduled', in_flight: 'journeyFlight', awaiting_receipt: 'journeyReceipt', unconfirmed: 'journeyUnconfirmed',
  develop_network: 'journeyNetwork', extinct: 'journeyExtinct',
};
const tierTwoKeys: Record<TierUpgradeStage, TranslationKey> = {
  awaiting_network: 'tierTwoNetwork', awaiting_growth: 'tierTwoGrowth', ready: 'tierTwoReady',
  queued: 'tierTwoQueued', building: 'tierTwoBuilding', complete: 'tierTwoComplete',
};
const tierThreeKeys: Record<TierUpgradeStage, TranslationKey> = {
  awaiting_network: 'tierThreeNetwork', awaiting_growth: 'tierThreeGrowth', ready: 'tierThreeReady',
  queued: 'tierThreeQueued', building: 'tierThreeBuilding', complete: 'tierThreeComplete',
};
const qualityLabels: Record<QualityTier, TranslationKey> = {
  minimal: 'qualityMinimal',
  low: 'qualityLow',
  basic: 'qualityBasic',
  standard: 'qualityStandard',
  enhanced: 'qualityEnhanced',
  ultra: 'qualityUltra',
};
const allAchievementIds: readonly AchievementId[] = [
  'simultaneous_gaze',
  'cross_generation_echo',
  'shell_lurker',
  'fog_seeker',
  'steady_survivor',
];
const menuTitleKeys: Record<PrimaryMenu, TranslationKey> = {
  network: 'navNetwork',
  observatory: 'navObservatory',
  works: 'navWorks',
  defense: 'navDefense',
  system: 'navSystem',
};

const locale = ref(detectLocale());
const t = (key: TranslationKey) => translate(locale.value, key);
watch(locale, value => { document.documentElement.lang = value; saveLocale(value); }, { immediate: true });

// Module routing (?module=replay opens the isolated ReplayModule; default '/' is strictly the live game)
const inReplayModule = ref(typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('module') === 'replay');
function enterReplayModule() {
  inReplayModule.value = true;
  const url = new URL(window.location.href);
  url.searchParams.set('module', 'replay');
  window.history.pushState(null, '', url.href);
}
function exitReplayModule() {
  inReplayModule.value = false;
  const url = new URL(window.location.href);
  url.searchParams.delete('module');
  window.history.pushState(null, '', url.href);
}
function onPopState() {
  inReplayModule.value = new URLSearchParams(window.location.search).get('module') === 'replay';
}

const session = new GameSession(gameTransport, uuidv7);
const state = shallowRef(session.state);
const unsubscribe = session.subscribe(() => { state.value = session.state; });

const sessionOrigin = ref<'local' | 'server'>('local');
const connected = computed(() => state.value.status === 'connected');
const isRemoteOnline = computed(() => connected.value && sessionOrigin.value === 'server');
const connecting = computed(() => state.value.status === 'connecting');
const authBusy = ref(false);
const blocked = computed(() => state.value.busy || state.value.pending || authBusy.value);
const requestError = computed(() => state.value.error ? `${t('requestFailed')}: ${state.value.error}` : '');
const token = ref('');
const googleEnabled = ref(false);
const developmentEnabled = ref(false);
const account = ref(false);
const authError = ref<TranslationKey>();
const confirmLocalReset = ref(false);

// Viewport & HUD state
const mapMode = ref<MapMode>('bubble');
const dissRing = ref(true);
const quality = ref<QualityPreference>('auto');
const graphicsState = ref<{ graphics: boolean; tier: QualityTier; status: TranslationKey }>({
  graphics: false,
  tier: 'standard',
  status: 'graphicsLoading',
});
const stargaze = ref(false);

// Multi-level strategy navigation state
const activeMenu = ref<PrimaryMenu | null>(typeof window !== 'undefined' && window.innerWidth <= 760 ? null : 'works');
const networkTab = ref<'expedition' | 'survey' | 'logistics'>('expedition');
const observatoryTab = ref<'wavefronts' | 'progress'>('wavefronts');
const worksTab = ref<'queue' | 'capabilities' | 'plan' | 'stability'>('queue');
const defenseTab = ref<'stealth' | 'hazards' | 'sentinel'>('stealth');
const systemTab = ref<'display' | 'account' | 'replay'>('display');
const surveyNode = ref('A');

const accepted = ref(false);
const selected = ref<string>();
const payloadInput = ref('');
const requestedPayload = computed(() => payloadInput.value.trim() === '' ? undefined : Number(payloadInput.value));
const invalidPayload = computed(() => requestedPayload.value !== undefined &&
  (!Number.isFinite(requestedPayload.value) || requestedPayload.value <= 0));

const catalog = computed(() => state.value.catalog);
const view = computed(() => state.value.view);
const nowSim = computed(() => view.value?.t_sim_s ?? 0);
const simYearText = computed(() => (nowSim.value / SIM_SECONDS_PER_YEAR).toFixed(2));
const constructionKey = computed(() => view.value ? `${sessionOrigin.value}/${view.value.epoch_id}/${view.value.seat_id}/${view.value.civ_gen}` : 'unavailable');

watch([constructionKey, selected], () => { payloadInput.value = ''; });
watch(constructionKey, () => {
  selected.value = undefined;
  accepted.value = false;
  confirmLocalReset.value = false;
});
watch(selected, id => {
  if (id) surveyNode.value = id;
});
watch(() => view.value?.['extinction.report'].extinct, isExtinct => {
  if (isExtinct) {
    stargaze.value = false;
    activeMenu.value = 'works';
    worksTab.value = 'queue';
  }
});

const progress = computed(() => progression(view.value));
const telemetry = computed(() => view.value?.['self.telemetry']);
const coreNodeId = computed(() => telemetry.value?.core_node_id ?? 'A');
watch(coreNodeId, id => {
  if (!catalog.value.some(entry => entry.catalog_id === surveyNode.value)) surveyNode.value = id;
}, { immediate: true });

const drawerEyebrow = computed(() => {
  const sec = telemetry.value?.sector;
  if (sec) return `${sec.sector_id} · ${sec.spectral_type}`;
  return t('civilizationSeat');
});

const targetTier = computed(() => (telemetry.value?.k_tier ?? 1) >= 2 && catalog.value.length > 2 ? 3 : 2);
const tierStage = computed(() => connected.value && progress.value.stage === 'develop_network' ? tierUpgradeStage(view.value, targetTier.value) : undefined);
const tierRequirements = computed(() => targetTier.value === 3 ? TIER_THREE_REQUIREMENTS : TIER_TWO_REQUIREMENTS);
const journeyKey = computed(() => tierStage.value ? (targetTier.value === 3 ? tierThreeKeys : tierTwoKeys)[tierStage.value] : stageKeys[progress.value.stage]);
const queueFull = computed(() => (telemetry.value?.build_queue.length ?? 0) >= 5);
const writable = computed(() => connected.value && !blocked.value && !!view.value && !view.value['extinction.report'].extinct);
const route = computed(() => expeditionRoute(view.value, catalog.value, selected.value ?? 'B',
  invalidPayload.value ? undefined : requestedPayload.value));
const freightWaiting = computed(() => route.value?.load && (route.value.load.shortage > 0 || route.value.load.payload === 0));
const canDispatch = computed(() => !!route.value && !invalidPayload.value && !freightWaiting.value && connected.value && !blocked.value && !connecting.value);
const dispatchLabel = computed(() => {
  if (invalidPayload.value) return t('positivePayload');
  if (freightWaiting.value) return t('insufficientFreight');
  if (route.value) return `${t('dispatchTo')} → ${route.value.target.label} · ${route.value.distanceLy.toFixed(2)} LY`;
  if (['scheduled', 'in_flight', 'awaiting_receipt'].includes(progress.value.stage)) return t('committed');
  if (progress.value.stage === 'build_world' || progress.value.stage === 'research_persistence') return t('expeditionLockedAction');
  if (!view.value?.['self.network'].freight_draws && selected.value && ['C', 'D'].includes(selected.value) && telemetry.value?.k_tier === 1) return t('expeditionTierTwo');
  return t('expeditionChooseTarget');
});
const status = computed(() => {
  if (requestError.value) return requestError.value;
  if (progress.value.stage === 'extinct') return t('civilizationExtinct');
  if (progress.value.stage === 'build_world' || progress.value.stage === 'research_persistence') return t('expeditionLocked');
  if (accepted.value) return t('commandApplied');
  if (route.value) return t(invalidPayload.value ? 'positivePayload' : freightWaiting.value ? 'insufficientFreight' : 'ready');
  return '';
});

// HUD Telemetry & Badges
const wavefrontCount = computed(() => view.value?.['lightcone.wavefronts']?.length ?? 0);
const worksBadge = computed(() => (telemetry.value?.active_construction ? 1 : 0) + (telemetry.value?.build_queue.length ?? 0));
const networkBadge = computed(() => {
  const flights = telemetry.value?.expeditions_in_flight_count ?? 0;
  return flights > 0 ? String(flights) : '';
});
const b1Warning = computed(() => view.value?.['hazards.b1']?.warning);
const b1Countdown = computed(() => {
  if (!b1Warning.value || !view.value) return '';
  const seconds = Math.max(0, Math.ceil(((b1Warning.value.t_impact_sim_s - view.value.t_sim_s) / SIM_SECONDS_PER_YEAR) * 60));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
});
const defenseAlert = computed(() => !!b1Warning.value || (telemetry.value?.stealth?.heat_sink_pct ?? 0) >= 90);
const sdiAlert = computed(() => (telemetry.value?.sdi_total ?? 0) >= 65 || !!view.value?.['extinction.report'].extinct);
const homeStockShort = computed(() => {
  const hf = view.value?.['self.network'].home_freight;
  if (hf) return `${hf.stock.toFixed(0)} t`;
  return telemetry.value ? `${telemetry.value.n_worlds}/4 ${t('worlds')}` : '—';
});
const activeWorkShort = computed(() => {
  const act = telemetry.value?.active_construction;
  if (!act) return t('idleWork');
  const key: TranslationKey = act.dimension === 'persist' ? 'persistTech' : act.dimension;
  return t(key);
});
const unlockedAchievements = computed(() => new Set((telemetry.value?.achievements ?? []).map(a => a.id)));

function toggleMenu(menu: PrimaryMenu) {
  if (stargaze.value) stargaze.value = false;
  if (activeMenu.value === menu) {
    activeMenu.value = null;
    return;
  }
  activeMenu.value = menu;
  if (window.innerWidth <= 960) selected.value = undefined;
}

function jumpTo(menu: PrimaryMenu, sub?: string) {
  stargaze.value = false;
  activeMenu.value = menu;
  if (menu === 'network' && (sub === 'expedition' || sub === 'survey' || sub === 'logistics')) networkTab.value = sub;
  if (menu === 'observatory' && (sub === 'wavefronts' || sub === 'progress')) observatoryTab.value = sub;
  if (menu === 'works' && (sub === 'queue' || sub === 'capabilities' || sub === 'plan' || sub === 'stability')) worksTab.value = sub;
  if (menu === 'defense' && (sub === 'stealth' || sub === 'hazards' || sub === 'sentinel')) defenseTab.value = sub;
  if (menu === 'system' && (sub === 'display' || sub === 'account' || sub === 'replay')) systemTab.value = sub;
  if (window.innerWidth <= 960) selected.value = undefined;
}

function selectStar(id: string | undefined) {
  selected.value = id;
  if (id) {
    surveyNode.value = id;
    if (window.innerWidth <= 960) activeMenu.value = null;
  }
}

function onKey(event: KeyboardEvent) {
  if (inReplayModule.value) return;
  if (event.key === 'Escape') {
    if (selected.value) { selected.value = undefined; return; }
    if (activeMenu.value !== null) { activeMenu.value = null; return; }
    if (stargaze.value) { stargaze.value = false; return; }
    return;
  }
  const el = event.target;
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  const menuByDigit: Record<string, PrimaryMenu> = {
    '1': 'network', '2': 'observatory', '3': 'works', '4': 'defense', '5': 'system',
  };
  const targetMenu = menuByDigit[event.key];
  if (targetMenu && !stargaze.value) toggleMenu(targetMenu);
}

async function send(action?: SeatCommandEnvelope['action']): Promise<boolean> {
  accepted.value = false;
  const result = await session.send(action);
  accepted.value = result;
  return result;
}
async function dispatch() {
  if (!canDispatch.value || !route.value) return;
  await send({
    type: 'dispatch_expedition', target_node_id: route.value.target.catalog_id, drive_mode: 'standard_010c',
    ...(requestedPayload.value !== undefined && { payload_t: requestedPayload.value }),
  });
}
function coordinate(nodeId: string, mode: 'detach_outer_node' | 'sync') {
  if (writable.value) void send({ type: 'set_node_coordination', node_id: nodeId, mode });
}
function scheduleTier() {
  if (writable.value && tierStage.value === 'ready' && !queueFull.value) {
    void send({ type: 'allocate_evolution_point', dimension: 'k_tier_up', queue_op: 'enqueue' });
  }
}

async function connectLocalSeat() {
  sessionOrigin.value = 'local';
  account.value = false;
  await session.connect(LOCAL_SEAT_TOKEN);
}

async function handleResetLocalSeat() {
  if (blocked.value) return;
  session.disconnect();
  await resetLocalCivilization();
  confirmLocalReset.value = false;
  await connectLocalSeat();
}

async function connect() {
  if (connecting.value || blocked.value) return;
  accepted.value = false;
  sessionOrigin.value = 'server';
  if (await session.connect(token.value)) {
    token.value = '';
    selected.value = undefined;
  } else {
    // Keep error visible while restoring local seat if user wasn't previously connected
    const err = state.value.error;
    if (!err) await connectLocalSeat();
  }
}

async function disconnect() {
  if (!session.disconnect()) return;
  account.value = false;
  selected.value = undefined;
  await connectLocalSeat();
}

async function bootstrapSession() {
  const page = new URL(window.location.href);
  if (page.searchParams.get('login') === 'failed') {
    authError.value = 'googleLoginFailed';
    systemTab.value = 'account';
    page.searchParams.delete('login');
    window.history.replaceState(null, '', page.href);
  }
  try {
    const options = await readJson('/api/auth/options') as { google?: boolean; development?: boolean; resume?: boolean } | null;
    googleEnabled.value = options?.google === true;
    developmentEnabled.value = options?.development === true;
    if (googleEnabled.value && options?.resume === true) {
      sessionOrigin.value = 'server';
      account.value = await session.connect();
      if (account.value) {
        selected.value = undefined;
        return;
      }
    }
  } catch {
    // Running without game-server API; boot directly into local civilization seat.
  }
  await connectLocalSeat();
}

async function signIn() {
  if (connecting.value || blocked.value) return;
  authBusy.value = true;
  authError.value = undefined;
  try {
    const data = await readJson('/api/auth/google/start', { method: 'POST' }) as { url: string };
    window.location.assign(data.url);
  } catch {
    authError.value = 'googleLoginFailed';
    authBusy.value = false;
  }
}

async function signOut() {
  if (blocked.value) return;
  authBusy.value = true;
  authError.value = undefined;
  try {
    await readJson('/api/auth/logout', { method: 'POST' });
    await disconnect();
  } catch {
    authError.value = 'logoutFailed';
  } finally {
    authBusy.value = false;
  }
}

watch([() => state.value.error, blocked], ([error, isBlocked]) => {
  if (account.value && !isBlocked && (error === 'UNAUTHENTICATED' || error === 'SEAT_NOT_FOUND')) {
    void disconnect();
    authError.value = 'signInAgain';
    jumpTo('system', 'account');
  }
});

let pollTimer: number | undefined;
onMounted(() => {
  pollTimer = window.setInterval(() => {
    if (!document.hidden && !authBusy.value && !inReplayModule.value) void session.refresh();
  }, 1000);
  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', onPopState);
  void bootstrapSession();
});
onUnmounted(() => {
  unsubscribe();
  window.clearInterval(pollTimer);
  document.removeEventListener('keydown', onKey);
  window.removeEventListener('popstate', onPopState);
});
</script>

<template>
  <!-- Isolated Observation Replay Module (Only mounted when explicitly opened) -->
  <ReplayModule
    v-if="inReplayModule"
    :initial-locale="locale"
    @exit="exitReplayModule"
    @locale-change="locale = $event"
  />

  <!-- Primary Strategy Game Interface (Zero Replay Clutter) -->
  <div v-else class="game-shell" :class="{ 'is-stargaze': stargaze }">
    <ObservatoryPanel
      v-model:mode="mapMode"
      v-model:diss-ring="dissRing"
      v-model:quality="quality"
      :catalog="catalog"
      :view="view"
      :selected="selected"
      :now-sim="nowSim"
      :stargaze="stargaze"
      :t="t"
      @select="selectStar"
      @graphics-state="graphicsState = $event"
    />

    <!-- Top Grand-Strategy Telemetry & View Control Bar -->
    <header class="hud-topbar">
      <div class="topbar-brand">
        <svg class="brand-emblem" viewBox="0 0 40 40" aria-hidden="true">
          <path d="M8 4 32 36M32 4 8 36M8 4H32M8 36H32" />
          <circle cx="33" cy="17" r="2.2" />
        </svg>
        <div class="brand-copy">
          <h1>{{ t('title') }}</h1>
          <div class="clock-inline" :title="t('scale')">
            <strong id="clock">T+ {{ simYearText }} YR</strong>
            <span id="source-label" class="source-pill" :data-online="isRemoteOnline">
              {{ t(isRemoteOnline ? 'onlineSeat' : 'localSandbox') }}
            </span>
          </div>
        </div>
      </div>

      <!-- Interactive Strategy Telemetry Pills -->
      <div v-if="!stargaze" class="topbar-resources" role="toolbar" :aria-label="t('nextObjective')">
        <button type="button" class="res-pill" :aria-pressed="activeMenu === 'network' && networkTab === 'expedition'"
          @click="jumpTo('network', 'expedition')">
          <span class="res-label">{{ t('confirmed') }}/{{ t('reachable') }}</span>
          <strong class="res-val">{{ telemetry?.controlled_node_count ?? 0 }} / {{ telemetry?.known_reachable_node_count ?? catalog.length }}</strong>
          <span v-if="(telemetry?.expeditions_in_flight_count ?? 0) > 0" class="pill-tag">{{ telemetry?.expeditions_in_flight_count }}↗</span>
        </button>

        <button type="button" class="res-pill" :aria-pressed="activeMenu === 'works' && worksTab === 'capabilities'"
          @click="jumpTo('works', 'capabilities')">
          <span class="res-label">K · {{ t('points') }}</span>
          <strong class="res-val">{{ telemetry ? telemetry.k_value.toFixed(3) : '—' }} · {{ telemetry ? telemetry.evo_points_avail.toFixed(1) : '—' }}</strong>
          <span v-if="telemetry?.k_tier" class="pill-tag">T{{ telemetry.k_tier }}</span>
        </button>

        <button type="button" class="res-pill hide-narrow" :aria-pressed="activeMenu === 'works' && worksTab === 'queue'"
          @click="jumpTo('works', 'queue')">
          <span class="res-label">{{ t('activeWork') }}</span>
          <strong class="res-val">{{ activeWorkShort }}</strong>
          <span class="pill-sub">{{ homeStockShort }}</span>
        </button>

        <button type="button" class="res-pill" :class="{ 'is-alert': sdiAlert }"
          :aria-pressed="activeMenu === 'works' && worksTab === 'stability'"
          @click="jumpTo('works', 'stability')">
          <span class="res-label">SDI</span>
          <strong class="res-val">{{ telemetry ? `${telemetry.sdi_total.toFixed(1)}%` : '—' }}</strong>
        </button>
      </div>

      <!-- Right View Controls: Sliding Switches + Far-Right Segmented View Switcher -->
      <div class="topbar-controls">
        <div class="map-switches">
          <button v-if="mapMode === 'bubble'" id="toggle-diss-ring" type="button" role="switch" class="switch-control"
            :aria-checked="dissRing" @click="dissRing = !dissRing">
            <span class="switch-label">{{ t('toggleDissRing') }}</span>
            <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
          </button>
          <button id="toggle-stargaze" type="button" role="switch" class="switch-control"
            :aria-checked="stargaze" @click="stargaze = !stargaze">
            <span class="switch-label">{{ t('stargazeMode') }}</span>
            <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
          </button>
        </div>

        <div class="segment" role="group" aria-label="View mode">
          <button id="bubble" type="button" class="segment-btn" :aria-pressed="mapMode === 'bubble'" @click="mapMode = 'bubble'">{{ t('bubble') }}</button>
          <button id="celestial" type="button" class="segment-btn" :aria-pressed="mapMode === 'celestial'" @click="mapMode = 'celestial'">{{ t('celestial') }}</button>
        </div>
      </div>
    </header>

    <!-- Floating Priority Alerts & Command Feedback Strip -->
    <div v-if="!stargaze && (b1Warning || tierStage === 'ready' || state.pending || requestError)" class="hud-alerts">
      <div v-if="b1Warning" class="alert-pill danger">
        <span>⚠ {{ t('b1Warning') }} · <strong>{{ b1Countdown }}</strong></span>
        <button type="button" class="btn-xs" @click="jumpTo('defense', 'hazards')">{{ t('tabHazards') }}</button>
      </div>
      <div v-if="tierStage === 'ready'" class="alert-pill accent">
        <span>★ {{ t(targetTier === 3 ? 'tierThreeReady' : 'tierTwoReady') }}</span>
        <button type="button" class="btn-xs" @click="jumpTo('observatory', 'progress')">{{ t('tabProgress') }}</button>
      </div>
      <div v-show="state.pending || requestError" class="alert-pill warn">
        <p id="command-feedback" role="status">{{ state.pending ? t('pendingOrder') : requestError }}</p>
        <button id="retry-command" type="button" class="btn-xs" :hidden="!state.pending" :disabled="state.busy" @click="send()">{{ t('retryCommand') }}</button>
      </div>
    </div>

    <!-- Left Multi-Level Strategy Command Dock -->
    <div v-if="!stargaze" class="hud-dock">
      <nav class="command-rail" aria-label="Command domains">
        <button id="nav-network" type="button" class="rail-btn" :aria-pressed="activeMenu === 'network'" @click="toggleMenu('network')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2"/><path d="M8 16 16 8M8.5 18h7"/></svg>
          <span class="rail-label">{{ t('navNetwork') }}</span>
          <span v-if="networkBadge" class="rail-badge">{{ networkBadge }}</span>
        </button>

        <button id="nav-observatory" type="button" class="rail-btn" :aria-pressed="activeMenu === 'observatory'" @click="toggleMenu('observatory')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/></svg>
          <span class="rail-label">{{ t('navObservatory') }}</span>
          <span v-if="wavefrontCount > 0 || tierStage === 'ready'" class="rail-badge">{{ tierStage === 'ready' ? '★' : wavefrontCount }}</span>
        </button>

        <button id="nav-works" type="button" class="rail-btn" :aria-pressed="activeMenu === 'works'" @click="toggleMenu('works')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5"/><path d="M12 12 20 7.5M12 12v9M12 12 4 7.5"/></svg>
          <span class="rail-label">{{ t('navWorks') }}</span>
          <span v-if="worksBadge > 0" class="rail-badge">{{ worksBadge }}</span>
        </button>

        <button id="nav-defense" type="button" class="rail-btn" :class="{ 'has-alert': defenseAlert }" :aria-pressed="activeMenu === 'defense'" @click="toggleMenu('defense')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 19 6v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3Z"/><path d="M12 8v5M12 16h.01"/></svg>
          <span class="rail-label">{{ t('navDefense') }}</span>
          <span v-if="defenseAlert" class="rail-badge alert">!</span>
        </button>

        <button id="nav-system" type="button" class="rail-btn rail-bottom" :aria-pressed="activeMenu === 'system'" @click="toggleMenu('system')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M14 5v4M4 12h4M12 12h8M8 10v4M4 17h12M20 17h0M16 15v4"/></svg>
          <span class="rail-label">{{ t('navSystem') }}</span>
          <span v-if="authError" class="rail-badge alert">!</span>
        </button>
      </nav>

      <!-- Level-2 Multi-Tab Domain Drawer -->
      <section v-if="activeMenu !== null" class="hud-drawer" :aria-label="t(menuTitleKeys[activeMenu])">
        <div class="drawer-header">
          <div class="drawer-title-group">
            <span class="eyebrow">{{ drawerEyebrow }}</span>
            <h2>{{ t(menuTitleKeys[activeMenu]) }}</h2>
          </div>
          <button id="collapse-drawer" type="button" class="icon-close" :aria-label="t('collapsePanel')" @click="activeMenu = null">×</button>
        </div>

        <!-- Domain 1: Interstellar Network -->
        <template v-if="activeMenu === 'network'">
          <div class="drawer-subtabs" role="tablist">
            <button type="button" role="tab" :aria-selected="networkTab === 'expedition'" @click="networkTab = 'expedition'">{{ t('tabExpedition') }}</button>
            <button type="button" role="tab" :aria-selected="networkTab === 'survey'" @click="networkTab = 'survey'">{{ t('tabSurvey') }}</button>
            <button type="button" role="tab" :aria-selected="networkTab === 'logistics'" @click="networkTab = 'logistics'">{{ t('tabLogistics') }}</button>
          </div>
          <div class="drawer-body">
            <SeatPanel v-if="networkTab === 'expedition'"
              v-model:payload-input="payloadInput"
              panel-mode="expedition"
              :locale="locale"
              :invalid-payload="invalidPayload"
              :catalog="catalog"
              :view="view"
              :selected="selected"
              :now-sim="nowSim"
              :t="t"
              :writable="writable"
              :can-dispatch="canDispatch"
              :dispatch-label="dispatchLabel"
              :status="status"
              :route="route"
              @select="selectStar"
              @dispatch="dispatch"
            />
            <div v-else-if="networkTab === 'survey'" class="hud-section">
              <div class="catalog-pills">
                <button v-for="entry in catalog" :key="entry.catalog_id" type="button" class="chip-btn"
                  :aria-pressed="surveyNode === entry.catalog_id" @click="surveyNode = entry.catalog_id">
                  {{ entry.label }}
                </button>
              </div>
              <SurveyPanel v-if="view?.['self.exploration']"
                :locale="locale"
                :exploration="view['self.exploration']"
                :node-id="surveyNode"
                :writable="writable"
                :t="t"
                @analyze="(node_id, site) => send({ type: 'analyze_survey', node_id, site, survey_revision: view?.['self.exploration']?.revision })"
              />
              <div v-else class="subblock">
                <div class="subblock-title">{{ t('surveyJournal') }} · {{ surveyNode }}</div>
                <p class="meta-line">{{ t('surveyWaiting') }}</p>
              </div>
            </div>
            <SeatPanel v-else
              v-model:payload-input="payloadInput"
              panel-mode="logistics"
              :locale="locale"
              :invalid-payload="invalidPayload"
              :catalog="catalog"
              :view="view"
              :selected="selected"
              :now-sim="nowSim"
              :t="t"
              :writable="writable"
              :can-dispatch="canDispatch"
              :dispatch-label="dispatchLabel"
              :status="status"
              :route="route"
              @extraction="send({ type: 'set_extraction_power', fraction: $event })"
            />
          </div>
        </template>

        <!-- Domain 2: Deep-Space Survey & Cosmic Milestones -->
        <template v-else-if="activeMenu === 'observatory'">
          <div class="drawer-subtabs" role="tablist">
            <button type="button" role="tab" :aria-selected="observatoryTab === 'wavefronts'" @click="observatoryTab = 'wavefronts'">{{ t('tabWavefronts') }}</button>
            <button type="button" role="tab" :aria-selected="observatoryTab === 'progress'" @click="observatoryTab = 'progress'">{{ t('tabProgress') }}</button>
          </div>
          <div class="drawer-body">
            <template v-if="observatoryTab === 'wavefronts'">
              <WavefrontPanel v-if="telemetry?.telescope" :view="view" :writable="writable" :t="t"
                @orient="(theta_deg, phi_deg, omega_deg2) => send({ type: 'orient_telescope', theta_deg, phi_deg, omega_deg2 })" />
              <div v-else class="hud-section">
                <div class="subblock">
                  <div class="subblock-title">{{ t('wavefrontHeading') }}</div>
                  <p class="meta-line">{{ t('obs') }} Lv.{{ telemetry?.tech_levels_5.obs ?? 0 }} · {{ t('wavefrontNone') }}</p>
                </div>
              </div>
            </template>
            <div v-else class="hud-section">
              <div class="subblock journey-card">
                <span class="subblock-title">{{ t('nextObjective') }}</span>
                <p id="journey-status" class="status-line" role="status">{{ t(journeyKey) }}</p>
                <p v-if="tierStage && tierStage !== 'complete' && telemetry" class="meta-line">
                  {{ t('tierTwoConfirmedStars') }} {{ telemetry.n_eff_stars }} / {{ tierRequirements.confirmedStars }}
                  · K {{ telemetry.k_value.toFixed(4) }} / {{ tierRequirements.minimumK.toFixed(2) }}
                </p>
                <template v-if="tierStage === 'ready'">
                  <button :id="targetTier === 3 ? 'schedule-tier-three' : 'schedule-tier-two'" type="button" class="primary"
                    :disabled="!writable || queueFull" @click="scheduleTier">
                    {{ t(targetTier === 3 ? 'scheduleTierThree' : 'scheduleTierTwo') }}
                  </button>
                  <p v-if="queueFull" class="warn-line">{{ t('tierTwoQueueFull') }}</p>
                </template>
              </div>

              <div class="subblock">
                <div class="subblock-title">{{ t('achievementsHeading') }}</div>
                <ul class="compact-list achievement-list">
                  <li v-for="achId in allAchievementIds" :key="achId" :class="{ 'is-unlocked': unlockedAchievements.has(achId) }">
                    <span>{{ unlockedAchievements.has(achId) ? '★' : '◇' }} {{ t(`ach_${achId}`) }}</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </template>

        <!-- Domain 3: Civilization Works & Governance -->
        <template v-else-if="activeMenu === 'works'">
          <div class="drawer-subtabs" role="tablist">
            <button type="button" role="tab" :aria-selected="worksTab === 'queue'" @click="worksTab = 'queue'">{{ t('tabQueue') }}</button>
            <button type="button" role="tab" :aria-selected="worksTab === 'capabilities'" @click="worksTab = 'capabilities'">{{ t('tabCapabilities') }}</button>
            <button type="button" role="tab" :aria-selected="worksTab === 'plan'" @click="worksTab = 'plan'">{{ t('tabPlan') }}</button>
            <button type="button" role="tab" :aria-selected="worksTab === 'stability'" @click="worksTab = 'stability'">{{ t('tabStability') }}</button>
          </div>
          <div class="drawer-body">
            <ConstructionPanel
              :key="constructionKey"
              :sub-tab="worksTab"
              :view="view"
              :online="connected"
              :writable="writable"
              :t="t"
              :send="send"
              :can-restart="connected && state.canRestart"
              :restart-disabled="blocked"
              :previous-extinction="state.previousExtinction"
              @restart="session.restartCivilization()"
            />
          </div>
        </template>

        <!-- Domain 4: Strategic Defense, Stealth & Sentinel -->
        <template v-else-if="activeMenu === 'defense'">
          <div class="drawer-subtabs" role="tablist">
            <button type="button" role="tab" :aria-selected="defenseTab === 'stealth'" @click="defenseTab = 'stealth'">{{ t('tabStealthRay') }}</button>
            <button type="button" role="tab" :aria-selected="defenseTab === 'hazards'" @click="defenseTab = 'hazards'">{{ t('tabHazards') }}</button>
            <button type="button" role="tab" :aria-selected="defenseTab === 'sentinel'" @click="defenseTab = 'sentinel'">{{ t('tabSentinel') }}</button>
          </div>
          <div class="drawer-body">
            <template v-if="defenseTab === 'stealth'">
              <OperationsPanel sub-tab="stealth" :catalog="catalog" :view="view" :writable="writable" :t="t" :send="send" />
              <div v-if="!telemetry?.stealth" class="subblock">
                <dl class="readouts compact-readouts">
                  <div><dt>{{ t('stealth') }}</dt><dd>Lv.{{ telemetry?.tech_levels_5.stealth ?? 0 }}</dd></div>
                  <div><dt>{{ t('beacon') }}</dt><dd>Lv.{{ telemetry?.tech_levels_5.beacon ?? 0 }}</dd></div>
                  <div><dt>{{ t('strike') }}</dt><dd>Lv.{{ telemetry?.tech_levels_5.strike ?? 0 }}</dd></div>
                </dl>
              </div>
            </template>
            <template v-else-if="defenseTab === 'hazards'">
              <HazardPanel v-if="view?.['hazards.b1']?.enabled" :view="view" :writable="writable" :t="t"
                @deflect="send({ type: 'deflect_b1', event_id: $event })" />
              <div v-else class="hud-section">
                <div class="subblock">
                  <div class="subblock-title">{{ t('hazardHeading') }}</div>
                  <p class="meta-line">{{ t('b1Preparation') }}</p>
                  <dl class="readouts compact-readouts">
                    <div><dt>{{ t('obs') }}</dt><dd>Lv.{{ telemetry?.tech_levels_5.obs ?? 0 }}</dd></div>
                    <div><dt>{{ t('strike') }}</dt><dd>Lv.{{ telemetry?.tech_levels_5.strike ?? 0 }}</dd></div>
                  </dl>
                </div>
              </div>
            </template>
            <div v-else class="hud-section">
              <SentinelPanel :catalog="catalog" :view="view" :writable="writable" :t="t"
                @configure="(trigger_mode, rules) => send({ type: 'configure_sentinel_reflex', trigger_mode, rules })" />
              <OperationsPanel sub-tab="migration" :catalog="catalog" :view="view" :writable="writable" :t="t" :send="send" />
              <div v-if="telemetry?.progression_model !== 'local_engineering_v1' || !view?.['sentinel.reflex_rules']" class="subblock">
                <div class="subblock-title">{{ t('sentinelHeading') }}</div>
                <p class="meta-line">{{ t('migrateHeading') }} · {{ t('persistTech') }} Lv.{{ telemetry?.tech_levels_5.persist ?? 0 }} / 4</p>
              </div>
            </div>
          </div>
        </template>

        <!-- Domain 5: System, Account & Replay Module Launcher -->
        <template v-else-if="activeMenu === 'system'">
          <div class="drawer-subtabs" role="tablist">
            <button type="button" role="tab" :aria-selected="systemTab === 'display'" @click="systemTab = 'display'">{{ t('tabDisplay') }}</button>
            <button type="button" role="tab" :aria-selected="systemTab === 'account'" @click="systemTab = 'account'">{{ t('tabAccount') }}</button>
            <button id="tab-replay" type="button" role="tab" :aria-selected="systemTab === 'replay'" @click="systemTab = 'replay'">{{ t('tabReplay') }}</button>
          </div>
          <div class="drawer-body">
            <div v-if="systemTab === 'display'" class="hud-section">
              <div class="subblock stack-form">
                <label class="field-label">
                  <span>{{ t('quality') }}</span>
                  <select id="quality" v-model="quality">
                    <option value="auto">{{ t('qualityAuto') }}</option>
                    <option v-for="tierOpt in QUALITY_TIERS" :key="tierOpt" :value="tierOpt">{{ t(qualityLabels[tierOpt]) }}</option>
                  </select>
                </label>
                <p class="meta-line">{{ t(graphicsState.status) }}</p>
              </div>

              <div class="subblock stack-form">
                <label class="field-label">
                  <span>{{ t('language') }}</span>
                  <select id="language" v-model="locale">
                    <option value="zh-CN">中文</option>
                    <option value="en">English</option>
                  </select>
                </label>
              </div>
            </div>

            <div v-else-if="systemTab === 'account'" class="hud-section">
              <div v-if="!isRemoteOnline" class="subblock stack-form">
                <div class="subblock-title">{{ t('localSandbox') }}</div>
                <p class="meta-line">{{ t('localSeatNote') }}</p>
                <button v-if="!confirmLocalReset" id="reset-local-seat" type="button" class="danger-btn"
                  :disabled="blocked" @click="confirmLocalReset = true">
                  {{ t('resetLocalSeat') }}
                </button>
                <div v-else class="coordination-actions">
                  <button type="button" class="danger-btn" :disabled="blocked" @click="handleResetLocalSeat">{{ t('resetLocalConfirm') }}</button>
                  <button type="button" :disabled="blocked" @click="confirmLocalReset = false">{{ t('cancelRestart') }}</button>
                </div>
              </div>

              <div v-if="googleEnabled || account || authError" class="subblock stack-form">
                <div class="subblock-title">Google OIDC</div>
                <button v-if="account" id="account-logout" type="button" :disabled="blocked" @click="signOut">{{ t('accountLogout') }}</button>
                <button v-else-if="googleEnabled" id="google-sign-in" type="button" class="primary" :disabled="connecting || blocked" @click="signIn">{{ t('googleSignIn') }}</button>
                <p v-if="authError || connecting || account" class="status-line" role="status">
                  {{ authError ? t(authError) : connecting ? t('connecting') : account ? t('accountConnected') : '' }}
                </p>
              </div>

              <div v-if="!account" class="subblock">
                <div class="subblock-title">{{ t('connection') }}</div>
                <form id="connection-form" class="stack-form" @submit.prevent="connect">
                  <label class="field-label">
                    <span>{{ t('token') }}</span>
                    <input id="token" v-model="token" type="password" autocomplete="off" spellcheck="false" required />
                  </label>
                  <div class="coordination-actions">
                    <button id="connect" type="submit" class="primary" :disabled="connecting || blocked">{{ t('connect') }}</button>
                    <button id="disconnect" type="button" :hidden="!isRemoteOnline && !connecting && !state.error" :disabled="blocked" @click="disconnect">{{ t('disconnect') }}</button>
                  </div>
                </form>
                <p class="meta-line">{{ t('connectionHint') }}</p>
                <p v-if="connecting || isRemoteOnline || requestError" id="connection-status" class="status-line" role="status">
                  {{ connecting ? t('connecting') : isRemoteOnline ? t('connected') : requestError }}
                </p>
              </div>
            </div>

            <!-- Secondary Module Launcher: Replay Archive -->
            <div v-else class="hud-section">
              <div class="subblock stack-form">
                <div class="subblock-title">{{ t('replayModuleTitle') }}</div>
                <p class="meta-line">{{ t('replayModuleDesc') }}</p>
                <button id="open-replay-module" type="button" class="primary" @click="enterReplayModule">
                  {{ t('openReplayModule') }} →
                </button>
              </div>
            </div>
          </div>
        </template>
      </section>
    </div>

    <!-- Right Context-Sensitive Star Inspector Card -->
    <SeatPanel
      v-if="selected && !stargaze"
      v-model:payload-input="payloadInput"
      panel-mode="inspector"
      :locale="locale"
      :invalid-payload="invalidPayload"
      :catalog="catalog"
      :view="view"
      :selected="selected"
      :now-sim="nowSim"
      :t="t"
      :writable="writable"
      :can-dispatch="canDispatch"
      :dispatch-label="dispatchLabel"
      :status="status"
      :route="route"
      @select="selectStar"
      @dispatch="dispatch"
      @coordinate="coordinate"
      @abandon="send({ type: 'abandon_node', node_id: $event })"
      @remote-build="(node_id, dimension) => send({ type: 'allocate_evolution_point', dimension, node_id, unit_mass_t: 20, queue_op: 'enqueue' })"
      @access="(node_id, dispatch_t, term_years, share_survey, share_observations, allow_construction) => send({ type: 'request_station_access', node_id, dispatch_t, term_years, share_survey, ...(share_observations && { share_observations: true }), ...(allow_construction && { allow_construction: true }) })"
      @analyze="(node_id, site) => send({ type: 'analyze_survey', node_id, site, survey_revision: view?.['self.exploration']?.revision })"
    />
  </div>
</template>
