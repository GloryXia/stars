<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import {
  GameSession, QUALITY_TIERS, discoveredCatalog, discoveredCatalogIds, expeditionRoute, progression,
  type ProgressStage, type QualityPreference, type QualityTier,
} from '@stars/client-core';
import {
  SIM_SECONDS_PER_YEAR,
  runtimeDictionaryResponseSchema,
  type AccountProfile, type AchievementId, type SeatCommandEnvelope,
} from '@stars/contracts';
import { applyTranslationOverrides, detectLocale, saveLocale, translate, type TranslationKey } from '@stars/i18n';
import type { MapMode, ObservatoryEvent } from './presentation.js';
import { ObservatoryAudio } from './audio.js';
import {
  LOCAL_SEAT_TOKEN,
  gameTransport,
  hasLocalCivilizationSave,
  readJson,
  readLocalPredecessorMission,
  resetLocalCivilization,
  submitLocalPredecessorDecision,
  uuidv7,
} from './transport.js';
import type {
  PredecessorDecision,
  PredecessorEvaluation,
  PredecessorScenario,
} from './predecessor-mission.js';
import FirstObservationModal from './FirstObservationModal.vue';
import type { ShareableLightLetter } from './light-letter-card.js';
import { reportDay2ReturnIfDue, reportFunnelEvent } from './funnel.js';
import ObservatoryPanel from './ObservatoryPanel.vue';
import SeatPanel from './SeatPanel.vue';
import SurveyPanel from './SurveyPanel.vue';

const AccountPanel = defineAsyncComponent(() => import('./AccountPanel.vue'));
const LightLetterShareModal = defineAsyncComponent(() => import('./LightLetterShareModal.vue'));
const DysonPanel = defineAsyncComponent(() => import('./DysonPanel.vue'));
const SpacetimeDiagramPanel = defineAsyncComponent(() => import('./SpacetimeDiagramPanel.vue'));
const ConstructionPanel = defineAsyncComponent(() => import('./ConstructionPanel.vue'));
const HazardPanel = defineAsyncComponent(() => import('./HazardPanel.vue'));
import {
  UiField,
  UiSegmented,
  UiSelect,
  hasOpenUiOverlay,
  isInteractiveUiTarget,
  type UiSegmentOption,
  type UiSelectOption,
} from './ui/index.js';

// Replay is isolated in its own lazy-loaded module and never mounted on the primary game HUD.
const ReplayModule = defineAsyncComponent(() => import('./replay/ReplayModule.vue'));

type PrimaryMenu = 'network' | 'observatory' | 'works' | 'defense' | 'system';

