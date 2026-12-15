<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { KAPPA_T, type PublicCatalog, type SeatViewProjection } from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import {
  buildMinkowskiDiagram,
  type SpacetimeBeaconRay,
  type SpacetimeEventCategory,
  type SpacetimeExpeditionWorldline,
  type SpacetimeRangeMode,
  type SpacetimeSliceMode,
  type SpacetimeWavefrontEvent,
} from './spacetime-diagram.js';

const props = withDefaults(
  defineProps<{
    view?: SeatViewProjection;
    catalog: PublicCatalog;
    nowSim: number;
    selectedStarId?: string;
    reducedMotion?: boolean;
    locale?: Locale;
    t: (key: TranslationKey) => string;
  }>(),
  {
    locale: 'zh-CN',
    reducedMotion: false,
  },
);

const emit = defineEmits<{
  selectStar: [id: string];
}>();

const rangeMode = ref<SpacetimeRangeMode>('near');
const sliceMode = ref<SpacetimeSliceMode>('all');
const showProjections = ref<boolean>(true);
const selectedExpId = ref<string>('');
const hoveredDetail = ref<{
  title: string;
  meta: string;
  confirmed: boolean;
  tone: 'past' | 'future' | 'gw' | 'neutrino' | 'em' | 'blackout';
} | null>(null);

const visibleCategories = reactive<Record<SpacetimeEventCategory, boolean>>({
  stars: true,
  expeditions: true,
  beacons: true,
  wavefronts: true,
});

function toggleCategory(cat: SpacetimeEventCategory) {
  visibleCategories[cat] = !visibleCategories[cat];
}

// Continuous sub-second unified KAPPA_T clock interpolation (1 real min = 1 sim yr)
const liveSimS = ref(props.nowSim);
let anchorSimS = props.nowSim;
let anchorPerfMs = typeof performance !== 'undefined' ? performance.now() : 0;
let rafId = 0;

// Smooth optical-zoom viewport interpolation for scale & focus-slice transitions
const viewMaxR = ref(0);
const viewTMin = ref(0);
const viewTMax = ref(0);
let viewportInitialized = false;

watch(
  () => props.nowSim,
  (next) => {
    if (next < anchorSimS - 1_000_000) {
      liveSimS.value = next;
    }
    anchorSimS = next;
    anchorPerfMs = typeof performance !== 'undefined' ? performance.now() : 0;
    if (props.reducedMotion || props.view?.['extinction.report'].extinct) {
      liveSimS.value = next;
    }
  },
  { immediate: true },
);

watch(
  () => props.selectedStarId,
  (next) => {
    if (!next && sliceMode.value === 'focus') {
      sliceMode.value = 'all';
    }
  },
);

const model = computed(() =>
  buildMinkowskiDiagram(props.view, props.catalog, {
    nowSimS: liveSimS.value,
    rangeMode: rangeMode.value,
    selectedStarId: props.selectedStarId,
    sliceMode: sliceMode.value,
  }),
);

watch(
  model,
  (m) => {
    if (!viewportInitialized || props.reducedMotion) {
      viewMaxR.value = m.max_r_ly;
      viewTMin.value = m.t_min_year;
      viewTMax.value = m.t_max_year;
      viewportInitialized = true;
    }
  },
  { immediate: true },
);

function tickClock(nowMs: number) {
  if (!props.reducedMotion && props.view && !props.view['extinction.report'].extinct) {
    const dtRealS = Math.min(2.5, Math.max(0, (nowMs - anchorPerfMs) / 1000));
    liveSimS.value = Math.max(liveSimS.value, anchorSimS + dtRealS * KAPPA_T);
  }
  // Smooth critically-damped lerp toward target viewport bounds
  const m = model.value;
  if (props.reducedMotion) {
    viewMaxR.value = m.max_r_ly;
    viewTMin.value = m.t_min_year;
    viewTMax.value = m.t_max_year;
  } else {
    const k = 0.14;
    viewMaxR.value += (m.max_r_ly - viewMaxR.value) * k;
    viewTMin.value += (m.t_min_year - viewTMin.value) * k;
    viewTMax.value += (m.t_max_year - viewTMax.value) * k;
  }
  rafId = window.requestAnimationFrame(tickClock);
}

onMounted(() => {
  rafId = window.requestAnimationFrame(tickClock);
});
onUnmounted(() => {
  window.cancelAnimationFrame(rafId);
});

// SVG plot geometry
const W = 368;
const H = 318;
const PAD_L = 46;
const PAD_R = 16;
const PAD_T = 18;
const PAD_B = 28;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;

function xOf(rLy: number): number {
  const maxR = Math.max(1, viewMaxR.value || model.value.max_r_ly);
  return PAD_L + (Math.max(0, Math.min(maxR, rLy)) / maxR) * PLOT_W;
}

function yOf(tYr: number): number {
  const tMin = viewportInitialized ? viewTMin.value : model.value.t_min_year;
  const tMax = viewportInitialized ? viewTMax.value : model.value.t_max_year;
  const span = Math.max(1, tMax - tMin);
  const norm = (tMax - tYr) / span;
  return PAD_T + Math.max(-0.25, Math.min(1.25, norm)) * PLOT_H;
}

const nowY = computed(() => yOf(model.value.now_year));
const activeMaxR = computed(() => Math.max(1, viewMaxR.value || model.value.max_r_ly));
const futureConeEnd = computed(() => ({
  x: xOf(activeMaxR.value),
  y: yOf(model.value.now_year + activeMaxR.value),
}));
const pastConeEnd = computed(() => ({
  x: xOf(activeMaxR.value),
  y: yOf(model.value.now_year - activeMaxR.value),
}));

const elsewherePolygon = computed(
  () =>
    `${xOf(0)},${nowY.value} ${futureConeEnd.value.x},${futureConeEnd.value.y} ${pastConeEnd.value.x},${pastConeEnd.value.y}`,
);

