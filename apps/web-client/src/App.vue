<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { GameSession, expeditionRoute, progression, tierUpgradeStage, type ProgressStage, type TierUpgradeStage } from '@stars/client-core';
import { KAPPA_T, TIER_TWO_REQUIREMENTS, TIER_THREE_REQUIREMENTS, publicCatalogSchema, timelineSchema, type PublicCatalog, type SeatCommandEnvelope, type SeatTimeline } from '@stars/contracts';
import { detectLocale, saveLocale, translate, type TranslationKey } from '@stars/i18n';
import { readJson, webTransport, uuidv7 } from './transport.js';
import ObservatoryPanel from './ObservatoryPanel.vue';
import SeatPanel from './SeatPanel.vue';
import ConstructionPanel from './ConstructionPanel.vue';
import SurveyPanel from './SurveyPanel.vue';
import WavefrontPanel from './WavefrontPanel.vue';
import OperationsPanel from './OperationsPanel.vue';
import HazardPanel from './HazardPanel.vue';
import SentinelPanel from './SentinelPanel.vue';

const stageKeys: Record<ProgressStage, TranslationKey> = {
  incomplete:'incomplete', ship_lost:'ship_lost', station_failed:'station_failed', relay_only:'relay_only',
  unavailable: 'journeyUnavailable', build_world: 'journeyWorld', research_persistence: 'journeyPersist', ready: 'journeyReady',
  scheduled: 'journeyScheduled', in_flight: 'journeyFlight', awaiting_receipt: 'journeyReceipt', unconfirmed: 'journeyUnconfirmed', develop_network: 'journeyNetwork', extinct: 'journeyExtinct',
};
const tierTwoKeys: Record<TierUpgradeStage, TranslationKey> = {
  awaiting_network: 'tierTwoNetwork', awaiting_growth: 'tierTwoGrowth', ready: 'tierTwoReady',
  queued: 'tierTwoQueued', building: 'tierTwoBuilding', complete: 'tierTwoComplete',
};
const tierThreeKeys: Record<TierUpgradeStage, TranslationKey> = {
  awaiting_network: 'tierThreeNetwork', awaiting_growth: 'tierThreeGrowth', ready: 'tierThreeReady',
  queued: 'tierThreeQueued', building: 'tierThreeBuilding', complete: 'tierThreeComplete',
};
const locale = ref(detectLocale());
const t = (key: TranslationKey) => translate(locale.value, key);
watch(locale, value => { document.documentElement.lang = value; saveLocale(value); }, { immediate: true });

const session = new GameSession(webTransport, uuidv7);
const state = shallowRef(session.state);
const unsubscribe = session.subscribe(() => { state.value = session.state; });
const online = computed(() => state.value.status === 'connected');
const connecting = computed(() => state.value.status === 'connecting');
const authBusy = ref(false);
const blocked = computed(() => state.value.busy || state.value.pending || authBusy.value);
const requestError = computed(() => state.value.error ? `${t('requestFailed')}: ${state.value.error}` : '');
const token = ref('');
const googleEnabled = ref(false);
const developmentEnabled = ref(false);
const account = ref(false);
const authError = ref<TranslationKey>();

const replay = shallowRef<{ timeline: SeatTimeline; catalog: PublicCatalog }>();
const replayStarted = ref(false);
const playing = ref(false);
const cursor = ref(0);
const speed = ref(240);
const scenario = ref<'success' | 'no-ack'>('success');
const replayStatus = ref<TranslationKey>('loading');
const accepted = ref(false);
const selected = ref<string>();
const stargaze = ref(false);
const payloadInput = ref('');
const requestedPayload = computed(() => payloadInput.value.trim() === '' ? undefined : Number(payloadInput.value));
const invalidPayload = computed(() => requestedPayload.value !== undefined &&
  (!Number.isFinite(requestedPayload.value) || requestedPayload.value <= 0));
