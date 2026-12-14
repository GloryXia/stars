<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { QUALITY_TIERS, type QualityPreference, type QualityTier } from '@stars/client-core';
import {
  KAPPA_T, SIM_SECONDS_PER_YEAR, publicCatalogSchema, parseRecordedTimeline,
  type PublicCatalog, type SeatTimeline,
} from '@stars/contracts';
import { detectLocale, saveLocale, translate, type Locale, type TranslationKey } from '@stars/i18n';
import type { MapMode } from '../presentation.js';
import { readJson } from '../transport.js';
import ObservatoryPanel from '../ObservatoryPanel.vue';
import SeatPanel from '../SeatPanel.vue';
import {
  UiField,
  UiSegmented,
  UiSelect,
  UiSlider,
  UiSwitch,
  hasOpenUiOverlay,
  isInteractiveUiTarget,
  type UiSegmentOption,
  type UiSelectOption,
} from '../ui/index.js';

const props = withDefaults(defineProps<{
  standalone?: boolean;
  initialLocale?: Locale;
}>(), {
  standalone: false,
});

const emit = defineEmits<{
  exit: [];
  localeChange: [locale: Locale];
}>();

const qualityLabels: Record<QualityTier, TranslationKey> = {
  minimal: 'qualityMinimal',
  low: 'qualityLow',
  basic: 'qualityBasic',
  standard: 'qualityStandard',
  enhanced: 'qualityEnhanced',
  ultra: 'qualityUltra',
};

const locale = ref<Locale>(props.initialLocale ?? detectLocale());
const t = (key: TranslationKey) => translate(locale.value, key);
watch(locale, value => {
  document.documentElement.lang = value;
  saveLocale(value);
  emit('localeChange', value);
}, { immediate: true });

const mapMode = ref<MapMode>('bubble');
const dissRing = ref(true);
const quality = ref<QualityPreference>('auto');
const graphicsState = ref<{ graphics: boolean; tier: QualityTier; status: TranslationKey }>({
  graphics: false,
  tier: 'standard',
  status: 'graphicsLoading',
});
const stargaze = ref(false);
const drawerOpen = ref(typeof window !== 'undefined' ? window.innerWidth > 760 : true);
const drawerTab = ref<'archive' | 'display'>('archive');

const scenario = ref<'success' | 'no-ack' | 'custom'>('success');
const customName = ref('');

const scenarioOptions = computed<UiSelectOption<'success' | 'no-ack' | 'custom'>[]>(() => [
  { value: 'success', label: `M1 · ${t('success')}` },
  { value: 'no-ack', label: `M1 · ${t('noAck')}` },
  ...(customName.value ? [{ value: 'custom' as const, label: customName.value }] : []),
]);
const qualityOptions = computed<UiSelectOption<QualityPreference>[]>(() => [
  { value: 'auto', label: t('qualityAuto') },
  ...QUALITY_TIERS.map(tierOpt => ({ value: tierOpt, label: t(qualityLabels[tierOpt]) })),
]);
const languageOptions: readonly UiSelectOption<Locale>[] = [
  { value: 'zh-CN', label: '中文', meta: 'ZH' },
  { value: 'en', label: 'English', meta: 'EN' },
];
const speedOptions: readonly UiSelectOption<number>[] = [
  { value: 1, label: '1×' },
  { value: 60, label: '60×' },
  { value: 240, label: '240×' },
];
const viewModeOptions = computed<UiSegmentOption<MapMode>[]>(() => [
  { value: 'bubble', label: t('bubble'), id: 'bubble' },
  { value: 'system', label: t('systemView'), id: 'system-view' },
  { value: 'celestial', label: t('celestial'), id: 'celestial' },
]);
const replay = shallowRef<{ timeline: SeatTimeline; catalog: PublicCatalog }>();
const replayStarted = ref(false);
const playing = ref(false);
const cursor = ref(0);
const speed = ref(240);
const replayStatus = ref<TranslationKey>('loading');
const importError = ref(false);
const selected = ref<string>();
const dummyPayload = ref('');
let replayLoad = 0;