const pastConePolygon = computed(() => {
  const bottomY = H - PAD_B + 40;
  return `${xOf(0)},${nowY.value} ${pastConeEnd.value.x},${pastConeEnd.value.y} ${W - PAD_R},${bottomY} ${xOf(0)},${bottomY}`;
});

const futureConePolygon = computed(() => {
  const topY = PAD_T - 40;
  return `${xOf(0)},${nowY.value} ${futureConeEnd.value.x},${futureConeEnd.value.y} ${W - PAD_R},${topY} ${xOf(0)},${topY}`;
});

const rTicks = computed(() => {
  const maxR = model.value.max_r_ly;
  const step = maxR <= 8 ? 2 : maxR <= 24 ? 4 : maxR <= 80 ? 20 : 50;
  const out: number[] = [];
  for (let r = 0; r <= maxR; r += step) out.push(r);
  return out;
});

const tTicks = computed(() => {
  const { t_min_year, t_max_year } = model.value;
  const span = t_max_year - t_min_year;
  const step = span <= 30 ? 5 : span <= 70 ? 10 : span <= 160 ? 25 : 50;
  const first = Math.ceil(t_min_year / step) * step;
  const out: number[] = [];
  for (let yr = first; yr <= t_max_year; yr += step) out.push(yr);
  return out;
});

const renderedStars = computed(() => {
  const list = model.value.stars;
  if (model.value.slice_mode === 'focus') {
    return list.filter((s) => s.is_core || s.is_focused);
  }
  return list;
});

const renderedExpeditions = computed(() => {
  const list = model.value.expeditions;
  if (model.value.slice_mode === 'focus') {
    return list.filter((e) => e.is_focused);
  }
  return list;
});

const renderedBeacons = computed(() => {
  const list = model.value.beacons;
  if (model.value.slice_mode === 'focus') {
    return list.filter((b) => b.is_focused);
  }
  return list;
});

const renderedWavefronts = computed(() => {
  const list = model.value.wavefronts;
  if (model.value.slice_mode === 'focus') {
    return list.filter((w) => w.is_focused);
  }
  return list;
});

const focusedExp = computed<SpacetimeExpeditionWorldline | undefined>(() => {
  const list = renderedExpeditions.value.length ? renderedExpeditions.value : model.value.expeditions;
  if (!list.length) return undefined;
  return (
    list.find((e) => e.exp_id === selectedExpId.value) ??
    (model.value.focused_star_id ? list.find((e) => e.target_id === model.value.focused_star_id) : undefined) ??
    list.at(-1)
  );
});

function itemOpacity(isFocused: boolean): number {
  if (!model.value.focused_star_id || isFocused) return 1;
  return 0.24;
}

function fmtYear(yr: number): string {
  return yr >= 0 ? `T+${yr.toFixed(1)}` : `T${yr.toFixed(1)}`;
}

function beaconColor(ping: SpacetimeBeaconRay): string {
  if (!ping.return_confirmed) return 'rgba(111, 227, 255, 0.55)';
  switch (ping.visible_status) {
    case 'civilization_reply':
      return '#7BE0B8';
    case 'transponder_echo':
      return '#E5B869';
    case 'radar_reflection':
      return '#9FB3C8';
    default:
      return 'rgba(154, 169, 186, 0.55)';
  }
}

function wavefrontColor(wf: SpacetimeWavefrontEvent): string {
  if (wf.messenger_class === 'gw') return '#C4A5FF';
  if (wf.messenger_class === 'neutrino') return '#76F0C8';
  if (wf.peer_signal_kind === 'epitaph') return '#FF8F70';
  return '#F3B76B';
}