let replayLoad = 0;
const emptyCatalog: PublicCatalog = [];
const catalog = computed(() => online.value ? state.value.catalog : replay.value?.catalog ?? emptyCatalog);
const replayEnd = computed(() => Math.max(2760, (replay.value?.timeline.frames.at(-1)?.t_sim_s ?? 0) / KAPPA_T));
const view = computed(() => {
  if (online.value) return state.value.view;
  const timeline = replay.value?.timeline;
  if (!timeline) return undefined;
  if (!replayStarted.value) return timeline.initial_snapshot;
  const time = cursor.value * KAPPA_T;
  for (let index = timeline.frames.length - 1; index >= 0; index--) {
    const frame = timeline.frames[index]!;
    if (frame.t_sim_s <= time) return frame.snapshot;
  }
  return timeline.initial_snapshot;
});
const nowSim = computed(() => online.value ? view.value?.t_sim_s ?? 0 : cursor.value * KAPPA_T);
const constructionKey = computed(() => view.value ? `${view.value.epoch_id}/${view.value.seat_id}/${view.value.civ_gen}` : 'unavailable');
watch([constructionKey, selected], () => { payloadInput.value = ''; });
watch(constructionKey, () => {
  selected.value = undefined;
  accepted.value = false;
});
const progress = computed(() => progression(view.value));
const telemetry = computed(() => view.value?.['self.telemetry']);
const targetTier = computed(() => (telemetry.value?.k_tier ?? 1) >= 2 && catalog.value.length > 2 ? 3 : 2);
const tierStage = computed(() => online.value && progress.value.stage === 'develop_network' ? tierUpgradeStage(view.value,targetTier.value) : undefined);
const tierRequirements = computed(() => targetTier.value===3 ? TIER_THREE_REQUIREMENTS : TIER_TWO_REQUIREMENTS);
const journeyKey = computed(() => tierStage.value ? (targetTier.value===3 ? tierThreeKeys : tierTwoKeys)[tierStage.value] : stageKeys[progress.value.stage]);
const queueFull = computed(() => (telemetry.value?.build_queue.length ?? 0) >= 5);
const writable = computed(() => online.value && !blocked.value && !!view.value && !view.value['extinction.report'].extinct);
const route = computed(() => expeditionRoute(view.value,catalog.value,online.value ? selected.value ?? 'B' : 'B',
  invalidPayload.value ? undefined : requestedPayload.value));
const freightWaiting = computed(() => route.value?.load && (route.value.load.shortage > 0 || route.value.load.payload === 0));
const canDispatch = computed(() => !!route.value && !invalidPayload.value && !freightWaiting.value && (online.value || !replayStarted.value) && !blocked.value && !connecting.value);
const dispatchLabel = computed(() => {
  if (!online.value && replayStarted.value) return t('committed');
  if (invalidPayload.value) return t('positivePayload');
  if (freightWaiting.value) return t('insufficientFreight');
  if (route.value) return `${t('dispatchTo')} → ${route.value.target.label} · ${route.value.distanceLy.toFixed(2)} LY`;
  if (['scheduled','in_flight','awaiting_receipt'].includes(progress.value.stage)) return t('committed');
  if (progress.value.stage==='build_world' || progress.value.stage==='research_persistence') return t('expeditionLockedAction');
  if (!view.value?.['self.network'].freight_draws && selected.value && ['C','D'].includes(selected.value) && telemetry.value?.k_tier===1) return t('expeditionTierTwo');
  return t('expeditionChooseTarget');
});
const status = computed(() => {
  if (requestError.value) return requestError.value;
  if (progress.value.stage === 'extinct') return t('civilizationExtinct');
  if (progress.value.stage==='build_world' || progress.value.stage==='research_persistence') return t('expeditionLocked');
  if (accepted.value) return t('commandApplied');
  if (route.value) return t(invalidPayload.value ? 'positivePayload' : freightWaiting.value ? 'insufficientFreight' : 'ready');
  return !online.value ? t(replayStarted.value ? 'started' : replayStatus.value) : '';
});