const emptyCatalog: PublicCatalog = [];
const catalog = computed(() => replay.value?.catalog ?? emptyCatalog);
const replayEnd = computed(() => Math.max(2760, (replay.value?.timeline.frames.at(-1)?.t_sim_s ?? 0) / KAPPA_T));

const view = computed(() => {
  const timeline = replay.value?.timeline;
  if (!timeline) return undefined;
  if (!replayStarted.value && cursor.value === 0) return timeline.initial_snapshot;
  const time = cursor.value * KAPPA_T;
  for (let index = timeline.frames.length - 1; index >= 0; index--) {
    const frame = timeline.frames[index]!;
    if (frame.t_sim_s <= time) return frame.snapshot;
  }
  return timeline.initial_snapshot;
});

const nowSim = computed(() => cursor.value * KAPPA_T);
const simYearText = computed(() => (nowSim.value / SIM_SECONDS_PER_YEAR).toFixed(2));
const telemetry = computed(() => view.value?.['self.telemetry']);

const keyframes = [
  { seconds: 0, key: 'keyframeStart' as const },
  { seconds: 2400, key: 'keyframeArrival' as const },
  { seconds: 2640, key: 'keyframeReceipt' as const },
  { seconds: 2760, key: 'keyframeTimeout' as const },
];

async function loadPreset(preset: 'success' | 'no-ack') {
  const load = ++replayLoad;
  replayStatus.value = 'loading';
  importError.value = false;
  replay.value = undefined;
  resetPlayback();
  try {
    const base = import.meta.env.BASE_URL;
    const [rawTimeline, rawCatalog] = await Promise.all([
      readJson(`${base}fixtures/${preset}.json`),
      readJson(`${base}fixtures/catalog.json`),
    ]);
    if (load !== replayLoad) return;
    const timeline = parseRecordedTimeline(rawTimeline);
    if (timeline.frames.some((frame, index) => index > 0 && frame.t_sim_s < timeline.frames[index - 1]!.t_sim_s)) {
      throw new Error('Unsorted timeline');
    }
    replay.value = { timeline, catalog: publicCatalogSchema.parse(rawCatalog) };
    replayStatus.value = 'ready';
  } catch {
    if (load === replayLoad) replayStatus.value = 'missing';
  }
}

watch(scenario, value => {
  if (value === 'success' || value === 'no-ack') {
    customName.value = '';
    void loadPreset(value);
  }
});

async function onImportFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  importError.value = false;
  try {
    const text = await file.text();
    const parsed = parseRecordedTimeline(JSON.parse(text));
    if (parsed.frames.some((frame, index) => index > 0 && frame.t_sim_s < parsed.frames[index - 1]!.t_sim_s)) {
      throw new Error('Unsorted timeline');
    }
    const rawCatalog = replay.value?.catalog.length ? replay.value.catalog : publicCatalogSchema.parse(await readJson(`${import.meta.env.BASE_URL}fixtures/catalog.json`));
    ++replayLoad;
    resetPlayback();
    customName.value = file.name;
    scenario.value = 'custom';
    replay.value = { timeline: parsed, catalog: rawCatalog };
    replayStatus.value = 'ready';
  } catch {
    importError.value = true;
  } finally {
    input.value = '';
  }
}

let playbackTick = 0;
function resetPlayback() {
  replayStarted.value = false;
  playing.value = false;
  cursor.value = 0;
}
function togglePlay() {
  if (!replay.value) return;
  if (!replayStarted.value) replayStarted.value = true;
  if (cursor.value >= replayEnd.value && !playing.value) cursor.value = 0;
  playbackTick = performance.now();
  playing.value = !playing.value;
}
function jumpToSeconds(sec: number) {
  if (!replay.value) return;
  playing.value = false;
  replayStarted.value = sec > 0;
  cursor.value = Math.min(replayEnd.value, Math.max(0, sec));
}
function seek(value: number) {
  playing.value = false;
  replayStarted.value = true;
  cursor.value = value;
}
function tickPlayback() {
  const now = performance.now();
  const elapsed = (now - playbackTick) / 1000;
  playbackTick = now;
  if (!playing.value || document.hidden) return;
  cursor.value = Math.min(replayEnd.value, cursor.value + elapsed * speed.value);
  if (cursor.value >= replayEnd.value) playing.value = false;
}
function onVisibility() { playbackTick = performance.now(); }

