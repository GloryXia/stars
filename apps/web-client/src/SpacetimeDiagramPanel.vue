<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { KAPPA_T, type PublicCatalog, type SeatViewProjection } from '@stars/contracts';
import type { Locale, TranslationKey } from '@stars/i18n';
import {
  buildMinkowskiDiagram,
  type SpacetimeExpeditionWorldline,
  type SpacetimeRangeMode,
} from './spacetime-diagram.js';

const props = withDefaults(
  defineProps<{
    view?: SeatViewProjection;
    catalog: PublicCatalog;
    nowSim: number;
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
const selectedExpId = ref<string>('');

// Continuous sub-second unified KAPPA_T clock interpolation (1 real min = 1 sim yr)
const liveSimS = ref(props.nowSim);
let anchorSimS = props.nowSim;
let anchorPerfMs = typeof performance !== 'undefined' ? performance.now() : 0;
let rafId = 0;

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

function tickClock(nowMs: number) {
  if (!props.reducedMotion && props.view && !props.view['extinction.report'].extinct) {
    const dtRealS = Math.min(2.5, Math.max(0, (nowMs - anchorPerfMs) / 1000));
    liveSimS.value = Math.max(liveSimS.value, anchorSimS + dtRealS * KAPPA_T);
  }
  rafId = window.requestAnimationFrame(tickClock);
}

onMounted(() => {
  rafId = window.requestAnimationFrame(tickClock);
});
onUnmounted(() => {
  window.cancelAnimationFrame(rafId);
});

const model = computed(() =>
  buildMinkowskiDiagram(props.view, props.catalog, {
    nowSimS: liveSimS.value,
    rangeMode: rangeMode.value,
  }),
);

// SVG plot geometry
const W = 360;
const H = 310;
const PAD_L = 44;
const PAD_R = 16;
const PAD_T = 18;
const PAD_B = 28;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;

function xOf(rLy: number): number {
  const maxR = Math.max(1, model.value.max_r_ly);
  return PAD_L + (Math.max(0, Math.min(maxR, rLy)) / maxR) * PLOT_W;
}

function yOf(tYr: number): number {
  const { t_min_year, t_max_year } = model.value;
  const span = Math.max(1, t_max_year - t_min_year);
  const norm = (t_max_year - tYr) / span;
  return PAD_T + Math.max(-0.2, Math.min(1.2, norm)) * PLOT_H;
}

const nowY = computed(() => yOf(model.value.now_year));
const futureConeEnd = computed(() => ({
  x: xOf(model.value.max_r_ly),
  y: yOf(model.value.now_year + model.value.max_r_ly),
}));
const pastConeEnd = computed(() => ({
  x: xOf(model.value.max_r_ly),
  y: yOf(model.value.now_year - model.value.max_r_ly),
}));

const elsewherePolygon = computed(
  () =>
    `${xOf(0)},${nowY.value} ${futureConeEnd.value.x},${futureConeEnd.value.y} ${pastConeEnd.value.x},${pastConeEnd.value.y}`,
);

const rTicks = computed(() => {
  const maxR = model.value.max_r_ly;
  const step = maxR <= 8 ? 2 : maxR <= 20 ? 4 : maxR <= 80 ? 20 : 50;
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

const focusedExp = computed<SpacetimeExpeditionWorldline | undefined>(() => {
  const list = model.value.expeditions;
  if (!list.length) return undefined;
  return list.find((e) => e.exp_id === selectedExpId.value) ?? list.at(-1);
});
</script>

<template>
  <section class="hud-section st-panel" aria-labelledby="st-heading">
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

    <p class="meta-line">{{ t('spacetimeDesc') }}</p>

    <div class="st-svg-wrap">
      <svg :viewBox="`0 0 ${W} ${H}`" class="st-svg" role="img" :aria-label="t('spacetimeHeading')">
        <defs>
          <clipPath id="st-plot-clip">
            <rect :x="PAD_L" :y="PAD_T" :width="PLOT_W" :height="PLOT_H" />
          </clipPath>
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
            stroke="rgba(154, 169, 186, 0.12)"
          />
          <line
            v-for="yr in tTicks"
            :key="`t-${yr}`"
            :x1="PAD_L"
            :x2="W - PAD_R"
            :y1="yOf(yr)"
            :y2="yOf(yr)"
            stroke="rgba(154, 169, 186, 0.12)"
          />
        </g>

        <g clip-path="url(#st-plot-clip)">
          <!-- Causal Separation Region ("Elsewhere / 光锥之外": |t - t_now| < r / c) -->
          <polygon :points="elsewherePolygon" fill="rgba(229, 184, 105, 0.055)" />

          <!-- Star Vertical Worldlines & Retarded Observation Intersections -->
          <g v-for="star in model.stars" :key="star.catalog_id" class="st-star-line">
            <line
              :x1="xOf(star.distance_ly)"
              :x2="xOf(star.distance_ly)"
              :y1="PAD_T"
              :y2="H - PAD_B"
              :stroke="star.is_core ? 'rgba(111, 227, 255, 0.7)' : 'rgba(234, 242, 255, 0.24)'"
              :stroke-width="star.is_core ? 1.6 : 1"
              :stroke-dasharray="star.is_core ? undefined : '2 3'"
            />
            <!-- Intersection with Past Light Cone (what the core sees right now!) -->
            <circle
              v-if="!star.is_core && star.distance_ly <= model.max_r_ly"
              :cx="xOf(star.distance_ly)"
              :cy="yOf(star.retarded_year)"
              r="3.2"
              fill="#E5B869"
              style="cursor: pointer"
              @click="emit('selectStar', star.catalog_id)"
            />
            <!-- Latest Arrived Report 1.00c Ray -->
            <line
              v-if="star.latest_report && star.distance_ly <= model.max_r_ly"
              :x1="xOf(star.distance_ly)"
              :y1="yOf(star.latest_report.emit_year)"
              :x2="xOf(0)"
              :y2="yOf(star.latest_report.arrive_year)"
              stroke="rgba(123, 224, 184, 0.55)"
              stroke-width="1.1"
              stroke-dasharray="3 2"
            />
          </g>

          <!-- Outbound 1.00c Beacon Pings & 2d/c Echo Rays -->
          <g v-for="(ping, idx) in model.beacons" :key="`ping-${idx}`">
            <line
              :x1="xOf(0)"
              :y1="yOf(ping.sent_year)"
              :x2="xOf(Math.min(model.max_r_ly, ping.distance_ly))"
              :y2="yOf(ping.sent_year + Math.min(model.max_r_ly, ping.distance_ly))"
              stroke="rgba(111, 227, 255, 0.55)"
              stroke-width="1"
              stroke-dasharray="2 2"
            />
            <line
              v-if="ping.status !== 'silent' && ping.distance_ly <= model.max_r_ly"
              :x1="xOf(ping.distance_ly)"
              :y1="yOf(ping.turnaround_year)"
              :x2="xOf(0)"
              :y2="yOf(ping.return_year)"
              stroke="rgba(123, 224, 184, 0.7)"
              stroke-width="1.1"
              stroke-dasharray="2 2"
            />
          </g>

          <!-- Sublight Expedition Worldlines + Shaded Causal Blackout Triangle -->
          <g
            v-for="exp in model.expeditions"
            :key="exp.exp_id"
            style="cursor: pointer"
            @click="selectedExpId = exp.exp_id"
          >
            <!-- Shaded [T_arrive, T_receipt] Causal Blackout Triangle -->
            <polygon
              :points="`${xOf(0)},${yOf(exp.arrive_year)} ${xOf(exp.target_r_ly)},${yOf(exp.arrive_year)} ${xOf(0)},${yOf(exp.receipt_year)}`"
              fill="rgba(229, 184, 105, 0.16)"
            />
            <!-- Sublight Ship Worldline (slope = c / v) -->
            <line
              :x1="xOf(exp.origin_r_ly)"
              :y1="yOf(exp.launch_year)"
              :x2="xOf(exp.target_r_ly)"
              :y2="yOf(exp.arrive_year)"
              stroke="#6FE3FF"
              stroke-width="1.8"
            />
            <!-- Inbound 1.00c Receipt Light Ray (-45 deg) -->
            <line
              :x1="xOf(exp.target_r_ly)"
              :y1="yOf(exp.arrive_year)"
              :x2="xOf(0)"
              :y2="yOf(exp.receipt_year)"
              :stroke="exp.status === 'timeout' ? 'rgba(154,169,186,0.45)' : '#7BE0B8'"
              stroke-width="1.3"
              stroke-dasharray="4 2"
            />
            <circle :cx="xOf(exp.origin_r_ly)" :cy="yOf(exp.launch_year)" r="2.6" fill="#6FE3FF" />
            <circle :cx="xOf(exp.target_r_ly)" :cy="yOf(exp.arrive_year)" r="2.8" fill="#E5B869" />
            <circle
              v-if="exp.wager"
              :cx="xOf(0)"
              :cy="yOf(exp.wager.decided_year)"
              r="3.2"
              fill="#E5B869"
            />
          </g>

          <!-- Present Simultaneous Hyperplane (t = T_now) -->
          <line
            :x1="PAD_L"
            :x2="W - PAD_R"
            :y1="nowY"
            :y2="nowY"
            stroke="rgba(234, 242, 255, 0.35)"
            stroke-dasharray="4 3"
          />

          <!-- Future Light Cone (+45 deg: earliest command arrival) -->
          <line
            :x1="xOf(0)"
            :y1="nowY"
            :x2="futureConeEnd.x"
            :y2="futureConeEnd.y"
            stroke="#6FE3FF"
            stroke-width="1.4"
          />

          <!-- Past Light Cone (-45 deg: current visual sky) -->
          <line
            :x1="xOf(0)"
            :y1="nowY"
            :x2="pastConeEnd.x"
            :y2="pastConeEnd.y"
            stroke="#E5B869"
            stroke-width="1.4"
          />

          <!-- Observer Present Event (r=0, t=T_now) -->
          <circle :cx="xOf(0)" :cy="nowY" r="3.8" fill="#EAF2FF" />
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
          {{ locale === 'zh-CN' ? '光锥之外 (|Δt| < r/c)' : 'ELSEWHERE (|Δt| < r/c)' }}
        </text>
      </svg>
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
    </div>

    <!-- Retarded Star Worldline Intersections -->
    <div class="subblock">
      <div class="subblock-title">{{ t('spacetimeRetardedStars') }}</div>
      <ul class="compact-list">
        <li
          v-for="star in model.stars.filter((s) => !s.is_core)"
          :key="star.catalog_id"
          class="st-star-row"
          @click="emit('selectStar', star.catalog_id)"
        >
          <strong>{{ star.label }} · {{ star.spectral_type }}</strong>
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
  gap: 0.65rem;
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
.st-range-btns {
  display: flex;
  gap: 0.3rem;
}
.st-range-btns button[aria-pressed='true'] {
  border-color: var(--self, #6fe3ff);
  color: var(--self, #6fe3ff);
}
.st-svg-wrap {
  border: 1px solid rgba(154, 169, 186, 0.22);
  border-radius: 6px;
  background: #070c14;
  overflow: hidden;
}
.st-svg {
  display: block;
  width: 100%;
  height: auto;
}
.st-axis-txt {
  fill: rgba(154, 169, 186, 0.78);
  font-size: 8.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.st-cone-tag {
  fill: rgba(229, 184, 105, 0.85);
  font-size: 8.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.st-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
  font-size: 0.78rem;
  color: #9aa9ba;
}
.st-legend span {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}
.st-legend i {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.dot-past {
  background: #e5b869;
}
.dot-future {
  background: #6fe3ff;
}
.dot-blackout {
  background: rgba(229, 184, 105, 0.5);
  border: 1px solid #e5b869;
}
.st-star-row {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}
.st-star-row:hover strong {
  color: var(--self, #6fe3ff);
}
</style>