const stageKeys: Record<ProgressStage, TranslationKey> = {
  incomplete: 'incomplete', ship_lost: 'ship_lost', station_failed: 'station_failed',
  unavailable: 'journeyUnavailable', build_world: 'journeyWorld', ready: 'journeyReady',
  scheduled: 'journeyScheduled', in_flight: 'journeyFlight', awaiting_receipt: 'journeyReceipt', unconfirmed: 'journeyUnconfirmed',
  develop_network: 'journeyNetwork', extinct: 'journeyExtinct',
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
  'biosignature_spectrum',
  'cross_generation_echo',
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
const dictionaryTick = ref(0);
const t = (key: TranslationKey) => {
  void dictionaryTick.value;
  return translate(locale.value, key);
};
async function syncGameplayDictionary() {
  try {
    const raw = await readJson('/api/gameplay/dictionary');
    const parsed = runtimeDictionaryResponseSchema.safeParse(raw);
    if (parsed.success) {
      applyTranslationOverrides(parsed.data.i18n_overrides);
      dictionaryTick.value += 1;
    }
  } catch {
    // Offline replay or standalone static preview falls back to bundled built-in dictionary.
  }
}
watch(locale, value => { document.documentElement.lang = value; saveLocale(value); }, { immediate: true });

const qualityOptions = computed<UiSelectOption<QualityPreference>[]>(() => [
  { value: 'auto', label: t('qualityAuto') },
  ...QUALITY_TIERS.map(tierOpt => ({ value: tierOpt, label: t(qualityLabels[tierOpt]) })),
]);
const languageOptions: readonly UiSelectOption<'zh-CN' | 'en'>[] = [
  { value: 'zh-CN', label: '中文', meta: 'ZH' },
  { value: 'en', label: 'English', meta: 'EN' },
];
const viewModeOptions = computed<UiSegmentOption<MapMode>[]>(() => [
  { value: 'bubble', label: t('bubble'), id: 'bubble' },
  { value: 'system', label: t('systemView'), id: 'system-view' },
  { value: 'celestial', label: t('celestial'), id: 'celestial' },
]);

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

const connected = computed(() => state.value.status === 'connected');
const sessionOrigin = ref<'none' | 'local' | 'server' | 'dev'>('none');
const isLocalSeat = computed(() => connected.value && sessionOrigin.value === 'local');
const isRemoteOnline = computed(() => connected.value && (sessionOrigin.value === 'server' || sessionOrigin.value === 'dev'));
const hasLocalSave = ref(false);
const connecting = computed(() => state.value.status === 'connecting');
const authBusy = ref(false);
const blocked = computed(() => state.value.busy || state.value.pending || authBusy.value);
const requestError = computed(() => state.value.error ? `${t('requestFailed')}: ${state.value.error}` : '');
const googleEnabled = ref(false);
const passwordEnabled = ref(false);
const emailVerificationRequired = ref(true);
const turnstileSiteKey = ref<string>();
const developmentEnabled = ref(false);
const account = ref(false);
const accountProfile = ref<AccountProfile>();
const authError = ref<TranslationKey>();
const authNotice = ref<TranslationKey>();
const accountLabel = computed(() => {
  if (account.value) {
    return accountProfile.value?.callsign
      || accountProfile.value?.display_name
      || accountProfile.value?.email
      || t('onlineSeat');
  }
  if (isLocalSeat.value) return `${t('localSandbox')} · ${t('accountSignInAction')}`;
  return t('accountSignInAction');
});

// 5-Minute Predecessor Light-Curve Prediction Mission State
const firstObsOpen = ref(false);
const firstObsScenario = shallowRef<PredecessorScenario>();
const firstObsDone = ref(false);
const firstObsEvaluation = shallowRef<PredecessorEvaluation>();
const sharedLightLetter = shallowRef<ShareableLightLetter | null>(null);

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
const escHintVisible = ref(false);
const drawerExpanded = ref(false);
let escHintTimer: number | undefined;

// Procedural Web Audio (default OFF, persisted in localStorage)
const audio = new ObservatoryAudio();
const audioEnabled = ref(audio.isEnabled);
function toggleAudio() {
  audioEnabled.value = !audioEnabled.value;
  audio.setEnabled(audioEnabled.value);
}

// Reduced Motion preference (OS media query + explicit user override)
type MotionPreference = 'auto' | 'reduce' | 'full';
const savedMotion = (() => {
  try {
    const v = localStorage.getItem('stars.reducedMotion');
    if (v === 'auto' || v === 'reduce' || v === 'full') return v;
  } catch { /* optional */ }
  return 'auto';
})();
const motionPref = ref<MotionPreference>(savedMotion);
const systemReducedMotion = ref(typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const reducedMotion = computed(() =>
  motionPref.value === 'reduce' ? true : motionPref.value === 'full' ? false : systemReducedMotion.value
);
watch(motionPref, val => {
  try { localStorage.setItem('stars.reducedMotion', val); } catch { /* optional */ }
});
watch(reducedMotion, val => {
  document.documentElement.dataset.reducedMotion = val ? 'true' : 'false';
}, { immediate: true });

// Relativistic warp entry handoff from homepage Milky Way (?entry=warp or fresh sessionStorage handoff)
const detectedWarpEntry = (() => {
  if (typeof window === 'undefined') return false;
  let active = false;
  try {
    const page = new URL(window.location.href);
    if (page.searchParams.get('entry') === 'warp') {
      active = true;
      page.searchParams.delete('entry');
      window.history.replaceState(null, '', page.pathname + page.search + page.hash);
    }
    const stamp = Number(sessionStorage.getItem('stars.warpEntry') || '0');
    if (stamp && Date.now() - stamp < 8000) active = true;
    sessionStorage.removeItem('stars.warpEntry');
  } catch { /* optional */ }
  return active;
})();
const warpEntry = ref(detectedWarpEntry && !reducedMotion.value);
const warpHudHidden = ref(warpEntry.value);
let warpHudTimer: number | undefined;

// Loading quote veil (§11.3) — zero-signup local guest play is open by default unless VITE_FORCE_LOGIN='true'
const LOGIN_REDIRECT_PATH =
  import.meta.env.VITE_FORCE_LOGIN === 'true'
    ? (import.meta.env.VITE_LOGIN_PATH || '/login/')
    : '';
const authGateReady = ref(!LOGIN_REDIRECT_PATH);
const loadingQuotes: readonly TranslationKey[] = ['quote1', 'quote2', 'quote3', 'quote4', 'quote5', 'quote6'];
const loadingQuoteKey = ref<TranslationKey>(loadingQuotes[Math.floor(Math.random() * loadingQuotes.length)] ?? 'quote1');
const loadingVeilVisible = ref(!warpEntry.value);
const loadingMountedAt = typeof performance !== 'undefined' ? performance.now() : 0;
let loadingVeilTimer: number | undefined;
function redirectToLogin(reason?: 'required' | 'expired' | 'failed' | 'signed_out') {
  if (!LOGIN_REDIRECT_PATH) return false;
  const target = new URL(LOGIN_REDIRECT_PATH, window.location.origin);
  target.searchParams.set('next', import.meta.env.BASE_URL);
  if (reason) target.searchParams.set('reason', reason);
  window.location.replace(target.toString());
  return true;
}
watch(() => graphicsState.value.graphics, ready => {
  if (!ready || !authGateReady.value) return;
  if (warpHudHidden.value) {
    window.clearTimeout(warpHudTimer);
    warpHudTimer = window.setTimeout(() => { warpHudHidden.value = false; }, 540);
  }
  if (!loadingVeilVisible.value) return;
  const elapsed = typeof performance !== 'undefined' ? performance.now() - loadingMountedAt : 600;
  const delay = reducedMotion.value ? 0 : Math.max(0, 420 - elapsed);
  window.clearTimeout(loadingVeilTimer);
  loadingVeilTimer = window.setTimeout(() => { loadingVeilVisible.value = false; }, delay);
});
watch(authGateReady, ready => {
  if (!ready) return;
  window.clearTimeout(loadingVeilTimer);
  loadingVeilTimer = window.setTimeout(() => { loadingVeilVisible.value = false; }, 1800);
});

// Pending Light-Letters drawer (offline return summary + arrived receipts/wavefronts/completed works)
interface LightLetterItem {
  id: string;
  kind: 'receipt' | 'timeout' | 'wavefront' | 'work' | 'offline';
  title: string;
  detail: string;
  simYear: string;
}
const pendingLightLetters = ref<LightLetterItem[]>([]);
const lightLettersOpen = ref(false);
let offlineCheckedSeat = '';
let prevActiveWorkDim: string | undefined;
let seenPeerWavefrontSeat = '';
let seenPeerWavefrontIds = new Set<string>();

function pushLightLetter(item: Omit<LightLetterItem, 'id' | 'simYear'>) {
  pendingLightLetters.value = [
    {
      ...item,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      simYear: simYearText.value,
    },
    ...pendingLightLetters.value,
  ].slice(0, 24);
}

function developAllLightLetters() {
  audio.playClick();
  pendingLightLetters.value = [];
  lightLettersOpen.value = false;
  persistLastSeen();
}

interface LastSeenSnapshot {
  seat: string;
  tSimS: number;
  ts: number;
  discoveredIds?: string[];
  worlds?: number;
  obsTier?: number;
  deflectedCount?: number;
  damagedCount?: number;
  confirmedNodes?: string[];
  completedSurveys?: number;
  peerWavefrontIds?: string[];
}

interface OfflineBriefing {
  deltaYr: number;
  awayMin: number;
  newStars: string[];
  worldsDelta: number;
  obsDelta: number;
  newNodes: string[];
  deflectedDelta: number;
  damagedDelta: number;
  surveysDelta: number;
  newPeersCount: number;
}

const offlineBriefing = ref<OfflineBriefing | null>(null);

function dismissOfflineBriefing() {
  audio.playClick();
  offlineBriefing.value = null;
  persistLastSeen();
}

function persistLastSeen() {
  const v = view.value;
  if (!v) return;
  try {
    const events = v['hazards.state']?.recent_events ?? [];
    const payload: LastSeenSnapshot = {
      seat: `${v.epoch_id}:${v.seat_id}:${v.civ_gen}`,
      tSimS: v.t_sim_s,
      ts: Date.now(),
      discoveredIds: [...discoveredIds.value],
      worlds: v['self.telemetry'].n_worlds,
      obsTier: v['self.telemetry'].observatory_tier ?? 0,
      deflectedCount: events.filter(e => e.kind === 'impact_deflected').length,
      damagedCount: events.filter(e => e.kind === 'impact_hit').length,
      confirmedNodes: v['self.network'].nodes.filter(n => n.last_confirmed_status === 'confirmed').map(n => n.node_id),
      completedSurveys: v['self.exploration']?.journal.length ?? 0,
      peerWavefrontIds: (v['lightcone.wavefronts'] ?? []).filter(w => w.peer_signal).map(w => w.event_id),
    };
    localStorage.setItem('stars.lastSeen', JSON.stringify(payload));
  } catch { /* optional */ }
}

function onObservatoryEvent(ev: ObservatoryEvent) {
  if (ev.kind === 'receipt') {
    audio.playArrival();
    const ageStr = ev.ageYr !== undefined
      ? (locale.value === 'zh-CN' ? `采样于 ${ev.ageYr.toFixed(1)} 年前` : `Sampled ${ev.ageYr.toFixed(1)} yr ago`)
      : '';
    pushLightLetter({
      kind: 'receipt',
      title: `${ev.label} · ${t('lightLetterReceipt')}`,
      detail: ageStr || t('confirmedHint'),
    });
  } else if (ev.kind === 'timeout') {
    audio.playTimeout();
    pushLightLetter({
      kind: 'timeout',
      title: `${ev.label} · ${t('lightLetterTimeout')}`,
      detail: t('timeoutHint'),
    });
  } else if (ev.kind === 'wavefront') {
    audio.playWavefront();
    pushLightLetter({
      kind: 'wavefront',
      title: `${ev.label} · ${t('lightLetterWavefront')}`,
      detail: t('wavefrontHeading'),
    });
  }
}

// Contextual command feedback toast with light-travel ETA
const orderToast = ref('');
let orderToastTimer: number | undefined;
function showOrderToast(message: string) {
  orderToast.value = message;
  window.clearTimeout(orderToastTimer);
  orderToastTimer = window.setTimeout(() => { orderToast.value = ''; }, 4400);
}

watch(stargaze, enabled => {
  window.clearTimeout(escHintTimer);
  if (enabled) {
    lightLettersOpen.value = false;
    escHintVisible.value = true;
    escHintTimer = window.setTimeout(() => { escHintVisible.value = false; }, 2200);
  } else {
    escHintVisible.value = false;
  }
});

// Multi-level strategy navigation state
const activeMenu = ref<PrimaryMenu | null>(typeof window !== 'undefined' && window.innerWidth <= 860 ? null : 'works');
watch(activeMenu, () => { drawerExpanded.value = false; });
const networkTab = ref<'expedition' | 'survey'>('expedition');
const observatoryTab = ref<'sky' | 'spacetime' | 'progress'>('sky');
const worksTab = ref<'queue' | 'capabilities' | 'swarm'>('queue');
const defenseTab = ref<'hazards' | 'stability'>('hazards');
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
const discoveredIds = computed(() => discoveredCatalogIds(view.value, catalog.value));
const visibleCatalog = computed(() => discoveredCatalog(view.value, catalog.value));
const undiscoveredCount = computed(() => Math.max(0, catalog.value.length - visibleCatalog.value.length));
let prevDiscoveredKey = '';
let prevDiscoveredIds = new Set<string>();
const nowSim = computed(() => view.value?.t_sim_s ?? 0);
const simYearText = computed(() => (nowSim.value / SIM_SECONDS_PER_YEAR).toFixed(1));
const constructionKey = computed(() => view.value ? `${view.value.epoch_id}/${view.value.seat_id}/${view.value.civ_gen}` : 'unavailable');

watch([constructionKey, selected], () => { payloadInput.value = ''; });
watch(constructionKey, () => {
  selected.value = undefined;
  accepted.value = false;
  prevActiveWorkDim = undefined;
});
watch(view, v => {
  if (!v) return;
  const seatKey = `${v.epoch_id}:${v.seat_id}:${v.civ_gen}`;
  // Check offline return elapsed sim-time & build structured briefing once per seat load
  if (offlineCheckedSeat !== seatKey) {
    offlineCheckedSeat = seatKey;
    try {
      const raw = localStorage.getItem('stars.lastSeen');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<LastSeenSnapshot>;
        if (parsed.seat === seatKey && typeof parsed.tSimS === 'number' && typeof parsed.ts === 'number') {
          const deltaYr = Math.max(0, (v.t_sim_s - parsed.tSimS) / SIM_SECONDS_PER_YEAR);
          const awayMin = Math.max(0, (Date.now() - parsed.ts) / 60000);
          if (deltaYr >= 2 || awayMin >= 2) {
            const curDisc = discoveredCatalogIds(v, catalog.value);
            const prevDisc = new Set(parsed.discoveredIds ?? []);
            const newStars = parsed.discoveredIds ? [...curDisc].filter(id => !prevDisc.has(id)) : [];
            const worldsDelta = typeof parsed.worlds === 'number' ? Math.max(0, v['self.telemetry'].n_worlds - parsed.worlds) : 0;
            const obsDelta = typeof parsed.obsTier === 'number' ? Math.max(0, (v['self.telemetry'].observatory_tier ?? 0) - parsed.obsTier) : 0;
            const prevNodes = new Set(parsed.confirmedNodes ?? []);
            const curNodes = v['self.network'].nodes.filter(n => n.last_confirmed_status === 'confirmed').map(n => n.node_id);
            const newNodes = parsed.confirmedNodes ? curNodes.filter(id => !prevNodes.has(id)) : [];
            const events = v['hazards.state']?.recent_events ?? [];
            const curDeflected = events.filter(e => e.kind === 'impact_deflected').length;
            const curDamaged = events.filter(e => e.kind === 'impact_hit').length;
            const deflectedDelta = typeof parsed.deflectedCount === 'number' ? Math.max(0, curDeflected - parsed.deflectedCount) : 0;
            const damagedDelta = typeof parsed.damagedCount === 'number' ? Math.max(0, curDamaged - parsed.damagedCount) : 0;
            const surveysDelta = typeof parsed.completedSurveys === 'number'
              ? Math.max(0, (v['self.exploration']?.journal.length ?? 0) - parsed.completedSurveys)
              : 0;
            const prevPeers = new Set(parsed.peerWavefrontIds ?? []);
            const newPeersCount = parsed.peerWavefrontIds
              ? (v['lightcone.wavefronts'] ?? []).filter(w => w.peer_signal && !prevPeers.has(w.event_id)).length
              : 0;

            offlineBriefing.value = {
              deltaYr,
              awayMin,
              newStars,
              worldsDelta,
              obsDelta,
              newNodes,
              deflectedDelta,
              damagedDelta,
              surveysDelta,
              newPeersCount,
            };

            const parts: string[] = [
              locale.value === 'zh-CN'
                ? `流逝 ${deltaYr.toFixed(1)} 模拟年`
                : `${deltaYr.toFixed(1)} sim yr elapsed`,
            ];
            if (newStars.length) parts.push(`${t('offlineBriefingNewStars')} +${newStars.length}`);
            if (obsDelta > 0) parts.push(`${t('offlineBriefingObs')} +${obsDelta}`);
            if (worldsDelta > 0) parts.push(`${t('offlineBriefingWorlds')} +${worldsDelta}`);
            if (newNodes.length) parts.push(`${t('offlineBriefingNodes')} +${newNodes.length}`);
            if (deflectedDelta > 0) parts.push(`${t('offlineBriefingDeflected')} +${deflectedDelta}`);
            if (newPeersCount > 0) parts.push(`${t('offlineBriefingPeers')} +${newPeersCount}`);

            pushLightLetter({
              kind: 'offline',
              title: t('lightLetterOfflineSummary'),
              detail: parts.join(' · '),
            });
          }
        }
      }
    } catch { /* optional */ }
    persistLastSeen();
  }
  // Detect newly arrived cross-player peer wavefronts (greetings & extinct remnants)
  if (seenPeerWavefrontSeat !== seatKey) {
    seenPeerWavefrontSeat = seatKey;
    seenPeerWavefrontIds = new Set(
      (v['lightcone.wavefronts'] ?? []).filter(w => w.peer_signal).map(w => w.event_id),
    );
  } else {
    for (const wf of v['lightcone.wavefronts'] ?? []) {
      if (!wf.peer_signal || seenPeerWavefrontIds.has(wf.event_id)) continue;
      seenPeerWavefrontIds.add(wf.event_id);
      audio.playArrival();
      const isPing = wf.peer_signal.kind === 'ping';
      const detail = wf.kind === 'weak'
        ? t('peerSignalWeakHint')
        : isPing
          ? `${wf.peer_signal.sender_tag}${wf.peer_signal.message ? `：“${wf.peer_signal.message}”` : ''}`
          : `${wf.peer_signal.sender_tag}${wf.peer_signal.extinction_cause ? ` · ${wf.peer_signal.extinction_cause}` : ''}`;
      pushLightLetter({
        kind: 'wavefront',
        title: t(isPing ? 'lightLetterPeerPing' : 'lightLetterPeerEpitaph'),
        detail,
      });
    }
  }
  // Detect completed construction for light-letter log + soft chime
  const actDim = v['self.telemetry']?.active_construction?.dimension;
  if (prevActiveWorkDim && !actDim) {
    const key = prevActiveWorkDim as TranslationKey;
    audio.playArrival();
    pushLightLetter({
      kind: 'work',
      title: t('lightLetterWorkDone'),
      detail: t(key),
    });
  }
  prevActiveWorkDim = actDim;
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

const progress = computed(() => progression(view.value, catalog.value));
const telemetry = computed(() => view.value?.['self.telemetry']);
const coreNodeId = computed(() => telemetry.value?.core_node_id ?? 'A');

// First-10-minute main quest onboarding strip (frontier mode only, auto-hides when completed)
const onboardingDismissedSeat = ref('');
watch(constructionKey, key => {
  try {
    const raw = localStorage.getItem('stars.onboardingDismissed');
    onboardingDismissedSeat.value = raw === key ? key : '';
  } catch {
    onboardingDismissedSeat.value = '';
  }
}, { immediate: true });

function dismissOnboarding() {
  audio.playClick();
  onboardingDismissedSeat.value = constructionKey.value;
  try {
    localStorage.setItem('stars.onboardingDismissed', constructionKey.value);
  } catch { /* optional */ }
}

const onboardingSteps = computed(() => {
  const v = view.value;
  if (!v || !v['self.exploration'] || v['extinction.report'].extinct) return [];
  const tel = v['self.telemetry'];
  const net = v['self.network'];
  const core = tel.core_node_id ?? 'A';
  const hasObs = (tel.observatory_tier ?? 0) >= 1;
  const hasNeighbor = visibleCatalog.value.some(s => s.catalog_id !== core);
  const hasSurvey = v['self.exploration'].journal.length >= 1;
  const hasTwoWorlds = tel.n_worlds >= 2;
  const hasExpedition = net.active_expeditions.length >= 1 || net.nodes.some(n => n.node_id !== core);
  const steps = [
    ...(isLocalSeat.value && firstObsScenario.value
      ? [
          {
            id: 'predict',
            done: firstObsDone.value,
            title: t('onboardingStepPredictTitle'),
            desc: t('onboardingStepPredictDesc'),
            cta: t('onboardingStepPredictCta'),
            action: () => {
              firstObsOpen.value = true;
            },
          },
        ]
      : []),
    { id: 'survey', done: hasSurvey, title: t('onboardingStepSurveyTitle'), desc: t('onboardingStepSurveyDesc'), cta: t('onboardingStepSurveyCta'), action: () => jumpTo('network', 'survey') },
    { id: 'obs', done: hasObs, title: t('onboardingStepObsTitle'), desc: t('onboardingStepObsDesc'), cta: t('onboardingStepObsCta'), action: () => jumpTo('works', 'queue') },
    { id: 'discover', done: hasNeighbor, title: t('onboardingStepDiscoverTitle'), desc: t('onboardingStepDiscoverDesc'), cta: t('onboardingStepDiscoverCta'), action: () => jumpTo('network', 'expedition') },
    { id: 'world', done: hasTwoWorlds, title: t('onboardingStepWorldTitle'), desc: t('onboardingStepWorldDesc'), cta: t('onboardingStepWorldCta'), action: () => jumpTo('works', 'queue') },
    { id: 'expedition', done: hasExpedition, title: t('onboardingStepExpTitle'), desc: t('onboardingStepExpDesc'), cta: t('onboardingStepExpCta'), action: () => jumpTo('network', 'expedition') },
  ];
  return steps;
});

const onboardingDoneCount = computed(() => onboardingSteps.value.filter(s => s.done).length);
const activeOnboardingStep = computed(() => {
  if (!onboardingSteps.value.length) return null;
  if (onboardingDismissedSeat.value === constructionKey.value) return null;
  return onboardingSteps.value.find(s => !s.done) ?? null;
});

const offlineBriefingHasHighlights = computed(() => {
  const b = offlineBriefing.value;
  if (!b) return false;
  return (
    b.newStars.length > 0 ||
    b.worldsDelta > 0 ||
    b.obsDelta > 0 ||
    b.newNodes.length > 0 ||
    b.deflectedDelta > 0 ||
    b.damagedDelta > 0 ||
    b.surveysDelta > 0 ||
    b.newPeersCount > 0
  );
});
watch(coreNodeId, id => {
  if (!visibleCatalog.value.some(entry => entry.catalog_id === surveyNode.value)) surveyNode.value = id;
}, { immediate: true });
watch([constructionKey, discoveredIds], ([seatKey, ids]) => {
  if (selected.value && !ids.has(selected.value)) {
    selected.value = undefined;
  }
  if (!ids.has(surveyNode.value)) {
    surveyNode.value = coreNodeId.value;
  }
  if (prevDiscoveredKey !== seatKey) {
    prevDiscoveredKey = seatKey;
    prevDiscoveredIds = new Set(ids);
    return;
  }
  const newlyFound = catalog.value.filter(s => ids.has(s.catalog_id) && !prevDiscoveredIds.has(s.catalog_id));
  prevDiscoveredIds = new Set(ids);
  if (newlyFound.length > 0) {
    audio.playArrival();
    const names = newlyFound.map(s => `${s.label} (${s.spectral_type})`).join(', ');
    pushLightLetter({
      kind: 'wavefront',
      title: t('lightLetterStarDiscovered'),
      detail: names,
    });
  }
});

const drawerEyebrow = computed(() => {
  const sec = telemetry.value?.sector;
  if (sec) return `${sec.sector_id} · ${sec.spectral_type}`;
  return t('civilizationSeat');
});

const journeyKey = computed(() => stageKeys[progress.value.stage]);
const writable = computed(() => connected.value && !blocked.value && !!view.value && !view.value['extinction.report'].extinct);
const route = computed(() => {
  const defaultTarget = visibleCatalog.value.find(s => s.catalog_id !== coreNodeId.value)?.catalog_id ?? '';
  const targetId = selected.value && discoveredIds.value.has(selected.value) ? selected.value : defaultTarget;
  if (!targetId) return undefined;
  return expeditionRoute(view.value, visibleCatalog.value, targetId,
    invalidPayload.value ? undefined : requestedPayload.value);
});
const freightWaiting = computed(() => route.value?.load && (route.value.load.shortage > 0 || route.value.load.payload === 0));
const canDispatch = computed(() => !!route.value && !invalidPayload.value && !freightWaiting.value && connected.value && !blocked.value && !connecting.value);
const dispatchLabel = computed(() => {
  if (invalidPayload.value) return t('positivePayload');
  if (freightWaiting.value) return t('insufficientFreight');
  if (route.value) return `${t('dispatchTo')} → ${route.value.target.label} · ${route.value.distanceLy.toFixed(2)} LY`;
  if (['scheduled', 'in_flight', 'awaiting_receipt'].includes(progress.value.stage)) return t('committed');
  if (progress.value.stage === 'build_world') return t('expeditionLockedAction');
  return t('expeditionChooseTarget');
});
const status = computed(() => {
  if (requestError.value) return requestError.value;
  if (progress.value.stage === 'extinct') return t('civilizationExtinct');
  if (progress.value.stage === 'build_world') return t('expeditionLocked');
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
const b1Warning = computed(() => view.value?.['hazards.state']?.warning);
const b1Countdown = computed(() => {
  if (!b1Warning.value || !view.value) return '';
  const seconds = Math.max(0, Math.ceil(((b1Warning.value.t_impact_sim_s - view.value.t_sim_s) / SIM_SECONDS_PER_YEAR) * 60));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
});
const sdiAlert = computed(() => (telemetry.value?.sdi_total ?? 0) >= 90 || !!view.value?.['extinction.report'].extinct);
const sdiWarn = computed(() => (telemetry.value?.sdi_total ?? 0) >= 38 && (telemetry.value?.sdi_total ?? 0) < 90);
const sdiPct = computed(() => Math.min(100, Math.max(0, telemetry.value?.sdi_total ?? 0)));
const defenseAlert = computed(() => !!b1Warning.value || sdiAlert.value);

// Light-Cone Causality Arc (active expedition / pending receipt -> linear progress; fallback -> 5-slot build queue axis)
const activeCausality = computed(() => {
  const net = view.value?.['self.network'];
  if (!net) return undefined;
  const exp = net.active_expeditions.find(e => e.status === 'in_flight') ?? net.active_expeditions.at(-1);
  const req = net.pending_frontier_requests.at(-1);
  if (!exp && !req) return undefined;
  if (exp) {
    const t0 = exp.t_launch_sim_s;
    const tArrive = exp.eta_sim_s;
    const distLy = Math.hypot(
      exp.target_local_pos_vec3[0] - exp.origin_local_pos_vec3[0],
      exp.target_local_pos_vec3[1] - exp.origin_local_pos_vec3[1],
      exp.target_local_pos_vec3[2] - exp.origin_local_pos_vec3[2],
    );
    const lightS = distLy * SIM_SECONDS_PER_YEAR;
    const tAuth = t0 + lightS;
    const tReceipt = tArrive + lightS;
    const total = Math.max(1, tReceipt - t0);
    const frac = Math.max(0, Math.min(1, (nowSim.value - t0) / total));
    const yr = (s: number) => `${((s - t0) / SIM_SECONDS_PER_YEAR).toFixed(1)}${locale.value === 'zh-CN' ? '年' : 'yr'}`;
    return {
      target: exp.target_node_id,
      progress: frac,
      milestones: [
        { key: 'arcDispatched' as TranslationKey, time: 'T+0', state: 'done' as const },
        { key: 'arcAuthorized' as TranslationKey, time: yr(tAuth), state: nowSim.value >= tAuth ? 'done' as const : 'active' as const },
        { key: 'arcArrival' as TranslationKey, time: yr(tArrive), state: nowSim.value >= tArrive ? 'done' as const : nowSim.value >= tAuth ? 'active' as const : 'pending' as const },
        { key: 'arcReceipt' as TranslationKey, time: yr(tReceipt), state: nowSim.value >= tReceipt ? 'done' as const : nowSim.value >= tArrive ? 'active' as const : 'pending' as const },
      ],
    };
  }
  return undefined;
});
const queueAxisSlots = computed(() => {
  const q = telemetry.value?.build_queue ?? [];
  return Array.from({ length: 5 }, (_, i) => q[i]);
});
const activeWorkShort = computed(() => {
  const act = telemetry.value?.active_construction;
  if (!act) return t('idleWork');
  return t(act.dimension);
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
  if (menu === 'network' && (sub === 'expedition' || sub === 'survey')) networkTab.value = sub;
  if (menu === 'observatory' && (sub === 'sky' || sub === 'spacetime' || sub === 'progress')) observatoryTab.value = sub;
  if (menu === 'works' && (sub === 'queue' || sub === 'capabilities' || sub === 'swarm')) worksTab.value = sub;
  if (menu === 'defense' && (sub === 'hazards' || sub === 'stability')) defenseTab.value = sub;
  if (menu === 'system' && (sub === 'display' || sub === 'account' || sub === 'replay')) systemTab.value = sub;
  if (window.innerWidth <= 960) selected.value = undefined;
}

function selectStar(id: string | undefined) {
  if (id !== undefined && !discoveredIds.value.has(id)) return;
  audio.unlockIfEnabled();
  if (id && id !== selected.value) audio.playClick();
  selected.value = id;
  if (id) {
    surveyNode.value = id;
    if (window.innerWidth <= 960) activeMenu.value = null;
  }
}

function onKey(event: KeyboardEvent) {
  if (inReplayModule.value || event.defaultPrevented) return;
  if (event.key === 'Escape') {
    if (hasOpenUiOverlay()) return;
    if (lightLettersOpen.value) { lightLettersOpen.value = false; return; }
    if (selected.value) { selected.value = undefined; return; }
    if (activeMenu.value !== null) { activeMenu.value = null; return; }
    if (stargaze.value) { stargaze.value = false; return; }
    return;
  }
  if (isInteractiveUiTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  const menuByDigit: Record<string, PrimaryMenu> = {
    '1': 'network', '2': 'observatory', '3': 'works', '4': 'defense', '5': 'system',
  };
  const targetMenu = menuByDigit[event.key];
  if (targetMenu && !stargaze.value) toggleMenu(targetMenu);
}

function distanceToCatalogStar(nodeId: string): number | undefined {
  const core = catalog.value.find(c => c.catalog_id === coreNodeId.value) ?? catalog.value[0];
  const target = catalog.value.find(c => c.catalog_id === nodeId);
  if (!core || !target || core.catalog_id === target.catalog_id) return undefined;
  return Math.hypot(
    target.local_pos_vec3[0] - core.local_pos_vec3[0],
    target.local_pos_vec3[1] - core.local_pos_vec3[1],
    target.local_pos_vec3[2] - core.local_pos_vec3[2],
  );
}

async function send(action?: SeatCommandEnvelope['action']): Promise<boolean> {
  audio.unlockIfEnabled();
  accepted.value = false;
  const activeRoute = action?.type === 'dispatch_expedition' ? route.value : undefined;
  const result = await session.send(action);
  accepted.value = result;
  if (result && action) {
    audio.playClick();
    if (action.type === 'classify_photometry_target') {
      reportFunnelEvent('photometry_classify');
    }
    const yrUnit = locale.value === 'zh-CN' ? '年' : 'yr';
    if (action.type === 'dispatch_expedition' && activeRoute) {
      const etaYr = activeRoute.distanceLy * 10 + activeRoute.distanceLy;
      showOrderToast(`${t('orderSentEta')} ${etaYr.toFixed(1)} ${yrUnit}`);
    } else if (action.type === 'set_node_coordination') {
      const dist = distanceToCatalogStar(action.node_id);
      if (dist !== undefined) {
        showOrderToast(`${t('orderSentEta')} ${(dist * 2).toFixed(1)} ${yrUnit}`);
      } else {
        showOrderToast(t('orderSentInstant'));
      }
    } else if (action.type === 'send_beacon_ping') {
      showOrderToast(`${t('orderSentInstant')} · 1.00c`);
    } else {
      showOrderToast(t('orderSentInstant'));
    }
  }
  return result;
}
async function dispatch() {
  if (!canDispatch.value || !route.value) return;
  await send({
    type: 'dispatch_expedition',
    target_node_id: route.value.target.catalog_id,
    ...(requestedPayload.value !== undefined && { payload_t: requestedPayload.value }),
  });
}
function coordinate(nodeId: string, mode: 'detach_outer_node' | 'sync') {
  if (writable.value) void send({ type: 'set_node_coordination', node_id: nodeId, mode });
}

async function fetchAccountProfile() {
  try {
    const res = await readJson('/api/account/me') as { profile?: AccountProfile } | null;
    accountProfile.value = res?.profile;
  } catch {
    // Keep existing profile state if fetch fails transiently.
  }
}

async function refreshLocalSaveFlag() {
  hasLocalSave.value = await hasLocalCivilizationSave();
}

async function syncPredecessorMission(autoOpenIfFresh = false) {
  if (!isLocalSeat.value) {
    firstObsOpen.value = false;
    return;
  }
  const { scenario, record } = await readLocalPredecessorMission();
  firstObsScenario.value = scenario;
  firstObsDone.value = record.completed;
  if (!record.completed) {
    firstObsEvaluation.value = undefined;
  }
  if (autoOpenIfFresh && scenario && !record.completed && !inReplayModule.value) {
    firstObsOpen.value = true;
    reportFunnelEvent('first_obs_open');
  }
}

async function onSubmitFirstObs(decision: PredecessorDecision) {
  audio.unlockIfEnabled();
  const ev = await submitLocalPredecessorDecision(decision);
  if (!ev) return;
  reportFunnelEvent(decision.kind === 'predict_window' ? 'first_obs_submit_transit' : 'first_obs_submit_dust');
  if (ev.accurate) {
    reportFunnelEvent('first_obs_hit');
  }
  audio.playArrival();
  firstObsEvaluation.value = ev;
  firstObsDone.value = true;
  await session.refresh();
  await refreshLocalSaveFlag();
  if (firstObsScenario.value) {
    selected.value = firstObsScenario.value.target.catalog_id;
  }
}

function onCloseFirstObs() {
  if (!firstObsDone.value) {
    reportFunnelEvent('first_obs_skip');
  }
  firstObsOpen.value = false;
}

function openLightLetterShare(card: ShareableLightLetter) {
  sharedLightLetter.value = card;
  reportFunnelEvent('light_letter_share');
}

function onFirstObsOpenRegister() {
  firstObsOpen.value = false;
  jumpTo('system', 'account');
}

async function connectLocalSeat(autoOpenMission = true) {
  if (connecting.value || blocked.value) return;
  accepted.value = false;
  if (await session.connect(LOCAL_SEAT_TOKEN)) {
    sessionOrigin.value = 'local';
    account.value = false;
    accountProfile.value = undefined;
    selected.value = undefined;
    reportFunnelEvent('app_enter_local');
    await refreshLocalSaveFlag();
    await syncPredecessorMission(autoOpenMission);
  }
}

async function onResetLocalSeat() {
  if (connecting.value || blocked.value) return;
  session.disconnect();
  await resetLocalCivilization();
  firstObsEvaluation.value = undefined;
  await connectLocalSeat(true);
}

async function onLocalSeatImported() {
  reportFunnelEvent('local_to_cloud_convert');
  await session.refresh();
  await refreshLocalSaveFlag();
}

async function connectDev(devToken: string) {
  if (connecting.value || blocked.value) return;
  accepted.value = false;
  if (await session.connect(devToken)) {
    sessionOrigin.value = 'dev';
    selected.value = undefined;
  }
}

async function disconnect() {
  if (!session.disconnect()) return;
  sessionOrigin.value = 'none';
  account.value = false;
  accountProfile.value = undefined;
  selected.value = undefined;
  await connectLocalSeat(false);
  jumpTo('system', 'account');
}

async function onAuthenticated(profile?: AccountProfile) {
  authBusy.value = true;
  authError.value = undefined;
  authNotice.value = undefined;
  try {
    const ok = await session.connect();
    account.value = ok;
    if (ok) {
      sessionOrigin.value = 'server';
      firstObsOpen.value = false;
      selected.value = undefined;
      accountProfile.value = profile;
      if (!profile) await fetchAccountProfile();
      await refreshLocalSaveFlag();
    }
  } finally {
    authBusy.value = false;
  }
}

async function onAccountDeleted() {
  if (redirectToLogin('signed_out')) {
    session.disconnect();
    return;
  }
  await disconnect();
  authNotice.value = 'accountDeleteSuccess';
  jumpTo('system', 'account');
}

async function onAllSessionsRevoked() {
  if (redirectToLogin('signed_out')) {
    session.disconnect();
    return;
  }
  await disconnect();
  authNotice.value = 'accountLogoutAllSuccess';
  jumpTo('system', 'account');
}

async function bootstrapSession() {
  const page = new URL(window.location.href);
  const loginFailed = page.searchParams.get('login') === 'failed';
  let shouldOpenAccount = false;
  if (loginFailed) {
    authError.value = 'googleLoginFailed';
    shouldOpenAccount = true;
    page.searchParams.delete('login');
  }
  const linkStatus = page.searchParams.get('link');
  if (linkStatus) {
    if (linkStatus === 'ok') authNotice.value = 'accountLinkOk';
    else if (linkStatus === 'conflict') authError.value = 'accountLinkConflict';
    else authError.value = 'accountLinkFailed';
    shouldOpenAccount = true;
    page.searchParams.delete('link');
  }
  if (shouldOpenAccount) {
    window.history.replaceState(null, '', page.href);
    jumpTo('system', 'account');
  }
  await refreshLocalSaveFlag();
  try {
    const options = await readJson('/api/auth/options') as {
      google?: boolean;
      password?: boolean;
      email_verification_required?: boolean;
      turnstile_site_key?: string;
      development?: boolean;
      resume?: boolean;
    } | null;
    googleEnabled.value = options?.google === true;
    passwordEnabled.value = options?.password === true;
    emailVerificationRequired.value = options?.email_verification_required !== false;
    turnstileSiteKey.value = typeof options?.turnstile_site_key === 'string' ? options.turnstile_site_key : undefined;
    developmentEnabled.value = options?.development === true;
    const requiresWebLogin = Boolean(LOGIN_REDIRECT_PATH) && (googleEnabled.value || passwordEnabled.value) && !developmentEnabled.value;
    if ((googleEnabled.value || passwordEnabled.value) && options?.resume === true) {
      account.value = await session.connect();
      if (account.value) {
        sessionOrigin.value = 'server';
        selected.value = undefined;
        await fetchAccountProfile();
        authGateReady.value = true;
        return;
      }
    }
    if (requiresWebLogin && !inReplayModule.value) {
      redirectToLogin(loginFailed ? 'failed' : 'required');
      return;
    }
  } catch {
    if (LOGIN_REDIRECT_PATH && !inReplayModule.value) {
      redirectToLogin(loginFailed ? 'failed' : 'required');
      return;
    }
  }
  authGateReady.value = true;
  await connectLocalSeat(!shouldOpenAccount);
}

async function signIn() {
  if (connecting.value || blocked.value) return;
  authBusy.value = true;
  authError.value = undefined;
  authNotice.value = undefined;
  try {
    const data = await readJson('/api/auth/google/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ return_to: import.meta.env.BASE_URL }),
    }) as { url: string };
    window.location.assign(data.url);
  } catch {
    authError.value = 'googleLoginFailed';
    authBusy.value = false;
  }
}

async function linkGoogle() {
  if (connecting.value || blocked.value) return;
  authBusy.value = true;
  authError.value = undefined;
  authNotice.value = undefined;
  try {
    const data = await readJson('/api/auth/google/link/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ return_to: import.meta.env.BASE_URL }),
    }) as { url: string };
    window.location.assign(data.url);
  } catch {
    authError.value = 'accountLinkFailed';
    authBusy.value = false;
  }
}

async function signOut() {
  if (blocked.value) return;
  authBusy.value = true;
  authError.value = undefined;
  authNotice.value = undefined;
  try {
    await readJson('/api/auth/logout', { method: 'POST' });
    if (redirectToLogin('signed_out')) {
      session.disconnect();
      return;
    }
    await disconnect();
  } catch {
    authError.value = 'logoutFailed';
  } finally {
    authBusy.value = false;
  }
}

watch([() => state.value.error, blocked], ([error, isBlocked]) => {
  if (account.value && !isBlocked && (error === 'UNAUTHENTICATED' || error === 'SEAT_NOT_FOUND')) {
    if (redirectToLogin('expired')) {
      session.disconnect();
      return;
    }
    void disconnect();
    authError.value = 'signInAgain';
    jumpTo('system', 'account');
  }
});

let pollTimer: number | undefined;
let seenTimer: number | undefined;
let motionMq: MediaQueryList | undefined;
const onMotionChange = (e: MediaQueryListEvent) => { systemReducedMotion.value = e.matches; };
onMounted(() => {
  motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
  motionMq.addEventListener('change', onMotionChange);
  pollTimer = window.setInterval(() => {
    if (!document.hidden && !authBusy.value && !inReplayModule.value) void session.refresh();
  }, 1000);
  seenTimer = window.setInterval(persistLastSeen, 15000);
  // Fallback dismiss for loading veil / warp HUD reveal in case WebGL takes longer
  if (authGateReady.value) {
    loadingVeilTimer = window.setTimeout(() => { loadingVeilVisible.value = false; }, 1800);
  }
  if (warpHudHidden.value) {
    warpHudTimer = window.setTimeout(() => { warpHudHidden.value = false; }, 1400);
  }
  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', onPopState);
  window.addEventListener('beforeunload', persistLastSeen);
  void syncGameplayDictionary();
  reportDay2ReturnIfDue();
  void bootstrapSession();
});
onUnmounted(() => {
  unsubscribe();
  audio.dispose();
  motionMq?.removeEventListener('change', onMotionChange);
  window.clearInterval(pollTimer);
  window.clearInterval(seenTimer);
  window.clearTimeout(escHintTimer);
  window.clearTimeout(loadingVeilTimer);
  window.clearTimeout(warpHudTimer);
  window.clearTimeout(orderToastTimer);
  document.removeEventListener('keydown', onKey);
  window.removeEventListener('popstate', onPopState);
  window.removeEventListener('beforeunload', persistLastSeen);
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

  <!-- Wait for production web auth check before booting the 3D observatory -->
  <div v-else-if="!authGateReady" class="loading-veil" role="status" aria-live="polite">
    <div class="loading-veil-inner">
      <svg class="loading-veil-mark" viewBox="0 0 64 64" width="32" height="32" fill="none" aria-hidden="true">
        <line x1="12" y1="12" x2="52" y2="52" stroke="#EAF2FF" stroke-width="1.3"/>
        <line x1="52" y1="12" x2="12" y2="52" stroke="#EAF2FF" stroke-width="1.3"/>
        <circle cx="32" cy="32" r="2" fill="#EAF2FF"/>
        <circle cx="50" cy="27" r="2.6" fill="#6FE3FF"/>
      </svg>
      <p class="loading-veil-quote">{{ t(loadingQuoteKey) }}</p>
      <span class="loading-veil-source">{{ t('quoteSource') }}</span>
    </div>
  </div>

  <!-- Primary Strategy Game Interface (Art Direction v0.4) -->
  <div v-else class="game-shell" :class="{ 'is-stargaze': stargaze, 'has-pending-letters': pendingLightLetters.length > 0, 'is-warp-arriving': warpHudHidden }">
    <ObservatoryPanel
      v-model:mode="mapMode"
      v-model:diss-ring="dissRing"
      v-model:quality="quality"
      :catalog="visibleCatalog"
      :view="view"
      :selected="selected"
      :now-sim="nowSim"
      :stargaze="stargaze"
      :reduced-motion="reducedMotion"
      :warp-entry="warpEntry"
      :locale="locale"
      :t="t"
      @select="selectStar"
      @graphics-state="graphicsState = $event"
      @observatory-event="onObservatoryEvent"
    />

    <!-- Loading Quote Veil (§11.3) — fades out smoothly once 3D star map is ready -->
    <Transition name="veil-fade">
      <div v-if="loadingVeilVisible" class="loading-veil" role="status" aria-live="polite">
        <div class="loading-veil-inner">
          <svg class="loading-veil-mark" viewBox="0 0 64 64" width="32" height="32" fill="none" aria-hidden="true">
            <line x1="12" y1="12" x2="52" y2="52" stroke="#EAF2FF" stroke-width="1.3"/>
            <line x1="52" y1="12" x2="12" y2="52" stroke="#EAF2FF" stroke-width="1.3"/>
            <circle cx="32" cy="32" r="2" fill="#EAF2FF"/>
            <circle cx="50" cy="27" r="2.6" fill="#6FE3FF"/>
          </svg>
          <p class="loading-veil-quote">{{ t(loadingQuoteKey) }}</p>
          <span class="loading-veil-source">{{ t('quoteSource') }}</span>
        </div>
      </div>
    </Transition>

    <!-- Pure Sky Ghost Exit Control & Auto-Fading Hint -->
    <template v-if="stargaze">
      <button id="toggle-stargaze" type="button" class="pure-sky-ghost"
        :aria-label="t('exitStargaze')" :title="t('exitStargaze')" @click="stargaze = false">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
          <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
          <line x1="1" y1="1" x2="23" y2="23"/>
        </svg>
      </button>
      <div v-if="escHintVisible" class="pure-sky-esc-toast" role="status">{{ t('escExitPureSky') }}</div>
    </template>

    <!-- Top Avionics Telemetry Bar (Borderless, Gradient Fade, 3 Groups) -->
    <header v-if="!stargaze" class="hud-topbar">
      <div class="topbar-brand">
        <svg class="brand-emblem" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <line x1="32" y1="6" x2="32" y2="58" stroke="#9AA9BA" stroke-opacity="0.26" stroke-width="1.2"/>
          <line x1="6" y1="32" x2="58" y2="32" stroke="#9AA9BA" stroke-opacity="0.26" stroke-width="1.2" stroke-dasharray="2.5 4"/>
          <path d="M32 32 L10 10 L54 10 Z" fill="#EAF2FF" fill-opacity="0.09"/>
          <path d="M32 32 L10 54 L54 54 Z" fill="#EAF2FF" fill-opacity="0.05"/>
          <ellipse cx="32" cy="10" rx="22" ry="3.2" stroke="#EAF2FF" stroke-opacity="0.4" stroke-width="1.2"/>
          <ellipse cx="32" cy="54" rx="22" ry="3.2" stroke="#EAF2FF" stroke-opacity="0.2" stroke-width="1.2" stroke-dasharray="2.5 3.5"/>
          <line x1="10" y1="10" x2="54" y2="54" stroke="#EAF2FF" stroke-width="1.6"/>
          <line x1="54" y1="10" x2="10" y2="54" stroke="#EAF2FF" stroke-width="1.6"/>
          <circle cx="32" cy="32" r="2.4" fill="#EAF2FF"/>
          <circle cx="52" cy="27" r="3" fill="#6FE3FF"/>
        </svg>
        <div class="brand-copy">
          <h1>{{ t('title') }}</h1>
          <div class="clock-inline" :title="t('scale')">
            <span class="clock-prefix">{{ t('time') }}</span>
            <strong id="clock">T+ {{ simYearText }}</strong>
            <span class="clock-unit">{{ t('simYearUnit') }}</span>
            <span id="source-label" class="source-dot" :data-online="isRemoteOnline"
              :title="t(isRemoteOnline ? 'onlineSeat' : 'accountTabSignIn')"
              :aria-label="t(isRemoteOnline ? 'onlineSeat' : 'accountTabSignIn')"></span>
          </div>
        </div>
      </div>

      <!-- Center Borderless 3-Cell Avionics Telemetry Strip + SDI/HEAT Dual Bars + Hover Popovers -->
      <div class="topbar-telemetry" role="toolbar" :aria-label="t('nextObjective')">
        <div class="tel-cell-wrap">
          <button type="button" class="tel-cell" :aria-pressed="activeMenu === 'network' && networkTab === 'expedition'"
            @click="jumpTo('network', 'expedition')">
            <span class="tel-k">{{ t('nodesShort') }}</span>
            <span class="tel-v">
              <strong>{{ telemetry?.controlled_node_count ?? 0 }}</strong>
              <span class="tel-unit">/ {{ Math.max(visibleCatalog.length, telemetry?.known_reachable_node_count ?? 0) }}</span>
              <span v-if="(telemetry?.expeditions_in_flight_count ?? 0) > 0" class="tel-tag">{{ telemetry?.expeditions_in_flight_count }}↗</span>
            </span>
          </button>
          <div class="tel-popover" role="tooltip">
            <div class="tel-pop-title">{{ t('tipNodesTitle') }}</div>
            <p class="tel-pop-desc">{{ t('tipNodesDesc') }}</p>
            <div v-if="telemetry" class="tel-pop-meta">
              <span>{{ t('confirmed') }}: {{ telemetry.controlled_node_count }}</span>
              <span>{{ t('flights') }}: {{ telemetry.expeditions_in_flight_count }}</span>
            </div>
          </div>
        </div>

        <div class="tel-cell-wrap">
          <button type="button" class="tel-cell" :aria-pressed="activeMenu === 'works' && worksTab === 'capabilities'"
            @click="jumpTo('works', 'capabilities')">
            <span class="tel-k">{{ t('pointsShort') }}</span>
            <span class="tel-v">
              <strong>{{ telemetry ? telemetry.evo_points_avail.toFixed(2) : '—' }}</strong>
            </span>
          </button>
          <div class="tel-popover" role="tooltip">
            <div class="tel-pop-title">{{ t('tipPointsTitle') }}</div>
            <p class="tel-pop-desc">{{ t('tipPointsDesc') }}</p>
            <div v-if="telemetry" class="tel-pop-meta">
              <span>K {{ telemetry.k_value?.toFixed(4) ?? '—' }}</span>
              <span>{{ telemetry.v_e_rate_per_real_h.toFixed(2) }} {{ t('pointRate') }}</span>
            </div>
          </div>
        </div>

        <div class="tel-cell-wrap">
          <button type="button" class="tel-cell tel-dual" :class="{ 'is-alert': sdiAlert, 'is-warn': sdiWarn }"
            :aria-pressed="activeMenu === 'defense' && defenseTab === 'stability'"
            @click="jumpTo('defense', 'stability')">
            <div class="dual-row">
              <span class="tel-k">SDI</span>
              <div class="mini-track" aria-hidden="true">
                <span class="mini-fill" :class="{ 'is-warn': sdiWarn, 'is-alert': sdiAlert }" :style="{ width: `${sdiPct}%` }"></span>
                <span class="mini-tick" style="left: 38%"></span>
              </div>
              <strong class="dual-num">{{ telemetry ? `${telemetry.sdi_total.toFixed(0)}%` : '—' }}</strong>
            </div>
          </button>
          <div class="tel-popover" role="tooltip">
            <div class="tel-pop-title">{{ t('tipSdiTitle') }}</div>
            <p class="tel-pop-desc">{{ t('tipSdiDesc') }}</p>
            <div v-if="telemetry" class="tel-pop-meta">
              <span>SDI {{ telemetry.sdi_total.toFixed(1) }}%</span>
              <span>{{ t('worlds') }} {{ telemetry.n_worlds }} / 4</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Right View Controls: Compact Mobile SDI Dot + View Segmented Switch + Audio Toggle + Unified Pure-Sky Eye Icon -->
      <div class="topbar-controls">
        <button type="button" class="mobile-sdi-dot" :class="{ 'is-alert': sdiAlert, 'is-warn': sdiWarn }"
          :aria-label="`SDI ${telemetry ? telemetry.sdi_total.toFixed(0) : 0}%`"
          @click="jumpTo('defense', 'stability')"></button>

        <button id="topbar-account-btn" type="button" class="account-topbar-btn"
          :class="{ 'is-online': account }"
          :aria-pressed="activeMenu === 'system' && systemTab === 'account'"
          :title="account ? t('onlineSeat') : t('accountTabSignIn')"
          @click="jumpTo('system', 'account')">
          <span class="account-topbar-dot" aria-hidden="true"></span>
          <span class="account-topbar-text">{{ accountLabel }}</span>
        </button>

        <UiSegmented v-model="mapMode" :options="viewModeOptions" aria-label="View mode" size="sm" />

        <button id="toggle-audio" type="button" class="icon-btn audio-trigger"
          :aria-pressed="audioEnabled" :aria-label="t(audioEnabled ? 'audioOn' : 'audioOff')" :title="t(audioEnabled ? 'audioOn' : 'audioOff')"
          @click="toggleAudio">
          <svg v-if="audioEnabled" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
          </svg>
          <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
            <line x1="23" y1="9" x2="17" y2="15"/>
            <line x1="17" y1="9" x2="23" y2="15"/>
          </svg>
        </button>

        <button id="toggle-stargaze" type="button" class="icon-btn pure-sky-trigger"
          :aria-pressed="stargaze" :aria-label="t('stargazeMode')" :title="t('stargazeMode')"
          @click="stargaze = true; audio.playClick()">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12Z"/>
            <circle cx="12" cy="12" r="3"/>
          </svg>
        </button>
      </div>
    </header>

    <!-- Floating Priority Alerts & Command Feedback Strip -->
    <div v-if="!stargaze && (b1Warning || state.pending || requestError || orderToast || activeOnboardingStep || offlineBriefing)" class="hud-alerts">
      <div v-if="b1Warning" class="alert-pill danger">
        <span>⚠ {{ t('b1Warning') }} · <strong>{{ b1Countdown }}</strong></span>
        <button type="button" class="btn-xs" @click="jumpTo('defense', 'hazards')">{{ t('tabHazards') }}</button>
      </div>
      <div v-show="state.pending || requestError" class="alert-pill warn">
        <p id="command-feedback" role="status">{{ state.pending ? t('pendingOrder') : requestError }}</p>
        <button id="retry-command" type="button" class="btn-xs" :hidden="!state.pending" :disabled="state.busy" @click="send()">{{ t('retryCommand') }}</button>
      </div>
      <Transition name="panel-pop">
        <div v-if="orderToast && !requestError && !state.pending" class="alert-pill toast-pill" role="status">
          <span class="toast-dot" aria-hidden="true"></span>
          <span>{{ orderToast }}</span>
        </div>
      </Transition>
      <Transition name="panel-pop">
        <div v-if="offlineBriefing" id="offline-briefing-card" class="briefing-card" role="status">
          <div class="briefing-head">
            <strong>{{ t('offlineBriefingHeading') }}</strong>
            <span class="briefing-elapsed">{{ t('offlineBriefingElapsed') }} {{ offlineBriefing.deltaYr.toFixed(1) }} yr</span>
            <button type="button" class="btn-xs" @click="dismissOfflineBriefing">{{ t('offlineBriefingDismiss') }}</button>
          </div>
          <ul v-if="offlineBriefingHasHighlights" class="briefing-metrics">
            <li v-if="offlineBriefing.newStars.length">{{ t('offlineBriefingNewStars') }}: <strong>{{ offlineBriefing.newStars.join(', ') }}</strong></li>
            <li v-if="offlineBriefing.obsDelta > 0">{{ t('offlineBriefingObs') }}: <strong>+{{ offlineBriefing.obsDelta }}</strong></li>
            <li v-if="offlineBriefing.worldsDelta > 0">{{ t('offlineBriefingWorlds') }}: <strong>+{{ offlineBriefing.worldsDelta }}</strong></li>
            <li v-if="offlineBriefing.newNodes.length">{{ t('offlineBriefingNodes') }}: <strong>{{ offlineBriefing.newNodes.join(', ') }}</strong></li>
            <li v-if="offlineBriefing.surveysDelta > 0">{{ t('offlineBriefingSurveys') }}: <strong>+{{ offlineBriefing.surveysDelta }}</strong></li>
            <li v-if="offlineBriefing.deflectedDelta > 0">{{ t('offlineBriefingDeflected') }}: <strong>+{{ offlineBriefing.deflectedDelta }}</strong></li>
            <li v-if="offlineBriefing.damagedDelta > 0">{{ t('offlineBriefingDamaged') }}: <strong>+{{ offlineBriefing.damagedDelta }}</strong></li>
            <li v-if="offlineBriefing.newPeersCount > 0">{{ t('offlineBriefingPeers') }}: <strong>+{{ offlineBriefing.newPeersCount }}</strong></li>
          </ul>
          <p v-else class="briefing-quiet">{{ t('offlineBriefingQuiet') }}</p>
        </div>
      </Transition>
      <Transition name="panel-pop">
        <div v-if="activeOnboardingStep && !offlineBriefing" id="onboarding-quest-strip" class="onboarding-strip" role="region" :aria-label="t('onboardingHeading')">
          <div class="onboarding-meta">
            <span class="onboarding-badge">{{ t('onboardingHeading') }} · {{ onboardingDoneCount }} / {{ onboardingSteps.length }}</span>
            <strong>{{ activeOnboardingStep.title }}</strong>
            <span class="onboarding-desc">{{ activeOnboardingStep.desc }}</span>
          </div>
          <div class="onboarding-actions">
            <button type="button" class="btn-xs" @click="activeOnboardingStep.action()">{{ activeOnboardingStep.cta }}</button>
            <button type="button" class="icon-close" :aria-label="t('onboardingDismiss')" :title="t('onboardingDismiss')" @click="dismissOnboarding">×</button>
          </div>
        </div>
      </Transition>
    </div>

    <!-- Mobile Backdrop Scrim (dims map 40% without blur when a sheet is open) -->
    <div v-if="!stargaze && (activeMenu !== null || selected)" class="mobile-scrim"
      @click="activeMenu = null; selected = undefined"></div>

    <!-- Left Pure-Icon Command Rail (Desktop) / Bottom 5-Icon Tab Bar (Mobile) + Single-Layer Domain Drawer -->
    <div v-if="!stargaze" class="hud-dock">
      <nav class="command-rail" aria-label="Command domains">
        <button id="nav-network" type="button" class="rail-btn" :aria-pressed="activeMenu === 'network'"
          :aria-label="t('navNetwork')" :data-tooltip="`${t('navNetwork')} · 1`" @click="toggleMenu('network')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="2.3"/><circle cx="18" cy="6" r="2.3"/><circle cx="18" cy="18" r="1.8"/><path d="M8 16 16 8M8.5 18h7"/></svg>
          <span v-if="networkBadge" class="rail-badge">{{ networkBadge }}</span>
        </button>

        <button id="nav-observatory" type="button" class="rail-btn" :aria-pressed="activeMenu === 'observatory'"
          :aria-label="t('navObservatory')" :data-tooltip="`${t('navObservatory')} · 2`" @click="toggleMenu('observatory')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2"/></svg>
          <span v-if="wavefrontCount > 0" class="rail-badge">{{ wavefrontCount }}</span>
        </button>

        <button id="nav-works" type="button" class="rail-btn" :aria-pressed="activeMenu === 'works'"
          :aria-label="t('navWorks')" :data-tooltip="`${t('navWorks')} · 3`" @click="toggleMenu('works')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="12 3 19.5 7.5 19.5 16.5 12 21 4.5 16.5 4.5 7.5"/><path d="M12 12 19.5 7.5M12 12v9M12 12 4.5 7.5"/></svg>
          <span v-if="worksBadge > 0" class="rail-badge">{{ worksBadge }}</span>
        </button>

        <button id="nav-defense" type="button" class="rail-btn" :class="{ 'has-alert': defenseAlert }" :aria-pressed="activeMenu === 'defense'"
          :aria-label="t('navDefense')" :data-tooltip="`${t('navDefense')} · 4`" @click="toggleMenu('defense')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 19 6v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3Z"/><path d="M12 8.5v4.5M12 16h.01"/></svg>
          <span v-if="defenseAlert" class="rail-badge alert">!</span>
        </button>

        <button id="nav-system" type="button" class="rail-btn rail-bottom" :aria-pressed="activeMenu === 'system'"
          :aria-label="t('navSystem')" :data-tooltip="`${t('navSystem')} · 5`" @click="toggleMenu('system')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M14 5v4M4 12h4M12 12h8M8 10v4M4 17h12M20 17h0M16 15v4"/></svg>
          <span v-if="authError" class="rail-badge alert">!</span>
        </button>
      </nav>

      <!-- Level-2 Single-Layer Domain Drawer (280 ms smooth transition) -->
      <Transition name="drawer-slide">
      <section v-if="activeMenu !== null" class="hud-drawer" :class="{ 'is-expanded': drawerExpanded }" :aria-label="t(menuTitleKeys[activeMenu])">
        <button type="button" class="sheet-handle" :aria-label="t(menuTitleKeys[activeMenu])" @click="drawerExpanded = !drawerExpanded">
          <span></span>
        </button>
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
          </div>
          <div class="drawer-body">
            <SeatPanel v-if="networkTab === 'expedition'"
              v-model:payload-input="payloadInput"
              panel-mode="expedition"
              :locale="locale"
              :invalid-payload="invalidPayload"
              :catalog="visibleCatalog"
              :undiscovered-count="undiscoveredCount"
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
              @wager="(exp_id, choice) => { reportFunnelEvent('blackout_wager'); return send({ type: 'commit_blackout_wager', exp_id, choice }); }"
              @share-light-letter="openLightLetterShare"
              @go-observatory="jumpTo('works', 'queue')"
              @go-survey="jumpTo('network', 'survey')"
            />
            <div v-else class="hud-section">
              <div class="catalog-pills">
                <button v-for="entry in visibleCatalog" :key="entry.catalog_id" type="button" class="chip-btn"
                  :aria-pressed="surveyNode === entry.catalog_id" @click="surveyNode = entry.catalog_id">
                  {{ entry.label }}
                </button>
              </div>
              <SurveyPanel v-if="view?.['self.exploration']"
                :locale="locale"
                :exploration="view['self.exploration']"
                :node-id="surveyNode"
                :star="visibleCatalog.find((entry) => entry.catalog_id === surveyNode)"
                :writable="writable"
                :t="t"
                @analyze="(node_id, site) => send({ type: 'analyze_survey', node_id, site, survey_revision: view?.['self.exploration']?.revision })"
              />
              <div v-else class="subblock">
                <div class="subblock-title">{{ t('surveyJournal') }} · {{ surveyNode }}</div>
                <p class="meta-line">{{ t('surveyWaiting') }}</p>
              </div>
            </div>
          </div>
        </template>

        <!-- Domain 2: Deep-Space Survey & Cosmic Milestones -->
        <template v-else-if="activeMenu === 'observatory'">
          <div class="drawer-subtabs" role="tablist">
            <button type="button" role="tab" :aria-selected="observatoryTab === 'sky'" @click="observatoryTab = 'sky'">{{ t('tabSky') }}</button>
            <button type="button" role="tab" :aria-selected="observatoryTab === 'spacetime'" @click="observatoryTab = 'spacetime'">{{ t('tabSpacetime') }}</button>
            <button type="button" role="tab" :aria-selected="observatoryTab === 'progress'" @click="observatoryTab = 'progress'">{{ t('tabProgress') }}</button>
          </div>
          <div class="drawer-body">
            <DysonPanel v-if="observatoryTab === 'sky' && view" mode="observe" :locale="locale" :key="constructionKey" :catalog="visibleCatalog" :view="view" :writable="writable" :send="send" :t="t"/>
            <SpacetimeDiagramPanel
              v-else-if="observatoryTab === 'spacetime'"
              :view="view"
              :catalog="visibleCatalog"
              :now-sim="nowSim"
              :selected-star-id="selected"
              :reduced-motion="reducedMotion"
              :locale="locale"
              :t="t"
              @select-star="selectStar"
            />
            <div v-else class="hud-section">
              <div class="subblock journey-card">
                <span class="subblock-title">{{ t('nextObjective') }}</span>
                <p id="journey-status" class="status-line" role="status">{{ t(journeyKey) }}</p>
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

        <!-- Domain 3: Civilization Works & Capabilities -->
        <template v-else-if="activeMenu === 'works'">
          <div class="drawer-subtabs" role="tablist">
            <button type="button" role="tab" :aria-selected="worksTab === 'queue'" @click="worksTab = 'queue'">{{ t('tabQueue') }}</button>
            <button type="button" role="tab" :aria-selected="worksTab === 'capabilities'" @click="worksTab = 'capabilities'">{{ t('tabCapabilities') }}</button>
            <button v-if="view?.['self.dyson']" type="button" role="tab" :aria-selected="worksTab === 'swarm'" @click="worksTab = 'swarm'">{{ t('swBuild') }}</button>
          </div>
          <div class="drawer-body">
            <DysonPanel v-if="worksTab === 'swarm' && view?.['self.dyson']" mode="build" :locale="locale" :key="constructionKey" :catalog="visibleCatalog" :view="view" :writable="writable" :send="send" :t="t"/>
            <ConstructionPanel v-else-if="worksTab !== 'swarm'"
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

        <!-- Domain 4: Cosmic Hazard Defense & Stability -->
        <template v-else-if="activeMenu === 'defense'">
          <div class="drawer-subtabs" role="tablist">
            <button type="button" role="tab" :aria-selected="defenseTab === 'hazards'" @click="defenseTab = 'hazards'">{{ t('tabHazards') }}</button>
            <button type="button" role="tab" :aria-selected="defenseTab === 'stability'" @click="defenseTab = 'stability'">{{ t('tabStability') }}</button>
          </div>
          <div class="drawer-body">
            <HazardPanel
              :sub-tab="defenseTab"
              :locale="locale"
              :view="view"
              :previous-extinction="state.previousExtinction"
              :writable="writable"
              :t="t"
              @deflect="send({ type: 'deflect_impact', event_id: $event })"
              @policy="send({ type: 'set_defense_policy', ...$event })"
            />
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
                <UiField :label="t('quality')" for-id="quality" :hint="t(graphicsState.status)">
                  <UiSelect id="quality" v-model="quality" :label="t('quality')" :options="qualityOptions" />
                </UiField>
              </div>

              <div class="subblock stack-form">
                <UiField :label="t('language')" for-id="language">
                  <UiSelect id="language" v-model="locale" :label="t('language')" :options="languageOptions" />
                </UiField>
              </div>

              <div class="subblock stack-form">
                <button id="system-toggle-audio" type="button" role="switch" class="layer-switch"
                  :aria-checked="audioEnabled" @click="toggleAudio">
                  <span>{{ t('audioLabel') }}</span>
                  <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
                </button>
                <p class="meta-line">{{ t(audioEnabled ? 'audioOn' : 'audioOff') }}</p>
              </div>

              <div class="subblock stack-form">
                <span class="subblock-title">{{ t('reducedMotion') }}</span>
                <div class="avionics-radio-list" role="radiogroup" :aria-label="t('reducedMotion')">
                  <button id="motion-auto" type="button" role="radio" class="avionics-radio-row" :aria-checked="motionPref === 'auto'" @click="motionPref = 'auto'; audio.playClick()">
                    <span>{{ t('reducedMotionAuto') }}</span>
                    <span v-if="motionPref === 'auto'" class="radio-row-active">●</span>
                  </button>
                  <button id="motion-reduce" type="button" role="radio" class="avionics-radio-row" :aria-checked="motionPref === 'reduce'" @click="motionPref = 'reduce'; audio.playClick()">
                    <span>{{ t('reducedMotionOn') }}</span>
                    <span v-if="motionPref === 'reduce'" class="radio-row-active">●</span>
                  </button>
                  <button id="motion-full" type="button" role="radio" class="avionics-radio-row" :aria-checked="motionPref === 'full'" @click="motionPref = 'full'; audio.playClick()">
                    <span>{{ t('reducedMotionOff') }}</span>
                    <span v-if="motionPref === 'full'" class="radio-row-active">●</span>
                  </button>
                </div>
              </div>
            </div>

            <AccountPanel
              v-else-if="systemTab === 'account'"
              :account="account"
              :profile="accountProfile"
              :is-remote-online="isRemoteOnline"
              :is-local-seat="isLocalSeat"
              :has-local-save="hasLocalSave"
              :connecting="connecting"
              :blocked="blocked"
              :google-enabled="googleEnabled"
              :password-enabled="passwordEnabled"
              :email-verification-required="emailVerificationRequired"
              :turnstile-site-key="turnstileSiteKey"
              :development-enabled="developmentEnabled"
              :locale="locale"
              :auth-error="authError"
              :auth-notice="authNotice"
              :request-error="requestError"
              :t="t"
              @authenticated="onAuthenticated"
              @profile-updated="profile => { accountProfile = profile; }"
              @local-imported="onLocalSeatImported"
              @reset-local="onResetLocalSeat"
              @sign-in-google="signIn"
              @link-google="linkGoogle"
              @sign-out="signOut"
              @all-sessions-revoked="onAllSessionsRevoked"
              @account-deleted="onAccountDeleted"
              @connect-dev="connectDev"
              @disconnect-dev="disconnect"
            />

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
      </Transition>
    </div>

    <!-- Bottom-Left Pending Light-Letters Capsule & Darkroom Photo-Paper Drawer -->
    <div v-if="!stargaze && pendingLightLetters.length > 0" class="light-letters-anchor">
      <Transition name="panel-pop">
        <aside v-if="lightLettersOpen" class="light-letters-drawer" role="dialog" :aria-label="t('pendingLightLetters')">
          <div class="ll-header">
            <div>
              <span class="eyebrow">DARKROOM · {{ pendingLightLetters.length }}</span>
              <h3>{{ t('pendingLightLetters') }}</h3>
            </div>
            <button type="button" class="icon-close" :aria-label="t('close')" @click="lightLettersOpen = false">×</button>
          </div>
          <ul class="ll-list">
            <li v-for="item in pendingLightLetters" :key="item.id" class="ll-item" :data-kind="item.kind">
              <div class="ll-item-head">
                <strong>{{ item.title }}</strong>
                <span class="ll-time">T+ {{ item.simYear }}</span>
              </div>
              <p>{{ item.detail }}</p>
            </li>
          </ul>
          <div class="ll-footer">
            <button id="develop-light-letters" type="button" class="primary" @click="developAllLightLetters">
              {{ t('developAll') }}
            </button>
          </div>
        </aside>
      </Transition>

      <button id="pending-light-letters-btn" type="button" class="ll-capsule" :aria-expanded="lightLettersOpen"
        @click="lightLettersOpen = !lightLettersOpen; audio.playClick()">
        <span class="ll-dot" aria-hidden="true"></span>
        <span>{{ t('pendingLightLetters') }}（{{ pendingLightLetters.length }}）</span>
      </button>
    </div>

    <!-- Bottom-Center Light-Cone Causality Arc / 5-Slot Build Queue Axis (§9.2) -->
    <div v-if="!stargaze && connected" class="causality-dock">
      <div v-if="activeCausality" class="causality-arc" role="button" tabindex="0"
        @click="jumpTo('observatory', 'spacetime')" @keydown.enter="jumpTo('observatory', 'spacetime')">
        <svg class="arc-svg" viewBox="0 0 460 18" preserveAspectRatio="none" aria-hidden="true">
          <path d="M 16 14 Q 230 2 444 14" fill="none" stroke="var(--rule)" stroke-width="1.1"/>
          <path d="M 16 14 Q 230 2 444 14" fill="none" stroke="var(--self)" stroke-width="1.3"
            pathLength="100" :stroke-dasharray="`${(activeCausality.progress * 100).toFixed(1)} 100`"/>
        </svg>
        <div class="arc-milestones">
          <div v-for="m in activeCausality.milestones" :key="m.key" class="arc-point" :class="`is-${m.state}`">
            <span class="arc-dot"></span>
            <span class="arc-time">{{ m.time }}</span>
            <span class="arc-name">{{ t(m.key) }}</span>
          </div>
        </div>
      </div>

      <button v-else type="button" class="queue-axis" @click="jumpTo('works', 'queue')">
        <span class="axis-label">{{ t('buildQueueAxisTitle') }}</span>
        <span class="axis-active">{{ activeWorkShort }}</span>
        <span class="axis-slots" aria-hidden="true">
          <span v-for="(slot, idx) in queueAxisSlots" :key="idx" class="axis-slot" :class="{ 'is-filled': !!slot }"></span>
        </span>
        <span class="axis-count">{{ telemetry?.build_queue.length ?? 0 }} / 5</span>
      </button>
    </div>

    <!-- Right Context-Sensitive Star Inspector Card (280 ms smooth transition) -->
    <Transition name="inspector-slide">
    <SeatPanel
      v-if="selected && !stargaze"
      v-model:payload-input="payloadInput"
      panel-mode="inspector"
      :locale="locale"
      :invalid-payload="invalidPayload"
      :catalog="visibleCatalog"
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
      @analyze="(node_id, site) => send({ type: 'analyze_survey', node_id, site, survey_revision: view?.['self.exploration']?.revision })"
      @wager="(exp_id, choice) => { reportFunnelEvent('blackout_wager'); return send({ type: 'commit_blackout_wager', exp_id, choice }); }"
      @share-light-letter="openLightLetterShare"
    />
    </Transition>
    <!-- Shareable Causal Light-Letter Postmark Modal -->
    <LightLetterShareModal
      :open="!!sharedLightLetter && !stargaze"
      :card="sharedLightLetter"
      :locale="locale"
      :t="t"
      @close="sharedLightLetter = null"
    />
    <!-- 5-Minute Zero-Signup Predecessor Light-Curve Prediction Workbench -->
    <FirstObservationModal
      :open="firstObsOpen && !stargaze"
      :scenario="firstObsScenario"
      :evaluation="firstObsEvaluation"
      :is-signed-in="account"
      :locale="locale"
      :t="t"
      @close="onCloseFirstObs"
      @submit="onSubmitFirstObs"
      @open-register="onFirstObsOpenRegister"
    />
  </div>
</template>