function selectStar(id: string | undefined) {
  selected.value = id;
  if (id && window.innerWidth <= 960) drawerOpen.value = false;
}

function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented) return;
  if (event.key === 'Escape') {
    if (hasOpenUiOverlay()) return;
    if (selected.value) { selected.value = undefined; return; }
    if (drawerOpen.value) { drawerOpen.value = false; return; }
    if (stargaze.value) { stargaze.value = false; return; }
    return;
  }
  if (isInteractiveUiTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  if (event.code === 'Space') {
    event.preventDefault();
    togglePlay();
  }
}

let playbackTimer: number | undefined;
onMounted(() => {
  onVisibility();
  playbackTimer = window.setInterval(tickPlayback, 100);
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('keydown', onKey);
  void loadPreset('success');
});
onUnmounted(() => {
  ++replayLoad;
  window.clearInterval(playbackTimer);
  document.removeEventListener('visibilitychange', onVisibility);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div class="game-shell replay-shell" :class="{ 'is-stargaze': stargaze }">
    <ObservatoryPanel
      v-model:mode="mapMode"
      v-model:diss-ring="dissRing"
      v-model:quality="quality"
      :catalog="catalog"
      :view="view"
      :selected="selected"
      :now-sim="nowSim"
      :live-clock="false"
      :stargaze="stargaze"
      :t="t"
      @select="selectStar"
      @graphics-state="graphicsState = $event"
    />

    <!-- Dedicated Replay Module Header -->
    <header class="hud-topbar replay-topbar">
      <div class="topbar-brand">
        <button id="exit-replay" type="button" class="back-game-btn" @click="emit('exit')">
          ← {{ t('exitReplayModule') }}
        </button>
        <div class="brand-copy">
          <h1>{{ t('replayModuleTitle') }}</h1>
          <div class="clock-inline" :title="t('scale')">
            <strong id="replay-clock">T+ {{ simYearText }} YR</strong>
            <span class="source-pill is-replay">{{ t('replayModuleBadge') }}</span>
          </div>
        </div>
      </div>

      <div v-if="!stargaze" class="topbar-resources">
        <span class="res-pill static-pill">
          <span class="res-label">{{ t('confirmed') }}/{{ t('reachable') }}</span>
          <strong class="res-val">{{ telemetry?.controlled_node_count ?? 0 }} / {{ telemetry?.known_reachable_node_count ?? catalog.length }}</strong>
        </span>
        <span class="res-pill static-pill">
          <span class="res-label">K</span>
          <strong class="res-val">{{ telemetry?.k_value?.toFixed(3) ?? '—' }}</strong>
        </span>
        <span class="res-pill static-pill">
          <span class="res-label">SDI</span>
          <strong class="res-val">{{ telemetry ? `${telemetry.sdi_total.toFixed(1)}%` : '—' }}</strong>
        </span>
      </div>

      <div class="topbar-controls">
        <div class="map-switches">
          <UiSwitch v-if="mapMode === 'bubble'" id="toggle-diss-ring" v-model="dissRing" :label="t('toggleDissRing')" />
          <UiSwitch id="toggle-stargaze" v-model="stargaze" :label="t('stargazeMode')" />
        </div>

        <UiSegmented v-model="mapMode" :options="viewModeOptions" aria-label="View mode" size="sm" />
      </div>
    </header>

    <!-- Left Replay Inspector Dock -->
    <div v-if="!stargaze" class="hud-dock">
      <nav class="command-rail" aria-label="Replay tools">
        <button type="button" class="rail-btn" :aria-pressed="drawerOpen && drawerTab === 'archive'"
          @click="drawerOpen = !(drawerOpen && drawerTab === 'archive'); drawerTab = 'archive'">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>
          <span class="rail-label">{{ t('tabReplay') }}</span>
        </button>
        <button type="button" class="rail-btn" :aria-pressed="drawerOpen && drawerTab === 'display'"
          @click="drawerOpen = !(drawerOpen && drawerTab === 'display'); drawerTab = 'display'">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M14 5v4M4 12h4M12 12h8M8 10v4M4 17h12M16 15v4"/></svg>
          <span class="rail-label">{{ t('navSystem') }}</span>
        </button>
      </nav>

      <section v-if="drawerOpen" class="hud-drawer" :aria-label="t('replayModuleTitle')">
        <div class="drawer-header">
          <div class="drawer-title-group">
            <span class="eyebrow">{{ t('replayModuleBadge') }}</span>
            <h2>{{ drawerTab === 'archive' ? t('replayModuleTitle') : t('tabDisplay') }}</h2>
          </div>
          <button type="button" class="icon-close" :aria-label="t('collapsePanel')" @click="drawerOpen = false">×</button>
        </div>

        <div v-if="drawerTab === 'archive'" class="drawer-body">
          <div class="hud-section">
            <div class="subblock stack-form">
              <UiField :label="t('scenario')" for-id="scenario">
                <UiSelect id="scenario" v-model="scenario" :label="t('scenario')" :options="scenarioOptions" />
              </UiField>
              <label class="file-upload-btn">
                <span>{{ t('importTimeline') }}</span>
                <input type="file" accept=".json,application/json" class="sr-only" @change="onImportFile" />
              </label>
              <p v-if="importError" class="warn-line" role="status">{{ t('importTimelineFailed') }}</p>
              <p v-else-if="replayStatus === 'missing'" class="warn-line" role="status">{{ t('missing') }}</p>
              <p v-else class="meta-line">{{ t('disclaimer') }}</p>
            </div>

            <div class="subblock">
              <div class="subblock-title">{{ t('timeline') }}</div>
              <div class="catalog-grid">
                <button v-for="kf in keyframes" :key="kf.seconds" type="button" class="chip-btn"
                  :disabled="!replay || kf.seconds > replayEnd"
                  :aria-pressed="Math.abs(cursor - kf.seconds) < 5 && (kf.seconds > 0 ? replayStarted : !replayStarted || cursor === 0)"
                  @click="jumpToSeconds(kf.seconds)">
                  {{ t(kf.key) }}
                </button>
              </div>
            </div>

            <div class="subblock">
              <div class="subblock-title">{{ t('select') }}</div>
              <div id="catalog" class="catalog-grid">
                <button v-for="entry in catalog" :key="entry.catalog_id" type="button" class="star-card"
                  :data-star="entry.catalog_id"
                  :aria-pressed="entry.catalog_id === selected"
                  @click="selectStar(entry.catalog_id)">
                  <strong>{{ entry.label }} · {{ entry.spectral_type }}</strong>
                  <small>{{ entry.catalog_id }}</small>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div v-else class="drawer-body">
          <div class="hud-section">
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
          </div>
        </div>
      </section>
    </div>

    <!-- Read-Only Star Inspector inside Replay Module -->
    <SeatPanel
      v-if="selected && !stargaze"
      v-model:payload-input="dummyPayload"
      panel-mode="inspector"
      :locale="locale"
      :invalid-payload="false"
      :catalog="catalog"
      :view="view"
      :selected="selected"
      :now-sim="nowSim"
      :t="t"
      :writable="false"
      :can-dispatch="false"
      :dispatch-label="t('committed')"
      status=""
      @select="selectStar"
    />

    <!-- Replay Timeline Scrubber (Exclusive to ReplayModule) -->
    <footer v-if="!stargaze" class="replay-dock" :aria-label="t('timeline')">
      <button id="play" type="button" class="replay-btn primary-chip" :disabled="!replay" @click="togglePlay">
        {{ t(playing ? 'pause' : 'play') }}
      </button>
      <button id="replay" type="button" class="replay-btn" :disabled="!replay" @click="resetPlayback">
        {{ t('replay') }}
      </button>

      <div class="scrubber-wrap">
        <UiSlider id="seek" :model-value="cursor" :min="0" :max="replayEnd" :step="1"
          :aria-label="t('seek')" :disabled="!replay" @input="seek" />
        <span id="timeline-end" class="scrubber-meta">{{ (cursor / 60).toFixed(1) }} / {{ (replayEnd / 60).toFixed(0) }} YR</span>
      </div>

      <UiSelect id="speed" v-model="speed" :options="speedOptions" :aria-label="t('speed')"
        size="compact" placement="top" :min-menu-width="84" />
    </footer>
  </div>
</template>