async function loadReplay() {
  const load = ++replayLoad;
  replayStatus.value = 'loading';
  replay.value = undefined;
  resetPlayback();
  try {
    const [rawTimeline, rawCatalog] = await Promise.all([
      readJson(`/fixtures/${scenario.value}.json`), readJson('/fixtures/catalog.json'),
    ]);
    if (load !== replayLoad || online.value) return;
    const timeline = timelineSchema.parse(rawTimeline);
    if (timeline.frames.some((frame, index) => index > 0 && frame.t_sim_s < timeline.frames[index - 1]!.t_sim_s)) {
      throw new Error('Unsorted timeline');
    }
    replay.value = { timeline, catalog: publicCatalogSchema.parse(rawCatalog) };
    replayStatus.value = 'ready';
  } catch {
    if (load === replayLoad) replayStatus.value = 'missing';
  }
}
watch(scenario, () => { void loadReplay(); });

let playbackTick = 0;
function resetPlayback() {
  replayStarted.value = false;
  playing.value = false;
  cursor.value = 0;
  accepted.value = false;
}
function setPlaying(value: boolean) {
  playbackTick = performance.now();
  playing.value = value;
}
function seek(event: Event) {
  setPlaying(false);
  cursor.value = (event.target as HTMLInputElement).valueAsNumber;
}
function tickPlayback() {
  const now = performance.now();
  const elapsed = (now - playbackTick) / 1000;
  playbackTick = now;
  if (!playing.value || document.hidden || online.value || connecting.value) return;
  cursor.value = Math.min(replayEnd.value, cursor.value + elapsed * speed.value);
  if (cursor.value >= replayEnd.value) playing.value = false;
}
function onVisibility() { playbackTick = performance.now(); }
function onKey(event: KeyboardEvent) { if (event.key === 'Escape') selected.value = undefined; }

async function send(action?: SeatCommandEnvelope['action']): Promise<boolean> {
  accepted.value = false;
  const result = await session.send(action);
  accepted.value = result;
  return result;
}
async function dispatch() {
  if (!canDispatch.value || !route.value) return;
  if (online.value) {
    await send({ type: 'dispatch_expedition', target_node_id: route.value.target.catalog_id, drive_mode: 'standard_010c',
      ...(requestedPayload.value !== undefined && {payload_t:requestedPayload.value}) });
    return;
  }
  replayStarted.value = true;
  setPlaying(true);
}
function coordinate(nodeId: string, mode: 'detach_outer_node' | 'sync') {
  if (writable.value) void send({ type: 'set_node_coordination', node_id: nodeId, mode });
}
function scheduleTier() {
  if (writable.value && tierStage.value === 'ready' && !queueFull.value) {
    void send({ type: 'allocate_evolution_point', dimension: 'k_tier_up', queue_op: 'enqueue' });
  }
}
async function connect() {
  if (connecting.value || blocked.value) return;
  setPlaying(false);
  accepted.value = false;
  if (await session.connect(token.value)) {
    token.value = '';
    selected.value = undefined;
  }
}
function disconnect() {
  if (!session.disconnect()) return;
  account.value = false;
  selected.value = undefined;
  if (replay.value) resetPlayback();
  else void loadReplay();
}

async function restoreAccount() {
  const page = new URL(window.location.href);
  if (page.searchParams.get('login') === 'failed') {
    authError.value = 'googleLoginFailed';
    page.searchParams.delete('login');
    window.history.replaceState(null, '', page.href);
  }
  try {
    const options = await readJson('/api/auth/options') as { google?: boolean; development?: boolean; resume?: boolean } | null;
    googleEnabled.value = options?.google === true;
    developmentEnabled.value = options?.development === true;
    if (googleEnabled.value && options?.resume === true) {
      account.value = await session.connect();
      if (account.value) {
        setPlaying(false);
        selected.value = undefined;
      }
    }
  } catch {
    // The bundled replay also runs when the API is absent.
  }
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
    disconnect();
  } catch {
    authError.value = 'logoutFailed';
  } finally {
    authBusy.value = false;
  }
}