function diamondPoints(cx: number, cy: number, r: number): string {
  return `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;
}

function trianglePoints(cx: number, cy: number, r: number): string {
  return `${cx},${cy - r} ${cx + r * 0.9},${cy + r * 0.75} ${cx - r * 0.9},${cy + r * 0.75}`;
}

function setHoverStar(star: (typeof model.value.stars)[number]) {
  const isZh = props.locale === 'zh-CN';
  hoveredDetail.value = {
    title: `${star.label} (${star.spectral_type})`,
    meta: isZh
      ? `r=${star.distance_ly.toFixed(2)} ly · 方位 ${Math.round(star.azimuth_deg)}° · 此刻所见 ${fmtYear(star.retarded_year)} 年`
      : `r=${star.distance_ly.toFixed(2)} ly · Az ${Math.round(star.azimuth_deg)}° · Seen epoch ${fmtYear(star.retarded_year)} yr`,
    confirmed: true,
    tone: 'past',
  };
}

function setHoverExpedition(exp: SpacetimeExpeditionWorldline, projectedPart: boolean) {
  const isZh = props.locale === 'zh-CN';
  hoveredDetail.value = {
    title: isZh ? `远征 → ${exp.target_label} (${exp.speed_c.toFixed(2)}c)` : `Expedition → ${exp.target_label} (${exp.speed_c.toFixed(2)}c)`,
    meta: exp.receipt_confirmed
      ? (isZh
          ? `回执已抵达 ${fmtYear(exp.receipt_year)} · 状态 ${exp.visible_status}`
          : `Receipt confirmed ${fmtYear(exp.receipt_year)} · ${exp.visible_status}`)
      : (isZh
          ? `光锥内可见至 r=${exp.observed_r_ly.toFixed(2)} ly · 预计回执 ${fmtYear(exp.receipt_year)}`
          : `Observed to r=${exp.observed_r_ly.toFixed(2)} ly · Est. receipt ${fmtYear(exp.receipt_year)}`),
    confirmed: !projectedPart || exp.receipt_confirmed,
    tone: exp.in_blackout_now ? 'blackout' : 'future',
  };
}

function setHoverBeacon(ping: SpacetimeBeaconRay) {
  const isZh = props.locale === 'zh-CN';
  hoveredDetail.value = {
    title: isZh ? `主动信标 → ${ping.target_id}` : `Beacon Ping → ${ping.target_id}`,
    meta: ping.return_confirmed
      ? (isZh
          ? `1.00c 回波已抵达 ${fmtYear(ping.return_year)} · 判定 ${ping.visible_status}`
          : `1.00c echo arrived ${fmtYear(ping.return_year)} · ${ping.visible_status}`)
      : (isZh
          ? `波前已推进 ${ping.outbound_front_r_ly.toFixed(2)}/${ping.distance_ly.toFixed(2)} ly · 预计回波 ${fmtYear(ping.return_year)}`
          : `Front at ${ping.outbound_front_r_ly.toFixed(2)}/${ping.distance_ly.toFixed(2)} ly · Est. echo ${fmtYear(ping.return_year)}`),
    confirmed: ping.return_confirmed,
    tone: ping.return_confirmed ? 'past' : 'future',
  };
}

function setHoverWavefront(wf: SpacetimeWavefrontEvent) {
  const isZh = props.locale === 'zh-CN';
  const ch = wf.messenger_class.toUpperCase();
  hoveredDetail.value = {
    title: `${ch} · ${wf.band.toUpperCase()} (${wf.kind})`,
    meta:
      wf.distance_ly !== undefined && wf.source_year !== undefined
        ? (isZh
            ? `已测距 r=${wf.distance_ly.toFixed(2)} ly · 发射 ${fmtYear(wf.source_year)} → 抵达 ${fmtYear(wf.arrive_year)} · 方位 ${Math.round(wf.azimuth_deg)}°`
            : `Ranged r=${wf.distance_ly.toFixed(2)} ly · Emit ${fmtYear(wf.source_year)} → Arrive ${fmtYear(wf.arrive_year)} · Az ${Math.round(wf.azimuth_deg)}°`)
        : (isZh
            ? `未测距波前 · 抵达 ${fmtYear(wf.arrive_year)} · 方位 ${Math.round(wf.azimuth_deg)}° · SNR ${wf.snr_current.toFixed(1)}`
            : `Unranged wavefront · Arrived ${fmtYear(wf.arrive_year)} · Az ${Math.round(wf.azimuth_deg)}° · SNR ${wf.snr_current.toFixed(1)}`),
    confirmed: true,
    tone: wf.messenger_class,
  };
}
</script>

<template>
  <section class="hud-section st-panel" :class="{ 'st-reduced': reducedMotion }" aria-labelledby="st-heading">
    <div class="st-toolbar">
      <div>
        <span class="eyebrow">ds² = c²dt² − dr² · κ_t = 525,960</span>
        <h2 id="st-heading">{{ t('spacetimeHeading') }}</h2>
      </div>
      <div class="st-range-btns">
        <button type="button" :aria-pressed="rangeMode === 'near'" @click="rangeMode = 'near'">
          {{ t('spacetimeRangeNear') }}
        </button>
        <button type="button" :aria-pressed="rangeMode === 'deep'" @click="rangeMode = 'deep'">
          {{ t('spacetimeRangeDeep') }}
        </button>
      </div>
    </div>

    <!-- Slice & Causal Projection Control Bar -->
    <div class="st-controls">
      <div class="st-seg">
        <button type="button" :aria-pressed="sliceMode === 'all'" @click="sliceMode = 'all'">
          {{ t('spacetimeSliceAll') }}
        </button>
        <button
          type="button"
          :disabled="!model.focused_star_id"
          :aria-pressed="sliceMode === 'focus'"
          @click="sliceMode = 'focus'"
        >
          {{ t('spacetimeSliceFocus') }}
          <span v-if="model.focused_star_label" class="st-chip-sub">· {{ model.focused_star_label }}</span>
        </button>
      </div>
      <button
        type="button"
        class="st-proj-toggle"
        :aria-pressed="showProjections"
        @click="showProjections = !showProjections"
      >
        <span class="st-led" :class="{ 'is-on': showProjections }"></span>
        {{ showProjections ? t('spacetimeShowProjections') : t('spacetimeObservedOnly') }}
      </button>
    </div>

    <p class="meta-line">{{ t('spacetimeDesc') }}</p>

    <div class="st-svg-wrap" @mouseleave="hoveredDetail = null">
      <svg :viewBox="`0 0 ${W} ${H}`" class="st-svg" role="img" :aria-label="t('spacetimeHeading')">
        <defs>
          <clipPath id="st-plot-clip">
            <rect :x="PAD_L" :y="PAD_T" :width="PLOT_W" :height="PLOT_H" />
          </clipPath>
          <linearGradient id="st-past-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#E5B869" stop-opacity="0.13" />
            <stop offset="65%" stop-color="#E5B869" stop-opacity="0.035" />
            <stop offset="100%" stop-color="#070C14" stop-opacity="0" />
          </linearGradient>
          <linearGradient id="st-future-grad" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stop-color="#6FE3FF" stop-opacity="0.11" />
            <stop offset="70%" stop-color="#6FE3FF" stop-opacity="0.02" />
            <stop offset="100%" stop-color="#070C14" stop-opacity="0" />
          </linearGradient>
          <pattern id="st-elsewhere-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(229, 184, 105, 0.085)" stroke-width="1" />
          </pattern>
          <filter id="st-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.1" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <!-- Coordinate Grid -->
        <g class="st-grid">
          <line
            v-for="r in rTicks"
            :key="`r-${r}`"
            :x1="xOf(r)"
            :x2="xOf(r)"
            :y1="PAD_T"
            :y2="H - PAD_B"
            stroke="rgba(154, 169, 186, 0.11)"
          />
          <line
            v-for="yr in tTicks"
            :key="`t-${yr}`"
            :x1="PAD_L"
            :x2="W - PAD_R"
            :y1="yOf(yr)"
            :y2="yOf(yr)"
            stroke="rgba(154, 169, 186, 0.11)"
          />
        </g>

        <g clip-path="url(#st-plot-clip)">
          <!-- Causal Regions: Past Light Cone (Observed), Future Light Cone, Elsewhere (Hatched) -->
          <polygon :points="pastConePolygon" fill="url(#st-past-grad)" />
          <polygon v-if="showProjections" :points="futureConePolygon" fill="url(#st-future-grad)" />
          <polygon :points="elsewherePolygon" fill="rgba(229, 184, 105, 0.035)" />
          <polygon :points="elsewherePolygon" fill="url(#st-elsewhere-hatch)" />

          <!-- 1. Star Vertical Worldlines (Split strictly at Past Light Cone intersection) -->
          <g v-if="visibleCategories.stars">
            <g
              v-for="star in renderedStars"
              :key="star.catalog_id"
              class="st-layer-item"
              :style="{ opacity: itemOpacity(star.is_focused) }"
            >
              <!-- Observed past segment (below retarded_year) -->
              <line
                :x1="xOf(star.distance_ly)"
                :x2="xOf(star.distance_ly)"
                :y1="yOf(star.retarded_year)"
                :y2="H - PAD_B"
                :stroke="star.is_core ? 'rgba(111, 227, 255, 0.85)' : star.is_focused && model.focused_star_id ? 'rgba(229, 184, 105, 0.65)' : 'rgba(234, 242, 255, 0.34)'"
                :stroke-width="star.is_core ? 1.8 : star.is_focused && model.focused_star_id ? 1.4 : 1"
              />
              <!-- Extrapolated unconfirmed segment outside past light cone (only when projections enabled) -->
              <line
                v-if="showProjections && !star.is_core"
                :x1="xOf(star.distance_ly)"
                :x2="xOf(star.distance_ly)"
                :y1="PAD_T"
                :y2="yOf(star.retarded_year)"
                stroke="rgba(234, 242, 255, 0.13)"
                stroke-width="0.9"
                stroke-dasharray="2 3"
              />
              <!-- Core future worldline -->
              <line
                v-if="star.is_core"
                :x1="xOf(0)"
                :x2="xOf(0)"
                :y1="PAD_T"
                :y2="nowY"
                stroke="rgba(111, 227, 255, 0.32)"
                stroke-width="1.2"
                stroke-dasharray="3 3"
              />
              <!-- Past Light Cone Intersection (Exact epoch seen by observer right now) -->
              <g
                v-if="!star.is_core && star.distance_ly <= model.max_r_ly"
                style="cursor: pointer"
                @click="emit('selectStar', star.catalog_id)"
                @mouseenter="setHoverStar(star)"
              >
                <circle
                  v-if="star.is_focused && model.focused_star_id"
                  :cx="xOf(star.distance_ly)"
                  :cy="yOf(star.retarded_year)"
                  r="6.5"
                  fill="none"
                  stroke="#E5B869"
                  stroke-width="1"
                  class="st-pulse-ring"
                />
                <circle
                  :cx="xOf(star.distance_ly)"
                  :cy="yOf(star.retarded_year)"
                  :r="star.is_focused && model.focused_star_id ? 3.8 : 3"
                  fill="#E5B869"
                  stroke="#070C14"
                  stroke-width="0.9"
                />
              </g>
              <!-- Latest Arrived Node Telemetry Report (1.00c ray strictly inside past light cone) -->
              <line
                v-if="star.latest_report && star.distance_ly <= model.max_r_ly"
                :x1="xOf(star.distance_ly)"
                :y1="yOf(star.latest_report.emit_year)"
                :x2="xOf(0)"
                :y2="yOf(star.latest_report.arrive_year)"
                stroke="rgba(123, 224, 184, 0.62)"
                stroke-width="1.15"
                stroke-dasharray="3 2"
              />
            </g>
          </g>

          <!-- 2. Outbound 1.00c Beacon Pings & Causally Gated 2d/c Echoes -->
          <g v-if="visibleCategories.beacons">
            <g
              v-for="(ping, idx) in renderedBeacons"
              :key="`ping-${idx}`"
              class="st-layer-item"
              :style="{ opacity: itemOpacity(ping.is_focused) }"
              @mouseenter="setHoverBeacon(ping)"
            >
              <!-- Outbound 1.00c segment up to physical wavefront r_out -->
              <line
                :x1="xOf(0)"
                :y1="yOf(ping.sent_year)"
                :x2="xOf(Math.min(model.max_r_ly, ping.outbound_front_r_ly))"
                :y2="yOf(ping.sent_year + Math.min(model.max_r_ly, ping.outbound_front_r_ly))"
                stroke="rgba(111, 227, 255, 0.78)"
                stroke-width="1.25"
              />
              <!-- Remaining unreached outbound projection (only if projections enabled) -->
              <line
                v-if="showProjections && ping.outbound_front_r_ly < ping.distance_ly"
                :x1="xOf(Math.min(model.max_r_ly, ping.outbound_front_r_ly))"
                :y1="yOf(ping.sent_year + Math.min(model.max_r_ly, ping.outbound_front_r_ly))"
                :x2="xOf(Math.min(model.max_r_ly, ping.distance_ly))"
                :y2="yOf(ping.sent_year + Math.min(model.max_r_ly, ping.distance_ly))"
                stroke="rgba(111, 227, 255, 0.25)"
                stroke-width="1"
                stroke-dasharray="2 3"
              />
              <!-- Live 1.00c outbound wavefront pulse dot while still outbound -->
              <circle
                v-if="!ping.return_confirmed && ping.outbound_front_r_ly < ping.distance_ly && ping.outbound_front_r_ly <= model.max_r_ly"
                :cx="xOf(ping.outbound_front_r_ly)"
                :cy="yOf(ping.sent_year + ping.outbound_front_r_ly)"
                r="2.8"
                fill="#6FE3FF"
                filter="url(#st-glow)"
              />
              <!-- Confirmed return echo (only visible once return_year <= now_year!) -->
              <template v-if="ping.return_confirmed && ping.distance_ly <= model.max_r_ly">
                <line
                  v-if="ping.visible_status !== 'silent'"
                  :x1="xOf(ping.distance_ly)"
                  :y1="yOf(ping.turnaround_year)"
                  :x2="xOf(0)"
                  :y2="yOf(ping.return_year)"
                  :stroke="beaconColor(ping)"
                  stroke-width="1.45"
                />
                <!-- Confirmed reply marker on r=0 -->
                <polygon
                  v-if="ping.visible_status === 'civilization_reply'"
                  :points="diamondPoints(xOf(0), yOf(ping.return_year), 4)"
                  fill="#7BE0B8"
                  stroke="#070C14"
                  stroke-width="0.8"
                />
                <circle
                  v-else-if="ping.visible_status === 'transponder_echo'"
                  :cx="xOf(0)"
                  :cy="yOf(ping.return_year)"
                  r="3.4"
                  fill="none"
                  stroke="#E5B869"
                  stroke-width="1.3"
                />
                <!-- Confirmed silence marker (X at turnaround) -->
                <g
                  v-else-if="ping.visible_status === 'silent'"
                  stroke="rgba(154, 169, 186, 0.72)"
                  stroke-width="1.2"
                >
                  <line
                    :x1="xOf(ping.distance_ly) - 2.6"
                    :y1="yOf(ping.turnaround_year) - 2.6"
                    :x2="xOf(ping.distance_ly) + 2.6"
                    :y2="yOf(ping.turnaround_year) + 2.6"
                  />
                  <line
                    :x1="xOf(ping.distance_ly) + 2.6"
                    :y1="yOf(ping.turnaround_year) - 2.6"
                    :x2="xOf(ping.distance_ly) - 2.6"
                    :y2="yOf(ping.turnaround_year) + 2.6"
                  />
                </g>
              </template>
              <!-- Projected return path (neutral dashed, never reveals status!) -->
              <line
                v-else-if="showProjections && !ping.return_confirmed && ping.distance_ly <= model.max_r_ly"
                :x1="xOf(ping.distance_ly)"
                :y1="yOf(ping.turnaround_year)"
                :x2="xOf(0)"
                :y2="yOf(ping.return_year)"
                stroke="rgba(111, 227, 255, 0.28)"
                stroke-width="1"
                stroke-dasharray="2 3"
              />
            </g>
          </g>

          <!-- 3. Sublight Expedition Worldlines (Split strictly at Past Light Cone!) -->
          <g v-if="visibleCategories.expeditions">
            <g
              v-for="exp in renderedExpeditions"
              :key="exp.exp_id"
              class="st-layer-item"
              :style="{ opacity: itemOpacity(exp.is_focused), cursor: 'pointer' }"
              @click="selectedExpId = exp.exp_id; emit('selectStar', exp.target_id)"
            >
              <!-- Shaded [T_arrive, T_receipt] Causal Blackout Triangle -->
              <polygon
                v-if="showProjections || exp.receipt_confirmed"
                :points="`${xOf(0)},${yOf(exp.arrive_year)} ${xOf(exp.target_r_ly)},${yOf(exp.arrive_year)} ${xOf(0)},${yOf(exp.receipt_year)}`"
                :fill="exp.in_blackout_now ? 'rgba(229, 184, 105, 0.22)' : 'rgba(229, 184, 105, 0.10)'"
                :class="{ 'st-blackout-pulse': exp.in_blackout_now }"
                @mouseenter="setHoverExpedition(exp, !exp.receipt_confirmed)"
              />

              <!-- Observed portion of ship worldline (inside past light cone) -->
              <line
                v-if="exp.observed_fraction > 0"
                :x1="xOf(exp.origin_r_ly)"
                :y1="yOf(exp.launch_year)"
                :x2="xOf(exp.observed_r_ly)"
                :y2="yOf(exp.observed_year)"
                stroke="#6FE3FF"
                stroke-width="2.1"
                @mouseenter="setHoverExpedition(exp, false)"
              />

              <!-- Projected portion of ship worldline (outside past light cone -> dashed ghost!) -->
              <line
                v-if="showProjections && exp.observed_fraction < 1"
                :x1="xOf(exp.observed_r_ly)"
                :y1="yOf(exp.observed_year)"
                :x2="xOf(exp.target_r_ly)"
                :y2="yOf(exp.arrive_year)"
                stroke="rgba(111, 227, 255, 0.42)"
                stroke-width="1.45"
                stroke-dasharray="3 3"
                @mouseenter="setHoverExpedition(exp, true)"
              />

              <!-- Live past-light-cone intersection marker (where core visually sees the ship right now) -->
              <circle
                v-if="exp.observed_fraction > 0 && exp.observed_fraction < 1"
                :cx="xOf(exp.observed_r_ly)"
                :cy="yOf(exp.observed_year)"
                r="3.2"
                fill="#6FE3FF"
                stroke="#070C14"
                stroke-width="0.9"
                filter="url(#st-glow)"
                @mouseenter="setHoverExpedition(exp, false)"
              />

              <!-- Inbound 1.00c Receipt Light Ray (-45 deg) -->
              <line
                v-if="exp.receipt_confirmed"
                :x1="xOf(exp.target_r_ly)"
                :y1="yOf(exp.arrive_year)"
                :x2="xOf(0)"
                :y2="yOf(exp.receipt_year)"
                :stroke="exp.visible_status === 'timeout' ? 'rgba(154,169,186,0.65)' : '#7BE0B8'"
                stroke-width="1.5"
                @mouseenter="setHoverExpedition(exp, false)"
              />
              <line
                v-else-if="showProjections"
                :x1="xOf(exp.target_r_ly)"
                :y1="yOf(exp.arrive_year)"
                :x2="xOf(0)"
                :y2="yOf(exp.receipt_year)"
                stroke="rgba(229, 184, 105, 0.45)"
                stroke-width="1.15"
                stroke-dasharray="3 3"
                @mouseenter="setHoverExpedition(exp, true)"
              />

              <!-- Launch marker -->
              <circle :cx="xOf(exp.origin_r_ly)" :cy="yOf(exp.launch_year)" r="2.6" fill="#6FE3FF" />

              <!-- Arrival marker: solid only when receipt is confirmed; hollow dashed projection before receipt! -->
              <circle
                v-if="exp.receipt_confirmed"
                :cx="xOf(exp.target_r_ly)"
                :cy="yOf(exp.arrive_year)"
                r="3.2"
                :fill="exp.visible_status === 'timeout' ? '#9AA9BA' : '#7BE0B8'"
                stroke="#070C14"
                stroke-width="0.9"
              />
              <circle
                v-else-if="showProjections"
                :cx="xOf(exp.target_r_ly)"
                :cy="yOf(exp.arrive_year)"
                r="3.2"
                fill="#070C14"
                stroke="#E5B869"
                stroke-width="1.2"
                stroke-dasharray="2 1.5"
              />

              <!-- Home-world Blackout Wager Decision Marker (Square on r=0) -->
              <rect
                v-if="exp.wager"
                :x="xOf(0) - 3"
                :y="yOf(exp.wager.decided_year) - 3"
                width="6"
                height="6"
                rx="1"
                fill="#E5B869"
                stroke="#070C14"
                stroke-width="0.9"
              />
            </g>
          </g>

          <!-- 4. Deep-Space Multi-Messenger Wavefront Events (Strictly arrived / inside past light cone) -->
          <g v-if="visibleCategories.wavefronts">
            <g
              v-for="wf in renderedWavefronts"
              :key="wf.event_id"
              class="st-layer-item"
              :style="{ opacity: itemOpacity(wf.is_focused), cursor: 'pointer' }"
              @mouseenter="setHoverWavefront(wf)"
              @click="wf.target_node_id && emit('selectStar', wf.target_node_id)"
            >
              <!-- Ranged wavefront: exact (r, t_source) -> (0, t_arrive) -45 deg ray -->
              <template v-if="wf.kind === 'ranged' && wf.distance_ly !== undefined && wf.source_year !== undefined">
                <line
                  v-if="wf.distance_ly <= model.max_r_ly"
                  :x1="xOf(wf.distance_ly)"
                  :y1="yOf(wf.source_year)"
                  :x2="xOf(0)"
                  :y2="yOf(wf.arrive_year)"
                  :stroke="wavefrontColor(wf)"
                  stroke-width="1.35"
                  stroke-opacity="0.78"
                />
                <!-- GW: hollow diamond; EM: filled star/circle -->
                <polygon
                  v-if="wf.messenger_class === 'gw' && wf.distance_ly <= model.max_r_ly"
                  :points="diamondPoints(xOf(wf.distance_ly), yOf(wf.source_year), 4.2)"
                  fill="#070C14"
                  :stroke="wavefrontColor(wf)"
                  stroke-width="1.5"
                />
                <circle
                  v-else-if="wf.distance_ly <= model.max_r_ly"
                  :cx="xOf(wf.distance_ly)"
                  :cy="yOf(wf.source_year)"
                  r="3.2"
                  :fill="wavefrontColor(wf)"
                  stroke="#070C14"
                  stroke-width="0.8"
                />
              </template>
              <!-- Bearing / Weak wavefront: unknown distance -> mark on r=0 arrival axis + short uncertain ray -->
              <template v-else>
                <line
                  :x1="xOf(0)"
                  :y1="yOf(wf.arrive_year)"
                  :x2="xOf(Math.min(model.max_r_ly, model.max_r_ly * 0.16))"
                  :y2="yOf(wf.arrive_year - Math.min(model.max_r_ly, model.max_r_ly * 0.16))"
                  :stroke="wavefrontColor(wf)"
                  stroke-width="1.15"
                  stroke-dasharray="2 2.5"
                  stroke-opacity="0.65"
                />
              </template>

              <!-- Arrival glyph on r=0 axis -->
              <polygon
                v-if="wf.messenger_class === 'gw'"
                :points="diamondPoints(xOf(0), yOf(wf.arrive_year), 3.6)"
                :fill="wavefrontColor(wf)"
                stroke="#070C14"
                stroke-width="0.8"
              />
              <polygon
                v-else-if="wf.messenger_class === 'neutrino'"
                :points="trianglePoints(xOf(0), yOf(wf.arrive_year), 3.8)"
                :fill="wavefrontColor(wf)"
                stroke="#070C14"
                stroke-width="0.8"
              />
              <circle
                v-else
                :cx="xOf(0)"
                :cy="yOf(wf.arrive_year)"
                r="2.9"
                :fill="wavefrontColor(wf)"
                stroke="#070C14"
                stroke-width="0.8"
              />
            </g>
          </g>

          <!-- Present Simultaneous Hyperplane (t = T_now) -->
          <line
            :x1="PAD_L"
            :x2="W - PAD_R"
            :y1="nowY"
            :y2="nowY"
            stroke="rgba(234, 242, 255, 0.34)"
            stroke-dasharray="4 3"
          />

          <!-- Future Light Cone (+45 deg: earliest command arrival) -->
          <line
            :x1="xOf(0)"
            :y1="nowY"
            :x2="futureConeEnd.x"
            :y2="futureConeEnd.y"
            stroke="#6FE3FF"
            stroke-width="1.5"
            filter="url(#st-glow)"
          />
          <line
            :x1="xOf(0)"
            :y1="nowY"
            :x2="futureConeEnd.x"
            :y2="futureConeEnd.y"
            stroke="#EAF9FF"
            stroke-width="1.2"
            stroke-dasharray="4 16"
            class="st-flow-out"
          />

          <!-- Past Light Cone (-45 deg: current visual sky boundary) -->
          <line
            :x1="xOf(0)"
            :y1="nowY"
            :x2="pastConeEnd.x"
            :y2="pastConeEnd.y"
            stroke="#E5B869"
            stroke-width="1.6"
            filter="url(#st-glow)"
          />
          <line
            :x1="xOf(0)"
            :y1="nowY"
            :x2="pastConeEnd.x"
            :y2="pastConeEnd.y"
            stroke="#FFF2D6"
            stroke-width="1.25"
            stroke-dasharray="4 16"
            class="st-flow-in"
          />

          <!-- Observer Present Event (r=0, t=T_now) with subtle pulse halo -->
          <circle :cx="xOf(0)" :cy="nowY" r="7.5" fill="none" stroke="rgba(111, 227, 255, 0.45)" class="st-pulse-ring" />
          <circle :cx="xOf(0)" :cy="nowY" r="3.9" fill="#EAF2FF" stroke="#070C14" stroke-width="1" />
        </g>

        <!-- Axes & Labels -->
        <text
          v-for="r in rTicks"
          :key="`lbl-r-${r}`"
          :x="xOf(r)"
          :y="H - 9"
          text-anchor="middle"
          class="st-axis-txt"
        >
          {{ r }} ly
        </text>
        <text
          v-for="yr in tTicks"
          :key="`lbl-t-${yr}`"
          :x="PAD_L - 6"
          :y="yOf(yr) + 3"
          text-anchor="end"
          class="st-axis-txt"
        >
          {{ yr >= 0 ? `T+${yr}` : `${yr}` }}
        </text>
        <text :x="W - PAD_R - 4" :y="nowY - 5" text-anchor="end" class="st-cone-tag">
          {{ locale === 'zh-CN' ? '光锥之外 · 因果隔绝 (|Δt| < r/c)' : 'ELSEWHERE · UNOBSERVABLE (|Δt| < r/c)' }}
        </text>
      </svg>
    </div>

    <!-- Live Hover Readout Bar -->
    <div v-if="hoveredDetail" class="st-hover-bar" :class="`tone-${hoveredDetail.tone}`">
      <div class="st-hover-head">
        <strong>{{ hoveredDetail.title }}</strong>
        <span class="st-badge" :class="hoveredDetail.confirmed ? 'is-confirmed' : 'is-projected'">
          {{ hoveredDetail.confirmed ? t('spacetimeConfirmedTag') : t('spacetimeProjectedTag') }}
        </span>
      </div>
      <div class="st-hover-meta">{{ hoveredDetail.meta }}</div>
    </div>

    <!-- Interactive Event Category Filter Legend -->
    <div class="st-filter-row" role="group" :aria-label="t('spacetimeHeading')">
      <button type="button" class="st-cat-pill" :aria-pressed="visibleCategories.stars" @click="toggleCategory('stars')">
        <i class="dot-past"></i>{{ t('spacetimeFilterStars') }} ({{ renderedStars.length }})
      </button>
      <button type="button" class="st-cat-pill" :aria-pressed="visibleCategories.expeditions" @click="toggleCategory('expeditions')">
        <i class="dot-future"></i>{{ t('spacetimeFilterExpeditions') }} ({{ renderedExpeditions.length }})
      </button>
      <button type="button" class="st-cat-pill" :aria-pressed="visibleCategories.beacons" @click="toggleCategory('beacons')">
        <i class="dot-beacon"></i>{{ t('spacetimeFilterBeacons') }} ({{ renderedBeacons.length }})
      </button>
      <button type="button" class="st-cat-pill" :aria-pressed="visibleCategories.wavefronts" @click="toggleCategory('wavefronts')">
        <i class="dot-gw"></i>{{ t('spacetimeFilterWavefronts') }} ({{ renderedWavefronts.length }})
      </button>
    </div>

    <div class="st-legend">
      <span><i class="dot-past"></i>{{ t('spacetimeLegendPast') }}</span>
      <span><i class="dot-future"></i>{{ t('spacetimeLegendFuture') }}</span>
      <span><i class="dot-blackout"></i>{{ t('spacetimeLegendBlackout') }}</span>
    </div>

    <!-- Relativistic Expedition Worldline Telemetry Card -->
    <div v-if="focusedExp" class="subblock">
      <div class="subblock-title">
        {{ t('spacetimeWorldlineHeading') }} · {{ focusedExp.target_label }} ({{ focusedExp.speed_c.toFixed(2) }}c · γ={{ focusedExp.lorentz_gamma.toFixed(4) }})
      </div>
      <dl class="readouts compact-readouts">
        <div>
          <dt>{{ t('spacetimeCoordFlight') }}</dt>
          <dd>Δt = {{ focusedExp.coord_flight_years.toFixed(2) }} {{ t('simYearUnit') }}</dd>
        </div>
        <div>
          <dt>{{ t('spacetimeProperFlight') }}</dt>
          <dd>Δτ = {{ focusedExp.proper_ship_years.toFixed(2) }} {{ t('simYearUnit') }}</dd>
        </div>
        <div>
          <dt>{{ t('spacetimeBlackoutWindow') }}</dt>
          <dd>T+ {{ focusedExp.arrive_year.toFixed(1) }}–{{ focusedExp.receipt_year.toFixed(1) }} {{ t('simYearUnit') }}</dd>
        </div>
      </dl>
      <p v-if="focusedExp.is_non_radial" class="meta-line st-nonradial-note">
        {{ t('spacetimeNonRadialNote') }}
      </p>
    </div>

    <!-- Retarded Star Worldline Intersections -->
    <div class="subblock">
      <div class="subblock-title">{{ t('spacetimeRetardedStars') }}</div>
      <ul class="compact-list">
        <li
          v-for="star in model.stars.filter((s) => !s.is_core)"
          :key="star.catalog_id"
          class="st-star-row"
          :class="{ 'is-selected': star.catalog_id === model.focused_star_id }"
          @click="emit('selectStar', star.catalog_id)"
        >
          <strong>{{ star.label }} · {{ star.spectral_type }} · {{ Math.round(star.azimuth_deg) }}°</strong>
          <span>
            r = {{ star.distance_ly.toFixed(2) }} ly ·
            {{ star.retarded_year >= 0 ? `T+ ${star.retarded_year.toFixed(2)}` : `T${star.retarded_year.toFixed(2)}` }}
            {{ t('simYearUnit') }}
          </span>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.st-panel {
  display: grid;
  gap: 0.6rem;
}
.st-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 0.5rem;
}
.st-toolbar h2 {
  margin: 0.1rem 0 0;
  font-size: 1rem;
}
.st-range-btns,
.st-seg {
  display: flex;
  gap: 0.28rem;
}
.st-controls {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.4rem;
}
.st-range-btns button[aria-pressed='true'],
.st-seg button[aria-pressed='true'] {
  border-color: var(--self, #6fe3ff);
  color: var(--self, #6fe3ff);
}
.st-seg button:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}
.st-chip-sub {
  color: #e5b869;
  font-size: 0.74rem;
}
.st-proj-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.76rem;
}
.st-proj-toggle[aria-pressed='true'] {
  border-color: rgba(229, 184, 105, 0.55);
  color: #e5b869;
}
.st-led {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: rgba(154, 169, 186, 0.45);
  transition: background 220ms ease, box-shadow 220ms ease;
}
.st-led.is-on {
  background: #e5b869;
  box-shadow: 0 0 6px rgba(229, 184, 105, 0.85);
}
.st-svg-wrap {
  border: 1px solid rgba(154, 169, 186, 0.24);
  border-radius: 8px;
  background: radial-gradient(circle at 14% 58%, rgba(20, 35, 56, 0.72), #070c14 72%);
  overflow: hidden;
  box-shadow: inset 0 0 28px rgba(0, 0, 0, 0.55);
}
.st-svg {
  display: block;
  width: 100%;
  height: auto;
}
.st-layer-item {
  transition: opacity 260ms ease;
}
.st-axis-txt {
  fill: rgba(154, 169, 186, 0.78);
  font-size: 8.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.st-cone-tag {
  fill: rgba(229, 184, 105, 0.82);
  font-size: 8.2px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.st-flow-in {
  animation: st-flow-in 2.8s linear infinite;
}
.st-flow-out {
  animation: st-flow-out 2.8s linear infinite;
}
.st-pulse-ring {
  transform-box: fill-box;
  transform-origin: center;
  animation: st-pulse-ring 2.6s ease-out infinite;
}
.st-blackout-pulse {
  animation: st-blackout-pulse 2.4s ease-in-out infinite;
}
.st-reduced .st-flow-in,
.st-reduced .st-flow-out,
.st-reduced .st-pulse-ring,
.st-reduced .st-blackout-pulse {
  animation: none;
}
@keyframes st-flow-in {
  from {
    stroke-dashoffset: 0;
  }
  to {
    stroke-dashoffset: 20;
  }
}
@keyframes st-flow-out {
  from {
    stroke-dashoffset: 20;
  }
  to {
    stroke-dashoffset: 0;
  }
}
@keyframes st-pulse-ring {
  0% {
    transform: scale(0.75);
    opacity: 0.75;
  }
  100% {
    transform: scale(1.75);
    opacity: 0;
  }
}
@keyframes st-blackout-pulse {
  0%,
  100% {
    fill-opacity: 0.78;
  }
  50% {
    fill-opacity: 1;
  }
}
.st-hover-bar {
  padding: 0.45rem 0.6rem;
  border-radius: 6px;
  border: 1px solid rgba(111, 227, 255, 0.28);
  background: rgba(11, 20, 34, 0.92);
  display: grid;
  gap: 0.18rem;
  font-size: 0.78rem;
}
.st-hover-bar.tone-gw {
  border-color: rgba(196, 165, 255, 0.45);
}
.st-hover-bar.tone-neutrino {
  border-color: rgba(118, 240, 200, 0.45);
}
.st-hover-bar.tone-blackout,
.st-hover-bar.tone-past {
  border-color: rgba(229, 184, 105, 0.42);
}
.st-hover-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.4rem;
}
.st-hover-meta {
  color: #9aa9ba;
  font-variant-numeric: tabular-nums;
}
.st-badge {
  font-size: 0.7rem;
  padding: 0.08rem 0.35rem;
  border-radius: 4px;
}
.st-badge.is-confirmed {
  background: rgba(123, 224, 184, 0.16);
  color: #7be0b8;
}
.st-badge.is-projected {
  background: rgba(229, 184, 105, 0.16);
  color: #e5b869;
}
.st-filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}
.st-cat-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.74rem;
  padding: 0.2rem 0.48rem;
  opacity: 0.48;
  transition: opacity 200ms ease, border-color 200ms ease;
}
.st-cat-pill[aria-pressed='true'] {
  opacity: 1;
  border-color: rgba(234, 242, 255, 0.28);
}
.st-cat-pill i,
.st-legend i {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.st-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
  font-size: 0.76rem;
  color: #9aa9ba;
}
.st-legend span {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}
.dot-past {
  background: #e5b869;
}
.dot-future {
  background: #6fe3ff;
}
.dot-beacon {
  background: #7be0b8;
}
.dot-gw {
  background: #c4a5ff;
}
.dot-blackout {
  background: rgba(229, 184, 105, 0.5);
  border: 1px solid #e5b869;
}
.st-nonradial-note {
  margin-top: 0.35rem;
  color: #e5b869;
}
.st-star-row {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
  padding: 0.12rem 0.25rem;
  border-radius: 4px;
  transition: background 180ms ease;
}
.st-star-row.is-selected {
  background: rgba(111, 227, 255, 0.12);
}
.st-star-row.is-selected strong,
.st-star-row:hover strong {
  color: var(--self, #6fe3ff);
}
</style>