watch([() => state.value.error, blocked], ([error, isBlocked]) => {
  if (account.value && !isBlocked && (error === 'UNAUTHENTICATED' || error === 'SEAT_NOT_FOUND')) {
    disconnect();
    authError.value = 'signInAgain';
  }
});

let playbackTimer: number | undefined;
let pollTimer: number | undefined;
onMounted(() => {
  onVisibility();
  playbackTimer = window.setInterval(tickPlayback, 100);
  pollTimer = window.setInterval(() => { if (!document.hidden && !authBusy.value) void session.refresh(); }, 1000);
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('keydown', onKey);
  void loadReplay();
  void restoreAccount();
});
onUnmounted(() => {
  ++replayLoad;
  unsubscribe();
  window.clearInterval(playbackTimer);
  window.clearInterval(pollTimer);
  document.removeEventListener('visibilitychange', onVisibility);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <header class="masthead">
    <div class="brand">
      <svg viewBox="0 0 40 40" aria-hidden="true"><path d="M8 4 32 36M32 4 8 36M8 4H32M8 36H32"/><circle cx="33" cy="17" r="2"/></svg>
      <div><h1>{{ t('title') }}</h1><p>{{ t('subtitle') }}</p></div>
    </div>
    <label class="language"><span>{{ t('language') }}</span>
      <select id="language" v-model="locale"><option value="zh-CN">中文</option><option value="en">English</option></select>
    </label>
  </header>
  <section v-if="googleEnabled || authError" class="account-controls">
    <button v-if="account" id="account-logout" type="button" :disabled="blocked" @click="signOut">{{ t('accountLogout') }}</button>
    <button v-else-if="googleEnabled" id="google-sign-in" type="button" :disabled="connecting || blocked" @click="signIn">{{ t('googleSignIn') }}</button>
    <p role="status">{{ authError ? t(authError) : connecting ? t('connecting') : account ? t('accountConnected') : '' }}</p>
  </section>
  <main :class="{ stargaze }">
    <ObservatoryPanel :catalog="catalog" :view="view" :selected="selected" :now-sim="nowSim" :stargaze="stargaze" :t="t"
      @select="selected = $event" @toggle-stargaze="stargaze = !stargaze" />
    <template v-if="!stargaze">
      <SeatPanel v-model:payload-input="payloadInput" :invalid-payload="invalidPayload" :catalog="catalog" :view="view" :selected="selected" :now-sim="nowSim" :t="t"
        :writable="writable" :can-dispatch="canDispatch" :dispatch-label="dispatchLabel" :status="status" :route="online ? route : undefined"
        @select="selected = $event" @dispatch="dispatch" @coordinate="coordinate" @extraction="send({type:'set_extraction_power',fraction:$event})"
        @abandon="send({ type: 'abandon_node', node_id: $event })"
        @remote-build="(node_id, dimension) => send({ type: 'allocate_evolution_point', dimension, node_id, unit_mass_t: 20, queue_op: 'enqueue' })"
        @access="(node_id,dispatch_t,term_years,share_survey,share_observations,allow_construction)=>send({type:'request_station_access',node_id,dispatch_t,term_years,share_survey,...(share_observations && {share_observations:true}),...(allow_construction && {allow_construction:true})})" />
      <section class="journey">
        <span>{{ t('nextObjective') }}</span><p id="journey-status" role="status">{{ t(journeyKey) }}</p>
        <p v-if="tierStage && tierStage !== 'complete' && telemetry">
          {{ t('tierTwoConfirmedStars') }} {{ telemetry.n_eff_stars }} / {{ tierRequirements.confirmedStars }}
          · K {{ telemetry.k_value.toFixed(4) }} / {{ tierRequirements.minimumK.toFixed(2) }}
        </p>
        <template v-if="tierStage === 'ready'">
          <button :id="targetTier === 3 ? 'schedule-tier-three' : 'schedule-tier-two'" type="button" :disabled="!writable || queueFull" @click="scheduleTier">{{ t(targetTier === 3 ? 'scheduleTierThree' : 'scheduleTierTwo') }}</button>
          <p v-if="queueFull">{{ t('tierTwoQueueFull') }}</p>
        </template>
      </section>
      <WavefrontPanel :view="view" :writable="writable" :t="t"
        @orient="(theta_deg, phi_deg, omega_deg2) => send({ type: 'orient_telescope', theta_deg, phi_deg, omega_deg2 })" />
      <OperationsPanel :catalog="catalog" :view="view" :writable="writable" :t="t" :send="send" />
      <SurveyPanel v-if="view?.['self.exploration']" :locale="locale" :exploration="view['self.exploration']" :node-id="selected ?? (telemetry?.core_node_id ?? 'A')"
        :writable="writable" :t="t" @analyze="(node_id, site) => send({ type: 'analyze_survey', node_id, site, survey_revision: view?.['self.exploration']?.revision })" />
      <HazardPanel :view="view" :writable="writable" :t="t" @deflect="send({ type: 'deflect_b1', event_id: $event })" />
      <SentinelPanel :catalog="catalog" :view="view" :writable="writable" :t="t"
        @configure="(trigger_mode, rules) => send({ type: 'configure_sentinel_reflex', trigger_mode, rules })" />
      <ConstructionPanel :key="constructionKey" :view="view" :online="online" :writable="writable" :t="t" :send="send"
        :can-restart="online && state.canRestart" :restart-disabled="blocked" :previous-extinction="state.previousExtinction"
        @restart="session.restartCivilization()" />
    </template>
    <div class="command-feedback">
      <p id="command-feedback" role="status">{{ state.pending ? t('pendingOrder') : requestError }}</p>
      <button id="retry-command" :hidden="!state.pending" :disabled="state.busy" @click="send()">{{ t('retryCommand') }}</button>
    </div>
    <section v-if="!account" class="playback">
      <div class="playback-heading"><span>{{ t('timeline') }}</span><span id="source-label" class="eyebrow">{{ t(online ? 'online' : 'offline') }}</span></div>
      <div class="timeline-scale"><span>0</span><span>40 SIM YR</span><span id="timeline-end">{{ (replayEnd / 60).toFixed(0) }} SIM YR</span></div>
      <input id="seek" type="range" min="0" :max="replayEnd" step="1" :value="cursor" :aria-label="t('seek')"
        :disabled="online || connecting || !replay || !replayStarted" @input="seek">
      <div class="playback-controls">
        <button id="play" :disabled="online || connecting || !replay || !replayStarted" @click="setPlaying(!playing)">{{ t(playing ? 'pause' : 'play') }}</button>
        <button id="replay" :disabled="online || connecting || !replay" @click="resetPlayback">{{ t('replay') }}</button>
        <label><span>{{ t('speed') }}</span><select id="speed" v-model.number="speed" :disabled="online || connecting">
          <option :value="1">1×</option><option :value="60">60×</option><option :value="240">240×</option>
        </select></label>
        <label><span>{{ t('scenario') }}</span><select id="scenario" v-model="scenario" :disabled="online || connecting">
          <option value="success">{{ t('success') }}</option><option value="no-ack">{{ t('noAck') }}</option>
        </select></label>
      </div>
      <p id="playback-note">{{ t(online ? 'apiOnly' : 'disclaimer') }}</p>
    </section>
    <details v-if="developmentEnabled && !account" class="connection">
      <summary>{{ t('connection') }}</summary>
      <form id="connection-form" @submit.prevent="connect">
        <label><span>{{ t('token') }}</span><input id="token" v-model="token" type="password" autocomplete="off" spellcheck="false" required></label>
        <button id="connect" :disabled="connecting || blocked">{{ t('connect') }}</button>
        <button id="disconnect" type="button" :hidden="!online && !connecting && !state.error" :disabled="blocked" @click="disconnect">{{ t('disconnect') }}</button>
      </form>
      <p>{{ t('connectionHint') }}</p>
      <p id="connection-status" role="status">{{ connecting ? t('connecting') : online ? t('connected') : requestError }}</p>
    </details>
  </main>
</template>
